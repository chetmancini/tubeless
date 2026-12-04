import { sha256Hex } from "../../utilities/sha256.js";
import { HostedInputError, decodeHostedJson } from "../attempt/protocol.js";
import { decodeAttemptBatch } from "../attempt/batch.js";
import {
  HostedAttemptConflict,
  assertAttemptId,
  type AttemptBatchAcknowledgement,
  type HostedAttemptDefinition,
} from "../attempt/store.js";
import type { SqliteHostedAttemptStore } from "../attempt/store-sqlite.js";
import type { SqliteLaunchRecords } from "../launch/records-sqlite.js";
import type { SqliteStorage } from "../sqlite-storage.js";
import type {
  HostedCollectorStore,
  CollectorCredential,
  StoredCollectorCredential,
  CollectorAuthorization,
} from "./store.js";
import {
  CollectorAuthorityError,
  COLLECTOR_FAILURE_BYTES,
  COLLECTOR_MESSAGE_BYTES,
  failureSchema,
  isCollectorCredentialId,
  isCollectorVerifier,
} from "./protocol.js";

/** Collector credentials and failure receipts, with authority checked in the write transaction. */
export class SqliteHostedCollectorStore implements HostedCollectorStore {
  constructor(
    private readonly storage: SqliteStorage,
    private readonly attempts: SqliteHostedAttemptStore,
    private readonly launches: SqliteLaunchRecords,
    private readonly now: () => number
  ) {
    storage.sql.exec(`CREATE TABLE IF NOT EXISTS tubeless_collector_credentials (
      attempt_id TEXT PRIMARY KEY NOT NULL,
      credential_id TEXT NOT NULL UNIQUE,
      verifier TEXT NOT NULL,
      not_before_ms INTEGER NOT NULL,
      expires_at_ms INTEGER NOT NULL
    )`);
    storage.sql.exec(`CREATE TABLE IF NOT EXISTS tubeless_attempt_failures (
      attempt_id TEXT NOT NULL,
      failure_id TEXT NOT NULL,
      digest TEXT NOT NULL,
      recorded INTEGER NOT NULL,
      PRIMARY KEY (attempt_id, failure_id)
    )`);
  }

  async provisionCollectorAttempt(
    definition: HostedAttemptDefinition,
    credential: CollectorCredential
  ): Promise<void> {
    if (
      !isCollectorCredentialId(credential.credentialId) ||
      !isCollectorVerifier(credential.verifier) ||
      !Number.isSafeInteger(credential.notBeforeMs) ||
      !Number.isSafeInteger(credential.expiresAtMs) ||
      credential.notBeforeMs < 0 ||
      credential.expiresAtMs <= credential.notBeforeMs
    )
      throw new HostedInputError();
    this.storage.transactionSync(() => {
      this.attempts.createInTransaction(definition);
      this.storage.sql.exec(
        "INSERT INTO tubeless_collector_credentials (attempt_id, credential_id, verifier, not_before_ms, expires_at_ms) VALUES (?, ?, ?, ?, ?)",
        definition.attemptId,
        credential.credentialId,
        credential.verifier,
        credential.notBeforeMs,
        credential.expiresAtMs
      );
    });
  }

  async getCollectorCredential(
    launchId: string,
    credentialId: string
  ): Promise<StoredCollectorCredential | undefined> {
    const row = this.storage.sql
      .exec(
        `SELECT credential.*, attempt.launch_id FROM tubeless_collector_credentials AS credential
       JOIN tubeless_attempts AS attempt ON attempt.attempt_id = credential.attempt_id
       WHERE attempt.launch_id = ? AND credential.credential_id = ? AND attempt.revoked = 0`,
        launchId,
        credentialId
      )
      .toArray()[0];
    if (!row) return undefined;
    return {
      launchId: String(row.launch_id),
      attemptId: String(row.attempt_id),
      credentialId: String(row.credential_id),
      verifier: String(row.verifier),
      notBeforeMs: Number(row.not_before_ms),
      expiresAtMs: Number(row.expires_at_ms),
    };
  }

  #requireCollectorAuthority(authority: CollectorAuthorization): void {
    const now = this.now();
    const row = this.storage.sql
      .exec(
        `SELECT 1 FROM tubeless_collector_credentials AS credential
       JOIN tubeless_attempts AS attempt ON attempt.attempt_id = credential.attempt_id
       WHERE attempt.launch_id = ? AND attempt.attempt_id = ? AND credential.credential_id = ?
       AND credential.verifier = ? AND attempt.revoked = 0 AND credential.not_before_ms <= ? AND credential.expires_at_ms > ?`,
        authority.launchId,
        authority.attemptId,
        authority.credentialId,
        authority.verifier,
        now,
        now
      )
      .toArray()[0];
    if (!row) throw new CollectorAuthorityError();
  }

  async claimCollectorAttempt(
    authority: CollectorAuthorization,
    workerId: string,
    deploymentId: string
  ): Promise<boolean> {
    return this.storage.transactionSync(() => {
      this.#requireCollectorAuthority(authority);
      return this.attempts.claimInTransaction(
        { launchId: authority.launchId, attemptId: authority.attemptId, workerId },
        deploymentId,
        this.now()
      );
    });
  }

  async acceptCollectorBatch(
    authority: CollectorAuthorization,
    workerId: string,
    body: Uint8Array
  ): Promise<AttemptBatchAcknowledgement> {
    const snapshot = { ...authority };
    assertAttemptId(workerId);
    const batch = await decodeAttemptBatch(body);
    return this.storage.transactionSync(() => {
      this.#requireCollectorAuthority(snapshot);
      return this.attempts.acceptBatchInTransaction(
        { launchId: snapshot.launchId, attemptId: snapshot.attemptId, workerId },
        batch
      );
    });
  }

  async collectorCancellationRequested(
    authority: CollectorAuthorization,
    workerId: string
  ): Promise<boolean> {
    assertAttemptId(workerId);
    return this.storage.transactionSync(() => {
      this.#requireCollectorAuthority(authority);
      this.attempts.requireWorker({
        launchId: authority.launchId,
        attemptId: authority.attemptId,
        workerId,
      });
      return this.attempts.cancellationRequested(authority.attemptId);
    });
  }

  async reportCollectorFailure(
    authority: CollectorAuthorization,
    workerId: string,
    body: Uint8Array
  ): Promise<boolean> {
    const snapshot = { ...authority };
    assertAttemptId(workerId);
    if (body.byteLength > COLLECTOR_FAILURE_BYTES) throw new HostedInputError(413);
    const bytes = new Uint8Array(body);
    const failure = decodeHostedJson(bytes, failureSchema);
    if (new TextEncoder().encode(failure.message).byteLength > COLLECTOR_MESSAGE_BYTES)
      throw new HostedInputError(413);
    const digest = await sha256Hex(bytes);
    return this.storage.transactionSync(() => {
      this.#requireCollectorAuthority(snapshot);
      this.attempts.requireWorker({
        launchId: snapshot.launchId,
        attemptId: snapshot.attemptId,
        workerId,
      });
      if (failure.attemptId !== snapshot.attemptId) throw new HostedAttemptConflict("ownership");
      const receipt = this.storage.sql
        .exec(
          "SELECT digest, recorded FROM tubeless_attempt_failures WHERE attempt_id = ? AND failure_id = ?",
          snapshot.attemptId,
          failure.failureId
        )
        .toArray()[0];
      if (receipt) {
        if (receipt.digest !== digest) throw new HostedAttemptConflict("replay");
        return Number(receipt.recorded) === 1;
      }
      const launch = this.launches.getOpen(snapshot.launchId);
      const recorded = launch !== undefined;
      if (recorded) this.launches.fail(launch, failure.message, this.now());
      this.storage.sql.exec(
        "INSERT INTO tubeless_attempt_failures (attempt_id, failure_id, digest, recorded) VALUES (?, ?, ?, ?)",
        snapshot.attemptId,
        failure.failureId,
        digest,
        recorded ? 1 : 0
      );
      return recorded;
    });
  }
}
