import type { PipelineRunEventQuery, PipelineRunEventReader } from "../run-store/run-store.js";
import type { PipelineTraceEvent } from "../tracing/tracing.js";
import { SqliteAttemptLedger } from "./attempt/ledger-sqlite.js";
import {
  HostedAttemptConflict,
  type AttemptBatchAcknowledgement,
  type HostedAttemptDefinition,
  type HostedAttemptOwner,
  type HostedAttemptStore,
} from "./attempt/store.js";
import { SqliteAttemptStore } from "./attempt/store-sqlite.js";
import { SqliteCollectorStore } from "./collector/store-sqlite.js";
import type {
  CollectorAuthorization,
  CollectorCredential,
  HostedCollectorStore,
  StoredCollectorCredential,
} from "./collector/store.js";
import { SqliteExecutionStore } from "./execution-store-sqlite.js";
import type { HostedLaunchAdmissionStore } from "./launch-admission.js";
import { createSqliteLaunchAdmissionStore } from "./launch-admission-sqlite.js";
import {
  createSqliteLaunchMetadataStore,
  type SqliteLaunchMetadataStore,
} from "./launch-metadata-sqlite.js";
import { SqliteLaunchRecords, isTerminalLaunch } from "./launch/record-sqlite.js";
import type { BatchAcknowledgement, HostedLaunchStore, LaunchEventStore } from "./launch-store.js";
import type { HostedFailureReason } from "./run-contract.js";
import type { SqliteStorage } from "./sqlite-storage.js";

/**
 * SQLite launch/history adapter; event appends and launch transitions share one
 * connection. Launch records, attempts and collector credentials are separate
 * owners composed over that connection so every mutation still commits in one
 * transaction.
 */
export class SqliteHostedLaunchStore
  implements HostedLaunchStore, HostedAttemptStore, HostedCollectorStore
{
  readonly admissions: HostedLaunchAdmissionStore;
  readonly metadata: SqliteLaunchMetadataStore;
  readonly executions: SqliteExecutionStore;
  readonly attemptLedger: SqliteAttemptLedger;
  readonly #storage: SqliteStorage;
  readonly #events: LaunchEventStore & PipelineRunEventReader;
  readonly #launches: SqliteLaunchRecords;
  readonly #attempts: SqliteAttemptStore;
  readonly #collector: SqliteCollectorStore;

  constructor(
    storage: SqliteStorage,
    events: LaunchEventStore & PipelineRunEventReader,
    now: () => number = Date.now
  ) {
    this.#storage = storage;
    this.#events = events;
    this.metadata = createSqliteLaunchMetadataStore(storage);
    this.executions = new SqliteExecutionStore(storage);
    this.#launches = new SqliteLaunchRecords({
      storage,
      events,
      executions: this.executions,
      metadata: this.metadata,
      now,
    });
    this.attemptLedger = new SqliteAttemptLedger(storage.sql);
    this.#attempts = new SqliteAttemptStore({
      storage,
      launches: this.#launches,
      ledger: this.attemptLedger,
    });
    this.#collector = new SqliteCollectorStore({
      storage,
      attempts: this.#attempts,
      launches: this.#launches,
      now,
    });
    this.admissions = createSqliteLaunchAdmissionStore(
      storage,
      ({ job, createdAtMs, metadata }) => {
        this.#launches.create(
          job.launchId,
          job.commandId,
          createdAtMs,
          metadata,
          job.recoveryDefinitionId !== undefined ? 0 : null
        );
        if (job.deploymentId !== undefined) this.executions.enqueue(job, createdAtMs);
      }
    );
  }

  /** Synchronous so target-owned history deletion can check eligibility in its transaction. */
  hasActiveLaunches(): boolean {
    return this.#launches.hasActiveLaunches();
  }

  /** Caller excludes active launches and clears recorded event content in the same transaction. */
  clearHistoryIndexes(): void {
    this.metadata.clear();
    this.executions.clearRecoveryRuns();
  }

  async create(launchId: string, commandId: string, nowMs: number): Promise<void> {
    this.#launches.create(launchId, commandId, nowMs);
  }

  launchStatus(launchId: string) {
    return this.#launches.launchStatus(launchId);
  }

  /** Verify the generation before changing history or settling the execution. */
  ownsRecovery(launchId: string, generation?: number): boolean {
    return this.#launches.ownsRecovery(launchId, generation);
  }

  /** Caller owns this transaction together with cancellation cleanup. */
  admitRecovery(
    launchId: string,
    generation: number | undefined,
    activeStageRunIds: readonly string[]
  ): "admitted" | "closed" | "cancelled" {
    return this.#launches.admitRecovery(launchId, generation, activeStageRunIds);
  }

  /** Clear an open launch to execute; a closed or unknown launch must never run user code. */
  async admit(launchId: string): Promise<boolean> {
    return this.#storage.transactionSync(() => {
      const launch = this.#launches.get(launchId);
      if (
        !launch ||
        isTerminalLaunch(launch) ||
        launch.ownership === "attempt" ||
        launch.recoveryGeneration !== undefined
      )
        return false;
      return this.#launches.admit(launch);
    });
  }

  /**
   * Open launches require the next committed sequence. Replays return the persisted
   * root identity; closed launches reject new batches without changing that sequence.
   */
  async acceptBatch(
    launchId: string,
    sequence: number,
    events: readonly PipelineTraceEvent[]
  ): Promise<BatchAcknowledgement> {
    return this.#storage.transactionSync(() => {
      const launch = this.#launches.get(launchId);
      if (!launch) throw new Error(`Unknown launch ${JSON.stringify(launchId)}.`);
      if (launch.ownership === "attempt") throw new HostedAttemptConflict("ownership");
      if (sequence <= launch.lastBatch)
        return { accepted: true, ...(launch.runId === undefined ? {} : { runId: launch.runId }) };
      if (isTerminalLaunch(launch)) return { accepted: false };
      if (sequence > launch.lastBatch + 1)
        throw new Error(
          `Launch ${launchId} expected batch ${launch.lastBatch + 1} but received ${sequence}.`
        );
      const runId = this.#launches.commitBatch(launch, sequence, events);
      return { accepted: true, ...(runId === undefined ? {} : { runId }) };
    });
  }

  async failUnadmitted(launchId: string, message: string, nowMs: number): Promise<void> {
    this.#storage.transactionSync(() => {
      const launch = this.#launches.get(launchId);
      if (launch && !launch.admitted) this.#launches.fail(launch, message, nowMs);
    });
  }

  async fail(
    launchId: string,
    message: string,
    nowMs: number,
    reason?: HostedFailureReason
  ): Promise<void> {
    this.#storage.transactionSync(() => {
      const launch = this.#launches.get(launchId);
      if (launch) this.#launches.fail(launch, message, nowMs, reason);
    });
  }

  /** Close open runs, children before parents, except independently owned branches. */
  interruptRuns(
    rootRunId: string,
    message: string,
    nowMs: number,
    excludedBranches: readonly string[] = []
  ): PipelineTraceEvent[] {
    return this.#launches.interruptRuns(rootRunId, message, nowMs, excludedBranches);
  }

  liveRunIds(): Promise<readonly string[]> {
    return this.#launches.liveRunIds();
  }

  launchIdForRun(runId: string): Promise<string | undefined> {
    return this.#launches.launchIdForRun(runId);
  }

  listEvents(query?: PipelineRunEventQuery) {
    return this.#events.listEvents(query);
  }

  close() {
    return this.#events.close();
  }

  createAttempt(definition: HostedAttemptDefinition): Promise<void> {
    return this.#attempts.createAttempt(definition);
  }

  claimAttempt(owner: HostedAttemptOwner, deploymentId: string, nowMs: number): Promise<boolean> {
    return this.#attempts.claimAttempt(owner, deploymentId, nowMs);
  }

  acceptAttemptBatch(
    owner: HostedAttemptOwner,
    body: Uint8Array
  ): Promise<AttemptBatchAcknowledgement> {
    return this.#attempts.acceptAttemptBatch(owner, body);
  }

  requestAttemptCancellation(launchId: string, attemptId: string): Promise<boolean> {
    return this.#attempts.requestAttemptCancellation(launchId, attemptId);
  }

  liveAttemptRunIds(deploymentId: string): Promise<readonly string[]> {
    return this.#attempts.liveAttemptRunIds(deploymentId);
  }

  requestAttemptRunCancellation(runId: string, deploymentId: string): Promise<boolean> {
    return this.#attempts.requestAttemptRunCancellation(runId, deploymentId);
  }

  revokeAttempt(launchId: string, attemptId: string): Promise<void> {
    return this.#attempts.revokeAttempt(launchId, attemptId);
  }

  provisionCollectorAttempt(
    definition: HostedAttemptDefinition,
    credential: CollectorCredential
  ): Promise<void> {
    return this.#collector.provisionCollectorAttempt(definition, credential);
  }

  getCollectorCredential(
    launchId: string,
    credentialId: string
  ): Promise<StoredCollectorCredential | undefined> {
    return this.#collector.getCollectorCredential(launchId, credentialId);
  }

  claimCollectorAttempt(
    authority: CollectorAuthorization,
    workerId: string,
    deploymentId: string
  ): Promise<boolean> {
    return this.#collector.claimCollectorAttempt(authority, workerId, deploymentId);
  }

  collectorCancellationRequested(
    authority: CollectorAuthorization,
    workerId: string
  ): Promise<boolean> {
    return this.#collector.collectorCancellationRequested(authority, workerId);
  }

  acceptCollectorBatch(
    authority: CollectorAuthorization,
    workerId: string,
    body: Uint8Array
  ): Promise<AttemptBatchAcknowledgement> {
    return this.#collector.acceptCollectorBatch(authority, workerId, body);
  }

  reportCollectorFailure(
    authority: CollectorAuthorization,
    workerId: string,
    body: Uint8Array
  ): Promise<boolean> {
    return this.#collector.reportCollectorFailure(authority, workerId, body);
  }
}
