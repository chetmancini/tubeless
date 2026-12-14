import { AGENT_TRACE_ATTRIBUTES, AGENT_TURN_STEPS } from "../tracing/agent-telemetry.js";
import { STEP_ORCHESTRATION } from "../core/pipeline-step-metadata.js";
import { agentScope } from "./execution-scope.js";
import { createSteps, definePipeline, type IterationDecision } from "../core/pipeline.js";
import type { StandardSchemaV1 } from "../core/pipeline-types.js";
import { validateStandardSchema } from "../core/pipeline-validation.js";
import { throwIfAborted } from "../utilities/abort.js";
import { limit } from "./agent-errors.js";
import { ownState } from "./agent-state.js";
import {
  decisionEnvelope,
  prepareCalls,
  restoreCalls,
  saveCalls,
  type PreparedBatch,
} from "./decision.js";
import type {
  AgentDecisionContext,
  AgentLimits,
  AgentOutcome,
  AgentState,
  CodemodeSetting,
  DefaultAgentToolName,
  Output,
  Tools,
} from "./agent-types.js";
import type { CallOutcome } from "./checkpoint-format.js";
import type { RuntimeAgentDefinition } from "./compile-agent.js";
import type { CompiledTool } from "./tools.js";
import { executeToolBatch } from "./tool-execution.js";
import { agentTranscript } from "./transcript.js";

export interface TurnState<State> {
  state: AgentState<State>;
  turn: number;
  stateVersion: number;
  calls: number;
}

export function createAgentTurn<
  Options extends StandardSchemaV1<object, object>,
  Result extends StandardSchemaV1,
  State,
  Registry extends Tools,
  Codemode extends CodemodeSetting,
  Defaults extends DefaultAgentToolName,
>(
  definition: RuntimeAgentDefinition<string, Options, Result, State, Registry, Codemode, Defaults>,
  registry: ReadonlyMap<string, CompiledTool>,
  limits: Required<AgentLimits>,
  descriptors: Pick<AgentDecisionContext<Output<Options>>, "capabilities" | "resultJsonSchema">,
  exclusive: ReadonlySet<CompiledTool>
) {
  type TurnOptions = { execution: TurnState<State>; options: Output<Options>; agentRunId: string };
  type Decision =
    | { kind: "finish"; result: Output<Result> }
    | (PreparedBatch & { state: AgentState<State> });
  const { step } = createSteps<TurnOptions>();
  const decide = step(AGENT_TURN_STEPS.decide, {
    name: "Plan next action",
    description: "Request and validate one decision, including the complete call batch.",
    run: async (_inputs, context): Promise<Decision> => {
      const { execution, options, agentRunId } = context.options;
      const { turn, stateVersion, state, calls } = execution;
      throwIfAborted(context.signal, "Agent decision");
      const scope = agentScope(context)!;
      const saved = scope.journal?.agent(scope.agentKey);
      if (saved?.phase === "calls")
        return {
          kind: "continue",
          calls: restoreCalls(saved.decision.calls, registry, context, turn),
          state: ownState(saved.decision.state) as AgentState<State>,
        };
      await scope.beginDecision(context.signal);
      const callback = context.dryRun ? definition.dryRun! : definition.decide;
      const attributes = {
        [AGENT_TRACE_ATTRIBUTES.runId]: agentRunId,
        [AGENT_TRACE_ATTRIBUTES.turn]: turn,
        [AGENT_TRACE_ATTRIBUTES.stateVersion]: stateVersion,
        [AGENT_TRACE_ATTRIBUTES.callsAdmitted]: calls,
      };
      const response = await scope.run(
        async () =>
          callback(state, {
            ...context,
            options,
            turn,
            environment: scope.environment,
            execution: scope.identity(turn),
            stateVersion,
            ...descriptors,
          }),
        context.signal
      );
      throwIfAborted(context.signal, "Agent decision");
      await agentTranscript(context)?.record(turn, {
        kind: "decision",
        decision: response.decision,
      });
      const decision = decisionEnvelope(response.decision);
      context.reportAttempt(1, {
        ...attributes,
        [AGENT_TRACE_ATTRIBUTES.decision]: decision.kind,
        [AGENT_TRACE_ATTRIBUTES.callCount]:
          decision.kind === "continue" ? decision.calls.length : 0,
      });
      if (decision.kind === "finish") {
        const result = await validateStandardSchema(
          definition.resultSchema,
          decision.result,
          "Agent finish result"
        );
        throwIfAborted(context.signal, "Agent finish");
        await scope.journal?.finish(scope.agentKey, result, { state: ownState(response.state) });
        return { kind: "finish", result };
      }
      if (turn === limits.maxTurns) limit("maxTurns", limits.maxTurns, turn, 1, agentRunId);
      scope.check("maxCalls", decision.calls.length);
      const stateAfterDecision = ownState(response.state);
      const batch = await prepareCalls(decision.calls, registry, context, turn, definition.source);
      if (batch.kind === "continue")
        await scope.journal?.acceptDecision(
          scope.agentKey,
          stateAfterDecision,
          saveCalls(batch.calls)
        );
      return { ...batch, state: stateAfterDecision };
    },
  });
  const calls = step(AGENT_TURN_STEPS.calls, {
    name: "Tool calls",
    dependsOn: [decide],
    description: "Dispatch validated calls and drain active work before advancing state.",
    run: async ({ decide: decision }, context): Promise<readonly CallOutcome[]> => {
      if (decision.kind === "finish") return [];
      const { execution, agentRunId } = context.options;
      throwIfAborted(context.signal, "Agent call admission");
      const scope = agentScope(context)!;
      if (decision.kind === "rejected") {
        const transcript = agentTranscript(context);
        if (transcript)
          for (const outcome of decision.outcomes)
            await transcript.record(execution.turn, { kind: "outcome", outcome });
        return decision.outcomes;
      }
      await scope.admitCalls(decision.calls.length, context.signal);
      const admitted = execution.calls + decision.calls.length;
      context.reportAttempt(1, {
        [AGENT_TRACE_ATTRIBUTES.runId]: agentRunId,
        [AGENT_TRACE_ATTRIBUTES.turn]: execution.turn,
        [AGENT_TRACE_ATTRIBUTES.callsAdmitted]: admitted,
        [AGENT_TRACE_ATTRIBUTES.callCount]: decision.calls.length,
      });
      return executeToolBatch(decision.calls, context, limits.maxConcurrency, exclusive);
    },
  });
  const reduce = step(AGENT_TURN_STEPS.reduce, {
    name: "Update context",
    dependsOn: [decide, calls],
    description: "Commit one owned state snapshot, or publish the validated finish result.",
    run: async (
      { decide: decision, calls: outcomes },
      context
    ): Promise<IterationDecision<TurnState<State>, Output<Result>>> => {
      if (decision.kind === "finish") return { kind: "finish", result: decision.result };
      const { execution } = context.options;
      throwIfAborted(context.signal, "Agent reduction");
      const admitted = execution.calls + decision.calls.length;
      // SAFETY: only model agents with an open string registry can receive rejected batches.
      // Dispatched tools validated outcomes before persistence; recovery matched their definitions.
      const typedOutcomes = outcomes as readonly AgentOutcome<
        Registry,
        Codemode extends false ? false : true,
        Defaults
      >[];
      const state = definition.reduce
        ? ownState(definition.reduce(decision.state, typedOutcomes))
        : decision.state;
      throwIfAborted(context.signal, "Agent reduction");
      context.reportAttempt(1, {
        [AGENT_TRACE_ATTRIBUTES.runId]: context.options.agentRunId,
        [AGENT_TRACE_ATTRIBUTES.turn]: execution.turn,
        [AGENT_TRACE_ATTRIBUTES.stateVersion]: execution.stateVersion + 1,
        [AGENT_TRACE_ATTRIBUTES.callsAdmitted]: admitted,
      });
      const next = {
        state,
        turn: execution.turn + 1,
        stateVersion: execution.stateVersion + 1,
        calls: admitted,
      };
      const scope = agentScope(context)!;
      await scope.journal?.advance(scope.agentKey, next, decision.kind);
      return { kind: "next", state: next };
    },
  });
  for (const step of [decide, calls, reduce])
    Object.defineProperty(step, STEP_ORCHESTRATION, { value: true });
  return definePipeline({
    id: `${definition.id}/turn`,
    name: "Turn",
    steps: [decide, calls, reduce],
    finalize: reduce,
  });
}
