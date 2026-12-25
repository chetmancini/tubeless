import { spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable } from "node:stream";
import { MAX_OUTPUT_BYTES } from "../default-tool-limits.js";
import { clippedText } from "../default-tool-text.js";
import { ToolError } from "../tool-error.js";

const KILL_ESCALATION_MS = 250;

export interface BashOutputSnapshot {
  readonly stdout: string;
  readonly stderr: string;
  readonly truncated: boolean;
}

export interface SpawnedBashProcess {
  readonly child: ChildProcessByStdio<null, Readable, Readable>;
  decode(streaming: boolean): BashOutputSnapshot;
  stop(): void;
  cleanupAfterClose(): void;
  forceKill(): void;
  clearTimers(): void;
  getError(): Error | undefined;
}

export function spawnBashProcess(command: string, cwd: string): SpawnedBashProcess {
  const grouped = process.platform !== "win32";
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
  let killStarted = false;
  let closed = false;
  let processError: Error | undefined;
  let escalation: ReturnType<typeof setTimeout> | undefined;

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
      processError ??= error instanceof Error ? error : new Error(String(error));
    }
  };

  const clearTimers = () => {
    if (escalation !== undefined) {
      clearTimeout(escalation);
      escalation = undefined;
    }
  };

  child.stdout.on("data", (chunk: Buffer) => capture(stdoutChunks, chunk));
  child.stderr.on("data", (chunk: Buffer) => capture(stderrChunks, chunk));
  child.once("error", (error) => {
    processError ??= error;
  });
  child.once("close", () => {
    closed = true;
    clearTimers();
  });

  return {
    child,
    decode(streaming) {
      // Invalid bytes can expand to three-byte replacement characters when decoded.
      const out = clippedText(
        new TextDecoder().decode(Buffer.concat(stdoutChunks), { stream: rawTruncated || streaming })
      );
      const err = clippedText(
        new TextDecoder().decode(Buffer.concat(stderrChunks), {
          stream: rawTruncated || streaming,
        }),
        MAX_OUTPUT_BYTES - Buffer.byteLength(out.text)
      );
      return {
        stdout: out.text,
        stderr: err.text,
        truncated: rawTruncated || out.truncated || err.truncated,
      };
    },
    stop() {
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
    },
    cleanupAfterClose() {
      if (grouped) kill("SIGKILL", true);
    },
    forceKill() {
      if (!child.pid || closed) return;
      try {
        if (grouped) process.kill(-child.pid, "SIGKILL");
        else child.kill("SIGKILL");
      } catch {
        // Best-effort process-exit cleanup ignores ESRCH/EPERM races.
      }
    },
    clearTimers,
    getError: () => processError,
  };
}
