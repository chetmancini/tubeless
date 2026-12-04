import {
  openRunStartsQuery,
  storedRunEvent,
  type RunEventRecord,
} from "../../run-store/run-store-sql.js";
import {
  JOURNAL_OUTCOME_UNKNOWN,
  PIPELINE_TRACE_VERSION,
} from "../../tracing/tracing-constants.js";
import type { PipelineTraceEvent } from "../../tracing/tracing.js";
import type { StudioLaunchMetadata } from "../../studio/shared/launch-metadata.js";
import type { SqliteExecutionStore } from "../execution-store-sqlite.js";
import { LAUNCH_OWNERSHIP, TRUSTED_LAUNCHES } from "../execution/launch-ownership.js";
import type { createSqliteLaunchMetadataStore } from "../launch-metadata-sqlite.js";
import type { HostedFailureReason } from "../run-contract.js";
import type { SqliteStorage } from "../sqlite-storage.js";

/** Appends share the adapter's surrounding transaction. */
export interface LaunchEventStore {
  append(events: readonly PipelineTraceEvent[]): void;
}

type LaunchState = "starting" | "running" | "finished" | "failed";

interface LaunchRecord {
  readonly launchId: string;
  readonly commandId: string;
  readonly runId?: string;
  readonly pipelineId?: string;
  readonly dryRun: boolean;
  readonly stepCount: number;
  readonly state: LaunchState;
  readonly ownership: "trusted" | "attempt";
  /** The executor was cleared to execute user code; a start failure must not close it. */
  readonly admitted: boolean;
  readonly lastBatch: number;
  readonly recoveryGeneration?: number;
}

export function isTerminalLaunchState(state: LaunchState): boolean {
  return state === "finished" || state === "failed";
}

type PipelineStartedEvent = Extract<PipelineTraceEvent, { name: "pipeline.started" }>;

/** A failed completion mirroring the identity core gives a run's own completion event. */
function hostTerminatedEvent(
  started: PipelineStartedEvent,
  message: string,
  nowMs: number
): PipelineTraceEvent {
  return {
    version: PIPELINE_TRACE_VERSION,
    name: "pipeline.completed",
    runId: started.runId,
    pipelineId: started.pipelineId,
    ...(started.parentRunId === undefined ? {} : { parentRunId: started.parentRunId }),
    ...(started.correlationId === undefined ? {} : { correlationId: started.correlationId }),
    ...(started.itemKey === undefined ? {} : { itemKey: started.itemKey }),
    ...(started.iteration === undefined ? {} : { iteration: started.iteration }),
    timestampMs: nowMs,
    payload: {
      dryRun: started.payload.dryRun,
      errorCount: 1,
      finalized: false,
      status: "failed",
      stepCount: started.payload.stepCount,
    },
    error: { code: "TUBELESS_RUN_CANCELLED", kind: "cancellation", message, phase: "execution" },
  };
}

/**
 * Shared launch state and history. The caller owns the transaction for mutations
 * that also write attempt records, receipts, or execution state.
 */
export class SqliteLaunchRecords {
  constructor(
    private readonly sql: SqliteStorage["sql"],
    private readonly events: LaunchEventStore,
    private readonly metadata: ReturnType<typeof createSqliteLaunchMetadataStore>,
    private readonly executions: SqliteExecutionStore
  ) {
    sql.exec(`CREATE TABLE IF NOT EXISTS tubeless_launches (
      launch_id TEXT PRIMARY KEY,
      command_id TEXT NOT NULL,
      run_id TEXT,
      pipeline_id TEXT,
      dry_run INTEGER NOT NULL DEFAULT 0,
      step_count INTEGER NOT NULL DEFAULT 0,
      state TEXT NOT NULL,
      admitted INTEGER NOT NULL DEFAULT 0,
      last_batch INTEGER NOT NULL DEFAULT -1,
      recovery_generation INTEGER,
      created_at_ms INTEGER NOT NULL
    )`);
    if (
      !sql
        .exec("PRAGMA table_info(tubeless_launches)")
        .toArray()
        .some(({ name }) => name === "recovery_generation")
    )
      sql.exec("ALTER TABLE tubeless_launches ADD COLUMN recovery_generation INTEGER");
    sql.exec(
      "CREATE INDEX IF NOT EXISTS tubeless_launches_run_id_idx ON tubeless_launches(run_id)"
    );
    sql.exec(
      "CREATE INDEX IF NOT EXISTS tubeless_launches_active_idx ON tubeless_launches(state) WHERE state IN ('starting', 'running')"
    );
  }

  /** Synchronous so target-owned history deletion can check eligibility in its transaction. */
  hasActiveLaunches(): boolean {
    return (
      this.sql
        .exec("SELECT 1 FROM tubeless_launches WHERE state IN ('starting', 'running') LIMIT 1")
        .toArray().length > 0
    );
  }

  create(
    launchId: string,
    commandId: string,
    nowMs: number,
    metadata?: StudioLaunchMetadata,
    recoveryGeneration: 0 | null = null
  ): void {
    this.sql.exec(
      "INSERT INTO tubeless_launches (launch_id, command_id, state, created_at_ms, recovery_generation) VALUES (?, ?, 'starting', ?, ?)",
      launchId,
      commandId,
      nowMs,
      recoveryGeneration
    );
    if (metadata) this.metadata.record(metadata);
  }

  get(launchId: string): LaunchRecord | undefined {
    const row = this.sql
      .exec(`${LAUNCH_OWNERSHIP} SELECT * FROM launch_ownership WHERE launch_id = ?`, launchId)
      .toArray()[0];
    if (!row) return undefined;
    return {
      launchId: String(row.launch_id),
      commandId: String(row.command_id),
      ...(row.run_id == null ? {} : { runId: String(row.run_id) }),
      ...(row.pipeline_id == null ? {} : { pipelineId: String(row.pipeline_id) }),
      dryRun: Number(row.dry_run) === 1,
      stepCount: Number(row.step_count),
      // SAFETY: state is only ever written from LaunchState literals in this class.
      state: row.state as LaunchState,
      ownership: Number(row.has_attempt) === 1 ? "attempt" : "trusted",
      admitted: Number(row.admitted) === 1,
      lastBatch: Number(row.last_batch),
      ...(typeof row.recovery_generation === "number"
        ? { recoveryGeneration: row.recovery_generation }
        : {}),
    };
  }

  getOpen(launchId: string): LaunchRecord | undefined {
    const launch = this.get(launchId);
    return launch && !isTerminalLaunchState(launch.state) ? launch : undefined;
  }

  markAdmitted(launchId: string): void {
    this.sql.exec("UPDATE tubeless_launches SET admitted = 1 WHERE launch_id = ?", launchId);
  }

  /** Verify the generation before changing history or settling the execution. */
  ownsRecovery(launchId: string, generation?: number): boolean {
    const value = this.sql
      .exec("SELECT recovery_generation FROM tubeless_launches WHERE launch_id = ?", launchId)
      .toArray()[0]?.recovery_generation;
    return (typeof value === "number" ? value : undefined) === generation;
  }

  resetForRecovery(launchId: string, generation: number): void {
    this.sql.exec(
      "UPDATE tubeless_launches SET recovery_generation = ?, run_id = NULL, state = 'starting', last_batch = -1 WHERE launch_id = ?",
      generation,
      launchId
    );
  }

  markFailed(launchId: string): void {
    this.sql.exec("UPDATE tubeless_launches SET state = 'failed' WHERE launch_id = ?", launchId);
  }

  /** Append and transition an already-validated launch within the caller's transaction. */
  commitBatch(
    launch: LaunchRecord,
    sequence: number,
    events: readonly PipelineTraceEvent[]
  ): string | undefined {
    this.events.append(events);
    let { runId, pipelineId, dryRun, stepCount, state } = launch;
    for (const event of events) {
      if (
        runId === undefined &&
        event.name === "pipeline.started" &&
        event.parentRunId === undefined
      ) {
        runId = event.runId;
        pipelineId = event.pipelineId;
        dryRun = event.payload.dryRun;
        stepCount = event.payload.stepCount;
        state = "running";
        if (launch.recoveryGeneration !== undefined)
          this.executions.recordRecoveryRun(launch.launchId, runId);
      } else if (event.name === "pipeline.completed" && event.runId === runId) {
        state = "finished";
        if (launch.ownership === "trusted") {
          const uncertain =
            event.error?.sourceCode === JOURNAL_OUTCOME_UNKNOWN &&
            (launch.recoveryGeneration !== undefined ||
              this.executions.status(launch.launchId)?.target === "local");
          this.executions.settle(
            launch.launchId,
            uncertain ? "outcome_unknown" : event.payload.status,
            uncertain ? "journal_outcome_unknown" : undefined
          );
        }
      }
    }
    this.sql.exec(
      `UPDATE tubeless_launches
         SET run_id = ?, pipeline_id = ?, dry_run = ?, step_count = ?, state = ?, last_batch = ?
         WHERE launch_id = ?`,
      runId ?? null,
      pipelineId ?? null,
      dryRun ? 1 : 0,
      stepCount,
      state,
      sequence,
      launch.launchId
    );
    return runId;
  }

  fail(launch: LaunchRecord, message: string, nowMs: number, reason?: HostedFailureReason): void {
    if (isTerminalLaunchState(launch.state)) return;
    if (launch.runId) this.events.append(this.interruptRuns(launch.runId, message, nowMs));
    this.markFailed(launch.launchId);
    if (launch.ownership === "trusted")
      this.executions.settle(
        launch.launchId,
        launch.admitted ? "outcome_unknown" : "failed",
        reason === "host_terminated" && !launch.admitted
          ? "start_unconfirmed"
          : (reason ?? "host_failure")
      );
  }

  /** Close open runs, children before parents, except independently owned branches. */
  interruptRuns(
    rootRunId: string,
    message: string,
    nowMs: number,
    excludedBranches: readonly string[] = []
  ): PipelineTraceEvent[] {
    const { sql, params } = openRunStartsQuery(rootRunId, excludedBranches);
    const rows = this.sql.exec(sql, ...params).toArray() as unknown as RunEventRecord[];
    const closed = new Set<string>();
    const completions: PipelineTraceEvent[] = [];
    for (const row of rows) {
      const started = storedRunEvent(row);
      if (started.name !== "pipeline.started" || closed.has(started.runId)) continue;
      closed.add(started.runId);
      completions.push(hostTerminatedEvent(started, message, nowMs));
    }
    return completions;
  }

  liveRunIds(): readonly string[] {
    return this.sql
      .exec(
        `${TRUSTED_LAUNCHES} SELECT run_id FROM trusted_launches WHERE state = 'running' AND run_id IS NOT NULL ORDER BY created_at_ms`
      )
      .toArray()
      .map((row) => String(row.run_id));
  }

  launchIdForRun(runId: string): string | undefined {
    const row = this.sql
      .exec(
        `${TRUSTED_LAUNCHES} SELECT launch_id FROM trusted_launches WHERE run_id = ? AND state = 'running'`,
        runId
      )
      .toArray()[0];
    return row ? String(row.launch_id) : undefined;
  }
}
