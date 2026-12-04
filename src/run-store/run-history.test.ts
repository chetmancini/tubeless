import { describe, expect, it } from "vitest";
import { createSteps, definePipeline, RUN_MODEL_VERSION } from "../core/pipeline.js";
import {
  projectPipelineRunStore,
  type StoredPipelineEvent,
  type StoredPipelineRun,
} from "./run-store.js";
import { createRunHistoryIndex, summarizeRun } from "./run-history.js";

function run(
  overrides: Partial<StoredPipelineRun> & Pick<StoredPipelineRun, "runId">
): StoredPipelineRun {
  return {
    dryRun: false,
    eventCount: 1,
    logCount: 0,
    logs: [],
    pipelineId: overrides.pipelineId ?? overrides.runId,
    startedAtMs: 1,
    status: "completed",
    steps: [],
    version: RUN_MODEL_VERSION,
    ...overrides,
  };
}

function cloneRuns(runs: readonly StoredPipelineRun[]) {
  return structuredClone(runs);
}

function instrumentedRuns(count: number, kind: "flat" | "chain") {
  let parentReads = 0;
  const runs: StoredPipelineRun[] = [];
  for (let index = 0; index < count; index += 1) {
    const parentRunId = kind === "chain" && index > 0 ? `run-${index - 1}` : undefined;
    const record: StoredPipelineRun = run({
      pipelineId: `pipe-${index}`,
      runId: `run-${index}`,
      startedAtMs: 1_000 + index,
    });
    Object.defineProperty(record, "parentRunId", {
      configurable: true,
      enumerable: true,
      get() {
        parentReads += 1;
        return parentRunId;
      },
    });
    runs.push(record);
  }
  return {
    parentReads() {
      return parentReads;
    },
    runs,
  };
}

function renderLike(
  index: ReturnType<typeof createRunHistoryIndex<StoredPipelineRun>>,
  query = ""
) {
  const matched = query ? index.matchingRootIds(query) : null;
  const roots = index.roots
    .filter((item) => !matched || matched.has(item.runId))
    .sort(
      (left, right) =>
        Number(index.subtreeIsRunning(right.runId)) - Number(index.subtreeIsRunning(left.runId)) ||
        right.startedAtMs - left.startedAtMs
    );
  const active: StoredPipelineRun[] = [];
  const historical: StoredPipelineRun[] = [];
  for (const root of roots) {
    index.descendantCount(root.runId);
    if (index.subtreeIsRunning(root.runId)) active.push(root);
    else historical.push(root);
  }
  return { active, historical, roots };
}

describe("createRunHistoryIndex", () => {
  it("returns empty lookups for empty history", () => {
    const index = createRunHistoryIndex([]);
    expect(index.roots).toEqual([]);
    expect(index.runById("missing")).toBeUndefined();
    expect(index.childrenOf("missing")).toEqual([]);
    expect(index.ancestorsOf("missing")).toEqual([]);
    expect(index.descendantCount("missing")).toBe(0);
    expect(index.subtreeIsRunning("missing")).toBe(false);
    expect(index.matchingRootIds("any")).toEqual(new Set());
  });

  it("treats flat runs as roots in snapshot order", () => {
    const older = run({ runId: "a", startedAtMs: 10 });
    const newer = run({ runId: "b", startedAtMs: 20 });
    const index = createRunHistoryIndex([older, newer]);
    expect(index.roots).toEqual([older, newer]);
    expect(index.childrenOf("a")).toEqual([]);
    expect(index.descendantCount("a")).toBe(0);
    expect(renderLike(index).roots.map((item) => item.runId)).toEqual(["b", "a"]);
  });

  it("sorts siblings by start time and keeps snapshot order on ties", () => {
    const root = run({ runId: "root", startedAtMs: 1 });
    const first = run({ parentRunId: "root", runId: "first", startedAtMs: 5 });
    const tiedEarly = run({ parentRunId: "root", runId: "tied-early", startedAtMs: 8 });
    const tiedLate = run({ parentRunId: "root", runId: "tied-late", startedAtMs: 8 });
    const newest = run({ parentRunId: "root", runId: "newest", startedAtMs: 9 });
    const index = createRunHistoryIndex([root, first, tiedEarly, tiedLate, newest]);
    expect(index.childrenOf("root").map((item) => item.runId)).toEqual([
      "newest",
      "tied-early",
      "tied-late",
      "first",
    ]);
    expect(index.descendantCount("root")).toBe(4);
  });

  it("marks a completed root active when a grandchild is running", () => {
    const root = run({ pipelineId: "parent", runId: "root", startedAtMs: 1, status: "completed" });
    const child = run({
      parentRunId: "root",
      pipelineId: "child",
      runId: "child",
      startedAtMs: 2,
      status: "completed",
    });
    const grandchild = run({
      parentRunId: "child",
      pipelineId: "grand",
      runId: "grand",
      startedAtMs: 3,
      status: "running",
    });
    const idle = run({ pipelineId: "idle", runId: "idle", startedAtMs: 4, status: "completed" });
    const index = createRunHistoryIndex([root, child, grandchild, idle]);
    expect(index.roots.map((item) => item.runId)).toEqual(["root", "idle"]);
    expect(index.descendantCount("root")).toBe(2);
    expect(index.descendantCount("child")).toBe(1);
    expect(index.subtreeIsRunning("root")).toBe(true);
    expect(index.subtreeIsRunning("idle")).toBe(false);
    const rendered = renderLike(index);
    expect(rendered.active.map((item) => item.runId)).toEqual(["root"]);
    expect(rendered.historical.map((item) => item.runId)).toEqual(["idle"]);
  });

  it("treats missing parents as roots and keeps the orphan under that parent id", () => {
    const orphan = run({
      parentRunId: "gone",
      pipelineId: "orphan",
      runId: "orphan",
      startedAtMs: 2,
    });
    const root = run({ pipelineId: "root", runId: "root", startedAtMs: 1 });
    const index = createRunHistoryIndex([orphan, root]);
    expect(index.roots.map((item) => item.runId)).toEqual(["orphan", "root"]);
    expect(index.childrenOf("gone")).toEqual([orphan]);
    expect(index.ancestorsOf("orphan")).toEqual([]);
    expect(index.rootRunId("orphan")).toBe("orphan");
  });

  it("matches a root when only a descendant satisfies search", () => {
    const root = run({ pipelineId: "alpha", runId: "root-1", startedAtMs: 1 });
    const child = run({
      parentRunId: "root-1",
      pipelineId: "beta-search",
      runId: "child-1",
      startedAtMs: 2,
    });
    const other = run({ pipelineId: "gamma", runId: "root-2", startedAtMs: 3 });
    const index = createRunHistoryIndex([root, child, other]);
    expect(index.matchingRootIds("beta")).toEqual(new Set(["root-1"]));
    expect(index.matchingRootIds("ROOT-1")).toEqual(new Set(["root-1"]));
    expect(index.matchingRootIds("missing")).toEqual(new Set());
    expect(renderLike(index, "beta").roots.map((item) => item.runId)).toEqual(["root-1"]);
  });

  it("matches reusable correlation identifiers", () => {
    const correlated = run({
      correlationId: "external-job-42",
      runId: "execution",
      startedAtMs: 1,
    });
    const index = createRunHistoryIndex([correlated]);
    expect(index.matchingRootIds("JOB-42")).toEqual(new Set(["execution"]));
  });

  it("walks ancestors from nearest missing parent stop", () => {
    const root = run({ pipelineId: "root", runId: "root", startedAtMs: 1 });
    const child = run({ parentRunId: "root", pipelineId: "child", runId: "child", startedAtMs: 2 });
    const grand = run({
      parentRunId: "child",
      pipelineId: "grand",
      runId: "grand",
      startedAtMs: 3,
    });
    const index = createRunHistoryIndex([root, child, grand]);
    expect(index.ancestorsOf("grand").map((item) => item.runId)).toEqual(["root", "child"]);
    expect(index.rootRunId("grand")).toBe("root");
    expect(index.rootRunId(null)).toBeNull();
  });

  it("breaks malformed cycles so every run remains visible from a root", () => {
    const left = run({ parentRunId: "right", pipelineId: "left", runId: "left", startedAtMs: 1 });
    const right = run({ parentRunId: "left", pipelineId: "right", runId: "right", startedAtMs: 2 });
    const visible = run({ pipelineId: "visible", runId: "visible", startedAtMs: 3 });
    const index = createRunHistoryIndex([left, right, visible]);
    expect(index.roots.map((item) => item.runId)).toEqual(["left", "visible"]);
    expect(index.descendantCount("left")).toBe(1);
    expect(index.ancestorsOf("left")).toEqual([]);
    expect(index.rootRunId("left")).toBe("left");
    expect(index.matchingRootIds("right")).toEqual(new Set(["left"]));
  });

  it("promotes a self-parented run to a root", () => {
    const loop = run({ parentRunId: "loop", pipelineId: "loop", runId: "loop", startedAtMs: 1 });
    const index = createRunHistoryIndex([loop]);
    expect(index.roots).toEqual([loop]);
    expect(index.descendantCount("loop")).toBe(0);
    expect(index.ancestorsOf("loop")).toEqual([]);
    expect(index.rootRunId("loop")).toBe("loop");
  });

  it("does not mutate snapshot records", () => {
    const runs = [
      run({ runId: "root", startedAtMs: 1 }),
      run({ parentRunId: "root", runId: "child", startedAtMs: 2 }),
    ];
    const before = cloneRuns(runs);
    const index = createRunHistoryIndex(runs);
    expect(runs).toEqual(before);
    expect(runs[0]).toBe(index.runById("root"));
  });

  it("computes a deep parent chain without overflowing", () => {
    const runs: StoredPipelineRun[] = [];
    for (let index = 0; index < 2_000; index += 1) {
      runs.push(
        run({
          parentRunId: index === 0 ? undefined : `node-${index - 1}`,
          runId: `node-${index}`,
          startedAtMs: index,
        })
      );
    }
    const index = createRunHistoryIndex(runs);
    expect(index.roots.map((item) => item.runId)).toEqual(["node-0"]);
    expect(index.descendantCount("node-0")).toBe(1_999);
    expect(index.ancestorsOf("node-1999").map((item) => item.runId)[0]).toBe("node-0");
  });

  it("bounds parent reads during indexing and avoids rereading records during queries", () => {
    for (const kind of ["flat", "chain"] as const) {
      for (const count of [1_000, 2_000, 4_000]) {
        const fixture = instrumentedRuns(count, kind);
        const index = createRunHistoryIndex(fixture.runs);
        const afterBuild = fixture.parentReads();
        expect(afterBuild, `${kind} ${count} reads during build`).toBeLessThanOrEqual(2 * count);
        renderLike(index);
        renderLike(index, "pipe-");
        renderLike(index, "run-0");
        index.matchingRootIds("pipe-");
        index.rootRunId(`run-${count - 1}`);
        index.ancestorsOf(`run-${count - 1}`);
        expect(fixture.parentReads(), `${kind} ${count} extra reads after build`).toBe(afterBuild);
      }
    }
  });

  it("refreshes event totals, activity and records like a fresh index without changing old snapshots", () => {
    let runs = [
      run({ runId: "root" }),
      run({ runId: "child", parentRunId: "root", status: "running" }),
      run({ runId: "grandchild", parentRunId: "child", status: "running" }),
      run({ runId: "orphan", parentRunId: "missing" }),
      run({ runId: "cycle-a", parentRunId: "cycle-b" }),
      run({ runId: "cycle-b", parentRunId: "cycle-a" }),
    ];
    const originalRuns = runs;
    const original = structuredClone(runs);
    const index = createRunHistoryIndex(runs);
    for (let change = 0; change < 24; change++) {
      runs = runs.map((run, position) =>
        position === change % runs.length
          ? {
              ...run,
              eventCount: run.eventCount + 1,
              status: run.status === "running" ? "completed" : "running",
              correlationId: `job-${change}`,
            }
          : run
      );
      expect(index.update(runs)).toBeDefined();
      const fresh = createRunHistoryIndex(runs);
      expect(index.roots).toEqual(fresh.roots);
      expect(index.childrenOf("missing")).toEqual(fresh.childrenOf("missing"));
      expect(index.matchingRootIds(`job-${change}`)).toEqual(
        fresh.matchingRootIds(`job-${change}`)
      );
      for (const run of runs) {
        expect(index.runById(run.runId)).toBe(run);
        expect(index.ancestorsOf(run.runId)).toEqual(fresh.ancestorsOf(run.runId));
        expect(index.childrenOf(run.runId)).toEqual(fresh.childrenOf(run.runId));
        expect(index.subtreeEventCount(run.runId)).toBe(fresh.subtreeEventCount(run.runId));
        expect(index.subtreeIsRunning(run.runId)).toBe(fresh.subtreeIsRunning(run.runId));
        expect(index.descendantCount(run.runId)).toBe(fresh.descendantCount(run.runId));
      }
    }
    expect(originalRuns).toEqual(original);
  });

  it("rejects structural updates before replacing any records", () => {
    const first = run({ runId: "first" });
    const second = run({ runId: "second" });
    const runs = [first, second];
    const index = createRunHistoryIndex(runs);
    for (const next of [
      [second, first],
      [
        { ...first, eventCount: 2 },
        { ...second, parentRunId: "first" },
      ],
      [
        { ...first, eventCount: 2 },
        { ...second, startedAtMs: 2 },
      ],
    ]) {
      expect(index.update(next)).toBeUndefined();
      expect(index.runById("first")).toBe(first);
      expect(index.subtreeEventCount("first")).toBe(1);
    }
  });

  it("appends new runs in place and matches a fresh index", () => {
    const root = run({ runId: "root", startedAtMs: 1, status: "running" });
    const early = run({ parentRunId: "root", runId: "early", startedAtMs: 5 });
    const index = createRunHistoryIndex([early, root]);
    const next = [
      run({ parentRunId: "root", runId: "child", startedAtMs: 9, status: "running" }),
      run({ pipelineId: "other", runId: "sibling-root", startedAtMs: 7 }),
      early,
      run({ parentRunId: "missing", runId: "orphan", startedAtMs: 3 }),
      root,
    ];
    expect(index.update(next)).toBeDefined();
    const fresh = createRunHistoryIndex(next);
    expect(index.roots).toEqual(fresh.roots);
    for (const item of next) {
      expect(index.runById(item.runId)).toBe(item);
      expect(index.childrenOf(item.runId)).toEqual(fresh.childrenOf(item.runId));
      expect(index.ancestorsOf(item.runId)).toEqual(fresh.ancestorsOf(item.runId));
      expect(index.rootRunId(item.runId)).toBe(fresh.rootRunId(item.runId));
      expect(index.descendantCount(item.runId)).toBe(fresh.descendantCount(item.runId));
      expect(index.subtreeEventCount(item.runId)).toBe(fresh.subtreeEventCount(item.runId));
      expect(index.subtreeIsRunning(item.runId)).toBe(fresh.subtreeIsRunning(item.runId));
    }

    const settled = next.map((item) =>
      item.runId === "child" ? { ...item, eventCount: 4, status: "completed" as const } : item
    );
    expect(index.update(settled)).toBeDefined();
    const settledFresh = createRunHistoryIndex(settled);
    expect(index.roots).toEqual(settledFresh.roots);
    expect(index.subtreeEventCount("root")).toBe(settledFresh.subtreeEventCount("root"));
    expect(index.subtreeIsRunning("root")).toBe(settledFresh.subtreeIsRunning("root"));
    expect(index.descendantCount("root")).toBe(settledFresh.descendantCount("root"));
  });

  it("keeps appended roots in snapshot order like a fresh index", () => {
    const first = run({ runId: "first", startedAtMs: 1 });
    const index = createRunHistoryIndex([first]);
    const later = run({ runId: "later", startedAtMs: 2 });
    const next = [first, later];
    expect(index.update(next)).toBeDefined();
    expect(index.roots).toEqual(createRunHistoryIndex(next).roots);
    expect(index.roots.map((entry) => entry.runId)).toEqual(["first", "later"]);
    for (const [position, entry] of next.entries()) {
      expect(index.rootRunId(entry.runId)).toBe(entry.runId);
      expect(index.rootPosition(entry.runId)).toBe(position);
    }
  });

  it("appends a parent and its child discovered in the same batch", () => {
    const root = run({ runId: "root", startedAtMs: 1 });
    const index = createRunHistoryIndex([root]);
    const parent = run({ parentRunId: "root", runId: "parent", startedAtMs: 2 });
    const child = run({
      parentRunId: "parent",
      runId: "child",
      startedAtMs: 3,
      status: "running",
    });
    const next = [child, parent, root];
    expect(index.update(next)).toBeDefined();
    const fresh = createRunHistoryIndex(next);
    expect(index.childrenOf("parent")).toEqual(fresh.childrenOf("parent"));
    expect(index.childrenOf("root")).toEqual(fresh.childrenOf("root"));
    expect(index.descendantCount("root")).toBe(fresh.descendantCount("root"));
    expect(index.subtreeEventCount("root")).toBe(fresh.subtreeEventCount("root"));
    expect(index.subtreeIsRunning("root")).toBe(fresh.subtreeIsRunning("root"));
    expect(index.rootRunId("child")).toBe("root");
  });

  it("rebuilds when an appended run would reparent existing records", () => {
    const child = run({ parentRunId: "late-parent", runId: "child", startedAtMs: 2 });
    const index = createRunHistoryIndex([child]);
    expect(index.update([run({ runId: "late-parent", startedAtMs: 1 }), child])).toBeUndefined();
    expect(index.rootRunId("child")).toBe("child");
  });

  it("leaves a large overlapping update for one full rebuild", () => {
    const runs = Array.from({ length: 2_000 }, (_, index) =>
      run({ runId: `node-${index}`, parentRunId: index ? `node-${index - 1}` : undefined })
    );
    const history = createRunHistoryIndex(runs);
    const next = runs.map((run) => ({ ...run, eventCount: 2 }));
    expect(history.update(next)).toBeUndefined();
    expect(history.subtreeEventCount("node-0")).toBe(2_000);
    expect(history.runById("node-1999")).toBe(runs[1_999]);
    expect(createRunHistoryIndex(next).subtreeEventCount("node-0")).toBe(4_000);
  });
});

describe("summarizeRun origin", () => {
  it("keeps a fan-out key that repeats its parent's and omits keys a child inherits", async () => {
    const { step: shardStep } = createSteps();
    const shard = definePipeline({ id: "shard", steps: [shardStep("work", { run: () => 1 })] });
    const audit = definePipeline({ id: "audit", steps: [shardStep("check", { run: () => 1 })] });
    const { forEachPipeline: regionFanOut, fromPipeline } = createSteps();
    const region = definePipeline({
      id: "region",
      steps: [
        regionFanOut("shards", {
          pipeline: shard,
          items: () => ["eu"],
          key: (id) => String(id),
          mapOptions: () => ({}),
        }),
        fromPipeline("audit", { pipeline: audit, mapOptions: () => ({}) }),
      ],
    });
    const { forEachPipeline } = createSteps();
    const root = definePipeline({
      id: "regions",
      steps: [
        forEachPipeline("regions", {
          pipeline: region,
          items: () => ["eu"],
          key: (id) => String(id),
          mapOptions: () => ({}),
        }),
      ],
    });
    const events: StoredPipelineEvent[] = [];
    const exporter = {
      export: (event: object) =>
        void events.push({ ...event, id: events.length } as StoredPipelineEvent),
    };
    await root.runOrThrow({}, undefined, { tracing: { exporter } });

    const { runs } = projectPipelineRunStore(events, 0);
    const index = createRunHistoryIndex(runs);
    const origins = Object.fromEntries(
      runs.map((entry) => [entry.pipelineId, summarizeRun(entry, index).origin])
    );
    expect(runs.find((entry) => entry.pipelineId === "audit")?.itemKey).toBe("eu");
    expect(origins).toEqual({
      regions: undefined,
      region: { stepId: "regions", itemKey: "eu" },
      shard: { stepId: "shards", itemKey: "eu" },
      audit: { stepId: "audit" },
    });
  });

  async function recordedOrigins(root: {
    runOrThrow(options: object, controls: undefined, context: object): Promise<unknown>;
  }) {
    const events: StoredPipelineEvent[] = [];
    const exporter = {
      export: (event: object) =>
        void events.push({ ...event, id: events.length } as StoredPipelineEvent),
    };
    // A frozen clock puts every step and child start in one millisecond.
    await root.runOrThrow({}, undefined, { tracing: { exporter }, now: () => 0 });
    const { runs } = projectPipelineRunStore(events, 0);
    const index = createRunHistoryIndex(runs);
    return runs
      .filter((entry) => entry.parentRunId !== undefined)
      .map((entry) => [entry.pipelineId, summarizeRun(entry, index).origin?.stepId]);
  }

  it("attributes sequential children of one pipeline that start in the same millisecond", async () => {
    const { step } = createSteps();
    const child = definePipeline({ id: "child", steps: [step("work", { run: () => 1 })] });
    const { fromPipeline } = createSteps();
    const first = fromPipeline("first", { pipeline: child, mapOptions: () => ({}) });
    const second = fromPipeline("second", {
      dependsOn: [first],
      pipeline: child,
      mapOptions: () => ({}),
    });
    const root = definePipeline({ id: "parent", steps: [first, second] });

    expect(await recordedOrigins(root)).toEqual([
      ["child", "first"],
      ["child", "second"],
    ]);
  });

  it("ignores a parent step inherited by a run its child starts by hand", async () => {
    const { step } = createSteps();
    const leaf = definePipeline({ id: "leaf", steps: [step("work", { run: () => 1 })] });
    const manual = definePipeline({
      id: "manual",
      steps: [
        step("launch", {
          run: (_inputs, context) =>
            leaf.runOrThrow({}, undefined, { ...context, parentRunId: context.runId }),
        }),
      ],
    });
    const { fromPipeline } = createSteps();
    const root = definePipeline({
      id: "parent",
      steps: [fromPipeline("nested", { pipeline: manual, mapOptions: () => ({}) })],
    });

    // The leaf declares no origin; it must not reuse "nested" from its grandparent.
    expect(await recordedOrigins(root)).toEqual([
      ["manual", "nested"],
      ["leaf", undefined],
    ]);
  });
});
