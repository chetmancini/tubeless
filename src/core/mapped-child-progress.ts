/**
 * Live state for a `forEachPipeline` fan-out. Domain-agnostic: items can be
 * shards, URLs, files, jobs, or anything else the parent maps over.
 *
 * Runtime-free: presentation data only.
 */
export interface MappedChildProgressSnapshot {
  /** Item key → short status label for currently in-flight children. */
  readonly active: ReadonlyMap<string, string>;
  /** Configured concurrency bound for the fan-out. */
  readonly concurrency: number;
  readonly failedItems: number;
  readonly finishedItems: number;
  readonly itemCount: number;
  /** Maximum selected child steps per item seen so far. */
  readonly stepsPerItem: number;
  /** Total selected child steps across the item plans discovered so far. */
  readonly plannedChildSteps?: number;
  /** Number of item plans included in `plannedChildSteps`. */
  readonly plannedItems?: number;
  /** Cumulative terminal child steps across all items. */
  readonly terminalChildSteps: number;
  /** Optional one-off note (e.g. the item that just finished or failed). */
  readonly spotlight?: string;
}

type PlannedProgressSnapshot = MappedChildProgressSnapshot &
  Required<Pick<MappedChildProgressSnapshot, "plannedItems" | "plannedChildSteps">>;

export interface MappedChildProgressUnits {
  completed: number;
  total: number;
}

export interface FormatMappedChildProgressOptions {
  /**
   * Max in-flight item labels embedded in the one-line summary message.
   * Defaults to `0` — prefer `details` rows for multi-line reporters.
   * Set > 0 when a plain/one-line consumer needs samples in `message`.
   */
  sampleLimit?: number;
  /**
   * Plural noun for the mapped work unit in the default message.
   * Defaults to `"items"`. Domain packages pass their own label
   * (`"shards"`, `"images"`, `"editions"`) without custom formatters.
   */
  itemNoun?: string;
}

/**
 * Resolve determinate progress units for a mapped fan-out.
 *
 * When every item plan is known, progress advances on terminal child steps
 * using the exact sum of selected steps across items. The transition preserves
 * the prior item-level completion fraction, rounding up when necessary, so a
 * newly discovered denominator cannot make the reporter move backward. Until
 * then it falls back to item-level accounting.
 */
export function mappedChildProgressUnits(
  snapshot: PlannedProgressSnapshot
): MappedChildProgressUnits {
  if (snapshot.itemCount <= 0) {
    return { completed: 0, total: 0 };
  }
  const { itemCount, plannedItems, plannedChildSteps } = snapshot;
  const completedItems = Math.min(snapshot.finishedItems + snapshot.failedItems, itemCount);
  if (plannedItems < itemCount || plannedChildSteps <= 0) {
    return { completed: completedItems, total: itemCount };
  }
  const preservedItemProgress = Math.ceil((completedItems * plannedChildSteps) / itemCount);
  return {
    completed: Math.min(
      plannedChildSteps,
      Math.max(snapshot.terminalChildSteps, preservedItemProgress)
    ),
    total: plannedChildSteps,
  };
}

/**
 * Default domain-neutral one-line summary for mapped children.
 *
 * Example (no samples):
 * `3/10 items · 4 running (max 8)`
 *
 * Example with `sampleLimit: 2`:
 * `3/10 items · 4 running (max 8) · shard-a/parse · shard-b/write · +2 more`
 */
export function formatMappedChildProgressMessage(
  snapshot: MappedChildProgressSnapshot,
  options: FormatMappedChildProgressOptions = {}
): string {
  const noun = options.itemNoun?.trim() || "items";
  if (snapshot.itemCount <= 0) {
    return `0 ${noun}`;
  }

  const sampleLimit = Math.max(0, Math.floor(options.sampleLimit ?? 0));
  const runningEntries = [...snapshot.active.entries()].sort(([left], [right]) =>
    left.localeCompare(right)
  );
  const runningSample = runningEntries
    .slice(0, sampleLimit)
    .map(([itemKey, label]) => `${itemKey}/${label}`)
    .join(" · ");
  const overflow =
    sampleLimit > 0 && runningEntries.length > sampleLimit
      ? ` · +${runningEntries.length - sampleLimit} more`
      : "";

  const settled = snapshot.finishedItems + snapshot.failedItems;
  const parts = [
    `${snapshot.finishedItems}/${snapshot.itemCount} ${noun}`,
    snapshot.failedItems > 0 ? `${snapshot.failedItems} failed` : null,
    snapshot.active.size > 0
      ? `${snapshot.active.size} running (max ${snapshot.concurrency})`
      : settled >= snapshot.itemCount
        ? null
        : "starting",
    runningSample ? `${runningSample}${overflow}` : null,
    snapshot.spotlight,
  ].filter((part): part is string => Boolean(part));

  return parts.join(" · ");
}

export interface ToMappedChildStepProgressOptions extends FormatMappedChildProgressOptions {
  /**
   * Cap visible item groups, including the final snapshot.
   * By default, live snapshots show up to 32 groups and the final snapshot shows all.
   * Larger caps increase per-event presentation work.
   */
  detailLimit?: number;
  /**
   * Replace the default message while keeping the same completed/total units.
   * Use this for domain labels without forking the fan-out runner.
   *
   * @example
   * formatMessage: (s) => `${s.finishedItems}/${s.itemCount} images`
   */
  formatMessage?: (
    snapshot: MappedChildProgressSnapshot,
    units: MappedChildProgressUnits
  ) => string;
}

/** Build progress counts and a summary; the child projector owns detail rows. */
export function mappedChildProgressSummary(
  snapshot: PlannedProgressSnapshot,
  options: ToMappedChildStepProgressOptions = {}
) {
  const units = mappedChildProgressUnits(snapshot);
  const message =
    options.formatMessage?.(snapshot, units) ??
    formatMappedChildProgressMessage(snapshot, {
      itemNoun: options.itemNoun,
      sampleLimit: options.sampleLimit,
    });
  const total =
    snapshot.itemCount === 0
      ? 0
      : Math.max(1, units.total === 0 ? snapshot.itemCount : units.total);
  return {
    completed: units.completed,
    total,
    message,
  };
}
