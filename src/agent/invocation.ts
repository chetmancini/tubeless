import { createHash } from "node:crypto";
import { setExecutionScope } from "../core/execution-scope.js";
import { journalAgentStore, withExecutionJournal } from "../core/execution-journal.js";
import { isPipelineCancellation } from "../core/pipeline-execution-error.js";
import type { PipelineDefinitionSnapshot, PipelineStepContext } from "../core/pipeline-types.js";
import { throwIfAborted } from "../utilities/abort.js";
import { agentError } from "./agent-errors.js";
import { ownState } from "./agent-state.js";
import type { AgentLimits, AgentState } from "./agent-types.js";
import type { AgentDurability } from "./checkpoint-types.js";
import type { SavedAgent } from "./checkpoint-format.js";
import { AgentCheckpointSession } from "./checkpoint-session.js";
import {
  checkEnvironment,
  environmentOperation,
  type AgentEnvironmentProvider,
} from "./environment.js";
import { AgentExecutionScope, agentScope } from "./execution-scope.js";
import type { TurnState } from "./turn.js";
import { AgentTranscriptCapture, type AgentTranscriptSettings } from "./transcript.js";

export function initialAgentExecution<State>(
  initialize: () => State,
  saved?: SavedAgent["execution"]
): TurnState<State> {
  // SAFETY: recovery matched the owning definition and inputs before restoring its state.
  if (saved) return { ...saved, state: ownState(saved.state) as AgentState<State> };
  return { state: ownState(initialize()), turn: 1, stateVersion: 0, calls: 0 };
}

export async function runAgentInvocation<Options extends object, State>(
  config: {
    id: string;
    implementationVersion?: string;
    environment?: AgentEnvironmentProvider;
    durability?: AgentDurability<Options>;
    transcript?: AgentTranscriptSettings;
    initialState(options: Options): State;
    onCompletedReplay?(state: AgentState<State>): void;
    limits: Required<AgentLimits>;
    resolveCwd: boolean;
    definition: PipelineDefinitionSnapshot;
  },
  context: PipelineStepContext<Options>,
  run: (context: PipelineStepContext<Options>) => unknown
): Promise<unknown> {
  throwIfAborted(context.signal, "Agent workspace");
  const parent = agentScope(context);
  const inherited = context.dryRun ? undefined : parent?.journal;
  const durability = context.dryRun ? undefined : config.durability;
  const recovering = inherited || durability || (!context.dryRun && context.executionJournal);
  if (
    recovering &&
    (typeof config.implementationVersion !== "string" || !config.implementationVersion.trim())
  )
    throw agentError(
      "TUBELESS_AGENT_INVALID_DEFINITION",
      "Durable agents require an explicit implementationVersion, including inherited recovery"
    );
  const provider = config.environment;
  const environment = checkEnvironment(
    provider !== undefined
      ? typeof provider === "function"
        ? await environmentOperation(context, () => provider(context))
        : provider
      : (parent?.environment ??
          (await import("./node-environment.js")).createNodeAgentEnvironment())
  );
  const cwd =
    config.resolveCwd || provider !== undefined
      ? await environmentOperation(context, () => environment.resolveCwd(context))
      : context.cwd;
  if (typeof cwd !== "string" || !cwd.trim() || cwd.length > 4096)
    throw new Error("Agent environment requires a nonblank cwd of at most 4096 characters");
  throwIfAborted(context.signal, "Agent workspace");
  const scoped = { ...context, cwd, executionJournal: undefined, executionJournalPath: undefined };
  const transcript =
    config.transcript && new AgentTranscriptCapture(config.transcript, config.id, scoped);
  const journal =
    inherited ??
    (recovering
      ? await withExecutionJournal(context, () =>
          AgentCheckpointSession.open(
            journalAgentStore(context, durability?.store),
            durability
              ? typeof durability.key === "function"
                ? durability.key(context.options)
                : durability.key
              : `tubeless:journal:v1:${createHash("sha256").update(JSON.stringify(context.executionJournalPath)).digest("hex")}`,
            durability?.codec
          )
        )
      : undefined);
  try {
    const scope = AgentExecutionScope.enter(
      scoped,
      config.limits,
      context.runId,
      environment,
      config.id,
      journal,
      transcript
    );
    setExecutionScope(scoped, scope);
    if (journal) {
      const saved = await withExecutionJournal(context, () =>
        journal.enter(
          scope.agentKey,
          {
            definition: JSON.stringify(config.definition.identity),
            implementationVersion: config.implementationVersion,
            options: context.options,
            environment: environment.id,
            cwd,
            cache: context.cachePolicy ?? "use",
          },
          { depth: scope.depth, limits: config.limits },
          () => initialAgentExecution(() => config.initialState(context.options))
        )
      );
      if (saved.phase === "completed") {
        if (config.onCompletedReplay) {
          if (!saved.completedState)
            throw agentError(
              "TUBELESS_AGENT_SESSION_CHECKPOINT_INCOMPLETE",
              "This completed checkpoint has no final conversation; replay its answer outside a session, then restore separately persisted conversation for a new task"
            );
          // SAFETY: recovery matched the owning definition before restoring its state.
          config.onCompletedReplay(ownState(saved.completedState.state) as AgentState<State>);
        }
        await transcript?.record(0, { kind: "end", status: "completed", replayed: true });
        return saved.result;
      }
      if (saved.phase === "failed") throw agentError(saved.failure.code, saved.failure.message);
    }
    let result: unknown;
    try {
      result = await run(scoped);
    } catch (error) {
      if (journal && !isPipelineCancellation(error, context))
        await journal.fail(scope.agentKey, error, context.signal);
      throw error;
    }
    await transcript?.record(0, { kind: "end", status: "completed" });
    return result;
  } catch (error) {
    await transcript?.record(0, {
      kind: "end",
      status: isPipelineCancellation(error, context) ? "cancelled" : "failed",
    });
    throw error;
  } finally {
    if (journal && !inherited) await journal.close();
  }
}
