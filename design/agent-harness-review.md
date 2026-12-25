# Agent harness review

The numbers below follow [Kush Bhuwalka’s 75 checks](https://x.com/kushbhuwalka/status/2132139481918808570)
in order. The scope is the in-process [agent runtime](../docs/agents.md), its two
bundled model adapters, and the workspace tools. A host can provide additional
guarantees. The library cannot infer them from a successful tool call.

## Changes in this pass

| Items  | What changed                                                                                                                                                                                                                                                                                                                 | Regression coverage                                                                                                                                             |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1–3    | A model can request a batch. With concurrency enabled, independent reads overlap. Each built-in write, edit or shell command waits for prior work and finishes before later calls start. The coding examples enable four concurrent calls. The library default remains one.                                                  | [Turn scheduling](../src/agent/turn.test.ts)                                                                                                                    |
| 4–8    | A missing tool or a reported argument issue returns one ordered error per call. No handler starts. Built-in errors name the field and quantify size overages. Application schemas still enforce runtime-only rules and share issue paths. Scripted decisions remain strict. Checkpoints retain feedback across cancellation. | [Batch correction](../src/agent/turn.test.ts), [Provider history](../src/agent/session-recovery.test.ts), [file sizes](../src/agent/default-tool-files.test.ts) |
| 25     | Explicitly undefined history fails session creation. The adapters reject empty restored arrays. OpenAI checks outstanding call IDs before resuming. Anthropic already checks pending calls in the final reply. Omission or null still means a fresh session.                                                                 | [Sessions](../src/agent/agent-session.test.ts), [provider tests](../src/agent/session-recovery.test.ts)                                                         |
| 26, 28 | A disconnected stream can retry before public text within the existing request budget. A model abort without a caller stop fails the run. After visible text, interruption ends the attempt without automatic replay.                                                                                                        | [Streaming](../src/agent/provider-streaming.test.ts), [session cancellation](../src/agent/agent-session.test.ts)                                                |
| 41     | The shared retry helper doubles a bounded delay. Zero and fractional delays stay finite past 1,024 retries. Provider retries already have a small attempt cap and a deadline.                                                                                                                                                | [Retry tests](../src/utilities/retry.test.ts)                                                                                                                   |

Ordering alone does not make calls conditional. If a later action needs a successful
write, inspect the result in a separate turn. Custom tools and code mode scripts
still own their dependencies.

## Existing coverage

| Items         | Current guarantee and boundary                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 9–10          | [MCP discovery](../src/agent/mcp.test.ts) follows bounded pages and rejects repeated cursors. The client uses supplied credentials without an interactive login. A third-party stdio process controls its own behavior.                                                                                                                                                                                                                                |
| 14, 20, 22    | [Model instructions](../src/agent/model-agent.ts) stay stable within the run. Each adapter accepts its own byte threshold. Compaction uses saved history without reopening referenced files. A new prompt can reload project guidance.                                                                                                                                                                                                                 |
| 24, 27, 29–30 | [Sessions](../src/agent/agent-session.ts) commit only finalized successes. Both adapters detect error events in successful HTTP responses and pass per-run cancellation to fetch and stream readers. Use a fresh signal for each prompt.                                                                                                                                                                                                               |
| 38–39, 42     | [Durable calls](../docs/agents.md#durable-execution) get stable identities. Completed outcomes are reused. Interrupted unsafe calls require inspection instead of blind replay. Local leases exclude competing owners. The tool must apply the identity to external writes, and distributed stores must enforce ownership.                                                                                                                             |
| 43–45         | [Execution queues](../src/agent/execution-scope.ts) are scoped to a root. Children are awaited pipelines with no independent idle or wake messages. Input waits release leaf permits. A handler ignoring cancellation can still stall its own tree.                                                                                                                                                                                                    |
| 57–59, 63–64  | [Environments](../docs/agents.md#execution-environments) place tools together and resolve a common working directory. Select the user's environment explicitly for remote inference. Local edits serialize in process and replace atomically. Bash and file results expose truncation. A signal or missing exit status remains distinct from exit 1.                                                                                                   |
| 60–62         | [Background commands](../docs/agents.md#background-commands) stay opt-in behind `AgentEnvironment.backgroundCommands` and `backgroundCommandTools`, keeping default `bash` timeout-and-stop. Capable environments own job IDs, single-call waits without relaunching, concurrency limits, process-group cleanup on cancellation or close, bounded 16 KiB output, retention expiry, and explicit `exitStatusMissing` / timeout / cancellation outcomes. | [Node background manager](../src/agent/background/node.test.ts), [Background tools](../src/agent/background/tools.test.ts) |
| 69, 72, 75    | New runs start fresh unless the caller selects a session or reuses a durable key. [Usage accounting](../src/agent/provider-usage.test.ts) distinguishes totals from cache components. [Transcript termination](../src/agent/invocation.ts) is per invocation, with completed replay marked separately. External sinks own deduplication and delivery.                                                                                                  |

## Recommended follow-up work

In priority order, with an acceptance check for each.

1. **[Reconcile uncertain effects and stale writes](https://github.com/chetmancini/tubeless/issues/426)** (35, 37, 38–39, 42, 59).
   Build on durable call identities. Distinguish pre-dispatch failure from unknown
   delivery, let a tool look up a receipt, and add revision checks for edits made
   by other processes. Test a crash after a successful external mutation and a
   competing editor changing a file after the agent reads it.
2. **[Budget context by model](https://github.com/chetmancini/tubeless/issues/427)** (11–13, 19–21). Today's adapters bound encoded
   bytes and share a tool-output budget. Add provider-specific token estimates
   and reserve reply space before trimming. Test one large result beside small
   ones, explicit versus automatic compaction if a manual API is added, and
   lazy tool descriptions without changing the stable prefix or effective grants.
3. **[Resume interactive sessions safely](https://github.com/chetmancini/tubeless/issues/428)** (26, 31–34, 36). Define turn IDs,
   ordered steering and fallback queues, stop behavior and stream offsets.
   Test rapid corrections, held messages after stop, and reconnect after partial
   text without duplicate rendering. The current session rejects overlaps.
4. **[Persist human decisions](https://github.com/chetmancini/tubeless/issues/429)** (46–52, 74). Extend the existing input-wait
   integration with a request revision, run and account identity, action preview,
   one-shot grants, optional grouping, answer receipts and separate wait time.
   Test refresh after acceptance and rejection of stale approvals.

## Outside this harness

| Items         | Owner or reason to omit                                                                                                                                                                               |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 15–18, 23     | There is no built-in web-search toggle, persistent memory layer, screenshot input or attachment markup parser. Tool output is data. Revisit cache and compaction behavior when adding those features. |
| 40, 53–56     | Browser submission, sign-in, account verification and one-time-code handling belong to the browser or identity integration. A global numeric redactor would also remove legitimate identifiers.       |
| 65–67         | VM liveness, sleep notifications and browser network reachability belong to an environment provider that controls those resources.                                                                    |
| 68, 70–71, 73 | Missed schedules, delivery retries, file delivery integrity and billing reservations belong to the scheduler, publisher or billing host. A delivery retry should reuse a stored result.               |
