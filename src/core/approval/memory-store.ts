import { awaitWithAbort, throwIfAborted } from "../../utilities/abort.js";
import { isJsonObject } from "../../utilities/canonical-json.js";
import {
  canonicalEqual,
  clonePlainJson,
  requireNonblankString,
  requirePositiveRevision,
  validateBoundApprovalRequest,
  verifyHumanApprovalReceipt,
} from "./binding.js";
import {
  HumanApprovalError,
  type HumanApprovalGroup,
  type HumanApprovalGroupItem,
  type HumanApprovalReceipt,
  type HumanApprovalRecord,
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

interface PendingWaiter<TAnswer> {
  readonly revision: number;
  readonly binding: string;
  resolve(receipt: HumanApprovalReceipt<TAnswer>): void;
  reject(error: Error): void;
}

/**
 * Dependency-free in-memory reference store for request-bound human approvals.
 * Pass a shared `records` Map to simulate page refreshes or worker restarts against retained bytes.
 */
export function createMemoryHumanApprovalStore<TAnswer = unknown>(
  options: MemoryHumanApprovalStoreOptions = {}
): HumanApprovalStore<TAnswer> {
  const now = options.now ?? Date.now;
  // Map preserves initial insertion order across updates to existing keys, keeping group order stable.
  const records = options.records ?? new Map<string, string>();
  const waiters = new Map<string, Set<PendingWaiter<TAnswer>>>();
  let receiptSequence = 0;

  const readRecord = (requestId: string): HumanApprovalRecord<TAnswer> | undefined => {
    const raw = records.get(requestId);
    return raw === undefined ? undefined : (JSON.parse(raw) as HumanApprovalRecord<TAnswer>);
  };

  const requireRecord = (requestId: string): HumanApprovalRecord<TAnswer> => {
    const record = readRecord(requestId);
    if (!record) {
      throw new HumanApprovalError(
        "TUBELESS_APPROVAL_NOT_FOUND",
        `Approval request ${requestId} was not found`
      );
    }
    return record;
  };

  const writeRecord = (requestId: string, record: HumanApprovalRecord<TAnswer>): void => {
    records.set(requestId, JSON.stringify(record));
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

  return {
    async open(request) {
      const normalized = await validateBoundApprovalRequest(request);
      const previous = readRecord(normalized.requestId);
      const timestamp = now();
      if (!previous) {
        const record: HumanApprovalRecord<TAnswer> = {
          request: normalized,
          status: "pending",
          createdAtMs: timestamp,
          updatedAtMs: timestamp,
        };
        writeRecord(normalized.requestId, record);
        return record;
      }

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
        return previous;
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
        writeRecord(normalized.requestId, record);
        return record;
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
      return readRecord(requireNonblankString(requestId, "requestId"));
    },

    async getGroup(groupId) {
      const group = requireNonblankString(groupId, "groupId");
      let pendingCount = 0;
      let approvedCount = 0;
      let deniedCount = 0;
      const items: HumanApprovalGroupItem<TAnswer>[] = [];
      for (const raw of records.values()) {
        const record = JSON.parse(raw) as HumanApprovalRecord<TAnswer>;
        if (record.request.groupId !== group) continue;
        if (record.status === "pending") pendingCount += 1;
        else if (record.status === "answered" && record.receipt?.decision === "approved")
          approvedCount += 1;
        else if (record.status === "answered" && record.receipt?.decision === "denied")
          deniedCount += 1;
        items.push({
          requestId: record.request.requestId,
          revision: record.request.revision,
          binding: record.request.binding,
          execution: record.request.execution,
          account: record.request.account,
          action: record.request.action,
          preview: record.request.preview,
          status: record.status,
          ...(record.receipt ? { receipt: record.receipt } : {}),
        });
      }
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

      const record = requireRecord(requestId);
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
          return existing;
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
        execution: record.request.execution,
        account: record.request.account,
        action: record.request.action,
        preview: record.request.preview,
        decision: response.decision,
        ...(answer !== undefined ? { answer } : {}),
        ...(decidedBy !== undefined ? { decidedBy } : {}),
        decidedAtMs,
        grantScope: "one-time",
      };
      writeRecord(requestId, {
        request: record.request,
        status: "answered",
        createdAtMs: record.createdAtMs,
        updatedAtMs: decidedAtMs,
        receipt,
      });
      resolveMatchingWaiters(receipt);
      return receipt;
    },

    async wait(request, signal) {
      throwIfAborted(signal, "Human approval");
      const requestId = requireNonblankString(request.requestId, "requestId");
      const revision = requirePositiveRevision(request.revision, "revision");
      const binding = requireNonblankString(request.binding, "binding");

      const record = requireRecord(requestId);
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
        return record.receipt;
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
      const normalized = await validateBoundApprovalRequest(request);
      const record = requireRecord(normalized.requestId);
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
      writeRecord(normalized.requestId, {
        ...record,
        updatedAtMs: consumedAtMs,
        receipt: consumedReceipt,
      });
      return consumedReceipt;
    },
  };
}
