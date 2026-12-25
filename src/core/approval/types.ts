import { brandTubelessError } from "../../utilities/tubeless-error.js";

/** Machine-readable error codes for request-bound human approvals and standing permissions. */
export const HUMAN_APPROVAL_ERROR_CODES = Object.freeze([
  "TUBELESS_APPROVAL_INVALID_REQUEST",
  "TUBELESS_APPROVAL_NOT_FOUND",
  "TUBELESS_APPROVAL_STALE",
  "TUBELESS_APPROVAL_CONFLICT",
  "TUBELESS_APPROVAL_INVALIDATED",
  "TUBELESS_APPROVAL_DENIED",
  "TUBELESS_APPROVAL_ALREADY_CONSUMED",
  "TUBELESS_APPROVAL_DRY_RUN_UNSUPPORTED",
] as const);

/** Stable error code identifying why a human approval operation was rejected. */
export type HumanApprovalErrorCode = (typeof HUMAN_APPROVAL_ERROR_CODES)[number];

/** Structured error thrown when a human approval request, receipt, or grant check fails. */
export class HumanApprovalError extends Error {
  constructor(
    readonly code: HumanApprovalErrorCode,
    message: string,
    options?: { cause?: unknown }
  ) {
    super(message, options);
    this.name = "HumanApprovalError";
    brandTubelessError(this, "human-approval");
  }
}

/** Stable execution identity binding an approval request to one run or durable execution. */
export type HumanApprovalExecutionIdentity =
  | { readonly kind: "journal"; readonly path: readonly string[] }
  | {
      readonly kind: "agent";
      readonly id: string;
      readonly agent: string;
      readonly turn: number;
      readonly call?: string;
    }
  | { readonly kind: "run"; readonly runId: string; readonly stepId?: string }
  | { readonly kind: "custom"; readonly id: string };

/** Human-readable preview of the action or question presented to the reviewer. */
export interface HumanApprovalPreview {
  readonly title?: string;
  readonly summary: string;
  readonly details?: Readonly<Record<string, unknown>>;
}

/** Unbound input describing a request to persist and bind to its exact execution, account, and action. */
export interface HumanApprovalRequestInput {
  readonly requestId: string;
  /** Positive safe integer revision. Defaults to 1. Bumping it invalidates prior approvals. */
  readonly revision?: number;
  /** Exact account or principal boundary this request targets. */
  readonly account: string;
  /** Exact structured action (lossless plain JSON) authorized by this request. */
  readonly action: unknown;
  /** Exact human-readable preview shown to the reviewer. */
  readonly preview: HumanApprovalPreview;
  /** Optional explicit execution identity; defaults to the active journal, agent, or run context. */
  readonly execution?: HumanApprovalExecutionIdentity;
  /** Optional group ID allowing related requests to be presented together while decided individually. */
  readonly groupId?: string;
}

/** Canonical, cryptographically bound human approval request. */
export interface HumanApprovalRequest {
  readonly requestId: string;
  readonly revision: number;
  readonly execution: HumanApprovalExecutionIdentity;
  readonly account: string;
  readonly action: unknown;
  readonly preview: HumanApprovalPreview;
  readonly groupId?: string;
  /** SHA-256 hex digest of canonical JSON over requestId, revision, execution, account, action and preview. */
  readonly binding: string;
}

/** Outcome recorded when a person approves or denies a request. */
export type HumanApprovalDecision = "approved" | "denied";

/** Persisted proof of a human decision bound to one exact request revision and binding. */
export interface HumanApprovalReceipt<TAnswer = unknown> {
  readonly receiptId: string;
  readonly requestId: string;
  readonly revision: number;
  readonly binding: string;
  readonly execution: HumanApprovalExecutionIdentity;
  readonly account: string;
  readonly action: unknown;
  readonly preview: HumanApprovalPreview;
  readonly decision: HumanApprovalDecision;
  readonly answer?: TAnswer;
  readonly decidedBy?: string;
  readonly decidedAtMs: number;
  /** One-time approval grants are always distinct from standing permissions. */
  readonly grantScope: "one-time";
  /** Timestamp when this single-use grant was consumed to authorize its bound action. */
  readonly consumedAtMs?: number;
  /** Consumer identity that consumed this single-use grant. */
  readonly consumedBy?: string;
}

/** Lifecycle state of a persisted human approval request. */
export type HumanApprovalRecordStatus = "pending" | "answered" | "invalidated";

/** Persisted request record maintained by a host-owned approval store. */
export interface HumanApprovalRecord<TAnswer = unknown> {
  readonly request: HumanApprovalRequest;
  readonly status: HumanApprovalRecordStatus;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
  readonly receipt?: HumanApprovalReceipt<TAnswer>;
  readonly invalidationReason?: string;
}

/** One item within a grouped review, retaining its exact account, action, preview and individual decision. */
export interface HumanApprovalGroupItem<TAnswer = unknown> {
  readonly requestId: string;
  readonly revision: number;
  readonly binding: string;
  readonly execution: HumanApprovalExecutionIdentity;
  readonly account: string;
  readonly action: unknown;
  readonly preview: HumanApprovalPreview;
  readonly status: HumanApprovalRecordStatus;
  readonly receipt?: HumanApprovalReceipt<TAnswer>;
}

/** Related requests presented together while preserving an individual decision for each item. */
export interface HumanApprovalGroup<TAnswer = unknown> {
  readonly groupId: string;
  readonly items: readonly HumanApprovalGroupItem<TAnswer>[];
  readonly pendingCount: number;
  readonly approvedCount: number;
  readonly deniedCount: number;
}

/** Human decision submission bound to one exact request ID, revision and binding digest. */
export interface HumanApprovalResponseInput<TAnswer = unknown> {
  readonly requestId: string;
  readonly revision: number;
  readonly binding: string;
  readonly decision: HumanApprovalDecision;
  readonly answer?: TAnswer;
  readonly decidedBy?: string;
  readonly receiptId?: string;
}

/** Structural execution context accepted from waitForInput, pipeline steps, and agent tools. */
export interface HumanApprovalContext {
  readonly executionJournalPath?: readonly string[];
  readonly execution?: {
    readonly id: string;
    readonly agent: string;
    readonly turn: number;
    readonly call?: string;
  };
  readonly runId?: string;
  readonly dryRun?: boolean;
  readonly signal?: AbortSignal;
  readonly now?: () => number;
}

/** Host-owned durable storage contract for request-bound human approvals and answer receipts. */
export interface HumanApprovalStore<TAnswer = unknown> {
  /** Persist a pending request or return an existing matching record; newer revisions invalidate old approvals. */
  open(request: HumanApprovalRequest): Promise<HumanApprovalRecord<TAnswer>>;
  /** Read the current persisted record for one request, if present. */
  get(requestId: string): Promise<HumanApprovalRecord<TAnswer> | undefined>;
  /** Read all persisted items sharing a groupId in stable order, keeping each item's exact account and action. */
  getGroup(groupId: string): Promise<HumanApprovalGroup<TAnswer>>;
  /** Persist a human decision bound to requestId, revision and binding. Idempotent for identical retries. */
  respond(response: HumanApprovalResponseInput<TAnswer>): Promise<HumanApprovalReceipt<TAnswer>>;
  /** Wait until the exact (requestId, revision, binding) is answered or invalidated, honoring abort signals. */
  wait(
    request: Pick<HumanApprovalRequest, "requestId" | "revision" | "binding">,
    signal?: AbortSignal
  ): Promise<HumanApprovalReceipt<TAnswer>>;
  /** Atomically consume a single-use approved receipt for its exact bound request. */
  consume(input: {
    readonly receiptId: string;
    readonly request: HumanApprovalRequest;
    readonly consumerKey: string;
  }): Promise<HumanApprovalReceipt<TAnswer>>;
}

/** Explicitly granted reusable permission, stored separately from one-time approval receipts. */
export interface StandingPermission {
  readonly permissionId: string;
  /** Exact account this permission applies to; never crosses accounts. */
  readonly account: string;
  /** Plain-JSON scope describing the allowed actions or constraints. */
  readonly scope: Readonly<Record<string, unknown>>;
  readonly grantedBy: string;
  readonly grantedAtMs: number;
  readonly expiresAtMs?: number;
  readonly revokedAtMs?: number;
}

/** Input required to explicitly grant a reusable account-scoped standing permission. */
export interface StandingPermissionInput {
  readonly permissionId: string;
  readonly account: string;
  readonly scope: Readonly<Record<string, unknown>>;
  readonly grantedBy: string;
  readonly expiresAtMs?: number;
}

/** Separate policy store for explicit standing permissions, isolated from one-time human approvals. */
export interface StandingPermissionStore {
  grant(input: StandingPermissionInput): Promise<StandingPermission>;
  revoke(permissionId: string): Promise<StandingPermission>;
  list(filter?: {
    readonly account?: string;
    readonly activeOnly?: boolean;
  }): Promise<readonly StandingPermission[]>;
  findMatch(
    query: { readonly account: string; readonly action: unknown; readonly nowMs?: number },
    matches: (permission: StandingPermission, action: unknown) => boolean
  ): Promise<StandingPermission | undefined>;
}

/** Explicit authorization outcome distinguishing single-use human approvals from standing permissions. */
export type HumanActionAuthorization<TAnswer = unknown> =
  | {
      readonly kind: "one-time";
      readonly receipt: HumanApprovalReceipt<TAnswer>;
    }
  | {
      readonly kind: "standing";
      readonly permission: StandingPermission;
    };
