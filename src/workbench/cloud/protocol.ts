import {
  decodeCheckReportResult,
  type CheckReportResult,
} from "../../utilities/check-report/contract.js";
import { isJsonObject } from "../../utilities/canonical-json.js";
import { decodeNodeCheckPlan, type NodeCheckPlan } from "../../utilities/node-check/plan.js";
import {
  structuredError,
  projectStructuredErrors,
  STRUCTURED_ERROR_LIMITS,
  type StructuredError,
} from "../../utilities/structured-error.js";
import {
  wireArray,
  wireBoolean,
  wireCustom,
  wireEnum,
  wireLiteral,
  wireNumber,
  wireObject,
  wireOptional,
  wireRefine,
  wireString,
  wireTransform,
  wireUnion,
  type InferWireSchema,
  type WireSchema,
} from "../../tracing/wire-schema.js";

/** Internal transport contracts for the first-party Cloud CLI API. */
export type CloudJsonValue =
  | null
  | string
  | number
  | boolean
  | CloudJsonValue[]
  | { [key: string]: CloudJsonValue };

export const CLOUD_INPUT_MAX_DEPTH = 128;
export const CLOUD_INPUT_MAX_BYTES = 64 * 1024;

const utf8 = new TextEncoder();
const RUN_STATUSES = ["queued", "running", "waiting", "completed", "failed", "cancelled"] as const;

export const cloudRunStatusSchema = wireEnum(RUN_STATUSES);
export type CloudRunStatus = InferWireSchema<typeof cloudRunStatusSchema>;

export const cloudLogLevelSchema = wireEnum(["info", "warn", "error"]);

/** Milliseconds accepted by `Date`, matching the service's timestamp contract. */
export const cloudTimestampSchema = wireRefine(wireNumber({ minimum: 0 }), (value, path) => {
  if (value > 8.64e15) throw new Error(`${path} must be a representable timestamp`);
});

const cloudRoleSchema = wireEnum(["owner", "admin", "member", "viewer"]);

const errorCodeSchema = wireEnum([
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
]);
export type CliErrorCode = InferWireSchema<typeof errorCodeSchema>;

const emptyText = wireString({ allowEmpty: true });
const optionalText = wireOptional(emptyText);
const nonnegativeNumber = wireNumber({ minimum: 0 });
const nonnegativeInteger = wireNumber({ integer: true, minimum: 0 });
const integer = wireRefine(wireNumber(), (value, path) => {
  if (!Number.isInteger(value)) throw new Error(`${path} must be an integer`);
});

const jsonValueSchema = wireCustom<CloudJsonValue>({}, (value, path) => {
  if (!isCloudJsonValue(value)) throw new Error(`${path} must contain bounded JSON data`);
  return value;
});
const jsonObjectSchema = wireCustom<Record<string, CloudJsonValue>>(
  { type: "object" },
  (value, path) => {
    if (!isJsonObject(value) || !isCloudJsonValue(value))
      throw new Error(`${path} must be a bounded JSON object`);
    return value;
  }
);

const structuredErrorSchema = wireCustom<StructuredError>({}, (value, path) => {
  const error = structuredError(value);
  if (!error) throw new Error(`${path} must contain a structured error`);
  return error;
});

const checkReportResultSchema = wireCustom<CheckReportResult>({}, (value, path) => {
  const result = decodeCheckReportResult(value);
  if (!result) throw new Error(`${path} must contain a check report result`);
  return result;
});

const shaSchema = wireTransform(
  wireRefine(wireString(), (value, path) => {
    if (value.length !== 40 || /[^a-fA-F0-9]/.test(value))
      throw new Error(`${path} must be a 40-character hex commit`);
  }),
  (value) => value.toLowerCase()
);

const REF_MAX_BYTES = 1024;
const REF_FORBIDDEN = /[\s\x00-\x1f\x7f~^:?*[\\]/;
const SURROGATE = /[\ud800-\udfff]/u;

/** GitHub resolves the ref, so reject only values it cannot receive intact. */
function isCloudRef(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    !SURROGATE.test(value) &&
    utf8.encode(value).length <= REF_MAX_BYTES &&
    !REF_FORBIDDEN.test(value) &&
    !value.includes("..") &&
    !value.includes("@{") &&
    value !== "@" &&
    !value.startsWith("-") &&
    value
      .split("/")
      .every(
        (part) =>
          part.length > 0 && !part.startsWith(".") && !part.endsWith(".") && !part.endsWith(".lock")
      )
  );
}

const cloudRefSchema = wireCustom<string>({ type: "string", maxLength: REF_MAX_BYTES }, (value) => {
  if (!isCloudRef(value)) throw new Error("must be a supported GitHub ref");
  return value;
});

const runSourceSchema = wireUnion([
  wireObject({ kind: wireLiteral("ref"), ref: cloudRefSchema }, { strict: true }),
  wireObject({ kind: wireLiteral("main"), commit: shaSchema }, { strict: true }),
  wireObject(
    {
      kind: wireLiteral("pull_request"),
      number: wireNumber({ integer: true, minimum: 1 }),
      headSha: shaSchema,
      baseSha: shaSchema,
      mergeSha: shaSchema,
    },
    { strict: true }
  ),
]);
export type CliRunSource = InferWireSchema<typeof runSourceSchema>;

export interface CliRunRequest {
  pipelineId: string;
  input: Record<string, CloudJsonValue>;
  source?: CliRunSource;
}

const userSchema = wireObject({
  id: wireString(),
  login: emptyText,
  name: emptyText,
  email: emptyText,
  avatar: emptyText,
});

const workspaceSchema = wireObject({
  id: wireString(),
  name: emptyText,
  slug: emptyText,
  role: cloudRoleSchema,
});
export type CliWorkspace = InferWireSchema<typeof workspaceSchema>;

/** Decode without interpreting; callers own the value's contract. */
const opaqueSchema = wireCustom<unknown>({}, (value) => value);

const sessionSchema = wireObject({
  user: userSchema,
  expiresAt: cloudTimestampSchema,
  workspaces: wireArray(workspaceSchema),
  runFollowing: wireOptional(opaqueSchema),
});
export type CliSession = InferWireSchema<typeof sessionSchema>;

const pipelineSchema = wireObject({
  id: wireString(),
  name: wireString(),
  slug: wireString(),
  branch: wireString(),
  commit: wireString(),
  enabled: wireBoolean(),
  available: wireBoolean(),
});
export type CliPipeline = InferWireSchema<typeof pipelineSchema>;

const logLineSchema = wireObject({
  time: cloudTimestampSchema,
  level: cloudLogLevelSchema,
  message: emptyText,
});

const stepSchema = wireObject({
  id: emptyText,
  name: emptyText,
  status: wireEnum([...RUN_STATUSES, "pending", "skipped"] as const),
  durationMs: nonnegativeNumber,
  dependencies: wireArray(wireString()),
  error: optionalText,
  structuredError: wireOptional(structuredErrorSchema),
  attemptId: optionalText,
});

const scheduleSchema = wireObject({
  id: emptyText,
  name: emptyText,
  scheduledAt: cloudTimestampSchema,
  timezone: emptyText,
});

const nativeCommandSchema = wireObject({
  id: wireString(),
  exitCode: integer,
  durationMs: nonnegativeNumber,
});

const artifactSchema = wireObject({
  name: emptyText,
  size: nonnegativeNumber,
  contentType: emptyText,
});

const diagnosticsSchema = wireRefine(
  wireObject({
    version: wireLiteral(1),
    state: wireEnum(["missing", "available", "unavailable"]),
    reports: wireArray(wireObject({ artifact: wireString(), result: checkReportResultSchema }), {
      maxItems: 2,
      noun: "reports",
    }),
    omitted: nonnegativeInteger,
  }),
  (value, path) => {
    if (value.state !== "available" && value.reports.length > 0)
      throw new Error(`${path} cannot include reports unless available`);
  }
);

const nodeCheckSchema = wireObject({
  version: wireLiteral(1),
  digest: wireRefine(wireString(), (value, path) => {
    if (!/^[A-Za-z0-9_-]{43}$/.test(value)) throw new Error(`${path} is unsupported`);
  }),
  imageDigest: wireRefine(wireString(), (value, path) => {
    if (!/^sha256:[a-f0-9]{64}$/.test(value)) throw new Error(`${path} is unsupported`);
  }),
  plan: wireCustom<NodeCheckPlan>({}, (value, path) => {
    const plan = decodeNodeCheckPlan(value);
    if (!plan) throw new Error(`${path} is unsupported`);
    return plan;
  }),
});

/** Field order is the CLI's stable run projection order for machine output. */
const runSchema = wireObject({
  id: wireString(),
  pipelineId: wireString(),
  pipelineName: wireString(),
  status: cloudRunStatusSchema,
  createdAt: cloudTimestampSchema,
  startedAt: wireOptional(cloudTimestampSchema),
  finishedAt: wireOptional(cloudTimestampSchema),
  durationMs: nonnegativeNumber,
  commit: wireString(),
  sourceIdentity: wireOptional(jsonObjectSchema),
  branch: wireString(),
  trigger: wireEnum(["manual", "push", "rerun", "schedule"]),
  schedule: wireOptional(scheduleSchema),
  actor: wireString(),
  steps: wireArray(stepSchema),
  structuredErrors: wireOptional(
    wireArray(structuredErrorSchema, { maxItems: STRUCTURED_ERROR_LIMITS.count, noun: "errors" })
  ),
  omittedStructuredErrors: wireOptional(nonnegativeInteger),
  diagnostics: wireOptional(diagnosticsSchema),
  nodeCheck: wireOptional(nodeCheckSchema),
  nativeCommands: wireOptional(wireArray(nativeCommandSchema, { maxItems: 32, noun: "commands" })),
  logs: wireArray(logLineSchema, { maxItems: 400, noun: "lines" }),
  artifacts: wireArray(artifactSchema),
  input: jsonObjectSchema,
  result: wireOptional(jsonValueSchema),
  error: optionalText,
  // Server inspection projections the CLI forwards without interpreting.
  interrupted: wireOptional(opaqueSchema),
  hostedMeasurements: wireOptional(opaqueSchema),
});
export type CliRun = InferWireSchema<typeof runSchema>;

const deviceCodeSchema = wireObject({
  device_code: wireString(),
  user_code: wireString(),
  verification_uri: wireString(),
  verification_uri_complete: wireString(),
  expires_in: wireRefine(nonnegativeNumber, (value, path) => {
    if (value === 0 || value > 3600) throw new Error(`${path} must be between 1 and 3600`);
  }),
  interval: wireRefine(nonnegativeNumber, (value, path) => {
    if (value === 0 || value > 60) throw new Error(`${path} must be between 1 and 60`);
  }),
});
export type CloudDeviceCode = InferWireSchema<typeof deviceCodeSchema>;

const DEVICE_SESSION_MAX_SECONDS = 365 * 24 * 60 * 60;
const deviceSessionSchema = wireObject({
  access_token: wireCustom<string>({ type: "string" }, (value, path) => {
    if (!isCloudToken(value)) throw new Error(`${path} must be a Cloud token`);
    return value;
  }),
  token_type: wireLiteral("Bearer"),
  expires_in: wireRefine(nonnegativeNumber, (value, path) => {
    if (value === 0 || value > DEVICE_SESSION_MAX_SECONDS)
      throw new Error(`${path} must be a positive session lifetime`);
  }),
  scope: emptyText,
});
export type CloudDeviceSession = InferWireSchema<typeof deviceSessionSchema>;

const deviceErrorSchema = wireObject({
  error: wireString(),
  error_description: optionalText,
});
export type CloudDeviceError = InferWireSchema<typeof deviceErrorSchema>;

const cliErrorSchema = wireObject({
  error: wireObject({ code: errorCodeSchema, message: wireString() }),
});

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

export function isCloudRunStatus(value: unknown): value is CloudRunStatus {
  return typeof value === "string" && (RUN_STATUSES as readonly string[]).includes(value);
}

export function isCloudToken(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 4096 &&
    !/[^\x21-\x7e]/.test(value)
  );
}

/** Recognize session-only UX limitations; the service still validates all authority. */
export function isCloudAutomationToken(token: string): boolean {
  return /^tlc_ci_/i.test(token);
}

export function isCloudIdempotencyKey(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 200 &&
    !/[^A-Za-z0-9._:-]/.test(value)
  );
}

function decodeResponse<T>(schema: WireSchema<T>, value: unknown, name: string): T {
  try {
    return schema.decode(value, name);
  } catch {
    throw new Error(`Invalid Cloud ${name} response.`);
  }
}

/** Validate and normalize only the immutable source selectors supported by Cloud. */
export function parseCloudSource(value: unknown): CliRunSource {
  try {
    return runSourceSchema.decode(value, "source");
  } catch {
    throw new CloudClientError(
      "Source must select a GitHub ref or a complete immutable main commit or pull_request snapshot.",
      "invalid_request"
    );
  }
}

export function parseCliSession(value: unknown): CliSession {
  return decodeResponse(sessionSchema, value, "session");
}

export function parseCliPipelines(value: unknown): CliPipeline[] {
  return decodeResponse(wireArray(pipelineSchema), value, "pipelines");
}

export function parseCliRun(value: unknown): CliRun {
  const run = decodeResponse(runSchema, value, "run");
  if (run.structuredErrors === undefined) return run;
  return { ...run, ...projectStructuredErrors(run.structuredErrors, run.omittedStructuredErrors) };
}

export function parseCloudDeviceCode(value: unknown): CloudDeviceCode {
  return decodeResponse(deviceCodeSchema, value, "device authorization");
}

export function parseCloudDeviceSession(value: unknown): CloudDeviceSession {
  return decodeResponse(deviceSessionSchema, value, "device session");
}

export function parseCliError(value: unknown): { code: CliErrorCode; message: string } | undefined {
  try {
    return cliErrorSchema.decode(value, "error").error;
  } catch {
    return undefined;
  }
}

export function parseCloudDeviceError(value: unknown): CloudDeviceError | undefined {
  try {
    return deviceErrorSchema.decode(value, "error");
  } catch {
    return undefined;
  }
}
