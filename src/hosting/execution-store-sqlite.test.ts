import { afterEach, describe, expect, it } from "vitest";
import type { PipelineTraceEvent } from "../tracing/tracing.js";
import { createSqliteLaunchStoreFixture } from "./launch-store-sqlite.test-support.js";
import type { RunJob } from "./run-contract.js";

const base = { version: 3 as const, pipelineId: "demo", timestampMs: 1 };
const started = (runId: string): PipelineTraceEvent => ({
  ...base,
  runId,
  name: "pipeline.started",
  payload: { dryRun: false, planOk: true, stepCount: 1, targetIds: [] },
});
const completed = (
  runId: string,
  status: "completed" | "failed" | "cancelled"
): PipelineTraceEvent => ({
  ...base,
  runId,
  name: "pipeline.completed",
  payload: { dryRun: false, errorCount: 0, finalized: true, status, stepCount: 1 },
});
const job = (launchId: string, overrides: Partial<RunJob> = {}): RunJob => ({
  launchId,
  commandId: "task",
  values: {},
  maxRunDurationMs: 1_000,
  ...overrides,
});

const closes: (() => void)[] = [];
afterEach(() => {
  for (const close of closes.splice(0)) close();
});
function setup() {
  const fixture = createSqliteLaunchStoreFixture();
  closes.push(() => fixture.store.close());
  return fixture;
}

describe("SQLite execution store", () => {
  it("dispatches due work once per wake, retries it, and leaves local jobs to their target", async () => {
    const { store } = setup();
    const executions = store.executions;
    await store.create("cloud", "task", 50);
    const cloud = job("cloud");
    executions.enqueue(cloud, 100);
    expect(executions.status("cloud")).toEqual({
      executionId: "cloud",
      commandId: "task",
      state: "queued",
      cancellationRequested: false,
    });
    expect(executions.nextAlarm(9_999)).toBe(100);
    expect(executions.takeDue(99, 500)).toEqual([]);
    expect(executions.takeDue(100, 500)).toEqual([
      { kind: "dispatch", launchId: "cloud", job: cloud },
    ]);
    expect(executions.takeDue(100, 500)).toEqual([]);
    expect(executions.takeDue(500, 900)).toEqual([
      { kind: "dispatch", launchId: "cloud", job: cloud },
    ]);
    executions.delivered("cloud", "dispatch");
    expect(executions.takeDue(1_000, 1_000)).toEqual([]);
    // Delivered work now ages from its first offer, so the watchdog remains armed.
    expect(executions.nextAlarm(9_999)).toBe(1_100);

    await store.create("local", "task", 50);
    executions.enqueue(job("local", { target: "local" }), 100);
    expect(executions.status("local")).toMatchObject({ state: "queued", target: "local" });
    expect(executions.takeDue(1_000_000, 1_000_000)).toEqual([]);
    expect(executions.nextAlarm(9_999)).toBe(1_100);
  });

  it("queues cancellation behind a delivered dispatch and closes unadmitted work", async () => {
    const { store, storage } = setup();
    const executions = store.executions;
    await store.create("admitted", "task", 50);
    expect(await store.admit("admitted")).toBe(true);
    executions.enqueue(job("admitted"), 100);
    expect(executions.takeDue(100, 200)).toHaveLength(1);
    executions.delivered("admitted", "dispatch");

    expect(executions.requestCancellation("admitted", 300)).toBe(true);
    expect(executions.status("admitted")).toMatchObject({
      state: "running",
      cancellationRequested: true,
    });
    expect(executions.takeDue(300, 400)).toEqual([{ kind: "cancel", launchId: "admitted" }]);
    executions.delivered("admitted", "cancel");
    expect(executions.takeDue(500, 600)).toEqual([]);

    await store.create("unadmitted", "task", 50);
    executions.enqueue(job("unadmitted"), 100);
    expect(executions.requestCancellation("unadmitted", 300)).toBe(true);
    expect(executions.status("unadmitted")).toMatchObject({
      state: "cancelled",
      cancellationRequested: true,
    });
    expect(executions.takeDue(300, 400)).toEqual([]);

    storage.sql.exec(
      "UPDATE tubeless_launches SET state = 'finished' WHERE launch_id = ?",
      "unadmitted"
    );
    expect(executions.requestCancellation("unadmitted", 400)).toBe(false);
  });

  it("fences execution claims against admitted or cancelled intent", async () => {
    const { store } = setup();
    const executions = store.executions;
    expect(executions.claim("legacy", false)).toBe(true);

    await store.create("pending", "task", 50);
    executions.enqueue(job("pending"), 100);
    expect(executions.takeDue(100, 200)).toHaveLength(1);
    expect(executions.claim("pending", false)).toBe(true);
    expect(executions.claim("pending", true)).toBe(false);
    expect(executions.takeDue(200, 300)).toEqual([]);

    await store.create("cancelled", "task", 50);
    executions.enqueue(job("cancelled"), 100);
    expect(executions.requestCancellation("cancelled", 200)).toBe(true);
    expect(executions.claim("cancelled", false)).toBe(false);
  });

  it("derives status from admission and terminal history", async () => {
    const { store, storage, events } = setup();
    const executions = store.executions;
    expect(executions.status("missing")).toBeUndefined();

    await store.create("queued", "task", 50);
    executions.enqueue(job("queued"), 100);
    expect(executions.status("queued")).toMatchObject({ state: "queued" });

    await store.create("running", "task", 50);
    expect(await store.admit("running")).toBe(true);
    expect(executions.status("running")).toMatchObject({ state: "running" });

    await store.create("failed", "task", 50);
    storage.sql.exec("UPDATE tubeless_launches SET state = 'failed' WHERE launch_id = ?", "failed");
    expect(executions.status("failed")).toMatchObject({ state: "failed" });

    await store.create("unknown", "task", 50);
    storage.sql.exec(
      "UPDATE tubeless_launches SET state = 'failed', admitted = 1 WHERE launch_id = ?",
      "unknown"
    );
    expect(executions.status("unknown")).toMatchObject({ state: "outcome_unknown" });

    await store.create("done", "task", 50);
    events.append([started("done-run"), completed("done-run", "completed")]);
    storage.sql.exec(
      "UPDATE tubeless_launches SET state = 'finished', admitted = 1, run_id = 'done-run' WHERE launch_id = ?",
      "done"
    );
    expect(executions.status("done")).toMatchObject({ state: "completed", runId: "done-run" });

    await store.create("lost", "task", 50);
    storage.sql.exec(
      "UPDATE tubeless_launches SET state = 'finished', admitted = 1, run_id = 'lost-run' WHERE launch_id = ?",
      "lost"
    );
    expect(executions.status("lost")).toEqual({
      executionId: "lost",
      commandId: "task",
      state: "outcome_unknown",
      cancellationRequested: false,
      runId: "lost-run",
      reason: "history_unavailable",
    });
  });

  it("uses the newest recovery run for status and terminal outcome", async () => {
    const { store, storage, events } = setup();
    const executions = store.executions;
    await store.create("recovered", "task", 50);
    executions.recordRecoveryRun("recovered", "old");
    executions.recordRecoveryRun("recovered", "latest");
    events.append([completed("latest", "completed")]);
    storage.sql.exec(
      "UPDATE tubeless_launches SET state = 'finished', admitted = 1 WHERE launch_id = ?",
      "recovered"
    );
    expect(executions.status("recovered")).toMatchObject({
      runId: "latest",
      state: "completed",
    });

    executions.clearRecoveryRuns();
    expect(executions.status("recovered")).toMatchObject({
      state: "outcome_unknown",
      reason: "history_unavailable",
    });
    expect(executions.status("recovered")).not.toHaveProperty("runId");
  });

  it("takes due work in stable batches of twenty", async () => {
    const { store } = setup();
    const executions = store.executions;
    const launchIds = Array.from(
      { length: 21 },
      (_, index) => `l${String(index).padStart(2, "0")}`
    );
    for (const launchId of launchIds) {
      await store.create(launchId, "task", 1);
      executions.enqueue(job(launchId), 100);
    }

    const first = executions.takeDue(100, 200);
    expect(first.map((action) => action.launchId).sort()).toEqual(launchIds.slice(0, 20));
    for (const action of first) executions.delivered(action.launchId, action.kind);
    expect(executions.takeDue(200, 300)).toEqual([
      { kind: "dispatch", launchId: "l20", job: job("l20") },
    ]);
  });
});
