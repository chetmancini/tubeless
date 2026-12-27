import type { PipelineStepOutputSource } from "../tracing/tracing-constants.js";
import type { AgentTranscriptReader } from "../tracing/agent-transcript.js";
import type {
  RUN_MODEL_VERSION,
  PipelineRunStatus,
  PipelineDefinitionIdentity,
  PipelineDefinitionSnapshot,
  PipelineStepLifecycleStatus,
  PipelineStepSkipReason,
  PipelineStepProgressDetail,
} from "../core/pipeline.js";
import type {
  PipelineTraceError,
  PipelineTraceEvent,
  PipelineTraceExporter,
} from "../tracing/tracing-contracts.js";
import { RunProjection } from "./run-projection.js";
import { DefinitionProjection } from "./definition/projection.js";
import type {
  StoredAgentDefinition,
  StoredAgentTurnMetadata,
  StoredAgentCallMetadata,
} from "./agents/projection.js";
export { projectPipelineRun } from "./run-projection.js";

/** One trace event after it has been appended to a durable local store. */
export type StoredPipelineEvent = PipelineTraceEvent & {
  /** Store-local, monotonically increasing sequence. `0` is a valid first id. */
  id: number;
};

export interface PipelineRunEventQuery {
  /** Return events strictly after this store-local sequence. */
  afterId?: number;
  /** Restrict results to one pipeline definition. */
  pipelineId?: string;
  /** Restrict results to one run. */
  runId?: string;
  /** Restrict results to this run and all its descendants, across pipeline IDs. */
  rootRunId?: string;
  /** Maximum rows to return. Defaults to the store implementation's safe limit. */
  limit?: number;
}

/** Read-only event source consumed by run history and the local studio. */
export interface PipelineRunEventReader {
  /** Optional content owned by this store and included in its all-history deletion. */
  readonly transcripts?: Pick<AgentTranscriptReader, "list">;
  close(): void | Promise<void>;
  listEvents(query?: PipelineRunEventQuery): Promise<readonly StoredPipelineEvent[]>;
}

/**
 * Append-only persistence boundary used by the local studio.
 * SQLite `export()` may return before the row is durable; call `flush()` or
 * `close()` before another connection can observe the tail.
 */
export interface PipelineRunEventStore extends PipelineRunEventReader, PipelineTraceExporter {}

export type StoredPipelineRunStatus = PipelineRunStatus | "running";

export interface StoredNestedPipeline {
  mode: "for-each" | "single" | "iterate";
  maxIterations?: number;
  pipelineId: string;
  stepCount: number;
  stepIds: string[];
}

export interface StoredRemote {
  engine: string;
  target?: string;
}

export interface StoredPipelineLog {
  attemptId?: string;
  id: number;
  level: "error" | "log" | "warn";
  message: string;
  stepId?: string;
  timestampMs: number;
}

export interface StoredPipelineAttempt {
  activeDurationMs?: number;
  outputSource?: PipelineStepOutputSource;
  attemptId: string;
  durationMs?: number;
  finishedAtMs?: number;
  humanWaitMs?: number;
  /** Reported one-based attempt numbers greater than 1, one entry per retry report. */
  retries: number[];
  startedAtMs: number;
  status: Exclude<PipelineStepLifecycleStatus, "planned">;
}

export type StoredPipelineArtifact = Extract<
  PipelineTraceEvent,
  { name: "step.artifact" }
>["payload"] & {
  attemptId: string;
  timestampMs: number;
};

export interface StoredPipelineStep {
  activeDurationMs?: number;
  artifacts?: StoredPipelineArtifact[];
  outputSource?: PipelineStepOutputSource;
  /** One execution attempt; `retries` excludes initial `reportAttempt(1)` telemetry. */
  attempt?: StoredPipelineAttempt;
  /** Planned required inputs, bounded like other trace lists. Absent when no plan was recorded. */
  dependencies?: string[];
  description?: string;
  durationMs?: number;
  finishedAtMs?: number;
  humanWaitMs?: number;
  id: string;
  name?: string;
  nestedPipeline?: StoredNestedPipeline;
  /** Planned inputs passed only when their step produced an output. */
  optionalDependencies?: string[];
  remote?: StoredRemote;
  /** Planned failure gates: this step is skipped when one of them fails. */
  skipAfterFailureOf?: string[];
  /** Why a skipped step did not run; `policy` skips still publish an output. */
  skipReason?: PipelineStepSkipReason;
  progress?: {
    completed: number;
    detailCount?: number;
    details?: PipelineStepProgressDetail[];
    message?: string;
    total?: number;
  };
  startedAtMs?: number;
  status: PipelineStepLifecycleStatus;
}

export interface StoredPipelineRun {
  activeDurationMs?: number;
  agent?: StoredAgentDefinition;
  agentTurn?: StoredAgentTurnMetadata;
  agentCall?: StoredAgentCallMetadata;
  itemKey?: string;
  iteration?: PipelineTraceEvent["iteration"];
  definitionIdentity?: PipelineDefinitionIdentity;
  correlationId?: string;
  dryRun: boolean;
  durationMs?: number;
  error?: PipelineTraceError;
  eventCount: number;
  finishedAtMs?: number;
  humanWaitMs?: number;
  logCount: number;
  logs: StoredPipelineLog[];
  parentRunId?: string;
  /** Parent-run step that started this run, when the trace recorded it. */
  parentStepId?: string;
  pipelineId: string;
  runId: string;
  startedAtMs: number;
  status: StoredPipelineRunStatus;
  steps: StoredPipelineStep[];
  /** Run-record schema version. Projector output is always `RUN_MODEL_VERSION`. */
  version: typeof RUN_MODEL_VERSION;
}

export interface StoredPipelineDefinitionStep {
  dependencies: string[];
  description?: string;
  dryRun: string;
  id: string;
  name?: string;
  nestedPipeline?: StoredNestedPipeline;
  remote?: StoredRemote;
  optionalDependencies: string[];
  runtimeSkipPossible: boolean;
  skipAfterFailureOf: string[];
}

export interface StoredPipelineDefinition {
  identity?: PipelineDefinitionIdentity;
  snapshot?: PipelineDefinitionSnapshot;
  activeRuns: number;
  firstSeenAtMs: number;
  lastSeenAtMs: number;
  pipelineId: string;
  runCount: number;
  steps: StoredPipelineDefinitionStep[];
  targetIds: string[];
}

export interface PipelineRunStoreSnapshot {
  activeRunCount: number;
  completedRunCount: number;
  definitions: StoredPipelineDefinition[];
  failedRunCount: number;
  generatedAtMs: number;
  lastEventId: number;
  runs: StoredPipelineRun[];
}

function definitionKey(pipelineId: string, definitionId: string | undefined): string {
  return JSON.stringify([pipelineId, definitionId ?? null]);
}

export interface PipelineRunProjector {
  append(events: readonly StoredPipelineEvent[]): void;
  clear(): void;
  snapshot(now?: number): PipelineRunStoreSnapshot;
}

interface RunOrderEntry {
  projection: RunProjection;
  sequence: number;
}

function compareRunOrder(left: RunOrderEntry, right: RunOrderEntry): number {
  return (
    right.projection.startedAtMs - left.projection.startedAtMs || left.sequence - right.sequence
  );
}

/**
 * Incrementally fold accepted store events into the current run-history snapshot.
 * `{ retainLogs: false }` keeps `logCount` without retaining or cloning log bodies.
 * `{ retainArtifacts: false }` omits artifact metadata for workspace summaries.
 */
export function createPipelineRunProjector(
  options: { readonly retainLogs?: boolean; readonly retainArtifacts?: boolean } = {}
): PipelineRunProjector {
  const pipelines = new Map<string, DefinitionProjection>();
  const runs = new Map<string, RunOrderEntry>();
  const movedRuns = new Set<RunOrderEntry>();
  let orderedRuns: RunOrderEntry[] = [];
  let cached: PipelineRunStoreSnapshot | undefined;
  let lastAcceptedId: number | undefined;

  function applyEvent(event: StoredPipelineEvent): void {
    let entry = runs.get(event.runId);
    if (entry) {
      const startedAtMs = entry.projection.startedAtMs;
      entry.projection.append(event);
      if (startedAtMs !== entry.projection.startedAtMs) movedRuns.add(entry);
    } else {
      entry = { projection: new RunProjection(event, options), sequence: runs.size };
      runs.set(event.runId, entry);
      movedRuns.add(entry);
    }

    const key = definitionKey(event.pipelineId, entry.projection.definitionId);
    const pipeline = pipelines.get(key);
    if (pipeline) pipeline.append(event);
    else pipelines.set(key, new DefinitionProjection(event));
  }

  function refreshRunOrder(): void {
    if (movedRuns.size === 0) return;
    // Merge the new or retimed runs into the prior order, preserving first-seen order on ties.
    const moved = [...movedRuns].sort(compareRunOrder);
    const merged: RunOrderEntry[] = [];
    let index = 0;
    for (const entry of orderedRuns) {
      if (movedRuns.has(entry)) continue;
      while (index < moved.length && compareRunOrder(moved[index], entry) < 0) {
        merged.push(moved[index++]);
      }
      merged.push(entry);
    }
    while (index < moved.length) merged.push(moved[index++]);
    orderedRuns = merged;
    movedRuns.clear();
  }

  function materialize(generatedAtMs: number): PipelineRunStoreSnapshot {
    refreshRunOrder();
    const projectedRuns = orderedRuns.map(({ projection }) => projection.snapshot());
    const runsByPipeline = new Map<
      string,
      { latestRun: StoredPipelineRun; activeRuns: number; runCount: number }
    >();
    let activeRunCount = 0;
    let completedRunCount = 0;
    let failedRunCount = 0;
    for (const run of projectedRuns) {
      const key = definitionKey(run.pipelineId, run.definitionIdentity?.definitionId);
      let pipeline = runsByPipeline.get(key);
      if (!pipeline) {
        pipeline = { latestRun: run, activeRuns: 0, runCount: 0 };
        runsByPipeline.set(key, pipeline);
      }
      pipeline.runCount += 1;
      if (run.status === "running") {
        pipeline.activeRuns += 1;
        activeRunCount += 1;
      } else if (run.status === "completed") completedRunCount += 1;
      else if (run.status === "failed") failedRunCount += 1;
    }
    const definitions = [...runsByPipeline.entries()]
      .map(([key, { latestRun, activeRuns, runCount }]) =>
        pipelines.get(key)!.snapshot(latestRun, runCount, activeRuns)
      )
      .sort((left, right) => right.lastSeenAtMs - left.lastSeenAtMs);

    return {
      activeRunCount,
      completedRunCount,
      definitions,
      failedRunCount,
      generatedAtMs,
      lastEventId: lastAcceptedId ?? 0,
      runs: projectedRuns,
    };
  }

  return {
    append(events) {
      const incoming = [...events]
        .filter((event) => lastAcceptedId === undefined || event.id > lastAcceptedId)
        .sort((left, right) => left.id - right.id);
      if (incoming.length === 0) return;
      for (const event of incoming) {
        if (lastAcceptedId !== undefined && event.id <= lastAcceptedId) continue;
        applyEvent(event);
        lastAcceptedId = event.id;
        cached = undefined;
      }
    },
    clear() {
      cached = undefined;
      lastAcceptedId = undefined;
      pipelines.clear();
      runs.clear();
      movedRuns.clear();
      orderedRuns = [];
    },
    snapshot(now) {
      if (!cached) {
        cached = materialize(now ?? Date.now());
        return cached;
      }
      if (now === undefined || now === cached.generatedAtMs) return cached;
      cached = { ...cached, generatedAtMs: now };
      return cached;
    },
  };
}

/** Fold an event stream into run history and observed pipeline definitions. */
export function projectPipelineRunStore(
  events: readonly StoredPipelineEvent[],
  generatedAtMs = Date.now()
): PipelineRunStoreSnapshot {
  const projector = createPipelineRunProjector();
  projector.append(events);
  return projector.snapshot(generatedAtMs);
}
