import { setExecutionScope } from "../core/execution-scope.js";
import { PreparedOptions } from "../core/prepared-options.js";
import { agentScope, type AgentExecutionScope } from "./execution-scope.js";
import type { PipelinePlan, PipelineStepContext } from "../core/pipeline-types.js";
import {
  PipelineBoundaryValidationError,
  validateStandardSchema,
} from "../core/pipeline-validation.js";
import { throwIfAborted } from "../utilities/abort.js";
import { agentError } from "./agent-errors.js";
import { isAgentCallId, isAgentToolName, isPlainRecord } from "./agent-values.js";
import { inputErrorMessage } from "./default-tool-schema.js";
import type { CallOutcome, SavedCall } from "./checkpoint-format.js";
import type { CompiledTool, ToolInvocation } from "./tools.js";

type PreparedTool =
  | {
      kind: "handler";
      tool: Extract<CompiledTool, { kind: "handler" }>;
      input: unknown;
    }
  | {
      kind: "pipeline";
      tool: Extract<CompiledTool, { kind: "pipeline" }>;
      options: object;
      preparedOptions: PreparedOptions;
      scope: AgentExecutionScope;
    };

export type PreparedCall = PreparedTool & {
  id: string;
  plan: PipelinePlan;
};

type PipelineCall = Extract<PreparedCall, { kind: "pipeline" }>;

function pipelineInput(call: PipelineCall): object {
  return call.preparedOptions.read(call.tool.pipeline.optionsSchema, call.options);
}

export function preparedCallInput(call: PreparedCall): unknown {
  return call.kind === "handler" ? call.input : pipelineInput(call);
}

function invalid(message: string): never {
  throw agentError("TUBELESS_AGENT_INVALID_DECISION", message);
}

function planCall(
  tool: CompiledTool,
  context: PipelineStepContext<object>,
  source: "decision" | "checkpoint"
) {
  const plan = tool.pipeline.plan({ dryRun: context.dryRun, cache: context.cachePolicy });
  if (plan.ok) return plan;
  if (source === "checkpoint")
    throw agentError(
      "TUBELESS_AGENT_CHECKPOINT_MISMATCH",
      `Saved tool ${tool.name} has an invalid plan`
    );
  return invalid(`Agent tool ${tool.name} has an invalid plan`);
}

function keys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  return (
    Reflect.ownKeys(value).length === expected.length &&
    expected.every((key) => Object.hasOwn(value, key))
  );
}

export function decisionEnvelope(
  value: unknown
): { kind: "finish"; result: unknown } | { kind: "continue"; calls: readonly unknown[] } {
  if (!isPlainRecord(value)) return invalid("Agent decision must be a plain object");
  if (value.kind === "finish" && keys(value, ["kind", "result"]))
    return { kind: "finish", result: value.result };
  if (
    value.kind !== "continue" ||
    !keys(value, ["kind", "calls"]) ||
    !Array.isArray(value.calls) ||
    value.calls.length === 0
  )
    return invalid("Agent decision must finish(result) or continue with a nonempty calls array");
  return { kind: "continue", calls: value.calls };
}

type ProposedCall = { id: string; tool: string; input: unknown };

export type PreparedBatch =
  | { kind: "continue"; calls: PreparedCall[] }
  | { kind: "rejected"; calls: []; outcomes: CallOutcome[] };

// Providers require one result per call even though no calls were admitted.
function rejectBatch(
  calls: readonly ProposedCall[],
  failedId: string,
  code: string,
  message: string
): PreparedBatch {
  const skipped = {
    code: "TUBELESS_AGENT_BATCH_REJECTED",
    message: "No calls ran. Correct the failed call and resubmit any needed calls.",
  };
  const outcomes = calls.map(({ id, tool }): CallOutcome => ({
    id,
    tool,
    ok: false,
    error: id === failedId ? { code, message } : skipped,
  }));
  return { kind: "rejected", calls: [], outcomes };
}

async function prepareInvocation(
  call: ProposedCall,
  tool: CompiledTool,
  context: PipelineStepContext<object>,
  turn: number
): Promise<PreparedTool | PipelineBoundaryValidationError> {
  const validate = () =>
    validateStandardSchema(tool.inputSchema, call.input, `Agent tool ${tool.name} input`);
  const preparePipeline = async (
    child: PipelineCall["tool"],
    scope: AgentExecutionScope,
    options: object
  ): Promise<PreparedTool> => {
    const preparedOptions = await PreparedOptions.prepare(
      child.pipeline.optionsSchema,
      options,
      `Pipeline ${child.pipeline.id} options`
    );
    return { kind: "pipeline", tool: child, options, preparedOptions, scope };
  };
  let input: unknown;
  let scope: AgentExecutionScope;
  try {
    if (tool.kind === "handler") return { kind: "handler", tool, input: await validate() };
    scope = agentScope(context)!.delegate(turn, call.id);
    // SAFETY: preparation checks the validated child options are an object.
    if (!tool.mapOptions) return await preparePipeline(tool, scope, call.input as object);
    input = await validate();
  } catch (error) {
    throwIfAborted(context.signal, "Agent batch validation");
    if (!(error instanceof PipelineBoundaryValidationError) || !error.issues.length) throw error;
    return error;
  }
  // Mapping and validation of application-produced child options are always fatal.
  return preparePipeline(tool, scope, tool.mapOptions(input));
}

export async function prepareCalls(
  values: readonly unknown[],
  registry: ReadonlyMap<string, CompiledTool>,
  context: PipelineStepContext<object>,
  turn: number,
  source: "model" | "script" = "script"
): Promise<PreparedBatch> {
  const ids = new Set<string>();
  const calls = Array.from(values, (call: unknown) => {
    if (
      !isPlainRecord(call) ||
      !keys(call, ["id", "tool", "input"]) ||
      !isAgentCallId(call.id) ||
      typeof call.tool !== "string" ||
      !call.tool.trim()
    )
      return invalid("Each call requires a nonblank id (up to 256 characters), tool, and input");
    if (ids.has(call.id)) return invalid(`Duplicate agent call id: ${call.id}`);
    ids.add(call.id);
    return { id: call.id, tool: call.tool, input: call.input };
  });
  const resolved: { call: ProposedCall; tool: CompiledTool }[] = [];
  for (const call of calls) {
    const tool = registry.get(call.tool);
    if (!tool) {
      const message = `Unknown agent tool: ${call.tool}`;
      if (source !== "model" || !calls.every(({ tool }) => isAgentToolName(tool)))
        return invalid(message);
      return rejectBatch(calls, call.id, "TUBELESS_AGENT_UNKNOWN_TOOL", message);
    }
    resolved.push({ call, tool });
  }
  const prepared: PreparedCall[] = [];
  for (const { call, tool } of resolved) {
    throwIfAborted(context.signal, "Agent batch validation");
    const invocation = await prepareInvocation(call, tool, context, turn);
    throwIfAborted(context.signal, "Agent batch validation");
    if (invocation instanceof PipelineBoundaryValidationError) {
      if (source !== "model") throw invocation;
      return rejectBatch(
        calls,
        call.id,
        "TUBELESS_AGENT_INVALID_TOOL_INPUT",
        inputErrorMessage(tool.inputSchema, invocation)
      );
    }
    prepared.push({ ...invocation, id: call.id, plan: planCall(tool, context, "decision") });
  }
  return { kind: "continue", calls: prepared };
}

export function saveCalls(calls: readonly PreparedCall[]): SavedCall[] {
  return calls.map((call): SavedCall => {
    const receipt = {
      id: call.id,
      tool: call.tool.name,
      replay: call.tool.replay,
      status: "pending" as const,
    };
    return call.kind === "handler"
      ? { ...receipt, kind: "handler", input: call.input }
      : {
          ...receipt,
          kind: "pipeline",
          input: call.options,
          validatedOptions: pipelineInput(call),
        };
  });
}

export function restoreCalls(
  saved: readonly SavedCall[],
  registry: ReadonlyMap<string, CompiledTool>,
  context: PipelineStepContext<object>,
  turn: number
): PreparedCall[] {
  return saved.map((call) => {
    const tool = registry.get(call.tool);
    if (!tool || tool.kind !== call.kind)
      throw agentError("TUBELESS_AGENT_CHECKPOINT_MISMATCH", `Saved tool ${call.tool} differs`);
    const plan = planCall(tool, context, "checkpoint");
    const { id, input } = call;
    if (tool.kind === "handler" && call.kind === "handler")
      return { kind: "handler", id, tool, input, plan };
    if (tool.kind !== "pipeline" || call.kind !== "pipeline")
      throw new Error("Saved pipeline call differs from its tool");
    return {
      kind: "pipeline",
      id,
      tool,
      options: call.input,
      preparedOptions: PreparedOptions.restore(
        tool.pipeline.optionsSchema,
        call.input,
        call.validatedOptions
      ),
      scope: agentScope(context)!.delegate(turn, id),
      plan,
    };
  });
}

export function callInvocation(
  call: PreparedCall,
  context: PipelineStepContext<object>,
  invocation: Omit<ToolInvocation, "input" | "call"> & { turn: number }
): { options: object; context: PipelineStepContext<object>; preparedOptions?: PreparedOptions } {
  if (call.kind === "handler") {
    const { turn, ...rest } = invocation;
    return {
      options: { ...rest, input: call.input, call: { turn, id: call.id } } satisfies ToolInvocation,
      context,
    };
  }
  const childContext = { ...context };
  setExecutionScope(childContext, call.scope);
  return { options: call.options, context: childContext, preparedOptions: call.preparedOptions };
}
