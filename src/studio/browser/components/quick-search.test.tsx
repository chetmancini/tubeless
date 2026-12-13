import { renderToString } from "preact-render-to-string";
import { expect, it } from "vitest";
import { studioSnapshot } from "../../server/listener.test-support.js";
import { run } from "../graph/graph.test-support.js";
import { QuickSearch } from "./quick-search.js";
import { searchIndex, searchGroups } from "../search.js";
import { pipelineCatalog } from "../pipeline-catalog.js";

const snapshot = studioSnapshot([
  run({ runId: "result-001", pipelineId: "import", status: "failed", startedAtMs: 10 }),
  run({ runId: "in-flight", pipelineId: "import", startedAtMs: 30 }),
  run({
    runId: "child",
    pipelineId: "enrich",
    parentRunId: "in-flight",
    startedAtMs: 20,
    status: "completed",
  }),
]);
const catalog = pipelineCatalog(
  [{ id: "import", name: "Load records", canPlan: false, parameters: [] }],
  snapshot.pipelines
);
const data = { catalog, live: snapshot.activeRootRuns, nowMs: 60030 };
const index = searchIndex(catalog, data.live);
const results = (query: string) => searchGroups(index, query).flatMap((group) => group.items);

it("links to global pages, live work and finished runs in their own pipeline scopes", () => {
  expect(results("").map((item) => item.route)).toEqual([
    {},
    { history: true },
    { pipelineId: "import", runId: "in-flight" },
    { pipelineId: "import" },
    { pipelineId: "enrich" },
    { pipelineId: "enrich", runId: "child" },
    { pipelineId: "import", runId: "result-001" },
  ]);
  expect(results("  LoAd RECords ")[0]).toMatchObject({ label: "Load records" });
  expect(results("IMPORT")[0].route).toEqual({ pipelineId: "import", runId: "in-flight" });
  expect(results("result-001")[0]).toMatchObject({
    status: "failed",
    detail: { runId: "result-001", startedAtMs: 10 },
  });
  expect(results("failed")[0].route).toEqual({ pipelineId: "import", runId: "result-001" });
});

it("keeps full-history search available when there are no local matches", () => {
  expect(results("  Request-ABC ")).toMatchObject([
    { route: { history: true }, query: "Request-ABC" },
  ]);
  expect(results("   ").some((item) => item.query)).toBe(false);
});

it("ranks exact identifiers before substring matches and bounds results", () => {
  const many = Array.from({ length: 20 }, (_, index) => ({
    id: "item-" + index,
    canPlan: false,
    parameters: [],
    name: "Item " + index,
  }));
  const manyPipelines = pipelineCatalog(
    [...many, { id: "item", name: "Exact", canPlan: false, parameters: [] }],
    []
  );
  const groups = searchGroups(searchIndex(manyPipelines, []), "item");
  const matches = groups.find((group) => group.label === "Pipelines")!.items;
  expect(matches).toHaveLength(8);
  expect(matches[0].label).toBe("Exact");
});

it("connects the search field to its list and initial selection", () => {
  const markup = renderToString(<QuickSearch {...data} onClose={() => {}} onSelect={() => {}} />);
  expect(markup).toContain("result-001 · 1m ago");
  const list = markup.match(/aria-controls="([^"]+)"/)?.[1];
  const active = markup.match(/aria-activedescendant="([^"]+)"/)?.[1];
  expect(markup).toContain(`id="${list}" role="listbox"`);
  expect(markup).toContain(`id="${active}" aria-selected="true"`);
});

it("keeps a finished parent with live descendants selectable in both groups", () => {
  const mixed = studioSnapshot([
    run({ runId: "parent", pipelineId: "import", status: "completed" }),
    run({ runId: "child", pipelineId: "enrich", parentRunId: "parent" }),
  ]);
  const entries = pipelineCatalog([], mixed.pipelines);
  const both = searchGroups(searchIndex(entries, mixed.activeRootRuns), "parent")
    .flatMap((group) => group.items)
    .filter((item) => item.route.runId === "parent");
  expect(both.map((item) => item.status)).toEqual(["nested work", "completed"]);
  expect(both[0].key).not.toBe(both[1].key);
});
