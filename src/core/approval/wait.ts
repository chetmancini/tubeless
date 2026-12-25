import { throwIfAborted } from "../../utilities/abort.js";
import { measureHumanWait } from "./human-wait.js";
import {
  bindHumanApprovalRequest,
  requireNonblankString,
  verifyHumanApprovalReceipt,
} from "./binding.js";
import {
  HumanApprovalError,
  type HumanActionAuthorization,
  type HumanApprovalContext,
  type HumanApprovalReceipt,
  type HumanApprovalRecord,
  type HumanApprovalRequest,
  type HumanApprovalRequestInput,
  type HumanApprovalStore,
  type StandingPermission,
  type StandingPermissionStore,
} from "./types.js";

function assertLiveApprovalContext(context?: HumanApprovalContext): void {
  if (context?.dryRun) {
    throw new HumanApprovalError(
      "TUBELESS_APPROVAL_DRY_RUN_UNSUPPORTED",
      "Human approval requests cannot persist or wait during a dry run"
    );
  }
  throwIfAborted(context?.signal, "Human approval");
}

function resolveOpenedReceipt<TAnswer>(
  record: HumanApprovalRecord<TAnswer>,
  request: HumanApprovalRequest
): HumanApprovalReceipt<TAnswer> | undefined {
  if (record.status === "invalidated") {
    throw new HumanApprovalError(
      "TUBELESS_APPROVAL_INVALIDATED",
      record.invalidationReason ?? `Approval request ${request.requestId} was invalidated`
    );
  }
  if (record.status === "answered" && record.receipt) {
    verifyHumanApprovalReceipt(record.receipt, request);
    return record.receipt;
  }
  return undefined;
}

async function awaitBoundHumanApproval<TAnswer>(
  store: HumanApprovalStore<TAnswer>,
  request: HumanApprovalRequest,
  context?: HumanApprovalContext
): Promise<HumanApprovalReceipt<TAnswer>> {
  const existing = resolveOpenedReceipt(await store.open(request), request);
  if (existing) return existing;
  const receipt = await (context
    ? measureHumanWait(context, () => store.wait(request, context.signal))
    : store.wait(request));
  verifyHumanApprovalReceipt(receipt, request);
  return receipt;
}

async function withLinkedAbort<T>(
  callerSignal: AbortSignal | undefined,
  work: (signal: AbortSignal) => Promise<T>
): Promise<T> {
  const groupAbort = new AbortController();
  const onCallerAbort = () => groupAbort.abort(callerSignal?.reason);
  if (callerSignal) {
    if (callerSignal.aborted) groupAbort.abort(callerSignal.reason);
    else callerSignal.addEventListener("abort", onCallerAbort, { once: true });
  }
  try {
    return await work(groupAbort.signal);
  } finally {
    callerSignal?.removeEventListener("abort", onCallerAbort);
    if (!groupAbort.signal.aborted) groupAbort.abort();
  }
}

/**
 * Persist and await one request-bound human approval or answer.
 * Re-entering after a page refresh or lost acknowledgement restores the persisted receipt without asking twice.
 * Records human wait time separately from active runtime when called inside a pipeline step or agent tool.
 */
export async function waitForHumanApproval<TAnswer = unknown>(
  store: HumanApprovalStore<TAnswer>,
  input: HumanApprovalRequestInput,
  context?: HumanApprovalContext
): Promise<HumanApprovalReceipt<TAnswer>> {
  assertLiveApprovalContext(context);
  const request = await bindHumanApprovalRequest(input, context);
  return awaitBoundHumanApproval(store, request, context);
}

/**
 * Register related requests under one groupId so a UI can review their exact accounts and actions together
 * while awaiting an individual persisted decision for each item.
 */
export async function waitForHumanApprovalGroup<TAnswer = unknown>(
  store: HumanApprovalStore<TAnswer>,
  groupId: string,
  items: readonly Omit<HumanApprovalRequestInput, "groupId">[],
  context?: HumanApprovalContext
): Promise<readonly HumanApprovalReceipt<TAnswer>[]> {
  assertLiveApprovalContext(context);
  const group = requireNonblankString(groupId, "groupId");
  if (!Array.isArray(items) || items.length === 0) {
    throw new HumanApprovalError(
      "TUBELESS_APPROVAL_INVALID_REQUEST",
      "Grouped approval review requires at least one item"
    );
  }
  const bound = await Promise.all(
    items.map((item) => bindHumanApprovalRequest({ ...item, groupId: group }, context))
  );
  const seen = new Set<string>();
  for (const request of bound) {
    if (seen.has(request.requestId)) {
      throw new HumanApprovalError(
        "TUBELESS_APPROVAL_INVALID_REQUEST",
        `Duplicate requestId ${request.requestId} in approval group ${group}`
      );
    }
    seen.add(request.requestId);
  }

  // Open every item in input order before waiting so grouped reviews keep stable ordering.
  const receipts = new Array<HumanApprovalReceipt<TAnswer> | undefined>(bound.length);
  const pendingIndexes: number[] = [];
  for (let index = 0; index < bound.length; index++) {
    const request = bound[index];
    const existing = resolveOpenedReceipt(await store.open(request), request);
    if (existing) receipts[index] = existing;
    else pendingIndexes.push(index);
  }

  if (pendingIndexes.length > 0) {
    const waitAll = () =>
      withLinkedAbort(context?.signal, (signal) =>
        Promise.all(
          pendingIndexes.map(async (index) => {
            const request = bound[index];
            const receipt = await store.wait(request, signal);
            verifyHumanApprovalReceipt(receipt, request);
            receipts[index] = receipt;
          })
        )
      );
    if (context) await measureHumanWait(context, waitAll);
    else await waitAll();
  }

  return receipts as HumanApprovalReceipt<TAnswer>[];
}

/**
 * Re-verify a receipt against the exact action being executed and consume its one-time grant.
 * Rejects denied receipts, changed revision/account/action/preview/execution, or already-consumed grants.
 */
export async function consumeHumanApproval<TAnswer = unknown>(
  store: HumanApprovalStore<TAnswer>,
  receipt: Pick<HumanApprovalReceipt<TAnswer>, "receiptId">,
  input: HumanApprovalRequestInput,
  consumerKey: string,
  context?: HumanApprovalContext
): Promise<HumanApprovalReceipt<TAnswer>> {
  assertLiveApprovalContext(context);
  const request = await bindHumanApprovalRequest(input, context);
  const consumed = await store.consume({
    receiptId: receipt.receiptId,
    request,
    consumerKey,
  });
  verifyHumanApprovalReceipt(consumed, request);
  return consumed;
}

/**
 * Authorize an action using either an explicit separate standing permission or a request-bound one-time approval.
 * One-time approvals are never promoted to standing permissions.
 */
export async function authorizeHumanAction<TAnswer = unknown>(options: {
  readonly store: HumanApprovalStore<TAnswer>;
  readonly request: HumanApprovalRequestInput;
  readonly context?: HumanApprovalContext;
  /** When provided, atomically consumes the one-time approval grant under this consumer key. */
  readonly consumerKey?: string;
  /** Optional separate standing permission policy store. */
  readonly standingPermissions?: StandingPermissionStore;
  /** Explicit scope matcher for standing permissions; required when `standingPermissions` is supplied. */
  readonly matchesStandingPermission?: (permission: StandingPermission, action: unknown) => boolean;
  /** Force a fresh one-time human approval even when a standing permission would match. */
  readonly requireOneTimeApproval?: boolean;
}): Promise<HumanActionAuthorization<TAnswer>> {
  assertLiveApprovalContext(options.context);
  const bound = await bindHumanApprovalRequest(options.request, options.context);

  if (!options.requireOneTimeApproval && options.standingPermissions) {
    if (typeof options.matchesStandingPermission !== "function") {
      throw new HumanApprovalError(
        "TUBELESS_APPROVAL_INVALID_REQUEST",
        "matchesStandingPermission predicate is required when checking standingPermissions"
      );
    }
    const nowMs = (options.context?.now ?? Date.now)();
    const matched = await options.standingPermissions.findMatch(
      { account: bound.account, action: bound.action, nowMs },
      options.matchesStandingPermission
    );
    if (matched) {
      return { kind: "standing", permission: matched };
    }
  }

  const receipt = await awaitBoundHumanApproval(options.store, bound, options.context);
  if (receipt.decision !== "approved") {
    throw new HumanApprovalError(
      "TUBELESS_APPROVAL_DENIED",
      `Approval request ${bound.requestId} was denied`
    );
  }
  if (options.consumerKey !== undefined) {
    const consumed = await options.store.consume({
      receiptId: receipt.receiptId,
      request: bound,
      consumerKey: options.consumerKey,
    });
    verifyHumanApprovalReceipt(consumed, bound);
    return { kind: "one-time", receipt: consumed };
  }
  return { kind: "one-time", receipt };
}
