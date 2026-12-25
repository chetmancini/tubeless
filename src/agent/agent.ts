import type { StandardSchemaV1 } from "../core/pipeline-types.js";
import type {
  AgentDefinition,
  CodemodeSetting,
  DefaultAgentToolName,
  Tools,
} from "./agent-types.js";
import { agentError } from "./agent-errors.js";
import { compileAgent } from "./compile-agent.js";

export { pipelineTool } from "./pipeline-tool.js";
export { defineTool } from "./tools.js";
export { ToolError } from "./tool-error.js";
export { backgroundCommandTools, type BackgroundCommandTools } from "./background/tools.js";
export type { DefaultAgentTools } from "./default-tools.js";
export type {
  AgentCall,
  AgentDecision,
  AgentDecisionContext,
  AgentLimits,
  AgentOutcome,
  AgentState,
  AgentTool,
  AgentToolContext,
  CodemodeOptions,
  CodemodeResult,
  CodemodeSetting,
  DefaultAgentToolName,
} from "./agent-types.js";
export type {
  CodemodeExecution,
  CodemodeExecutionResult,
  CodemodeExecutor,
  CodemodeReply,
} from "./codemode-executor.js";

export type {
  AgentBackgroundCommandCancelInput,
  AgentBackgroundCommandResult,
  AgentBackgroundCommands,
  AgentBackgroundCommandStartInput,
  AgentBackgroundCommandStatus,
  AgentBackgroundCommandWaitInput,
  AgentEnvironment,
  AgentEnvironmentContext,
  AgentEnvironmentProvider,
  AgentProjectInstruction,
} from "./environment.js";

export { createMemoryAgentCheckpointStore } from "./memory-checkpoint-store.js";
export { plainAgentCheckpointCodec } from "./checkpoint-codec.js";
export type {
  AgentCheckpointLease,
  AgentCheckpointStore,
  AgentCheckpointCodec,
  AgentDurability,
  AgentExecutionIdentity,
} from "./checkpoint-types.js";

export type { AgentTextEvent, AgentTextSink } from "./text-stream.js";

export { defineAgent } from "./model-agent.js";
export { createAgentSession, type AgentSession } from "./agent-session.js";
export type {
  AgentTranscriptEvent,
  AgentTranscriptOptions,
  AgentTranscriptRecord,
} from "./transcript.js";
export type {
  AgentModel,
  AgentModelDescriptors,
  AgentModelRequest,
  AgentModelResponse,
} from "./model-types.js";

/** Build a bounded in-process agent as an ordinary pipeline with one target, agent. */
export function defineAgentLoop<
  const Id extends string,
  const Options extends StandardSchemaV1<object, object>,
  const Result extends StandardSchemaV1,
  State,
  const Registry extends Tools = {},
  const Codemode extends CodemodeSetting = false,
  const Defaults extends DefaultAgentToolName = DefaultAgentToolName,
>(definition: AgentDefinition<Id, Options, Result, State, Registry, Codemode, Defaults>) {
  const { decide, dryRun } = definition;
  if (typeof decide !== "function" || (dryRun !== undefined && typeof dryRun !== "function"))
    throw agentError(
      "TUBELESS_AGENT_INVALID_DEFINITION",
      "Agent requires callable decide/dryRun callbacks"
    );
  return compileAgent<Id, Options, Result, State, Registry, Codemode, Defaults>({
    ...definition,
    source: "script",
    decide: async (state, context) => ({ decision: await decide(state, context), state }),
    dryRun:
      dryRun && (async (state, context) => ({ decision: await dryRun(state, context), state })),
  });
}
