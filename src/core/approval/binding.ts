import { canonicalJsonValue, isJsonObject } from "../../utilities/canonical-json.js";
import { encodePlainJson } from "../../utilities/plain-json.js";
import { sha256Hex } from "../../utilities/sha256.js";
import {
  HumanApprovalError,
  type HumanApprovalContext,
  type HumanApprovalExecutionIdentity,
  type HumanApprovalPreview,
  type HumanApprovalReceipt,
  type HumanApprovalRequest,
  type HumanApprovalRequestInput,
} from "./types.js";

const BINDING_VERSION = 1 as const;
const utf8 = new TextEncoder();

export function requireNonblankString(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new HumanApprovalError(
      "TUBELESS_APPROVAL_INVALID_REQUEST",
      `${field} must be a nonblank string`
    );
  }
  return value;
}

export function requirePositiveRevision(value: unknown, field = "revision"): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw new HumanApprovalError(
      "TUBELESS_APPROVAL_INVALID_REQUEST",
      `${field} must be a positive safe integer`
    );
  }
  return value;
}

/** Validate finite plain JSON without invoking getters and return an owned deep snapshot. */
export function clonePlainJson<T>(value: T, field: string): T {
  const bytes = encodePlainJson(
    value,
    (path, reason) =>
      new HumanApprovalError(
        "TUBELESS_APPROVAL_INVALID_REQUEST",
        `${field} (${path}) must be lossless plain JSON: ${reason}`
      )
  );
  return JSON.parse(new TextDecoder().decode(bytes)) as T;
}

function canonicalJsonString(value: unknown): string {
  return JSON.stringify(canonicalJsonValue(value));
}

export function canonicalEqual(left: unknown, right: unknown): boolean {
  return canonicalJsonString(left) === canonicalJsonString(right);
}

export function normalizeExecutionIdentity(
  execution: HumanApprovalExecutionIdentity
): HumanApprovalExecutionIdentity {
  if (!isJsonObject(execution)) {
    throw new HumanApprovalError(
      "TUBELESS_APPROVAL_INVALID_REQUEST",
      "execution must be a valid execution identity object"
    );
  }
  switch (execution.kind) {
    case "journal": {
      if (
        !Array.isArray(execution.path) ||
        execution.path.length === 0 ||
        !execution.path.every((segment) => typeof segment === "string")
      ) {
        throw new HumanApprovalError(
          "TUBELESS_APPROVAL_INVALID_REQUEST",
          "journal execution identity requires a nonempty string path"
        );
      }
      return { kind: "journal", path: [...execution.path] };
    }
    case "agent": {
      const id = requireNonblankString(execution.id, "execution.id");
      const agent = requireNonblankString(execution.agent, "execution.agent");
      const turn = requirePositiveRevision(execution.turn, "execution.turn");
      if (execution.call !== undefined) {
        return {
          kind: "agent",
          id,
          agent,
          turn,
          call: requireNonblankString(execution.call, "execution.call"),
        };
      }
      return { kind: "agent", id, agent, turn };
    }
    case "run": {
      const runId = requireNonblankString(execution.runId, "execution.runId");
      if (execution.stepId !== undefined) {
        return {
          kind: "run",
          runId,
          stepId: requireNonblankString(execution.stepId, "execution.stepId"),
        };
      }
      return { kind: "run", runId };
    }
    case "custom":
      return { kind: "custom", id: requireNonblankString(execution.id, "execution.id") };
    default:
      throw new HumanApprovalError(
        "TUBELESS_APPROVAL_INVALID_REQUEST",
        "Unsupported execution identity kind"
      );
  }
}

function resolveApprovalExecutionIdentity(
  context?: HumanApprovalContext,
  explicit?: HumanApprovalExecutionIdentity
): HumanApprovalExecutionIdentity {
  if (explicit !== undefined) return normalizeExecutionIdentity(explicit);
  if (context?.executionJournalPath && context.executionJournalPath.length > 0) {
    return normalizeExecutionIdentity({
      kind: "journal",
      path: context.executionJournalPath,
    });
  }
  if (context?.execution) {
    return normalizeExecutionIdentity({
      kind: "agent",
      id: context.execution.id,
      agent: context.execution.agent,
      turn: context.execution.turn,
      ...(context.execution.call !== undefined ? { call: context.execution.call } : {}),
    });
  }
  if (context?.runId) {
    return normalizeExecutionIdentity({ kind: "run", runId: context.runId });
  }
  throw new HumanApprovalError(
    "TUBELESS_APPROVAL_INVALID_REQUEST",
    "Approval request requires an execution identity or active execution context"
  );
}

export function normalizeApprovalPreview(preview: HumanApprovalPreview): HumanApprovalPreview {
  if (!isJsonObject(preview)) {
    throw new HumanApprovalError(
      "TUBELESS_APPROVAL_INVALID_REQUEST",
      "preview must be an object with a nonblank summary"
    );
  }
  const summary = requireNonblankString(preview.summary, "preview.summary");
  const title =
    preview.title === undefined ? undefined : requireNonblankString(preview.title, "preview.title");
  let details: Readonly<Record<string, unknown>> | undefined;
  if (preview.details !== undefined) {
    if (!isJsonObject(preview.details)) {
      throw new HumanApprovalError(
        "TUBELESS_APPROVAL_INVALID_REQUEST",
        "preview.details must be a plain JSON object"
      );
    }
    details = clonePlainJson(preview.details, "preview.details");
  }
  return {
    ...(title !== undefined ? { title } : {}),
    summary,
    ...(details !== undefined ? { details } : {}),
  };
}

export async function computeApprovalBinding(
  request: Omit<HumanApprovalRequest, "binding" | "groupId">
): Promise<string> {
  const canonical = canonicalJsonString({
    version: BINDING_VERSION,
    requestId: request.requestId,
    revision: request.revision,
    execution: request.execution,
    account: request.account,
    action: request.action,
    preview: request.preview,
  });
  return `sha256:${await sha256Hex(utf8.encode(canonical))}`;
}

/** Validate and canonically bind a human approval request to its execution, account, action and preview. */
export async function bindHumanApprovalRequest(
  input: HumanApprovalRequestInput,
  context?: HumanApprovalContext
): Promise<HumanApprovalRequest> {
  if (!isJsonObject(input)) {
    throw new HumanApprovalError(
      "TUBELESS_APPROVAL_INVALID_REQUEST",
      "Approval request input must be an object"
    );
  }
  const requestId = requireNonblankString(input.requestId, "requestId");
  const revision =
    input.revision === undefined ? 1 : requirePositiveRevision(input.revision, "revision");
  const execution = resolveApprovalExecutionIdentity(context, input.execution);
  const account = requireNonblankString(input.account, "account");
  const action = clonePlainJson(input.action, "action");
  const preview = normalizeApprovalPreview(input.preview);
  const groupId =
    input.groupId === undefined ? undefined : requireNonblankString(input.groupId, "groupId");
  const core = { requestId, revision, execution, account, action, preview };
  const binding = await computeApprovalBinding(core);
  return {
    ...core,
    ...(groupId !== undefined ? { groupId } : {}),
    binding,
  };
}

/** Verify that a persisted receipt matches the exact request ID, revision, execution, account, action and preview. */
export function verifyHumanApprovalReceipt<TAnswer>(
  receipt: HumanApprovalReceipt<TAnswer>,
  request: HumanApprovalRequest
): void {
  if (!isJsonObject(receipt)) {
    throw new HumanApprovalError(
      "TUBELESS_APPROVAL_INVALIDATED",
      "Approval receipt is missing or malformed"
    );
  }
  if (receipt.grantScope !== "one-time") {
    throw new HumanApprovalError(
      "TUBELESS_APPROVAL_INVALIDATED",
      "Approval receipt must carry a one-time grant scope"
    );
  }
  if (receipt.requestId !== request.requestId) {
    throw new HumanApprovalError(
      "TUBELESS_APPROVAL_INVALIDATED",
      `Approval receipt requestId ${receipt.requestId} does not match ${request.requestId}`
    );
  }
  if (receipt.revision !== request.revision) {
    throw new HumanApprovalError(
      "TUBELESS_APPROVAL_INVALIDATED",
      `Approval receipt revision ${receipt.revision} does not match revision ${request.revision}`
    );
  }
  if (receipt.account !== request.account) {
    throw new HumanApprovalError(
      "TUBELESS_APPROVAL_INVALIDATED",
      `Approval receipt account ${receipt.account} does not match ${request.account}`
    );
  }
  if (!canonicalEqual(receipt.execution, request.execution)) {
    throw new HumanApprovalError(
      "TUBELESS_APPROVAL_INVALIDATED",
      "Approval receipt execution identity does not match the current execution"
    );
  }
  if (!canonicalEqual(receipt.action, request.action)) {
    throw new HumanApprovalError(
      "TUBELESS_APPROVAL_INVALIDATED",
      "Approval receipt action does not match the requested action"
    );
  }
  if (!canonicalEqual(receipt.preview, request.preview)) {
    throw new HumanApprovalError(
      "TUBELESS_APPROVAL_INVALIDATED",
      "Approval receipt preview does not match the requested action preview"
    );
  }
  if (receipt.binding !== request.binding) {
    throw new HumanApprovalError(
      "TUBELESS_APPROVAL_INVALIDATED",
      "Approval receipt binding digest does not match the requested action"
    );
  }
}
