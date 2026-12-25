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

interface ComputedTiming {
  readonly humanWaitMs: number;
  readonly activeDurationMs: number;
  readonly waitIntervals: readonly TimeInterval[];
  readonly activeIntervals: readonly TimeInterval[];
}

function computeTiming(
  startedAtMs: number,
  finishedAtMs: number,
  waitIntervals: readonly TimeInterval[],
  activeIntervals: readonly TimeInterval[]
): ComputedTiming {
  const endMs = Math.max(startedAtMs, finishedAtMs);
  const fullWindow: readonly TimeInterval[] =
    endMs > startedAtMs ? [{ startMs: startedAtMs, endMs }] : [];
  const clampedWait = mergeIntervals(clampIntervals(waitIntervals, startedAtMs, endMs));
  const clampedActive = mergeIntervals(clampIntervals(activeIntervals, startedAtMs, endMs));
  const resolvedActive = mergeIntervals([
    ...subtractIntervals(fullWindow, clampedWait),
    ...clampedActive,
  ]);
  return {
    humanWaitMs: sumIntervals(clampedWait),
    activeDurationMs: sumIntervals(resolvedActive),
    waitIntervals: clampedWait,
    activeIntervals: resolvedActive,
  };
}

/** Tracks per-attempt and run-level human wait vs active execution intervals for one pipeline run. */
export class RunTimingTracker {
  readonly #attempts = new Map<string, { wait: TimeInterval[]; active: TimeInterval[] }>();
  readonly #runWait: TimeInterval[] = [];
  readonly #runActive: TimeInterval[] = [];

  constructor(
    readonly startedAtMs: number,
    readonly parentRecorder?: HumanWaitRecorder
  ) {}

  recordAttempt(
    attemptId: string,
    waitIntervals: readonly TimeInterval[],
    activeIntervals: readonly TimeInterval[] = []
  ): void {
    let entry = this.#attempts.get(attemptId);
    if (!entry) {
      entry = { wait: [], active: [] };
      this.#attempts.set(attemptId, entry);
    }
    entry.wait.push(...waitIntervals);
    entry.active.push(...activeIntervals);
  }

  finishAttempt(
    attempt: { readonly attemptId: string; readonly startedAtMs: number } | undefined,
    finishedAtMs: number
  ): { activeDurationMs: number; humanWaitMs: number } | undefined {
    if (!attempt) return undefined;
    const recorded = this.#attempts.get(attempt.attemptId);
    this.#attempts.delete(attempt.attemptId);
    const timing = computeTiming(
      attempt.startedAtMs,
      finishedAtMs,
      recorded?.wait ?? [],
      recorded?.active ?? []
    );
    this.#runWait.push(...timing.waitIntervals);
    this.#runActive.push(...timing.activeIntervals);
    return { activeDurationMs: timing.activeDurationMs, humanWaitMs: timing.humanWaitMs };
  }

  finishRun(finishedAtMs: number): { activeDurationMs: number; humanWaitMs: number } {
    const timing = computeTiming(this.startedAtMs, finishedAtMs, this.#runWait, this.#runActive);
    this.parentRecorder?.record(timing.waitIntervals, timing.activeIntervals);
    return { activeDurationMs: timing.activeDurationMs, humanWaitMs: timing.humanWaitMs };
  }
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
export function recordPlacedChildTiming<
  TReport extends { readonly humanWaitMs?: number; readonly activeDurationMs?: number },
>(
  context: object & { readonly now?: () => number },
  invoke: () => Promise<TReport> | undefined
): Promise<TReport> | undefined {
  const recorder = humanWaitRecorder(context);
  if (!recorder) return invoke();
  const now = context.now ?? Date.now;
  const startMs = now();
  const placed = invoke();
  if (!placed) return undefined;
  return placed.then((report) => {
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
  });
}
