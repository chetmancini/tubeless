import { wireBoolean, wireEnum, wireRefine, wireUnion } from "../../tracing/wire-schema.js";
import type { AgentToolContext } from "../agent-types.js";
import {
  DEFAULT_BASH_TIMEOUT_MS,
  MAX_BACKGROUND_JOB_ID_LENGTH,
  MAX_BASH_TIMEOUT_MS,
  MAX_OUTPUT_BYTES,
} from "../default-tool-limits.js";
import {
  boundedInt,
  boundedText,
  checkToolOutputBytes,
  optionalToolField,
  toolCount,
  toolNull,
  toolObject,
  toolPath,
} from "../default-tool-schema.js";
import {
  environmentOperation,
  type AgentBackgroundCommandResult,
  type AgentBackgroundCommands,
} from "../environment.js";
import { ToolError } from "../tool-error.js";
import { toolPreview } from "../tool-progress.js";
import { defineToolWithActivity } from "../tools.js";

const outputLimit = `${MAX_OUTPUT_BYTES / 1024} KiB`;

const jobId = wireRefine(boundedText(MAX_BACKGROUND_JOB_ID_LENGTH, "code units"), (value, path) => {
  if (!value.trim()) throw new Error(`${path} must not be blank`);
});

const backgroundResultSchema = toolObject(
  {
    jobId,
    status: wireEnum(["running", "completed", "timed_out", "cancelled"] as const),
    cwd: toolPath,
    stdout: boundedText(MAX_OUTPUT_BYTES, "UTF-8 bytes", true),
    stderr: boundedText(MAX_OUTPUT_BYTES, "UTF-8 bytes", true),
    exitCode: wireUnion([toolCount, toolNull]),
    signal: wireUnion([toolPath, toolNull]),
    exitStatusMissing: wireBoolean(),
    timedOut: wireBoolean(),
    cancelled: wireBoolean(),
    truncated: wireBoolean(),
  },
  (result) => {
    checkToolOutputBytes([result.stdout, result.stderr]);
    if (result.status === "running") {
      if (
        result.exitCode !== null ||
        result.signal !== null ||
        result.exitStatusMissing ||
        result.timedOut ||
        result.cancelled
      )
        throw new Error("Running background command result must not report terminal exit fields");
      return;
    }
    if (result.exitCode !== null && result.signal !== null)
      throw new Error(
        "Terminal background command result must not report both exitCode and signal"
      );
    const missing = result.exitCode === null && result.signal === null;
    if (result.exitStatusMissing !== missing)
      throw new Error(
        "Terminal background command result exitStatusMissing must match whether both exitCode and signal are null"
      );
    if (result.timedOut !== (result.status === "timed_out"))
      throw new Error("Background command result timedOut must match status");
    if (result.cancelled !== (result.status === "cancelled"))
      throw new Error("Background command result cancelled must match status");
  }
);

function requireBackgroundCommands(context: AgentToolContext): AgentBackgroundCommands {
  const capability = context.environment.backgroundCommands;
  if (!capability)
    throw new ToolError(
      "BACKGROUND_COMMANDS_UNSUPPORTED",
      "This agent environment does not support background commands; use bash for foreground commands."
    );
  return capability;
}

function summarizeJobResult(result: AgentBackgroundCommandResult): string {
  const truncation = result.truncated ? ", output truncated" : "";
  if (result.status === "running") return `running ${toolPreview(result.jobId)}${truncation}`;
  const exit = result.exitStatusMissing
    ? "exit missing"
    : `exit ${result.exitCode ?? result.signal ?? "unknown"}`;
  return `${result.status}, ${exit}${truncation}`;
}

/**
 * Opt-in tools for managing background bash jobs through a capable `AgentEnvironment`.
 * Spread into an agent's `tools` registry; default `bash` keeps timeout-and-stop semantics.
 */
export const backgroundCommandTools = Object.freeze({
  bash_start: defineToolWithActivity({
    description: `Start a bash command in the run cwd or a supplied cwd through the environment's background command manager. Wait up to waitMs (default ${DEFAULT_BASH_TIMEOUT_MS}, maximum ${MAX_BASH_TIMEOUT_MS}; 0 returns once started) for completion; if still running, return status "running" with jobId without stopping it. Later use bash_wait or bash_cancel with that jobId instead of relaunching. Combined output is capped at ${outputLimit}. Use null for defaults. Skipped in dry runs.`,
    inputSchema: toolObject({
      command: boundedText(32_768, "code units"),
      cwd: optionalToolField(toolPath),
      waitMs: optionalToolField(boundedInt(0, MAX_BASH_TIMEOUT_MS)),
    }),
    outputSchema: backgroundResultSchema,
    run: (input, context) =>
      environmentOperation(context, () => requireBackgroundCommands(context).start(input, context)),
    action: (input) =>
      `Start background bash ${toolPreview(input.command)}${input.cwd ? ` in ${toolPreview(input.cwd)}` : ""}`,
    summarize: summarizeJobResult,
  }),
  bash_wait: defineToolWithActivity({
    replay: "safe",
    description: `Wait for an existing background bash job by jobId without relaunching it. Blocks until completion or waitMs (default ${DEFAULT_BASH_TIMEOUT_MS}, maximum ${MAX_BASH_TIMEOUT_MS}). Returns a retained terminal outcome immediately if already finished, or status "running" if still active. Combined output is capped at ${outputLimit}. Use null for defaults. Skipped in dry runs.`,
    inputSchema: toolObject({
      jobId,
      waitMs: optionalToolField(boundedInt(1, MAX_BASH_TIMEOUT_MS)),
    }),
    outputSchema: backgroundResultSchema,
    run: (input, context) =>
      environmentOperation(context, () => requireBackgroundCommands(context).wait(input, context)),
    action: (input) => `Wait for background bash ${toolPreview(input.jobId)}`,
    summarize: summarizeJobResult,
  }),
  bash_cancel: defineToolWithActivity({
    description:
      "Cancel a running background bash job by jobId, stopping owned processes and releasing concurrency capacity once closed. Returns the terminal outcome, or the recorded outcome if the job already finished. Skipped in dry runs.",
    inputSchema: toolObject({ jobId }),
    outputSchema: backgroundResultSchema,
    run: (input, context) =>
      environmentOperation(context, () =>
        requireBackgroundCommands(context).cancel(input, context)
      ),
    action: (input) => `Cancel background bash ${toolPreview(input.jobId)}`,
    summarize: summarizeJobResult,
  }),
});

/** Opt-in `bash_start`, `bash_wait` and `bash_cancel` tool registry. */
export type BackgroundCommandTools = typeof backgroundCommandTools;

export function isExclusiveBackgroundCommandTool(tool: unknown): boolean {
  return tool === backgroundCommandTools.bash_start || tool === backgroundCommandTools.bash_cancel;
}
