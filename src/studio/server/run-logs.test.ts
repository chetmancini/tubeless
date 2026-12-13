import { describe, expect, it, vi } from "vitest";
import type { StoredPipelineLog, PipelineRunEventQuery } from "../../run-store/run-store.js";
import { STUDIO_LOG_PAGE_BYTES, STUDIO_LOG_SCAN_LIMIT } from "../shared/limits.js";
import { studioLogPageSchema, type StudioLogCursor } from "../shared/schema.js";
import { createStudioApiHandler } from "./api.js";
import { memoryStore, recordedRun, storedEvent } from "./events.test-support.js";
import { STUDIO_OPEN_RUN_LIMIT } from "./run-details.js";
import { PipelineRunStudioEventState } from "./state.js";

function log(id: number, message = "log " + id, runId = "run") {
  return storedEvent({
    id,
    runId,
    pipelineId: "fixture",
    version: 2,
    name: "pipeline.log",
    timestampMs: 2,
    ...(id % 2 ? { stepId: "write", attemptId: "write-1" } : {}),
    payload: { message, level: id % 3 ? "log" : "warn" },
  });
}

function fixture(events = recordedRun()) {
  const listEvents = vi.fn(memoryStore(events).listEvents);
  const handler = createStudioApiHandler({ store: { listEvents } });
  const get = (path: string) => {
    const url = new URL("http://studio.test/api/runs/" + path);
    return handler(new Request(url), url);
  };
  const read = async (cursor?: StudioLogCursor) => {
    const response = await get(
      "run/logs" +
        (cursor ? "?" + new URLSearchParams({ cursor: JSON.stringify(cursor) }).toString() : "")
    );
    const body = await response.text();
    expect(response.status).toBe(200);
    const size = Buffer.byteLength(body);
    expect(size).toBeLessThanOrEqual(STUDIO_LOG_PAGE_BYTES);
    return { ...studioLogPageSchema.decode(JSON.parse(body), "logs"), size };
  };
  return { events, get, read, listEvents };
}

describe("Studio log pages", () => {
  it("transfers only the tail of a 10,000-log run and no old messages on completion", async () => {
    const { events, get, read, listEvents } = fixture();
    for (let i = 1; i < 10_000; i++) {
      events.push(log(2 * i + 1));
      if (i % 100 === 0) events.push(log(2 * i + 2, "unrelated", "child"));
    }
    const full = await (await get("run")).text();
    const detail = await (await get("run?logs=omit")).text();
    expect(JSON.parse(detail).run).toEqual({ ...JSON.parse(full).run, logs: [] });
    expect(Buffer.byteLength(detail)).toBeLessThan(1024);
    expect(Buffer.byteLength(full)).toBeGreaterThan(500_000);
    const received: StoredPipelineLog[] = [];
    let page = await read();
    for (;;) {
      received.push(...page.logs);
      if (!page.hasMore) break;
      page = await read(page.cursor);
    }
    expect(received).toHaveLength(10_000);
    expect(received).toEqual(JSON.parse(full).run.logs);

    const afterId = page.cursor.afterId;
    listEvents.mockClear();
    events.push(log(20_001, "only new line"));
    const tail = await read(page.cursor);
    expect(tail.logs).toEqual([expect.objectContaining({ id: 20_001, message: "only new line" })]);
    expect(tail.size).toBeLessThan(512);
    expect(listEvents.mock.calls.map(([query]) => query)).toEqual([
      { limit: 1 },
      { runId: "run", afterId, limit: STUDIO_LOG_SCAN_LIMIT },
      { runId: "run", afterId: 20_001, limit: 1 },
    ]);
    events.push(
      storedEvent({
        id: 20_002,
        runId: "run",
        pipelineId: "fixture",
        version: 2,
        name: "pipeline.completed",
        timestampMs: 3,
        durationMs: 2,
      })
    );
    const end = await read(tail.cursor);
    expect(end).toMatchObject({ logs: [], hasMore: false, cursor: { afterId: 20_002 } });
    expect(end.size).toBeLessThan(256);
    expect((await (await get("run?logs=omit")).json()).run).toMatchObject({
      logCount: 10_001,
      logs: [],
      status: "completed",
    });
  });

  it("distinguishes the initial read from ID zero, even with an adapter cap", async () => {
    const events = [log(0), log(1)];
    const store = memoryStore(events);
    const state = new PipelineRunStudioEventState({
      listEvents: async (query?: PipelineRunEventQuery) =>
        (await store.listEvents(query)).slice(0, 1),
    });
    const first = await state.logs("run");
    expect(first).toMatchObject({ cursor: { afterId: 0 }, hasMore: true, logs: [{ id: 0 }] });
    const next = await state.logs("run", first?.cursor);
    expect(next).toMatchObject({ cursor: { afterId: 1 }, hasMore: false, logs: [{ id: 1 }] });
    expect(await state.logs("run", next?.cursor)).toMatchObject({ logs: [], hasMore: false });
  });

  it("matches the detail reader on unordered and overlapping adapter pages", async () => {
    const store = memoryStore([log(0), log(1), log(2)]);
    const state = new PipelineRunStudioEventState({
      async listEvents(query = {}) {
        const events = await store.listEvents(query);
        if (query.runId !== "run" || query.limit === 1) return events;
        return query.afterId === undefined ? [log(1), log(0), log(1)] : [log(1), ...events];
      },
    });
    const first = await state.logs("run");
    const last = await state.logs("run", first?.cursor);
    expect(first?.hasMore).toBe(true);
    expect(last?.hasMore).toBe(false);
    expect([...(first?.logs ?? []), ...(last?.logs ?? [])]).toEqual(
      (await state.detail("run"))?.run.logs
    );
  });

  it("rejects an adapter that ignores the run or scan limit without reading ahead", async () => {
    for (const events of [
      [log(0, "unrelated", "other")],
      Array.from({ length: STUDIO_LOG_SCAN_LIMIT + 1 }, (_, id) => log(id)),
    ]) {
      const listEvents = vi.fn(async (query: PipelineRunEventQuery = {}) =>
        query.runId ? events : events.slice(0, 1)
      );
      const state = new PipelineRunStudioEventState({ listEvents });
      await expect(state.logs("run")).rejects.toThrow(/outside the requested run or page limit/);
      expect(listEvents).toHaveBeenCalledTimes(2);
    }
  });

  it("advances an empty log page over non-log events and never skips a deferred record", async () => {
    const [start] = recordedRun();
    const events = Array.from({ length: STUDIO_LOG_SCAN_LIMIT }, (_, id) => ({ ...start, id }));
    const large = "界".repeat(50_000);
    const { read } = fixture([...events, log(events.length, large), log(events.length + 1, large)]);
    const empty = await read();
    expect(empty).toMatchObject({
      logs: [],
      hasMore: true,
      cursor: { afterId: events.length - 1 },
    });
    const first = await read(empty.cursor);
    expect(first).toMatchObject({
      logs: [{ id: events.length }],
      hasMore: true,
      cursor: { afterId: events.length },
    });
    expect(await read(first.cursor)).toMatchObject({
      logs: [{ id: events.length + 1 }],
      hasMore: false,
    });
  });

  it("reports oversized records, missing runs and malformed or mismatched cursors", async () => {
    const { get } = fixture([log(0, "x".repeat(STUDIO_LOG_PAGE_BYTES))]);
    expect((await get("run/logs")).status).toBe(413);
    expect((await get("other/logs")).status).toBe(404);
    const cursor = { runId: "run", historyId: "generation", afterId: 0 };
    for (const value of [
      "",
      "bad",
      JSON.stringify({ ...cursor, runId: "other" }),
      JSON.stringify({ ...cursor, afterId: -1 }),
      JSON.stringify({ ...cursor, afterId: 1.2 }),
    ]) {
      expect((await get("run/logs?cursor=" + encodeURIComponent(value))).status).toBe(400);
    }
  });

  it("keeps cursors across projection eviction and resets after clear with reused IDs", async () => {
    const events = recordedRun();
    const state = new PipelineRunStudioEventState(memoryStore(events));
    const first = await state.logs("run");
    await state.detail("run", "omit");
    for (let i = 0; i < STUDIO_OPEN_RUN_LIMIT; i++) {
      const runId = "other-" + i;
      events.push(log(i + 3, "other", runId));
      await state.detail(runId, "omit");
    }
    expect(await state.logs("run", first?.cursor)).toMatchObject({ logs: [], reset: false });
    await state.clear({
      clear() {
        events.length = 0;
      },
    });
    expect(await state.logs("run", first?.cursor)).toBeUndefined();
    events.push(...recordedRun("replacement"));
    const replacement = await state.logs("run", first?.cursor);
    expect(replacement).toMatchObject({ reset: true, logs: [{ message: "replacement" }] });
    expect(replacement?.cursor.historyId).not.toBe(first?.cursor.historyId);
    events.splice(0, events.length, log(99, "external clear"));
    expect(await state.logs("run", replacement?.cursor)).toMatchObject({
      reset: true,
      logs: [{ id: 99 }],
    });
  });
});
