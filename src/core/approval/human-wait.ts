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

function mergeIntervals(
  intervals: readonly TimeInterval[],
  minMs = -Infinity,
  maxMs = Infinity
): TimeInterval[] {
  if (intervals.length === 0 || maxMs <= minMs) return [];
  const valid: TimeInterval[] = [];
  for (const interval of intervals) {
    if (!Number.isFinite(interval.startMs) || !Number.isFinite(interval.endMs)) continue;
    const startMs = Math.max(minMs, interval.startMs);
    const endMs = Math.min(maxMs, interval.endMs);
    if (endMs > startMs) valid.push({ startMs, endMs });
  }
  valid.sort((left, right) => left.startMs - right.startMs || left.endMs - right.endMs);
  const merged: TimeInterval[] = [];
  for (const interval of valid) {
    const last = merged.at(-1);
    if (!last || interval.startMs > last.endMs) merged.push(interval);
    else if (interval.endMs > last.endMs)
      merged[merged.length - 1] = { startMs: last.startMs, endMs: interval.endMs };
  }
  return merged;
}

function sumIntervals(intervals: readonly TimeInterval[]): number {
  let total = 0;
  for (const interval of intervals) total += interval.endMs - interval.startMs;
  return total;
}

function invertIntervals(
  startMs: number,
  endMs: number,
  excluded: readonly TimeInterval[]
): TimeInterval[] {
  const gaps: TimeInterval[] = [];
  let cursor = startMs;
  for (const interval of excluded) {
    if (interval.startMs > cursor) gaps.push({ startMs: cursor, endMs: interval.startMs });
    cursor = interval.endMs;
  }
  if (cursor < endMs) gaps.push({ startMs: cursor, endMs });
  return gaps;
}

function computeTiming(
  startedAtMs: number,
  finishedAtMs: number,
  waitIntervals: readonly TimeInterval[],
  activeIntervals: readonly TimeInterval[]
) {
  const endMs = Math.max(startedAtMs, finishedAtMs);
  const bounded = Number.isFinite(startedAtMs) && Number.isFinite(endMs) && endMs > startedAtMs;
  const clampedWait = bounded ? mergeIntervals(waitIntervals, startedAtMs, endMs) : [];
  const clampedActive = bounded ? mergeIntervals(activeIntervals, startedAtMs, endMs) : [];
  const resolvedActive = bounded
    ? mergeIntervals([...invertIntervals(startedAtMs, endMs, clampedWait), ...clampedActive])
    : [];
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
    const entry = this.#attempts.get(attemptId) ?? { wait: [], active: [] };
    this.#attempts.set(attemptId, entry);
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
  context: (object & { readonly now?: () => number }) | undefined,
  work: () => Promise<T>
): Promise<T> {
  const recorder = context ? humanWaitRecorder(context) : undefined;
  if (!recorder) return work();
  const now = context?.now ?? Date.now;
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
