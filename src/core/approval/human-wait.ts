/** Closed-open wall-clock interval in milliseconds, normalized to non-negative length. */
export interface TimeInterval {
  readonly startMs: number;
  readonly endMs: number;
}

/** Internal collector for human wait and concurrent active intervals within a step or run. */
export interface HumanWaitRecorder {
  record(waitIntervals: readonly TimeInterval[], activeIntervals?: readonly TimeInterval[]): void;
}

export const HUMAN_WAIT_RECORDER: unique symbol = Symbol("tubeless.humanWaitRecorder");

type HumanWaitScoped = { readonly [HUMAN_WAIT_RECORDER]?: HumanWaitRecorder };

export function humanWaitRecorder(context: object): HumanWaitRecorder | undefined {
  return (context as HumanWaitScoped)[HUMAN_WAIT_RECORDER];
}

export function inheritHumanWait<T extends object>(context: object, target: T, dryRun: boolean): T {
  const recorder = dryRun ? undefined : humanWaitRecorder(context);
  return recorder ? Object.assign(target, { [HUMAN_WAIT_RECORDER]: recorder }) : target;
}

function clampIntervals(
  intervals: readonly TimeInterval[],
  minMs: number,
  maxMs: number
): TimeInterval[] {
  if (!Number.isFinite(minMs) || !Number.isFinite(maxMs) || maxMs <= minMs) return [];
  const clamped: TimeInterval[] = [];
  for (const interval of intervals) {
    if (!Number.isFinite(interval.startMs) || !Number.isFinite(interval.endMs)) continue;
    const startMs = Math.max(minMs, interval.startMs);
    const endMs = Math.min(maxMs, interval.endMs);
    if (endMs > startMs) clamped.push({ startMs, endMs });
  }
  return clamped;
}

function mergeIntervals(intervals: readonly TimeInterval[]): TimeInterval[] {
  if (intervals.length === 0) return [];
  const sorted = [...intervals].sort(
    (left, right) => left.startMs - right.startMs || left.endMs - right.endMs
  );
  const merged: TimeInterval[] = [];
  for (const interval of sorted) {
    if (interval.endMs <= interval.startMs) continue;
    const last = merged.at(-1);
    if (!last || interval.startMs > last.endMs) {
      merged.push({ startMs: interval.startMs, endMs: interval.endMs });
    } else if (interval.endMs > last.endMs) {
      merged[merged.length - 1] = { startMs: last.startMs, endMs: interval.endMs };
    }
  }
  return merged;
}

function sumIntervals(intervals: readonly TimeInterval[]): number {
  let total = 0;
  for (const interval of intervals) {
    if (interval.endMs > interval.startMs) total += interval.endMs - interval.startMs;
  }
  return total;
}

function subtractIntervals(
  source: readonly TimeInterval[],
  excluded: readonly TimeInterval[]
): TimeInterval[] {
  if (source.length === 0) return [];
  if (excluded.length === 0) return [...source];
  const remaining: TimeInterval[] = [];
  let excludedIndex = 0;
  for (const interval of source) {
    let cursor = interval.startMs;
    while (excludedIndex < excluded.length && excluded[excludedIndex].endMs <= cursor) {
      excludedIndex += 1;
    }
    let scan = excludedIndex;
    while (scan < excluded.length && excluded[scan].startMs < interval.endMs) {
      const cut = excluded[scan];
      if (cut.startMs > cursor) {
        remaining.push({ startMs: cursor, endMs: Math.min(cut.startMs, interval.endMs) });
      }
      cursor = Math.max(cursor, cut.endMs);
      if (cursor >= interval.endMs) break;
      scan += 1;
    }
    if (cursor < interval.endMs) {
      remaining.push({ startMs: cursor, endMs: interval.endMs });
    }
  }
  return remaining;
}

export interface ComputedTiming {
  readonly humanWaitMs: number;
  readonly activeDurationMs: number;
  readonly waitIntervals: readonly TimeInterval[];
  readonly activeIntervals: readonly TimeInterval[];
}

export function computeTiming(
  startedAtMs: number,
  finishedAtMs: number,
  waitIntervals: readonly TimeInterval[],
  activeIntervals: readonly TimeInterval[]
): ComputedTiming {
  const endMs = Math.max(startedAtMs, finishedAtMs);
  const wallMs = endMs - startedAtMs;
  const fullWindow: readonly TimeInterval[] = wallMs > 0 ? [{ startMs: startedAtMs, endMs }] : [];
  const clampedWait = mergeIntervals(clampIntervals(waitIntervals, startedAtMs, endMs));
  const clampedActive = mergeIntervals(clampIntervals(activeIntervals, startedAtMs, endMs));
  const resolvedActive = mergeIntervals([
    ...subtractIntervals(fullWindow, clampedWait),
    ...clampedActive,
  ]);
  const humanWaitMs = sumIntervals(clampedWait);
  const excludedWaitMs = sumIntervals(subtractIntervals(clampedWait, resolvedActive));
  const activeDurationMs = Math.max(0, wallMs - excludedWaitMs);
  return {
    humanWaitMs,
    activeDurationMs,
    waitIntervals: clampedWait,
    activeIntervals: resolvedActive,
  };
}

/** Measure time spent awaiting human input and report it to the enclosing step/run timing recorder. */
export async function measureHumanWait<T>(
  context: object & { readonly now?: () => number },
  work: () => Promise<T>
): Promise<T> {
  const recorder = humanWaitRecorder(context);
  if (!recorder) return work();
  const now = context.now ?? Date.now;
  const startMs = now();
  try {
    return await work();
  } finally {
    const endMs = now();
    if (endMs > startMs) recorder.record([{ startMs, endMs }]);
  }
}

/** Propagate serialized human wait and active duration from a placed remote child into the parent step. */
export async function recordPlacedChildTiming<
  TReport extends { readonly humanWaitMs?: number; readonly activeDurationMs?: number },
>(
  context: object & { readonly now?: () => number },
  startMs: number,
  placed: Promise<TReport>
): Promise<TReport> {
  const recorder = humanWaitRecorder(context);
  if (!recorder) return placed;
  const now = context.now ?? Date.now;
  const report = await placed;
  const endMs = Math.max(startMs, now());
  if (report.humanWaitMs !== undefined && Number.isFinite(report.humanWaitMs)) {
    const wallMs = endMs - startMs;
    const waitMs = Math.min(wallMs, Math.max(0, report.humanWaitMs));
    const activeMs =
      report.activeDurationMs !== undefined && Number.isFinite(report.activeDurationMs)
        ? Math.min(wallMs, Math.max(0, report.activeDurationMs))
        : Math.max(0, wallMs - waitMs);
    recorder.record(
      waitMs > 0 ? [{ startMs, endMs: startMs + waitMs }] : [],
      activeMs > 0 ? [{ startMs: endMs - activeMs, endMs }] : []
    );
  }
  return report;
}
