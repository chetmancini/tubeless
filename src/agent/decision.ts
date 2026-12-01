import { setExecutionScope } from "../core/execution-scope.js";
import { PreparedOptions } from "../core/prepared-options.js";
import { agentScope, type AgentExecutionScope } from "./execution-scope.js";
import type { PipelinePlan, PipelineStepContext } from "../core/pipeline-types.js";
import { validateStandardSchema } from "../core/pipeline-validation.js";
import { throwIfAborted } from "../utilities/abort.js";
import { agentError } from "./agent-errors.js";
import { isAgentCallId, isPlainRecord } from "./agent-values.js";
import type { SavedCall } from "./checkpoint-format.js";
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

export async function prepareCalls(
  values: readonly unknown[],
  registry: ReadonlyMap<string, CompiledTool>,
  context: PipelineStepContext<object>,
  turn: number
): Promise<PreparedCall[]> {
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
  const entries = calls.map((call) => {
    const tool = registry.get(call.tool);
    if (!tool) return invalid(`Unknown agent tool: ${call.tool}`);
    return { call, tool };
  });
  const prepared: PreparedCall[] = [];
  for (const { call, tool } of entries) {
    throwIfAborted(context.signal, "Agent batch validation");
    let invocation: PreparedTool;
    if (tool.kind === "pipeline") {
      const scope = agentScope(context)!.delegate(turn, call.id);
      const input = tool.mapOptions
        ? await validateStandardSchema(
            tool.inputSchema,
            call.input,
            `Agent tool ${call.tool} input`
          )
        : call.input;
      // SAFETY: the private preparation boundary checks object shape, even for schema-less children.
      const options = tool.mapOptions ? tool.mapOptions(input) : (input as object);
      const preparedOptions = await PreparedOptions.prepare(
        tool.pipeline.optionsSchema,
        options,
        `Pipeline ${tool.pipeline.id} options`
      );
      invocation = { kind: "pipeline", tool, options, preparedOptions, scope };
    } else {
      const input = await validateStandardSchema(
        tool.inputSchema,
        call.input,
        `Agent tool ${call.tool} input`
      );
      invocation = { kind: "handler", tool, input };
    }
    throwIfAborted(context.signal, "Agent batch validation");
    prepared.push({ ...invocation, id: call.id, plan: planCall(tool, context, "decision") });
  }
  return prepared;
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
