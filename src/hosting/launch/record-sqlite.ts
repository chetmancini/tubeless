import type { RunEventRecord } from "../../run-store/run-store-sql.js";
import { openRunStartsQuery, storedRunEvent } from "../../run-store/run-store-sql.js";
import type { StudioLaunchMetadata } from "../../studio/shared/launch-metadata.js";
import {
  JOURNAL_OUTCOME_UNKNOWN,
  PIPELINE_TRACE_VERSION,
} from "../../tracing/tracing-constants.js";
import type { PipelineTraceEvent } from "../../tracing/tracing.js";
import { LAUNCH_OWNERSHIP, TRUSTED_LAUNCHES } from "../execution/launch-ownership.js";
import type { SqliteExecutionStore } from "../execution-store-sqlite.js";
import type { HostedLaunchStatus } from "../launch-admission.js";
import type { LaunchEventStore } from "../launch-store.js";
import type { HostedFailureReason } from "../run-contract.js";
import type { SqliteStorage } from "../sqlite-storage.js";

type LaunchState = "starting" | "running" | "finished" | "failed";

/** A `tubeless_launches` row joined with the attempt-ownership flag. */
export interface LaunchRecord {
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

const TERMINAL: Record<LaunchState, boolean> = {
  starting: false,
  running: false,
  finished: true,
  failed: true,
};

export function isTerminalLaunch(launch: Pick<LaunchRecord, "state">): boolean {
  return TERMINAL[launch.state];
}

/** The metadata sink a launch creation writes through inside its own transaction. */
export interface LaunchMetadataRecorder {
  record(metadata: StudioLaunchMetadata): void;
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
 * The `tubeless_launches` row, its history sequence and its execution receipt.
 * Operations never open a transaction, so callers compose them with the attempt
 * and collector mutations that must commit atomically alongside launch state.
 */
export class SqliteLaunchRecords {
  readonly #storage: SqliteStorage;
  readonly #events: LaunchEventStore;
  readonly #executions: SqliteExecutionStore;
  readonly #metadata: LaunchMetadataRecorder;
  readonly #now: () => number;

  constructor(deps: {
    storage: SqliteStorage;
    events: LaunchEventStore;
    executions: SqliteExecutionStore;
    metadata: LaunchMetadataRecorder;
    now: () => number;
  }) {
    this.#storage = deps.storage;
    this.#events = deps.events;
    this.#executions = deps.executions;
    this.#metadata = deps.metadata;
    this.#now = deps.now;
    const { sql } = deps.storage;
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

  /** Caller owns the surrounding transaction. */
  create(
    launchId: string,
    commandId: string,
    nowMs: number,
    metadata?: StudioLaunchMetadata,
    recoveryGeneration: 0 | null = null
  ): void {
    this.#storage.sql.exec(
      "INSERT INTO tubeless_launches (launch_id, command_id, state, created_at_ms, recovery_generation) VALUES (?, ?, 'starting', ?, ?)",
      launchId,
      commandId,
      nowMs,
      recoveryGeneration
    );
    if (metadata) this.#metadata.record(metadata);
  }

  get(launchId: string): LaunchRecord | undefined {
    const row = this.#storage.sql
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
      // SAFETY: state is only ever written from LaunchState literals in this module.
      state: row.state as LaunchState,
      ownership: Number(row.has_attempt) === 1 ? "attempt" : "trusted",
      admitted: Number(row.admitted) === 1,
      lastBatch: Number(row.last_batch),
      ...(typeof row.recovery_generation === "number"
        ? { recoveryGeneration: row.recovery_generation }
        : {}),
    };
  }

  /** Repeatable admission for a trusted launch. Caller owns the surrounding transaction. */
  admit(launch: LaunchRecord): boolean {
    if (!this.#executions.claim(launch.launchId, launch.admitted)) return false;
    this.#storage.sql.exec(
      "UPDATE tubeless_launches SET admitted = 1 WHERE launch_id = ?",
      launch.launchId
    );
    return true;
  }

  async launchStatus(launchId: string): Promise<HostedLaunchStatus | undefined> {
    const launch = this.get(launchId);
    if (!launch || launch.ownership !== "trusted") return undefined;
    return {
      launchId,
      commandId: launch.commandId,
      state: launch.state,
      ...(launch.runId === undefined ? {} : { runId: launch.runId }),
    };
  }

  hasActiveLaunches(): boolean {
    return (
      this.#storage.sql
        .exec("SELECT 1 FROM tubeless_launches WHERE state IN ('starting', 'running') LIMIT 1")
        .toArray().length > 0
    );
  }

  /** Append and transition an already-validated launch within the caller's transaction. */
  commitBatch(
    launch: LaunchRecord,
    sequence: number,
    events: readonly PipelineTraceEvent[]
  ): string | undefined {
    this.#events.append(events);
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
          this.#executions.recordRecoveryRun(launch.launchId, runId);
      } else if (event.name === "pipeline.completed" && event.runId === runId) {
        state = "finished";
        if (launch.ownership === "trusted") {
          const uncertain =
            event.error?.sourceCode === JOURNAL_OUTCOME_UNKNOWN &&
            (launch.recoveryGeneration !== undefined ||
              this.#executions.status(launch.launchId)?.target === "local");
          this.#executions.settle(
            launch.launchId,
            uncertain ? "outcome_unknown" : event.payload.status,
            uncertain ? "journal_outcome_unknown" : undefined
          );
        }
      }
    }
    this.#storage.sql.exec(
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

  /** Close an open launch; a no-op once terminal. Caller owns the surrounding transaction. */
  fail(launch: LaunchRecord, message: string, nowMs: number, reason?: HostedFailureReason): void {
    if (isTerminalLaunch(launch)) return;
    if (launch.runId) this.#events.append(this.interruptRuns(launch.runId, message, nowMs));
    this.#storage.sql.exec(
      "UPDATE tubeless_launches SET state = 'failed' WHERE launch_id = ?",
      launch.launchId
    );
    if (launch.ownership === "trusted")
      this.#executions.settle(
        launch.launchId,
        launch.admitted ? "outcome_unknown" : "failed",
        reason === "host_terminated" && !launch.admitted
          ? "start_unconfirmed"
          : (reason ?? "host_failure")
      );
  }

  /** Verify the generation before changing history or settling the execution. */
  ownsRecovery(launchId: string, generation?: number): boolean {
    const value = this.#storage.sql
      .exec("SELECT recovery_generation FROM tubeless_launches WHERE launch_id = ?", launchId)
      .toArray()[0]?.recovery_generation;
    return (typeof value === "number" ? value : undefined) === generation;
  }

  /** Caller owns this transaction together with cancellation cleanup. */
  admitRecovery(
    launchId: string,
    generation: number | undefined,
    activeStageRunIds: readonly string[]
  ): "admitted" | "closed" | "cancelled" {
    const launch = this.get(launchId);
    if (
      !launch ||
      launch.ownership !== "trusted" ||
      isTerminalLaunch(launch) ||
      launch.recoveryGeneration === undefined
    )
      return "closed";
    const nextGeneration = generation ?? launch.recoveryGeneration + 1;
    if (nextGeneration <= launch.recoveryGeneration) return "closed";
    if (this.#executions.status(launchId)?.cancellationRequested) {
      if (launch.runId)
        this.#events.append(
          this.interruptRuns(launch.runId, "Execution cancelled during recovery.", this.#now())
        );
      this.#storage.sql.exec(
        "UPDATE tubeless_launches SET state = 'failed' WHERE launch_id = ?",
        launchId
      );
      this.#executions.settle(launchId, "cancelled");
      return "cancelled";
    }
    if (!launch.admitted && !this.admit(launch)) return "closed";
    // Runner-owned branches stay attached to their original parent and keep their leases.
    if (launch.runId)
      this.#events.append(
        this.interruptRuns(
          launch.runId,
          "Execution attempt interrupted. Recovery uses the execution journal.",
          this.#now(),
          activeStageRunIds
        )
      );
    this.#storage.sql.exec(
      "UPDATE tubeless_launches SET recovery_generation = ?, run_id = NULL, state = 'starting', last_batch = -1 WHERE launch_id = ?",
      nextGeneration,
      launchId
    );
    return "admitted";
  }

  /** Close open runs, children before parents, except independently owned branches. */
  interruptRuns(
    rootRunId: string,
    message: string,
    nowMs: number,
    excludedBranches: readonly string[] = []
  ): PipelineTraceEvent[] {
    const { sql, params } = openRunStartsQuery(rootRunId, excludedBranches);
    const rows = this.#storage.sql.exec(sql, ...params).toArray() as unknown as RunEventRecord[];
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

  async liveRunIds(): Promise<readonly string[]> {
    return this.#storage.sql
      .exec(
        `${TRUSTED_LAUNCHES} SELECT run_id FROM trusted_launches WHERE state = 'running' AND run_id IS NOT NULL ORDER BY created_at_ms`
      )
      .toArray()
      .map((row) => String(row.run_id));
  }

  async launchIdForRun(runId: string): Promise<string | undefined> {
    const row = this.#storage.sql
      .exec(
        `${TRUSTED_LAUNCHES} SELECT launch_id FROM trusted_launches WHERE run_id = ? AND state = 'running'`,
        runId
      )
      .toArray()[0];
    return row ? String(row.launch_id) : undefined;
  }
}
