import type {
  PipelineRunStoreSnapshot,
  StoredPipelineRun,
  StoredPipelineDefinition,
} from "../../run-store/run-store.js";
import {
  createRunHistoryIndex,
  summarizeDefinition,
  summarizeRun,
  type StoredRunSummary,
} from "../../run-store/run-history.js";
import { pageDirectChildren } from "./children.js";
import {
  STUDIO_ACTIVITY_LIVE_LIMIT,
  STUDIO_HISTORY_PAGE_SIZE,
  STUDIO_PIPELINE_LIMIT,
  STUDIO_PIPELINE_RECENT_RUNS,
} from "../shared/limits.js";
import type {
  StudioPipelineSummary,
  StudioSnapshot,
  StudioRunDetail,
  StudioChildRuns,
  StudioDefinitionRuns,
} from "../shared/schema.js";

/** Queries projected history, reusing summaries and topology across event-only updates. */
export class StudioHistory {
  readonly #index;
  readonly #summaries;
  #roots: StoredRunSummary[];
  readonly #rootPositions = new Map<string, number>();
  #definitions;
  #pipelines;
  #eventCount;
  #search: { query: string; pipelineId: string; roots: StoredRunSummary[] } | undefined;

  constructor(private source: PipelineRunStoreSnapshot) {
    this.#index = createRunHistoryIndex(source.runs);
    this.#summaries = new Map(
      source.runs.map((run) => [run.runId, summarizeRun(run, this.#index)])
    );
    this.#roots = this.#index.roots.map((run) => this.#summaries.get(run.runId)!).sort(activeFirst);
    this.#roots.forEach((run, index) => this.#rootPositions.set(run.runId, index));
    this.#definitions = source.definitions.map(summarizeDefinition);
    this.#pipelines = summarizePipelines(this.#summaries.values());
    this.#eventCount = source.runs.reduce((sum, run) => sum + run.eventCount, 0);
  }

  /** Activity, then newest start; equal roots keep snapshot order like a stable sort. */
  #rootOrder(left: StoredRunSummary, right: StoredRunSummary): number {
    return (
      activeFirst(left, right) ||
      (this.#index.rootPosition(left.runId) ?? 0) - (this.#index.rootPosition(right.runId) ?? 0)
    );
  }

  /** Insert or move one root into that order without re-sorting every root. */
  #placeRoot(summary: StoredRunSummary): void {
    const previous = this.#rootPositions.get(summary.runId);
    if (previous !== undefined) {
      this.#roots.splice(previous, 1);
      this.#rootPositions.delete(summary.runId);
    }
    let low = 0;
    let high = this.#roots.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (this.#rootOrder(this.#roots[middle], summary) <= 0) low = middle + 1;
      else high = middle;
    }
    this.#roots.splice(low, 0, summary);
    const from = previous === undefined ? low : Math.min(previous, low);
    for (let index = from; index < this.#roots.length; index += 1)
      this.#rootPositions.set(this.#roots[index].runId, index);
  }

  /** Merge a poll's new roots into the existing order without re-sorting every root. */
  #mergeRoots(added: StoredRunSummary[]): void {
    added.sort((left, right) => this.#rootOrder(left, right));
    const merged: StoredRunSummary[] = [];
    let position = 0;
    let next = 0;
    while (position < this.#roots.length || next < added.length) {
      const existing = this.#roots[position];
      if (next >= added.length || (existing && this.#rootOrder(existing, added[next]) <= 0)) {
        merged.push(existing);
        position += 1;
      } else {
        merged.push(added[next]);
        next += 1;
      }
    }
    this.#roots = merged;
    merged.forEach((run, index) => this.#rootPositions.set(run.runId, index));
  }

  /** Return false when this revision needs a fresh history index. */
  update(source: PipelineRunStoreSnapshot): boolean {
    if (this.source === source) return true;
    const affected = this.#index.update(source.runs);
    if (!affected) return false;
    let pipelinesChanged = false;
    const addedRoots: StoredRunSummary[] = [];
    for (const id of affected) {
      const run = this.#index.runById(id)!;
      const previous = this.#summaries.get(id);
      const summary = summarizeRun(run, this.#index);
      this.#summaries.set(id, summary);
      if (!previous) {
        this.#eventCount += summary.eventCount;
        pipelinesChanged = true;
        if (summary.rootRunId === id) addedRoots.push(summary);
        continue;
      }
      this.#eventCount += summary.eventCount - previous.eventCount;
      pipelinesChanged ||=
        previous.status !== summary.status || previous.pipelineId !== summary.pipelineId;
      if (summary.rootRunId !== id) continue;
      // Root order keys only on activity and start time; replace in place otherwise.
      if (previous.subtreeIsRunning !== summary.subtreeIsRunning) this.#placeRoot(summary);
      else {
        const position = this.#rootPositions.get(id);
        if (position !== undefined) this.#roots[position] = summary;
      }
    }
    if (addedRoots.length === 1) this.#placeRoot(addedRoots[0]);
    else if (addedRoots.length > 1) this.#mergeRoots(addedRoots);
    if (pipelinesChanged) this.#pipelines = summarizePipelines(this.#summaries.values());
    this.#definitions = source.definitions.map(summarizeDefinition);
    this.#search = undefined;
    this.source = source;
    return true;
  }

  #directChildren(runId: string): StoredRunSummary[] {
    return this.#index.childrenOf(runId).map((run) => this.#summaries.get(run.runId)!);
  }

  /**
   * One page of history. Without a pipeline, top-level runs whose subtree matches the
   * search. With one, that pipeline's runs at any depth whose own identifiers match.
   */
  workspace(
    revision: number,
    query = "",
    offset = 0,
    selectedRunId?: string | null,
    pipelineId = ""
  ): StudioSnapshot {
    let roots = this.#roots;
    if (query || pipelineId) {
      if (this.#search?.query !== query || this.#search.pipelineId !== pipelineId) {
        this.#search = {
          query,
          pipelineId,
          roots: pipelineId
            ? pipelineRuns(this.#summaries.values(), pipelineId, query)
            : matchingRoots(roots, this.#index.matchingRootIds(query)),
        };
      }
      roots = this.#search.roots;
    }
    const source = this.source;
    return {
      activeRunCount: source.activeRunCount,
      activeRootRuns: this.#roots
        .slice(0, STUDIO_ACTIVITY_LIVE_LIMIT)
        .filter((run) => run.subtreeIsRunning),
      hasMoreActiveRootRuns: this.#roots[STUDIO_ACTIVITY_LIVE_LIMIT]?.subtreeIsRunning ?? false,
      completedRunCount: source.completedRunCount,
      failedRunCount: source.failedRunCount,
      generatedAtMs: source.generatedAtMs,
      lastEventId: source.lastEventId,
      revision,
      runCount: source.runs.length,
      eventCount: this.#eventCount,
      rootRunCount: this.#roots.length,
      matchingRootCount: roots.length,
      definitions: this.#definitions,
      pipelines: this.#pipelines,
      liveRunIds: [],
      ...pageHistory(roots, offset),
      selectedRun: selectedRunId ? this.#summaries.get(selectedRunId) : undefined,
    };
  }

  detail(run: StoredPipelineRun): StudioRunDetail {
    const runId = run.runId;
    const stored = this.#index.runById(runId);
    const window = pageDirectChildren(
      this.#directChildren(runId),
      (stored ?? run).steps.map((step) => step.id),
      0
    );
    return {
      run,
      ancestors: this.#index.ancestorsOf(runId).map((run) => this.#summaries.get(run.runId)!),
      children: window.children,
      childCount: window.childCount,
      childSteps: window.childSteps,
      descendantCount: this.#index.descendantCount(runId),
    };
  }

  childRuns(runId: string, page: number): StudioChildRuns | undefined {
    const run = this.#index.runById(runId);
    if (!run) return undefined;
    const window = pageDirectChildren(
      this.#directChildren(runId),
      run.steps.map((step) => step.id),
      page
    );
    return { children: window.children, page, childCount: window.childCount };
  }

  hasRun(runId: string): boolean {
    return this.#summaries.has(runId);
  }

  /** Resolve logical agent turns, including resumed turns beyond the child-summary window. */
  agentTurnRuns(runId: string, turns: readonly number[]): Record<string, string> {
    const requested = new Set(turns.filter((turn) => turn > 0));
    return Object.fromEntries(
      this.#index
        .childrenOf(runId)
        .filter(
          (child) => child.agentTurn?.agentRunId === runId && requested.has(child.agentTurn.index)
        )
        .map((child) => [child.agentTurn!.index, child.runId])
    );
  }

  definition(pipelineId: string, definitionId?: string): StoredPipelineDefinition | undefined {
    return this.source.definitions.find(
      (entry) => entry.pipelineId === pipelineId && entry.identity?.definitionId === definitionId
    );
  }

  definitionRuns(
    pipelineId: string,
    definitionId?: string,
    offset = 0
  ): StudioDefinitionRuns | undefined {
    const runs = this.source.runs.filter(
      (run) =>
        run.pipelineId === pipelineId && run.definitionIdentity?.definitionId === definitionId
    );
    if (!runs.length) return undefined;
    const page = pageHistory(runs, offset);
    return {
      runs: page.runs.map((run) => this.#summaries.get(run.runId)!),
      offset: page.offset,
      runCount: runs.length,
    };
  }
}

function pageHistory<T>(runs: readonly T[], requestedOffset: number) {
  const lastPage = Math.max(0, Math.ceil(runs.length / STUDIO_HISTORY_PAGE_SIZE) - 1);
  const offset = Math.min(requestedOffset, lastPage * STUDIO_HISTORY_PAGE_SIZE);
  return { offset, runs: runs.slice(offset, offset + STUDIO_HISTORY_PAGE_SIZE) };
}

const matchingRoots = (roots: readonly StoredRunSummary[], matches: ReadonlySet<string>) =>
  roots.filter((run) => matches.has(run.runId));

const newestFirst = (left: StoredRunSummary, right: StoredRunSummary) =>
  right.startedAtMs - left.startedAtMs;

const activeFirst = (left: StoredRunSummary, right: StoredRunSummary) =>
  Number(right.subtreeIsRunning) - Number(left.subtreeIsRunning) || newestFirst(left, right);

function pipelineRuns(
  summaries: Iterable<StoredRunSummary>,
  pipelineId: string,
  query: string
): StoredRunSummary[] {
  const needle = query.toLowerCase();
  return [...summaries]
    .filter(
      (run) =>
        run.pipelineId === pipelineId &&
        (!needle ||
          run.runId.toLowerCase().includes(needle) ||
          Boolean(run.correlationId?.toLowerCase().includes(needle)))
    )
    .sort(activeFirst);
}

/** Per-pipeline activity for the navigation rail, most recently active first. */
export function summarizePipelines(summaries: Iterable<StoredRunSummary>): StudioPipelineSummary[] {
  const byPipeline = new Map<
    string,
    { topLevel: StoredRunSummary[]; nested: StoredRunSummary[] }
  >();
  for (const run of summaries) {
    const entry = byPipeline.get(run.pipelineId) ?? { topLevel: [], nested: [] };
    (run.rootRunId === run.runId ? entry.topLevel : entry.nested).push(run);
    byPipeline.set(run.pipelineId, entry);
  }
  return [...byPipeline]
    .map(([pipelineId, { topLevel, nested }]) => {
      const all = [...topLevel, ...nested];
      // A loop rather than Math.max(...): spreading every run can exceed the call stack.
      const latest = all.reduce((newest, run) =>
        run.startedAtMs > newest.startedAtMs ? run : newest
      );
      const runs = (topLevel.length ? topLevel : nested).sort(newestFirst);
      const latestFinished = runs.find((run) => run.status !== "running");
      const recent = runs
        .slice(0, STUDIO_PIPELINE_RECENT_RUNS)
        .map(({ runId, status }) => ({ runId, status }));
      return {
        pipelineId,
        topLevelRunCount: topLevel.length,
        nestedRunCount: nested.length,
        runningCount: all.filter((run) => run.status === "running").length,
        latestStartedAtMs: latest.startedAtMs,
        latestStatus: latest.status,
        latestFinished: latestFinished && {
          runId: latestFinished.runId,
          status: latestFinished.status,
        },
        recent,
      };
    })
    .sort((left, right) => right.latestStartedAtMs - left.latestStartedAtMs)
    .slice(0, STUDIO_PIPELINE_LIMIT);
}
