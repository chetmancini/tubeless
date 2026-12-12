import type { RunnerJob, RunnerStageInput } from "../../hosting/runner-protocol.js";
import { sha256Hex } from "../../utilities/sha256.js";

type ClaimedJob =
  | Omit<Extract<RunnerJob, { kind: "root" }>, "run">
  | (Omit<Extract<RunnerJob, { kind: "stage" }>, "stage"> & {
      stage: Omit<RunnerStageInput, "input" | "controls"> & { dryRun: boolean };
    });

export type LeasedRunnerJob = ClaimedJob | RunnerJob;

export type RunnerLease =
  | {
      kind: "active";
      job: LeasedRunnerJob;
      recoveryAttemptId?: string;
      deadlineAtMs: number;
      cancelled: boolean;
    }
  | { kind: "sealed" | "inactive" };

export const digestRunnerLease = (token: string) => sha256Hex(new TextEncoder().encode(token));

export function claimedJob(job: RunnerJob): ClaimedJob {
  if (job.kind === "root") {
    const { run: _run, ...identity } = job;
    return identity;
  }
  const {
    stage: { input: _input, controls, ...parent },
    ...identity
  } = job;
  return { ...identity, stage: { ...parent, dryRun: controls.dryRun === true } };
}

/** Decode a lookup that has already verified the local token or Worker dispatch identity. */
export function readRunnerLease(
  row: Record<string, unknown> | undefined,
  now: number
): RunnerLease {
  if (!row) return { kind: "inactive" };
  if (row.job_json === null)
    return { kind: row.lease_digest || row.lease_until_ms ? "sealed" : "inactive" };
  if (Number(row.lease_until_ms) <= now) return { kind: "inactive" };
  return {
    kind: "active",
    job: JSON.parse(String(row.job_json)) as LeasedRunnerJob,
    recoveryAttemptId:
      typeof row.recovery_attempt_id === "string" ? row.recovery_attempt_id : undefined,
    cancelled: row.cancelled === 1,
    deadlineAtMs: Number(row.deadline_at_ms),
  };
}
