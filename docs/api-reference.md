# `tubeless` API reference

Generated from the package's emitted declaration files. Do not edit manually; run `bun run api:generate` from the package root.

Each symbol links to its source declaration and uses the first sentence of its public doc comment. Surface hashes cover declaration text with comments and whitespace removed.

Package: `tubeless`

## Public entrypoints

| Entrypoint                       | Declaration                                    | Surface hash                                                       | Exported symbols |
| -------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------ | ---------------: |
| `tubeless/agent/node`            | `./dist/agent/node.d.ts`                       | `044e780cbce9df020af0aac46ef47867a04ee359199d9fe88ce9b8e4a2adba99` |                7 |
| `tubeless/agent`                 | `./dist/agent/agent.d.ts`                      | `9f610f84e313772958153e04a04be4d02d1a4d1efc22045b5f434b2b0eb1ded3` |               47 |
| `tubeless`                       | `./dist/core/pipeline.d.ts`                    | `e68499c41f1219d6da76813c60ee06bd4f7b34e2a60ffbcb2fc8a473c9d0f20b` |               86 |
| `tubeless/approvals`             | `./dist/core/approval/index.d.ts`              | `437daa28a31456bc6749deb82fe9e6639e4ed72e2ed4284c6520356a98ba4b9d` |               10 |
| `tubeless/cli`                   | `./dist/cli/cli.d.ts`                          | `9652962a6810fe42ce90606e38d2282efddfaebc82dc8d5bfee8fbfe32cc3b07` |               33 |
| `tubeless/batch`                 | `./dist/utilities/batch.d.ts`                  | `856e4e759f1a62a4edd210d0291bc8b3d82b2e3e983bd37d7348bfb2b8993156` |                7 |
| `tubeless/node`                  | `./dist/node/node.d.ts`                        | `74bad0fd018170abb717973aa689383af31769251bbab09c3763bffcc0159c65` |               16 |
| `tubeless/rate-limit`            | `./dist/utilities/rate-limit.d.ts`             | `b83a0c1b665a93da338dde360742fcf10480966aa5db0a26c8e927f83e07428c` |                1 |
| `tubeless/retry`                 | `./dist/utilities/retry.d.ts`                  | `ae8bdf0276b1930e4052f88a4912efe7dc6b857a8a51dcf2399eac0514fc9a0b` |                6 |
| `tubeless/project`               | `./dist/project/project.d.ts`                  | `1a0afdc6e9676236d0f25cdc09c4459997de00c0119371e97ff45fae44c90af7` |                9 |
| `tubeless/testing`               | `./dist/testing/testing.d.ts`                  | `6af044ad95e76ac03934f7e303156209ad851509c9a362f116acf3ab5874ef35` |               16 |
| `tubeless/tracing`               | `./dist/tracing/tracing.d.ts`                  | `b352bb3e0c23c2a89320a0f847b44073df0f7fe6519da2178c4b9436c2e98486` |                4 |
| `tubeless/agent/openai`          | `./dist/agent/openai.d.ts`                     | `b0b0e37ba4c714969673f9fc7e921d57438a2679c07a79094f73f2d0a1f3d4f8` |                2 |
| `tubeless/agent/mcp`             | `./dist/agent/mcp.d.ts`                        | `495ba680fa7f3b5391364562e83bc1b0e294fd4e545df19d19d16d4dd5c81d8e` |                7 |
| `tubeless/agent/anthropic`       | `./dist/agent/anthropic.d.ts`                  | `f134ce9c3fef70a452af1196686f2a7a633dae8c5b1c0d5a3128c1c7320e4437` |                2 |
| `tubeless/cloudflare`            | `./dist/cloudflare/cloudflare.d.ts`            | `a7362cd06ddd8b754c895784f6436ddffdd31f3e3e2251a0e9b1638a018a3207` |               22 |
| `tubeless/cloudflare/cache`      | `./dist/cloudflare/cloudflare-cache.d.ts`      | `35a001ddcd0ed27c076f67bcb77882257a2fca7bbb281d72841d5b11a1237e47` |                4 |
| `tubeless/cloudflare/transcript` | `./dist/cloudflare/cloudflare-transcript.d.ts` | `16d1ce9f7867b6aa9285c2611f924133fbc5cfd1038180591280ff4f602cdfc5` |                2 |
| `tubeless/check-report`          | `./dist/utilities/check-report.d.ts`           | `6989662cb629990ce51f4c93c9e40bdce958a543f0107b1de574c09aa666cb19` |               25 |
| `tubeless/check-plan`            | `./dist/utilities/node-check-plan.d.ts`        | `a86a733608fa51a6aeab789375efc1a6e73c409dfc3f8562419c3ee3b31aa0ff` |               38 |
| `tubeless/reproduction-manifest` | `./dist/utilities/reproduction-manifest.d.ts`  | `f26763a5d2e48c10b6501fd3301aa2dee9168780caf8324dfd2ccfe8e8b630ea` |                5 |
| `tubeless/node/check`            | `./dist/check/node-check.d.ts`                 | `886e5c2d5145e1ee66bd061cec822077b52e11b8495af19f1e56dec4cac84688` |               12 |

## Symbols

### `tubeless/agent/node`

| Symbol                                                                                                                         | Description                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`createNodeAgentEnvironment`](https://github.com/chetmancini/tubeless/blob/main/src/agent/node-environment.ts#L73)            | Local workspace capabilities with bounded reads, atomic writes and cancellable bash.                                                                                                              |
| [`createNodeCodemodeExecutor`](https://github.com/chetmancini/tubeless/blob/main/src/agent/codemode-node.ts#L22)               | Run each code-mode script in a fresh Node or Bun worker thread with heap limits, inside a `node:vm` context without string code generation, WebAssembly, `process`, `require`, `fetch` or timers. |
| [`NdjsonAgentTranscriptWriter`](https://github.com/chetmancini/tubeless/blob/main/src/agent/ndjson-transcript.ts#L9)           | An application-owned transcript destination.                                                                                                                                                      |
| [`NodeAgentEnvironment`](https://github.com/chetmancini/tubeless/blob/main/src/agent/node-environment.ts#L16)                  | Local workspace environment with explicit cleanup for any opted-in background jobs.                                                                                                               |
| [`openNdjsonAgentTranscriptWriter`](https://github.com/chetmancini/tubeless/blob/main/src/agent/ndjson-transcript.ts#L15)      | Append validated records to an explicit NDJSON path; newly created files use mode 0600.                                                                                                           |
| [`openSqliteAgentCheckpointStore`](https://github.com/chetmancini/tubeless/blob/main/src/agent/sqlite-checkpoint-store.ts#L37) | Open durable SQLite checkpoints; process exit automatically releases execution ownership.                                                                                                         |
| [`SqliteAgentCheckpointStore`](https://github.com/chetmancini/tubeless/blob/main/src/agent/sqlite-checkpoint-store.ts#L9)      | File-backed checkpoint storage using Node's built-in SQLite and per-key file locks.                                                                                                               |

### `tubeless/agent`

| Symbol                                                                                                                          | Description                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| [`AgentBackgroundCommandResult`](https://github.com/chetmancini/tubeless/blob/main/src/agent/environment.ts#L15)                | Bounded snapshot or terminal outcome for a managed background command.                           |
| [`AgentBackgroundCommands`](https://github.com/chetmancini/tubeless/blob/main/src/agent/environment.ts#L30)                     | Opt-in environment capability that owns background command jobs, waits, limits and cleanup.      |
| [`AgentCall`](https://github.com/chetmancini/tubeless/blob/main/src/agent/agent-types.ts#L63)                                   | One selected default or custom call with raw model arguments; custom names replace defaults.     |
| [`AgentCheckpointCodec`](https://github.com/chetmancini/tubeless/blob/main/src/agent/checkpoint-types.ts#L16)                   | Lossless serialization for persisted state, validated arguments and outcomes.                    |
| [`AgentCheckpointLease`](https://github.com/chetmancini/tubeless/blob/main/src/agent/checkpoint-types.ts#L2)                    | Exclusive ownership of one execution's acknowledged checkpoint bytes.                            |
| [`AgentCheckpointStore`](https://github.com/chetmancini/tubeless/blob/main/src/agent/checkpoint-types.ts#L11)                   | Pluggable checkpoint persistence.                                                                |
| [`AgentDecision`](https://github.com/chetmancini/tubeless/blob/main/src/agent/agent-types.ts#L92)                               | A nonempty batch of independent calls, or the raw input to the final-result schema.              |
| [`AgentDecisionContext`](https://github.com/chetmancini/tubeless/blob/main/src/agent/agent-types.ts#L129)                       | Model-facing descriptors and ordinary step services, without executable tools.                   |
| [`AgentDurability`](https://github.com/chetmancini/tubeless/blob/main/src/agent/checkpoint-types.ts#L22)                        | Resume the same execution key on subsequent invocations with the same definition and inputs.     |
| [`AgentEnvironment`](https://github.com/chetmancini/tubeless/blob/main/src/agent/environment.ts#L62)                            | Filesystem and command capabilities supplied by a local or remote workspace.                     |
| [`AgentEnvironmentContext`](https://github.com/chetmancini/tubeless/blob/main/src/agent/environment.ts#L6)                      | Workspace and cancellation shared by an agent's environment operations.                          |
| [`AgentEnvironmentProvider`](https://github.com/chetmancini/tubeless/blob/main/src/agent/environment.ts#L128)                   | A workspace capability or a factory resolved once per live agent invocation.                     |
| [`AgentExecutionIdentity`](https://github.com/chetmancini/tubeless/blob/main/src/agent/checkpoint-types.ts#L30)                 | Stable durable identities for business idempotency and cross-attempt correlation.                |
| [`AgentLimits`](https://github.com/chetmancini/tubeless/blob/main/src/agent/agent-types.ts#L109)                                | Finite limits for this agent and its descendants; child limits may only tighten them.            |
| [`AgentModel`](https://github.com/chetmancini/tubeless/blob/main/src/agent/model-types.ts#L25)                                  | Pluggable model transport; the harness owns and isolates its returned conversation per run.      |
| [`AgentModelDescriptors`](https://github.com/chetmancini/tubeless/blob/main/src/agent/model-types.ts#L19)                       | The model-facing descriptors one agent sends with every decision request.                        |
| [`AgentModelRequest`](https://github.com/chetmancini/tubeless/blob/main/src/agent/model-types.ts#L4)                            | Per-run provider context and the latest ordered tool outcomes, never executable handlers.        |
| [`AgentModelResponse`](https://github.com/chetmancini/tubeless/blob/main/src/agent/model-types.ts#L13)                          | An untrusted decision and complete plain-data conversation, including any final answer.          |
| [`AgentOutcome`](https://github.com/chetmancini/tubeless/blob/main/src/agent/agent-types.ts#L83)                                | Input-order result or deliberately recoverable handler failure, including selected defaults.     |
| [`AgentProjectInstruction`](https://github.com/chetmancini/tubeless/blob/main/src/agent/environment.ts#L9)                      | One scoped guidance file, loaded by the workspace that owns it.                                  |
| [`AgentSession`](https://github.com/chetmancini/tubeless/blob/main/src/agent/agent-session.ts#L27)                              | Sequential runs of one model-backed agent that continue a single conversation.                   |
| [`AgentState`](https://github.com/chetmancini/tubeless/blob/main/src/agent/agent-types.ts#L13)                                  | Deeply read-only view of the owned plain-data state supplied to agent callbacks.                 |
| [`AgentTextEvent`](https://github.com/chetmancini/tubeless/blob/main/src/agent/text-stream.ts#L9)                               | Ephemeral public text from one HTTP attempt; completed text is captured separately.              |
| [`AgentTextSink`](https://github.com/chetmancini/tubeless/blob/main/src/agent/text-stream.ts#L20)                               | The destination owns filtering and I/O; its signal includes the provider deadline.               |
| [`AgentTool`](https://github.com/chetmancini/tubeless/blob/main/src/agent/agent-types.ts#L17)                                   | Opaque capability created by defineTool or pipelineTool; model decisions contain data only.      |
| [`AgentToolContext`](https://github.com/chetmancini/tubeless/blob/main/src/agent/agent-types.ts#L123)                           | Step services and the workspace capability available to a registered tool.                       |
| [`AgentTranscriptEvent`](https://github.com/chetmancini/tubeless/blob/main/src/tracing/agent-transcript.ts#L17)                 | Provider-neutral observations; decisions are proposals, not evidence of acceptance.              |
| [`AgentTranscriptOptions`](https://github.com/chetmancini/tubeless/blob/main/src/agent/transcript.ts#L14)                       | Explicit content capture; applications own storage, retention and I/O deadlines.                 |
| [`AgentTranscriptRecord`](https://github.com/chetmancini/tubeless/blob/main/src/tracing/agent-transcript.ts#L42)                | One bounded inspection record.                                                                   |
| [`backgroundCommandTools`](https://github.com/chetmancini/tubeless/blob/main/src/agent/background/tools.ts#L88)                 | Opt-in tools for managing background bash jobs through a capable `AgentEnvironment`.             |
| [`CodemodeExecution`](https://github.com/chetmancini/tubeless/blob/main/src/agent/codemode-executor.ts#L4)                      | One script for an executor to run, with the JSON-text bridge to its tools.                       |
| [`CodemodeExecutionResult`](https://github.com/chetmancini/tubeless/blob/main/src/agent/codemode-executor.ts#L20)               | A script's JSON result text and console lines, or the error that ended it.                       |
| [`CodemodeExecutor`](https://github.com/chetmancini/tubeless/blob/main/src/agent/codemode-executor.ts#L39)                      | Runs code-mode scripts in an isolated sandbox.                                                   |
| [`CodemodeOptions`](https://github.com/chetmancini/tubeless/blob/main/src/agent/agent-types.ts#L45)                             | Code-mode settings; the executor defaults to a Node worker thread.                               |
| [`CodemodeReply`](https://github.com/chetmancini/tubeless/blob/main/src/agent/codemode-executor.ts#L44)                         | The value or failure of one script call, as JSON text crossing into the sandbox.                 |
| [`CodemodeResult`](https://github.com/chetmancini/tubeless/blob/main/src/agent/agent-types.ts#L38)                              | A code-mode script's JSON return value and bounded console lines.                                |
| [`CodemodeSetting`](https://github.com/chetmancini/tubeless/blob/main/src/agent/agent-types.ts#L51)                             | `true` or options enable code mode; `false` or omission advertises the registry.                 |
| [`createAgentSession`](https://github.com/chetmancini/tubeless/blob/main/src/agent/agent-session.ts#L51)                        | Continue one conversation across sequential runs of a `defineAgent` agent, such as chat prompts. |
| [`createMemoryAgentCheckpointStore`](https://github.com/chetmancini/tubeless/blob/main/src/agent/memory-checkpoint-store.ts#L6) | In-memory checkpoint store with exclusive leases, useful for tests and embedded hosts.           |
| [`DefaultAgentToolName`](https://github.com/chetmancini/tubeless/blob/main/src/agent/default-tool-names.ts#L11)                 | A standard workspace tool an agent's setup may select.                                           |
| [`DefaultAgentTools`](https://github.com/chetmancini/tubeless/blob/main/src/agent/default-tools.ts#L198)                        | The read, write, edit, bash, list and search tools included in every agent.                      |
| [`defineAgent`](https://github.com/chetmancini/tubeless/blob/main/src/agent/model-agent.ts#L86)                                 | Prompt a model with `{ task }` and finish with the result schema, `{ answer }` by default.       |
| [`defineAgentLoop`](https://github.com/chetmancini/tubeless/blob/main/src/agent/agent.ts#L73)                                   | Build a bounded in-process agent as an ordinary pipeline with one target, agent.                 |
| [`defineTool`](https://github.com/chetmancini/tubeless/blob/main/src/agent/tools.ts#L39)                                        | Declare a validated handler capability; tools skip live work in dry runs by default.             |
| [`pipelineTool`](https://github.com/chetmancini/tubeless/blob/main/src/agent/pipeline-tool.ts#L27)                              | Reuse a compiled child's options schema and exact final result.                                  |
| [`plainAgentCheckpointCodec`](https://github.com/chetmancini/tubeless/blob/main/src/agent/checkpoint-codec.ts#L101)             | Lossless, tagged JSON codec for finite plain data; preserves undefined and sparse arrays.        |
| [`ToolError`](https://github.com/chetmancini/tubeless/blob/main/src/agent/tool-error.ts#L2)                                     | A handler may throw this error to return a recoverable observation to its agent.                 |

### `tubeless`

| Symbol                                                                                                                  | Description                                                                                                                   |
| ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| [`ArtifactJsonValue`](https://github.com/chetmancini/tubeless/blob/main/src/tracing/artifact-metadata.ts#L12)           | JSON values accepted in persisted artifact metadata.                                                                          |
| [`ArtifactLoader`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-artifacts.ts#L11)                | Application-owned read boundary.                                                                                              |
| [`ArtifactMetadata`](https://github.com/chetmancini/tubeless/blob/main/src/tracing/artifact-metadata.ts#L21)            | Identifies an artifact without recording its contents.                                                                        |
| [`ArtifactRecord`](https://github.com/chetmancini/tubeless/blob/main/src/tracing/artifact-metadata.ts#L132)             | A completed artifact operation recorded by a step; reuse does not claim a new write.                                          |
| [`ArtifactResult`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-artifacts.ts#L5)                 | Adapter result: the value flows to dependents; only artifact metadata is recorded.                                            |
| [`ArtifactSaver`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-artifacts.ts#L17)                 | Application-owned write boundary returning a typed receipt and separate trace metadata.                                       |
| [`createSteps`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-steps.ts#L73)                       | Create typed step constructors for one pipeline definition.                                                                   |
| [`definePipeline`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline.ts#L147)                         | Compile a typed step graph into a validated, executable pipeline.                                                             |
| [`ForEachItemFailurePolicy`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-step-types.ts#L200)    | What a `forEachPipeline` step does when an item's child run fails: - `"fail"` (default) runs every item, then fails the step. |
| [`ForEachItemOutput`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-step-types.ts#L217)           | Output element of a `forEachPipeline` step: the item value, or its settled entry under `"collect"`.                           |
| [`ForEachSettledItem`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-step-types.ts#L203)          | One item's outcome from `forEachPipeline` with `onItemFailure: "collect"`, in item order.                                     |
| [`isPipelineErrorCode`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L270)              | Return whether an unknown value is a stable package-owned pipeline error code.                                                |
| [`IterationDecision`](https://github.com/chetmancini/tubeless/blob/main/src/core/iteration.ts#L17)                      | Continue with a new state or publish the iteration step's final output.                                                       |
| [`IterationState`](https://github.com/chetmancini/tubeless/blob/main/src/core/iteration.ts#L14)                         | Read-only state supplied to an iteration's mapping and transition callbacks.                                                  |
| [`MappedChildProgressOptions`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-step-types.ts#L190)  | Presentation options for opaque `forEachPipeline` progress.                                                                   |
| [`Pipeline`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L644)                         | Compiled pipeline that can be planned, executed, and rendered as a graph.                                                     |
| [`PIPELINE_ERROR_CODES`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L262)             | Ordered catalog of every stable package-owned pipeline error code.                                                            |
| [`PipelineCacheOptions`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-cache.ts#L58)              | Defaults for opted-in steps; configuring defaults does not make other steps cacheable.                                        |
| [`PipelineChildRunControls`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L161)         | Authored child policy, excluding output recovery owned by a direct invocation.                                                |
| [`PipelineContext`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L68)                   | Caller-supplied services and metadata shared by one pipeline execution.                                                       |
| [`PipelineDefinition`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-definition.ts#L87)           | Declarative configuration for compiling a typed pipeline.                                                                     |
| [`PipelineDefinitionError`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-errors.ts#L21)          | Programmer error raised immediately when a pipeline graph is invalid.                                                         |
| [`PipelineDefinitionIdentity`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L25)        | Versioned graph identity, separate from the optional handler implementation version.                                          |
| [`PipelineDefinitionSnapshot`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L31)        | Immutable snapshot of the compiled pipeline definition recorded for inspection and tracing.                                   |
| [`PipelineError`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L303)                    | Structured, machine-readable error stored in plans, runs, and traces.                                                         |
| [`PipelineErrorCause`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L363)               | Bounded JSON-safe snapshot of a thrown value and its cause chain.                                                             |
| [`PipelineErrorCode`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L265)                | Stable package-owned code for a pipeline error.                                                                               |
| [`PipelineErrorKind`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L259)                | Broad category of a structured pipeline error.                                                                                |
| [`PipelineErrorPhase`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L256)               | Pipeline lifecycle phase in which an error occurred.                                                                          |
| [`PipelineExecutionContext`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L176)         | Resolved execution context provided to pipeline handlers.                                                                     |
| [`PipelineExecutionError`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-execution-error.ts#L135) | Error thrown by `runOrThrow` when a pipeline run does not complete successfully.                                              |
| [`PipelineExecutionJournal`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L41)          | Host-owned, fenced recovery for one logical execution.                                                                        |
| [`PipelineFanOutDiagnostics`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L292)        | Bounded diagnostics collected from a failed or cancelled fan-out step.                                                        |
| [`PipelineFanOutFailure`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L281)            | Bounded diagnostics for a failed or cancelled runtime fan-out.                                                                |
| [`PipelineHooks`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L532)                    | Optional lifecycle callbacks, each receiving its own metadata snapshot.                                                       |
| [`PipelineInput`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L684)                    | Input accepted by a pipeline run before any options schema transformation.                                                    |
| [`PipelineLogger`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L34)                    | Minimal logger used by pipeline execution, reporters, and CLI adapters.                                                       |
| [`PipelineMermaidDirection`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L613)         | Supported Mermaid flowchart direction.                                                                                        |
| [`PipelineMermaidOptions`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L616)           | Rendering options for a pipeline Mermaid flowchart.                                                                           |
| [`PipelineMetadata`](https://github.com/chetmancini/tubeless/blob/main/src/tracing/graph-metadata.ts#L8)                | Descriptive only.                                                                                                             |
| [`PipelineMetadataValue`](https://github.com/chetmancini/tubeless/blob/main/src/tracing/graph-metadata.ts#L5)           | Bounded JSON values for descriptive pipeline and step annotations.                                                            |
| [`PipelinePlan`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L601)                     | Side-effect-free validation and selection result for a pipeline run.                                                          |
| [`PipelinePlanStep`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L560)                 | Planned representation of one declared step and its selection state.                                                          |
| [`PipelineResult`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L690)                   | Successful result produced by a pipeline run.                                                                                 |
| [`PipelineRun`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L452)                      | Versioned public record returned for one pipeline execution.                                                                  |
| [`PipelineRunControls`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L125)              | Built-in run controls.                                                                                                        |
| [`PipelineRunStatus`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L430)                | Terminal disposition of a completed run record.                                                                               |
| [`PipelineStepCancelledEvent`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L520)       | Lifecycle event emitted when a step is cancelled.                                                                             |
| [`PipelineStepCancelledReport`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L406)      | Terminal report for a cancelled step.                                                                                         |
| [`PipelineStepCompleteEvent`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L526)        | Lifecycle event emitted when a step completes successfully.                                                                   |
| [`PipelineStepCompleteReport`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L389)       | Terminal report for a successfully completed step.                                                                            |
| [`PipelineStepContext`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L233)              | Step execution context with attempt identity and progress reporting helpers.                                                  |
| [`PipelineStepFailedEvent`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L522)          | Lifecycle event emitted when a step fails.                                                                                    |
| [`PipelineStepFailedReport`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L412)         | Terminal report for a failed step.                                                                                            |
| [`PipelineStepLifecycleStatus`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L506)      | Any planned, running, or terminal step lifecycle status.                                                                      |
| [`PipelineStepOutputContext`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L96)         | Cancellation context shared with host-owned step output encoding and persistence.                                             |
| [`PipelineStepOutputObserver`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L114)       | Host-owned raw output capture.                                                                                                |
| [`PipelineStepOutputRecord`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L101)         | Encoded raw step output delivered after validation and before dependent execution.                                            |
| [`PipelineStepPlannedEvent`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L509)         | Lifecycle event emitted when a step is planned.                                                                               |
| [`PipelineStepProgress`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L217)             | Latest progress snapshot reported by a running step.                                                                          |
| [`PipelineStepProgressDetail`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L198)       | One optional nested row in a step progress snapshot.                                                                          |
| [`PipelineStepProgressDetailStatus`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L195) | Lifecycle status displayed for an optional nested progress row.                                                               |
| [`PipelineStepProgressEvent`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L516)        | Lifecycle event emitted when a running step reports progress.                                                                 |
| [`PipelineStepQuery`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-query.ts#L5)                  | Discovery filters combine with AND; tags require every exact, case-sensitive tag.                                             |
| [`PipelineStepReport`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L420)               | Terminal state recorded for one step after a run.                                                                             |
| [`PipelineStepReportStatus`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L427)         | Terminal status recorded in a step report.                                                                                    |
| [`PipelineStepSelectionReason`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L549)      | Machine-readable explanation of why a planned step was included or omitted.                                                   |
| [`PipelineStepSkippedEvent`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L524)         | Lifecycle event emitted when a step is skipped.                                                                               |
| [`PipelineStepSkippedReport`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L396)        | Terminal report for a structurally or intentionally skipped step.                                                             |
| [`PipelineStepSkipReason`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L460)           | Why a step did not run.                                                                                                       |
| [`PipelineStepStartEvent`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L512)           | Lifecycle event emitted when a step begins running.                                                                           |
| [`PipelineStepStatus`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L489)               | One observable status in a step's planned → running → terminal lifecycle.                                                     |
| [`PipelineValidationIssue`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L275)          | One dependency-free Standard Schema issue normalized for reports and traces.                                                  |
| [`querySteps`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-query.ts#L23)                        | Return matching plan steps in execution order without changing selection or including prerequisites.                          |
| [`RemoteStepAdapter`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L247)                | Adapter that invokes one step on an external execution engine.                                                                |
| [`requireOutputs`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-finalizer.ts#L38)                | Build a finalizer that only runs when every listed step published an output.                                                  |
| [`RUN_MODEL_VERSION`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-ids.ts#L2)                    | Current persisted run-record schema version.                                                                                  |
| [`StandardSchemaV1`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L321)                 | Dependency-free subset of the Standard Schema V1 protocol.                                                                    |
| [`Step`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-step-types.ts#L85)                         | Typed pipeline step carrying its stable ID, output, and option types.                                                         |
| [`StepCache`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-cache.ts#L71)                         | Opt a deterministic ordinary step into caching, with optional overrides of pipeline defaults.                                 |
| [`StepCacheCodec`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-cache.ts#L42)                    | Encode a detached snapshot; decode must produce a fresh handler-result value.                                                 |
| [`StepCacheContext`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-cache.ts#L15)                  | Cache I/O is cancellable and independent of pipeline scheduling.                                                              |
| [`StepCacheEntry`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-cache.ts#L20)                    | Encoded raw handler result and its creation time; expiration is enforced by core.                                             |
| [`StepCachePolicy`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-cache.ts#L48)                   | Use reads and writes, recompute replaces entries, bypass performs no cache work.                                              |
| [`StepCacheStore`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-cache.ts#L28)                    | Store timestamped encoded handler results; only undefined means a cache miss.                                                 |
| [`StepSkipDecision`](https://github.com/chetmancini/tubeless/blob/main/src/core/pipeline-types.ts#L481)                 | Decision from an optional `skip` predicate.                                                                                   |

### `tubeless/approvals`

| Symbol                                                                                                                      | Description                                                                                                                                                             |
| --------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`consumeHumanApproval`](https://github.com/chetmancini/tubeless/blob/main/src/core/approval/wait.ts#L134)                  | Re-verify a receipt against the exact action being executed and consume its one-time grant.                                                                             |
| [`createMemoryHumanApprovalStore`](https://github.com/chetmancini/tubeless/blob/main/src/core/approval/memory-store.ts#L39) | Dependency-free in-memory reference store for request-bound human approvals.                                                                                            |
| [`HumanApprovalError`](https://github.com/chetmancini/tubeless/blob/main/src/core/approval/types.ts#L15)                    | Structured error thrown when a human approval request, receipt, or grant check fails.                                                                                   |
| [`HumanApprovalReceipt`](https://github.com/chetmancini/tubeless/blob/main/src/core/approval/types.ts#L81)                  | Persisted proof of a human decision bound to one exact request revision and binding.                                                                                    |
| [`HumanApprovalRecord`](https://github.com/chetmancini/tubeless/blob/main/src/core/approval/types.ts#L106)                  | Persisted request record maintained by a host-owned approval store.                                                                                                     |
| [`HumanApprovalRequest`](https://github.com/chetmancini/tubeless/blob/main/src/core/approval/types.ts#L65)                  | Canonical, cryptographically bound human approval request.                                                                                                              |
| [`HumanApprovalRequestInput`](https://github.com/chetmancini/tubeless/blob/main/src/core/approval/types.ts#L48)             | Unbound input describing a request to persist and bind to its exact execution, account, and action.                                                                     |
| [`HumanApprovalStore`](https://github.com/chetmancini/tubeless/blob/main/src/core/approval/types.ts#L164)                   | Host-owned durable storage contract for request-bound human approvals and answer receipts.                                                                              |
| [`waitForHumanApproval`](https://github.com/chetmancini/tubeless/blob/main/src/core/approval/wait.ts#L50)                   | Persist and await one request-bound human approval or answer.                                                                                                           |
| [`waitForHumanApprovalGroup`](https://github.com/chetmancini/tubeless/blob/main/src/core/approval/wait.ts#L68)              | Register related requests under one groupId so a UI can review their exact accounts and actions together while awaiting an individual persisted decision for each item. |

### `tubeless/cli`

| Symbol                                                                                                                  | Description                                                                               |
| ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| [`AgentModelFactory`](https://github.com/chetmancini/tubeless/blob/main/src/cli/cli-agent-provider.ts#L4)               | Create a model for one CLI prompt with the selected model and scoped environment.         |
| [`AgentProvider`](https://github.com/chetmancini/tubeless/blob/main/src/cli/cli-agent-provider.ts#L13)                  | One named CLI model configuration; its factory owns the API, endpoint and authentication. |
| [`CliBooleanParam`](https://github.com/chetmancini/tubeless/blob/main/src/cli/cli-types.ts#L57)                         | Declarative configuration for a boolean command parameter.                                |
| [`CliCheckpointConfig`](https://github.com/chetmancini/tubeless/blob/main/src/cli/cli-types.ts#L216)                    | Checkpoint persistence settings for resumable commands.                                   |
| [`CliCommand`](https://github.com/chetmancini/tubeless/blob/main/src/cli/cli-types.ts#L266)                             | Typed command that can parse, validate, execute, or own a CLI entry point.                |
| [`CliCommandConfig`](https://github.com/chetmancini/tubeless/blob/main/src/cli/cli-types.ts#L235)                       | Declarative configuration consumed by `defineCommand`.                                    |
| [`CliCommandDescriptor`](https://github.com/chetmancini/tubeless/blob/main/src/cli/cli-types.ts#L104)                   | Immutable, presentation-neutral command contract shared by CLI and UI adapters.           |
| [`CliContext`](https://github.com/chetmancini/tubeless/blob/main/src/cli/cli-types.ts#L170)                             | Runtime services and environment passed to a command.                                     |
| [`CliHelpRequested`](https://github.com/chetmancini/tubeless/blob/main/src/cli/cli-types.ts#L207)                       | Control-flow error thrown when command help was requested.                                |
| [`CliNumberParam`](https://github.com/chetmancini/tubeless/blob/main/src/cli/cli-types.ts#L45)                          | Declarative configuration for a numeric command parameter.                                |
| [`CliParam`](https://github.com/chetmancini/tubeless/blob/main/src/cli/cli-types.ts#L76)                                | Any supported declarative command parameter configuration.                                |
| [`CliParameterDescriptor`](https://github.com/chetmancini/tubeless/blob/main/src/cli/cli-types.ts#L82)                  | JSON-safe description of one validated command parameter for non-terminal clients.        |
| [`CliParams`](https://github.com/chetmancini/tubeless/blob/main/src/cli/cli-types.ts#L163)                              | Validated values returned from a command's parameter schema.                              |
| [`CliParamsSchema`](https://github.com/chetmancini/tubeless/blob/main/src/cli/cli-types.ts#L79)                         | Named parameter schema accepted by `defineCommand`.                                       |
| [`CliParamType`](https://github.com/chetmancini/tubeless/blob/main/src/cli/cli-types.ts#L14)                            | Supported value kinds for declarative command parameters.                                 |
| [`CliParseResult`](https://github.com/chetmancini/tubeless/blob/main/src/cli/cli-types.ts#L189)                         | Successful values, help text, or validation errors returned by command parsing.           |
| [`CliPathParam`](https://github.com/chetmancini/tubeless/blob/main/src/cli/cli-types.ts#L64)                            | Declarative configuration for a filesystem path command parameter.                        |
| [`CliStringParam`](https://github.com/chetmancini/tubeless/blob/main/src/cli/cli-types.ts#L35)                          | Declarative configuration for a string command parameter.                                 |
| [`CliValidationError`](https://github.com/chetmancini/tubeless/blob/main/src/cli/cli-types.ts#L195)                     | Error thrown when command-line arguments fail schema validation.                          |
| [`defineCommand`](https://github.com/chetmancini/tubeless/blob/main/src/cli/cli-command.ts#L245)                        | Create a typed command from a declarative parameter schema and run handler.               |
| [`definePipelineCommand`](https://github.com/chetmancini/tubeless/blob/main/src/cli/cli-pipeline-command.ts#L294)       | Turn a pipeline into a CLI; infer domain flags from its Standard JSON Schema input.       |
| [`DefinePipelineCommandConfig`](https://github.com/chetmancini/tubeless/blob/main/src/cli/cli-pipeline-command.ts#L150) | Configuration for a typed pipeline command.                                               |
| [`PipelineCliParseResult`](https://github.com/chetmancini/tubeless/blob/main/src/cli/cli-pipeline-command.ts#L57)       | Parse result returned by commands created with `definePipelineCommand`.                   |
| [`PipelineCliValues`](https://github.com/chetmancini/tubeless/blob/main/src/cli/cli-pipeline-command.ts#L48)            | Validated domain parameters plus the built-in pipeline execution controls.                |
| [`PipelineCommand`](https://github.com/chetmancini/tubeless/blob/main/src/cli/cli-pipeline-command.ts#L63)              | Typed CLI facade over a pipeline with planning and graph helpers.                         |
| [`PipelineCommandHookConfig`](https://github.com/chetmancini/tubeless/blob/main/src/cli/cli-pipeline-command.ts#L103)   | Static or lazily constructed lifecycle hooks for a pipeline command.                      |
| [`PipelineCommandHookContext`](https://github.com/chetmancini/tubeless/blob/main/src/cli/cli-pipeline-command.ts#L94)   | Parsed values and CLI services passed to a pipeline hook factory.                         |
| [`PipelineReporterConfig`](https://github.com/chetmancini/tubeless/blob/main/src/reporter/interactive-reporter.ts#L41)  | Rendering and output settings for automatic, plain, or interactive reporting.             |
| [`PipelineReporterMode`](https://github.com/chetmancini/tubeless/blob/main/src/reporter/interactive-reporter.ts#L23)    | Rendering mode selected for pipeline lifecycle reporting.                                 |
| [`ReporterColorMode`](https://github.com/chetmancini/tubeless/blob/main/src/reporter/reporter.ts#L7)                    | Policy for ANSI color in terminal reporter output.                                        |
| [`ReporterOutput`](https://github.com/chetmancini/tubeless/blob/main/src/reporter/interactive-reporter.ts#L27)          | Writable terminal-like destination used by the interactive reporter.                      |
| [`ReporterSymbolMode`](https://github.com/chetmancini/tubeless/blob/main/src/reporter/reporter.ts#L9)                   | Symbol set used for step lifecycle markers in reporter output.                            |
| [`ReporterTerminalCapabilities`](https://github.com/chetmancini/tubeless/blob/main/src/reporter/reporter.ts#L12)        | Detected or caller-overridden terminal rendering capabilities.                            |

### `tubeless/batch`

| Symbol                                                                                                    | Description                                                                                                                             |
| --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| [`ConcurrentPartialResult`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/batch.ts#L33) | Execution outcome returned by `runConcurrentPartial`, discriminated by `ok`.                                                            |
| [`ConcurrentWorker`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/batch.ts#L12)        | Asynchronous worker invoked for one input item by the concurrency helpers.                                                              |
| [`runBatched`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/batch.ts#L146)             | Run fixed-size input batches with bounded concurrency and input-order results.                                                          |
| [`runBatchedPartial`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/batch.ts#L166)      | Run fixed-size input batches with bounded concurrency, returning complete or partial results discriminated by `ok` instead of throwing. |
| [`runConcurrent`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/batch.ts#L57)           | Run individual items with bounded, lazy scheduling and input-order results.                                                             |
| [`RunConcurrentOptions`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/batch.ts#L4)     | Scheduling and cancellation settings for bounded concurrent work.                                                                       |
| [`runConcurrentPartial`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/batch.ts#L71)    | Return complete or partial results, discriminated by `ok`.                                                                              |

### `tubeless/node`

| Symbol                                                                                                                  | Description                                                                                                                   |
| ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| [`CheckpointStore`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/checkpoint-store.ts#L2)             | Mutable set of completed item keys backed by an explicit JSON flush.                                                          |
| [`createFileStepCache`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/cache-storage.ts#L22)           | Persist timestamped cache entries with atomic replacement in a dedicated directory.                                           |
| [`createWorkerThreadAdapter`](https://github.com/chetmancini/tubeless/blob/main/src/node/worker-thread-adapter.ts#L66)  | Run an explicit module export in a lazily created, reusable Node worker pool.                                                 |
| [`definePaths`](https://github.com/chetmancini/tubeless/blob/main/src/node/paths.ts#L11)                                | Create a factory that resolves a named set of workspace-relative paths.                                                       |
| [`openCheckpoint`](https://github.com/chetmancini/tubeless/blob/main/src/node/checkpoint.ts#L52)                        | Open a JSON checkpoint file, falling back to an empty store when it is absent.                                                |
| [`readJson`](https://github.com/chetmancini/tubeless/blob/main/src/node/file-utils.ts#L14)                              | Read and parse trusted JSON without runtime schema validation.                                                                |
| [`requireEnv`](https://github.com/chetmancini/tubeless/blob/main/src/node/env.ts#L2)                                    | Read a required non-empty environment variable or throw a contextual error.                                                   |
| [`resetDir`](https://github.com/chetmancini/tubeless/blob/main/src/node/file-utils.ts#L19)                              | Remove and recreate a directory for generated output.                                                                         |
| [`v8StepCacheCodec`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/cache-storage.ts#L10)              | Node's structured serialization, including undefined, Maps, Dates, and BigInts.                                               |
| [`vitestCheckReport`](https://github.com/chetmancini/tubeless/blob/main/src/node/vitest-report.ts#L13)                  | Adapt Vitest 5 JSON reporter output, never console text.                                                                      |
| [`VitestReportOptions`](https://github.com/chetmancini/tubeless/blob/main/src/node/vitest-report.ts#L7)                 | Caller supplies actual process observations and invocation identity; no subprocess is launched.                               |
| [`withCheckpointedBatch`](https://github.com/chetmancini/tubeless/blob/main/src/node/checkpoint.ts#L99)                 | Runs `persist()`, and only once it resolves without throwing, records every item in `batch` into `checkpoint` and flushes it. |
| [`WorkerThreadAdapter`](https://github.com/chetmancini/tubeless/blob/main/src/node/worker-thread-adapter.ts#L26)        | Invoke cloneable payloads through a reusable pool of Node worker threads.                                                     |
| [`WorkerThreadAdapterOptions`](https://github.com/chetmancini/tubeless/blob/main/src/node/worker-thread-adapter.ts#L14) | Configure the module export and worker-pool limits for a thread adapter.                                                      |
| [`WorkerThreadContext`](https://github.com/chetmancini/tubeless/blob/main/src/node/worker-thread-protocol.ts#L13)       | Explicit context supplied to the exported worker function; domain input is its first argument.                                |
| [`writeJson`](https://github.com/chetmancini/tubeless/blob/main/src/node/file-utils.ts#L5)                              | Serialize JSON and atomically replace the destination file.                                                                   |

### `tubeless/rate-limit`

| Symbol                                                                                            | Description                                                                             |
| ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| [`RateLimiter`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/rate-limit.ts#L4) | Resolve waits in arrival order, at least one interval apart, with cancellation support. |

### `tubeless/retry`

| Symbol                                                                                                  | Description                                                                     |
| ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| [`DEFAULT_BASE_DELAY_MS`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/retry.ts#L10) | Default `RetryOptions.baseDelayMs` when omitted.                                |
| [`DEFAULT_MAX_ATTEMPTS`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/retry.ts#L8)   | Default `RetryOptions.maxAttempts` when omitted.                                |
| [`RetryAttemptContext`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/retry.ts#L37)   | Metadata supplied to each retry operation attempt.                              |
| [`RetryOperation`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/retry.ts#L47)        | Operation invoked once per retry attempt until it succeeds or the policy stops. |
| [`RetryOptions`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/retry.ts#L13)          | Backoff, cancellation, and retry policy settings for `withRetry`.               |
| [`withRetry`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/retry.ts#L64)             | Retry an asynchronous operation with exponential backoff and optional jitter.   |

### `tubeless/project`

| Symbol                                                                                                              | Description                                                                       |
| ------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| [`CompiledPipelineDocument`](https://github.com/chetmancini/tubeless/blob/main/src/project/project-compiler.ts#L15) | Immutable compiled pipelines and descriptive metadata from a parsed document.     |
| [`compilePipelineDocument`](https://github.com/chetmancini/tubeless/blob/main/src/project/project-compiler.ts#L26)  | Compile parsed YAML or JSON into ordinary pipelines.                              |
| [`defineProject`](https://github.com/chetmancini/tubeless/blob/main/src/project/pipeline-project.ts#L80)            | Register each pipeline once, directly or through its explicit command.            |
| [`PipelineDocumentError`](https://github.com/chetmancini/tubeless/blob/main/src/project/project-document.ts#L78)    | A document shape or reference error; graph errors remain PipelineDefinitionError. |
| [`PipelineDocumentMetadata`](https://github.com/chetmancini/tubeless/blob/main/src/project/project-document.ts#L11) | Optional human-facing document information, never execution policy.               |
| [`PipelineProject`](https://github.com/chetmancini/tubeless/blob/main/src/project/pipeline-project.ts#L61)          | Immutable named pipeline collection, preserving each pipeline's exact type by id. |
| [`ProjectOptions`](https://github.com/chetmancini/tubeless/blob/main/src/project/pipeline-project.ts#L49)           | Optional project presentation, execution directory, and launched-run tracing.     |
| [`ProjectRegistry`](https://github.com/chetmancini/tubeless/blob/main/src/project/project-registry.ts#L79)          | Only explicitly registered functions and schemas can be referenced by a document. |
| [`ProjectTraceContext`](https://github.com/chetmancini/tubeless/blob/main/src/project/pipeline-project.ts#L41)      | Context for one CLI, Studio, or hosted command launch.                            |

### `tubeless/testing`

| Symbol                                                                                                                     | Description                                                                                 |
| -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| [`AgentTestWorkspace`](https://github.com/chetmancini/tubeless/blob/main/src/testing/agent-workspace.ts#L2)                | A disposable Node/Bun workspace whose initial file tree can be checked after a run.         |
| [`AgentTestWorkspaceOptions`](https://github.com/chetmancini/tubeless/blob/main/src/testing/agent-workspace.ts#L11)        | Naming options for a disposable evaluation workspace.                                       |
| [`AgentTranscriptCollector`](https://github.com/chetmancini/tubeless/blob/main/src/testing/agent-transcript.ts#L7)         | A bounded in-memory transcript sink for one evaluation or a small group of runs.            |
| [`AgentTranscriptCollectorOptions`](https://github.com/chetmancini/tubeless/blob/main/src/testing/agent-transcript.ts#L17) | Bounds on retained evaluation evidence.                                                     |
| [`createAgentTestWorkspace`](https://github.com/chetmancini/tubeless/blob/main/src/testing/agent-workspace.ts#L17)         | Create text fixtures in an owned temporary directory.                                       |
| [`createAgentTranscriptCollector`](https://github.com/chetmancini/tubeless/blob/main/src/testing/agent-transcript.ts#L23)  | Collect owned records without loading agent execution or a model provider.                  |
| [`createPipelineTestRuntime`](https://github.com/chetmancini/tubeless/blob/main/src/testing/testing.ts#L156)               | Create a deterministic runtime without installing a test framework or fake-timer package.   |
| [`overrideStep`](https://github.com/chetmancini/tubeless/blob/main/src/testing/testing.ts#L33)                             | Supply a resolved handler output, before the step's outputSchema validation/transformation. |
| [`PipelineTestClock`](https://github.com/chetmancini/tubeless/blob/main/src/testing/testing.ts#L85)                        | Monotonic caller-controlled clock used by a pipeline test runtime.                          |
| [`PipelineTestLogEntry`](https://github.com/chetmancini/tubeless/blob/main/src/testing/testing.ts#L78)                     | One silent logger call captured by a pipeline test runtime.                                 |
| [`PipelineTestLogLevel`](https://github.com/chetmancini/tubeless/blob/main/src/testing/testing.ts#L75)                     | Log levels captured by a pipeline test runtime.                                             |
| [`PipelineTestOverride`](https://github.com/chetmancini/tubeless/blob/main/src/testing/testing.ts#L28)                     | A typed step/value pair created by overrideStep; only accepted by test runs.                |
| [`PipelineTestRunControls`](https://github.com/chetmancini/tubeless/blob/main/src/testing/testing.ts#L41)                  | Test-only controls.                                                                         |
| [`PipelineTestRuntime`](https://github.com/chetmancini/tubeless/blob/main/src/testing/testing.ts#L109)                     | Framework-neutral runtime, observations, and typed execution helpers for pipeline tests.    |
| [`PipelineTestRuntimeOptions`](https://github.com/chetmancini/tubeless/blob/main/src/testing/testing.ts#L99)               | Clock, directory, and sleep overrides for a pipeline test runtime.                          |
| [`PipelineTestSleep`](https://github.com/chetmancini/tubeless/blob/main/src/testing/testing.ts#L92)                        | Optional replacement for the default immediate, clock-advancing test sleep.                 |

### `tubeless/tracing`

| Symbol                                                                                                                   | Description                                                              |
| ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| [`composeTraceExporters`](https://github.com/chetmancini/tubeless/blob/main/src/tracing/tracing.ts#L16)                  | Fan one trace stream out to multiple exporters.                          |
| [`PipelineTraceEvent`](https://github.com/chetmancini/tubeless/blob/main/src/tracing/tracing-contracts.ts#L4)            | A versioned lifecycle record with an event-specific, structured payload. |
| [`PipelineTraceExporter`](https://github.com/chetmancini/tubeless/blob/main/src/tracing/tracing-contracts.ts#L7)         | Asynchronous boundary for trace destinations.                            |
| [`PipelineTraceExporterOptions`](https://github.com/chetmancini/tubeless/blob/main/src/tracing/tracing-contracts.ts#L13) | Application-owned destinations created once for each launched command.   |

### `tubeless/agent/openai`

| Symbol                                                                                            | Description                                                                                   |
| ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| [`openaiModel`](https://github.com/chetmancini/tubeless/blob/main/src/agent/openai.ts#L68)        | Create a dependency-free OpenAI Responses model with native history and automatic compaction. |
| [`OpenAIModelOptions`](https://github.com/chetmancini/tubeless/blob/main/src/agent/openai.ts#L27) | Responses transport settings; credentials are resolved only when a decision executes.         |

### `tubeless/agent/mcp`

| Symbol                                                                                            | Description                                                                                    |
| ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| [`connectMcpServers`](https://github.com/chetmancini/tubeless/blob/main/src/agent/mcp.ts#L181)    | Connect MCP servers and expose their tools to an agent, named `<server>__<tool>`.              |
| [`McpHttpOptions`](https://github.com/chetmancini/tubeless/blob/main/src/agent/mcp-http.ts#L13)   | A remote server reached over Streamable HTTP.                                                  |
| [`McpServer`](https://github.com/chetmancini/tubeless/blob/main/src/agent/mcp.ts#L23)             | A Streamable HTTP endpoint (`url`) or a local stdio command (`command`).                       |
| [`McpServers`](https://github.com/chetmancini/tubeless/blob/main/src/agent/mcp.ts#L30)            | Connected servers whose tools are named `<server>__<tool>`; close them after the agent's runs. |
| [`McpStdioOptions`](https://github.com/chetmancini/tubeless/blob/main/src/agent/mcp-stdio.ts#L10) | A local server process speaking JSON-RPC over stdin and stdout.                                |
| [`McpTool`](https://github.com/chetmancini/tubeless/blob/main/src/agent/mcp.ts#L27)               | A tool discovered on an MCP server, called with its validated JSON arguments.                  |
| [`McpToolResult`](https://github.com/chetmancini/tubeless/blob/main/src/agent/mcp-schema.ts#L244) | Content and optional structured data returned by an MCP tool call.                             |

### `tubeless/agent/anthropic`

| Symbol                                                                                                  | Description                                                                                     |
| ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| [`anthropicModel`](https://github.com/chetmancini/tubeless/blob/main/src/agent/anthropic.ts#L92)        | Create a dependency-free Anthropic Messages model with native history and on-demand compaction. |
| [`AnthropicModelOptions`](https://github.com/chetmancini/tubeless/blob/main/src/agent/anthropic.ts#L37) | Messages API transport settings; credentials are resolved only when a decision executes.        |

### `tubeless/cloudflare`

| Symbol                                                                                                                                   | Description                                                                                     |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| [`CloudflareApp`](https://github.com/chetmancini/tubeless/blob/main/src/cloudflare/cloudflare.ts#L118)                                   | Worker handler and Durable Object classes that a Worker entry exports.                          |
| [`CloudflareAppOptions`](https://github.com/chetmancini/tubeless/blob/main/src/cloudflare/cloudflare.ts#L83)                             | Configure deployment identity, application tracing and the cooperative run deadline.            |
| [`CloudflareDurableObjectClass`](https://github.com/chetmancini/tubeless/blob/main/src/cloudflare/cloudflare.ts#L112)                    | Durable Object class to export from the Worker entry under its binding's export name.           |
| [`CloudflareExecutionStatus`](https://github.com/chetmancini/tubeless/blob/main/src/hosting/execution-status.ts#L37)                     | Durable status of one hosted execution, independent of its runtime run ID.                      |
| [`CloudflareLaunchActor`](https://github.com/chetmancini/tubeless/blob/main/src/studio/shared/launch-metadata.ts#L27)                    | User or service identity verified by the host or supplied by trusted application code.          |
| [`CloudflareLaunchOptions`](https://github.com/chetmancini/tubeless/blob/main/src/cloudflare/cloudflare.ts#L74)                          | Reuse the same key for every delivery of one logical submission.                                |
| [`CloudflareLaunchResult`](https://github.com/chetmancini/tubeless/blob/main/src/hosting/launch-admission.ts#L21)                        | Admission is distinct from execution start and successful pipeline completion.                  |
| [`CloudflareLaunchStatus`](https://github.com/chetmancini/tubeless/blob/main/src/hosting/launch-admission.ts#L41)                        | Current launch bookkeeping; inspect the linked run for its pipeline outcome.                    |
| [`CloudflareLaunchTrigger`](https://github.com/chetmancini/tubeless/blob/main/src/studio/shared/launch-metadata.ts#L44)                  | Origin of a deliberate launch submission.                                                       |
| [`CloudflareLaunchValues`](https://github.com/chetmancini/tubeless/blob/main/src/hosting/launch-admission.ts#L18)                        | Structured command parameters, including built-in execution controls.                           |
| [`CloudflareTraceContext`](https://github.com/chetmancini/tubeless/blob/main/src/cloudflare/cloudflare.ts#L69)                           | Context for one admitted Cloudflare launch, including this Durable Object's bindings.           |
| [`CloudflareTranscriptIngest`](https://github.com/chetmancini/tubeless/blob/main/src/cloudflare/cloudflare-transcript.ts#L9)             | Trusted Studio Durable Object capability; keep this binding on the server.                      |
| [`CloudflareWorker`](https://github.com/chetmancini/tubeless/blob/main/src/cloudflare/cloudflare.ts#L107)                                | Worker module handler to use as the Worker entry's default export.                              |
| [`createCloudflareAgentTranscriptWriter`](https://github.com/chetmancini/tubeless/blob/main/src/cloudflare/cloudflare-transcript.ts#L15) | An explicit agent sink.                                                                         |
| [`createCloudflareApp`](https://github.com/chetmancini/tubeless/blob/main/src/cloudflare/cloudflare.ts#L178)                             | Compose a single-tenant Tubeless deployment for a Worker with two SQLite Durable Objects.       |
| [`createR2CacheStore`](https://github.com/chetmancini/tubeless/blob/main/src/cloudflare/cloudflare-cache.ts#L25)                         | Step cache entries in R2.                                                                       |
| [`createWorkerLoaderCodemodeExecutor`](https://github.com/chetmancini/tubeless/blob/main/src/cloudflare/cloudflare-codemode.ts#L105)     | Run each code-mode script in a fresh Cloudflare Dynamic Worker from a `worker_loaders` binding. |
| [`jsonCacheCodec`](https://github.com/chetmancini/tubeless/blob/main/src/cloudflare/cloudflare-cache.ts#L51)                             | Lossless JSON codec for Workers, where the default V8 codec is unavailable.                     |
| [`R2BucketLike`](https://github.com/chetmancini/tubeless/blob/main/src/cloudflare/cloudflare-cache.ts#L12)                               | Structural subset of an R2 bucket binding that the cache store uses.                            |
| [`R2ObjectLike`](https://github.com/chetmancini/tubeless/blob/main/src/cloudflare/cloudflare-cache.ts#L5)                                | Structural subset of an R2 object body that the cache store reads.                              |
| [`WorkerLoaderCodemodeOptions`](https://github.com/chetmancini/tubeless/blob/main/src/cloudflare/cloudflare-codemode.ts#L22)             | Set the CPU budget and compatibility date for code-mode Dynamic Workers.                        |
| [`WorkerLoaderLike`](https://github.com/chetmancini/tubeless/blob/main/src/cloudflare/cloudflare-codemode.ts#L11)                        | The `worker_loaders` binding's `load` method, as used by the code-mode executor.                |

### `tubeless/cloudflare/cache`

| Symbol                                                                                                           | Description                                                                 |
| ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| [`createR2CacheStore`](https://github.com/chetmancini/tubeless/blob/main/src/cloudflare/cloudflare-cache.ts#L25) | Step cache entries in R2.                                                   |
| [`jsonCacheCodec`](https://github.com/chetmancini/tubeless/blob/main/src/cloudflare/cloudflare-cache.ts#L51)     | Lossless JSON codec for Workers, where the default V8 codec is unavailable. |
| [`R2BucketLike`](https://github.com/chetmancini/tubeless/blob/main/src/cloudflare/cloudflare-cache.ts#L12)       | Structural subset of an R2 bucket binding that the cache store uses.        |
| [`R2ObjectLike`](https://github.com/chetmancini/tubeless/blob/main/src/cloudflare/cloudflare-cache.ts#L5)        | Structural subset of an R2 object body that the cache store reads.          |

### `tubeless/cloudflare/transcript`

| Symbol                                                                                                                                   | Description                                                                |
| ---------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| [`CloudflareTranscriptIngest`](https://github.com/chetmancini/tubeless/blob/main/src/cloudflare/cloudflare-transcript.ts#L9)             | Trusted Studio Durable Object capability; keep this binding on the server. |
| [`createCloudflareAgentTranscriptWriter`](https://github.com/chetmancini/tubeless/blob/main/src/cloudflare/cloudflare-transcript.ts#L15) | An explicit agent sink.                                                    |

### `tubeless/check-report`

| Symbol                                                                                                                     | Description                                                                                   |
| -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| [`cargoTestCheckReport`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/check-report/cargo-test.ts#L18)   | Normalize Cargo JSON build messages and nightly libtest JSON test events.                     |
| [`CHECK_REPORT_LIMITS`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/check-report/contract.ts#L2)       | Portable, untrusted check observations.                                                       |
| [`CheckFailure`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/check-report/contract.ts#L49)             | One bounded runner failure; absent location or stack means unavailable.                       |
| [`CheckProcessOutcome`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/check-report/contract.ts#L32)      | Native outcome observed by the caller, independent of claimed test results.                   |
| [`CheckReport`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/check-report/contract.ts#L78)              | Version 1 describes one invocation, not whole-repository coverage.                            |
| [`checkReportCompleteness`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/check-report/contract.ts#L104) | Conservatively derive completeness; a declared incomplete report is never upgraded.           |
| [`CheckReportOptions`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/check-report/normalize.ts#L15)      | Observations supplied by the caller.                                                          |
| [`CheckReportResult`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/check-report/contract.ts#L99)        | Missing is distinct from invalid data; incomplete/truncated are valid report properties.      |
| [`CheckTest`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/check-report/contract.ts#L64)                | Identity is [file or runner scope, suite ancestry, title, duplicate ordinal] encoded as JSON. |
| [`CheckToolName`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/check-report/contract.ts#L25)            | Tool that produced the captured output.                                                       |
| [`decodeCheckReportResult`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/check-report/contract.ts#L118) | Decode a service report envelope once, discarding fields outside its state variant.           |
| [`eslintCheckReport`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/check-report/diagnostics.ts#L34)     | Normalize ESLint --format json output.                                                        |
| [`goTestCheckReport`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/check-report/go-test.ts#L39)         | Normalize the interleaved test and build events from go test -json.                           |
| [`jestCheckReport`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/check-report/jest-json.ts#L100)        | Normalize Jest's CLI JSON results.                                                            |
| [`nodeTestCheckReport`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/check-report/node-test.ts#L21)     | Normalize newline-delimited Node TestsStream events with serialized Error details.            |
| [`oxlintCheckReport`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/check-report/diagnostics.ts#L64)     | Normalize Oxlint --format json output.                                                        |
| [`projectStructuredErrors`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/structured-error.ts#L145)      | Apply the same error-list projection at every execution and retrieval boundary.               |
| [`pytestCheckReport`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/check-report/pytest.ts#L58)          | Normalize the pytest-json-report plugin's session JSON.                                       |
| [`readCheckReport`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/check-report/contract.ts#L210)         | Decode bounded JSON, selecting known fields and rejecting unsupported schemas.                |
| [`STRUCTURED_ERROR_LIMITS`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/structured-error.ts#L2)        | Encoded error and collection bounds shared by producers, services and clients.                |
| [`structuredError`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/structured-error.ts#L39)               | Select existing framework error fields and enforce the final serialized byte bound.           |
| [`StructuredError`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/structured-error.ts#L5)                | Bounded projection of the existing OSS PipelineError, including legacy message-only errors.   |
| [`StructuredErrors`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/structured-error.ts#L139)             | Bounded run-level error observations; omissions include invalid or unretained entries.        |
| [`tscCheckReport`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/check-report/diagnostics.ts#L5)         | Normalize the English diagnostics emitted by tsc --pretty false.                              |
| [`vitestCheckReport`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/check-report/jest-json.ts#L88)       | Normalize the Vitest 5 JSON reporter.                                                         |

### `tubeless/check-plan`

| Symbol                                                                                                                                      | Description                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| [`bisectNodeCheckCommits`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/node-check/bisect.ts#L22)                        | Bisect an oldest-to-newest commit chain with one monotonic pass-to-fail transition.                  |
| [`decodeNodeCheckFileInventory`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/node-check/files.ts#L128)                  | Validate a complete v1 inventory, preserving source provenance and canonicalizing file order.        |
| [`decodeNodeCheckFileRequest`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/node-check/files.ts#L91)                     | Validate and canonicalize a v1 request without reading or executing source.                          |
| [`decodeNodeCheckPartitionPlan`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/node-check/partition-plan.ts#L329)         | Verify a partition envelope, bindings, exact cohort coverage and canonical assignment.               |
| [`decodeNodeCheckPlan`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/node-check/plan.ts#L290)                            | Decode the bounded command contract directly; arbitrary argv and execution kinds are rejected.       |
| [`DetectedNodeCheckCommand`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/node-check/detect.ts#L56)                      | A suggested command and the project evidence used to select it.                                      |
| [`DetectedNodeCheckPlan`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/node-check/detect.ts#L65)                         | A portable JavaScript check suggestion derived from package metadata.                                |
| [`detectNodeCheckPlan`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/node-check/detect.ts#L158)                          | Infer a plan without I/O, module evaluation, or a tubeless.check.json file.                          |
| [`digestNodeCheckFileInventory`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/node-check/files.ts#L121)                  | Identify a complete inventory and its recorded context.                                              |
| [`digestNodeCheckFileRequest`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/node-check/files.ts#L113)                    | Bind the canonical request to a v1 plan digest using the same JSON and SHA-256 encoding as the plan. |
| [`digestNodeCheckPartitionPlan`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/node-check/partition-plan.ts#L401)         | SHA-256/base64url of the validated canonical partition envelope.                                     |
| [`digestNodeCheckPartitionTimingContext`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/node-check/partition-plan.ts#L97) | Hash a verified timing context together with the complete canonical inventory identity.              |
| [`filterNodeCheckQuarantine`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/node-check/quarantine.ts#L35)                 | Apply a caller-owned exact-path quarantine list to a request and report the exclusions.              |
| [`isNodeCheckReportPath`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/node-check/data.ts#L33)                           | Report files are confined to one dedicated directory.                                                |
| [`NODE_CHECK_FILE_LIMITS`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/node-check/files.ts#L48)                         | Maximum number of file identities, UTF-8 bytes per path, and UTF-8 bytes per JSON list.              |
| [`NODE_CHECK_PARTITION_LIMITS`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/node-check/partition-plan.ts#L56)           | Logical limits for partition planning, independent of any transport's smaller limits.                |
| [`NodeCheckAffectedInputs`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/node-check/affected.ts#L11)                     | Repository paths from a diff and the forward graph from file to direct dependencies.                 |
| [`NodeCheckBisectResult`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/node-check/bisect.ts#L15)                         | The bisect boundary and the order of observed probes.                                                |
| [`NodeCheckBisectRunner`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/node-check/bisect.ts#L7)                          | Execute the same regression predicate against a full Git commit ID.                                  |
| [`NodeCheckBisectVerdict`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/node-check/bisect.ts#L4)                         | One verified predicate result for an exact commit, or an unavailable verdict.                        |
| [`NodeCheckCommand`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/node-check/plan.ts#L31)                                | One resolved native command, with metadata appropriate to its execution kind.                        |
| [`NodeCheckConfig`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/node-check/plan.ts#L14)                                 | Portable, deliberately restricted Node 24 / Bun 1.4.4 check recipe.                                  |
| [`NodeCheckDetectionInput`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/node-check/detect.ts#L50)                       | Decoded package metadata and repository-relative names of regular root files.                        |
| [`NodeCheckFileCompletion`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/node-check/files.ts#L41)                        | One Vitest module completion.                                                                        |
| [`NodeCheckFileInventory`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/node-check/files.ts#L28)                         | Complete configured specifications for one Vitest step.                                              |
| [`NodeCheckFileRequest`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/node-check/files.ts#L11)                           | Exact file selectors for one configured Vitest step.                                                 |
| [`NodeCheckFlakeResult`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/node-check/flake.ts#L15)                           | File-level outcomes and the exact observations used to classify them.                                |
| [`NodeCheckPartitionEvidence`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/node-check/partition-coverage.ts#L13)        | One partition's launcher-observed native outcome and independent guest file completions.             |
| [`NodeCheckPartitionPlan`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/node-check/partition-plan.ts#L45)                | Canonical assignment for an explicit Vitest file cohort and complete inventory.                      |
| [`NodeCheckPartitionTimingContext`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/node-check/partition-plan.ts#L17)       | Producer-verified digests of source, effective configuration and execution environment.              |
| [`NodeCheckPartitionTimingObservation`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/node-check/partition-plan.ts#L24)   | One historical file measurement with explicit eligibility, metric and provenance.                    |
| [`NodeCheckPlan`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/node-check/plan.ts#L41)                                   | All commands, dependency edges and script bodies are part of admission identity.                     |
| [`NodeCheckRetryRunner`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/node-check/flake.ts#L9)                            | Run exactly the requested files and return verified completions, or null for an inconclusive run.    |
| [`planNodeCheckPartitions`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/node-check/partition-plan.ts#L269)              | Plan a deterministic versioned assignment without accessing the filesystem or executing tests.       |
| [`resolveNodeCheckPlan`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/node-check/plan.ts#L199)                           | Resolve data only.                                                                                   |
| [`retryNodeCheckFiles`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/node-check/flake.ts#L27)                            | Retry only verified failures, classifying a failure followed by a pass as a flake.                   |
| [`selectAffectedNodeCheckFiles`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/node-check/affected.ts#L19)                | Walk reverse dependencies.                                                                           |
| [`verifyNodeCheckPartitionCoverage`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/node-check/partition-coverage.ts#L34)  | Verify complete, disjoint, native-success evidence for every assigned file after exclusions.         |

### `tubeless/reproduction-manifest`

| Symbol                                                                                                                           | Description                                                                                   |
| -------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| [`decodeReproductionManifest`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/reproduction-manifest.ts#L63)     | Validate a JSON value, normalize its plan and verify the retained digest.                     |
| [`digestNodeCheckPlan`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/reproduction-manifest.ts#L58)            | SHA-256/base64url of UTF-8 JSON with recursively sorted object keys and original array order. |
| [`parseReproductionManifest`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/reproduction-manifest.ts#L127)     | Parse bounded UTF-8 JSON and validate it without fetching or executing source.                |
| [`REPRODUCTION_MANIFEST_MAX_BYTES`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/reproduction-manifest.ts#L6) | Maximum UTF-8 size of the complete reproduction manifest.                                     |
| [`ReproductionManifest`](https://github.com/chetmancini/tubeless/blob/main/src/utilities/reproduction-manifest.ts#L9)            | Retained facts for one secretless Cloud node-check-v1 run.                                    |

### `tubeless/node/check`

| Symbol                                                                                                                  | Description                                                                                            |
| ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| [`createCloudNodeCheckBisectRunner`](https://github.com/chetmancini/tubeless/blob/main/src/check/bisect-runners.ts#L80) | Run a Cloud pipeline pinned to the probe commit.                                                       |
| [`createLocalNodeCheckBisectRunner`](https://github.com/chetmancini/tubeless/blob/main/src/check/bisect-runners.ts#L24) | Run a trusted predicate in a fresh checkout per probe.                                                 |
| [`NodeCheckExecution`](https://github.com/chetmancini/tubeless/blob/main/src/check/node-check.ts#L66)                   | Original pipeline result, independent native outcomes and collected test-report envelopes.             |
| [`NodeCheckFileExecution`](https://github.com/chetmancini/tubeless/blob/main/src/check/node-check.ts#L47)               | A file-aware result.                                                                                   |
| [`NodeCheckPartitionExecution`](https://github.com/chetmancini/tubeless/blob/main/src/check/node-check.ts#L189)         | One graph run with independent partition evidence and diagnostic reports for the selected Vitest step. |
| [`readDetectedNodeCheckPlan`](https://github.com/chetmancini/tubeless/blob/main/src/check/node-check.ts#L81)            | Inspect package.json and regular root filenames without launching any project commands.                |
| [`readNodeCheckBisectCommits`](https://github.com/chetmancini/tubeless/blob/main/src/check/git.ts#L93)                  | Read an inclusive, oldest-first range on the bad commit's first-parent chain.                          |
| [`readNodeCheckGitDiff`](https://github.com/chetmancini/tubeless/blob/main/src/check/git.ts#L61)                        | Read repository-relative changes between two commits, including both sides of renames.                 |
| [`readNodeCheckPlan`](https://github.com/chetmancini/tubeless/blob/main/src/check/node-check.ts#L94)                    | Load only JSON and a committed Bun text lock.                                                          |
| [`runNodeCheck`](https://github.com/chetmancini/tubeless/blob/main/src/check/node-check.ts#L132)                        | Execute an admitted plan with the ordinary Tubeless scheduler.                                         |
| [`runNodeCheckFiles`](https://github.com/chetmancini/tubeless/blob/main/src/check/node-check.ts#L144)                   | Explicitly authorize local discovery or file-aware execution for one admitted Vitest step.             |
| [`runNodeCheckPartitions`](https://github.com/chetmancini/tubeless/blob/main/src/check/node-check.ts#L206)              | Execute a validated file partition plan locally, one partition process at a time in one check graph.   |
