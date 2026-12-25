import type { PipelineStepContext } from "../core/pipeline-types.js";
import type { Awaitable } from "./agent-types.js";
import { throwIfAborted } from "../utilities/abort.js";

/** Workspace and cancellation shared by an agent's environment operations. */
export type AgentEnvironmentContext = Pick<PipelineStepContext<object>, "cwd" | "signal">;

/** One scoped guidance file, loaded by the workspace that owns it. */
export interface AgentProjectInstruction {
  readonly path: string;
  readonly content: string;
}

/** Status of a managed background command owned by an agent environment. */
export type AgentBackgroundCommandStatus = "running" | "completed" | "timed_out" | "cancelled";

/** Bounded snapshot or terminal outcome for a managed background command. */
export interface AgentBackgroundCommandResult {
  /** Stable identifier owned by the environment for waiting or cancelling without relaunching. */
  readonly jobId: string;
  readonly status: AgentBackgroundCommandStatus;
  readonly cwd: string;
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number | null;
  readonly signal: string | null;
  /** True only when a terminal job ended without reporting either an exit code or a signal. */
  readonly exitStatusMissing: boolean;
  readonly timedOut: boolean;
  readonly cancelled: boolean;
  readonly truncated: boolean;
}

/** Input to start a managed background command in a capable environment. */
export interface AgentBackgroundCommandStartInput {
  readonly command: string;
  readonly cwd?: string | null;
  readonly waitMs?: number | null;
}

/** Input to wait for an existing managed background command by ID. */
export interface AgentBackgroundCommandWaitInput {
  readonly jobId: string;
  readonly waitMs?: number | null;
}

/** Input to cancel an owned managed background command by ID. */
export interface AgentBackgroundCommandCancelInput {
  readonly jobId: string;
}

/** Opt-in environment capability that owns background command jobs, waits, limits and cleanup. */
export interface AgentBackgroundCommands {
  /**
   * Start a bash command and wait up to `waitMs` before handing back a running job.
   * Return at most 16 KiB of combined UTF-8 stdout/stderr.
   */
  start(
    input: AgentBackgroundCommandStartInput,
    context: AgentEnvironmentContext
  ): Awaitable<AgentBackgroundCommandResult>;
  /**
   * Wait for an existing job by ID without relaunching it. Aborting `context.signal`
   * cancels only this wait and leaves the job owned by the environment.
   */
  wait(
    input: AgentBackgroundCommandWaitInput,
    context: AgentEnvironmentContext
  ): Awaitable<AgentBackgroundCommandResult>;
  /**
   * Stop an owned running job, release its concurrency capacity once closed, and return
   * its terminal outcome. Already-terminal retained jobs return their recorded outcome.
   */
  cancel(
    input: AgentBackgroundCommandCancelInput,
    context: AgentEnvironmentContext
  ): Awaitable<AgentBackgroundCommandResult>;
}

/** Filesystem and command capabilities supplied by a local or remote workspace. */
export interface AgentEnvironment {
  /** Stable namespace identity; equal IDs refer to the same workspace authority. */
  readonly id: string;
  resolveCwd(context: AgentEnvironmentContext): Awaitable<string>;
  /** Return guidance with nonblank paths up to 4096 characters and 16 KiB/2000 lines per file. */
  projectInstructions(
    context: AgentEnvironmentContext
  ): Awaitable<readonly AgentProjectInstruction[]>;
  /** Return at most 16 KiB of UTF-8 content. */
  read(
    input: { path: string; startLine?: number | null; maxLines?: number | null },
    context: AgentEnvironmentContext
  ): Awaitable<{
    path: string;
    content: string;
    startLine: number;
    endLine: number;
    totalLines: number;
    truncated: boolean;
  }>;
  /** Accept at most 1 MiB of UTF-8 content and enforce the same file-size limit. */
  write(
    input: { path: string; content: string },
    context: AgentEnvironmentContext
  ): Awaitable<{ path: string; bytes: number }>;
  /** Accept old/new text of at most 1 MiB each and enforce the completed file-size limit. */
  edit(
    input: { path: string; oldText: string; newText: string },
    context: AgentEnvironmentContext
  ): Awaitable<{ path: string; bytes: number }>;
  /** Return at most 16 KiB of combined UTF-8 stdout/stderr. */
  bash(
    input: { command: string; cwd?: string | null; timeoutMs?: number | null },
    context: AgentEnvironmentContext
  ): Awaitable<{
    cwd: string;
    stdout: string;
    stderr: string;
    exitCode: number | null;
    signal: string | null;
    timedOut: boolean;
    truncated: boolean;
  }>;
  /** Return up to 200 entries with at most 16 KiB of UTF-8 names. */
  list(
    input: { path?: string | null },
    context: AgentEnvironmentContext
  ): Awaitable<{
    path: string;
    entries: { name: string; kind: "file" | "directory" | "symlink" | "other" }[];
    truncated: boolean;
  }>;
  /** Return up to 50 matches, 1024 UTF-8 bytes per snippet and 16 KiB of path/text content. */
  search(
    input: { query: string; path?: string | null },
    context: AgentEnvironmentContext
  ): Awaitable<{
    matches: { path: string; line: number; text: string }[];
    truncated: boolean;
    skippedFiles: number;
  }>;
  /** Optional opt-in capability for managed background bash commands. */
  readonly backgroundCommands?: AgentBackgroundCommands;
}

/** A workspace capability or a factory resolved once per live agent invocation. */
export type AgentEnvironmentProvider =
  | AgentEnvironment
  | ((context: AgentEnvironmentContext) => Awaitable<AgentEnvironment>);

export function checkEnvironment(environment: AgentEnvironment): AgentEnvironment {
  if (
    !environment ||
    typeof environment.id !== "string" ||
    !environment.id.trim() ||
    environment.id.length > 4096
  )
    throw new Error("Agent environment requires a stable nonblank id of at most 4096 characters");
  for (const name of [
    "resolveCwd",
    "projectInstructions",
    "read",
    "write",
    "edit",
    "bash",
    "list",
    "search",
  ] as const)
    if (typeof environment[name] !== "function")
      throw new Error(`Agent environment requires ${name}`);
  if (environment.backgroundCommands !== undefined) {
    const background = environment.backgroundCommands;
    if (!background || typeof background !== "object")
      throw new Error("Agent environment backgroundCommands must be an object");
    for (const name of ["start", "wait", "cancel"] as const)
      if (typeof background[name] !== "function")
        throw new Error(`Agent environment backgroundCommands requires ${name}`);
  }
  return environment;
}

/** Preserve signal cancellation across SDK-specific errors and late adapter results. */
export async function environmentOperation<T>(
  context: AgentEnvironmentContext,
  work: () => Awaitable<T>
): Promise<T> {
  throwIfAborted(context.signal, "Agent environment");
  try {
    const result = await work();
    throwIfAborted(context.signal, "Agent environment");
    return result;
  } catch (error) {
    throwIfAborted(context.signal, "Agent environment");
    throw error;
  }
}
