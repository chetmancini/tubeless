import { SqliteAttemptLedger } from "./ledger-sqlite.js";
import { decodeAttemptBatch } from "./batch.js";
import {
  HostedAttemptConflict,
  assertAttemptId,
  type AttemptBatchAcknowledgement,
  type HostedAttemptDefinition,
  type HostedAttemptOwner,
  type HostedAttemptStore,
} from "./store.js";
import type { SqliteLaunchRecords } from "../launch/records-sqlite.js";
import type { SqliteStorage } from "../sqlite-storage.js";

/** Owned attempts and their ledger. The collector calls the synchronous operations in its own transaction. */
export class SqliteHostedAttemptStore implements HostedAttemptStore {
  readonly ledger: SqliteAttemptLedger;

  constructor(
    private readonly storage: SqliteStorage,
    private readonly launches: SqliteLaunchRecords
  ) {
    storage.sql.exec(`CREATE TABLE IF NOT EXISTS tubeless_attempt_cancellations (
      attempt_id TEXT PRIMARY KEY NOT NULL
    )`);
    storage.sql.exec(`CREATE TABLE IF NOT EXISTS tubeless_attempts (
      attempt_id TEXT PRIMARY KEY,
      launch_id TEXT NOT NULL UNIQUE,
      pipeline_id TEXT NOT NULL,
      deployment_id TEXT NOT NULL,
      worker_id TEXT,
      claimed_at_ms INTEGER,
      revoked INTEGER NOT NULL DEFAULT 0
    )`);
    storage.sql.exec(
      "CREATE INDEX IF NOT EXISTS tubeless_attempts_deployment_idx ON tubeless_attempts(deployment_id)"
    );
    this.ledger = new SqliteAttemptLedger(storage.sql);
  }

  async createAttempt(definition: HostedAttemptDefinition): Promise<void> {
    this.storage.transactionSync(() => this.createInTransaction(definition));
  }

  createInTransaction(definition: HostedAttemptDefinition): void {
    for (const id of [
      definition.launchId,
      definition.attemptId,
      definition.commandId,
      definition.pipelineId,
      definition.deploymentId,
    ])
      assertAttemptId(id);
    if (!Number.isSafeInteger(definition.createdAtMs) || definition.createdAtMs < 0)
      throw new Error("Invalid hosted attempt creation time.");
    this.launches.create(definition.launchId, definition.commandId, definition.createdAtMs);
    this.storage.sql.exec(
      "INSERT INTO tubeless_attempts (attempt_id, launch_id, pipeline_id, deployment_id) VALUES (?, ?, ?, ?)",
      definition.attemptId,
      definition.launchId,
      definition.pipelineId,
      definition.deploymentId
    );
  }

  async claimAttempt(
    owner: HostedAttemptOwner,
    deploymentId: string,
    nowMs: number
  ): Promise<boolean> {
    return this.storage.transactionSync(() => this.claimInTransaction(owner, deploymentId, nowMs));
  }

  claimInTransaction(owner: HostedAttemptOwner, deploymentId: string, nowMs: number): boolean {
    for (const id of [owner.launchId, owner.attemptId, owner.workerId, deploymentId])
      assertAttemptId(id);
    if (!Number.isSafeInteger(nowMs) || nowMs < 0)
      throw new Error("Invalid hosted attempt claim time.");
    if (!this.launches.getOpen(owner.launchId)) return false;
    const attempt = this.#getAttempt(owner);
    if (
      !attempt ||
      attempt.worker_id !== null ||
      Number(attempt.revoked) !== 0 ||
      this.cancellationRequested(owner.attemptId) ||
      attempt.deployment_id !== deploymentId
    )
      return false;
    this.storage.sql.exec(
      "UPDATE tubeless_attempts SET worker_id = ?, claimed_at_ms = ? WHERE attempt_id = ?",
      owner.workerId,
      nowMs,
      owner.attemptId
    );
    this.launches.markAdmitted(owner.launchId);
    return true;
  }

  async acceptAttemptBatch(
    owner: HostedAttemptOwner,
    body: Uint8Array
  ): Promise<AttemptBatchAcknowledgement> {
    const identity = {
      launchId: owner.launchId,
      attemptId: owner.attemptId,
      workerId: owner.workerId,
    };
    for (const id of Object.values(identity)) assertAttemptId(id);
    const batch = await decodeAttemptBatch(body);
    return this.storage.transactionSync(() => this.acceptBatchInTransaction(identity, batch));
  }

  acceptBatchInTransaction(
    owner: HostedAttemptOwner,
    batch: Awaited<ReturnType<typeof decodeAttemptBatch>>
  ): AttemptBatchAcknowledgement {
    const attempt = this.#getAttempt(owner);
    if (
      !attempt ||
      attempt.worker_id !== owner.workerId ||
      Number(attempt.revoked) !== 0 ||
      batch.attemptId !== owner.attemptId
    )
      throw new HostedAttemptConflict("ownership");
    const status = this.ledger.check(batch);
    if (status.kind === "replay") return { accepted: true, runId: status.runId };
    const launch = this.launches.getOpen(owner.launchId);
    if (!launch) return { accepted: false };
    if (status.kind === "gap") throw new HostedAttemptConflict("sequence", status.expectedSequence);
    const runId = this.ledger.bindBatch(
      batch,
      { pipelineId: String(attempt.pipeline_id) },
      status.runId
    );
    this.launches.commitBatch(launch, batch.sequence, batch.events);
    return { accepted: true, runId };
  }

  async requestAttemptCancellation(launchId: string, attemptId: string): Promise<boolean> {
    assertAttemptId(launchId);
    assertAttemptId(attemptId);
    return this.storage.transactionSync(() => {
      const launch = this.launches.getOpen(launchId);
      const attempt = this.#getAttempt({ launchId, attemptId });
      if (!launch || !attempt || Number(attempt.revoked) !== 0) return false;
      this.storage.sql.exec(
        "INSERT OR IGNORE INTO tubeless_attempt_cancellations (attempt_id) VALUES (?)",
        attemptId
      );
      return true;
    });
  }

  async liveAttemptRunIds(deploymentId: string): Promise<readonly string[]> {
    assertAttemptId(deploymentId);
    return this.storage.sql
      .exec(
        `SELECT launch.run_id FROM tubeless_launches AS launch
       JOIN tubeless_attempts AS attempt ON attempt.launch_id = launch.launch_id
       WHERE attempt.deployment_id = ? AND launch.state = 'running' AND launch.run_id IS NOT NULL
       ORDER BY launch.created_at_ms`,
        deploymentId
      )
      .toArray()
      .map((row) => String(row.run_id));
  }

  async requestAttemptRunCancellation(runId: string, deploymentId: string): Promise<boolean> {
    assertAttemptId(runId);
    assertAttemptId(deploymentId);
    // The no-op update acknowledges repeated requests as well as the first insert.
    return (
      this.storage.sql
        .exec(
          `INSERT INTO tubeless_attempt_cancellations (attempt_id)
         SELECT attempt.attempt_id FROM tubeless_attempts AS attempt
         JOIN tubeless_launches AS launch ON launch.launch_id = attempt.launch_id
         WHERE launch.run_id = ? AND launch.state = 'running'
           AND attempt.deployment_id = ? AND attempt.revoked = 0
         ON CONFLICT (attempt_id) DO UPDATE SET attempt_id = excluded.attempt_id
         RETURNING attempt_id`,
          runId,
          deploymentId
        )
        .toArray().length > 0
    );
  }

  cancellationRequested(attemptId: string): boolean {
    return (
      this.storage.sql
        .exec("SELECT 1 FROM tubeless_attempt_cancellations WHERE attempt_id = ?", attemptId)
        .toArray().length > 0
    );
  }

  async revokeAttempt(launchId: string, attemptId: string): Promise<void> {
    assertAttemptId(launchId);
    assertAttemptId(attemptId);
    this.storage.transactionSync(() =>
      this.storage.sql.exec(
        "UPDATE tubeless_attempts SET revoked = 1 WHERE launch_id = ? AND attempt_id = ?",
        launchId,
        attemptId
      )
    );
  }

  /** Check the persisted claim after the collector has verified authority in this transaction. */
  requireWorker(owner: HostedAttemptOwner): void {
    const attempt = this.#getAttempt(owner);
    if (!attempt || attempt.worker_id !== owner.workerId)
      throw new HostedAttemptConflict("ownership");
  }

  #getAttempt(owner: Pick<HostedAttemptOwner, "launchId" | "attemptId">) {
    return this.storage.sql
      .exec(
        "SELECT * FROM tubeless_attempts WHERE launch_id = ? AND attempt_id = ?",
        owner.launchId,
        owner.attemptId
      )
      .toArray()[0];
  }
}
