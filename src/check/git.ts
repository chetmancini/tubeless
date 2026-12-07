import { isGitObjectId } from "../utilities/node-check/data.js";
import { isNodeCheckFilePath } from "../utilities/node-check/files.js";
import { captureCheckProcess, checkProcessEnvironment } from "./process.js";

type GitContext = { cwd: string; signal?: AbortSignal };

export function checkGitEnvironment(): Record<string, string | undefined> {
  const env = checkProcessEnvironment();
  // Git hooks inherit repository-local overrides that would otherwise follow a probe into its clone.
  for (const key of [
    "GIT_ALTERNATE_OBJECT_DIRECTORIES",
    "GIT_COMMON_DIR",
    "GIT_CONFIG",
    "GIT_CONFIG_COUNT",
    "GIT_CONFIG_PARAMETERS",
    "GIT_DIR",
    "GIT_GRAFT_FILE",
    "GIT_IMPLICIT_WORK_TREE",
    "GIT_INDEX_FILE",
    "GIT_NAMESPACE",
    "GIT_NO_REPLACE_OBJECTS",
    "GIT_OBJECT_DIRECTORY",
    "GIT_PREFIX",
    "GIT_REPLACE_REF_BASE",
    "GIT_SHALLOW_FILE",
    "GIT_WORK_TREE",
  ])
    env[key] = undefined;
  return env;
}

export async function readCheckGit(
  { cwd, signal }: GitContext,
  args: readonly string[]
): Promise<string> {
  const result = await captureCheckProcess(
    ["git", "--no-replace-objects", "-c", "core.hooksPath=/dev/null", ...args],
    30_000,
    { cwd, signal, env: checkGitEnvironment(), maxStdoutBytes: 8 * 1024 * 1024 }
  );
  signal?.throwIfAborted();
  if (result.status !== "exited" || result.exitCode !== 0 || !result.outputComplete)
    throw new Error(`Git ${args[0]} failed or returned incomplete output.`);
  return result.stdout;
}

async function resolveCommit(context: GitContext, revision: string): Promise<string> {
  const commit = (
    await readCheckGit(context, [
      "rev-parse",
      "--verify",
      "--end-of-options",
      `${revision}^{commit}`,
    ])
  ).trim();
  if (!isGitObjectId(commit)) throw new TypeError("Git did not resolve a full commit ID.");
  return commit;
}

/** Read repository-relative changes between two commits, including both sides of renames. */
export async function readNodeCheckGitDiff(
  context: GitContext,
  base: string,
  head: string
): Promise<string[]> {
  const [from, to] = await Promise.all([
    resolveCommit(context, base),
    resolveCommit(context, head),
  ]);
  const output = await readCheckGit(context, [
    "diff",
    "--name-only",
    "-z",
    "--no-relative",
    "--no-renames",
    "--no-ext-diff",
    "--no-textconv",
    "--ignore-submodules=none",
    from,
    to,
    "--",
  ]);
  const files = output.split("\0");
  if (
    files.pop() !== "" ||
    files.some((file) => file.includes("\uFFFD") || !isNodeCheckFilePath(file))
  )
    throw new TypeError("Git diff contains unsupported repository paths.");
  return files.sort();
}

/** Read an inclusive, oldest-first range on the bad commit's first-parent chain. */
export async function readNodeCheckBisectCommits(
  context: GitContext,
  good: string,
  bad: string
): Promise<string[]> {
  const [from, to] = await Promise.all([resolveCommit(context, good), resolveCommit(context, bad)]);
  if (from === to) throw new TypeError("Bisect endpoints must be different commits.");
  const commits = (
    await readCheckGit(context, ["rev-list", "--first-parent", "--reverse", `${from}..${to}`, "--"])
  )
    .trim()
    .split("\n");
  if (
    commits.at(-1) !== to ||
    !commits.every(isGitObjectId) ||
    (await resolveCommit(context, `${commits[0]}^1`)) !== from
  )
    throw new TypeError("The good commit must precede the bad commit on its first-parent chain.");
  return [from, ...commits];
}
