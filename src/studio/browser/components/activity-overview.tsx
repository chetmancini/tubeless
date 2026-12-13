import { useMemo, useState } from "preact/hooks";
import type { StoredRunSummary } from "../../../run-store/run-history.js";
import { STUDIO_PIPELINE_RECENT_RUNS } from "../../shared/limits.js";
import { studioRouteUrl, type StudioRoute } from "../../shared/route.js";
import type { StudioSnapshot } from "../transport.js";
import { EmptyView } from "./common.js";
import { matchesPipeline, type PipelineEntry } from "../pipeline-catalog.js";
import { dateTime, isoTime, relativeTime, RunList } from "./runs.js";
import { Status } from "./steps.js";
import { duration, shortId } from "../format.js";

export function activitySuccessRate(
  snapshot: Pick<StudioSnapshot, "completedRunCount" | "failedRunCount">
): number | undefined {
  const terminal = snapshot.completedRunCount + snapshot.failedRunCount;
  return terminal ? Math.round((snapshot.completedRunCount / terminal) * 100) : undefined;
}

const countFormat = new Intl.NumberFormat();
const BOARD_PAGE_SIZE = 16;

interface Navigation {
  href: string;
  onNavigate(route: StudioRoute): void;
}

function activityLink({ href, onNavigate }: Navigation, route: StudioRoute) {
  return {
    href: studioRouteUrl(href, route),
    onClick(event: MouseEvent) {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      onNavigate(route);
    },
  };
}

function ActivityTotals({ snapshot }: { snapshot: StudioSnapshot }) {
  const successRate = activitySuccessRate(snapshot);
  return (
    <dl class="activity-overview" aria-label="Run totals">
      <div>
        <dt>Running</dt>
        <dd class={snapshot.activeRunCount ? "active" : ""}>
          {countFormat.format(snapshot.activeRunCount)}
        </dd>
      </div>
      <div>
        <dt>Recorded runs</dt>
        <dd>{countFormat.format(snapshot.runCount)}</dd>
      </div>
      <div
        title={`${countFormat.format(snapshot.completedRunCount)} completed · ${countFormat.format(snapshot.failedRunCount)} failed`}
      >
        <dt>Success rate</dt>
        <dd>
          {successRate === undefined ? (
            <span title="No completed or failed runs">—</span>
          ) : (
            `${successRate}%`
          )}
        </dd>
      </div>
    </dl>
  );
}

function activeStepLabel(run: StoredRunSummary): string {
  if (run.status !== "running") return "Nested work in progress";
  if (!run.activity.count) return run.stepCount ? "Run in progress" : "Starting";
  const names = run.activity.names.join(", ");
  const more = run.activity.count - run.activity.names.length;
  const label = names || `${run.activity.count} steps running`;
  return names && more > 0 ? `${label} +${more} more` : label;
}

function LiveRuns({
  snapshot,
  nowMs,
  pipelineName,
  ...navigation
}: Navigation & {
  snapshot: StudioSnapshot;
  nowMs: number;
  pipelineName(pipelineId: string): string;
}) {
  return (
    <section class="sheet activity-live" aria-label="Live runs">
      <div class="activity-live-head">
        <h2 class="sheet-title">
          {snapshot.activeRootRuns.length ? "Live runs" : "No active runs"}
        </h2>
        <ActivityTotals snapshot={snapshot} />
        {snapshot.hasMoreActiveRootRuns && (
          <a {...activityLink(navigation, { history: true })}>Open run history</a>
        )}
      </div>
      {snapshot.activeRootRuns.length > 0 && (
        <ul class="activity-live-list">
          {snapshot.activeRootRuns.map((run) => (
            <li key={run.runId}>
              <a {...activityLink(navigation, { runId: run.runId })} class="activity-live-run">
                <span class="activity-live-run-head">
                  <strong>{pipelineName(run.pipelineId)}</strong>
                  <span title="Elapsed since the run started">
                    {duration(nowMs - run.startedAtMs)}
                  </span>
                </span>
                <span class="activity-live-step">{activeStepLabel(run)}</span>
                {run.activity.count === 1 && run.activity.message && (
                  <span class="activity-live-message">{run.activity.message}</span>
                )}
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

interface BoardActions extends Navigation {
  nowMs: number;
  onLaunch(commandId: string): void;
}

function needsAttention(pipeline: PipelineEntry) {
  return pipeline.summary?.latestFinished?.status === "failed";
}

function PipelineBoardRow({
  pipeline,
  nowMs,
  onLaunch,
  ...navigation
}: BoardActions & { pipeline: PipelineEntry }) {
  const { pipelineId, name, summary, command } = pipeline;
  const recent = summary?.recent ?? [];
  const finished = summary?.latestFinished;
  const outcome = finished ?? recent[0];
  const runningCount = summary?.runningCount ?? 0;
  return (
    <li class={`activity-board-grid${needsAttention(pipeline) ? " needs-attention" : ""}`}>
      <div class="activity-board-name">
        <a {...activityLink(navigation, { pipelineId })}>{name}</a>
        <span>
          {name !== pipelineId && <code>{pipelineId}</code>}
          {runningCount > 0 && <strong>{countFormat.format(runningCount)} running</strong>}
        </span>
      </div>
      <div class="activity-ticks" role="group" aria-label={`Recent runs for ${name}, oldest first`}>
        {Array.from({ length: STUDIO_PIPELINE_RECENT_RUNS - recent.length }, (_, index) => (
          <span key={index} class="activity-tick" aria-hidden="true">
            <i />
          </span>
        ))}
        {[...recent].reverse().map((run) => (
          <a
            key={run.runId}
            {...activityLink(navigation, { pipelineId, runId: run.runId })}
            class={`activity-tick ${run.status}`}
            aria-label={`Open ${name} run ${shortId(run.runId)}: ${run.status}`}
            title={`${run.status} · ${shortId(run.runId)}`}
          >
            <i aria-hidden="true" />
          </a>
        ))}
      </div>
      <div class="activity-board-outcome">
        {outcome ? (
          <a
            {...activityLink(navigation, { pipelineId, runId: outcome.runId })}
            aria-label={`Open latest ${outcome.status} run for ${name}`}
          >
            <Status value={outcome.status} />
            {finished && (
              <time datetime={isoTime(finished.startedAtMs)} title={dateTime(finished.startedAtMs)}>
                {relativeTime(finished.startedAtMs, nowMs)}
              </time>
            )}
          </a>
        ) : (
          <span>No runs yet</span>
        )}
      </div>
      <span class="board-duration">{duration(finished?.durationMs)}</span>
      {command && (
        <button
          class="board-run"
          type="button"
          title={`Run ${name}`}
          aria-label={`Run ${name}`}
          onClick={() => onLaunch(command.id)}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            aria-hidden="true"
          >
            <path d="M4 2.5v11L13 8Z" stroke-linejoin="round" />
          </svg>
          Run
        </button>
      )}
    </li>
  );
}

function PipelineBoard({
  pipelines,
  ...actions
}: BoardActions & { pipelines: readonly PipelineEntry[] }) {
  const canLaunch = pipelines.some((pipeline) => pipeline.command);
  const [query, setQuery] = useState("");
  const [attentionOnly, setAttentionOnly] = useState(false);
  const [limit, setLimit] = useState(BOARD_PAGE_SIZE);
  const { failures, all } = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const failures: PipelineEntry[] = [];
    const others: PipelineEntry[] = [];
    for (const pipeline of pipelines) {
      if (!matchesPipeline(pipeline, needle)) continue;
      (needsAttention(pipeline) ? failures : others).push(pipeline);
    }
    return { failures, all: [...failures, ...others] };
  }, [pipelines, query]);
  const visible = attentionOnly ? failures : all;
  const filterByAttention = (onlyFailures: boolean) => {
    setAttentionOnly(onlyFailures);
    setLimit(BOARD_PAGE_SIZE);
  };

  return (
    <section
      class={`sheet activity-board${canLaunch ? " launchable" : ""}`}
      aria-labelledby="studio-board-heading"
    >
      <div class="sheet-head activity-board-head">
        <h2 id="studio-board-heading" class="sheet-title">
          Pipelines <span class="board-count">{countFormat.format(pipelines.length)}</span>
        </h2>
        {pipelines.length > 0 && (
          <div class="activity-board-controls">
            <div class="view-toggle" role="group" aria-label="Pipeline status">
              <button
                type="button"
                aria-pressed={!attentionOnly}
                onClick={() => filterByAttention(false)}
              >
                All
              </button>
              <button
                type="button"
                aria-pressed={attentionOnly}
                onClick={() => filterByAttention(true)}
              >
                Needs attention{" "}
                <span class="board-count">{countFormat.format(failures.length)}</span>
              </button>
            </div>
            <input
              class="search"
              type="search"
              value={query}
              placeholder="Filter pipelines"
              aria-label="Filter pipeline board"
              onInput={(event) => {
                setQuery(event.currentTarget.value);
                setLimit(BOARD_PAGE_SIZE);
              }}
            />
          </div>
        )}
      </div>
      {visible.length > 0 ? (
        <>
          <div class="activity-board-columns activity-board-grid" aria-hidden="true">
            <span>Pipeline</span>
            <span>Last {STUDIO_PIPELINE_RECENT_RUNS} runs</span>
            <span>Latest outcome</span>
            <span class="board-duration">Duration</span>
          </div>
          <ul class="activity-board-list">
            {visible.slice(0, limit).map((pipeline) => (
              <PipelineBoardRow key={pipeline.pipelineId} pipeline={pipeline} {...actions} />
            ))}
          </ul>
          {visible.length > limit && (
            <div class="activity-board-more">
              <span>
                {countFormat.format(limit)} of {countFormat.format(visible.length)} pipelines
              </span>
              <button
                type="button"
                class="secondary-button"
                onClick={() => setLimit(limit + BOARD_PAGE_SIZE)}
              >
                Show more
              </button>
            </div>
          )}
        </>
      ) : (
        <EmptyView
          title={
            pipelines.length === 0
              ? "No pipelines yet"
              : attentionOnly
                ? "No matching failures"
                : "No matching pipelines"
          }
          copy={
            pipelines.length === 0
              ? "Register a command or record a run to see it here."
              : "Choose a different filter to see more pipelines."
          }
        />
      )}
    </section>
  );
}

export function ActivityPage({
  snapshot,
  pipelines,
  history,
  listCurrent,
  filtering,
  nowMs,
  pipelineName,
  onPage,
  onLaunch,
  ...navigation
}: BoardActions & {
  snapshot: StudioSnapshot;
  pipelines: readonly PipelineEntry[];
  history: boolean;
  listCurrent: boolean;
  filtering: boolean;
  pipelineName(pipelineId: string): string;
  onPage(offset: number): void;
}) {
  const matching = listCurrent ? snapshot.matchingRootCount : 0;
  return (
    <div class="activity-page">
      <nav class="activity-nav" aria-label="Activity views">
        <a {...activityLink(navigation, {})} aria-current={history ? undefined : "page"}>
          Overview
        </a>
        <a
          {...activityLink(navigation, { history: true })}
          aria-current={history ? "page" : undefined}
        >
          Run history
        </a>
      </nav>
      {history ? (
        <RunList
          runs={listCurrent ? snapshot.runs : []}
          nowMs={nowMs}
          onSelect={(runId) => navigation.onNavigate({ runId })}
          showPipeline
          pipelineName={pipelineName}
          title="Recent runs"
          subtitle="Across all pipelines"
          count={`${countFormat.format(matching)} top-level ${matching === 1 ? "run" : "runs"}`}
          empty={
            !listCurrent
              ? { title: "Loading runs", copy: "Loading this list." }
              : filtering
                ? {
                    title: "No matching runs",
                    copy: "Try another pipeline, run, or correlation ID.",
                  }
                : { title: "No recorded runs", copy: "Record a run to see it here." }
          }
          matchingCount={matching}
          offset={snapshot.offset}
          onPage={onPage}
        />
      ) : (
        <>
          <LiveRuns {...navigation} snapshot={snapshot} nowMs={nowMs} pipelineName={pipelineName} />
          <PipelineBoard {...navigation} pipelines={pipelines} nowMs={nowMs} onLaunch={onLaunch} />
        </>
      )}
    </div>
  );
}
