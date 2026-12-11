import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";
import type { StudioLogPage } from "../shared/schema.js";
import { deferred, settle } from "./request.test-support.js";
import { RunLogLoader } from "./run-log-loader.js";
import { RunLogProvider, useRunLogs } from "./run-logs.js";
import { filterRunLogs } from "./components/debugging.js";
import { createStudioApi, type StudioApi } from "./transport.js";

function page(afterId: number, runId = "run", historyId = "original"): StudioLogPage {
  return {
    cursor: { runId, historyId, afterId },
    logs: [
      { id: afterId, message: runId + afterId, timestampMs: 10, level: "warn", stepId: "write" },
    ],
    reset: false,
    hasMore: false,
  };
}

describe("incremental run logs", () => {
  it("makes the first page filterable while the next page is pending", async () => {
    const next = deferred<StudioLogPage>();
    const loadLogs = vi
      .fn<StudioApi["loadLogs"]>()
      .mockResolvedValueOnce({ ...page(0), hasMore: true })
      .mockReturnValueOnce(next.promise);
    const loader = new RunLogLoader({ loadLogs }, "run", "original");
    let visible: number[] = [];
    const reading = loader.update(2, () => {
      visible = filterRunLogs(loader.logs, "run", "warn", "step:write").map((log) => log.id);
    });
    await settle();
    expect(loadLogs).toHaveBeenCalledTimes(2);
    expect(visible).toEqual([0]);
    next.resolve(page(1));
    await reading;
    expect(visible).toEqual([0, 1]);
  });

  it("drains empty pages, coalesces revisions and skips reads on status-only refreshes", async () => {
    const first = deferred<StudioLogPage>();
    const last = page(3);
    const loadLogs = vi
      .fn<StudioApi["loadLogs"]>()
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce({ ...page(1), logs: [], hasMore: true })
      .mockResolvedValueOnce({ ...last, logs: [...page(2).logs, ...last.logs] });
    const loader = new RunLogLoader({ loadLogs }, "run", "original");
    const reading = loader.update(1);
    await loader.update(2);
    await loader.update(3);
    expect(loadLogs).toHaveBeenCalledTimes(1);
    first.resolve(page(0));
    await reading;
    await loader.update(3);
    expect(loadLogs.mock.calls.map(([, cursor]) => cursor?.afterId)).toEqual([undefined, 0, 1]);
    expect(loader.logs.map((log) => log.id)).toEqual([0, 2, 3]);
    expect(loader.error).toBeUndefined();
  });

  it("stops at the requested count even if the event stream keeps growing", async () => {
    const loadLogs = vi
      .fn<StudioApi["loadLogs"]>()
      .mockResolvedValueOnce({ ...page(0), hasMore: true })
      .mockResolvedValueOnce(page(2));
    const loader = new RunLogLoader({ loadLogs }, "run", "original");
    await loader.update(1);
    expect(loadLogs).toHaveBeenCalledTimes(1);
    expect(loader.error).toBeUndefined();
    await loader.update(2);
    expect(loadLogs.mock.calls[1][1]).toEqual(page(0).cursor);
    expect(loader.logs.map((log) => log.id)).toEqual([0, 2]);
  });

  it("does not display a first page from a different history under stale detail", async () => {
    const loadLogs = vi.fn<StudioApi["loadLogs"]>().mockResolvedValue(page(0));
    const loader = new RunLogLoader({ loadLogs }, "run", "prior");
    await loader.update(1);
    expect(loader.logs).toEqual([]);
    expect(loader.error).toMatch(/history changed/);
  });

  it("retries only the failed page and drops both histories on reset until detail refreshes", async () => {
    const loadLogs = vi
      .fn<StudioApi["loadLogs"]>()
      .mockResolvedValueOnce({ ...page(0), hasMore: true })
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(page(1))
      .mockResolvedValueOnce({ ...page(0, "run", "new"), reset: true });
    const loader = new RunLogLoader({ loadLogs }, "run", "original");
    await loader.update(2);
    expect(loader.error).toBe("offline");
    expect(loader.logs).toEqual(page(0).logs);
    await loader.update(2);
    expect(loadLogs.mock.calls.map(([, cursor]) => cursor?.afterId)).toEqual([undefined, 0, 0]);
    expect(loader.logs.map((log) => log.id)).toEqual([0, 1]);
    expect(loader.error).toBeUndefined();
    await loader.update(3);
    expect(loader.logs).toEqual([]);
    expect(loader.error).toMatch(/history changed/);
  });

  it("shares root pages with the inspector and retires a late child read on navigation", async () => {
    const child = deferred<StudioLogPage>();
    const loadLogs = vi.fn<StudioApi["loadLogs"]>(async (id) =>
      id === "child" ? child.promise : page(1, id)
    );
    const api = { loadLogs };
    const root = {
      nodeType: 1,
      firstChild: null,
      namespaceURI: "http://www.w3.org/1999/xhtml",
    } as unknown as Element;
    let result!: ReturnType<typeof useRunLogs>;
    function Probe({ id }: { id: string }) {
      result = useRunLogs({ runId: id, logCount: 1, logs: [] });
      return null;
    }
    const show = (id: string, view: string, parent = "run", historyId = "original") =>
      act(async () => {
        render(
          <RunLogProvider api={api} runId={parent} historyId={historyId}>
            <Probe key={view} id={id} />
          </RunLogProvider>,
          root
        );
        await settle();
      });
    try {
      await show("run", "logs");
      await act(settle);
      expect(filterRunLogs(result.logs, "run1", "warn", "step:write")).toEqual(page(1).logs);
      await show("run", "inspector");
      expect(result.logs.filter((log) => log.stepId === "write")).toEqual(page(1).logs);
      expect(loadLogs).toHaveBeenCalledTimes(1);
      await show("child", "inspector");
      expect(result.notice).toBeTruthy();
      expect(result.logs).toEqual([]);
      await show("other", "logs", "other");
      await act(async () => {
        child.resolve(page(1, "child"));
        await settle();
      });
      expect(loadLogs.mock.calls[1][2]?.aborted).toBe(true);
      expect(result.logs).toEqual(page(1, "other").logs);
      expect(result.notice).toBeNull();

      const replacement = page(0, "other", "new");
      loadLogs.mockResolvedValueOnce(replacement);
      await show("other", "logs", "other", "new");
      await act(settle);
      expect(result.logs).toEqual(replacement.logs);
      expect(loadLogs.mock.calls.at(-1)?.[1]).toBeUndefined();
    } finally {
      await act(() => render(null, root));
    }
  });

  it.each([
    page(2, "wrong"),
    page(0),
    { ...page(1), logs: [], hasMore: true },
    { ...page(2), logs: [...page(2).logs, ...page(2).logs] },
    { ...page(2), logs: page(3).logs },
    page(2, "run", "new"),
    { ...page(2), reset: true },
  ])("rejects mismatched, duplicated or non-advancing pages %#", async (invalid) => {
    const api = createStudioApi(async () => Response.json(invalid));
    await expect(api.loadLogs("run", page(1).cursor)).rejects.toThrow("invalid response for logs");
  });
});
