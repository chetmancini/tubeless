# Request-bound human approvals and wait timing

Tubeless builds persistent human approvals on top of `waitForInput`,
`PipelineExecutionJournal`, and durable `AgentExecutionIdentity`. A host owns
durable storage, authentication, UI presentation, and wakeups; Tubeless owns
canonical request binding, invalidation rules, single-use grant verification,
separate standing-permission boundaries, and human wait timing.

See the executable recipe in [`examples/approvals/human-approvals.ts`](../examples/approvals/human-approvals.ts).

## Host vs. Tubeless boundaries

- **Existing input and journal contracts already provide:**
  - Re-entry on restart for `waitForInput` steps (`executionJournal` treats input
    waits as orchestration boundaries).
  - Stable logical identities (`context.executionJournalPath` for journaled
    pipelines, `context.execution` for durable agents).
  - Host-owned durable storage, reviewer authentication, HTTP endpoints, and UI.
- **Tubeless adds:**
  - Separately observable `humanWaitMs` and `activeDurationMs` on step reports,
    pipeline runs, trace events, and run-store projections.
  - Lossless canonical SHA-256 request binding (`bindHumanApprovalRequest` and
    `verifyHumanApprovalReceipt`) across `requestId`, `revision`, `execution`,
    `account`, `action`, and `preview`.
  - Host storage contract (`HumanApprovalStore`) plus dependency-free in-memory
    reference stores (`createMemoryHumanApprovalStore`,
    `createMemoryStandingPermissionStore`).
  - Wait, grouped review, single-use consumption, and standing-permission
    authorization helpers (`waitForHumanApproval`, `waitForHumanApprovalGroup`,
    `consumeHumanApproval`, `authorizeHumanAction`).

## Persisting and recovering answers across refreshes

1. Open and await an approval inside `waitForInput` (or a `replay: "safe"` agent
   tool) with `waitForHumanApproval(store, request, context)`.
2. The store persists `{ requestId, revision, execution, account, action, preview, binding }`.
3. Reviewer decisions submit `{ requestId, revision, binding, decision, answer?, decidedBy? }`
   via `store.respond(...)`, producing a persisted `HumanApprovalReceipt` with
   `grantScope: "one-time"`.
4. Identical retries of `store.respond(...)` (for example after a dropped HTTP
   acknowledgement) return the same receipt without creating a duplicate.
5. Refreshing or restarting after acceptance re-enters `waitForInput`, finds the
   persisted receipt matching `(requestId, revision, binding)`, restores the
   answer without prompting again, and resumes once.

## Request invalidation

Every request computes a deterministic canonical SHA-256 `binding` over
`requestId`, `revision`, `execution`, `account`, `action`, and `preview`:

- **Changed `revision` (higher on the same execution):** invalidates any prior
  approval, rejects active waiters for the old revision, and opens a fresh
  pending request.
- **Changed `account`, `action`, or `preview` at the same revision:** rejected
  with `TUBELESS_APPROVAL_INVALIDATED`.
- **Changed `execution` (another run, journal key, or agent turn/call):**
  rejected with `TUBELESS_APPROVAL_INVALIDATED`, even if `revision` increases.
- **Stale response or older revision:** rejected with `TUBELESS_APPROVAL_STALE`.

## Grouped reviews and single-use grants

Pass a shared `groupId` or call `waitForHumanApprovalGroup(store, groupId, items, context)`:

- All items are persisted before waiting so `store.getGroup(groupId)` immediately
  presents every item with its exact `account`, `action`, `preview`, `status`,
  and individual `receipt`.
- Each item is decided independently; approving one item never authorizes
  another.
- Call `consumeHumanApproval(store, receipt, request, consumerKey, context)` in
  the effect step before executing the action. Consuming marks the single-use
  grant consumed; any later attempt to reuse it fails with
  `TUBELESS_APPROVAL_ALREADY_CONSUMED`.

## One-time grants vs. standing permissions

One-time approval receipts live in `HumanApprovalStore` and are never promoted
to standing permissions. Reusable standing permissions live in a separate
`StandingPermissionStore`, scoped explicitly to one exact `account`, with
explicit revocation and optional expiration.

Use `authorizeHumanAction({ store, request, context, standingPermissions, matchesStandingPermission, requireOneTimeApproval, consumerKey })`
to distinguish `{ kind: "standing", permission }` from
`{ kind: "one-time", receipt }`.

## Human wait time vs. active runtime

Every live `waitForInput` step and `waitForHumanApproval` /
`waitForHumanApprovalGroup` wait records its wall-clock wait interval separately
from active execution:

- `PipelineStepReport` and `PipelineRun` expose `humanWaitMs` and
  `activeDurationMs`.
- Overlapping concurrent waits merge rather than double-counting, and concurrent
  active steps remain counted in `activeDurationMs`.
- Wait intervals propagate up through `fromPipeline`, `forEachPipeline`,
  `iteratePipeline`, `pipelineTool`, and agent turns/tools.
- Dry runs and journal-restored completed steps report `0` human wait time.
- Terminal step and run trace events (`step.complete`, `step.failed`,
  `step.cancelled`, `step.skipped`, `pipeline.completed`) and run-store
  projections (`StoredPipelineRun`, `StoredPipelineStep`, `StoredRunSummary`,
  `AgentRunHistory`) preserve `humanWaitMs` and `activeDurationMs`.
