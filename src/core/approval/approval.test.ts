import { describe, expect, it, vi } from "vitest";
import {
  authorizeHumanAction,
  bindHumanApprovalRequest,
  consumeHumanApproval,
  createMemoryHumanApprovalStore,
  createMemoryStandingPermissionStore,
  createSteps,
  definePipeline,
  HumanApprovalError,
  verifyHumanApprovalReceipt,
  waitForHumanApproval,
  waitForHumanApprovalGroup,
  type HumanApprovalRecord,
  type HumanApprovalRequest,
  type HumanApprovalStore,
  type PipelineExecutionJournal,
} from "../pipeline.js";
import { retainedJournal } from "../execution-journal.test-support.js";
import {
  createMemoryAgentCheckpointStore,
  defineAgentLoop,
  defineTool,
} from "../../agent/agent.js";
import { emptyInput, numberSchema } from "../../agent/agent.test-support.js";
import { remote } from "../../agent/environment.test-support.js";

const quiet = { log() {}, warn() {}, error() {} };

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function observeOpen<TAnswer>(
  store: HumanApprovalStore<TAnswer>,
  onOpen: (record: HumanApprovalRecord<TAnswer>) => void
): HumanApprovalStore<TAnswer> {
  return {
    ...store,
    open: async (request) => {
      const record = await store.open(request);
      onOpen(record);
      return record;
    },
  };
}

function observeWait<TAnswer>(
  store: HumanApprovalStore<TAnswer>,
  onWait: (request: Pick<HumanApprovalRequest, "requestId" | "revision" | "binding">) => void
): HumanApprovalStore<TAnswer> {
  return {
    ...store,
    wait: (request, signal) => {
      const pending = store.wait(request, signal);
      onWait(request);
      return pending;
    },
  };
}

describe("persistent request-bound human approvals", () => {
  it("restores an accepted answer after a page refresh and resumes once even when acknowledgements were lost", async () => {
    let clock = 10_000;
    const approvalRecords = new Map<string, string>();
    const journalRecords = new Map<string, Buffer>();
    const sideEffect = vi.fn((account: string, target: string) => ({
      account,
      target,
      applied: 1,
    }));
    let promptCount = 0;

    function buildPipeline(
      storeRecords: Map<string, string>,
      onOpen?: (record: HumanApprovalRecord<{ note: string }>) => void
    ) {
      const baseStore = createMemoryHumanApprovalStore<{ note: string }>({
        records: storeRecords,
        now: () => clock,
      });
      const store = onOpen ? observeOpen(baseStore, onOpen) : baseStore;
      const requestInput = {
        requestId: "deploy-api",
        revision: 1,
        account: "acct:prod-us",
        action: { kind: "deploy", service: "api", tag: "v2.4.0" },
        preview: {
          title: "Deploy api v2.4.0",
          summary: "Roll out api v2.4.0 to acct:prod-us",
          details: { replicas: 4 },
        },
      };
      const { step, waitForInput } = createSteps();
      const approve = waitForInput("approve", {
        read: async (_inputs, context) => {
          const existing = await store.get(requestInput.requestId);
          if (!existing || existing.status === "pending") promptCount += 1;
          return waitForHumanApproval(store, requestInput, context);
        },
      });
      const apply = step("apply", {
        dependsOn: [approve],
        run: async ({ approve: receipt }, context) => {
          // Re-verify and consume the single-use grant bound to the exact request.
          await consumeHumanApproval(
            store,
            receipt,
            {
              ...requestInput,
              // Execution identity is bound to the approval step's logical identity.
              execution: receipt.execution,
            },
            `apply:${context.executionJournalPath?.join("/") ?? context.runId}`,
            context
          );
          clock += 30;
          return sideEffect(receipt.account, "v2.4.0");
        },
      });
      return {
        store: baseStore,
        pipeline: definePipeline({
          id: "deploy-with-approval",
          implementationVersion: "1",
          steps: [approve, apply],
          finalize: apply,
        }),
      };
    }

    // Attempt 1: person clicks Approve, response persists, then browser ack AND journal complete ack are lost!
    const opened = deferred<HumanApprovalRecord<{ note: string }>>();
    const attempt1 = buildPipeline(approvalRecords, opened.resolve);
    const baseJournal = retainedJournal(journalRecords, "exec-429");
    const lostAckJournal: PipelineExecutionJournal = {
      ...baseJournal,
      complete: async (path, value) => {
        if (path.at(-1) === "approve") {
          throw Object.assign(new Error("Lost acknowledgement after approval"), {
            code: "HOST_ACK_LOST",
          });
        }
        await baseJournal.complete(path, value);
      },
    };

    const run1Promise = attempt1.pipeline.run(
      {},
      {},
      { log: quiet, now: () => clock, executionJournal: lostAckJournal }
    );

    const pending = await opened.promise;

    // Human approves after 4,000ms, then browser retries the exact same POST after losing HTTP 200.
    clock += 4_000;
    const firstReceipt = await attempt1.store.respond({
      requestId: pending.request.requestId,
      revision: pending.request.revision,
      binding: pending.request.binding,
      decision: "approved",
      answer: { note: "LGTM" },
      decidedBy: "alice@example.com",
    });
    const retriedReceipt = await attempt1.store.respond({
      requestId: pending.request.requestId,
      revision: pending.request.revision,
      binding: pending.request.binding,
      decision: "approved",
      answer: { note: "LGTM" },
      decidedBy: "alice@example.com",
    });
    expect(retriedReceipt).toEqual(firstReceipt);

    const run1 = await run1Promise;
    expect(run1.status).toBe("failed");
    expect(run1.errors[0]?.sourceCode).toBe("HOST_ACK_LOST");
    expect(run1.humanWaitMs).toBe(4_000);
    expect(sideEffect).not.toHaveBeenCalled();

    // Attempt 2 (refresh/recreate pipeline, store, and journal from retained bytes):
    // Restores the persisted answer immediately without prompting again, and executes sideEffect ONCE.
    const attempt2 = buildPipeline(approvalRecords);
    const run2 = await attempt2.pipeline.run(
      {},
      {},
      {
        log: quiet,
        now: () => clock,
        executionJournal: retainedJournal(journalRecords, "exec-429"),
      }
    );
    expect(run2.status).toBe("completed");
    expect(run2.finalized && run2.value).toEqual({
      account: "acct:prod-us",
      target: "v2.4.0",
      applied: 1,
    });
    expect(run2.humanWaitMs).toBe(0);
    expect(run2.activeDurationMs).toBe(30);
    expect(promptCount).toBe(1);
    expect(sideEffect).toHaveBeenCalledTimes(1);

    // Attempt 3 (another refresh after completion): resumes/restores from journal, still once.
    const attempt3 = buildPipeline(approvalRecords);
    const run3 = await attempt3.pipeline.run(
      {},
      {},
      {
        log: quiet,
        now: () => clock,
        executionJournal: retainedJournal(journalRecords, "exec-429"),
      }
    );
    expect(run3.status).toBe("completed");
    expect(promptCount).toBe(1);
    expect(sideEffect).toHaveBeenCalledTimes(1);
  });

  it("invalidates an old approval when revision, account, action, preview, or execution changes", async () => {
    const records = new Map<string, string>();
    const store = createMemoryHumanApprovalStore({ records });
    const baseContext = { executionJournalPath: ["v1", "execution", "exec-1", "step", "approve"] };
    const baseInput = {
      requestId: "req-1",
      revision: 1,
      account: "acct:staging",
      action: { kind: "delete", resource: "bucket-a", force: false },
      preview: { summary: "Delete bucket-a in staging" },
    };

    const boundV1 = await bindHumanApprovalRequest(baseInput, baseContext);
    await store.open(boundV1);
    const receiptV1 = await store.respond({
      requestId: boundV1.requestId,
      revision: boundV1.revision,
      binding: boundV1.binding,
      decision: "approved",
      decidedBy: "reviewer",
    });

    // 1. Changed account at same revision -> rejected and old receipt fails verification.
    const differentAccount = await bindHumanApprovalRequest(
      { ...baseInput, account: "acct:prod" },
      baseContext
    );
    await expect(store.open(differentAccount)).rejects.toMatchObject({
      code: "TUBELESS_APPROVAL_INVALIDATED",
    });
    expect(() => verifyHumanApprovalReceipt(receiptV1, differentAccount)).toThrow(
      HumanApprovalError
    );

    // 2. Changed action at same revision -> rejected.
    const differentAction = await bindHumanApprovalRequest(
      { ...baseInput, action: { kind: "delete", resource: "bucket-a", force: true } },
      baseContext
    );
    await expect(store.open(differentAction)).rejects.toMatchObject({
      code: "TUBELESS_APPROVAL_INVALIDATED",
    });

    // 3. Changed preview at same revision -> rejected.
    const differentPreview = await bindHumanApprovalRequest(
      { ...baseInput, preview: { summary: "Delete ALL buckets" } },
      baseContext
    );
    await expect(store.open(differentPreview)).rejects.toMatchObject({
      code: "TUBELESS_APPROVAL_INVALIDATED",
    });

    // 4. Changed execution identity -> rejected even if revision is higher.
    const differentExecution = await bindHumanApprovalRequest(
      { ...baseInput, revision: 2 },
      { executionJournalPath: ["v1", "execution", "exec-OTHER", "step", "approve"] }
    );
    await expect(store.open(differentExecution)).rejects.toMatchObject({
      code: "TUBELESS_APPROVAL_INVALIDATED",
    });
    await expect(
      consumeHumanApproval(store, receiptV1, baseInput, "consumer-other-exec", {
        executionJournalPath: ["v1", "execution", "exec-OTHER", "step", "approve"],
      })
    ).rejects.toMatchObject({ code: "TUBELESS_APPROVAL_INVALIDATED" });

    // 5. Bumped revision on the same execution -> invalidates v1 approval and opens a fresh pending v2!
    const v2Input = {
      ...baseInput,
      revision: 2,
      action: { kind: "delete", resource: "bucket-b", force: false },
    };
    const boundV2 = await bindHumanApprovalRequest(v2Input, baseContext);
    const openedV2 = await store.open(boundV2);
    expect(openedV2.status).toBe("pending");
    expect(openedV2.receipt).toBeUndefined();
    expect(openedV2.request.revision).toBe(2);

    // Old v1 receipt cannot authorize v2, and stale v1 response cannot answer v2.
    await expect(
      consumeHumanApproval(store, receiptV1, v2Input, "consumer-v2", baseContext)
    ).rejects.toMatchObject({ code: "TUBELESS_APPROVAL_INVALIDATED" });
    await expect(
      store.respond({
        requestId: boundV1.requestId,
        revision: boundV1.revision,
        binding: boundV1.binding,
        decision: "approved",
      })
    ).rejects.toMatchObject({ code: "TUBELESS_APPROVAL_STALE" });

    // Even attempting to open v1 again is rejected as stale.
    await expect(store.open(boundV1)).rejects.toMatchObject({ code: "TUBELESS_APPROVAL_STALE" });
  });

  it("wakes and rejects an active waiter when a newer revision invalidates the pending request", async () => {
    const store = createMemoryHumanApprovalStore();
    const ctx = {
      execution: { id: "agent-exec-1", agent: '["agent","ops"]', turn: 1, call: "c1" },
    };
    const v1 = await bindHumanApprovalRequest(
      {
        requestId: "live-req",
        revision: 1,
        account: "acct:dev",
        action: { op: "restart" },
        preview: { summary: "Restart dev" },
      },
      ctx
    );
    await store.open(v1);
    const waiting = store.wait(v1);

    const v2 = await bindHumanApprovalRequest(
      {
        requestId: "live-req",
        revision: 2,
        account: "acct:prod",
        action: { op: "restart" },
        preview: { summary: "Restart prod" },
      },
      ctx
    );
    await store.open(v2);

    await expect(waiting).rejects.toMatchObject({ code: "TUBELESS_APPROVAL_INVALIDATED" });
  });

  it("presents grouped reviews with exact account and action per item, retains individual decisions, and prevents single-use reuse", async () => {
    let clock = 1_000;
    const backing = new Map<string, string>();
    const store = createMemoryHumanApprovalStore({ records: backing, now: () => clock });
    const ctx = { runId: "run-group-1", now: () => clock };

    const items = [
      {
        requestId: "item-us",
        account: "acct:prod-us",
        action: { kind: "rotate-key", keyId: "k-us-1" },
        preview: { summary: "Rotate k-us-1 in acct:prod-us" },
      },
      {
        requestId: "item-eu",
        account: "acct:prod-eu",
        action: { kind: "rotate-key", keyId: "k-eu-1" },
        preview: { summary: "Rotate k-eu-1 in acct:prod-eu" },
      },
      {
        requestId: "item-billing",
        account: "acct:billing",
        action: { kind: "refund", invoiceId: "inv-9", amountCents: 2500 },
        preview: { summary: "Refund $25.00 on inv-9 in acct:billing" },
      },
    ] as const;

    let openedCount = 0;
    const allOpened = deferred();
    const observedStore = observeOpen(store, () => {
      openedCount += 1;
      if (openedCount === items.length) allOpened.resolve();
    });

    const groupWait = waitForHumanApprovalGroup(observedStore, "batch-review-7", items, ctx);
    await allOpened.promise;

    // Grouped review shows the exact account and action for each item.
    const groupBefore = await store.getGroup("batch-review-7");
    expect(groupBefore.pendingCount).toBe(3);
    expect(
      groupBefore.items.map(({ requestId, account, action }) => ({ requestId, account, action }))
    ).toEqual([
      {
        requestId: "item-us",
        account: "acct:prod-us",
        action: { kind: "rotate-key", keyId: "k-us-1" },
      },
      {
        requestId: "item-eu",
        account: "acct:prod-eu",
        action: { kind: "rotate-key", keyId: "k-eu-1" },
      },
      {
        requestId: "item-billing",
        account: "acct:billing",
        action: { kind: "refund", invoiceId: "inv-9", amountCents: 2500 },
      },
    ]);

    // Reviewer decides each item independently: approve US, deny EU, approve billing.
    clock += 1_500;
    await store.respond({
      requestId: groupBefore.items[0].requestId,
      revision: groupBefore.items[0].revision,
      binding: groupBefore.items[0].binding,
      decision: "approved",
      decidedBy: "ops@example.com",
    });
    await store.respond({
      requestId: groupBefore.items[1].requestId,
      revision: groupBefore.items[1].revision,
      binding: groupBefore.items[1].binding,
      decision: "denied",
      decidedBy: "ops@example.com",
    });
    await store.respond({
      requestId: groupBefore.items[2].requestId,
      revision: groupBefore.items[2].revision,
      binding: groupBefore.items[2].binding,
      decision: "approved",
      decidedBy: "finance@example.com",
    });

    const receipts = await groupWait;
    expect(
      receipts.map(({ requestId, account, decision }) => ({ requestId, account, decision }))
    ).toEqual([
      { requestId: "item-us", account: "acct:prod-us", decision: "approved" },
      { requestId: "item-eu", account: "acct:prod-eu", decision: "denied" },
      { requestId: "item-billing", account: "acct:billing", decision: "approved" },
    ]);

    const groupAfter = await store.getGroup("batch-review-7");
    expect(groupAfter).toMatchObject({ pendingCount: 0, approvedCount: 2, deniedCount: 1 });

    // Single-use approval for item-us succeeds once, then cannot authorize a second/later action.
    const consumedUs = await consumeHumanApproval(
      store,
      receipts[0],
      { ...items[0], groupId: "batch-review-7" },
      "exec-us-1",
      ctx
    );
    expect(consumedUs.consumedBy).toBe("exec-us-1");

    await expect(
      consumeHumanApproval(
        store,
        receipts[0],
        { ...items[0], groupId: "batch-review-7" },
        "exec-us-2",
        ctx
      )
    ).rejects.toMatchObject({ code: "TUBELESS_APPROVAL_ALREADY_CONSUMED" });

    // Receipt from item-billing cannot authorize item-eu (even before consumption).
    await expect(
      consumeHumanApproval(
        store,
        receipts[2],
        { ...items[1], groupId: "batch-review-7" },
        "exec-eu-1",
        ctx
      )
    ).rejects.toMatchObject({ code: "TUBELESS_APPROVAL_INVALIDATED" });

    // Denied item-eu cannot be consumed.
    await expect(
      consumeHumanApproval(
        store,
        receipts[1],
        { ...items[1], groupId: "batch-review-7" },
        "exec-eu-1",
        ctx
      )
    ).rejects.toMatchObject({ code: "TUBELESS_APPROVAL_DENIED" });

    // Recreated store after refresh restores all 3 decisions immediately without re-prompting.
    const refreshedStore = createMemoryHumanApprovalStore({ records: backing, now: () => clock });
    const restoredReceipts = await waitForHumanApprovalGroup(
      refreshedStore,
      "batch-review-7",
      items,
      ctx
    );
    expect(restoredReceipts.map(({ receiptId }) => receiptId)).toEqual(
      receipts.map(({ receiptId }) => receiptId)
    );
  });

  it("keeps one-time grants strictly separate from standing permissions", async () => {
    const clock = 5_000;
    const approvalStore = createMemoryHumanApprovalStore({ now: () => clock });
    const standingStore = createMemoryStandingPermissionStore({ now: () => clock });
    const ctx = { runId: "run-auth-1", now: () => clock };

    const actionRequest = {
      requestId: "read-metrics-1",
      account: "acct:staging",
      action: { kind: "read-metrics", namespace: "api" },
      preview: { summary: "Read api metrics in staging" },
    };

    // Without a standing permission, authorizeHumanAction requires a one-time approval.
    const firstOpened = deferred<HumanApprovalRecord>();
    const firstAuthPromise = authorizeHumanAction({
      store: observeOpen(approvalStore, firstOpened.resolve),
      request: actionRequest,
      context: ctx,
      consumerKey: "action-1",
      standingPermissions: standingStore,
      matchesStandingPermission: (permission, action) =>
        (action as { kind?: string }).kind === permission.scope.kind,
    });
    const pending = await firstOpened.promise;
    await approvalStore.respond({
      requestId: pending.request.requestId,
      revision: pending.request.revision,
      binding: pending.request.binding,
      decision: "approved",
      decidedBy: "alice",
    });
    const firstAuth = await firstAuthPromise;
    expect(firstAuth).toMatchObject({
      kind: "one-time",
      receipt: { grantScope: "one-time", consumedBy: "action-1" },
    });

    // Approving a one-time request NEVER creates a standing permission!
    expect(await standingStore.list()).toEqual([]);

    // Granting an explicit standing permission for acct:staging authorizes matching staging actions without waiting.
    const permission = await standingStore.grant({
      permissionId: "perm-staging-metrics",
      account: "acct:staging",
      scope: { kind: "read-metrics" },
      grantedBy: "admin",
      expiresAtMs: clock + 60_000,
    });

    const standingAuth = await authorizeHumanAction({
      store: approvalStore,
      request: { ...actionRequest, requestId: "read-metrics-2" },
      context: ctx,
      standingPermissions: standingStore,
      matchesStandingPermission: (perm, action) =>
        (action as { kind?: string }).kind === perm.scope.kind,
    });
    expect(standingAuth).toEqual({ kind: "standing", permission });

    // Standing permission for acct:staging NEVER authorizes acct:prod.
    const prodController = new AbortController();
    const prodOpened = deferred<HumanApprovalRecord>();
    const prodAttempt = authorizeHumanAction({
      store: observeOpen(approvalStore, prodOpened.resolve),
      request: { ...actionRequest, requestId: "read-metrics-prod", account: "acct:prod" },
      context: { ...ctx, signal: prodController.signal },
      standingPermissions: standingStore,
      matchesStandingPermission: (perm, action) =>
        (action as { kind?: string }).kind === perm.scope.kind,
    });
    const prodPending = await prodOpened.promise;
    expect(prodPending.status).toBe("pending");
    prodController.abort();
    await expect(prodAttempt).rejects.toThrow();

    // requireOneTimeApproval bypasses standing permissions even on the matching account.
    const forcedController = new AbortController();
    const forcedOpened = deferred<HumanApprovalRecord>();
    const forcedAttempt = authorizeHumanAction({
      store: observeOpen(approvalStore, forcedOpened.resolve),
      request: { ...actionRequest, requestId: "read-metrics-forced" },
      context: { ...ctx, signal: forcedController.signal },
      standingPermissions: standingStore,
      matchesStandingPermission: (perm, action) =>
        (action as { kind?: string }).kind === perm.scope.kind,
      requireOneTimeApproval: true,
    });
    const forcedPending = await forcedOpened.promise;
    expect(forcedPending.status).toBe("pending");
    forcedController.abort();
    await expect(forcedAttempt).rejects.toThrow();

    // Revoking or expiring the standing permission stops it from matching.
    await standingStore.revoke("perm-staging-metrics");
    expect(await standingStore.list({ activeOnly: true })).toEqual([]);
  });

  it("recovers an agent approval across checkpoint restarts using durable AgentExecutionIdentity", async () => {
    let clock = 2_000;
    const approvalRecords = new Map<string, string>();
    const checkpointStore = createMemoryAgentCheckpointStore();
    const abort = new AbortController();

    function buildAgent(
      signal?: AbortSignal,
      onWait?: (request: Pick<HumanApprovalRequest, "requestId" | "revision" | "binding">) => void
    ) {
      const baseStore = createMemoryHumanApprovalStore<number>({
        records: approvalRecords,
        now: () => clock,
      });
      const store = onWait ? observeWait(baseStore, onWait) : baseStore;
      const askBudget = defineTool({
        description: "Ask human to approve a budget",
        inputSchema: emptyInput,
        outputSchema: numberSchema,
        replay: "safe",
        run: async (_input, context) => {
          const receipt = await waitForHumanApproval(
            store,
            {
              requestId: "budget-approval",
              account: "acct:finance",
              action: { kind: "allocate-budget", maxUsd: 500 },
              preview: { summary: "Approve $500 budget in acct:finance" },
            },
            context
          );
          return receipt.decision === "approved" ? (receipt.answer ?? 0) : 0;
        },
      });
      const agent = defineAgentLoop({
        id: "budget-agent",
        implementationVersion: "1",
        defaultTools: [],
        environment: remote(),
        durability: { store: checkpointStore, key: "budget-run-1" },
        inputSchema: emptyInput,
        resultSchema: numberSchema,
        initialState: () => 0,
        tools: { askBudget },
        decide: (state, context) =>
          context.turn === 1
            ? { kind: "continue", calls: [{ id: "ask-1", tool: "askBudget", input: {} }] }
            : { kind: "finish", result: state },
        reduce: (_state, outcomes) => (outcomes[0]?.ok ? Number(outcomes[0].value) : 0),
      });
      return {
        store: baseStore,
        run: () => agent.run({}, {}, { log: quiet, now: () => clock, signal }),
      };
    }

    const waitingOnHuman =
      deferred<Pick<HumanApprovalRequest, "requestId" | "revision" | "binding">>();
    const first = buildAgent(abort.signal, waitingOnHuman.resolve);
    const firstRunPromise = first.run();
    const pending = await waitingOnHuman.promise;

    // Worker disconnects / page refreshes while waiting; human submits answer while offline!
    clock += 1_000;
    abort.abort();
    const firstRun = await firstRunPromise;
    expect(firstRun.status).toBe("cancelled");
    expect(firstRun.humanWaitMs).toBe(1_000);

    clock += 2_000;
    await first.store.respond({
      requestId: pending.requestId,
      revision: pending.revision,
      binding: pending.binding,
      decision: "approved",
      answer: 500,
      decidedBy: "cfo@example.com",
    });

    // Recreate agent and approval store against retained storage: restores 500 immediately!
    const second = buildAgent();
    const secondRun = await second.run();
    expect(secondRun.status).toBe("completed");
    expect(secondRun.finalized && secondRun.value).toBe(500);
    expect(secondRun.humanWaitMs).toBe(0);
  });

  it("rejects dry-run persistence and isolates persisted records from caller mutation", async () => {
    const store = createMemoryHumanApprovalStore();
    await expect(
      waitForHumanApproval(
        store,
        {
          requestId: "dry-req",
          account: "acct:dev",
          action: { op: "noop" },
          preview: { summary: "Noop" },
        },
        { dryRun: true, runId: "dry-run" }
      )
    ).rejects.toMatchObject({ code: "TUBELESS_APPROVAL_DRY_RUN_UNSUPPORTED" });
    expect(await store.get("dry-req")).toBeUndefined();

    const action = { nested: { count: 1 } };
    const req = await bindHumanApprovalRequest(
      {
        requestId: "iso-req",
        account: "acct:dev",
        action,
        preview: { summary: "Check isolation" },
      },
      { runId: "run-iso" }
    );
    action.nested.count = 999;
    const saved = await store.open(req);
    expect(saved.request.action).toEqual({ nested: { count: 1 } });
    (saved.request.action as { nested: { count: number } }).nested.count = 555;
    const reloaded = await store.get("iso-req");
    expect(reloaded?.request.action).toEqual({ nested: { count: 1 } });
  });

  it("cancels remaining sibling waits when one item in a grouped review is invalidated", async () => {
    const baseStore = createMemoryHumanApprovalStore();
    const ctx = { runId: "run-group-abort" };
    const signals = new Map<string, AbortSignal | undefined>();
    const waitPromises = new Map<string, Promise<unknown>>();
    let waitCount = 0;
    const bothWaiting = deferred();
    const observedStore: HumanApprovalStore = {
      ...baseStore,
      wait: (request, signal) => {
        signals.set(request.requestId, signal);
        const pending = baseStore.wait(request, signal);
        waitPromises.set(request.requestId, pending);
        waitCount += 1;
        if (waitCount === 2) bothWaiting.resolve();
        return pending;
      },
    };

    const groupWait = waitForHumanApprovalGroup(
      observedStore,
      "group-cleanup",
      [
        {
          requestId: "g-item-1",
          account: "acct:a",
          action: { op: "one" },
          preview: { summary: "First action" },
        },
        {
          requestId: "g-item-2",
          account: "acct:b",
          action: { op: "two" },
          preview: { summary: "Second action" },
        },
      ],
      ctx
    );

    await bothWaiting.promise;
    const siblingSignal = signals.get("g-item-2");
    const siblingWait = waitPromises.get("g-item-2");
    expect(siblingSignal?.aborted).toBe(false);

    // Supersede item 1 with revision 2, invalidating the active revision-1 wait.
    const v2 = await bindHumanApprovalRequest(
      {
        requestId: "g-item-1",
        revision: 2,
        account: "acct:a",
        action: { op: "one-changed" },
        preview: { summary: "Updated first action" },
        groupId: "group-cleanup",
      },
      ctx
    );
    await baseStore.open(v2);

    await expect(groupWait).rejects.toMatchObject({ code: "TUBELESS_APPROVAL_INVALIDATED" });
    expect(siblingSignal?.aborted).toBe(true);
    await expect(siblingWait).rejects.toThrow();
  });
});
