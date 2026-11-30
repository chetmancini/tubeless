import type { ComponentChildren } from "preact";
import { useMemo, useState } from "preact/hooks";
import type { StoredRunSummary } from "../../../run-store/run-history.js";
import { STUDIO_PIPELINE_RECENT_RUNS } from "../../shared/limits.js";
import { studioRouteUrl, type StudioRoute } from "../../shared/route.js";
import type { StudioSnapshot } from "../transport.js";
import { EmptyView } from "./common.js";
import type { RailPipeline } from "./rail.js";
import { RunList } from "./runs.js";
import { duration, shortId, Status } from "./steps.js";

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

interface ActivityLinkProps extends Navigation {
  route: StudioRoute;
  children: ComponentChildren;
  className?: string;
  label?: string;
  current?: boolean;
  title?: string;
}

function ActivityLink({
  href,
  onNavigate,
  route,
  children,
  className,
  label,
  current,
  title,
}: ActivityLinkProps) {
  return (
    <a
      class={className}
      href={studioRouteUrl(href, route)}
      aria-label={label}
      aria-current={current ? "page" : undefined}
      title={title}
      onClick={(event) => {
        if (
          event.defaultPrevented ||
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        )
          return;
        event.preventDefault();
        onNavigate(route);
      }}
    >
      {children}
    </a>
  );
}

function ActivityTotals({ snapshot }: { snapshot: StudioSnapshot }) {
  const successRate = activitySuccessRate(snapshot);
  return (
    <dl class="activity-overview" aria-label="Run totals">
      <div>
        <dt>Running</dt>
        <dd>{countFormat.format(snapshot.activeRunCount)}</dd>
      </div>
      <div>
        <dt>Recorded runs</dt>
        <dd>{countFormat.format(snapshot.runCount)}</dd>
      </div>
      <div>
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
    <section class="sheet activity-live" aria-labelledby="studio-live-heading">
      <div class="sheet-head">
        <h2 id="studio-live-heading" class="sheet-title">
          Live runs
        </h2>
        {snapshot.hasMoreActiveRootRuns && (
          <ActivityLink {...navigation} route={{ history: true }}>
            Open run history
          </ActivityLink>
        )}
      </div>
      {snapshot.activeRootRuns.length > 0 ? (
        <ul class="activity-live-list">
          {snapshot.activeRootRuns.map((run) => (
            <li key={run.runId}>
              <ActivityLink
                {...navigation}
                route={{ runId: run.runId }}
                className="activity-live-run"
              >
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
              </ActivityLink>
            </li>
          ))}
        </ul>
      ) : (
        <p class="activity-quiet">No active runs recorded</p>
      )}
    </section>
  );
}

function PipelineBoard({
  pipelines,
  ...navigation
}: Navigation & { pipelines: readonly RailPipeline[] }) {
  const [query, setQuery] = useState("");
  const [attentionOnly, setAttentionOnly] = useState(false);
  const [limit, setLimit] = useState(BOARD_PAGE_SIZE);
  const rows = useMemo(
    () =>
      pipelines
        .map((pipeline) => {
          const recent = pipeline.summary?.recent ?? [];
          // The rail's latest status can belong to a nested run even when the ticks are top-level.
          const outcome = recent.find((run) => run.status !== "running") ?? recent[0];
          return {
            pipeline,
            recent,
            outcome,
            needsAttention: outcome?.status === "failed",
            runningCount: pipeline.summary?.runningCount ?? 0,
          };
        })
        .sort((left, right) => Number(right.needsAttention) - Number(left.needsAttention)),
    [pipelines]
  );
  const needle = query.trim().toLowerCase();
  const matchingName = rows.filter(
    ({ pipeline }) =>
      pipeline.name.toLowerCase().includes(needle) ||
      pipeline.pipelineId.toLowerCase().includes(needle)
  );
  const attentionCount = matchingName.filter((row) => row.needsAttention).length;
  const visible = attentionOnly ? matchingName.filter((row) => row.needsAttention) : matchingName;

  return (
    <section class="sheet activity-board" aria-labelledby="studio-board-heading">
      <div class="sheet-head activity-board-head">
        <h2 id="studio-board-heading" class="sheet-title">
          Pipelines
        </h2>
        {rows.length > 0 && (
          <div class="activity-board-controls">
            <div class="view-toggle" role="group" aria-label="Pipeline status">
              <button
                type="button"
                aria-pressed={!attentionOnly}
                onClick={() => {
                  setAttentionOnly(false);
                  setLimit(BOARD_PAGE_SIZE);
                }}
              >
                All
              </button>
              <button
                type="button"
                aria-pressed={attentionOnly}
                onClick={() => {
                  setAttentionOnly(true);
                  setLimit(BOARD_PAGE_SIZE);
                }}
              >
                Needs attention{" "}
                <span class="board-count">{countFormat.format(attentionCount)}</span>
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
          </div>
          <ul class="activity-board-list">
            {visible.slice(0, limit).map(({ pipeline, recent, outcome, runningCount }) => (
              <li key={pipeline.pipelineId} class="activity-board-grid">
                <div class="activity-board-name">
                  <ActivityLink {...navigation} route={{ pipelineId: pipeline.pipelineId }}>
                    {pipeline.name}
                  </ActivityLink>
                  {runningCount > 0 && <span>{countFormat.format(runningCount)} running</span>}
                </div>
                <div
                  class="activity-ticks"
                  role="group"
                  aria-label={`Recent runs for ${pipeline.name}, oldest first`}
                >
                  {[...recent].reverse().map((run) => (
                    <ActivityLink
                      key={run.runId}
                      {...navigation}
                      className={`activity-tick ${run.status}`}
                      route={{ pipelineId: pipeline.pipelineId, runId: run.runId }}
                      label={`Open ${pipeline.name} run ${shortId(run.runId)}: ${run.status}`}
                      title={`${run.status} · ${shortId(run.runId)}`}
                    >
                      <i aria-hidden="true" />
                    </ActivityLink>
                  ))}
                </div>
                <div class="activity-board-outcome">
                  {outcome ? (
                    <ActivityLink
                      {...navigation}
                      route={{ pipelineId: pipeline.pipelineId, runId: outcome.runId }}
                      label={`Open latest ${outcome.status} run for ${pipeline.name}`}
                    >
                      <Status value={outcome.status} />
                    </ActivityLink>
                  ) : (
                    <span>No runs yet</span>
                  )}
                </div>
              </li>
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
            rows.length === 0
              ? "No pipelines yet"
              : attentionOnly
                ? "No matching failures"
                : "No matching pipelines"
          }
          copy={
            rows.length === 0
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
  ...navigation
}: Navigation & {
  snapshot: StudioSnapshot;
  pipelines: readonly RailPipeline[];
  history: boolean;
  listCurrent: boolean;
  filtering: boolean;
  nowMs: number;
  pipelineName(pipelineId: string): string;
  onPage(offset: number): void;
}) {
  const matching = listCurrent ? snapshot.matchingRootCount : 0;
  return (
    <div class="activity-page">
      <nav class="activity-nav" aria-label="Activity views">
        <ActivityLink {...navigation} route={{}} current={!history}>
          Overview
        </ActivityLink>
        <ActivityLink {...navigation} route={{ history: true }} current={history}>
          Run history
        </ActivityLink>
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
          <PipelineBoard {...navigation} pipelines={pipelines} />
          <ActivityTotals snapshot={snapshot} />
        </>
      )}
    </div>
  );
}
