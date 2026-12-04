import type { StoredPipelineRun, StoredPipelineDefinition } from "./run-store.js";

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

export interface RunHistoryIndex<T extends RunHistoryItem> {
  readonly roots: readonly T[];
  /** Refresh unchanged topology; return affected summary IDs, or undefined to rebuild. */
  update(runs: readonly T[]): ReadonlySet<string> | undefined;
  ancestorsOf(runId: string | null | undefined): T[];
  /** The resolved immediate parent, without walking the ancestor chain. */
  parentOf(runId: string | null | undefined): T | undefined;
  childrenOf(runId: string): readonly T[];
  descendantCount(runId: string): number;
  matchingRootIds(query: string): ReadonlySet<string>;
  /** Position of a history root in snapshot order, used to keep tied roots stable. */
  rootPosition(runId: string): number | undefined;
  rootRunId(runId: string | null | undefined): string | null | undefined;
  runById(runId: string | null | undefined): T | undefined;
  subtreeIsRunning(runId: string): boolean;
  subtreeEventCount(runId: string): number;
}

/** Derived run hierarchy; updates reuse topology until membership, parents or ordering change. */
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
  for (const siblings of childrenByParentId.values()) {
    siblings.sort((left, right) => right.startedAtMs - left.startedAtMs);
    siblings.forEach((child, index) => childIndexById.set(child.runId, index));
  }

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

  return {
    roots,
    update(nextRuns) {
      if (runsById.size !== currentRuns.length) return undefined;
      const changed: T[] = [];
      const added: T[] = [];
      const addedById = new Map<string, T>();
      const seen = new Set<string>();
      // One unit per record keeps a wide rewrite cheaper as a rebuild.
      let remainingWork = currentRuns.length;
      // Records keep their snapshot order; only appended records may be interleaved.
      let cursor = 0;
      for (const next of nextRuns) {
        const previous = runsById.get(next.runId);
        if (!previous) {
          if (addedById.has(next.runId)) return undefined;
          addedById.set(next.runId, next);
          seen.add(next.runId);
          added.push(next);
          continue;
        }
        if (currentRuns[cursor]?.runId !== next.runId) return undefined;
        cursor += 1;
        seen.add(next.runId);
        if (next === previous) continue;
        if (next.parentRunId !== previous.parentRunId || next.startedAtMs !== previous.startedAtMs)
          return undefined;
        remainingWork -= childrenOf(next.runId).length;
        let id: string | undefined = next.runId;
        while (id && runsById.has(id)) {
          if (--remainingWork < 0) return undefined;
          id = parentIdByRunId.get(id);
        }
        changed.push(next);
      }
      // A record missing from `nextRuns` means history shrank; rebuild instead.
      if (seen.size !== runsById.size + added.length) return undefined;

      // Appended runs walk only their ancestor chain; cap that work as well.
      let remainingAdds = Math.max(16, nextRuns.length * 4);
      for (const next of added) {
        // Runs already recorded under this id would move from the history root
        // into the new record, which only a full rebuild resolves.
        if (childrenByParentId.has(next.runId) || next.parentRunId === next.runId) return undefined;
        const parent = next.parentRunId
          ? (addedById.get(next.parentRunId) ?? runsById.get(next.parentRunId))
          : undefined;
        // Appending in start order needs parents recorded before their children.
        if (parent && addedById.has(parent.runId) && parent.startedAtMs >= next.startedAtMs)
          return undefined;
        let ancestor = parent;
        while (ancestor) {
          if (--remainingAdds < 0) return undefined;
          ancestor = ancestor.parentRunId
            ? (addedById.get(ancestor.parentRunId) ?? runsById.get(ancestor.parentRunId))
            : undefined;
        }
      }
      // Parents start before their children, so this records ancestors first.
      added.sort((left, right) => left.startedAtMs - right.startedAtMs);

      const affected = new Set<string>();
      for (const next of changed) {
        const previous = runsById.get(next.runId)!;
        const eventDelta = next.eventCount - previous.eventCount;
        const runningDelta =
          Number(next.status === "running") - Number(previous.status === "running");
        runsById.set(next.runId, next);
        const rootIndex = rootIds.get(next.runId);
        if (rootIndex !== undefined) roots[rootIndex] = next;
        const parentId = parentIdByRunId.get(next.runId);
        if (parentId) childrenByParentId.get(parentId)![childIndexById.get(next.runId)!] = next;
        let id: string | undefined = next.runId;
        while (id && runsById.has(id)) {
          affected.add(id);
          subtreeEventsById.set(id, subtreeEventsById.get(id)! + eventDelta);
          subtreeRunningById.set(id, subtreeRunningById.get(id)! + runningDelta);
          id = parentIdByRunId.get(id);
        }
        // A parent's steps and agent metadata determine its direct children's origins.
        for (const child of childrenOf(next.runId)) affected.add(child.runId);
      }

      const dirtySiblings = new Set<string>();
      const addedRoots = new Set<string>();
      for (const next of added) {
        const parentId = next.parentRunId;
        const parentExists = parentId !== undefined && runsById.has(parentId);
        runsById.set(next.runId, next);
        parentIdByRunId.set(next.runId, parentId);
        if (parentId !== undefined) {
          const siblings = childrenByParentId.get(parentId);
          if (siblings) {
            let position = siblings.length;
            while (position > 0 && siblings[position - 1].startedAtMs < next.startedAtMs)
              position -= 1;
            siblings.splice(position, 0, next);
            dirtySiblings.add(parentId);
          } else {
            childrenByParentId.set(parentId, [next]);
            childIndexById.set(next.runId, 0);
          }
        }
        if (parentExists) {
          rootIdByRunId.set(next.runId, rootIdByRunId.get(parentId) ?? parentId);
        } else {
          rootIdByRunId.set(next.runId, next.runId);
          addedRoots.add(next.runId);
        }
        const running = next.status === "running" ? 1 : 0;
        descendantCountById.set(next.runId, 0);
        subtreeRunningById.set(next.runId, running);
        subtreeEventsById.set(next.runId, next.eventCount);
        affected.add(next.runId);
        let id = parentExists ? parentId : undefined;
        while (id && runsById.has(id)) {
          descendantCountById.set(id, descendantCountById.get(id)! + 1);
          subtreeRunningById.set(id, subtreeRunningById.get(id)! + running);
          subtreeEventsById.set(id, subtreeEventsById.get(id)! + next.eventCount);
          affected.add(id);
          id = parentIdByRunId.get(id);
        }
      }
      for (const parentId of dirtySiblings) {
        childrenByParentId
          .get(parentId)!
          .forEach((child, index) => childIndexById.set(child.runId, index));
      }
      if (addedRoots.size > 0) {
        // Merge in snapshot order like a fresh build, in one pass per poll.
        const merged: T[] = [];
        let rootCursor = 0;
        for (const run of nextRuns) {
          if (rootIds.has(run.runId)) merged.push(roots[rootCursor++]);
          else if (addedRoots.has(run.runId)) merged.push(run);
        }
        roots.length = 0;
        for (const run of merged) roots.push(run);
        roots.forEach((run, index) => rootIds.set(run.runId, index));
      }

      currentRuns = nextRuns;
      return affected;
    },
    ancestorsOf,
    childrenOf,
    parentOf,
    descendantCount(runId: string) {
      return descendantCountById.get(runId) ?? 0;
    },
    matchingRootIds,
    rootPosition(runId: string) {
      return rootIds.get(runId);
    },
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
