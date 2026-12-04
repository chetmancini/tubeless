import type { RunHistoryItem } from "./run-history.js";

/**
 * Split a new snapshot into recorded runs that changed and runs recorded since the last one.
 * Undefined when the snapshot rewrites recorded runs: removals, reordering, or new parent links
 * or start times invalidate the whole index.
 */
export function matchRunSnapshot<T extends RunHistoryItem>(
  currentRuns: readonly T[],
  nextRuns: readonly T[],
  recorded: ReadonlyMap<string, T>,
  parentOf: (runId: string) => string | undefined,
  childrenOf: (runId: string) => readonly T[]
): { appended: T[]; changed: T[] } | undefined {
  if (nextRuns.length < currentRuns.length || recorded.size !== currentRuns.length)
    return undefined;
  const changed: T[] = [];
  const appended: T[] = [];
  let remainingWork = currentRuns.length;
  let cursor = 0;
  for (const next of nextRuns) {
    const previous = currentRuns[cursor];
    if (previous !== undefined && next.runId === previous.runId) {
      if (next !== previous) {
        if (next.parentRunId !== previous.parentRunId || next.startedAtMs !== previous.startedAtMs)
          return undefined;
        remainingWork -= childrenOf(next.runId).length;
        let id: string | undefined = next.runId;
        while (id && recorded.has(id)) {
          if (--remainingWork < 0) return undefined;
          id = parentOf(id);
        }
        changed.push(next);
      }
      cursor += 1;
      continue;
    }
    if (recorded.has(next.runId)) return undefined;
    appended.push(next);
  }
  return cursor === currentRuns.length ? { appended, changed } : undefined;
}

/**
 * Resolve each appended run's parent, rejecting cycles and arrivals that would re-parent recorded
 * roots. A parent id that no recorded or appended run carries becomes a root and stays remembered
 * in `dangling` until that run arrives.
 */
export function planAppendedParents<T extends RunHistoryItem>(
  appended: readonly T[],
  recorded: ReadonlyMap<string, T>,
  unresolvedParentIds: ReadonlySet<string>
):
  | {
      appendedIds: ReadonlySet<string>;
      dangling: Set<string>;
      parents: Map<string, string | undefined>;
    }
  | undefined {
  const appendedIds = new Set(appended.map((run) => run.runId));
  if (appendedIds.size !== appended.length) return undefined;
  const parents = new Map<string, string | undefined>();
  const dangling = new Set<string>();
  for (const run of appended) {
    if (unresolvedParentIds.has(run.runId)) return undefined;
    const parentRunId = run.parentRunId;
    if (parentRunId === run.runId) return undefined;
    const unresolved =
      parentRunId !== undefined && !recorded.has(parentRunId) && !appendedIds.has(parentRunId);
    parents.set(run.runId, unresolved ? undefined : parentRunId);
    if (unresolved && parentRunId !== undefined) dangling.add(parentRunId);
  }
  for (const run of appended) {
    const seen = new Set<string>([run.runId]);
    let id = parents.get(run.runId);
    while (id !== undefined && appendedIds.has(id)) {
      if (seen.has(id)) return undefined;
      seen.add(id);
      id = parents.get(id);
    }
  }
  return { appendedIds, dangling, parents };
}
