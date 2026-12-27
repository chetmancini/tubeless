/** Closed-open wall-clock interval in milliseconds, normalized to non-negative length. */
export interface TimeInterval {
  readonly startMs: number;
  readonly endMs: number;
}

/** Internal relative wait/active intervals carried across placed-child boundaries. */
export interface PlacedChildTiming {
  readonly wait: readonly TimeInterval[];
  readonly active: readonly TimeInterval[];
}

/** Internal collector for human wait and concurrent active intervals within a step or run. */
export interface HumanWaitRecorder {
  record(waitIntervals: readonly TimeInterval[], activeIntervals?: readonly TimeInterval[]): void;
}

export const HUMAN_WAIT_RECORDER: unique symbol = Symbol("tubeless.humanWaitRecorder");
const HUMAN_WAIT_TIMING: unique symbol = Symbol("tubeless.humanWaitTiming");

type HumanWaitScoped = { readonly [HUMAN_WAIT_RECORDER]?: HumanWaitRecorder };
type TimingCarrying = { readonly [HUMAN_WAIT_TIMING]?: PlacedChildTiming };

export function humanWaitRecorder(context: object): HumanWaitRecorder | undefined {
  return (context as HumanWaitScoped)[HUMAN_WAIT_RECORDER];
}

export function inheritHumanWait<T extends object>(context: object, target: T, dryRun: boolean): T {
  const recorder = dryRun ? undefined : humanWaitRecorder(context);
  return recorder ? Object.assign(target, { [HUMAN_WAIT_RECORDER]: recorder }) : target;
}

export function attachPlacedChildTiming<T extends object>(target: T, timing: PlacedChildTiming): T {
  Object.defineProperty(target, HUMAN_WAIT_TIMING, {
    value: timing,
    enumerable: false,
    configurable: true,
  });
  return target;
}

export function placedChildTiming(report: unknown): PlacedChildTiming | undefined {
  if (typeof report !== "object" || report === null) return undefined;
  return (report as TimingCarrying)[HUMAN_WAIT_TIMING];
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

function shiftIntervals(intervals: readonly TimeInterval[], deltaMs: number): TimeInterval[] {
  return intervals.map(({ startMs, endMs }) => ({
    startMs: startMs + deltaMs,
    endMs: endMs + deltaMs,
  }));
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

  finishRun(finishedAtMs: number): {
    activeDurationMs: number;
    humanWaitMs: number;
    relativeTiming?: PlacedChildTiming;
  } {
    const timing = computeTiming(this.startedAtMs, finishedAtMs, this.#runWait, this.#runActive);
    this.parentRecorder?.record(timing.waitIntervals, timing.activeIntervals);
    const relativeTiming =
      timing.waitIntervals.length > 0
        ? {
            wait: shiftIntervals(timing.waitIntervals, -this.startedAtMs),
            active: shiftIntervals(timing.activeIntervals, -this.startedAtMs),
          }
        : undefined;
    return {
      activeDurationMs: timing.activeDurationMs,
      humanWaitMs: timing.humanWaitMs,
      relativeTiming,
    };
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

interface PlacedReportShape {
  readonly startedAtMs?: number;
  readonly humanWaitMs?: number;
  readonly activeDurationMs?: number;
  readonly steps?: readonly {
    readonly startedAtMs?: number;
    readonly finishedAtMs?: number;
    readonly humanWaitMs?: number;
    readonly activeDurationMs?: number;
  }[];
}

function stepDerivedRelativeTiming(report: PlacedReportShape): PlacedChildTiming | undefined {
  if (
    report.startedAtMs === undefined ||
    !Number.isFinite(report.startedAtMs) ||
    !Array.isArray(report.steps) ||
    report.humanWaitMs === undefined
  ) {
    return undefined;
  }
  const wait: TimeInterval[] = [];
  const active: TimeInterval[] = [];
  for (const step of report.steps) {
    if (
      step.startedAtMs === undefined ||
      step.finishedAtMs === undefined ||
      !Number.isFinite(step.startedAtMs) ||
      !Number.isFinite(step.finishedAtMs) ||
      step.finishedAtMs <= step.startedAtMs
    ) {
      continue;
    }
    const interval = {
      startMs: step.startedAtMs - report.startedAtMs,
      endMs: step.finishedAtMs - report.startedAtMs,
    };
    const stepWait = step.humanWaitMs ?? 0;
    const stepActive = step.activeDurationMs ?? 0;
    if (stepWait > 0 && stepActive === 0) wait.push(interval);
    else if (stepWait === 0) active.push(interval);
    else return undefined;
  }
  const mergedWait = mergeIntervals(wait, 0);
  if (sumIntervals(mergedWait) !== report.humanWaitMs) return undefined;
  return { wait: mergedWait, active: mergeIntervals(active, 0) };
}

/** Propagate relative wait/active intervals (or fallback totals) from a placed remote child into the parent step. */
export function recordPlacedChildTiming<TReport extends PlacedReportShape>(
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
    const relative = placedChildTiming(report) ?? stepDerivedRelativeTiming(report);
    if (relative) {
      recorder.record(
        mergeIntervals(shiftIntervals(relative.wait, startMs), startMs, endMs),
        mergeIntervals(shiftIntervals(relative.active, startMs), startMs, endMs)
      );
      return report;
    }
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
