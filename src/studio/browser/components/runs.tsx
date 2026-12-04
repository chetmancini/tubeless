import { STUDIO_HISTORY_PAGE_SIZE } from "../../shared/limits.js";
import type { StudioRunDetail } from "../../shared/schema.js";
import type { StoredRunSummary } from "../../../run-store/run-history.js";
import { Status } from "./steps.js";
import { duration, shortId } from "../format.js";
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import type { StoredPipelineRun } from "../../../run-store/run-store.js";
import type { StudioApi } from "../transport.js";
import { EmptyView } from "./common.js";

const dateTimeFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "medium",
});

export function dateTime(ms: number): string {
  if (!Number.isFinite(ms) || Math.abs(ms) > 8.64e15) return "";
  return dateTimeFormat.format(ms);
}

export function isoTime(ms: number): string {
  if (!Number.isFinite(ms) || Math.abs(ms) > 8.64e15) return "";
  return new Date(ms).toISOString();
}

export function relativeTime(ms: number, nowMs: number): string {
  const delta = Math.max(0, nowMs - ms);
  if (delta < 60000) return Math.floor(delta / 1000) + "s ago";
  if (delta < 3600000) return Math.floor(delta / 60000) + "m ago";
  if (delta < 86400000) return Math.floor(delta / 3600000) + "h ago";
  return Math.floor(delta / 86400000) + "d ago";
}

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;

/** Lead with what happened: where a run failed or stopped, or how much it finished. */
export function runOutcome(run: StoredPipelineRun): string {
  const total = run.steps.length;
  const count = (status: string) => run.steps.filter((step) => step.status === status).length;
  const skipped = count("skipped");
  const skippedNote = skipped ? ` · ${skipped} skipped` : "";
  switch (run.status) {
    case "running": {
      const finished = total - count("running") - count("planned");
      return total ? `Running · ${finished} of ${plural(total, "step")} finished` : "Starting";
    }
    case "completed":
      return `Completed ${plural(count("completed"), "step")} in ${duration(run.durationMs)}${skippedNote}`;
    case "cancelled":
      return `Cancelled after ${count("completed")} of ${plural(total, "step")}${skippedNote}`;
    case "failed": {
      const failed = run.steps.filter((step) => step.status === "failed").map((step) => step.id);
      if (failed.length) return `Failed at ${failed.join(", ")}${skippedNote}`;
      return run.error?.message ? `Failed: ${run.error.message}` : "Failed";
    }
  }
  return run.status;
}

interface RunRowProps {
  label: string;
  nowMs: number;
  onSelect(id: string): void;
  run: StoredRunSummary;
  selected: boolean;
}

function RunRow({ label, nowMs, onSelect, run, selected }: RunRowProps) {
  const activeSteps = run.activity;
  const nestedCount = run.descendantCount;
  return (
    <button
      class={`run-row ${run.status} ${selected ? "selected" : ""}`}
      type="button"
      aria-current={selected ? "true" : undefined}
      data-run-id={run.runId}
      onClick={() => onSelect(run.runId)}
    >
      <strong class="run-name" title={label}>
        {label}
      </strong>
      <Status value={run.status} />
      <span class="run-timing">
        <span class="run-duration">{duration(run.durationMs)}</span>
        <time
          class="run-time"
          datetime={isoTime(run.startedAtMs)}
          title={dateTime(run.startedAtMs)}
        >
          {relativeTime(run.startedAtMs, nowMs)}
        </time>
      </span>
      <span class="run-secondary">
        <code title={run.runId}>{shortId(run.runId)}</code>
        {run.correlationId && (
          <span class="run-correlation" title={run.correlationId}>
            Correlation {run.correlationId}
          </span>
        )}
        <span>{plural(run.stepCount, "step")}</span>
        {nestedCount > 0 && <span>{plural(nestedCount, "nested run")}</span>}
        {run.dryRun && <span>Dry run</span>}
      </span>
      {run.status === "running" && (
        <span class="run-activity">
          <strong>
            {activeSteps.count > 1
              ? `${activeSteps.count} steps running`
              : activeSteps.names[0] || "Starting"}
          </strong>
          <span>
            {activeSteps.count > 1
              ? `${activeSteps.names.join(", ")}${activeSteps.count > 3 ? ` +${activeSteps.count - 3} more` : ""}`
              : activeSteps.message || "Execution in progress"}
          </span>
        </span>
      )}
    </button>
  );
}

function visibleChildren(
  first: readonly StoredRunSummary[],
  extra: readonly StoredRunSummary[]
): StoredRunSummary[] {
  const children = [...first];
  const seen = new Set(children.map((child) => child.runId));
  for (const child of extra) {
    if (seen.has(child.runId)) continue;
    seen.add(child.runId);
    children.push(child);
  }
  return children;
}

export function NestedRuns({
  api,
  detail,
  onSelect,
}: {
  api?: Pick<StudioApi, "loadChildRuns">;
  detail: StudioRunDetail;
  /** Receives the child's pipeline so its run page can scope the list to it. */
  onSelect(id: string, pipelineId?: string): void;
}) {
  const [extra, setExtra] = useState<readonly StoredRunSummary[]>([]);
  const [nextPage, setNextPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [exhausted, setExhausted] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const children = visibleChildren(detail.children, extra);
  if (detail.childCount === 0) return null;
  const showMore = () => {
    if (!api || loading || exhausted || children.length >= detail.childCount) return;
    setLoading(true);
    setError(undefined);
    api.loadChildRuns(detail.run.runId, nextPage).then(
      (page) => {
        setLoading(false);
        if (!page) {
          setError("This run is no longer in history.");
          setExhausted(true);
          return;
        }
        const seen = new Set(children.map((child) => child.runId));
        const added = page.children.filter((child) => !seen.has(child.runId));
        if (added.length === 0) {
          setExhausted(true);
          return;
        }
        setExtra((current) => [...current, ...added]);
        setNextPage(page.page + 1);
      },
      (cause: unknown) => {
        setLoading(false);
        setError(cause instanceof Error ? cause.message : "Could not load more runs.");
      }
    );
  };
  return (
    <>
      <div class="section-title">
        <span>Nested runs</span>
        <span>
          {detail.childCount} direct · {detail.descendantCount} total
        </span>
      </div>
      <div class="nested-runs">
        {children.map((child) => {
          const descendantCount = child.descendantCount;
          return (
            <button
              class="nested-run"
              type="button"
              key={child.runId}
              onClick={() => onSelect(child.runId, child.pipelineId)}
            >
              <Status value={child.status} />
              <strong>{child.pipelineId}</strong>
              <small>
                {duration(child.durationMs)} · {plural(child.stepCount, "step")}
                {descendantCount ? " · " + descendantCount + " nested" : ""}
              </small>
            </button>
          );
        })}
      </div>
      {error && <p role="alert">{error}</p>}
      {api && !exhausted && children.length < detail.childCount && (
        <div class="confirm-actions">
          <button class="secondary-button" type="button" disabled={loading} onClick={showMore}>
            {loading ? "Loading…" : "Show more"}
          </button>
        </div>
      )}
    </>
  );
}

const clockFormat = new Intl.DateTimeFormat(undefined, { timeStyle: "short" });

/** A run's name within its pipeline: start time, plus the item or iteration it handled. */
export function runLabel({
  startedAtMs,
  itemKey,
  iteration,
}: {
  startedAtMs: number;
  itemKey?: string;
  iteration?: number;
}) {
  const time = Number.isFinite(startedAtMs) ? clockFormat.format(startedAtMs) : "";
  const handled = itemKey ?? (iteration !== undefined ? `#${iteration}` : undefined);
  return `Run ${time}${handled !== undefined ? ` · ${handled}` : ""}`;
}

/** Label inputs for a listed run, from its recorded origin. */
const summaryLabel = (run: StoredRunSummary) => ({
  startedAtMs: run.startedAtMs,
  itemKey: run.origin?.itemKey,
  iteration: run.origin?.iteration,
});

interface RunListProps {
  id?: string;
  search?: ComponentChildren;
  runs: readonly StoredRunSummary[];
  nowMs: number;
  onSelect(id: string): void;
  /** Highlights this run, or the top-level run that contains it. */
  selectedRunId?: string;
  selectedRootRunId?: string;
  /** Pipeline-scoped lists name runs by time instead of repeating the pipeline. */
  showPipeline: boolean;
  /** Display name for a pipeline ID, such as a registered command's name. */
  pipelineName?(pipelineId: string): string;
  title: string;
  subtitle: string;
  count: string;
  empty: { title: string; copy: string };
  matchingCount?: number;
  offset?: number;
  onPage?(offset: number): void;
}

export function RunList(props: RunListProps) {
  const active = props.runs.filter((run) => run.subtreeIsRunning);
  const recent = props.runs.filter((run) => !run.subtreeIsRunning);
  const offset = props.offset ?? 0;
  const matching = props.matchingCount ?? props.runs.length;
  const group = (label: string, runs: readonly StoredRunSummary[]) =>
    runs.length ? (
      <>
        <div class="run-group">
          <span>
            {label} · {runs.length}
          </span>
          <span class="run-column-labels" aria-hidden="true">
            <span>Status</span>
            <span>Duration</span>
            <span>Started</span>
          </span>
        </div>
        {runs.map((run) => (
          <RunRow
            key={run.runId}
            nowMs={props.nowMs}
            onSelect={props.onSelect}
            run={run}
            label={
              props.showPipeline
                ? (props.pipelineName?.(run.pipelineId) ?? run.pipelineId)
                : runLabel(summaryLabel(run))
            }
            selected={run.runId === props.selectedRunId || run.runId === props.selectedRootRunId}
          />
        ))}
      </>
    ) : null;
  return (
    <section class="sheet run-list-sheet" id={props.id}>
      <div class="sheet-head">
        <div>
          <h2 class="sheet-title">{props.title}</h2>
          <div class="sheet-subtitle">{props.subtitle}</div>
        </div>
        <span class="sheet-count">{props.count}</span>
      </div>
      {props.search && <div class="run-list-search">{props.search}</div>}
      <div class="run-list">
        {props.runs.length ? (
          <>
            {group("Running now", active)}
            {group("Recent", recent)}
          </>
        ) : (
          <EmptyView title={props.empty.title} copy={props.empty.copy} />
        )}
      </div>
      {props.onPage && matching > STUDIO_HISTORY_PAGE_SIZE && (
        <div class="run-pagination">
          <button
            class="secondary-button"
            disabled={!offset}
            onClick={() => props.onPage?.(Math.max(0, offset - STUDIO_HISTORY_PAGE_SIZE))}
          >
            Previous
          </button>
          <span>
            {offset + 1}–{offset + props.runs.length} of {matching}
          </span>
          <button
            class="secondary-button"
            disabled={offset + STUDIO_HISTORY_PAGE_SIZE >= matching}
            onClick={() => props.onPage?.(offset + STUDIO_HISTORY_PAGE_SIZE)}
          >
            Next
          </button>
        </div>
      )}
    </section>
  );
}

interface RunCrumbsProps {
  detail: StudioRunDetail;
  /** The selected run's summary, which attributes older recordings to a starting step. */
  summary?: StoredRunSummary;
  onOpenPipeline(pipelineId: string): void;
  /** Opens a run, optionally with one of its steps selected. */
  onOpenRun(runId: string, stepId?: string): void;
  pipelineName?(pipelineId: string): string;
}

interface Crumb {
  runId: string;
  pipelineId: string;
  startedAtMs: number;
  itemKey?: string;
  iteration?: number;
  /** Step in the parent run that started this run. */
  stepId?: string;
}

/** Path from the top-level run to this one, through each pipeline and starting step. */
export function RunCrumbs({
  detail,
  summary,
  onOpenPipeline,
  onOpenRun,
  pipelineName = (pipelineId) => pipelineId,
}: RunCrumbsProps) {
  const { run } = detail;
  const chain: Crumb[] = [
    ...detail.ancestors.map((ancestor) => ({
      runId: ancestor.runId,
      pipelineId: ancestor.pipelineId,
      startedAtMs: ancestor.startedAtMs,
      itemKey: ancestor.origin?.itemKey,
      iteration: ancestor.origin?.iteration,
      stepId: ancestor.origin?.stepId,
    })),
    {
      runId: run.runId,
      pipelineId: run.pipelineId,
      startedAtMs: run.startedAtMs,
      itemKey: run.itemKey ?? summary?.origin?.itemKey,
      iteration: run.iteration?.index ?? summary?.origin?.iteration,
      stepId: run.parentStepId ?? summary?.origin?.stepId,
    },
  ];
  return (
    <nav class="crumbs" aria-label="Run location">
      {chain.map((crumb, index) => {
        const parent = chain[index - 1];
        return (
          <span key={crumb.runId}>
            {parent && crumb.stepId && (
              <>
                <button type="button" onClick={() => onOpenRun(parent.runId, crumb.stepId)}>
                  {crumb.stepId}
                </button>
                <i>/</i>
              </>
            )}
            <button type="button" onClick={() => onOpenPipeline(crumb.pipelineId)}>
              {pipelineName(crumb.pipelineId)}
            </button>
            <i>/</i>
            {index === chain.length - 1 ? (
              <span aria-current="page">{runLabel(crumb)}</span>
            ) : (
              <>
                <button type="button" onClick={() => onOpenRun(crumb.runId)}>
                  {runLabel(crumb)}
                </button>
                <i>/</i>
              </>
            )}
          </span>
        );
      })}
    </nav>
  );
}
