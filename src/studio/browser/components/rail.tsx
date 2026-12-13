import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { studioPage, type StudioRoute } from "../../shared/route.js";
import {
  latestStatus,
  matchesPipeline,
  type PipelineEntry,
  type PipelineCatalog,
} from "../pipeline-catalog.js";

function PipelineRow({
  pipeline,
  active,
  onOpen,
}: {
  pipeline: PipelineEntry;
  active: boolean;
  onOpen(): void;
}) {
  const recent = [...(pipeline.summary?.recent ?? [])].reverse();
  const status = latestStatus(pipeline.summary);
  return (
    <button
      class={`rail-pipeline${active ? " active" : ""}`}
      type="button"
      aria-current={active ? "page" : undefined}
      title={
        pipeline.name === pipeline.pipelineId
          ? pipeline.name
          : `${pipeline.name} (${pipeline.pipelineId})`
      }
      onClick={onOpen}
    >
      <span class="rail-icon">
        <i class={`rail-dot ${status}`} aria-label={status} role="img" />
      </span>
      <span class="rail-name">{pipeline.name}</span>
      {recent.length > 0 && (
        <span class="rail-strip" aria-hidden="true">
          {recent.map((run) => (
            <i key={run.runId} class={run.status} />
          ))}
        </span>
      )}
    </button>
  );
}

const FILTER_THRESHOLD = 8;

interface RailProps {
  catalog: PipelineCatalog;
  route: StudioRoute;
  /** Pipeline of the open run, highlighted when the run list is not scoped to it. */
  runPipelineId?: string;
  runningCount: number;
  onSearch(): void;
  onNavigate(route: StudioRoute): void;
  /** Connection, store, and maintenance controls at the bottom of the rail. */
  footer: ComponentChildren;
}

export function Rail({
  catalog: { pipelines, nested, all },
  route,
  runPipelineId,
  runningCount,
  onSearch,
  onNavigate,
  footer,
}: RailProps) {
  const [filter, setFilter] = useState("");
  const [nestedOpen, setNestedOpen] = useState(false);
  const page = studioPage(route);
  const activePipeline = route.pipelineId ?? (page === "run" ? runPipelineId : undefined);
  const needle = filter.trim().toLowerCase();
  const matches = (pipeline: PipelineEntry) => matchesPipeline(pipeline, needle);
  const visible = pipelines.filter(matches);
  const visibleNested = nested.filter(matches);
  const activeIsNested = nested.some((entry) => entry.pipelineId === activePipeline);
  useEffect(() => {
    if (activeIsNested) setNestedOpen(true);
  }, [activeIsNested]);
  const showNested = nestedOpen || Boolean(needle);
  const renderPipeline = (pipeline: PipelineEntry) => (
    <PipelineRow
      key={pipeline.pipelineId}
      pipeline={pipeline}
      active={pipeline.pipelineId === activePipeline}
      onOpen={() => onNavigate({ pipelineId: pipeline.pipelineId })}
    />
  );
  return (
    <aside class="rail">
      <div class="brand">
        <svg width="28" height="28" viewBox="0 0 28 28" fill="none" aria-hidden="true">
          <path
            d="m16.2 10.19 3-5.2 M18.4 14h6 M16.2 17.81l3 5.2 M11.8 17.81l-3 5.2 M9.6 14h-6 M11.8 10.19l-3-5.2"
            stroke="currentColor"
            strokeWidth="1.1"
          />
          <circle cx="14" cy="14" r="12.15" stroke="currentColor" strokeWidth="2.35" />
          <circle cx="14" cy="14" r="3.15" stroke="currentColor" strokeWidth="1.55" />
          <path d="M14 1.85v3.55" stroke="var(--gold)" strokeWidth="2.15" />
          <circle cx="14" cy="2.05" r="1.2" fill="var(--gold)" />
        </svg>
        <span class="brand-copy">
          <strong>Tubeless</strong>
          <small>Studio</small>
        </span>
      </div>
      <button
        type="button"
        class="rail-search"
        aria-label="Search Studio"
        aria-haspopup="dialog"
        aria-keyshortcuts="Meta+K Control+K"
        title="Search Studio"
        onClick={onSearch}
      >
        <svg
          class="rail-icon"
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          aria-hidden="true"
        >
          <circle cx="8.5" cy="8.5" r="5.5" />
          <path d="m13 13 4 4" />
        </svg>
        <span>Search Studio</span>
        <kbd>{/Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? "") ? "⌘K" : "Ctrl K"}</kbd>
      </button>
      <nav class="nav" aria-label="Studio sections">
        <button
          class={page === "activity" ? "active" : ""}
          type="button"
          title="Activity"
          aria-current={page === "activity" ? "page" : undefined}
          onClick={() => onNavigate({})}
        >
          <svg
            class="rail-icon"
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            aria-hidden="true"
          >
            <path d="M2.5 10h3l2-5 4 10 2-5h4" />
          </svg>
          <span>Activity</span>
          {runningCount > 0 && <b class="nav-count running">{runningCount}</b>}
        </button>
      </nav>
      <div class="rail-section">
        <div class="rail-label">Pipelines</div>
        {all.length > FILTER_THRESHOLD && (
          <input
            class="rail-filter"
            type="search"
            value={filter}
            placeholder="Filter pipelines"
            aria-label="Filter pipelines"
            onInput={(event) => setFilter(event.currentTarget.value)}
          />
        )}
        <div class="rail-pipelines">
          {visible.map(renderPipeline)}
          {all.length === 0 && (
            <p class="rail-empty">No pipelines yet. Record a run or register a command.</p>
          )}
          {needle && visible.length + visibleNested.length === 0 && (
            <p class="rail-empty">No pipelines match.</p>
          )}
          {nested.length > 0 && (
            <>
              <button
                class="rail-group"
                type="button"
                aria-expanded={showNested}
                onClick={() => setNestedOpen((current) => !current)}
              >
                Nested pipelines · {nested.length}
              </button>
              {showNested && visibleNested.map(renderPipeline)}
            </>
          )}
        </div>
        <select
          class="rail-select"
          aria-label="Open pipeline"
          value={activePipeline ?? ""}
          onChange={(event) => {
            const value = event.currentTarget.value;
            onNavigate(value ? { pipelineId: value } : {});
          }}
        >
          <option value="">Activity</option>
          {all.map((pipeline) => (
            <option key={pipeline.pipelineId} value={pipeline.pipelineId}>
              {pipeline.name}
            </option>
          ))}
        </select>
      </div>
      <div class="rail-foot">{footer}</div>
    </aside>
  );
}
