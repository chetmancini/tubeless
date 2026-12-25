import { compilePipelineTool } from "./pipeline-tool.js";
import { createSteps, definePipeline } from "../core/pipeline.js";
import type {
  Pipeline,
  PipelineDefinitionSnapshot,
  PipelineStepContext,
  StandardSchemaV1,
} from "../core/pipeline-types.js";
import { agentError } from "./agent-errors.js";
import { isToolReplayPolicy } from "./agent-values.js";
import { checkDescription, checkSchema, jsonDescriptor, ownState } from "./agent-state.js";
import { agentScope } from "./execution-scope.js";
import { startToolActivity, type ToolActivity, type ToolActivityFormat } from "./tool-progress.js";
import type { AgentTool, AgentToolContext, Awaitable, Input, Output } from "./agent-types.js";

interface ToolDefinition<Arguments extends StandardSchemaV1, Result extends StandardSchemaV1> {
  readonly description: string;
  readonly inputSchema: Arguments;
  readonly outputSchema: Result;
  readonly inputJsonSchema?: Readonly<Record<string, unknown>>;
  /** May an interrupted handler rerun? Defaults to unsafe. */
  readonly replay?: "safe" | "unsafe";
  run(input: Output<Arguments>, context: AgentToolContext): Awaitable<Input<Result>>;
  readonly dryRun?:
    | "skip"
    | ((input: Output<Arguments>, context: AgentToolContext) => Awaitable<Input<Result>>);
}

const tools = new WeakMap<
  object,
  ToolDefinition<StandardSchemaV1, StandardSchemaV1> & {
    inputJsonSchema: Readonly<Record<string, unknown>>;
    activity?: ToolActivityFormat;
    exclusive: boolean;
  }
>();

/** Declare a validated handler capability; tools skip live work in dry runs by default. */
export function defineTool<
  const Arguments extends StandardSchemaV1,
  const Result extends StandardSchemaV1,
>(definition: ToolDefinition<Arguments, Result>): AgentTool<Input<Arguments>, Output<Result>> {
  return createTool(definition);
}

export function defineToolWithActivity<
  const Arguments extends StandardSchemaV1,
  const Result extends StandardSchemaV1,
>(
  definition: ToolDefinition<Arguments, Result> &
    ToolActivityFormat<Output<Arguments>, Output<Result>> & {
      readonly exclusive?: boolean;
    }
): AgentTool<Input<Arguments>, Output<Result>> {
  return createTool(definition, definition, definition.exclusive);
}

function createTool<Arguments extends StandardSchemaV1, Result extends StandardSchemaV1>(
  definition: ToolDefinition<Arguments, Result>,
  activity?: ToolActivityFormat<Output<Arguments>, Output<Result>>,
  exclusive = false
): AgentTool<Input<Arguments>, Output<Result>> {
  checkDescription(definition.description);
  checkSchema(definition.outputSchema, "Tool output");
  if (
    typeof definition.run !== "function" ||
    (definition.dryRun !== undefined &&
      definition.dryRun !== "skip" &&
      typeof definition.dryRun !== "function") ||
    (definition.replay !== undefined && !isToolReplayPolicy(definition.replay))
  )
    throw agentError(
      "TUBELESS_AGENT_INVALID_DEFINITION",
      "Tool requires a handler and a valid dry-run policy"
    );
  const inputJsonSchema = jsonDescriptor(
    definition.inputSchema,
    definition.inputJsonSchema,
    "Tool input"
  );
  const tool = Object.freeze({}) as AgentTool<Input<Arguments>, Output<Result>>;
  tools.set(tool, { ...definition, inputJsonSchema, activity, exclusive });
  return tool;
}

export interface ToolInvocation {
  input: unknown;
  /** The dispatching turn and turn-local call ID, independent of tracing attributes. */
  call: { readonly turn: number; readonly id: string };
  execution: AgentToolContext["execution"];
  attributes: Readonly<Record<string, string | number>>;
  onActivity?(activity: ToolActivity): void;
}

export interface CompiledHandlerTool {
  readonly kind: "handler";
  readonly replay: "safe" | "unsafe";
  readonly exclusive: boolean;
  readonly name: string;
  readonly description: string;
  readonly inputSchema: StandardSchemaV1;
  readonly inputJsonSchema: Readonly<Record<string, unknown>>;
  /** Best-effort result descriptor for generated code-mode declarations. */
  readonly outputJsonSchema?: Readonly<Record<string, unknown>>;
  readonly pipeline: Pipeline<ToolInvocation, unknown> & {
    readonly definition: PipelineDefinitionSnapshot;
  };
}

/**
 * Read the Standard JSON Schema output descriptor when the schema offers one. Input
 * descriptors are not substituted: a transforming schema's input differs from its result.
 */
function outputDescriptor(schema: StandardSchemaV1): Readonly<Record<string, unknown>> | undefined {
  const converter = schema["~standard"].jsonSchema;
  if (typeof converter?.output !== "function") return undefined;
  try {
    const descriptor: unknown = converter.output({ target: "draft-2020-12" });
    if (descriptor !== null && typeof descriptor === "object" && !Array.isArray(descriptor))
      return ownState(descriptor as Record<string, unknown>);
  } catch {
    return undefined;
  }
  return undefined;
}

export function compileTool(
  agentId: string,
  name: string,
  tool: AgentTool<unknown, unknown>
): CompiledHandlerTool | NonNullable<ReturnType<typeof compilePipelineTool>> {
  const pipelineTool = compilePipelineTool(name, tool);
  if (pipelineTool) return pipelineTool;
  const definition = tools.get(tool);
  if (!definition)
    throw agentError(
      "TUBELESS_AGENT_INVALID_DEFINITION",
      `Tool ${name} must come from defineTool or pipelineTool`
    );
  const {
    run,
    dryRun,
    inputSchema,
    outputSchema,
    inputJsonSchema,
    description,
    replay = "unsafe",
    activity,
    exclusive,
  } = definition;
  const invoke = async (handler: typeof run, context: PipelineStepContext<ToolInvocation>) => {
    context.reportAttempt(1, context.options.attributes);
    const scope = agentScope(context)!;
    const toolContext = {
      ...context,
      options: {},
      environment: scope.environment,
      execution: context.options.execution,
    };
    if (activity)
      context.options.onActivity?.(startToolActivity(activity, context.options.input, toolContext));
    return handler(context.options.input, toolContext);
  };
  const { step } = createSteps<ToolInvocation>();
  const call = step("tool", {
    name,
    description,
    outputSchema,
    run: (_inputs, context) => invoke(run, context),
    dryRun: typeof dryRun === "function" ? (_inputs, context) => invoke(dryRun, context) : "skip",
  });
  return {
    kind: "handler",
    replay,
    exclusive,
    name,
    description,
    inputSchema,
    inputJsonSchema,
    outputJsonSchema: outputDescriptor(outputSchema),
    pipeline: definePipeline({ id: `${agentId}/tool/${name}`, steps: [call], finalize: call }),
  };
}

export type CompiledTool = ReturnType<typeof compileTool>;
