import { resolve } from "node:path";
import type { PipelineStepContext } from "../core/pipeline-types.js";
import { createAbortError, throwIfAborted } from "../utilities/abort.js";
import { spawnBashProcess } from "./background/shell.js";
import { DEFAULT_BASH_TIMEOUT_MS } from "./default-tool-limits.js";
import { ToolError } from "./tool-error.js";

export function bashTool(
  input: { command: string; cwd?: string | null; timeoutMs?: number | null },
  context: Pick<PipelineStepContext<object>, "cwd" | "signal">
) {
  throwIfAborted(context.signal, "Bash tool");
  const cwd = resolve(context.cwd, input.cwd ?? ".");
  const proc = spawnBashProcess(input.command, cwd);
  return new Promise<{
    cwd: string;
    stdout: string;
    stderr: string;
    exitCode: number | null;
    signal: string | null;
    timedOut: boolean;
    truncated: boolean;
  }>((resolveResult, reject) => {
    let timedOut = false;
    let stopping = false;
    const stop = () => {
      stopping = true;
      proc.stop();
    };
    const timeout = setTimeout(() => {
      timedOut = true;
      stop();
    }, input.timeoutMs ?? DEFAULT_BASH_TIMEOUT_MS);
    proc.child.once("close", (exitCode, signal) => {
      clearTimeout(timeout);
      proc.clearTimers();
      context.signal?.removeEventListener("abort", stop);
      // Cleanup can race with the already-exited process group's removal.
      if (stopping) proc.cleanupAfterClose();
      if (context.signal?.aborted) reject(createAbortError(context.signal, "Bash tool"));
      else {
        const error = proc.getError();
        if (error) reject(new ToolError("BASH_FAILED", error.message.slice(0, 4096)));
        else
          resolveResult({
            cwd,
            ...proc.decode(false),
            exitCode,
            signal,
            timedOut,
          });
      }
    });
    context.signal?.addEventListener("abort", stop, { once: true });
    if (context.signal?.aborted) stop();
  });
}
