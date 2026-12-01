import { invokeChildPipeline } from "../core/child-execution.js";
import {
  isPipelineCancellation,
  PipelineExecutionError,
} from "../core/pipeline-execution-error.js";
import type { PipelineHooks, PipelineStepContext } from "../core/pipeline-types.js";
import type { AgentOutcome, Tools } from "./agent-types.js";
import { callInvocation, preparedCallInput, type PreparedCall } from "./decision.js";
import { expectedToolFailure } from "./tool-failure.js";
import type { ToolActivity } from "./tool-progress.js";
import type { ToolInvocation } from "./tools.js";
import { agentTranscript } from "./transcript.js";

type ToolExecutionResult =
  | {
      readonly outcome: Extract<AgentOutcome<Tools>, { ok: true }>;
      readonly label: string | undefined;
    }
  | {
      readonly outcome: Extract<AgentOutcome<Tools>, { ok: false }>;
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
