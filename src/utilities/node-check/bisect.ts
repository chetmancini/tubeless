import { isGitObjectId } from "./data.js";

/** One verified predicate result for an exact commit, or an unavailable verdict. */
export type NodeCheckBisectVerdict = "passed" | "failed" | "inconclusive";

/** Execute the same regression predicate against a full Git commit ID. */
export type NodeCheckBisectRunner = (
  commit: string,
  signal?: AbortSignal
) => Promise<NodeCheckBisectVerdict>;

type Probe = { commit: string; verdict: NodeCheckBisectVerdict };

/** The bisect boundary and the order of observed probes. */
export type NodeCheckBisectResult = { probes: Probe[] } & (
  | { outcome: "found"; lastGood: string; firstBad: string }
  | { outcome: "inconclusive"; lastGood: string; firstBad: string; commit: string }
  | { outcome: "invalid-endpoints"; commit: string }
);

/** Bisect an oldest-to-newest commit chain with one monotonic pass-to-fail transition. */
export async function bisectNodeCheckCommits(
  commits: readonly string[],
  run: NodeCheckBisectRunner,
  { signal }: { signal?: AbortSignal } = {}
): Promise<NodeCheckBisectResult> {
  const chain = [...commits];
  if (
    chain.length < 2 ||
    chain.some((commit) => !isGitObjectId(commit) || commit.length !== chain[0].length) ||
    new Set(chain).size !== chain.length
  )
    throw new TypeError(
      "Bisect requires at least two distinct, full Git commit IDs of one format."
    );
  const probes: Probe[] = [];
  const probe = async (commit: string): Promise<NodeCheckBisectVerdict> => {
    signal?.throwIfAborted();
    const verdict = await run(commit, signal);
    signal?.throwIfAborted();
    if (verdict !== "passed" && verdict !== "failed" && verdict !== "inconclusive")
      throw new TypeError("Invalid bisect runner verdict.");
    probes.push({ commit, verdict });
    return verdict;
  };

  let low = 0;
  let high = chain.length - 1;
  for (const [commit, expected] of [
    [chain[low], "passed"],
    [chain[high], "failed"],
  ]) {
    if ((await probe(commit)) !== expected) return { outcome: "invalid-endpoints", commit, probes };
  }
  while (high - low > 1) {
    const mid = low + Math.floor((high - low) / 2);
    const commit = chain[mid];
    const verdict = await probe(commit);
    if (verdict === "inconclusive")
      return {
        outcome: "inconclusive",
        lastGood: chain[low],
        firstBad: chain[high],
        commit,
        probes,
      };
    if (verdict === "passed") low = mid;
    else high = mid;
  }
  return { outcome: "found", lastGood: chain[low], firstBad: chain[high], probes };
}
