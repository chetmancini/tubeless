import type {
  HostedCollectorStore,
  CollectorCredential,
  CollectorAuthorization,
} from "./collector/store.js";
import { SqliteHostedCollectorStore } from "./collector/store-sqlite.js";
import {
  HostedAttemptConflict,
  type HostedAttemptDefinition,
  type HostedAttemptOwner,
  type HostedAttemptStore,
} from "./attempt/store.js";
import { SqliteHostedAttemptStore } from "./attempt/store-sqlite.js";
import type { SqliteAttemptLedger } from "./attempt/ledger-sqlite.js";
import type { BatchAcknowledgement, HostedLaunchStore } from "./launch-store.js";
import type { HostedLaunchAdmissionStore, HostedLaunchStatus } from "./launch-admission.js";
import { createSqliteLaunchAdmissionStore } from "./launch-admission-sqlite.js";
import { createSqliteLaunchMetadataStore } from "./launch-metadata-sqlite.js";
import {
  isTerminalLaunchState,
  SqliteLaunchRecords,
  type LaunchEventStore,
} from "./launch/records-sqlite.js";
import type { PipelineRunEventQuery, PipelineRunEventReader } from "../run-store/run-store.js";
import type { PipelineTraceEvent } from "../tracing/tracing.js";
import type { HostedFailureReason } from "./run-contract.js";
import { SqliteExecutionStore } from "./execution-store-sqlite.js";
import type { SqliteStorage } from "./sqlite-storage.js";

/** Trusted launch operations and the shared entry point for the attempt and collector stores. */
export class SqliteHostedLaunchStore
  implements HostedLaunchStore, HostedAttemptStore, HostedCollectorStore
{
  readonly admissions: HostedLaunchAdmissionStore;
  readonly metadata: ReturnType<typeof createSqliteLaunchMetadataStore>;
  readonly executions: SqliteExecutionStore;
  readonly attemptLedger: SqliteAttemptLedger;
  readonly #launches: SqliteLaunchRecords;
  readonly #attempts: SqliteHostedAttemptStore;
  readonly #collector: HostedCollectorStore;

  constructor(
    private readonly storage: SqliteStorage,
    private readonly events: LaunchEventStore & PipelineRunEventReader,
    private readonly now: () => number = Date.now
  ) {
    this.metadata = createSqliteLaunchMetadataStore(storage);
    this.executions = new SqliteExecutionStore(storage);
    this.#launches = new SqliteLaunchRecords(storage.sql, events, this.metadata, this.executions);
    this.#attempts = new SqliteHostedAttemptStore(storage, this.#launches);
    this.attemptLedger = this.#attempts.ledger;
    this.#collector = new SqliteHostedCollectorStore(storage, this.#attempts, this.#launches, now);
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

  async launchStatus(launchId: string): Promise<HostedLaunchStatus | undefined> {
    const launch = this.#launches.get(launchId);
    if (!launch || launch.ownership !== "trusted") return undefined;
    return {
      launchId,
      commandId: launch.commandId,
      state: launch.state,
      ...(launch.runId === undefined ? {} : { runId: launch.runId }),
    };
  }

  #admit(launchId: string, admitted: boolean): boolean {
    if (!this.executions.claim(launchId, admitted)) return false;
    this.#launches.markAdmitted(launchId);
    return true;
  }

  ownsRecovery(launchId: string, generation?: number): boolean {
    return this.#launches.ownsRecovery(launchId, generation);
  }

  /** Caller owns this transaction together with cancellation cleanup. */
  admitRecovery(
    launchId: string,
    generation: number | undefined,
    activeStageRunIds: readonly string[]
  ): "admitted" | "closed" | "cancelled" {
    const launch = this.#launches.getOpen(launchId);
    if (!launch || launch.ownership !== "trusted" || launch.recoveryGeneration === undefined)
      return "closed";
    const nextGeneration = generation ?? launch.recoveryGeneration + 1;
    if (nextGeneration <= launch.recoveryGeneration) return "closed";
    if (this.executions.status(launchId)?.cancellationRequested) {
      if (launch.runId)
        this.events.append(
          this.interruptRuns(launch.runId, "Execution cancelled during recovery.", this.now())
        );
      this.#launches.markFailed(launchId);
      this.executions.settle(launchId, "cancelled");
      return "cancelled";
    }
    if (!launch.admitted && !this.#admit(launchId, launch.admitted)) return "closed";
    // Runner-owned branches stay attached to their original parent and keep their leases.
    if (launch.runId)
      this.events.append(
        this.interruptRuns(
          launch.runId,
          "Execution attempt interrupted. Recovery uses the execution journal.",
          this.now(),
          activeStageRunIds
        )
      );
    this.#launches.resetForRecovery(launchId, nextGeneration);
    return "admitted";
  }

  /** Clear an open launch to execute; a closed or unknown launch must never run user code. */
  async admit(launchId: string): Promise<boolean> {
    return this.storage.transactionSync(() => {
      const launch = this.#launches.getOpen(launchId);
      if (!launch || launch.ownership === "attempt" || launch.recoveryGeneration !== undefined)
        return false;
      return this.#admit(launchId, launch.admitted);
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
    return this.storage.transactionSync(() => {
      const launch = this.#launches.get(launchId);
      if (!launch) throw new Error(`Unknown launch ${JSON.stringify(launchId)}.`);
      if (launch.ownership === "attempt") throw new HostedAttemptConflict("ownership");
      if (sequence <= launch.lastBatch)
        return { accepted: true, ...(launch.runId === undefined ? {} : { runId: launch.runId }) };
      if (isTerminalLaunchState(launch.state)) return { accepted: false };
      if (sequence > launch.lastBatch + 1)
        throw new Error(
          `Launch ${launchId} expected batch ${launch.lastBatch + 1} but received ${sequence}.`
        );
      const runId = this.#launches.commitBatch(launch, sequence, events);
      return { accepted: true, ...(runId === undefined ? {} : { runId }) };
    });
  }

  async failUnadmitted(launchId: string, message: string, nowMs: number): Promise<void> {
    this.storage.transactionSync(() => {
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
    this.storage.transactionSync(() => {
      const launch = this.#launches.get(launchId);
      if (launch) this.#launches.fail(launch, message, nowMs, reason);
    });
  }

  interruptRuns(
    rootRunId: string,
    message: string,
    nowMs: number,
    excludedBranches: readonly string[] = []
  ): PipelineTraceEvent[] {
    return this.#launches.interruptRuns(rootRunId, message, nowMs, excludedBranches);
  }

  async liveRunIds(): Promise<readonly string[]> {
    return this.#launches.liveRunIds();
  }

  async launchIdForRun(runId: string): Promise<string | undefined> {
    return this.#launches.launchIdForRun(runId);
  }

  createAttempt(definition: HostedAttemptDefinition) {
    return this.#attempts.createAttempt(definition);
  }

  claimAttempt(owner: HostedAttemptOwner, deploymentId: string, nowMs: number) {
    return this.#attempts.claimAttempt(owner, deploymentId, nowMs);
  }

  acceptAttemptBatch(owner: HostedAttemptOwner, body: Uint8Array) {
    return this.#attempts.acceptAttemptBatch(owner, body);
  }

  requestAttemptCancellation(launchId: string, attemptId: string) {
    return this.#attempts.requestAttemptCancellation(launchId, attemptId);
  }

  liveAttemptRunIds(deploymentId: string) {
    return this.#attempts.liveAttemptRunIds(deploymentId);
  }

  requestAttemptRunCancellation(runId: string, deploymentId: string) {
    return this.#attempts.requestAttemptRunCancellation(runId, deploymentId);
  }

  revokeAttempt(launchId: string, attemptId: string) {
    return this.#attempts.revokeAttempt(launchId, attemptId);
  }

  provisionCollectorAttempt(definition: HostedAttemptDefinition, credential: CollectorCredential) {
    return this.#collector.provisionCollectorAttempt(definition, credential);
  }

  getCollectorCredential(launchId: string, credentialId: string) {
    return this.#collector.getCollectorCredential(launchId, credentialId);
  }

  claimCollectorAttempt(authority: CollectorAuthorization, workerId: string, deploymentId: string) {
    return this.#collector.claimCollectorAttempt(authority, workerId, deploymentId);
  }

  acceptCollectorBatch(authority: CollectorAuthorization, workerId: string, body: Uint8Array) {
    return this.#collector.acceptCollectorBatch(authority, workerId, body);
  }

  collectorCancellationRequested(authority: CollectorAuthorization, workerId: string) {
    return this.#collector.collectorCancellationRequested(authority, workerId);
  }

  reportCollectorFailure(authority: CollectorAuthorization, workerId: string, body: Uint8Array) {
    return this.#collector.reportCollectorFailure(authority, workerId, body);
  }

  listEvents(query?: PipelineRunEventQuery) {
    return this.events.listEvents(query);
  }

  close() {
    return this.events.close();
  }
}
