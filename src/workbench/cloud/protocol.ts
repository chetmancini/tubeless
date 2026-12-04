import { isJsonObject } from "../../utilities/canonical-json.js";
import { decodeNodeCheckPlan, type NodeCheckPlan } from "../../utilities/node-check/plan.js";
import {
  structuredError,
  projectStructuredErrors,
  STRUCTURED_ERROR_LIMITS,
  decodeCheckReportResult,
  type StructuredError,
  type CheckReportResult,
} from "../../utilities/check-report.js";
import { parsePartitionCheck, type PartitionCheck } from "./partition-response.js";
import type { PartitionSubmission } from "./partition-submission.js";
/** Internal transport contracts for the first-party Cloud CLI API. */
export type CloudJsonValue =
  | null
  | string
  | number
  | boolean
  | CloudJsonValue[]
  | { [key: string]: CloudJsonValue };

export type CloudRole = "owner" | "admin" | "member" | "viewer";
export const CLOUD_INPUT_MAX_DEPTH = 128;
export const CLOUD_INPUT_MAX_BYTES = 64 * 1024;
export type CloudRunStatus = (typeof RUN_STATUSES)[number];

export interface CliWorkspace {
  id: string;
  name: string;
  slug: string;
  role: CloudRole;
}

export interface CliSession {
  user: { id: string; login: string; name: string; email: string; avatar: string };
  expiresAt: number;
  workspaces: CliWorkspace[];
  runFollowing?: unknown;
}

export interface CliPipeline {
  id: string;
  name: string;
  slug: string;
  branch: string;
  commit: string;
  enabled: boolean;
  available: boolean;
}

export type CliRunSource =
  | { kind: "ref"; ref: string }
  | { kind: "main"; commit: string }
  | { kind: "pull_request"; number: number; headSha: string; baseSha: string; mergeSha: string };

export interface CliRunRequest {
  pipelineId: string;
  input: Record<string, CloudJsonValue>;
  source?: CliRunSource;
  nodeCheckPartitions?: PartitionSubmission;
}

export interface CliLogLine {
  time: number;
  level: "info" | "warn" | "error";
  message: string;
}

export interface CliRun {
  id: string;
  pipelineId: string;
  pipelineName: string;
  status: CloudRunStatus;
  createdAt: number;
  startedAt?: number;
  finishedAt?: number;
  durationMs: number;
  commit: string;
  sourceIdentity?: Record<string, CloudJsonValue>;
  branch: string;
  trigger: "manual" | "push" | "rerun" | "schedule";
  schedule?: { id: string; name: string; scheduledAt: number; timezone: string };
  actor: string;
  steps: {
    id: string;
    name: string;
    status: CloudRunStatus | "pending" | "skipped";
    durationMs: number;
    dependencies: string[];
    error?: string;
    structuredError?: StructuredError;
    attemptId?: string;
  }[];
  structuredErrors?: StructuredError[];
  omittedStructuredErrors?: number;
  diagnostics?: {
    version: 1;
    state: "missing" | "available" | "unavailable";
    reports: { artifact: string; result: CheckReportResult }[];
    omitted: number;
  };
  nodeCheck?: { version: 1; digest: string; imageDigest: string; plan: NodeCheckPlan };
  partitionCheck?: PartitionCheck;
  nativeCommands?: { id: string; exitCode: number; durationMs: number }[];
  logs: CliLogLine[];
  artifacts: { name: string; size: number; contentType: string }[];
  result?: CloudJsonValue;
  error?: string;
  input: Record<string, CloudJsonValue>;
}

export interface CloudDeviceCode {
  device_code: string;
  user_code: string;
  verification_uri: string;
  verification_uri_complete: string;
  expires_in: number;
  interval: number;
}

export interface CloudDeviceSession {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  scope: string;
}

export interface CloudDeviceError {
  error: string;
  error_description?: string;
}

export type CliErrorCode =
  | "unauthenticated"
  | "forbidden"
  | "invalid_request"
  | "not_found"
  | "conflict"
  | "rate_limited"
  | "quota_exceeded"
  | "unavailable"
  | "cursor_expired"
  | "unsupported_capability"
  | "internal_error";

export class CloudClientError extends Error {
  readonly code: string;
  readonly status?: number;

  constructor(message: string, code: string, status?: number) {
    super(message);
    this.name = "CloudClientError";
    this.code = code;
    this.status = status;
  }
}

const RUN_STATUSES = ["queued", "running", "waiting", "completed", "failed", "cancelled"] as const;
const ERROR_CODES = [
  "unauthenticated",
  "forbidden",
  "invalid_request",
  "not_found",
  "conflict",
  "rate_limited",
  "quota_exceeded",
  "unavailable",
  "cursor_expired",
  "unsupported_capability",
  "internal_error",
];

/** Check finite, depth-bounded JSON without recursion or silently dropping data. */
export function isCloudJsonValue(value: unknown): value is CloudJsonValue {
  const pending: ({ value: unknown; depth: number } | { leave: object })[] = [{ value, depth: 1 }];
  const ancestors = new WeakSet<object>();
  while (pending.length) {
    const next = pending.pop()!;
    if ("leave" in next) {
      ancestors.delete(next.leave);
      continue;
    }
    const current = next.value;
    if (current === null || typeof current === "string" || typeof current === "boolean") continue;
    if (typeof current === "number") {
      if (!Number.isFinite(current)) return false;
      continue;
    }
    if (typeof current !== "object") return false;
    if (next.depth > CLOUD_INPUT_MAX_DEPTH) return false;
    if (!Array.isArray(current)) {
      const prototype: unknown = Object.getPrototypeOf(current);
      if (prototype !== Object.prototype && prototype !== null) return false;
    }
    if (ancestors.has(current)) return false;
    ancestors.add(current);
    pending.push({ leave: current });
    for (const child of Array.isArray(current) ? current : Object.values(current))
      pending.push({ value: child, depth: next.depth + 1 });
  }
  return true;
}

function text(value: unknown, allowEmpty = false): value is string {
  return typeof value === "string" && (allowEmpty || value.length > 0);
}

function number(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function optionalText(value: unknown): boolean {
  return value === undefined || text(value, true);
}

function timestamp(value: unknown): value is number {
  return number(value) && value <= 8.64e15;
}

function hasTexts(value: Record<string, unknown>, fields: readonly string[]): boolean {
  return fields.every((field) => text(value[field], true));
}

function oneOf(value: unknown, allowed: readonly string[]): boolean {
  return typeof value === "string" && allowed.includes(value);
}

export function isCloudRunStatus(value: unknown): value is CloudRunStatus {
  return oneOf(value, RUN_STATUSES);
}

export function isCloudToken(value: unknown): value is string {
  return text(value) && value.length <= 4096 && !/[^\x21-\x7e]/.test(value);
}

/** Recognize session-only UX limitations; the service still validates all authority. */
export function isCloudAutomationToken(token: string): boolean {
  return /^tlc_ci_/i.test(token);
}

export function isCloudIdempotencyKey(value: unknown): value is string {
  return text(value) && value.length <= 200 && !/[^A-Za-z0-9._:-]/.test(value);
}

/** Validate and normalize only the immutable source selectors supported by Cloud. */
export function parseCloudSource(value: unknown): CliRunSource {
  const invalid = (): never => {
    throw new CloudClientError(
      "Source must select a GitHub ref or a complete immutable main commit or pull_request snapshot.",
      "invalid_request"
    );
  };
  if (!isJsonObject(value)) return invalid();
  if (value.kind === "ref") {
    const ref = value.ref;
    if (
      Object.keys(value).some((key) => !["kind", "ref"].includes(key)) ||
      typeof ref !== "string" ||
      !ref ||
      /[\ud800-\udfff]/u.test(ref) ||
      new TextEncoder().encode(ref).length > 1024 ||
      /[\s\x00-\x1f\x7f~^:?*[\\]/.test(ref) ||
      ref.includes("..") ||
      ref.includes("@{") ||
      ref === "@" ||
      ref.startsWith("-") ||
      ref
        .split("/")
        .some(
          (part) => !part || part.startsWith(".") || part.endsWith(".") || part.endsWith(".lock")
        )
    )
      return invalid();
    return { kind: "ref", ref };
  }
  const fields =
    value.kind === "main"
      ? ["kind", "commit"]
      : ["kind", "number", "headSha", "baseSha", "mergeSha"];
  if (Object.keys(value).some((key) => !fields.includes(key))) return invalid();
  const sha = (key: string): string => {
    const field = value[key];
    return typeof field === "string" && field.length === 40 && !/[^a-fA-F0-9]/.test(field)
      ? field.toLowerCase()
      : invalid();
  };
  if (value.kind === "main") return { kind: "main", commit: sha("commit") };
  if (
    value.kind !== "pull_request" ||
    typeof value.number !== "number" ||
    !Number.isSafeInteger(value.number) ||
    value.number < 1
  )
    return invalid();
  return {
    kind: "pull_request",
    number: value.number,
    headSha: sha("headSha"),
    baseSha: sha("baseSha"),
    mergeSha: sha("mergeSha"),
  };
}

function parseResponse<T>(value: unknown, valid: boolean, name: string): T {
  if (!valid) throw new Error(`Invalid Cloud ${name} response.`);
  // SAFETY: each caller checks the complete transport shape before returning it.
  return value as T;
}

export function parseCliSession(value: unknown): CliSession {
  const valid =
    isJsonObject(value) &&
    timestamp(value.expiresAt) &&
    isJsonObject(value.user) &&
    hasTexts(value.user, ["id", "login", "name", "email", "avatar"]) &&
    text(value.user.id) &&
    Array.isArray(value.workspaces) &&
    value.workspaces.every(
      (workspace: unknown) =>
        isJsonObject(workspace) &&
        hasTexts(workspace, ["id", "name", "slug"]) &&
        text(workspace.id) &&
        oneOf(workspace.role, ["owner", "admin", "member", "viewer"])
    );
  return parseResponse(value, valid, "session");
}

function isPipeline(value: unknown): boolean {
  return (
    isJsonObject(value) &&
    ["id", "name", "slug", "branch", "commit"].every((field) => text(value[field])) &&
    typeof value.enabled === "boolean" &&
    typeof value.available === "boolean"
  );
}

export function parseCliPipelines(value: unknown): CliPipeline[] {
  return parseResponse(value, Array.isArray(value) && value.every(isPipeline), "pipelines");
}

function parseDiagnostics(value: unknown): CliRun["diagnostics"] {
  const valid =
    isJsonObject(value) &&
    value.version === 1 &&
    oneOf(value.state, ["missing", "available", "unavailable"]) &&
    Number.isSafeInteger(value.omitted) &&
    (value.omitted as number) >= 0 &&
    Array.isArray(value.reports) &&
    value.reports.length <= 2 &&
    (value.state === "available" || value.reports.length === 0);
  const source = parseResponse<NonNullable<CliRun["diagnostics"]>>(value, valid, "run");
  const reports = source.reports.map((entry: unknown) => {
    if (!isJsonObject(entry) || !text(entry.artifact))
      throw new Error("Invalid Cloud run response.");
    const result = decodeCheckReportResult(entry.result);
    if (!result) throw new Error("Invalid Cloud run response.");
    return { artifact: entry.artifact, result };
  });
  return { version: 1, state: source.state, reports, omitted: source.omitted };
}

function parseStructuredError(value: unknown): StructuredError {
  const error = structuredError(value);
  if (!error) throw new Error("Invalid Cloud run response.");
  return error;
}

export function parseCliRun(value: unknown): CliRun {
  const valid =
    isJsonObject(value) &&
    ["id", "pipelineId", "pipelineName", "commit", "branch", "actor"].every((field) =>
      text(value[field])
    ) &&
    isCloudRunStatus(value.status) &&
    oneOf(value.trigger, ["manual", "push", "rerun", "schedule"]) &&
    timestamp(value.createdAt) &&
    number(value.durationMs) &&
    [value.startedAt, value.finishedAt].every((time) => time === undefined || timestamp(time)) &&
    optionalText(value.error) &&
    (value.sourceIdentity === undefined ||
      (isJsonObject(value.sourceIdentity) && isCloudJsonValue(value.sourceIdentity))) &&
    isJsonObject(value.input) &&
    isCloudJsonValue(value.input) &&
    (value.result === undefined || isCloudJsonValue(value.result)) &&
    (value.schedule === undefined ||
      (isJsonObject(value.schedule) &&
        hasTexts(value.schedule, ["id", "name", "timezone"]) &&
        timestamp(value.schedule.scheduledAt))) &&
    Array.isArray(value.steps) &&
    value.steps.every(
      (step: unknown) =>
        isJsonObject(step) &&
        hasTexts(step, ["id", "name"]) &&
        oneOf(step.status, [...RUN_STATUSES, "pending", "skipped"]) &&
        number(step.durationMs) &&
        optionalText(step.error) &&
        optionalText(step.attemptId) &&
        Array.isArray(step.dependencies) &&
        step.dependencies.every((dependency: unknown) => text(dependency))
    ) &&
    (value.structuredErrors === undefined ||
      (Array.isArray(value.structuredErrors) &&
        value.structuredErrors.length <= STRUCTURED_ERROR_LIMITS.count)) &&
    (value.omittedStructuredErrors === undefined ||
      (Number.isSafeInteger(value.omittedStructuredErrors) &&
        (value.omittedStructuredErrors as number) >= 0)) &&
    (value.nativeCommands === undefined ||
      (Array.isArray(value.nativeCommands) &&
        value.nativeCommands.length <= 32 &&
        value.nativeCommands.every(
          (command: unknown) =>
            isJsonObject(command) &&
            text(command.id) &&
            Number.isInteger(command.exitCode) &&
            number(command.durationMs)
        ))) &&
    Array.isArray(value.logs) &&
    value.logs.length <= 400 &&
    value.logs.every(
      (log: unknown) =>
        isJsonObject(log) &&
        timestamp(log.time) &&
        oneOf(log.level, ["info", "warn", "error"]) &&
        text(log.message, true)
    ) &&
    Array.isArray(value.artifacts) &&
    value.artifacts.every(
      (artifact: unknown) =>
        isJsonObject(artifact) &&
        hasTexts(artifact, ["name", "contentType"]) &&
        number(artifact.size)
    );
  const run = parseResponse<CliRun>(value, valid, "run");
  if (
    run.nodeCheck !== undefined &&
    (!isJsonObject(run.nodeCheck) ||
      run.nodeCheck.version !== 1 ||
      !/^[A-Za-z0-9_-]{43}$/.test(run.nodeCheck.digest) ||
      !/^sha256:[a-f0-9]{64}$/.test(run.nodeCheck.imageDigest) ||
      !decodeNodeCheckPlan(run.nodeCheck.plan))
  )
    throw new Error("Invalid Cloud run response.");
  const partitionCheck =
    run.partitionCheck === undefined
      ? undefined
      : parsePartitionCheck(run.partitionCheck, run.status);
  const errors =
    run.structuredErrors === undefined
      ? undefined
      : projectStructuredErrors(run.structuredErrors, run.omittedStructuredErrors);
  if (errors && errors.structuredErrors.length !== run.structuredErrors?.length)
    throw new Error("Invalid Cloud run response.");
  return {
    ...run,
    steps: run.steps.map((step) => ({
      ...step,
      ...(step.structuredError === undefined
        ? {}
        : { structuredError: parseStructuredError(step.structuredError) }),
    })),
    ...(errors ?? {}),
    ...(partitionCheck ? { partitionCheck } : {}),
    ...(run.diagnostics === undefined ? {} : { diagnostics: parseDiagnostics(run.diagnostics) }),
  };
}

export function parseCloudDeviceCode(value: unknown): CloudDeviceCode {
  const valid =
    isJsonObject(value) &&
    ["device_code", "user_code", "verification_uri", "verification_uri_complete"].every((field) =>
      text(value[field])
    ) &&
    number(value.expires_in) &&
    value.expires_in > 0 &&
    value.expires_in <= 3600 &&
    number(value.interval) &&
    value.interval > 0 &&
    value.interval <= 60;
  return parseResponse(value, valid, "device authorization");
}

export function parseCloudDeviceSession(value: unknown): CloudDeviceSession {
  return parseResponse(
    value,
    isJsonObject(value) &&
      isCloudToken(value.access_token) &&
      value.token_type === "Bearer" &&
      number(value.expires_in) &&
      value.expires_in > 0 &&
      value.expires_in <= 365 * 24 * 60 * 60 &&
      text(value.scope, true),
    "device session"
  );
}

export function parseCliError(value: unknown): { code: CliErrorCode; message: string } | undefined {
  if (
    !isJsonObject(value) ||
    !isJsonObject(value.error) ||
    !oneOf(value.error.code, ERROR_CODES) ||
    !text(value.error.message)
  ) {
    return undefined;
  }
  return value.error as { code: CliErrorCode; message: string };
}

export function parseCloudDeviceError(value: unknown): CloudDeviceError | undefined {
  if (!isJsonObject(value) || !text(value.error) || !optionalText(value.error_description)) {
    return undefined;
  }
  return {
    error: value.error,
    ...(value.error_description === undefined
      ? {}
      : { error_description: String(value.error_description) }),
  };
}
