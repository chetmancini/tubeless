import { decodeAttemptBatch } from "../attempt/batch.js";
import {
  HostedAttemptConflict,
  assertAttemptId,
  type AttemptBatchAcknowledgement,
  type HostedAttemptDefinition,
} from "../attempt/store.js";
import type { SqliteAttemptStore } from "../attempt/store-sqlite.js";
import { HostedInputError, decodeHostedJson } from "../attempt/protocol.js";
import { isTerminalLaunch, type SqliteLaunchRecords } from "../launch/record-sqlite.js";
import type { SqliteStorage } from "../sqlite-storage.js";
import { sha256Hex } from "../../utilities/sha256.js";
import {
  CollectorAuthorityError,
  COLLECTOR_FAILURE_BYTES,
  COLLECTOR_MESSAGE_BYTES,
  failureSchema,
  isCollectorCredentialId,
  isCollectorVerifier,
} from "./protocol.js";
import type {
  CollectorAuthorization,
  CollectorCredential,
  HostedCollectorStore,
  StoredCollectorCredential,
} from "./store.js";

/**
 * Collector credentials and the authenticity checks that gate attempt mutations.
 * Each mutation rechecks the credential snapshot in the transaction that commits
 * the attempt change it authorizes.
 */
export class SqliteCollectorStore implements HostedCollectorStore {
  readonly #storage: SqliteStorage;
  readonly #attempts: SqliteAttemptStore;
  readonly #launches: SqliteLaunchRecords;
  readonly #now: () => number;

  constructor(deps: {
    storage: SqliteStorage;
    attempts: SqliteAttemptStore;
    launches: SqliteLaunchRecords;
    now: () => number;
  }) {
    this.#storage = deps.storage;
    this.#attempts = deps.attempts;
    this.#launches = deps.launches;
    this.#now = deps.now;
    deps.storage.sql.exec(`CREATE TABLE IF NOT EXISTS tubeless_collector_credentials (
      attempt_id TEXT PRIMARY KEY NOT NULL,
      credential_id TEXT NOT NULL UNIQUE,
      verifier TEXT NOT NULL,
      not_before_ms INTEGER NOT NULL,
      expires_at_ms INTEGER NOT NULL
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
    this.#storage.transactionSync(() => {
      this.#attempts.createAttemptSync(definition);
      this.#storage.sql.exec(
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
    const row = this.#storage.sql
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

  #requireAuthority(authority: CollectorAuthorization): void {
    const now = this.#now();
    const row = this.#storage.sql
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
    return this.#storage.transactionSync(() => {
      this.#requireAuthority(authority);
      return this.#attempts.claimAttemptSync(
        { launchId: authority.launchId, attemptId: authority.attemptId, workerId },
        deploymentId,
        this.#now()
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
    return this.#storage.transactionSync(() => {
      this.#requireAuthority(snapshot);
      return this.#attempts.acceptAttemptBatchSync(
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
    return this.#storage.transactionSync(() => {
      this.#requireAuthority(authority);
      const attempt = this.#attempts.getAttempt(authority);
      if (!attempt || attempt.worker_id !== workerId) throw new HostedAttemptConflict("ownership");
      return this.#attempts.cancellationRequested(authority.attemptId);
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
    return this.#storage.transactionSync(() => {
      this.#requireAuthority(snapshot);
      const attempt = this.#attempts.getAttempt(snapshot);
      if (failure.attemptId !== snapshot.attemptId || !attempt || attempt.worker_id !== workerId)
        throw new HostedAttemptConflict("ownership");
      const receipt = this.#storage.sql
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
      const launch = this.#launches.get(snapshot.launchId);
      const recorded = launch !== undefined && !isTerminalLaunch(launch);
      if (recorded) this.#launches.fail(launch, failure.message, this.#now());
      this.#storage.sql.exec(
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
