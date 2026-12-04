import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { isNodeCheckFilePath } from "../utilities/node-check/files.js";

/** Translate a Vitest-discovered module ID into a repository-relative path. */
export function repositoryPath(root: string, file: string): string {
  const path = relative(root, file);
  if (!isAbsolute(file) || !isNodeCheckFilePath(path))
    throw new TypeError("Vitest discovered an invalid or out-of-root file path.");
  return path;
}

/** Require a repository path to resolve to itself as a regular file, never a symlink. */
export async function requireRegularFile(root: string, path: string): Promise<void> {
  const file = resolve(root, path);
  if ((await realpath(file)) !== file || !(await lstat(file)).isFile())
    throw new TypeError(`Vitest file must be a regular file without symlinks: ${path}.`);
}

/** Stream a file into the compact SHA-256/base64url identity recorded by inventories. */
export async function fileDigest(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("base64url");
}
