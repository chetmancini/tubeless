import { decodeFileCompletions, matchesFileCompletions } from "./file-completion.js";
import {
  decodeNodeCheckFileRequest,
  type NodeCheckFileCompletion,
  type NodeCheckSelectedRequest,
} from "./files.js";

/** Run exactly the requested files and return verified completions, or null for an inconclusive run. */
export type NodeCheckRetryRunner = (
  request: NodeCheckSelectedRequest,
  signal?: AbortSignal
) => Promise<readonly NodeCheckFileCompletion[] | null>;

/** File-level outcomes and the exact observations used to classify them. */
export interface NodeCheckFlakeResult {
  files: {
    path: string;
    outcome: "passed" | "failed" | "skipped" | "flaky" | "inconclusive";
  }[];
  attempts: {
    request: NodeCheckSelectedRequest;
    files: NodeCheckFileCompletion[] | null;
  }[];
}

/** Retry only verified failures, classifying a failure followed by a pass as a flake. */
export async function retryNodeCheckFiles(
  input: NodeCheckSelectedRequest,
  run: NodeCheckRetryRunner,
  { retries = 1, signal }: { retries?: number; signal?: AbortSignal } = {}
): Promise<NodeCheckFlakeResult> {
  const request = decodeNodeCheckFileRequest(input);
  if (request.mode !== "selected")
    throw new TypeError("Retries require an exact selected request.");
  if (!Number.isInteger(retries) || retries < 0 || retries > 10)
    throw new TypeError("Retry count must be an integer between 0 and 10.");

  const result: NodeCheckFlakeResult = {
    files: request.files.map((path) => ({ path, outcome: "inconclusive" })),
    attempts: [],
  };
  let pending = result.files;
  for (let attempt = 0; attempt <= retries && pending.length; attempt++) {
    signal?.throwIfAborted();
    const paths = pending.map(({ path }) => path);
    const selected = { ...request, files: paths };
    const observed = await run({ ...selected, files: [...paths] }, signal);
    signal?.throwIfAborted();
    const files = observed === null ? null : decodeFileCompletions(observed);
    if (files && !matchesFileCompletions(files, paths))
      throw new TypeError("Retry runner returned completions outside the exact requested scope.");
    result.attempts.push({ request: selected, files });

    const failed: typeof pending = [];
    for (const [position, file] of pending.entries()) {
      const state = files?.[position].state;
      file.outcome = state ?? "inconclusive";
      if (state === "failed") failed.push(file);
      else if (attempt > 0) file.outcome = state === "passed" ? "flaky" : "inconclusive";
    }
    pending = failed;
  }
  return result;
}
