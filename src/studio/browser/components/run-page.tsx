import type { ComponentChildren } from "preact";
import { useId, useRef, useState } from "preact/hooks";
import type { StoredRunSummary } from "../../../run-store/run-history.js";
import { RunDetail, type RunDetailProps, type StepView } from "./run-detail.js";
import { RunLogProvider } from "../run-logs.js";
import { RunList } from "./runs.js";

interface RunsViewProps extends RunDetailProps {
  historyId?: string;
  roots: readonly StoredRunSummary[];
  /** Pipeline whose runs the list shows; absent for all top-level runs. */
  pipelineId?: string;
  /** The run list still shows another scope while this one loads. */
  listLoading?: boolean;
  search?: ComponentChildren;
  filtering?: boolean;
  pipelineName?(pipelineId: string): string;
  matchingRootCount?: number;
  offset?: number;
  onPage?(offset: number): void;
  totalRunCount: number;
}

/** Run page: the scoped run list beside one run's details. */
export function RunsView(props: RunsViewProps) {
  const [stepView, setStepView] = useState<StepView>(props.stepView ?? "timeline");
  const [historyOpen, setHistoryOpen] = useState(false);
  const historyId = useId();
  const historyToggle = useRef<HTMLButtonElement>(null);
  const selected =
    props.selection.status === "ready" || props.selection.status === "loading"
      ? props.selection
      : undefined;
  const matching = props.matchingRootCount ?? props.roots.length;
  return (
    <div class={`run-page${historyOpen ? " history-open" : ""}`}>
      <button
        class="secondary-button history-toggle"
        type="button"
        ref={historyToggle}
        aria-expanded={historyOpen}
        aria-controls={historyId}
        onClick={() => setHistoryOpen((open) => !open)}
      >
        Run history
      </button>
      <RunList
        id={historyId}
        search={props.search}
        runs={props.roots}
        nowMs={props.nowMs}
        onSelect={(runId) => {
          setHistoryOpen(false);
          if (historyOpen) historyToggle.current?.focus();
          props.onSelect(runId);
        }}
        selectedRunId={selected?.runId}
        selectedRootRunId={props.pipelineId ? undefined : selected?.summary?.rootRunId}
        showPipeline={!props.pipelineId}
        pipelineName={props.pipelineName}
        title={
          props.pipelineId
            ? `${props.pipelineName?.(props.pipelineId) ?? props.pipelineId} runs`
            : "Pipeline runs"
        }
        subtitle={props.pipelineId ? "Includes nested runs" : "Across all pipelines"}
        count={
          props.pipelineId
            ? matching + (matching === 1 ? " run" : " runs")
            : `${matching} top-level · ${props.totalRunCount} total`
        }
        empty={
          props.listLoading
            ? { title: "Loading runs", copy: "Loading this list." }
            : props.filtering
              ? { title: "No matching runs", copy: "Try another pipeline, run, or correlation ID." }
              : {
                  title: "No recorded runs",
                  copy: "Start a run from a pipeline page to create local history.",
                }
        }
        matchingCount={matching}
        offset={props.offset}
        onPage={props.onPage}
      />
      <RunLogProvider
        key={props.historyId}
        historyId={props.historyId}
        api={props.api}
        runId={selected?.runId}
      >
        <RunDetail
          key={selected?.runId ?? props.selection.status}
          {...props}
          stepView={stepView}
          onStepView={setStepView}
        />
      </RunLogProvider>
    </div>
  );
}
