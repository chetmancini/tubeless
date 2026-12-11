import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { RUN_MODEL_VERSION } from "../../../core/pipeline.js";
import { createRunHistoryIndex, summarizeRun } from "../../../run-store/run-history.js";
import type { StoredPipelineRun } from "../../../run-store/run-store.js";
import { pageDirectChildren } from "../../server/children.js";
import { studioRunDetail } from "../../server/listener.test-support.js";
import type { StudioApi, StudioChildRuns, StudioRunDetail } from "../transport.js";
import { useNestedRuns } from "./nested-runs.js";

function fixture(count: number, runId = "parent", completed = false) {
  const parent: StoredPipelineRun = {
    runId,
    pipelineId: "parent",
    startedAtMs: 0,
    status: "running",
    eventCount: 1,
    logCount: 0,
    logs: [],
    dryRun: false,
    steps: [],
    version: RUN_MODEL_VERSION,
  };
  const children = Array.from({ length: count }, (_, i): StoredPipelineRun => ({
    ...parent,
    runId: runId + "-" + i,
    parentRunId: runId,
    parentStepId: "step",
    status: completed ? "completed" : "running",
    startedAtMs: i,
  }));
  const index = createRunHistoryIndex([parent, ...children]);
  const summaries = children.map((run) => summarizeRun(run, index));
  const page = (page: number) => ({ ...pageDirectChildren(summaries, ["step"], page), page });
  const detail = { ...studioRunDetail(parent), ...page(0), descendantCount: count };
  return { detail, page };
}

function pendingPage() {
  let resolve!: (page: StudioChildRuns) => void;
  const pending = new Promise<StudioChildRuns>((done) => {
    resolve = done;
  });
  return { pending, resolve };
}

const roots: Element[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await act(() => render(null, root));
});

async function mount(loadChildRuns: StudioApi["loadChildRuns"], initial: StudioRunDetail) {
  const api = { loadChildRuns };
  // The probe has no DOM output, so Preact only needs the root metadata.
  const root = {
    nodeType: 1,
    firstChild: null,
    namespaceURI: "http://www.w3.org/1999/xhtml",
  } as unknown as Element;
  roots.push(root);
  let state!: ReturnType<typeof useNestedRuns>;
  function Probe({ detail }: { detail: StudioRunDetail }) {
    state = useNestedRuns(api, detail);
    return null;
  }
  const update = async (detail: StudioRunDetail) => {
    await act(() => render(<Probe detail={detail} />, root));
    await act(async () => {});
  };
  await update(initial);
  return {
    update,
    get state() {
      return state;
    },
    more: () => act(async () => state.showMore()),
  };
}

it("refreshes the loaded window for a late child and a status change without a count change", async () => {
  let current = fixture(17);
  const load = vi.fn(async (_id: string, page: number) => current.page(page));
  const mounted = await mount(load, current.detail);
  expect(load).not.toHaveBeenCalled();
  await mounted.more();
  expect(mounted.state.children).toHaveLength(17);
  current = fixture(18);
  await mounted.update(current.detail);
  expect(mounted.state.children.at(-1)).toMatchObject({ runId: "parent-17", status: "running" });
  current = fixture(18, "parent", true);
  await mounted.update(current.detail);
  expect(mounted.state.children.at(-1)?.status).toBe("completed");
  await mounted.update(current.detail);
  expect(load.mock.calls.map(([, page]) => page)).toEqual([1, 1, 1]);
});

it("coalesces refreshes while loading and ignores an outdated response", async () => {
  const first = fixture(33);
  const last = fixture(35);
  const { pending, resolve } = pendingPage();
  const load = vi
    .fn<StudioApi["loadChildRuns"]>()
    .mockReturnValueOnce(pending)
    .mockImplementation(async (_, page) => last.page(page));
  const mounted = await mount(load, first.detail);
  await mounted.more();
  await mounted.more();
  await mounted.update(fixture(34).detail);
  await mounted.update(last.detail);
  expect(load).toHaveBeenCalledTimes(1);
  await act(async () => resolve({ ...first.page(1), children: [first.detail.children[0]] }));
  await act(async () => {});
  expect(mounted.state.children).toHaveLength(32);
  await mounted.more();
  expect(mounted.state.children).toHaveLength(35);
  expect(load.mock.calls.map(([, page]) => page)).toEqual([1, 1, 2]);
});

it("finishes refreshing later pages before starting the next queued revision", async () => {
  const first = fixture(33);
  const next = fixture(34);
  const last = fixture(35, "parent", true);
  const finalPage = pendingPage();
  const { pending, resolve } = pendingPage();
  const load = vi
    .fn<StudioApi["loadChildRuns"]>()
    .mockResolvedValueOnce(first.page(1))
    .mockResolvedValueOnce(first.page(2))
    .mockReturnValueOnce(pending)
    .mockResolvedValueOnce(next.page(2))
    .mockResolvedValueOnce(last.page(1))
    .mockReturnValueOnce(finalPage.pending);
  const mounted = await mount(load, first.detail);
  await mounted.more();
  await mounted.more();
  await mounted.update(next.detail);
  await mounted.update(last.detail);
  await act(async () => resolve(next.page(1)));
  await act(async () => {});
  expect(load.mock.calls.map(([, page]) => page)).toEqual([1, 2, 1, 2, 1, 2]);
  expect(mounted.state.children).toHaveLength(34);
  await act(async () => finalPage.resolve(last.page(2)));
  expect(mounted.state.children).toHaveLength(35);
  expect(mounted.state.children.at(-1)?.status).toBe("completed");
});

it("retains the open pages after a refresh failure and retries their original range", async () => {
  const first = fixture(33);
  const next = fixture(33, "parent", true);
  const load = vi
    .fn<StudioApi["loadChildRuns"]>()
    .mockResolvedValueOnce(first.page(1))
    .mockRejectedValueOnce(new Error("offline"))
    .mockImplementation(async (_, page) => next.page(page));
  const mounted = await mount(load, first.detail);
  await mounted.more();
  await mounted.update(next.detail);
  expect(mounted.state.error).toBe("offline");
  expect(mounted.state.children).toHaveLength(32);
  await mounted.more();
  expect(mounted.state.error).toBeUndefined();
  expect(mounted.state.children.at(-1)?.status).toBe("completed");
  expect(load.mock.calls.map(([, page]) => page)).toEqual([1, 1, 1]);
});

it("discards pending reads when another run opens and deduplicates overlapping pages", async () => {
  const first = fixture(17);
  const second = fixture(18, "second");
  const { pending, resolve } = pendingPage();
  const page = second.page(1);
  const load = vi
    .fn<StudioApi["loadChildRuns"]>()
    .mockReturnValueOnce(pending)
    .mockResolvedValueOnce({ ...page, children: [second.detail.children[0], ...page.children] });
  const mounted = await mount(load, first.detail);
  await mounted.more();
  await mounted.update(second.detail);
  expect(mounted.state.children).toHaveLength(16);
  await mounted.more();
  await act(async () => resolve(first.page(1)));
  expect(mounted.state.children.map((run) => run.runId)).toEqual(
    Array.from({ length: 18 }, (_, i) => "second-" + i)
  );
  expect(load.mock.calls).toEqual([
    ["parent", 1],
    ["second", 1],
  ]);
});
