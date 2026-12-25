import {
  authorizeHumanAction,
  consumeHumanApproval,
  createMemoryHumanApprovalStore,
  createMemoryStandingPermissionStore,
  createSteps,
  definePipeline,
  waitForHumanApproval,
  waitForHumanApprovalGroup,
  type HumanApprovalReceipt,
  type HumanApprovalRecord,
  type HumanApprovalStore,
  type PipelineExecutionJournal,
} from "tubeless";

export interface DeployChange {
  readonly account: string;
  readonly service: string;
  readonly tag: string;
}

/**
 * Pipeline combining `waitForInput`, request-bound human approvals, and single-use consumption.
 * Re-entering after a page refresh or lost acknowledgement restores the persisted receipt without asking twice.
 */
export function createApprovedDeployPipeline(
  approvalStore: HumanApprovalStore<{ readonly note?: string }>,
  applyChange: (change: DeployChange) => Promise<string>
) {
  const { step, waitForInput } = createSteps<DeployChange>();

  const request = (
    options: DeployChange,
    context: { readonly executionJournal?: { readonly key: string }; readonly runId: string }
  ) => {
    const executionKey = context.executionJournal?.key ?? context.runId;
    return {
      requestId: `deploy:${executionKey}:${options.account}:${options.service}`,
      revision: 1,
      account: options.account,
      action: { kind: "deploy", service: options.service, tag: options.tag },
      preview: {
        title: `Deploy ${options.service} ${options.tag}`,
        summary: `Roll out ${options.service} (${options.tag}) in ${options.account}`,
      },
    };
  };

  const approval = waitForInput("approval", {
    description: "Wait for a request-bound one-time approval for this exact account and deploy.",
    dryRun: (_inputs, context): HumanApprovalReceipt<{ readonly note?: string }> => ({
      receiptId: "preview",
      requestId: request(context.options, context).requestId,
      revision: 1,
      binding: "preview",
      execution: { kind: "run", runId: context.runId },
      account: context.options.account,
      action: request(context.options, context).action,
      preview: request(context.options, context).preview,
      decision: "approved",
      decidedAtMs: context.now(),
      grantScope: "one-time",
    }),
    read: (_inputs, context) =>
      waitForHumanApproval(approvalStore, request(context.options, context), context),
  });

  const deploy = step("deploy", {
    dependsOn: [approval],
    dryRun: "skip",
    description: "Verify and consume the single-use approval receipt before applying the deploy.",
    run: async ({ approval: receipt }, context) => {
      const consumed = await consumeHumanApproval(
        approvalStore,
        receipt,
        { ...request(context.options, context), execution: receipt.execution },
        `deploy:${context.executionJournalPath?.join("/") ?? context.runId}`,
        context
      );
      const releaseId = await applyChange(context.options);
      return {
        releaseId,
        receiptId: consumed.receiptId,
        account: consumed.account,
      };
    },
  });

  return definePipeline({
    id: "approved-deploy",
    implementationVersion: "1",
    steps: [approval, deploy],
    finalize: deploy,
  });
}

function observeOpened<TAnswer>(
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

/** Demonstrates grouped reviews, one-time vs standing permissions, and separate human wait time. */
export async function runHumanApprovalExample(journal?: PipelineExecutionJournal) {
  let clock = 1_000;
  const baseStore = createMemoryHumanApprovalStore<{ readonly note?: string }>({
    now: () => clock,
  });
  const standingStore = createMemoryStandingPermissionStore({ now: () => clock });

  // 1. Single approval bound to exact account, action and execution, tracking humanWaitMs separately.
  let resolveOpened!: (record: HumanApprovalRecord<{ readonly note?: string }>) => void;
  const opened = new Promise<HumanApprovalRecord<{ readonly note?: string }>>((resolve) => {
    resolveOpened = resolve;
  });
  const deployStore = observeOpened(baseStore, resolveOpened);
  const pipeline = createApprovedDeployPipeline(deployStore, async (change) => {
    clock += 25;
    return `${change.service}@${change.tag}`;
  });
  const runPromise = pipeline.run(
    { account: "acct:prod-us", service: "api", tag: "v2.4.0" },
    {},
    { now: () => clock, executionJournal: journal }
  );

  const pending = await opened;
  clock += 3_000;
  await baseStore.respond({
    requestId: pending.request.requestId,
    revision: pending.request.revision,
    binding: pending.request.binding,
    decision: "approved",
    answer: { note: "Approved for rollout" },
    decidedBy: "operator@example.com",
  });
  const run = await runPromise;

  // 2. Grouped review showing exact account and action for each item with individual decisions.
  const groupItems = [
    {
      requestId: "scale-us",
      account: "acct:prod-us",
      action: { kind: "scale", replicas: 4 },
      preview: { summary: "Scale prod-us to 4 replicas" },
    },
    {
      requestId: "scale-eu",
      account: "acct:prod-eu",
      action: { kind: "scale", replicas: 4 },
      preview: { summary: "Scale prod-eu to 4 replicas" },
    },
  ] as const;
  let openedCount = 0;
  let resolveGroupReady!: () => void;
  const groupReady = new Promise<void>((resolve) => {
    resolveGroupReady = resolve;
  });
  const groupStore = observeOpened(baseStore, () => {
    openedCount += 1;
    if (openedCount === groupItems.length) resolveGroupReady();
  });
  const groupWait = waitForHumanApprovalGroup(groupStore, "scale-batch-1", groupItems, {
    runId: run.runId,
    now: () => clock,
  });
  await groupReady;
  const group = await baseStore.getGroup("scale-batch-1");
  await baseStore.respond({
    requestId: group.items[0].requestId,
    revision: group.items[0].revision,
    binding: group.items[0].binding,
    decision: "approved",
  });
  await baseStore.respond({
    requestId: group.items[1].requestId,
    revision: group.items[1].revision,
    binding: group.items[1].binding,
    decision: "denied",
  });
  const groupDecisions = await groupWait;

  // 3. Separate standing permission scoped strictly to one account.
  await standingStore.grant({
    permissionId: "perm-staging-read",
    account: "acct:staging",
    scope: { kind: "read-status" },
    grantedBy: "admin@example.com",
  });
  const standingAuth = await authorizeHumanAction({
    store: baseStore,
    request: {
      requestId: "read-staging-status",
      account: "acct:staging",
      action: { kind: "read-status" },
      preview: { summary: "Read staging status" },
    },
    context: { runId: run.runId, now: () => clock },
    standingPermissions: standingStore,
    matchesStandingPermission: (permission, action) =>
      (action as { kind?: string }).kind === permission.scope.kind,
  });

  return { run, group, groupDecisions, standingAuth };
}
