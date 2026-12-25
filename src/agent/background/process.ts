import type { AgentBackgroundCommandResult } from "../environment.js";
import { ToolError } from "../tool-error.js";
import { spawnBashProcess } from "./shell.js";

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
  snapshot(): AgentBackgroundCommandResult;
  stop(reason: BackgroundStopReason): void;
  forceKill(): void;
}

export function spawnBackgroundJob(options: {
  readonly jobId: string;
  readonly command: string;
  readonly cwd: string;
  readonly maxRuntimeMs: number;
}): ManagedBackgroundJob {
  const { jobId, command, cwd, maxRuntimeMs } = options;
  const proc = spawnBashProcess(command, cwd);

  let spawned = false;
  let settled = false;
  let readySettled = false;
  let stopReason: BackgroundStopReason | undefined;
  let runtimeTimer: ReturnType<typeof setTimeout> | undefined;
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

  const clearRuntimeTimer = () => {
    if (runtimeTimer !== undefined) {
      clearTimeout(runtimeTimer);
      runtimeTimer = undefined;
    }
  };

  const stop = (reason: BackgroundStopReason) => {
    if (settled || stopReason !== undefined) return;
    stopReason = reason;
    clearRuntimeTimer();
    proc.stop();
  };

  const fail = (error: Error) => {
    if (settled) return;
    settled = true;
    clearRuntimeTimer();
    proc.clearTimers();
    const failure = new ToolError("BASH_FAILED", error.message.slice(0, 4096));
    settleReady({ ok: false, error: failure });
    resolveDone({ ok: false, error: failure });
  };

  proc.child.once("spawn", () => {
    spawned = true;
    settleReady({ ok: true });
    if (stopReason !== undefined) {
      proc.stop();
      return;
    }
    runtimeTimer = setTimeout(() => {
      stop("timed_out");
    }, maxRuntimeMs);
    runtimeTimer.unref();
  });

  proc.child.once("error", (error) => {
    if (!spawned) fail(error);
  });

  proc.child.once("close", (exitCode, signal) => {
    if (settled) return;
    clearRuntimeTimer();
    proc.clearTimers();
    // Stop any remaining background children in the owned process group before releasing the job.
    proc.cleanupAfterClose();
    const error = proc.getError();
    if (error) {
      fail(error);
      return;
    }
    settled = true;
    settleReady({ ok: true });
    const status = stopReason ?? "completed";
    const result: AgentBackgroundCommandResult = Object.freeze({
      jobId,
      status,
      cwd,
      ...proc.decode(false),
      exitCode,
      signal,
      exitStatusMissing: exitCode === null && signal === null,
      timedOut: status === "timed_out",
      cancelled: status === "cancelled",
    });
    terminalResult = result;
    resolveDone({ ok: true, result });
  });

  return {
    jobId,
    ready,
    done,
    snapshot() {
      if (terminalResult) return terminalResult;
      return Object.freeze({
        jobId,
        status: "running",
        cwd,
        ...proc.decode(true),
        exitCode: null,
        signal: null,
        exitStatusMissing: false,
        timedOut: false,
        cancelled: false,
      });
    },
    stop,
    forceKill: proc.forceKill,
  };
}
