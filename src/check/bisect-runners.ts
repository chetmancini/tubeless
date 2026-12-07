import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isJsonObject } from "../utilities/canonical-json.js";
import type { NodeCheckBisectRunner } from "../utilities/node-check/bisect.js";
import { isGitObjectId } from "../utilities/node-check/data.js";
import { checkGitEnvironment, readCheckGit } from "./git.js";
import { captureCheckProcess, runCheckProcess } from "./process.js";

type RunnerOptions = {
  cwd: string;
  timeoutMs?: number;
  stderr?: (text: string) => void;
};

function checkTimeout(timeout: number): void {
  if (!Number.isInteger(timeout) || timeout < 1 || timeout > 2_147_483_647)
    throw new TypeError(
      "Bisect process timeout must be a positive 32-bit integer in milliseconds."
    );
}

/** Run a trusted predicate in a fresh checkout per probe. Exit 0 for pass and 1 for fail. */
export function createLocalNodeCheckBisectRunner({
  cwd,
  argv,
  timeoutMs = 120_000,
  stderr,
}: RunnerOptions & { argv: readonly string[] }): NodeCheckBisectRunner {
  const source = resolve(cwd);
  const command = [...argv];
  if (!command[0]) throw new TypeError("A local bisect predicate command is required.");
  checkTimeout(timeoutMs);
  return async (commit, signal) => {
    if (!isGitObjectId(commit)) throw new TypeError("A full Git commit ID is required.");
    signal?.throwIfAborted();
    const root = await mkdtemp(join(tmpdir(), "tubeless-bisect-"));
    try {
      const checkout = join(root, "source");
      const repository = (
        await readCheckGit({ cwd: source, signal }, ["rev-parse", "--show-toplevel"])
      ).slice(0, -1);
      await readCheckGit({ cwd: root, signal }, [
        "clone",
        "--quiet",
        "--shared",
        "--no-checkout",
        "--template=",
        "--",
        repository,
        checkout,
      ]);
      await readCheckGit({ cwd: checkout, signal }, [
        "checkout",
        "--quiet",
        "--detach",
        "--no-recurse-submodules",
        commit,
        "--",
      ]);
      const observed = await runCheckProcess(command, timeoutMs, {
        cwd: checkout,
        signal,
        stderr,
        env: checkGitEnvironment(),
      });
      signal?.throwIfAborted();
      if (observed.status === "exited") {
        if (observed.exitCode === 0) return "passed";
        if (observed.exitCode === 1) return "failed";
      }
      return "inconclusive";
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  };
}

/** Run a Cloud pipeline pinned to the probe commit. A completed pipeline returns the predicate verdict as its result. */
export function createCloudNodeCheckBisectRunner({
  cwd,
  workspace,
  pipelineId,
  host,
  timeoutMs = 1_800_000,
  stderr,
}: RunnerOptions & {
  workspace: string;
  pipelineId: string;
  host?: string;
}): NodeCheckBisectRunner {
  checkTimeout(timeoutMs);
  if (!workspace || !pipelineId)
    throw new TypeError("Cloud bisect requires a workspace and pipeline ID.");
  return async (commit, signal) => {
    if (!isGitObjectId(commit)) throw new TypeError("A full Git commit ID is required.");
    signal?.throwIfAborted();
    const observed = await captureCheckProcess(
      [
        "tubeless",
        "cloud",
        "run",
        `--id=${pipelineId}`,
        `--workspace=${workspace}`,
        `--ref=${commit}`,
        "--json",
        ...(host ? [`--host=${host}`] : []),
      ],
      timeoutMs,
      { cwd, signal, stderr, maxStdoutBytes: 4 * 1024 * 1024 }
    );
    signal?.throwIfAborted();
    if (observed.status !== "exited" || observed.exitCode !== 0 || !observed.outputComplete)
      return "inconclusive";
    let run: unknown;
    try {
      run = JSON.parse(observed.stdout);
    } catch {
      return "inconclusive";
    }
    if (
      isJsonObject(run) &&
      run.pipelineId === pipelineId &&
      run.commit === commit &&
      run.status === "completed" &&
      (run.result === "passed" || run.result === "failed")
    )
      return run.result;
    return "inconclusive";
  };
}
