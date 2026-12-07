import { expect, it, vi } from "vitest";
import { bisectNodeCheckCommits } from "./bisect.js";

const commits = Array.from({ length: 257 }, (_, index) => index.toString(16).padStart(40, "0"));

it("finds the first bad commit in logarithmic probes, including both verified endpoints", async () => {
  const firstBad = 151;
  const result = await bisectNodeCheckCommits(commits, async (commit) =>
    commits.indexOf(commit) < firstBad ? "passed" : "failed"
  );
  expect(result).toMatchObject({
    outcome: "found",
    lastGood: commits[firstBad - 1],
    firstBad: commits[firstBad],
  });
  expect(result.probes.slice(0, 2)).toEqual([
    { commit: commits[0], verdict: "passed" },
    { commit: commits.at(-1), verdict: "failed" },
  ]);
  expect(result.probes).toHaveLength(10);
});

it("stops on invalid endpoints or inconclusive midpoints", async () => {
  const invalid = await bisectNodeCheckCommits(commits, async () => "passed");
  expect(invalid).toMatchObject({ outcome: "invalid-endpoints", commit: commits.at(-1) });
  const run = vi
    .fn()
    .mockResolvedValueOnce("passed")
    .mockResolvedValueOnce("failed")
    .mockResolvedValueOnce("inconclusive");
  expect(await bisectNodeCheckCommits(commits, run)).toMatchObject({
    outcome: "inconclusive",
    lastGood: commits[0],
    firstBad: commits.at(-1),
    commit: commits[128],
  });
  expect(run).toHaveBeenCalledTimes(3);
  const signal = AbortSignal.abort();
  await expect(bisectNodeCheckCommits(commits, run, { signal })).rejects.toMatchObject({
    name: "AbortError",
  });
  expect(run).toHaveBeenCalledTimes(3);
});
