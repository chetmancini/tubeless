import { isJsonObject } from "../../utilities/canonical-json.js";
import type { CheckProcessOutcome } from "../../utilities/check-report.js";
import { isDigest } from "../../utilities/node-check/data.js";
import {
  isNodeCheckFilePath,
  normalizeNodeCheckFiles,
  NODE_CHECK_FILE_LIMITS,
  type NodeCheckFileCompletion,
} from "../../utilities/node-check/files.js";
import { NODE_CHECK_PARTITION_LIMITS } from "../../utilities/node-check/partition-plan.js";
import type { CloudRunStatus } from "./protocol.js";

const outcomes = [
  "pending",
  "failed",
  "cancelled",
  "interrupted",
  "subset-passed",
  "full-passed",
] as const;
const nativeOutcomes = [
  "exited",
  "signalled",
  "timed-out",
  "cancelled",
  "spawn-failed",
  "unavailable",
] as const;

interface PartitionDetails {
  id: number;
  requestDigest: string;
  files: string[];
  inventoryDigest?: string | null;
  nativeOutcome?: CheckProcessOutcome["status"];
  exitCode?: number | null;
  completion?: { complete: boolean; files: NodeCheckFileCompletion[] } | null;
}

export interface PartitionCheck {
  version: 1;
  mode: "full" | "selected";
  outcome: (typeof outcomes)[number];
  coverageComplete: boolean;
  stepId: string;
  planDigest: string;
  partitionPlanDigest: string;
  inventoryDigest: string;
  requestDigest: string;
  evidenceDigest?: string;
  attempt?: string;
  generation?: string;
  partitions: PartitionDetails[];
}

function invalid(): never {
  throw new Error("Invalid Cloud partition check response.");
}

function enumValue<T extends string>(value: unknown, values: readonly T[]): value is T {
  return values.some((item) => item === value);
}

function boundedText(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 128;
}

function completion(value: unknown): NonNullable<PartitionDetails["completion"]> {
  if (
    !isJsonObject(value) ||
    typeof value.complete !== "boolean" ||
    !Array.isArray(value.files) ||
    value.files.length > NODE_CHECK_FILE_LIMITS.files
  )
    return invalid();
  const files = Array.from(value.files, (file: unknown): NodeCheckFileCompletion => {
    if (
      !isJsonObject(file) ||
      !isNodeCheckFilePath(file.path) ||
      (file.state !== "passed" && file.state !== "failed" && file.state !== "skipped") ||
      (file.durationMs !== null &&
        (typeof file.durationMs !== "number" ||
          !Number.isFinite(file.durationMs) ||
          file.durationMs < 0))
    )
      return invalid();
    return { path: file.path, state: file.state, durationMs: file.durationMs };
  });
  return { complete: value.complete, files };
}

function partition(value: unknown, index: number): PartitionDetails {
  if (!isJsonObject(value)) return invalid();
  const {
    id,
    requestDigest,
    files,
    inventoryDigest,
    nativeOutcome,
    exitCode,
    completion: observed,
  } = value;
  if (
    id !== index + 1 ||
    !isDigest(requestDigest) ||
    !Array.isArray(files) ||
    !files.length ||
    files.length > NODE_CHECK_FILE_LIMITS.files ||
    !files.every(isNodeCheckFilePath) ||
    (inventoryDigest !== undefined && inventoryDigest !== null && !isDigest(inventoryDigest)) ||
    (nativeOutcome !== undefined && !enumValue(nativeOutcome, nativeOutcomes)) ||
    (exitCode !== undefined &&
      exitCode !== null &&
      (typeof exitCode !== "number" || !Number.isSafeInteger(exitCode)))
  )
    return invalid();
  return {
    id,
    requestDigest,
    files,
    inventoryDigest,
    nativeOutcome,
    exitCode,
    completion: observed == null ? observed : completion(observed),
  };
}

export function parsePartitionCheck(value: unknown, status: CloudRunStatus): PartitionCheck {
  if (!isJsonObject(value)) return invalid();
  const {
    version,
    mode,
    outcome,
    coverageComplete,
    stepId,
    planDigest,
    partitionPlanDigest,
    inventoryDigest,
    requestDigest,
    evidenceDigest,
    attempt,
    generation,
    partitions,
  } = value;
  if (
    version !== 1 ||
    (mode !== "full" && mode !== "selected") ||
    !enumValue(outcome, outcomes) ||
    typeof coverageComplete !== "boolean" ||
    !boundedText(stepId) ||
    !isDigest(planDigest) ||
    !isDigest(partitionPlanDigest) ||
    !isDigest(inventoryDigest) ||
    !isDigest(requestDigest) ||
    (evidenceDigest !== undefined && !isDigest(evidenceDigest)) ||
    (attempt !== undefined && !boundedText(attempt)) ||
    (generation !== undefined && !boundedText(generation)) ||
    !Array.isArray(partitions) ||
    !partitions.length ||
    partitions.length > NODE_CHECK_PARTITION_LIMITS.partitions
  )
    return invalid();
  const success = outcome === "subset-passed" || outcome === "full-passed";
  if (
    success !== coverageComplete ||
    success !== (status === "completed") ||
    (success && outcome !== (mode === "full" ? "full-passed" : "subset-passed"))
  )
    return invalid();
  const members = Array.from(partitions, partition);
  normalizeNodeCheckFiles(members.flatMap(({ files }) => files));
  const completed = members.flatMap(({ completion }) => completion?.files ?? []);
  // Bound evidence even when the service retains partial or failed observations.
  if (
    completed.length > NODE_CHECK_FILE_LIMITS.files ||
    new TextEncoder().encode(JSON.stringify(completed)).length >
      NODE_CHECK_FILE_LIMITS.listBytes + NODE_CHECK_FILE_LIMITS.files * 80
  )
    return invalid();
  return {
    version,
    mode,
    outcome,
    coverageComplete,
    stepId,
    planDigest,
    partitionPlanDigest,
    inventoryDigest,
    requestDigest,
    evidenceDigest,
    attempt,
    generation,
    partitions: members,
  };
}

export function formatPartitionStatus(check: PartitionCheck): string {
  return `Partition check (${check.mode === "full" ? "full suite" : "selected subset"}): ${check.outcome}`;
}
