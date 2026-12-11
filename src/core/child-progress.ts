import type { PipelineTraceEvent } from "../tracing/tracing.js";
import {
  PIPELINE_FAN_OUT_TEXT_LIMIT,
  PIPELINE_TRACE_STRING_LIMIT,
} from "../tracing/tracing-constants.js";
import type {
  PipelineContext,
  PipelineHooks,
  PipelinePlan,
  PipelinePlanStep,
  PipelineStepSkipReason,
  PipelineStepProgress,
  PipelineStepProgressDetail,
  PipelineStepStatus,
} from "./pipeline-types.js";
import { hasVisibleStepProgress } from "./progress.js";
import {
  mappedChildProgressSummary,
  type ToMappedChildStepProgressOptions,
} from "./mapped-child-progress.js";

const LIVE_FAN_OUT_GROUP_LIMIT = 32;

export function hasProgressObserver(context: PipelineContext): boolean {
  const hooks = Array.isArray(context.hooks) ? context.hooks : [context.hooks];
  return (
    Boolean(context.tracing) || hooks.some((hook) => hook?.onStepProgress || hook?.onStepStatus)
  );
}

type ReportProgress = (progress: PipelineStepProgress) => void;

type ChildProgressStatus = {
  step: Pick<PipelinePlanStep, "id" | "name">;
  outputSource?: PipelineStepProgressDetail["outputSource"];
} & (
  | { status: "planned" | "completed" }
  | { status: "running"; progress?: PipelineStepProgress }
  | { status: "skipped"; reason: PipelineStepSkipReason; message?: string }
  | { status: "failed" | "cancelled"; error: { message: string } }
);

function sameChildProgress(
  left: PipelineStepProgress | undefined,
  right: PipelineStepProgress | undefined
): boolean {
  if (left === right) return true;
  if (
    !left ||
    !right ||
    !Object.is(left.completed, right.completed) ||
    !Object.is(left.total, right.total) ||
    left.message !== right.message
  )
    return false;
  if (left.details === right.details) return true;
  const leftDetails = left.details ?? [];
  const rightDetails = right.details ?? [];
  return (
    leftDetails.length === rightDetails.length &&
    leftDetails.every((row, index) => {
      const other = rightDetails[index];
      return (
        row === other ||
        (row.id === other.id &&
          row.name === other.name &&
          Object.is(row.depth, other.depth) &&
          Object.is(row.completed, other.completed) &&
          Object.is(row.total, other.total) &&
          row.label === other.label &&
          row.status === other.status &&
          row.outputSource === other.outputSource)
      );
    })
  );
}

function sameChildStatus(left: PipelineStepStatus, right: PipelineStepStatus): boolean {
  if (left.status !== right.status) return false;
  if (left.status === "planned" || right.status === "planned") return true;
  if (left.attemptId !== right.attemptId || left.outputSource !== right.outputSource) return false;
  if (left.status === "running" || right.status === "running") {
    return (
      left.status === "running" &&
      right.status === "running" &&
      sameChildProgress(left.progress, right.progress)
    );
  }
  return left.finishedAtMs === right.finishedAtMs;
}

/** External children may emit either hook family, or both for the same event. */
function childProgressHooks(update: (event: PipelineStepStatus) => void): PipelineHooks {
  const pending = new Map<string, { event: PipelineStepStatus; focused: boolean }>();
  const consume = (event: PipelineStepStatus, focused: boolean): void => {
    const previous = pending.get(event.step.id);
    if (previous && previous.focused !== focused && sameChildStatus(previous.event, event)) {
      pending.delete(event.step.id);
      return;
    }
    pending.set(event.step.id, { event, focused });
    update(event);
  };
  const onFocusedStatus = (event: PipelineStepStatus): void => consume(event, true);
  return {
    onStepStatus: (event) => consume(event, false),
    onStepStart: onFocusedStatus,
    onStepProgress: onFocusedStatus,
    onStepComplete: onFocusedStatus,
    onStepSkip: onFocusedStatus,
    onStepCancel: onFocusedStatus,
    onStepFail: onFocusedStatus,
  };
}

/** Retain one child's step states without forwarding its lifecycle to parent hooks. */
function createChildProgress(plan: PipelinePlan) {
  const rows = new Map<string, PipelineStepProgressDetail>();
  const progress = new Map<string, PipelineStepProgress>();
  const terminalSteps = new Set<string>();
  for (const step of plan.steps) {
    if (step.selected) rows.set(step.id, { id: step.id, name: step.name, status: "pending" });
  }
  return {
    total: plan.ok ? rows.size : 0,
    get completed() {
      return terminalSteps.size;
    },
    complete(): number {
      const previous = terminalSteps.size;
      if (plan.ok) for (const id of rows.keys()) terminalSteps.add(id);
      return terminalSteps.size - previous;
    },
    update(event: ChildProgressStatus) {
      const name = event.step.name ?? event.step.id;
      if (event.status === "skipped" && event.reason === "filtered") {
        return { message: `${name}: skipped: filtered`, label: undefined, terminalDelta: 0 };
      }
      if (!rows.has(event.step.id) || event.status === "planned") return;
      let message: string;
      let label: string;
      let errorLabel: string | undefined;
      switch (event.status) {
        case "running":
          if (event.progress) {
            if (!hasVisibleStepProgress(event.progress)) return;
            progress.set(event.step.id, event.progress);
            message = event.progress.message ?? `${event.progress.completed} completed`;
            label = `${name}:${event.progress.message ?? (event.progress.total !== undefined ? `${event.progress.completed}/${event.progress.total}` : `${event.progress.completed}`)}`;
          } else {
            message = "started";
            label = name;
          }
          break;
        case "completed":
          message = "complete";
          label = `${name}:complete`;
          break;
        case "skipped":
          message = `skipped: ${event.reason}`;
          label = `${name}:skipped:${event.reason}`;
          errorLabel = event.message ?? event.reason;
          break;
        case "cancelled":
        case "failed":
          message = `${event.status}: ${event.error.message}`;
          label = `${name}:${event.status}`;
          errorLabel = event.error.message;
          break;
      }
      if (event.outputSource === "override") {
        message += " (overridden)";
      }
      if (event.outputSource === "cache") message += " (cached)";
      if (event.outputSource === "supplied") message += " (supplied)";
      const previous = terminalSteps.size;
      if (event.status !== "running") terminalSteps.add(event.step.id);
      const latest = progress.get(event.step.id);
      const row: PipelineStepProgressDetail = {
        id: event.step.id,
        name: event.step.name,
        status: event.status,
        ...(event.outputSource ? { outputSource: event.outputSource } : {}),
      };
      if (latest) {
        row.completed = latest.completed;
        row.total = latest.total;
        row.label = latest.message;
      }
      if (errorLabel !== undefined) row.label = errorLabel;
      rows.set(event.step.id, row);
      return {
        message: `${name}: ${message}`,
        label,
        terminalDelta: terminalSteps.size - previous,
      };
    },
    details(): PipelineStepProgressDetail[] {
      return [...rows.values()].flatMap((row) => [
        { ...row },
        ...(progress.get(row.id)?.details ?? []).map((detail) => ({
          ...detail,
          depth: (detail.depth ?? 0) + 1,
          status:
            (detail.status ?? "running") === "running" && row.status !== "running"
              ? row.status
              : detail.status,
        })),
      ]);
    },
  };
}

function singleChildProgress(plan: PipelinePlan, report: ReportProgress) {
  const child = createChildProgress(plan);
  return (event: ChildProgressStatus) => {
    const update = child.update(event);
    if (!update) return;
    report({
      completed: child.completed,
      total: Math.max(1, child.total),
      message: `${plan.pipelineId}/${update.message}`,
      details: child.details(),
    });
  };
}

/** Project canonical child statuses into the opaque parent's progress. */
export function createSingleChildProgress(
  plan: PipelinePlan,
  report: ReportProgress
): PipelineHooks {
  return childProgressHooks(singleChildProgress(plan, report));
}

export const CHILD_PROGRESS_TRACE_NAMES = [
  "step.running",
  "step.complete",
  "step.skipped",
  "step.cancelled",
  "step.failed",
] as const satisfies readonly PipelineTraceEvent["name"][];

type ChildProgressTraceEvent = Extract<
  PipelineTraceEvent,
  { name: (typeof CHILD_PROGRESS_TRACE_NAMES)[number] }
>;

function isChildProgressTraceEvent(event: PipelineTraceEvent): event is ChildProgressTraceEvent {
  return CHILD_PROGRESS_TRACE_NAMES.some((name) => name === event.name);
}

function traceProgressStatus(
  step: PipelinePlanStep,
  event: ChildProgressTraceEvent
): ChildProgressStatus {
  switch (event.name) {
    case "step.running":
      return { step, status: "running", ...event.payload };
    case "step.complete":
    case "step.skipped":
      return { step, ...event.payload };
    case "step.cancelled":
    case "step.failed":
      return { step, ...event.payload, error: event.error };
  }
}

/** Project a remote child's recorded statuses through the same progress formatter. */
export function createSingleChildTraceProgress(plan: PipelinePlan, report: ReportProgress) {
  const update = singleChildProgress(plan, report);
  const steps = new Map(plan.steps.map((step) => [step.id, step]));
  return (event: PipelineTraceEvent): void => {
    if (!isChildProgressTraceEvent(event)) return;
    const step = steps.get(event.stepId);
    if (step) update(traceProgressStatus(step, event));
  };
}

// This text also appears in the error stack. Stop before assembling an unbounded trace event.
export function fanOutSummary(
  items: readonly string[] | readonly { key: string; error: Error }[]
): string {
  const limit = PIPELINE_TRACE_STRING_LIMIT;
  let summary = "";
  for (const [index, item] of items.entries()) {
    if (index) summary += typeof item === "string" ? ", " : "; ";
    if (typeof item === "string") summary += item.slice(0, limit + 1);
    else summary += `${item.key.slice(0, limit)}: ${String(item.error.message).slice(0, limit)}`;
    if (summary.length > limit) return summary.slice(0, limit - 1) + "…";
  }
  return summary;
}

/** Own fan-out counts, activity labels and bounded detail rendering. */
export function createMappedChildProgress(
  keys: readonly string[],
  concurrency: number,
  options: ToMappedChildStepProgressOptions | undefined,
  report: ReportProgress
) {
  const active = new Map<string, string>();
  const failedKeys = new Set<string>();
  const itemIndexes = new Map(keys.map((key, index) => [key, index]));
  const itemRows = new Map<string, PipelineStepProgressDetail>(
    keys.map((id) => [id, { id, status: "pending" }])
  );
  const children = new Map<string, ReturnType<typeof createChildProgress>>();
  let finishedItems = 0;
  let failedItems = 0;
  let stepsPerItem = 0;
  let plannedChildSteps = 0;
  let plannedItems = 0;
  let terminalChildSteps = 0;

  const publish = (spotlight?: string, final = false): void => {
    const snapshot = {
      active,
      concurrency,
      failedItems,
      finishedItems,
      itemCount: keys.length,
      plannedChildSteps,
      plannedItems,
      stepsPerItem,
      terminalChildSteps,
      spotlight,
    };
    const limit = Math.max(0, Math.floor(options?.detailLimit ?? LIVE_FAN_OUT_GROUP_LIMIT)) || 0;
    let visibleKeys: readonly string[];
    if (final && options?.detailLimit === undefined) {
      visibleKeys = keys;
    } else {
      const visible = new Set<string>();
      for (const candidates of [active.keys(), failedKeys.keys(), keys.values()]) {
        for (const key of candidates) {
          if (visible.size >= limit) break;
          visible.add(key);
        }
      }
      visibleKeys = [...visible].sort(
        (left, right) => itemIndexes.get(left)! - itemIndexes.get(right)!
      );
    }
    const details = visibleKeys.flatMap((key) => [
      { ...itemRows.get(key)! },
      ...(children.get(key)?.details() ?? []).map((detail) => ({
        ...detail,
        depth: (detail.depth ?? 0) + 1,
      })),
    ]);
    if (visibleKeys.length < keys.length) {
      details.push({ id: `+${keys.length - visibleKeys.length} more`, status: "pending" });
    }
    report({ ...mappedChildProgressSummary(snapshot, options), details });
  };

  return {
    publish,
    start(key: string): void {
      active.set(key, "starting");
      itemRows.set(key, { id: key, status: "running" });
      publish();
    },
    plan(key: string, plan: PipelinePlan): PipelineHooks {
      const child = createChildProgress(plan);
      children.set(key, child);
      if (plan.ok) {
        plannedChildSteps += child.total;
        plannedItems += 1;
        stepsPerItem = Math.max(stepsPerItem, child.total);
      }
      return childProgressHooks((event) => {
        const update = child.update(event);
        if (!update || update.label === undefined) return;
        terminalChildSteps += update.terminalDelta;
        active.set(key, update.label);
        publish();
      });
    },
    childCompleted(key: string): void {
      // Public child implementations may return success without emitting all
      // statuses. Reconcile their selected steps before mapping the result.
      terminalChildSteps += children.get(key)?.complete() ?? 0;
    },
    complete(key: string, label?: string): void {
      active.delete(key);
      itemRows.set(key, {
        id: key,
        status: "completed",
        ...(label === undefined ? {} : { label }),
      });
      finishedItems += 1;
      publish(`${key}: completed`);
    },
    fail(key: string, error: Error, cancelled: boolean): void {
      active.delete(key);
      itemRows.set(key, {
        id: key,
        status: cancelled ? "cancelled" : "failed",
        // Every later progress snapshot can repeat this label.
        label: String(error.message).slice(0, PIPELINE_FAN_OUT_TEXT_LIMIT),
      });
      failedKeys.add(key);
      failedItems += 1;
      publish(`${key}: failed`);
    },
    finish(): void {
      if (options?.detailLimit === undefined && keys.length > LIVE_FAN_OUT_GROUP_LIMIT) {
        publish(undefined, true);
      }
    },
  };
}
