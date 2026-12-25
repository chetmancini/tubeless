import { spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable } from "node:stream";
import { MAX_OUTPUT_BYTES } from "../default-tool-limits.js";
import { clippedText } from "../default-tool-text.js";
import type { AgentBackgroundCommandResult } from "../environment.js";
import { ToolError } from "../tool-error.js";

const KILL_ESCALATION_MS = 250;

export type BackgroundStopReason = "timed_out" | "cancelled";

export type BackgroundJobOutcome =
  | { readonly ok: true; readonly result: AgentBackgroundCommandResult }
  | { readonly ok: false; readonly error: ToolError };

export interface ManagedBackgroundJob {
  readonly jobId: string;
  /** Resolves once the process has spawned, closed, or failed startup without rejecting. */
  readonly ready: Promise<
    { readonly ok: true } | { readonly ok: false; readonly error: ToolError }
  >;
  /** Resolves once the process has closed or failed startup without rejecting. */
  readonly done: Promise<BackgroundJobOutcome>;
  discardOnClose: boolean;
  isClosed(): boolean;
  snapshot(): AgentBackgroundCommandResult;
  stop(reason: BackgroundStopReason): void;
  forceKill(): void;
}

function decodeOutput(
  stdoutChunks: readonly Buffer[],
  stderrChunks: readonly Buffer[],
  rawTruncated: boolean,
  streaming: boolean
) {
  // Invalid bytes can expand to three-byte replacement characters when decoded.
  const out = clippedText(
    new TextDecoder().decode(Buffer.concat(stdoutChunks), { stream: rawTruncated || streaming })
  );
  const err = clippedText(
    new TextDecoder().decode(Buffer.concat(stderrChunks), { stream: rawTruncated || streaming }),
    MAX_OUTPUT_BYTES - Buffer.byteLength(out.text)
  );
  return {
    stdout: out.text,
    stderr: err.text,
    truncated: rawTruncated || out.truncated || err.truncated,
  };
}

export function spawnBackgroundJob(options: {
  readonly jobId: string;
  readonly command: string;
  readonly cwd: string;
  readonly grouped: boolean;
  readonly maxRuntimeMs: number;
  readonly onClosed: (
    jobId: string,
    result: AgentBackgroundCommandResult | undefined,
    discard: boolean
  ) => void;
}): ManagedBackgroundJob {
  const { jobId, command, cwd, grouped, maxRuntimeMs, onClosed } = options;
  let child: ChildProcessByStdio<null, Readable, Readable>;
  try {
    child = spawn("bash", ["--noprofile", "--norc", "-c", command], {
      cwd,
      detached: grouped,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
  } catch (error) {
    throw new ToolError("BASH_FAILED", String(error).slice(0, 4096));
  }

  const stdoutChunks: Buffer[] = [];
  const stderrChunks: Buffer[] = [];
  let remaining = MAX_OUTPUT_BYTES;
  let rawTruncated = false;
  let spawned = false;
  let closed = false;
  let readySettled = false;
  let killStarted = false;
  let stopReason: BackgroundStopReason | undefined;
  let spawnError: Error | undefined;
  let runtimeTimer: ReturnType<typeof setTimeout> | undefined;
  let escalation: ReturnType<typeof setTimeout> | undefined;
  let terminalResult: AgentBackgroundCommandResult | undefined;

  let resolveReady!: (
    value: { readonly ok: true } | { readonly ok: false; readonly error: ToolError }
  ) => void;
  const ready = new Promise<
    { readonly ok: true } | { readonly ok: false; readonly error: ToolError }
  >((resolve) => {
    resolveReady = resolve;
  });

  let resolveDone!: (outcome: BackgroundJobOutcome) => void;
  const done = new Promise<BackgroundJobOutcome>((resolve) => {
    resolveDone = resolve;
  });

  const settleReady = (
    value: { readonly ok: true } | { readonly ok: false; readonly error: ToolError }
  ) => {
    if (readySettled) return;
    readySettled = true;
    resolveReady(value);
  };

  const capture = (destination: Buffer[], chunk: Buffer) => {
    const length = Math.min(remaining, chunk.length);
    if (length > 0) destination.push(Buffer.from(chunk.subarray(0, length)));
    remaining -= length;
    if (length < chunk.length) rawTruncated = true;
  };

  const kill = (signal: NodeJS.Signals, afterClose = false) => {
    if (!child.pid) return;
    try {
      if (grouped) process.kill(-child.pid, signal);
      else child.kill(signal);
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ESRCH") return;
      if (error instanceof Error && "code" in error && error.code === "EPERM") {
        // On macOS, signaling a detached process group whose leader already exited
        // (including while an escaped descendant still holds pipes open) returns EPERM.
        if (afterClose || child.exitCode !== null || child.signalCode !== null) return;
        if (grouped) {
          try {
            child.kill(signal);
          } catch {
            // Best-effort direct child fallback when group signaling hits EPERM.
          }
          return;
        }
      }
      spawnError ??= error instanceof Error ? error : new Error(String(error));
    }
  };

  const initiateKill = () => {
    if (killStarted || closed || !child.pid) return;
    killStarted = true;
    kill("SIGTERM");
    escalation = setTimeout(() => {
      kill("SIGKILL");
      // A descendant can escape the group while keeping these pipes open.
      // Bound output draining so it cannot prevent the owned child from closing.
      if (!child.stdout.readableEnded || !child.stderr.readableEnded) rawTruncated = true;
      child.stdout.destroy();
      child.stderr.destroy();
    }, KILL_ESCALATION_MS);
  };

  const stop = (reason: BackgroundStopReason) => {
    if (closed || stopReason !== undefined) return;
    stopReason = reason;
    if (runtimeTimer !== undefined) {
      clearTimeout(runtimeTimer);
      runtimeTimer = undefined;
    }
    initiateKill();
  };

  const job: ManagedBackgroundJob = {
    jobId,
    ready,
    done,
    discardOnClose: false,
    isClosed: () => closed,
    snapshot() {
      if (terminalResult) return terminalResult;
      const { stdout, stderr, truncated } = decodeOutput(
        stdoutChunks,
        stderrChunks,
        rawTruncated,
        true
      );
      return Object.freeze({
        jobId,
        status: "running",
        cwd,
        stdout,
        stderr,
        exitCode: null,
        signal: null,
        exitStatusMissing: false,
        timedOut: false,
        cancelled: false,
        truncated,
      });
    },
    stop,
    forceKill() {
      if (!child.pid || closed) return;
      try {
        if (grouped) process.kill(-child.pid, "SIGKILL");
        else child.kill("SIGKILL");
      } catch {
        // Best-effort process-exit cleanup ignores ESRCH/EPERM races.
      }
    },
  };

  const failStartup = (error: Error) => {
    if (closed) return;
    closed = true;
    if (runtimeTimer !== undefined) clearTimeout(runtimeTimer);
    if (escalation !== undefined) clearTimeout(escalation);
    onClosed(jobId, undefined, true);
    const failure = new ToolError("BASH_FAILED", error.message.slice(0, 4096));
    settleReady({ ok: false, error: failure });
    resolveDone({ ok: false, error: failure });
  };

  child.stdout.on("data", (chunk: Buffer) => capture(stdoutChunks, chunk));
  child.stderr.on("data", (chunk: Buffer) => capture(stderrChunks, chunk));

  child.once("spawn", () => {
    spawned = true;
    settleReady({ ok: true });
    if (stopReason !== undefined) {
      initiateKill();
      return;
    }
    runtimeTimer = setTimeout(() => {
      stop("timed_out");
    }, maxRuntimeMs);
    runtimeTimer.unref();
  });

  child.once("error", (error) => {
    spawnError = error;
    if (!spawned) failStartup(error);
  });

  child.once("close", (exitCode, signal) => {
    if (closed) return;
    closed = true;
    if (runtimeTimer !== undefined) clearTimeout(runtimeTimer);
    if (escalation !== undefined) clearTimeout(escalation);
    // Stop any remaining background children in the owned process group before releasing the job.
    if (grouped) kill("SIGKILL", true);
    if (spawnError) {
      onClosed(jobId, undefined, true);
      const failure = new ToolError("BASH_FAILED", spawnError.message.slice(0, 4096));
      settleReady({ ok: false, error: failure });
      resolveDone({ ok: false, error: failure });
      return;
    }
    settleReady({ ok: true });
    const status = stopReason ?? "completed";
    const { stdout, stderr, truncated } = decodeOutput(
      stdoutChunks,
      stderrChunks,
      rawTruncated,
      false
    );
    const exitStatusMissing = exitCode === null && signal === null;
    const result: AgentBackgroundCommandResult = Object.freeze({
      jobId,
      status,
      cwd,
      stdout,
      stderr,
      exitCode,
      signal,
      exitStatusMissing,
      timedOut: status === "timed_out",
      cancelled: status === "cancelled",
      truncated,
    });
    terminalResult = result;
    onClosed(jobId, result, job.discardOnClose);
    resolveDone({ ok: true, result });
  });

  return job;
}
