import type { StoredPipelineRun, StoredPipelineDefinition } from "./run-store.js";
import { sortIfUnordered } from "../utilities/collections.js";

interface RunHistoryItem {
  readonly runId: string;
  readonly pipelineId: string;
  readonly correlationId?: string;
  readonly parentRunId?: string;
  readonly startedAtMs: number;
  readonly status: StoredPipelineRun["status"];
  readonly eventCount: number;
}

/** Where a nested run started inside its parent run, as far as the trace identifies it. */
export interface StoredRunOrigin {
  /** Parent step that started the run; omitted when the trace cannot attribute it uniquely. */
  stepId?: string;
  itemKey?: string;
  /** One-based iteration of an iterated child pipeline. */
  iteration?: number;
}

export interface StoredRunSummary extends RunHistoryItem {
  dryRun: boolean;
  durationMs?: number;
  eventCount: number;
  subtreeEventCount: number;
  stepCount: number;
  rootRunId: string;
  descendantCount: number;
  subtreeIsRunning: boolean;
  activity: { count: number; names: string[]; message?: string };
  origin?: StoredRunOrigin;
}

export type StoredDefinitionSummary = Omit<
  StoredPipelineDefinition,
  "steps" | "targetIds" | "snapshot"
>;

interface RunAttribution {
  stepId?: string;
  /** Whether the starting invocation keyed this run, rather than passing on its parent's key. */
  assignsItemKey: boolean;
}

/**
 * Attribute a nested run to the parent step that started it. Iterations, agent tool calls,
 * and helper-started children record explicit links. Recordings without `parentStepId`
 * match the step that declares the child pipeline, using execution windows only to
 * separate steps that share one child pipeline.
 */
function attributeRun(run: StoredPipelineRun, parent: StoredPipelineRun): RunAttribution {
  if (run.iteration) return { stepId: run.iteration.stepId, assignsItemKey: false };
  const callAttemptId =
    run.agentCall?.parentAttemptId ??
    parent.agentTurn?.calls.find((call) => call.callId === run.itemKey)?.parentAttemptId;
  if (run.parentStepId !== undefined) {
    const step = parent.steps.find((entry) => entry.id === run.parentStepId);
    // Agent tool calls key their child run by call ID; fan-outs key each item.
    const assignsItemKey = callAttemptId !== undefined || step?.nestedPipeline?.mode === "for-each";
    return { stepId: run.parentStepId, assignsItemKey };
  }
  if (callAttemptId !== undefined) {
    const step = parent.steps.find((entry) => entry.attempt?.attemptId === callAttemptId);
    return { stepId: step?.id, assignsItemKey: true };
  }
  const candidates = parent.steps.filter(
    (step) => step.nestedPipeline?.pipelineId === run.pipelineId
  );
  if (candidates.length === 0) {
    // Without a declaring step, only a key that differs from the parent's is provably new.
    return { assignsItemKey: run.itemKey !== parent.itemKey };
  }
  const active =
    candidates.length === 1
      ? candidates
      : candidates.filter(
          (step) =>
            step.startedAtMs !== undefined &&
            step.startedAtMs <= run.startedAtMs &&
            (step.finishedAtMs ?? Number.POSITIVE_INFINITY) >= run.startedAtMs
        );
  const step = active.length === 1 ? active[0] : undefined;
  // Fan-out steps key each child by item, even when the key repeats the parent's;
  // single and iterated children inherit their parent's key.
  const assignsItemKey = (step ? [step] : candidates).every(
    (entry) => entry.nestedPipeline?.mode === "for-each"
  );
  return { stepId: step?.id, assignsItemKey };
}

function runOrigin(
  run: StoredPipelineRun,
  index: RunHistoryIndex<StoredPipelineRun>
): StoredRunOrigin | undefined {
  const parent = index.parentOf(run.runId);
  if (!parent) return undefined;
  const origin: StoredRunOrigin = {};
  const { stepId, assignsItemKey } = attributeRun(run, parent);
  if (stepId !== undefined) origin.stepId = stepId;
  if (run.itemKey !== undefined && assignsItemKey) origin.itemKey = run.itemKey;
  if (run.iteration) origin.iteration = run.iteration.index;
  return Object.keys(origin).length ? origin : undefined;
}

export function summarizeRun(
  run: StoredPipelineRun,
  index: RunHistoryIndex<StoredPipelineRun>
): StoredRunSummary {
  const active = run.steps.filter((step) => step.status === "running");
  const summary: StoredRunSummary = {
    runId: run.runId,
    pipelineId: run.pipelineId,
    correlationId: run.correlationId,
    parentRunId: run.parentRunId,
    startedAtMs: run.startedAtMs,
    status: run.status,
    dryRun: run.dryRun,
    durationMs: run.durationMs,
    eventCount: run.eventCount,
    subtreeEventCount: index.subtreeEventCount(run.runId),
    stepCount: run.steps.length,
    rootRunId: index.rootRunId(run.runId)!,
    descendantCount: index.descendantCount(run.runId),
    subtreeIsRunning: index.subtreeIsRunning(run.runId),
    activity: {
      count: active.length,
      names: active.slice(0, 3).map((step) => step.name || step.id),
      message: active[0]?.progress?.message,
    },
  };
  const origin = runOrigin(run, index);
  if (origin) summary.origin = origin;
  return summary;
}

export function summarizeDefinition(definition: StoredPipelineDefinition): StoredDefinitionSummary {
  const { snapshot: _snapshot, steps: _steps, targetIds: _targets, ...summary } = definition;
  return summary;
}

const EMPTY_RUNS: readonly never[] = [];

function newestFirst(left: RunHistoryItem, right: RunHistoryItem): number {
  return right.startedAtMs - left.startedAtMs;
}

export interface RunHistoryIndex<T extends RunHistoryItem> {
  readonly roots: readonly T[];
  /** Refresh existing and added runs; return affected summary IDs, or undefined to rebuild. */
  update(runs: readonly T[]): ReadonlySet<string> | undefined;
  ancestorsOf(runId: string | null | undefined): T[];
  /** The resolved immediate parent, without walking the ancestor chain. */
  parentOf(runId: string | null | undefined): T | undefined;
  childrenOf(runId: string): readonly T[];
  descendantCount(runId: string): number;
  matchingRootIds(query: string): ReadonlySet<string>;
  rootRunId(runId: string | null | undefined): string | null | undefined;
  runById(runId: string | null | undefined): T | undefined;
  subtreeIsRunning(runId: string): boolean;
  subtreeEventCount(runId: string): number;
}

/** Derived run hierarchy; updates reuse topology for existing runs and link new runs. */
export function createRunHistoryIndex<T extends RunHistoryItem>(
  runs: readonly T[]
): RunHistoryIndex<T> {
  let currentRuns = runs;
  const runsById = new Map<string, T>();
  const childrenByParentId = new Map<string, T[]>();
  const parentIdByRunId = new Map<string, string | undefined>();
  for (const run of runs) {
    if (!runsById.has(run.runId)) runsById.set(run.runId, run);
    const parentRunId = run.parentRunId;
    if (!parentIdByRunId.has(run.runId)) parentIdByRunId.set(run.runId, parentRunId);
  }

  // Break one edge per malformed parent cycle so every recorded run remains
  // reachable from a history root.
  const resolvedParents = new Set<string>();
  for (const run of runs) {
    if (resolvedParents.has(run.runId)) continue;
    const path: string[] = [];
    const onPath = new Set<string>();
    let currentId: string | undefined = run.runId;
    while (currentId && runsById.has(currentId) && !resolvedParents.has(currentId)) {
      if (onPath.has(currentId)) {
        parentIdByRunId.set(currentId, undefined);
        break;
      }
      onPath.add(currentId);
      path.push(currentId);
      currentId = parentIdByRunId.get(currentId);
    }
    for (const id of path) resolvedParents.add(id);
  }

  for (const run of runs) {
    const parentRunId = parentIdByRunId.get(run.runId);
    if (!parentRunId) continue;
    const siblings = childrenByParentId.get(parentRunId);
    if (siblings) siblings.push(run);
    else childrenByParentId.set(parentRunId, [run]);
  }
  const childIndexById = new Map<string, number>();
  function indexSiblings(siblings: T[]): void {
    sortIfUnordered(siblings, newestFirst);
    siblings.forEach((child, index) => childIndexById.set(child.runId, index));
  }
  for (const siblings of childrenByParentId.values()) indexSiblings(siblings);

  const roots: T[] = [];
  const rootIds = new Map<string, number>();
  for (const run of runs) {
    const parentRunId = parentIdByRunId.get(run.runId);
    if (parentRunId && runsById.has(parentRunId)) continue;
    rootIds.set(run.runId, roots.length);
    roots.push(run);
  }

  const rootIdByRunId = new Map<string, string | undefined>();
  for (const run of runs) {
    if (rootIdByRunId.has(run.runId)) continue;
    const path: string[] = [];
    let currentId: string | undefined = run.runId;
    let resolved: string | undefined;
    while (currentId) {
      if (rootIdByRunId.has(currentId)) {
        resolved = rootIdByRunId.get(currentId);
        break;
      }
      if (rootIds.has(currentId)) {
        resolved = currentId;
        break;
      }
      path.push(currentId);
      const parentRunId = parentIdByRunId.get(currentId);
      if (!parentRunId || !runsById.has(parentRunId)) {
        resolved = currentId;
        break;
      }
      currentId = parentRunId;
    }
    if (resolved !== undefined) rootIdByRunId.set(resolved, resolved);
    for (const id of path) rootIdByRunId.set(id, resolved);
  }

  const descendantCountById = new Map<string, number>();
  const subtreeRunningById = new Map<string, number>();
  const subtreeEventsById = new Map<string, number>();
  for (const run of runs) {
    if (descendantCountById.has(run.runId)) continue;
    const stack: { exiting: boolean; id: string }[] = [{ exiting: false, id: run.runId }];
    while (stack.length > 0) {
      const frame = stack.pop();
      if (!frame) break;
      if (frame.exiting) {
        let count = 0;
        let running = Number(runsById.get(frame.id)?.status === "running");
        let events = runsById.get(frame.id)?.eventCount ?? 0;
        for (const child of childrenByParentId.get(frame.id) ?? EMPTY_RUNS) {
          const childCount = descendantCountById.get(child.runId);
          if (childCount === undefined) continue;
          count += 1 + childCount;
          running += subtreeRunningById.get(child.runId) ?? 0;
          events += subtreeEventsById.get(child.runId) ?? 0;
        }
        descendantCountById.set(frame.id, count);
        subtreeRunningById.set(frame.id, running);
        subtreeEventsById.set(frame.id, events);
        continue;
      }
      if (descendantCountById.has(frame.id)) continue;
      stack.push({ exiting: true, id: frame.id });
      for (const child of childrenByParentId.get(frame.id) ?? EMPTY_RUNS) {
        if (!descendantCountById.has(child.runId)) {
          stack.push({ exiting: false, id: child.runId });
        }
      }
    }
  }

  function runById(runId: string | null | undefined) {
    return runId == null ? undefined : runsById.get(runId);
  }
  function childrenOf(runId: string): readonly T[] {
    return childrenByParentId.get(runId) ?? EMPTY_RUNS;
  }
  function parentOf(runId: string | null | undefined) {
    const parentRunId = runId == null ? undefined : parentIdByRunId.get(runId);
    return parentRunId ? runsById.get(parentRunId) : undefined;
  }
  function ancestorsOf(runId: string | null | undefined) {
    const ancestors: T[] = [];
    let current = runById(runId);
    while (current) {
      const parent = parentOf(current.runId);
      if (!parent) break;
      ancestors.unshift(parent);
      current = parent;
    }
    return ancestors;
  }
  function matchingRootIds(query: string): ReadonlySet<string> {
    const needle = query.toLowerCase();
    const matched = new Set<string>();
    if (!needle) {
      for (const root of roots) matched.add(root.runId);
      return matched;
    }
    for (const run of currentRuns) {
      if (
        !run.pipelineId.toLowerCase().includes(needle) &&
        !run.runId.toLowerCase().includes(needle) &&
        !run.correlationId?.toLowerCase().includes(needle)
      ) {
        continue;
      }
      const rootId = rootIdByRunId.get(run.runId);
      if (rootId) matched.add(rootId);
    }
    return matched;
  }

  function refreshLists(nextRuns: readonly T[], added: ReadonlyMap<string, T>): void {
    const newSiblings = new Map<string, T[]>();
    let addedRoots = false;
    for (const run of added.values()) {
      const parentId = run.parentRunId;
      if (parentId) newSiblings.set(parentId, []);
      if (!parentId || !runsById.has(parentId)) addedRoots = true;
    }
    if (addedRoots) roots.length = 0;
    // The source already supplies newest-first order, including ties, in Studio.
    for (const run of nextRuns) {
      const parentId = parentIdByRunId.get(run.runId);
      if (parentId) newSiblings.get(parentId)?.push(run);
      if (addedRoots && (!parentId || !runsById.has(parentId))) {
        rootIds.set(run.runId, roots.length);
        roots.push(run);
      }
    }
    for (const [parentId, siblings] of newSiblings) {
      indexSiblings(siblings);
      childrenByParentId.set(parentId, siblings);
    }
  }

  function update(nextRuns: readonly T[]): ReadonlySet<string> | undefined {
    const affected = new Set<string>();
    if (nextRuns === currentRuns) return affected;
    if (nextRuns.length < currentRuns.length || runsById.size !== currentRuns.length)
      return undefined;

    const changed: T[] = [];
    const added = new Map<string, T>();
    let position = 0;
    for (const next of nextRuns) {
      const previous = currentRuns[position];
      if (next.runId === previous?.runId) {
        position += 1;
        if (next === previous) continue;
        if (next.parentRunId !== previous.parentRunId || next.startedAtMs !== previous.startedAtMs)
          return undefined;
        changed.push(next);
      } else {
        // An arriving parent of an existing orphan changes that orphan's entire subtree.
        if (runsById.has(next.runId) || added.has(next.runId) || childrenByParentId.has(next.runId))
          return undefined;
        added.set(next.runId, next);
      }
    }
    if (position !== currentRuns.length) return undefined;

    // Bound ancestor walks before mutating. This also rejects cycles among new runs.
    let remainingWork = nextRuns.length * 2;
    function canWalk(runId: string): boolean {
      let id: string | undefined = runId;
      while (id && (runsById.has(id) || added.has(id))) {
        if (--remainingWork < 0) return false;
        id = added.get(id)?.parentRunId ?? parentIdByRunId.get(id);
      }
      return true;
    }
    for (const run of changed) {
      remainingWork -= childrenOf(run.runId).length;
      if (!canWalk(run.runId)) return undefined;
    }
    for (const id of added.keys()) if (!canWalk(id)) return undefined;

    function applyDelta(next: T, previous?: T): void {
      const eventDelta = next.eventCount - (previous?.eventCount ?? 0);
      const runningDelta =
        Number(next.status === "running") - Number(previous?.status === "running");
      let id: string | undefined = next.runId;
      let rootId = next.runId;
      while (id && runsById.has(id)) {
        affected.add(id);
        subtreeEventsById.set(id, (subtreeEventsById.get(id) ?? 0) + eventDelta);
        subtreeRunningById.set(id, (subtreeRunningById.get(id) ?? 0) + runningDelta);
        if (!previous && id !== next.runId)
          descendantCountById.set(id, (descendantCountById.get(id) ?? 0) + 1);
        rootId = id;
        id = parentIdByRunId.get(id);
      }
      if (!previous) rootIdByRunId.set(next.runId, rootId);
    }

    for (const next of changed) {
      const previous = runsById.get(next.runId)!;
      runsById.set(next.runId, next);
      const rootIndex = rootIds.get(next.runId);
      if (rootIndex !== undefined) roots[rootIndex] = next;
      const parentId = parentIdByRunId.get(next.runId);
      if (parentId) childrenByParentId.get(parentId)![childIndexById.get(next.runId)!] = next;
      applyDelta(next, previous);
      // A parent's steps and agent metadata determine its direct children's origins.
      for (const child of childrenOf(next.runId)) affected.add(child.runId);
    }
    if (added.size) {
      for (const run of added.values()) {
        runsById.set(run.runId, run);
        parentIdByRunId.set(run.runId, run.parentRunId);
      }
      for (const run of added.values()) applyDelta(run);
      refreshLists(nextRuns, added);
    }
    currentRuns = nextRuns;
    return affected;
  }

  return {
    roots,
    update,
    ancestorsOf,
    childrenOf,
    parentOf,
    descendantCount(runId: string) {
      return descendantCountById.get(runId) ?? 0;
    },
    matchingRootIds,
    rootRunId(runId: string | null | undefined) {
      return runId == null ? runId : (rootIdByRunId.get(runId) ?? runId);
    },
    runById,
    subtreeIsRunning(runId: string) {
      return (subtreeRunningById.get(runId) ?? 0) > 0;
    },
    subtreeEventCount(runId: string) {
      return subtreeEventsById.get(runId) ?? 0;
    },
  };
}
