import { expect, it } from "vitest";
import { pipelineFromHistory, scopeForRun } from "./navigation.js";

it("keeps the list scope for listed runs and follows unlisted runs to their pipeline", () => {
  const listed = [{ runId: "a" }, { runId: "b" }];
  const detail = {
    ancestors: [{ runId: "parent", pipelineId: "enrich" }],
    children: [{ runId: "child", pipelineId: "read-page" }],
  };
  expect(scopeForRun("b", undefined, listed, detail, "enrich")).toBeUndefined();
  expect(scopeForRun("b", "import", listed, detail, "enrich")).toBe("import");
  expect(scopeForRun("parent", "import", listed, detail)).toBe("enrich");
  expect(scopeForRun("child", undefined, listed, detail)).toBe("read-page");
  expect(scopeForRun("other", undefined, listed, detail, "write")).toBe("write");
  expect(scopeForRun("missing", "import", listed, detail)).toBeUndefined();
});

it("keeps pipelines past the sidebar limit reachable from recorded history", () => {
  const definition = {
    activeRuns: 0,
    firstSeenAtMs: 1,
    lastSeenAtMs: 1,
    pipelineId: "old",
    runCount: 1,
  };
  const empty = { definitions: [], matchingRootCount: 0 };
  const recorded = { pipelineId: "old", name: "old" };
  const matching = { ...empty, matchingRootCount: 3 };
  const scope = { pipelineId: "old" };
  expect(pipelineFromHistory("old", { ...empty, definitions: [definition] })).toEqual(recorded);
  expect(pipelineFromHistory("old", matching, scope)).toEqual(recorded);
  expect(pipelineFromHistory("old", matching, { pipelineId: "other" })).toBeUndefined();
  expect(pipelineFromHistory("old", empty, scope)).toBeUndefined();
  expect(pipelineFromHistory("old", empty, { ...scope, query: "search" })).toEqual(recorded);
  expect(pipelineFromHistory("old", empty, { query: "search" })).toBeUndefined();
  expect(pipelineFromHistory("old", null, scope)).toBeUndefined();
});
