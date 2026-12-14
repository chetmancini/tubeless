import {
  wireArray,
  wireBoolean,
  wireCustom,
  wireEnum,
  wireNumber,
  wireObject,
  wireRefine,
  wireString,
  wireUnion,
  type WireSchema,
} from "../tracing/wire-schema.js";
import { optionalToolField, toolObject } from "./default-tool-schema.js";
import { defineToolWithActivity } from "./tools.js";
import { environmentOperation, type AgentEnvironment } from "./environment.js";
import { toolPreview } from "./tool-progress.js";
import type { AgentToolContext } from "./agent-types.js";
import type { DefaultAgentToolName } from "./default-tool-names.js";
import {
  DEFAULT_BASH_TIMEOUT_MS,
  DEFAULT_READ_LINES,
  MAX_BASH_TIMEOUT_MS,
  MAX_FILE_BYTES,
  MAX_LIST_ENTRIES,
  MAX_OUTPUT_BYTES,
  MAX_READ_LINES,
  MAX_SEARCH_DEPTH,
  MAX_SEARCH_ENTRIES,
  MAX_SEARCH_MATCHES,
  MAX_SEARCH_SNIPPET_BYTES,
} from "./default-tool-limits.js";

const fileLimit = `${MAX_FILE_BYTES / (1024 * 1024)} MiB`;
const outputLimit = `${MAX_OUTPUT_BYTES / 1024} KiB`;
const encoder = new TextEncoder();
function boundedText(maxLength: number, unit: "code units" | "UTF-8 bytes", allowEmpty = false) {
  const string = wireString({ allowEmpty });
  return wireRefine(
    string,
    (value, path) => {
      const size = unit === "code units" ? value.length : encoder.encode(value).length;
      if (size > maxLength)
        throw new Error(`${path} exceeds ${maxLength} ${unit} by ${size - maxLength}`);
    },
    { ...string.jsonSchema, maxLength }
  );
}
const path = boundedText(4096, "code units");

function checkOutputBytes(parts: readonly string[]) {
  let bytes = 0;
  for (const part of parts) {
    bytes += encoder.encode(part).length;
    if (bytes > MAX_OUTPUT_BYTES)
      throw new Error(`Tool output content exceeds ${MAX_OUTPUT_BYTES} UTF-8 bytes`);
  }
}

const text = boundedText(MAX_FILE_BYTES, "UTF-8 bytes", true);
const count = wireNumber({ integer: true, minimum: 0 });
function positive(maximum: number) {
  const number = wireNumber({ integer: true, minimum: 1 });
  return wireRefine(
    number,
    (value, path) => {
      if (value > maximum) throw new Error(`${path} exceeds ${maximum} by ${value - maximum}`);
    },
    { ...number.jsonSchema, maximum }
  );
}
const nullValue = wireCustom<null>({ type: "null" }, (value) => {
  if (value !== null) throw new Error("Expected null");
  return null;
});
const written = toolObject({ path, bytes: count });
const listEntries: WireSchema<Readonly<Awaited<ReturnType<AgentEnvironment["list"]>>["entries"]>> =
  wireRefine(
    wireArray(
      wireObject({
        name: path,
        kind: wireEnum(["file", "directory", "symlink", "other"] as const),
      }),
      { maxItems: MAX_LIST_ENTRIES }
    ),
    (entries) => checkOutputBytes(entries.map(({ name }) => name))
  );
const searchMatches: WireSchema<
  Readonly<Awaited<ReturnType<AgentEnvironment["search"]>>["matches"]>
> = wireRefine(
  wireArray(
    wireObject({
      path,
      line: count,
      text: boundedText(MAX_SEARCH_SNIPPET_BYTES, "UTF-8 bytes", true),
    }),
    {
      maxItems: MAX_SEARCH_MATCHES,
    }
  ),
  (matches) => checkOutputBytes(matches.flatMap(({ path, text }) => [path, text]))
);

function read(input: Parameters<AgentEnvironment["read"]>[0], context: AgentToolContext) {
  return environmentOperation(context, () => context.environment.read(input, context));
}

function list(input: Parameters<AgentEnvironment["list"]>[0], context: AgentToolContext) {
  return environmentOperation(context, () => context.environment.list(input, context));
}

function search(input: Parameters<AgentEnvironment["search"]>[0], context: AgentToolContext) {
  return environmentOperation(context, () => context.environment.search(input, context));
}

export const defaultTools = Object.freeze({
  read: defineToolWithActivity({
    replay: "safe",
    description: `Read a UTF-8 file up to ${fileLimit}. Paths resolve from the run cwd. startLine is 1-based (default 1); maxLines defaults to ${DEFAULT_READ_LINES}. Output is capped at ${outputLimit}. Use null for defaults.`,
    inputSchema: toolObject({
      path,
      startLine: optionalToolField(positive(Number.MAX_SAFE_INTEGER)),
      maxLines: optionalToolField(positive(MAX_READ_LINES)),
    }),
    outputSchema: toolObject({
      path,
      content: boundedText(MAX_OUTPUT_BYTES, "UTF-8 bytes", true),
      startLine: count,
      endLine: count,
      totalLines: count,
      truncated: wireBoolean(),
    }),
    run: read,
    dryRun: read,
    action: (input) => `Read ${toolPreview(input.path)}`,
    summarize: (result) =>
      result.totalLines === 0
        ? "empty file"
        : `lines ${result.startLine}-${result.endLine} of ${result.totalLines}${result.truncated ? ", truncated" : ""}`,
  }),
  write: defineToolWithActivity({
    description: `Create or replace a UTF-8 file (up to ${fileLimit}), creating parent directories and following symlinks, including missing targets. Paths resolve from the run cwd. Atomic replacement requires a writable parent directory and permission to preserve existing ownership. Skipped in dry runs.`,
    inputSchema: toolObject({ path, content: text }),
    outputSchema: written,
    run: (input, context) =>
      environmentOperation(context, () => context.environment.write(input, context)),
    action: (input) => `Write ${toolPreview(input.path)}`,
    summarize: (result) => `${result.bytes} bytes`,
  }),
  edit: defineToolWithActivity({
    description: `Replace one exact occurrence of oldText with newText in a UTF-8 file up to ${fileLimit}. Missing or ambiguous matches fail without writing. Atomic replacement requires a writable parent directory and permission to preserve existing ownership. Skipped in dry runs.`,
    inputSchema: toolObject({
      path,
      oldText: boundedText(MAX_FILE_BYTES, "UTF-8 bytes"),
      newText: text,
    }),
    outputSchema: written,
    run: (input, context) =>
      environmentOperation(context, () => context.environment.edit(input, context)),
    action: (input) => `Edit ${toolPreview(input.path)}`,
    summarize: (result) => `${result.bytes} bytes`,
  }),
  bash: defineToolWithActivity({
    description: `Run bash in the run cwd or a supplied cwd. Return stdout, stderr, exitCode, signal, timedOut and truncated. timeoutMs defaults to ${DEFAULT_BASH_TIMEOUT_MS} (maximum ${MAX_BASH_TIMEOUT_MS}); combined output is capped at ${outputLimit}. Use null for defaults. Skipped in dry runs.`,
    inputSchema: toolObject({
      command: boundedText(32_768, "code units"),
      cwd: optionalToolField(path),
      timeoutMs: optionalToolField(positive(MAX_BASH_TIMEOUT_MS)),
    }),
    outputSchema: toolObject(
      {
        cwd: path,
        stdout: boundedText(MAX_OUTPUT_BYTES, "UTF-8 bytes", true),
        stderr: boundedText(MAX_OUTPUT_BYTES, "UTF-8 bytes", true),
        exitCode: wireUnion([count, nullValue]),
        signal: wireUnion([path, nullValue]),
        timedOut: wireBoolean(),
        truncated: wireBoolean(),
      },
      ({ stdout, stderr }) => checkOutputBytes([stdout, stderr])
    ),
    run: (input, context) =>
      environmentOperation(context, () => context.environment.bash(input, context)),
    action: (input) =>
      `Run bash ${toolPreview(input.command)}${input.cwd ? ` in ${toolPreview(input.cwd)}` : ""}`,
    summarize: (result) =>
      `exit ${result.exitCode ?? result.signal ?? "unknown"}${result.timedOut ? ", timed out" : ""}${result.truncated ? ", output truncated" : ""}`,
  }),
  list: defineToolWithActivity({
    replay: "safe",
    description: `List up to ${MAX_LIST_ENTRIES} entries in filename order, defaulting to the run cwd. Retained names are capped at ${outputLimit}. Return names and file/directory/symlink kinds. Use null for the default path.`,
    inputSchema: toolObject({ path: optionalToolField(path) }),
    outputSchema: toolObject({
      path,
      entries: listEntries,
      truncated: wireBoolean(),
    }),
    run: list,
    dryRun: list,
    action: (input) => `List ${toolPreview(input.path ?? ".")}`,
    summarize: (result) =>
      `${result.entries.length} ${result.entries.length === 1 ? "entry" : "entries"}${result.truncated ? ", truncated" : ""}`,
  }),
  search: defineToolWithActivity({
    replay: "safe",
    description: `Search for literal, case-sensitive text in a file or directory (default run cwd), traversing entries in filename order. Skip .git, node_modules and nested symlinks. Count binary/oversized files (over ${fileLimit}) and unavailable descendants in skippedFiles. Examine at most ${MAX_SEARCH_ENTRIES} entries and ${MAX_SEARCH_DEPTH} directory levels; return up to ${MAX_SEARCH_MATCHES} matching lines and ${outputLimit}. Long-line snippets shift to the match and cap at ${MAX_SEARCH_SNIPPET_BYTES} bytes. Use null for the default path.`,
    inputSchema: toolObject({
      query: boundedText(4096, "code units"),
      path: optionalToolField(path),
    }),
    outputSchema: toolObject({
      matches: searchMatches,
      truncated: wireBoolean(),
      skippedFiles: count,
    }),
    run: search,
    dryRun: search,
    action: (input) => `Search ${toolPreview(input.query)} in ${toolPreview(input.path ?? ".")}`,
    summarize: (result) =>
      `${result.matches.length} ${result.matches.length === 1 ? "match" : "matches"}${result.truncated ? ", truncated" : ""}, ${result.skippedFiles} files skipped`,
  }),
} satisfies Record<DefaultAgentToolName, unknown>);

/** The read, write, edit, bash, list and search tools included in every agent. */
export type DefaultAgentTools = typeof defaultTools;
