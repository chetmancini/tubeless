import { TUBELESS_WORKBENCH_EXIT_CODE } from "../../cli/cli-exit.js";
import { isExecutionPath, serveHostedExecutionRequest } from "../../hosting/execution/http.js";
import {
  hostedExecutionStatusSchema,
  type HostedExecutionReason,
  type HostedExecutionState,
} from "../../hosting/execution-status.js";
import type { HostedLaunchResult, HostedLaunchValues } from "../../hosting/launch-admission.js";
import { openSqliteDatabase } from "../../run-store/run-store-sqlite.js";
import { sqliteStatement } from "../../run-store/sqlite-database.js";
import { digestCanonicalJson, isJsonObject } from "../../utilities/canonical-json.js";
import type { WorkbenchLaunch, WorkbenchStudioLauncher } from "../workbench-studio-launcher.js";

function terminalStatus(
  exitCode: number | undefined,
  stopping: boolean,
  runId: string | undefined
): { state: HostedExecutionState; reason?: HostedExecutionReason } {
  if (stopping) return { state: "outcome_unknown", reason: "host_terminated" };
  if (exitCode === TUBELESS_WORKBENCH_EXIT_CODE.success)
    return runId
      ? { state: "completed" }
      : { state: "outcome_unknown", reason: "history_unavailable" };
  if (exitCode === TUBELESS_WORKBENCH_EXIT_CODE.cancellation) return { state: "cancelled" };
  return { state: "failed", reason: exitCode === undefined ? "host_failure" : undefined };
}

/** One process owns the mounted Railway volume. Persist receipts before entering user code. */
export async function openRailwayExecutions(options: {
  filename: string;
  origin: string;
  deployment: { projectId: string; deploymentId?: string };
  launcher: WorkbenchStudioLauncher;
}) {
  const { filename, origin, deployment, launcher } = options;
  const db = await openSqliteDatabase(filename, { create: false });
  try {
    db.exec(`PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS tubeless_railway_executions (
        execution_id TEXT PRIMARY KEY NOT NULL,
        idempotency_key TEXT NOT NULL UNIQUE,
        intent_digest TEXT NOT NULL,
        command_id TEXT NOT NULL,
        state TEXT NOT NULL,
        run_id TEXT,
        reason TEXT
      );
      UPDATE tubeless_railway_executions SET state = 'outcome_unknown', reason = 'host_terminated'
        WHERE state = 'running';`);
    const lookup = sqliteStatement(
      db,
      `SELECT execution_id, intent_digest
      FROM tubeless_railway_executions WHERE idempotency_key = ?`
    );
    const insert = sqliteStatement(
      db,
      `INSERT INTO tubeless_railway_executions
      (execution_id, idempotency_key, intent_digest, command_id, state) VALUES (?, ?, ?, ?, 'running')
      ON CONFLICT(idempotency_key) DO NOTHING RETURNING execution_id`
    );
    const status = sqliteStatement(
      db,
      `SELECT execution_id AS executionId, command_id AS commandId,
      state, run_id AS runId, reason FROM tubeless_railway_executions WHERE execution_id = ?`
    );
    const recordRunId = sqliteStatement(
      db,
      `UPDATE tubeless_railway_executions SET run_id = ?
      WHERE execution_id = ? AND state = 'running'`
    );
    const finish = sqliteStatement(
      db,
      `UPDATE tubeless_railway_executions
      SET state = ?, reason = ?, run_id = coalesce(?, run_id) WHERE execution_id = ? AND state = 'running'`
    );
    const recordings = new Set<Promise<void>>();
    const pendingOutcomes = new Map<
      string,
      ReturnType<typeof terminalStatus> & { runId?: string }
    >();

    function persistOutcome(id: string): void {
      const outcome = pendingOutcomes.get(id);
      if (!outcome) return;
      finish.run(outcome.state, outcome.reason ?? null, outcome.runId ?? null, id);
      pendingOutcomes.delete(id);
    }

    function existingReceipt(key: string, digest: string): HostedLaunchResult | undefined {
      const previous = lookup.all(key)[0];
      if (!isJsonObject(previous)) return undefined;
      const launchId = String(previous.execution_id);
      return previous.intent_digest === digest
        ? { accepted: true, launchId }
        : {
            accepted: false,
            code: "idempotency_conflict",
            launchId,
            errors: ["This idempotency key already identifies a different launch intent."],
          };
    }

    async function record(launchId: string, launch: WorkbenchLaunch): Promise<void> {
      try {
        const start = await launch.acknowledgement;
        if (start.accepted) recordRunId.run(start.runId, launchId);
      } finally {
        const { exitCode, stopping, runId } = await launch.outcome;
        pendingOutcomes.set(launchId, { ...terminalStatus(exitCode, stopping, runId), runId });
        persistOutcome(launchId);
      }
    }

    async function launch(
      commandId: string,
      values: HostedLaunchValues,
      key: string
    ): Promise<HostedLaunchResult> {
      // A retry can read its original receipt even after a redeploy or an input schema change.
      const digest = await digestCanonicalJson({
        projectId: deployment.projectId,
        commandId,
        values,
      });
      const previous = existingReceipt(key, digest);
      if (previous) return previous;
      const prepared = launcher.prepareLaunch(commandId, values);
      if ("errors" in prepared)
        return { accepted: false, code: "invalid_launch", errors: prepared.errors };
      const launchId = crypto.randomUUID();
      if (!insert.all(launchId, key, digest, commandId).length) {
        const winner = existingReceipt(key, digest);
        if (!winner) throw new Error("The conflicting execution receipt could not be read.");
        return winner;
      }
      const recording = record(launchId, prepared.start()).catch((error: unknown) =>
        console.error(error)
      );
      recordings.add(recording);
      void recording.then(() => recordings.delete(recording));
      return { accepted: true, launchId };
    }

    return {
      async serve(request: Request, url: URL): Promise<Response | undefined> {
        if (!isExecutionPath(url.pathname)) return undefined;
        return serveHostedExecutionRequest(request, url, {
          origin,
          deployment,
          launch,
          get(id) {
            // Retry a failed commit before reading a potentially stale running row.
            persistOutcome(id);
            const row = status.all(id)[0];
            return isJsonObject(row)
              ? hostedExecutionStatusSchema.decode(
                  {
                    ...row,
                    cancellationRequested: false,
                    runId: row.runId ?? undefined,
                    reason: row.reason ?? undefined,
                  },
                  "Railway execution status"
                )
              : undefined;
          },
        });
      },
      async close() {
        await Promise.allSettled(recordings);
        // A failed commit stays queued in pendingOutcomes; retry before closing
        // or the completed run would read as outcome_unknown/host_terminated
        // when the next process opens the volume.
        for (const id of pendingOutcomes.keys()) {
          try {
            persistOutcome(id);
          } catch (error) {
            console.error(error);
          }
        }
        db.close();
      },
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
