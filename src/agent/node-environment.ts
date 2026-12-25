import { lstat, realpath } from "node:fs/promises";
import { dirname, join } from "node:path";
import { throwIfAborted } from "../utilities/abort.js";
import { runConcurrent } from "../utilities/batch.js";
import { MAX_READ_LINES } from "./default-tool-limits.js";
import { bashTool } from "./default-tool-bash.js";
import { readTool, writeTool, editTool, listTool, searchTool } from "./default-tool-files.js";
import {
  createNodeBackgroundCommands,
  type NodeBackgroundCommandsOptions,
} from "./background/node.js";
import type {
  AgentEnvironment,
  AgentEnvironmentContext,
  AgentProjectInstruction,
} from "./environment.js";

export type { NodeBackgroundCommandsOptions } from "./background/node.js";

/** Options for `createNodeAgentEnvironment`. */
export interface NodeAgentEnvironmentOptions {
  /** Stable workspace authority identifier; defaults to `"node:local"`. */
  readonly id?: string;
  /**
   * Opt in to managed background bash commands owned by this environment.
   * Omission or `false` keeps timeout-and-stop `bash` only.
   */
  readonly backgroundCommands?: boolean | NodeBackgroundCommandsOptions;
}

/** Local workspace environment with explicit cleanup for any opted-in background jobs. */
export interface NodeAgentEnvironment extends AgentEnvironment {
  close(): Promise<void>;
  [Symbol.asyncDispose](): Promise<void>;
}

function missing(error: unknown) {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

async function projectInstructions(
  context: AgentEnvironmentContext
): Promise<readonly AgentProjectInstruction[]> {
  const { cwd, signal } = context;
  const workspace = await realpath(cwd);
  const ancestors: string[] = [];
  let directory = workspace;
  while (true) {
    throwIfAborted(signal, "Load project instructions");
    ancestors.push(directory);
    const git = await lstat(join(directory, ".git")).catch((error: unknown) => {
      if (!missing(error)) throw error;
      return undefined;
    });
    if (git) break;
    const parent = dirname(directory);
    if (parent === directory) {
      ancestors.splice(1);
      break;
    }
    directory = parent;
  }
  const instructions = await runConcurrent(
    ancestors.reverse().map((ancestor) => join(ancestor, "AGENTS.md")),
    { concurrency: 4, signal },
    async (path): Promise<AgentProjectInstruction | undefined> => {
      try {
        const file = await readTool({ path, maxLines: MAX_READ_LINES }, { cwd: workspace, signal });
        if (file.truncated) throw new Error(`Project instructions exceed read limits: ${path}`);
        return { path, content: file.content };
      } catch (error) {
        if (!missing(error)) throw error;
        return undefined;
      }
    }
  );
  return instructions.filter((instruction) => instruction !== undefined);
}

/**
 * Local workspace capabilities with bounded reads, atomic writes and cancellable bash.
 *
 * The default `id` names this process's local filesystem authority rather than its
 * host, so durable checkpoints still resume in a recreated container or pod. Pass
 * `id` to name a distinct authority, for example one store shared by several hosts.
 * Pass `backgroundCommands` to opt in to managed background jobs owned by this
 * environment, and call `close()` (or `await using`) when done to clean up active jobs.
 */
export function createNodeAgentEnvironment(
  options: NodeAgentEnvironmentOptions = {}
): NodeAgentEnvironment {
  if (
    options.backgroundCommands !== undefined &&
    typeof options.backgroundCommands !== "boolean" &&
    (options.backgroundCommands === null ||
      typeof options.backgroundCommands !== "object" ||
      Array.isArray(options.backgroundCommands))
  ) {
    throw new Error(
      "createNodeAgentEnvironment backgroundCommands must be a boolean or options object"
    );
  }
  const background =
    options.backgroundCommands === true
      ? createNodeBackgroundCommands()
      : options.backgroundCommands && typeof options.backgroundCommands === "object"
        ? createNodeBackgroundCommands(options.backgroundCommands)
        : undefined;
  const close = () => background?.close() ?? Promise.resolve();
  return Object.freeze({
    id: options.id ?? "node:local",
    resolveCwd: async ({ cwd, signal }: AgentEnvironmentContext) => {
      throwIfAborted(signal, "Resolve agent workspace");
      const directory = await realpath(cwd);
      throwIfAborted(signal, "Resolve agent workspace");
      return directory;
    },
    projectInstructions,
    read: readTool,
    write: writeTool,
    edit: editTool,
    bash: bashTool,
    list: listTool,
    search: searchTool,
    ...(background ? { backgroundCommands: background.capability } : {}),
    close,
    [Symbol.asyncDispose]: close,
  });
}
