import { expect, it, vi } from "vitest";
import { retryNodeCheckFiles } from "./flake.js";
import type { NodeCheckFileCompletion } from "./files.js";

const request = {
  version: 1,
  mode: "selected",
  stepId: "test",
  files: ["a.js", "b.js", "c.js"],
} as const;
function completion(
  path: string,
  state: NodeCheckFileCompletion["state"]
): NodeCheckFileCompletion {
  return { path, state, durationMs: null };
}

it("retries only failures and retains a separate flake result and evidence", async () => {
  const run = vi
    .fn()
    .mockResolvedValueOnce([
      completion("c.js", "passed"),
      completion("a.js", "failed"),
      completion("b.js", "failed"),
    ])
    .mockResolvedValueOnce([completion("a.js", "passed"), completion("b.js", "failed")])
    .mockResolvedValueOnce([completion("b.js", "failed")]);
  const result = await retryNodeCheckFiles(request, run, { retries: 2 });
  expect(result.attempts.map(({ request }) => request.files)).toEqual([
    ["a.js", "b.js", "c.js"],
    ["a.js", "b.js"],
    ["b.js"],
  ]);
  expect(result.files).toEqual([
    { path: "a.js", outcome: "flaky" },
    { path: "b.js", outcome: "failed" },
    { path: "c.js", outcome: "passed" },
  ]);
});

it("requires exact, conclusive observations and respects cancellation", async () => {
  const one = { ...request, files: ["a.js"] };
  const unavailable = vi.fn().mockResolvedValue(null);
  expect((await retryNodeCheckFiles(one, unavailable)).files).toEqual([
    { path: "a.js", outcome: "inconclusive" },
  ]);
  expect(unavailable).toHaveBeenCalledTimes(1);
  await expect(
    retryNodeCheckFiles(one, async () => [completion("b.js", "passed")])
  ).rejects.toThrow(/exact requested scope/);
  const skipped = vi
    .fn()
    .mockResolvedValueOnce([completion("a.js", "failed")])
    .mockResolvedValueOnce([completion("a.js", "skipped")]);
  expect((await retryNodeCheckFiles(one, skipped)).files).toEqual([
    { path: "a.js", outcome: "inconclusive" },
  ]);
  const controller = new AbortController();
  const interrupted = retryNodeCheckFiles(
    one,
    async () => {
      controller.abort();
      return [completion("a.js", "failed")];
    },
    { signal: controller.signal }
  );
  await expect(interrupted).rejects.toMatchObject({ name: "AbortError" });
});

it("keeps the admitted request independent of the runner's mutable input", async () => {
  const single = { ...request, files: ["a.js"] };
  const result = await retryNodeCheckFiles(single, async (received) => {
    Object.assign(received, { stepId: "other" });
    Object.assign(received.files, ["b.js"]);
    return [completion("a.js", "passed")];
  });
  expect(result.attempts[0].request).toEqual(single);
  expect(result.files).toEqual([{ path: "a.js", outcome: "passed" }]);
  await expect(
    retryNodeCheckFiles(single, async (received) => {
      Object.assign(received.files, ["b.js"]);
      return [completion("b.js", "passed")];
    })
  ).rejects.toThrow(/exact requested scope/);
});
