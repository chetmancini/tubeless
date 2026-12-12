import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { describe, expect, it, onTestFinished } from "vitest";
import { runEventPageLimit } from "./run-store-query.js";
import {
  RUN_EVENT_INSERT_SQL,
  RUN_EVENT_TABLE_STATEMENTS,
  RUN_EVENT_TRIGGER_STATEMENTS,
  runEventListQuery,
  runEventRow,
  storedRunEvent,
  type RunEventRecord,
} from "./run-store-sql.js";
import type { PipelineTraceEvent } from "../tracing/tracing.js";

const started: PipelineTraceEvent = {
  version: 3,
  name: "pipeline.started",
  runId: "run-1",
  pipelineId: "demo",
  timestampMs: 10,
  payload: { dryRun: false, planOk: true, stepCount: 1, targetIds: [] },
};

function database() {
  const db = new DatabaseSync(":memory:");
  onTestFinished(() => db.close());
  for (const statement of [...RUN_EVENT_TABLE_STATEMENTS, ...RUN_EVENT_TRIGGER_STATEMENTS])
    db.exec(statement);
  return db;
}

describe("shared run-store SQL", () => {
  it.each(["", "ordinary", undefined])("round-trips optional item key %j", (itemKey) => {
    const db = database();
    const event = { ...started, ...(itemKey === undefined ? {} : { itemKey }) };
    db.prepare(RUN_EVENT_INSERT_SQL).run(...runEventRow(event));
    const rows = db
      .prepare("SELECT * FROM pipeline_run_events")
      .all() as unknown as RunEventRecord[];
    const decoded = storedRunEvent(rows[0]);
    expect(decoded.itemKey).toBe(itemKey);
    expect(Object.hasOwn(decoded, "itemKey")).toBe(itemKey !== undefined);
  });

  it("round-trips an event through each statement individually", () => {
    const db = database();
    db.prepare(RUN_EVENT_INSERT_SQL).run(...runEventRow(started));
    const { sql, params } = runEventListQuery({ runId: "run-1" });
    // SAFETY: SELECT * over the owned table returns RunEventRecord rows.
    const rows = db.prepare(sql).all(...(params as SQLInputValue[])) as unknown as RunEventRecord[];
    expect(rows.map(storedRunEvent)).toEqual([{ ...started, id: 1 }]);
  });

  it("keeps the table append-only", () => {
    const db = database();
    db.prepare(RUN_EVENT_INSERT_SQL).run(...runEventRow(started));
    expect(() => db.exec("DELETE FROM pipeline_run_events")).toThrow(/append-only/);
  });

  it("pages within the subtree after filtering by cursor and pipeline", () => {
    const db = database();
    const insert = db.prepare(RUN_EVENT_INSERT_SQL);
    const rootRunId = "customer's root";
    for (const event of [
      { ...started, runId: rootRunId },
      { ...started, runId: "child", parentRunId: rootRunId, pipelineId: "other" },
      { ...started, runId: "unrelated" },
      { ...started, runId: "grandchild", parentRunId: "child" },
      { ...started, runId: "sibling", parentRunId: rootRunId },
    ])
      insert.run(...runEventRow(event));

    const { sql, params } = runEventListQuery({
      rootRunId,
      afterId: 1,
      pipelineId: "demo",
      limit: 0,
    });
    const rows = db.prepare(sql).all(...(params as SQLInputValue[]));
    expect(rows.map((row) => row.run_id)).toEqual(["grandchild"]);
  });

  it("bounds the event page size and supplies a default", () => {
    expect(runEventPageLimit(1e9)).toBe(100_000);
    expect(runEventPageLimit(undefined)).toBe(20_000);
    expect(runEventPageLimit(0)).toBe(1);
  });
});
