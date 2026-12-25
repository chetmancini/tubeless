import { createSteps, definePipeline } from "../core/pipeline.js";
import { STEP_AGENT } from "../core/pipeline-step-metadata.js";
import type {
  Pipeline,
  PipelineDefinitionSnapshot,
  StandardSchemaV1,
} from "../core/pipeline-types.js";
import type { AnyStep } from "../core/pipeline-steps.js";
import { agentError } from "./agent-errors.js";
import { isAgentToolName } from "./agent-values.js";
import { checkSchema, descriptorFingerprint, jsonDescriptor } from "./agent-state.js";
import { compileTool, type CompiledTool } from "./tools.js";
import type { AgentModel } from "./model-types.js";
import { isExclusiveBackgroundCommandTool } from "./background/tools.js";
import { CODEMODE_TOOL, compileCodemodeTool } from "./codemode.js";
import { defaultTools } from "./default-tools.js";
import { DEFAULT_AGENT_TOOL_NAMES, isDefaultAgentToolSelection } from "./default-tool-names.js";
import { resolvedLimits, agentScope } from "./execution-scope.js";
import { createAgentTurn, type TurnState } from "./turn.js";
import { initialAgentExecution, runAgentInvocation } from "./invocation.js";
import { markAgent } from "./agent-identity.js";
import { transcriptSettings } from "./transcript.js";
import type {
  AgentDefinition,
  AgentDecisionContext,
  AgentState,
  Awaitable,
  CodemodeSetting,
  DefaultAgentToolName,
  Input,
  Output,
  Tools,
} from "./agent-types.js";

export type RuntimeAgentDefinition<
  Id extends string,
  Options extends StandardSchemaV1<object, object>,
  Result extends StandardSchemaV1,
  State,
  Registry extends Tools,
  Codemode extends CodemodeSetting = CodemodeSetting,
  Defaults extends DefaultAgentToolName = DefaultAgentToolName,
> = Omit<
  AgentDefinition<Id, Options, Result, State, Registry, Codemode, Defaults>,
  "decide" | "dryRun"
> & {
  readonly source: "model" | "script";
  readonly checkDescriptors?: AgentModel["checkDescriptors"];
  /** Restore a model session from an acknowledged finish snapshot without another decision. */
  readonly onCompletedReplay?: (state: AgentState<State>) => void;
  decide(
    state: AgentState<State>,
    context: AgentDecisionContext<Output<Options>>
  ): Awaitable<{
    decision: unknown;
    state: State | AgentState<State>;
  }>;
  dryRun?(
    state: AgentState<State>,
    context: AgentDecisionContext<Output<Options>>
  ): Awaitable<{
    decision: unknown;
    state: State | AgentState<State>;
  }>;
};

function validCodemode(setting: unknown): boolean {
  if (setting === undefined || typeof setting === "boolean") return true;
  if (setting === null || typeof setting !== "object" || Array.isArray(setting)) return false;
  const { executor, ...rest } = setting as { executor?: { execute?: unknown } };
  return (
    Object.keys(rest).length === 0 &&
    (executor === undefined ||
      (executor !== null && typeof executor === "object" && typeof executor.execute === "function"))
  );
}

export function compileAgent<
  const Id extends string,
  const Options extends StandardSchemaV1<object, object>,
  const Result extends StandardSchemaV1,
  State,
  const Registry extends Tools = {},
  const Codemode extends CodemodeSetting = false,
  const Defaults extends DefaultAgentToolName = DefaultAgentToolName,
>(
  definition: RuntimeAgentDefinition<Id, Options, Result, State, Registry, Codemode, Defaults>
): Pipeline<Input<Options>, Output<Result>, "agent", "agent", Id> & {
  readonly optionsSchema: Options;
  readonly definition: PipelineDefinitionSnapshot;
} {
  const config = { ...definition, transcript: transcriptSettings(definition.transcript) };
  if (
    config.durability &&
    (typeof config.implementationVersion !== "string" || !config.implementationVersion.trim())
  )
    throw agentError(
      "TUBELESS_AGENT_INVALID_DEFINITION",
      "Durable agents require an explicit implementationVersion"
    );
  checkSchema(config.inputSchema, "Agent input");
  if (
    typeof config.initialState !== "function" ||
    typeof config.decide !== "function" ||
    (config.reduce !== undefined && typeof config.reduce !== "function") ||
    !validCodemode(config.codemode) ||
    (config.dryRun !== undefined && typeof config.dryRun !== "function")
  )
    throw agentError(
      "TUBELESS_AGENT_INVALID_DEFINITION",
      "Agent requires initialState and decide callbacks, callable reduce/dryRun, and codemode as a boolean or { executor } when supplied"
    );
  const limits = resolvedLimits(config.limits);
  const resultJsonSchema = jsonDescriptor(
    config.resultSchema,
    config.resultJsonSchema,
    "Agent result"
  );
  const selected = config.defaultTools ?? DEFAULT_AGENT_TOOL_NAMES;
  if (!isDefaultAgentToolSelection(selected))
    throw agentError(
      "TUBELESS_AGENT_INVALID_DEFINITION",
      `defaultTools must list standard tools: ${DEFAULT_AGENT_TOOL_NAMES.join(", ")}`
    );
  const standard = Object.fromEntries(selected.map((name) => [name, defaultTools[name]]));
  const entries = Object.entries({ ...standard, ...config.tools }).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0
  );
  if (entries.length > 4096)
    throw agentError(
      "TUBELESS_AGENT_INVALID_DEFINITION",
      "Agent capability inventory exceeds 4096 tools"
    );
  const exclusive = new Set<CompiledTool>();
  const tools = new Map(
    entries.map(([name, tool]) => {
      if (!isAgentToolName(name))
        throw agentError("TUBELESS_AGENT_INVALID_DEFINITION", `Invalid tool name: ${name}`);
      const compiled = compileTool(config.id, name, tool);
      // Scheduling belongs to the built-in capability, even if a custom tool shares its name.
      if (
        config.source === "model" &&
        (tool === defaultTools.write ||
          tool === defaultTools.edit ||
          tool === defaultTools.bash ||
          isExclusiveBackgroundCommandTool(tool))
      )
        exclusive.add(compiled);
      return [name, compiled];
    })
  );
  if (config.codemode && tools.size === 0)
    throw agentError(
      "TUBELESS_AGENT_INVALID_DEFINITION",
      "Code mode needs at least one tool for scripts to call; remove codemode or grant tools"
    );
  const registry: ReadonlyMap<string, CompiledTool> = config.codemode
    ? new Map([
        [
          CODEMODE_TOOL,
          compileCodemodeTool(
            config.id,
            tools,
            typeof config.codemode === "object" ? config.codemode.executor : undefined
          ),
        ],
      ])
    : tools;
  const capabilities = Object.freeze(
    [...registry.values()].map(({ name, description, inputJsonSchema }) =>
      Object.freeze({ name, description, inputJsonSchema })
    )
  );
  if (config.checkDescriptors) {
    try {
      config.checkDescriptors({ capabilities, resultJsonSchema });
    } catch (cause) {
      throw agentError(
        "TUBELESS_AGENT_INVALID_DEFINITION",
        `Agent ${config.id} cannot use its model: ${cause instanceof Error ? cause.message : String(cause)}`,
        cause
      );
    }
  }
  const turn = createAgentTurn(
    config,
    registry,
    limits,
    { capabilities, resultJsonSchema },
    exclusive
  );
  const { iteratePipeline } = createSteps(config.inputSchema);
  const agent = iteratePipeline("agent", {
    name: "Agent",
    pipeline: turn,
    maxIterations: limits.maxTurns,
    dryRun: config.dryRun ? undefined : "skip",
    initialState: (_inputs, context): TurnState<State> => {
      const scope = agentScope(context)!;
      return initialAgentExecution(
        () => config.initialState(context.options),
        scope.journal?.agent(scope.agentKey)?.execution
      );
    },
    mapOptions: (execution, _inputs, context) => ({
      execution,
      options: context.options,
      agentRunId: context.runId,
    }),
    transition: (result) => result,
  });
  const compiledAgent: AnyStep<Output<Options>> = agent;
  const run = compiledAgent.run;
  compiledAgent.run = (inputs, context) =>
    runAgentInvocation(
      { ...config, limits, resolveCwd: config.source === "model", definition: pipeline.definition },
      context,
      (scoped) => run(inputs, scoped)
    );
  Object.defineProperty(agent, STEP_AGENT, {
    value: Object.freeze({
      limits,
      resultSchemaFingerprint: descriptorFingerprint(resultJsonSchema),
      capabilities: Object.freeze(
        [...registry.values()].map((tool) =>
          Object.freeze({
            name: tool.name,
            description: tool.description,
            inputSchemaFingerprint: descriptorFingerprint(tool.inputJsonSchema),
            identity: tool.pipeline.definition.identity,
          })
        )
      ),
    }),
  });
  const pipeline = definePipeline({
    id: config.id,
    name: config.name,
    description: config.description,
    implementationVersion: config.implementationVersion,
    steps: [compiledAgent],
    finalize: compiledAgent,
  });
  markAgent(pipeline);
  // SAFETY: the sole iteration step inherits Options, publishes the once-validated Result,
  // and is the only target. This restores deferred generic inference at the factory boundary.
  return pipeline as unknown as Pipeline<Input<Options>, Output<Result>, "agent", "agent", Id> & {
    readonly optionsSchema: Options;
    readonly definition: PipelineDefinitionSnapshot;
  };
}
