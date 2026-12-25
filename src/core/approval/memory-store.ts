import { awaitWithAbort, throwIfAborted } from "../../utilities/abort.js";
import { isJsonObject } from "../../utilities/canonical-json.js";
import {
  canonicalEqual,
  clonePlainJson,
  computeApprovalBinding,
  normalizeApprovalPreview,
  normalizeExecutionIdentity,
  requireNonblankString,
  requirePositiveRevision,
  verifyHumanApprovalReceipt,
} from "./binding.js";
import {
  HumanApprovalError,
  type HumanApprovalGroup,
  type HumanApprovalGroupItem,
  type HumanApprovalReceipt,
  type HumanApprovalRecord,
  type HumanApprovalRequest,
  type HumanApprovalResponseInput,
  type HumanApprovalStore,
} from "./types.js";

/** Configuration for an in-memory request-bound human approval store. */
export interface MemoryHumanApprovalStoreOptions {
  /** Clock used for persisted timestamps. Defaults to `Date.now`. */
  readonly now?: () => number;
  /** Optional serialized backing map so recreated stores share retained records without shared object references. */
  readonly records?: Map<string, string>;
}

interface StoredApprovalEntry<TAnswer> {
  readonly order: number;
  readonly record: HumanApprovalRecord<TAnswer>;
}

interface PendingWaiter<TAnswer> {
  readonly revision: number;
  readonly binding: string;
  resolve(receipt: HumanApprovalReceipt<TAnswer>): void;
  reject(error: Error): void;
}

function validateBoundRequest(request: HumanApprovalRequest): HumanApprovalRequest {
  if (!isJsonObject(request)) {
    throw new HumanApprovalError(
      "TUBELESS_APPROVAL_INVALID_REQUEST",
      "Approval request must be an object"
    );
  }
  const requestId = requireNonblankString(request.requestId, "requestId");
  const revision = requirePositiveRevision(request.revision, "revision");
  const execution = normalizeExecutionIdentity(request.execution);
  const account = requireNonblankString(request.account, "account");
  const action = clonePlainJson(request.action, "action");
  const preview = normalizeApprovalPreview(request.preview);
  const binding = requireNonblankString(request.binding, "binding");
  const groupId =
    request.groupId === undefined ? undefined : requireNonblankString(request.groupId, "groupId");
  return {
    requestId,
    revision,
    execution,
    account,
    action,
    preview,
    ...(groupId !== undefined ? { groupId } : {}),
    binding,
  };
}

/**
 * Dependency-free in-memory reference store for request-bound human approvals.
 * Pass a shared `records` Map to simulate page refreshes or worker restarts against retained bytes.
 */
export function createMemoryHumanApprovalStore<TAnswer = unknown>(
  options: MemoryHumanApprovalStoreOptions = {}
): HumanApprovalStore<TAnswer> {
  const now = options.now ?? Date.now;
  const records = options.records ?? new Map<string, string>();
  const waiters = new Map<string, Set<PendingWaiter<TAnswer>>>();
  let receiptSequence = 0;

  const readEntry = (requestId: string): StoredApprovalEntry<TAnswer> | undefined => {
    const raw = records.get(requestId);
    if (raw === undefined) return undefined;
    return JSON.parse(raw) as StoredApprovalEntry<TAnswer>;
  };

  const writeEntry = (requestId: string, entry: StoredApprovalEntry<TAnswer>): void => {
    records.set(requestId, JSON.stringify(entry));
  };

  const nextOrder = (): number => {
    let highest = 0;
    for (const raw of records.values()) {
      const parsed = JSON.parse(raw) as StoredApprovalEntry<TAnswer>;
      if (parsed.order > highest) highest = parsed.order;
    }
    return highest + 1;
  };

  const rejectWaiters = (requestId: string, error: Error): void => {
    const pending = waiters.get(requestId);
    if (!pending) return;
    waiters.delete(requestId);
    for (const waiter of pending) waiter.reject(error);
  };

  const resolveMatchingWaiters = (receipt: HumanApprovalReceipt<TAnswer>): void => {
    const pending = waiters.get(receipt.requestId);
    if (!pending) return;
    for (const waiter of [...pending]) {
      if (waiter.revision === receipt.revision && waiter.binding === receipt.binding) {
        pending.delete(waiter);
        waiter.resolve(structuredClone(receipt));
      }
    }
    if (pending.size === 0) waiters.delete(receipt.requestId);
  };

  const ensureValidBinding = async (
    request: HumanApprovalRequest
  ): Promise<HumanApprovalRequest> => {
    const normalized = validateBoundRequest(request);
    const expectedBinding = await computeApprovalBinding(normalized);
    if (normalized.binding !== expectedBinding) {
      throw new HumanApprovalError(
        "TUBELESS_APPROVAL_INVALID_REQUEST",
        "Approval request binding digest does not match its canonical fields"
      );
    }
    return normalized;
  };

  return {
    async open(request) {
      const normalized = await ensureValidBinding(request);
      const existing = readEntry(normalized.requestId);
      const timestamp = now();
      if (!existing) {
        const record: HumanApprovalRecord<TAnswer> = {
          request: normalized,
          status: "pending",
          createdAtMs: timestamp,
          updatedAtMs: timestamp,
        };
        writeEntry(normalized.requestId, { order: nextOrder(), record });
        return structuredClone(record);
      }

      const previous = existing.record;
      if (!canonicalEqual(previous.request.execution, normalized.execution)) {
        throw new HumanApprovalError(
          "TUBELESS_APPROVAL_INVALIDATED",
          `Approval request ${normalized.requestId} is bound to a different execution`
        );
      }

      if (
        previous.request.revision === normalized.revision &&
        previous.request.binding === normalized.binding
      ) {
        if (previous.request.groupId !== normalized.groupId) {
          throw new HumanApprovalError(
            "TUBELESS_APPROVAL_CONFLICT",
            `Approval request ${normalized.requestId} changed groupId without bumping revision`
          );
        }
        return structuredClone(previous);
      }

      if (normalized.revision > previous.request.revision) {
        const reason = `Superseded by revision ${normalized.revision}`;
        rejectWaiters(
          normalized.requestId,
          new HumanApprovalError(
            "TUBELESS_APPROVAL_INVALIDATED",
            `Approval request ${normalized.requestId} revision ${previous.request.revision} was invalidated by revision ${normalized.revision}`
          )
        );
        const record: HumanApprovalRecord<TAnswer> = {
          request: normalized,
          status: "pending",
          createdAtMs: previous.createdAtMs,
          updatedAtMs: timestamp,
          invalidationReason: reason,
        };
        writeEntry(normalized.requestId, { order: existing.order, record });
        return structuredClone(record);
      }

      if (normalized.revision < previous.request.revision) {
        throw new HumanApprovalError(
          "TUBELESS_APPROVAL_STALE",
          `Approval request ${normalized.requestId} revision ${normalized.revision} is older than current revision ${previous.request.revision}`
        );
      }

      throw new HumanApprovalError(
        "TUBELESS_APPROVAL_INVALIDATED",
        `Approval request ${normalized.requestId} changed account, action, or preview at revision ${normalized.revision}; old approval is invalid`
      );
    },

    async get(requestId) {
      const id = requireNonblankString(requestId, "requestId");
      const entry = readEntry(id);
      return entry ? structuredClone(entry.record) : undefined;
    },

    async getGroup(groupId) {
      const group = requireNonblankString(groupId, "groupId");
      const entries: StoredApprovalEntry<TAnswer>[] = [];
      for (const raw of records.values()) {
        const entry = JSON.parse(raw) as StoredApprovalEntry<TAnswer>;
        if (entry.record.request.groupId === group) entries.push(entry);
      }
      entries.sort((left, right) => left.order - right.order);
      let pendingCount = 0;
      let approvedCount = 0;
      let deniedCount = 0;
      const items: HumanApprovalGroupItem<TAnswer>[] = entries.map(({ record }) => {
        if (record.status === "pending") pendingCount += 1;
        else if (record.status === "answered" && record.receipt?.decision === "approved")
          approvedCount += 1;
        else if (record.status === "answered" && record.receipt?.decision === "denied")
          deniedCount += 1;
        return {
          requestId: record.request.requestId,
          revision: record.request.revision,
          binding: record.request.binding,
          execution: structuredClone(record.request.execution),
          account: record.request.account,
          action: structuredClone(record.request.action),
          preview: structuredClone(record.request.preview),
          status: record.status,
          ...(record.receipt ? { receipt: structuredClone(record.receipt) } : {}),
        };
      });
      const result: HumanApprovalGroup<TAnswer> = {
        groupId: group,
        items,
        pendingCount,
        approvedCount,
        deniedCount,
      };
      return result;
    },

    async respond(response: HumanApprovalResponseInput<TAnswer>) {
      if (!isJsonObject(response)) {
        throw new HumanApprovalError(
          "TUBELESS_APPROVAL_INVALID_REQUEST",
          "Approval response must be an object"
        );
      }
      const requestId = requireNonblankString(response.requestId, "requestId");
      const revision = requirePositiveRevision(response.revision, "revision");
      const binding = requireNonblankString(response.binding, "binding");
      if (response.decision !== "approved" && response.decision !== "denied") {
        throw new HumanApprovalError(
          "TUBELESS_APPROVAL_INVALID_REQUEST",
          "Approval decision must be approved or denied"
        );
      }
      const answer =
        response.answer === undefined
          ? undefined
          : clonePlainJson(response.answer, "response.answer");
      const decidedBy =
        response.decidedBy === undefined
          ? undefined
          : requireNonblankString(response.decidedBy, "response.decidedBy");
      const explicitReceiptId =
        response.receiptId === undefined
          ? undefined
          : requireNonblankString(response.receiptId, "response.receiptId");

      const entry = readEntry(requestId);
      if (!entry) {
        throw new HumanApprovalError(
          "TUBELESS_APPROVAL_NOT_FOUND",
          `Approval request ${requestId} was not found`
        );
      }
      const { record } = entry;
      if (record.request.revision !== revision || record.request.binding !== binding) {
        throw new HumanApprovalError(
          "TUBELESS_APPROVAL_STALE",
          `Approval response for ${requestId} does not match current revision ${record.request.revision} or binding`
        );
      }
      if (record.status === "invalidated") {
        throw new HumanApprovalError(
          "TUBELESS_APPROVAL_INVALIDATED",
          `Approval request ${requestId} has been invalidated`
        );
      }
      if (record.status === "answered" && record.receipt) {
        const existing = record.receipt;
        const sameAnswer =
          (existing.answer === undefined && answer === undefined) ||
          (existing.answer !== undefined &&
            answer !== undefined &&
            canonicalEqual(existing.answer, answer));
        const sameReceiptId =
          explicitReceiptId === undefined || explicitReceiptId === existing.receiptId;
        if (
          existing.decision === response.decision &&
          existing.decidedBy === decidedBy &&
          sameAnswer &&
          sameReceiptId
        ) {
          return structuredClone(existing);
        }
        throw new HumanApprovalError(
          "TUBELESS_APPROVAL_CONFLICT",
          `Approval request ${requestId} already has a conflicting persisted decision`
        );
      }

      const decidedAtMs = now();
      receiptSequence += 1;
      const receiptId =
        explicitReceiptId ??
        `rcpt:${requestId}:r${revision}:${decidedAtMs.toString(36)}:${receiptSequence.toString(36)}`;
      const receipt: HumanApprovalReceipt<TAnswer> = {
        receiptId,
        requestId: record.request.requestId,
        revision: record.request.revision,
        binding: record.request.binding,
        execution: structuredClone(record.request.execution),
        account: record.request.account,
        action: structuredClone(record.request.action),
        preview: structuredClone(record.request.preview),
        decision: response.decision,
        ...(answer !== undefined ? { answer } : {}),
        ...(decidedBy !== undefined ? { decidedBy } : {}),
        decidedAtMs,
        grantScope: "one-time",
      };
      const updated: HumanApprovalRecord<TAnswer> = {
        request: record.request,
        status: "answered",
        createdAtMs: record.createdAtMs,
        updatedAtMs: decidedAtMs,
        receipt,
      };
      writeEntry(requestId, { order: entry.order, record: updated });
      resolveMatchingWaiters(receipt);
      return structuredClone(receipt);
    },

    async wait(request, signal) {
      throwIfAborted(signal, "Human approval");
      const requestId = requireNonblankString(request.requestId, "requestId");
      const revision = requirePositiveRevision(request.revision, "revision");
      const binding = requireNonblankString(request.binding, "binding");

      const entry = readEntry(requestId);
      if (!entry) {
        throw new HumanApprovalError(
          "TUBELESS_APPROVAL_NOT_FOUND",
          `Approval request ${requestId} was not found`
        );
      }
      const { record } = entry;
      if (
        record.status === "invalidated" ||
        record.request.revision !== revision ||
        record.request.binding !== binding
      ) {
        throw new HumanApprovalError(
          "TUBELESS_APPROVAL_INVALIDATED",
          `Approval request ${requestId} revision ${revision} is no longer valid`
        );
      }
      if (record.status === "answered" && record.receipt) {
        return structuredClone(record.receipt);
      }

      let waiter!: PendingWaiter<TAnswer>;
      const pending = new Promise<HumanApprovalReceipt<TAnswer>>((resolve, reject) => {
        waiter = { revision, binding, resolve, reject };
        let set = waiters.get(requestId);
        if (!set) {
          set = new Set();
          waiters.set(requestId, set);
        }
        set.add(waiter);
      });
      try {
        return signal ? await awaitWithAbort(pending, signal, "Human approval") : await pending;
      } finally {
        const set = waiters.get(requestId);
        set?.delete(waiter);
        if (set?.size === 0) waiters.delete(requestId);
      }
    },

    async consume({ receiptId, request, consumerKey }) {
      const id = requireNonblankString(receiptId, "receiptId");
      const consumer = requireNonblankString(consumerKey, "consumerKey");
      const normalized = await ensureValidBinding(request);
      const entry = readEntry(normalized.requestId);
      if (!entry) {
        throw new HumanApprovalError(
          "TUBELESS_APPROVAL_NOT_FOUND",
          `Approval request ${normalized.requestId} was not found`
        );
      }
      const { record } = entry;
      if (record.status !== "answered" || !record.receipt) {
        throw new HumanApprovalError(
          "TUBELESS_APPROVAL_INVALIDATED",
          `Approval request ${normalized.requestId} has no persisted answer receipt`
        );
      }
      if (record.receipt.receiptId !== id) {
        throw new HumanApprovalError(
          "TUBELESS_APPROVAL_INVALIDATED",
          `Approval receipt ${id} does not match the persisted receipt for ${normalized.requestId}`
        );
      }
      verifyHumanApprovalReceipt(record.receipt, normalized);
      if (record.receipt.decision !== "approved") {
        throw new HumanApprovalError(
          "TUBELESS_APPROVAL_DENIED",
          `Approval request ${normalized.requestId} was denied`
        );
      }
      if (record.receipt.consumedAtMs !== undefined) {
        throw new HumanApprovalError(
          "TUBELESS_APPROVAL_ALREADY_CONSUMED",
          `One-time approval receipt ${id} was already consumed by ${record.receipt.consumedBy ?? "an earlier action"}`
        );
      }
      const consumedAtMs = now();
      const consumedReceipt: HumanApprovalReceipt<TAnswer> = {
        ...record.receipt,
        consumedAtMs,
        consumedBy: consumer,
      };
      writeEntry(normalized.requestId, {
        order: entry.order,
        record: {
          ...record,
          updatedAtMs: consumedAtMs,
          receipt: consumedReceipt,
        },
      });
      return structuredClone(consumedReceipt);
    },
  };
}
