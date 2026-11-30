import { indexChildRunPages } from "../../shared/children.js";
import { StepRow, duration } from "./steps.js";
import { RunGraph } from "../graph/graph.js";
import { ErrorDiagnostics, RunLogs } from "./debugging.js";
import { Drawer, StepInspector } from "../graph/inspector.js";
import { useEffect, useRef, useState } from "preact/hooks";
import type { StoredPipelineRun } from "../../../run-store/run-store.js";
import type { StudioApi } from "../transport.js";
import type { StudioRunSelection } from "../data-controller.js";
import { EmptyView } from "./common.js";
import { TranscriptView } from "./transcript.js";
import { LaunchHistory } from "./launch-history.js";
import type { PipelineRunStudioCommand } from "../../shared/protocol.js";
import { NestedRuns, dateTime, isoTime, relativeTime, runOutcome } from "./runs.js";

export type StepView = "timeline" | "graph";
type RunTab = "steps" | "logs" | "nested" | "details" | "transcript";

function stepSummary(run: StoredPipelineRun): string {
  const order = ["running", "failed", "cancelled", "skipped", "completed", "planned"] as const;
  return (
    order
      .map((value) => [value, run.steps.filter((step) => step.status === value).length] as const)
      .filter(([, count]) => count)
      .map(([value, count]) => count + " " + value)
      .join(" · ") || "No steps"
  );
}

/** Exact identifiers behind a run: IDs, event count, and the definition that produced it. */
export function RunDetails({ run }: { run: StoredPipelineRun }) {
  return (
    <dl class="run-definition-facts">
      <dt>Run ID</dt>
      <dd>
        <code>{run.runId}</code>
      </dd>
      {run.correlationId && (
        <>
          <dt>Correlation ID</dt>
          <dd>
            <code>{run.correlationId}</code>
          </dd>
        </>
      )}
      <dt>Started</dt>
      <dd>
        <code>{isoTime(run.startedAtMs)}</code>
      </dd>
      <dt>Events</dt>
      <dd>{run.eventCount}</dd>
      <dt>Definition ID</dt>
      <dd>
        <code>{run.definitionIdentity?.definitionId ?? "Not recorded (legacy trace)"}</code>
      </dd>
      {run.definitionIdentity && (
        <>
          <dt>Structural fingerprint</dt>
          <dd>
            <code>{run.definitionIdentity.structuralFingerprint}</code>
          </dd>
        </>
      )}
      <dt>Implementation</dt>
      <dd>{run.definitionIdentity?.implementationVersion ?? "Unknown"}</dd>
    </dl>
  );
}

export interface RunDetailProps {
  commands?: readonly PipelineRunStudioCommand[];
  api?: StudioApi;
  canCancel: boolean;
  cancelling: boolean;
  liveRunIds: readonly string[];
  nowMs: number;
  onCancel(id: string): void;
  onCopyLink(id: string): void;
  /** Opens a run; nested-run links pass the run's pipeline when they know it. */
  onSelect(id: string, pipelineId?: string): void;
  onStepView?(view: StepView): void;
  selection: StudioRunSelection;
  stepView?: StepView;
  latestRunId?: string;
  /** Explicit step selection from the run link. */
  stepId?: string;
  onSelectStep?(stepId: string | null): void;
}

export function RunDetail({
  commands,
  api,
  canCancel,
  cancelling,
  liveRunIds,
  nowMs,
  onCancel,
  onCopyLink,
  onSelect,
  onStepView,
  selection,
  stepView = "timeline",
  latestRunId,
  stepId,
  onSelectStep,
}: RunDetailProps) {
  const [tab, setTab] = useState<RunTab>("steps");
  const [focusRequest, setFocusRequest] = useState(0);
  const [autoInspect, setAutoInspect] = useState(true);
  const timeline = useRef<HTMLDivElement>(null);
  const currentRun = selection.status === "ready" ? selection.detail.run : undefined;
  const failures = currentRun?.steps.filter((step) => step.status === "failed") ?? [];
  const inspected = stepId
    ? currentRun?.steps.find((step) => step.id === stepId)
    : autoInspect && currentRun?.status === "failed"
      ? failures[0]
      : undefined;
  const inspectedId = inspected?.id;
  const selectStep = (id: string | null) => {
    setAutoInspect(false);
    onSelectStep?.(id);
  };
  useEffect(() => {
    if (stepId) setTab("steps");
  }, [stepId]);
  useEffect(() => {
    const list = timeline.current;
    if (!list || !inspectedId) return;
    const row = list.querySelector(`[data-step-id="${CSS.escape(inspectedId)}"]`);
    if (!row) return;
    const viewport = list.getBoundingClientRect();
    const bounds = row.getBoundingClientRect();
    if (bounds.top < viewport.top || bounds.bottom > viewport.bottom) {
      list.scrollTop +=
        bounds.top - viewport.top - Math.max(0, (viewport.height - bounds.height) / 2);
    }
  }, [inspectedId, tab, stepView, focusRequest]);
  if (selection.status !== "ready") {
    if (selection.status === "unavailable") {
      return (
        <div class="sheet detail">
          <div class="unavailable-run">
            <strong>Run unavailable</strong>
            <p>
              This run is not in this Studio history. It may have been deleted, or this link may
              refer to another local store.
            </p>
            <code>{selection.runId}</code>
            {latestRunId && (
              <button class="secondary-button" type="button" onClick={() => onSelect(latestRunId)}>
                Select latest run
              </button>
            )}
          </div>
        </div>
      );
    }
    return (
      <div class="sheet detail">
        <EmptyView
          title={selection.status === "loading" ? "Loading run" : "Select a run"}
          copy={
            selection.status === "loading"
              ? "Loading this run's recorded details."
              : "Choose a run from the history to inspect its steps, retry telemetry, logs, and errors."
          }
        />
      </div>
    );
  }
  const { detail } = selection;
  const { run, launch } = detail;
  const commandAvailable = Boolean(
    launch && commands?.some((command) => command.id === launch.commandId)
  );
  const inspectedChildren = inspected
    ? indexChildRunPages(detail.children, detail.childSteps)(inspected.id)
    : undefined;
  const revealStep = (id: string) => {
    setTab("steps");
    selectStep(id);
    setFocusRequest((request) => request + 1);
  };
  const tabs: [RunTab, string][] = [
    ["steps", `Steps · ${run.steps.length}`],
    ...(detail.transcriptAvailable && api
      ? [["transcript", "Transcript"] as [RunTab, string]]
      : []),
    ...(run.logs.length ? [["logs", `Logs · ${run.logs.length}`] as [RunTab, string]] : []),
    ...(detail.childCount
      ? [["nested", `Nested runs · ${detail.descendantCount}`] as [RunTab, string]]
      : []),
    ["details", "Details"],
  ];
  const activeTab = tabs.some(([id]) => id === tab) ? tab : "steps";
  return (
    <article class="sheet detail">
      <div class="detail-body">
        <div class="detail-heading">
          <div class="detail-heading-copy">
            <h2 class={`run-outcome ${run.status}`}>{runOutcome(run)}</h2>
            <p class="run-meta">
              <span title={isoTime(run.startedAtMs)}>Started {dateTime(run.startedAtMs)}</span>
              <span>{relativeTime(run.startedAtMs, nowMs)}</span>
              {run.status !== "completed" && run.durationMs != null && (
                <span>{duration(run.durationMs)}</span>
              )}
              {run.correlationId && <span>Correlation {run.correlationId}</span>}
              {run.dryRun && <span>Dry run</span>}
            </p>
          </div>
          <div class="detail-heading-actions">
            <button
              class="icon-button"
              type="button"
              title="Copy run link"
              aria-label="Copy run link"
              onClick={() => onCopyLink(run.runId)}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                aria-hidden="true"
              >
                <rect x="7" y="5" width="10" height="12" rx="2" />
                <path d="M13 5V4a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h2" />
              </svg>
            </button>
            {canCancel &&
              run.status === "running" &&
              !run.parentRunId &&
              liveRunIds.includes(run.runId) && (
                <button
                  class="danger-button"
                  type="button"
                  disabled={cancelling}
                  onClick={() => onCancel(run.runId)}
                >
                  Cancel run
                </button>
              )}
          </div>
        </div>
        {run.error && (
          <details class="run-diagnostics" open={failures.length === 0}>
            <summary>Error diagnostics</summary>
            <ErrorDiagnostics
              error={run.error}
              failedStepIds={failures.map((step) => step.id)}
              onSelectStep={revealStep}
            />
          </details>
        )}
        <div class="run-tabs" role="tablist" aria-label="Run sections">
          {tabs.map(([id, label]) => (
            <button
              type="button"
              role="tab"
              key={id}
              aria-selected={activeTab === id}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>
        {activeTab === "steps" && (
          <div class="run-investigation">
            <div class="section-title">
              <span>{stepView === "graph" ? "Step graph" : "Step timeline"}</span>
              <span class="section-title-actions">
                <span class="step-counts">{stepSummary(run)}</span>
                {onStepView && run.steps.length > 0 && (
                  <span class="view-toggle" role="group" aria-label="Step view">
                    {(["timeline", "graph"] as const).map((view) => (
                      <button
                        type="button"
                        key={view}
                        aria-pressed={stepView === view}
                        onClick={() => onStepView(view)}
                      >
                        {view === "graph" ? "Graph" : "Timeline"}
                      </button>
                    ))}
                  </span>
                )}
              </span>
            </div>
            {run.steps.length === 0 ? (
              <EmptyView
                title="No planned steps"
                copy="This run ended before a step plan was recorded."
              />
            ) : stepView === "graph" ? (
              <RunGraph
                key={run.runId}
                detail={detail}
                api={api}
                onOpenRun={onSelect}
                selectedStepId={inspectedId}
                focusRequest={focusRequest}
                onSelectStep={selectStep}
              />
            ) : (
              <div class={`steps-layout${inspected ? " has-drawer" : ""}`}>
                <div ref={timeline} class="step-list" role="region" aria-label="Step timeline">
                  {run.steps.map((step) => (
                    <StepRow
                      key={step.id}
                      step={step}
                      steps={run.steps}
                      selected={step.id === inspected?.id}
                      onSelect={onSelectStep && (() => selectStep(step.id))}
                    />
                  ))}
                </div>
                {inspected && (
                  <div class="drawer-slot">
                    <Drawer onClose={() => selectStep(null)}>
                      <StepInspector
                        run={run}
                        step={inspected}
                        childRuns={inspectedChildren?.runs ?? []}
                        childTotal={inspectedChildren?.total ?? 0}
                        onOpenRun={onSelect}
                        onSelectInput={selectStep}
                        onSelectConsumer={selectStep}
                      />
                    </Drawer>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
        {activeTab === "logs" && <RunLogs key={run.runId} logs={run.logs} />}
        {activeTab === "transcript" && api && (
          <TranscriptView key={run.runId} api={api} runId={run.runId} onOpenRun={onSelect} />
        )}
        {activeTab === "nested" && (
          <NestedRuns key={run.runId} api={api} detail={detail} onSelect={onSelect} />
        )}
        {activeTab === "details" && (
          <>
            <RunDetails run={run} />
            {detail.launch !== undefined && (
              <LaunchHistory launch={detail.launch} commandAvailable={commandAvailable} />
            )}
          </>
        )}
      </div>
    </article>
  );
}
