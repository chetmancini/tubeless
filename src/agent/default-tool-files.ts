import {
  access,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readdir,
  readlink,
  realpath,
  rename,
  rm,
  stat,
} from "node:fs/promises";
import { constants } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import type { PipelineStepContext } from "../core/pipeline-types.js";
import { throwIfAborted } from "../utilities/abort.js";
import { ToolError } from "./tool-error.js";
import {
  DEFAULT_READ_LINES,
  MAX_FILE_BYTES,
  MAX_LIST_ENTRIES,
  MAX_OUTPUT_BYTES,
  MAX_SEARCH_DEPTH,
  MAX_SEARCH_ENTRIES,
  MAX_SEARCH_MATCHES,
  MAX_SEARCH_SNIPPET_BYTES,
} from "./default-tool-limits.js";
import { clippedText } from "./default-tool-text.js";

type Context = Pick<PipelineStepContext<object>, "cwd" | "signal">;

async function sortedEntries(path: string, signal?: AbortSignal) {
  throwIfAborted(signal, "List files");
  const entries = await readdir(path, { withFileTypes: true });
  throwIfAborted(signal, "List files");
  return entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

function unavailableEntry(error: unknown) {
  return (
    error instanceof Error &&
    "code" in error &&
    typeof error.code === "string" &&
    ["EACCES", "EPERM", "ENOENT", "ENOTDIR"].includes(error.code)
  );
}

async function fileOperation<T>(context: Context, work: () => Promise<T>): Promise<T> {
  throwIfAborted(context.signal, "Agent tool");
  try {
    const result = await work();
    throwIfAborted(context.signal, "Agent tool");
    return result;
  } catch (error) {
    throwIfAborted(context.signal, "Agent tool");
    if (error instanceof Error && "code" in error && typeof error.code === "string")
      throw new ToolError(error.code, clippedText(error.message, 4096).text);
    throw error;
  }
}

async function readText(path: string, signal?: AbortSignal): Promise<string> {
  throwIfAborted(signal, "Read file");
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile()) throw new ToolError("NOT_FILE", "Expected a regular file");
    if (info.size > MAX_FILE_BYTES) throw new ToolError("FILE_TOO_LARGE", "File exceeds 1 MiB");
    const buffer = Buffer.alloc(MAX_FILE_BYTES + 1);
    let length = 0;
    while (length < buffer.length) {
      throwIfAborted(signal, "Read file");
      const { bytesRead } = await file.read(buffer, length, buffer.length - length, null);
      if (bytesRead === 0) break;
      length += bytesRead;
    }
    if (length > MAX_FILE_BYTES) throw new ToolError("FILE_TOO_LARGE", "File exceeds 1 MiB");
    const bytes = buffer.subarray(0, length);
    if (bytes.includes(0)) throw new ToolError("NOT_TEXT", "Expected a UTF-8 text file");
    try {
      return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      throw new ToolError("NOT_TEXT", "Expected a UTF-8 text file");
    }
  } finally {
    await file.close();
  }
}

export async function readTool(
  input: { path: string; startLine?: number | null; maxLines?: number | null },
  context: Context
) {
  return fileOperation(context, async () => {
    const path = resolve(context.cwd, input.path);
    const text = await readText(path, context.signal);
    const parts = text.length === 0 ? [] : text.split(/(\r?\n)/);
    const totalLines = Math.ceil(parts.length / 2);
    const startLine = input.startLine ?? 1;
    const selected = parts.slice(
      (startLine - 1) * 2,
      (startLine - 1 + (input.maxLines ?? DEFAULT_READ_LINES)) * 2 - 1
    );
    const content = clippedText(selected.join(""));
    let endLine =
      selected.length === 0 ? startLine - 1 : startLine + content.text.split("\n").length - 1;
    if (content.truncated && content.text.endsWith("\n")) endLine--;
    return {
      path,
      content: content.text,
      startLine,
      endLine,
      totalLines,
      truncated: content.truncated || endLine < totalLines,
    };
  });
}

async function writeDestination(requestedPath: string, signal?: AbortSignal) {
  let path = requestedPath;
  for (let links = 0; ; links++) {
    throwIfAborted(signal, "Write file");
    await mkdir(dirname(path), { recursive: true });
    const trailingSeparator = path.endsWith(sep) || path.endsWith("/") ? sep : "";
    path = join(await realpath(dirname(path)), basename(path)) + trailingSeparator;
    const info = await lstat(path).catch((error: unknown) => {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
      throw error;
    });
    if (!info?.isSymbolicLink()) return { destination: path, info };
    if (links === 40) throw new ToolError("ELOOP", "Too many symbolic links");
    const target = await readlink(path);
    // Let the filesystem resolve directory symlinks before interpreting any '..'.
    path = isAbsolute(target) ? target : `${dirname(path)}${sep}${target}`;
  }
}

const pathLocks = new Map<string, Promise<void>>();

export async function lockKey(path: string): Promise<string> {
  const target = await realpath(path).catch(() => undefined);
  if (target) return target;
  // A file that does not exist yet has no canonical path of its own, so
  // canonicalize its parent: aliased directories must share one lock.
  return realpath(dirname(path))
    .then((parent) => join(parent, basename(path)))
    .catch(() => path);
}

async function withPathLock<T>(path: string, work: () => Promise<T>): Promise<T> {
  const key = await lockKey(path);
  const previous = pathLocks.get(key) ?? Promise.resolve();
  const current = previous.then(work);
  const settled = current.then(
    () => undefined,
    () => undefined
  );
  pathLocks.set(key, settled);
  try {
    return await current;
  } finally {
    if (pathLocks.get(key) === settled) pathLocks.delete(key);
  }
}

async function writeContent(path: string, content: string, context: Context) {
  const bytes = Buffer.byteLength(content);
  if (bytes > MAX_FILE_BYTES) throw new ToolError("FILE_TOO_LARGE", "Content exceeds 1 MiB");
  const { destination, info } = await writeDestination(path, context.signal);
  if (info && !info.isFile()) throw new ToolError("NOT_FILE", "Expected a regular file");
  if (info) await access(destination, constants.W_OK);
  const staging = await mkdtemp(join(dirname(destination), ".tubeless-write-"));
  try {
    const temporary = join(staging, "content");
    const file = await open(temporary, "wx", info ? info.mode & 0o7777 : 0o666);
    try {
      await file.writeFile(content, { encoding: "utf8", signal: context.signal });
      if (info) {
        await file.chown(info.uid, info.gid);
        // Creation and ownership changes can alter mode bits; restore them last.
        await file.chmod(info.mode & 0o7777);
      }
    } finally {
      await file.close();
    }
    throwIfAborted(context.signal, "Write file");
    await rename(temporary, destination);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
  return { path, bytes };
}

export async function writeTool(input: { path: string; content: string }, context: Context) {
  return fileOperation(context, async () => {
    const path = resolve(context.cwd, input.path);
    return withPathLock(path, () => writeContent(path, input.content, context));
  });
}

export async function editTool(
  input: { path: string; oldText: string; newText: string },
  context: Context
) {
  return fileOperation(context, async () => {
    const path = resolve(context.cwd, input.path);
    return withPathLock(path, async () => {
      const text = await readText(path, context.signal);
      const index = text.indexOf(input.oldText);
      if (index < 0) throw new ToolError("EDIT_NOT_FOUND", "oldText does not occur in the file");
      if (text.includes(input.oldText, index + 1))
        throw new ToolError(
          "EDIT_AMBIGUOUS",
          "oldText occurs more than once; include more context"
        );
      const content =
        text.slice(0, index) + input.newText + text.slice(index + input.oldText.length);
      return writeContent(path, content, context);
    });
  });
}

export async function listTool(input: { path?: string | null }, context: Context) {
  return fileOperation(context, async () => {
    const path = resolve(context.cwd, input.path ?? ".");
    const entries: { name: string; kind: "file" | "directory" | "symlink" | "other" }[] = [];
    let truncated = false;
    let bytes = 0;
    for (const entry of await sortedEntries(path, context.signal)) {
      throwIfAborted(context.signal, "List files");
      bytes += Buffer.byteLength(entry.name);
      if (entries.length === MAX_LIST_ENTRIES || bytes > MAX_OUTPUT_BYTES) {
        truncated = true;
        break;
      }
      entries.push({
        name: entry.name,
        kind: entry.isSymbolicLink()
          ? "symlink"
          : entry.isDirectory()
            ? "directory"
            : entry.isFile()
              ? "file"
              : "other",
      });
    }
    return { path, entries, truncated };
  });
}

export async function searchTool(input: { query: string; path?: string | null }, context: Context) {
  return fileOperation(context, async () => {
    const root = resolve(context.cwd, input.path ?? ".");
    const matches: { path: string; line: number; text: string }[] = [];
    let entries = 0;
    let bytes = 0;
    let truncated = false;
    let skippedFiles = 0;
    function collectFileMatches(path: string, read: PromiseSettledResult<string>) {
      let text: string;
      try {
        if (read.status === "rejected") throw read.reason;
        text = read.value;
      } catch (error) {
        throwIfAborted(context.signal, "Search files");
        if (
          error instanceof ToolError &&
          ["FILE_TOO_LARGE", "NOT_TEXT", "NOT_FILE"].includes(error.code)
        ) {
          skippedFiles++;
          return;
        }
        throw error;
      }
      const lines = text.split(/\r?\n/);
      for (let index = 0; index < lines.length; index++) {
        const source = lines[index];
        const match = source.indexOf(input.query);
        if (match < 0) continue;
        const line = clippedText(source, MAX_SEARCH_SNIPPET_BYTES);
        if (line.truncated && !line.text.includes(input.query))
          line.text = clippedText(source.slice(match), MAX_SEARCH_SNIPPET_BYTES).text;
        bytes += Buffer.byteLength(path) + Buffer.byteLength(line.text);
        if (matches.length === MAX_SEARCH_MATCHES || bytes > MAX_OUTPUT_BYTES) {
          truncated = true;
          return;
        }
        matches.push({ path, line: index + 1, text: line.text });
        if (line.truncated) truncated = true;
      }
    }
    async function walk(path: string, depth: number): Promise<void> {
      if (depth > MAX_SEARCH_DEPTH) {
        truncated = true;
        return;
      }
      const children = await sortedEntries(path, context.signal);
      for (let index = 0; index < children.length; index++) {
        const entry = children[index];
        throwIfAborted(context.signal, "Search files");
        if (
          ++entries > MAX_SEARCH_ENTRIES ||
          matches.length >= MAX_SEARCH_MATCHES ||
          bytes > MAX_OUTPUT_BYTES
        ) {
          truncated = true;
          return;
        }
        try {
          if (entry.isDirectory() && entry.name !== ".git" && entry.name !== "node_modules")
            await walk(join(path, entry.name), depth + 1);
          else if (entry.isFile()) {
            const files = [entry];
            while (
              files.length < 4 &&
              entries + files.length <= MAX_SEARCH_ENTRIES &&
              children[index + files.length]?.isFile()
            )
              files.push(children[index + files.length]);
            const reads = await Promise.allSettled(
              files.map((file) => readText(join(path, file.name), context.signal))
            );
            for (let offset = 0; offset < files.length; offset++) {
              throwIfAborted(context.signal, "Search files");
              if (offset > 0) {
                if (
                  ++entries > MAX_SEARCH_ENTRIES ||
                  matches.length >= MAX_SEARCH_MATCHES ||
                  bytes > MAX_OUTPUT_BYTES
                ) {
                  truncated = true;
                  return;
                }
              }
              try {
                collectFileMatches(join(path, files[offset].name), reads[offset]);
              } catch (error) {
                throwIfAborted(context.signal, "Search files");
                if (!unavailableEntry(error)) throw error;
                skippedFiles++;
              }
            }
            index += files.length - 1;
          } else if (!entry.isDirectory() && !entry.isSymbolicLink()) skippedFiles++;
        } catch (error) {
          throwIfAborted(context.signal, "Search files");
          if (!unavailableEntry(error)) throw error;
          skippedFiles++;
        }
      }
    }
    if ((await stat(root)).isFile()) {
      const [read] = await Promise.allSettled([readText(root, context.signal)]);
      collectFileMatches(root, read);
    } else await walk(root, 0);
    return { matches, truncated, skippedFiles };
  });
}
