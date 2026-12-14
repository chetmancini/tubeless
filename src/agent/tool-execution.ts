import { createMappedChildProgress } from "../core/child-progress.js";
import { formatMappedChildProgressMessage } from "../core/mapped-child-progress.js";
import { AGENT_TRACE_ATTRIBUTES, AGENT_TURN_STEPS } from "../tracing/agent-telemetry.js";
import { runConcurrent } from "../utilities/batch.js";
import { throwIfAborted } from "../utilities/abort.js";
import { agentScope } from "./execution-scope.js";
import type { CallOutcome } from "./checkpoint-format.js";
import { invokeChildPipeline } from "../core/child-execution.js";
import {
  isPipelineCancellation,
  PipelineExecutionError,
} from "../core/pipeline-execution-error.js";
import type { PipelineHooks, PipelineStepContext } from "../core/pipeline-types.js";
import { callInvocation, preparedCallInput, type PreparedCall } from "./decision.js";
import { expectedToolFailure } from "./tool-failure.js";
import type { ToolActivity } from "./tool-progress.js";
import type { CompiledTool, ToolInvocation } from "./tools.js";
import { agentTranscript } from "./transcript.js";

type ToolExecutionResult =
  | {
      readonly outcome: Extract<CallOutcome, { ok: true }>;
      readonly label: string | undefined;
    }
  | {
      readonly outcome: Extract<CallOutcome, { ok: false }>;
      readonly failure: PipelineExecutionError;
    };

export async function executePreparedToolCall(
  call: PreparedCall,
  context: PipelineStepContext<object>,
  invocation: Omit<ToolInvocation, "input" | "call" | "onActivity"> & { turn: number },
  child: { stepId: string; hooks: PipelineHooks }
): Promise<ToolExecutionResult> {
  let activity: ToolActivity | undefined;
  try {
    const prepared = callInvocation(call, context, {
      ...invocation,
      onActivity: (started) => {
        activity = started;
      },
    });
    // Code-mode calls run under a script deadline; the agent drains delivery outside it.
    const transcript = agentTranscript(context);
    const identity = { id: call.id, tool: call.tool.name };
    void transcript?.record(invocation.turn, {
      kind: "call",
      ...identity,
      input: preparedCallInput(call),
    });
    const run = await invokeChildPipeline(call.tool.pipeline, prepared.options, prepared.context, {
      ...child,
      plan: call.plan,
      itemKey: call.id,
      preparedOptions: prepared.preparedOptions,
    });
    if (run.status === "completed" && run.finalized) {
      const label = activity?.complete(run.value);
      if (label !== undefined) context.log.log(label);
      activity = undefined;
      const outcome = { ...identity, ok: true, value: run.value } as const;
      void transcript?.record(invocation.turn, { kind: "outcome", outcome });
      return { outcome, label };
    }
    const failure = new PipelineExecutionError(run);
    const expected = !context.signal?.aborted && expectedToolFailure(run);
    if (!expected) throw failure;
    if (activity) context.log.warn(`${activity.action}: failed`);
    activity = undefined;
    const outcome = { ...identity, ok: false, error: expected } as const;
    void transcript?.record(invocation.turn, { kind: "outcome", outcome });
    return { outcome, failure };
  } catch (error) {
    if (activity)
      context.log.warn(
        `${activity.action}: ${isPipelineCancellation(error, context) ? "cancelled" : "failed"}`
      );
    throw error;
  }
}

function batchProgress(
  calls: readonly PreparedCall[],
  concurrency: number,
  context: PipelineStepContext<object>
) {
  const toolNames = new Map(calls.map((call) => [call.id, call.tool.name]));
  return createMappedChildProgress(
    [...toolNames.keys()],
    concurrency,
    {
      detailLimit: 32,
      formatMessage: (snapshot) =>
        formatMappedChildProgressMessage(
          { ...snapshot, spotlight: undefined },
          { itemNoun: "tool calls" }
        ),
    },
    (snapshot) =>
      context.reportProgress({
        ...snapshot,
        details: snapshot.details?.map((row) =>
          (row.depth ?? 0) === 0 && toolNames.has(row.id)
            ? { ...row, name: toolNames.get(row.id) }
            : row
        ),
      })
  );
}

// Workspace mutations split a model batch into concurrent groups. A custom tool
// that replaces a default keeps its own scheduling contract.
function* callGroups(calls: readonly PreparedCall[], exclusive: ReadonlySet<CompiledTool>) {
  let start = 0;
  for (const [index, call] of calls.entries()) {
    if (!exclusive.has(call.tool)) continue;
    if (start < index) yield calls.slice(start, index);
    yield [call];
    start = index + 1;
  }
  if (start < calls.length) yield calls.slice(start);
}

export async function executeToolBatch(
  calls: readonly PreparedCall[],
  context: PipelineStepContext<{ agentRunId: string; execution: { turn: number } }>,
  concurrency: number,
  exclusive: ReadonlySet<CompiledTool>
): Promise<CallOutcome[]> {
  const {
    agentRunId,
    execution: { turn },
  } = context.options;
  const scope = agentScope(context)!;
  const progress = batchProgress(calls, concurrency, context);
  progress.publish();
  const dispatch = async (call: PreparedCall) => {
    progress.start(call.id);
    try {
      const attributes = {
        [AGENT_TRACE_ATTRIBUTES.runId]: agentRunId,
        [AGENT_TRACE_ATTRIBUTES.turn]: turn,
        [AGENT_TRACE_ATTRIBUTES.callId]: call.id,
        [AGENT_TRACE_ATTRIBUTES.tool]: call.tool.name,
        [AGENT_TRACE_ATTRIBUTES.parentAttemptId]: context.attemptId,
      };
      context.reportAttempt(1, attributes);
      const admission = await scope.journal?.startCall(scope.agentKey, call.id, call.tool.replay);
      if (admission?.kind === "outcome") {
        if (admission.reused)
          context.reportAttempt(1, {
            ...attributes,
            [AGENT_TRACE_ATTRIBUTES.checkpointReused]: true,
          });
        const { outcome } = admission;
        await agentTranscript(context)?.record(turn, {
          kind: "outcome",
          outcome,
          ...(admission.reused ? { replayed: true } : {}),
        });
        if (outcome.ok) progress.complete(call.id);
        else progress.fail(call.id, new Error(outcome.error.message), false);
        return outcome;
      }
      const result = await executePreparedToolCall(
        call,
        context,
        { turn, attributes, execution: scope.identity(turn, call.id) },
        { stepId: AGENT_TURN_STEPS.calls, hooks: progress.plan(call.id, call.plan) }
      );
      const { outcome } = result;
      if ("label" in result) progress.childCompleted(call.id);
      await scope.journal?.completeCall(scope.agentKey, call.id, outcome);
      if ("failure" in result) progress.fail(call.id, result.failure, false);
      else progress.complete(call.id, result.label);
      return outcome;
    } catch (error) {
      const cancelled = isPipelineCancellation(error, context);
      progress.fail(call.id, error instanceof Error ? error : new Error(String(error)), cancelled);
      throw error;
    }
  };
  const outcomes: CallOutcome[] = [];
  try {
    for (const group of callGroups(calls, exclusive)) {
      const results = await runConcurrent(group, { concurrency, signal: context.signal }, dispatch);
      for (const outcome of results) outcomes.push(outcome);
    }
  } finally {
    progress.finish();
  }
  throwIfAborted(context.signal, "Agent batch");
  return outcomes;
}
