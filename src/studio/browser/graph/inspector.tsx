import { useRunLogs } from "../run-logs.js";
import { Fragment, type ComponentChildren } from "preact";
import type { StoredRunSummary } from "../../../run-store/run-history.js";
import { graphRunId, nodeStatus, type GraphRun, type GraphStep } from "./input.js";
import { StepArtifacts } from "../components/artifacts.js";
import { ErrorDiagnostics, LogLines } from "../components/debugging.js";
import { Status, StepTelemetry } from "../components/steps.js";
import { duration, shortId } from "../format.js";
import { useEscapeDismiss } from "../escape-dismiss.js";

import {
  EDGE_KIND_LABEL,
  edgeState,
  incomingEdges,
  type EdgeKind,
  type EdgeState,
} from "./dependencies.js";
import type { GraphScene } from "./scene.js";
import { selectionKey, type GraphSelection } from "./selection.js";

const runOffset = (run: GraphRun, ms: number | undefined) =>
  ms === undefined || run.startedAtMs === undefined ? "—" : "+" + duration(ms - run.startedAtMs);

function Facts({ rows }: { rows: readonly (readonly [string, ComponentChildren])[] }) {
  return (
    <dl class="graph-facts">
      {rows.map(([label, value]) => (
        <Fragment key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </Fragment>
      ))}
    </dl>
  );
}

function ConnectionList({
  title,
  empty,
  rows,
}: {
  title: string;
  empty: string;
  rows: readonly { id: string; kinds: readonly EdgeKind[]; status: string; onSelect(): void }[];
}) {
  return (
    <div class="graph-io">
      <h4>{title}</h4>
      {rows.length === 0 && <p class="graph-hint">{empty}</p>}
      {rows.map((row) => (
        <button type="button" key={row.id} onClick={row.onSelect}>
          <Status value={row.status} />
          <code>{row.id}</code>
          <small>{row.kinds.map((kind) => EDGE_KIND_LABEL[kind]).join(" + ")}</small>
        </button>
      ))}
    </div>
  );
}

function ChildRunList({
  runs,
  total,
  onOpenRun,
}: {
  runs: readonly StoredRunSummary[];
  total: number;
  onOpenRun(runId: string, pipelineId?: string): void;
}) {
  if (runs.length === 0) return null;
  const label = total > runs.length ? `${runs.length} of ${total}` : String(runs.length);
  return (
    <div class="graph-io">
      <h4>Nested runs ({label})</h4>
      <div class="nested-runs">
        {runs.map((child) => (
          <button
            class="nested-run"
            type="button"
            key={child.runId}
            onClick={() => onOpenRun(child.runId, child.pipelineId)}
          >
            <Status value={child.status} />
            <strong>{child.origin?.itemKey ?? child.pipelineId}</strong>
            <small>
              {duration(child.durationMs)} · {child.stepCount} step
              {child.stepCount === 1 ? "" : "s"}
            </small>
          </button>
        ))}
      </div>
    </div>
  );
}

export function Drawer({ children, onClose }: { children: ComponentChildren; onClose(): void }) {
  useEscapeDismiss(onClose);
  return (
    <aside class="step-drawer" aria-label="Inspector">
      <button class="close-button drawer-close" type="button" aria-label="Close" onClick={onClose}>
        ×
      </button>
      {children}
    </aside>
  );
}

interface StepInspectorProps {
  run: GraphRun;
  step: GraphStep;
  /** Child runs this step started, as far as they are loaded. */
  childRuns: readonly StoredRunSummary[];
  childTotal: number;
  onOpenRun(runId: string, pipelineId?: string): void;
  onSelectInput(stepId: string): void;
  onSelectConsumer(stepId: string): void;
}

export function StepInspector({
  run,
  step,
  childRuns,
  childTotal,
  onOpenRun,
  onSelectInput,
  onSelectConsumer,
}: StepInspectorProps) {
  const statusOf = (id: string) => run.steps.find((candidate) => candidate.id === id)?.status;
  const inputs = [...incomingEdges(step)].map(([id, kinds]) => ({
    id,
    kinds,
    status: statusOf(id) ?? "planned",
    onSelect: () => onSelectInput(id),
  }));
  const consumers = run.steps.flatMap((candidate) => {
    const kinds = incomingEdges(candidate).get(step.id);
    return kinds
      ? [
          {
            id: candidate.id,
            kinds,
            status: candidate.status ?? "planned",
            onSelect: () => onSelectConsumer(candidate.id),
          },
        ]
      : [];
  });
  const { logs: runLogs, notice } = useRunLogs(run);
  const logs = runLogs.filter((log) => log.stepId === step.id);
  const retries = step.attempt?.retries.length ?? 0;
  return (
    <div class="graph-inspector">
      <div class="graph-kicker">Step · {run.pipelineId}</div>
      <div class="step-label">
        <h3>{step.name || step.id}</h3>
        <Status value={step.status ?? "planned"} outputSource={step.outputSource} />
      </div>
      {run.logs && (
        <section class="graph-io" aria-label="Step logs">
          <h4>Logs ({logs.length})</h4>
          {notice}
          {logs.length ? (
            <LogLines logs={logs} showStep={false} />
          ) : (
            !notice && <p class="graph-hint">No logs available for this step</p>
          )}
        </section>
      )}
      {step.status === "failed" && run.error && <ErrorDiagnostics error={run.error} />}
      <Facts
        rows={[
          ["Started", runOffset(run, step.startedAtMs)],
          ["Finished", runOffset(run, step.finishedAtMs)],
          ["Duration", duration(step.durationMs)],
          ...(retries ? [["Retries", retries] as const] : []),
        ]}
      />
      <div class="step-telemetry">
        <StepTelemetry step={step} steps={run.steps} />
      </div>
      <ConnectionList title="Inputs" empty="None: this step starts the graph." rows={inputs} />
      <ConnectionList
        title="Consumers"
        empty="None: no later step depends on this output."
        rows={consumers}
      />
      <ChildRunList runs={childRuns} total={childTotal} onOpenRun={onOpenRun} />
    </div>
  );
}

const EDGE_STATE_COPY: Record<EdgeState, (from: string, to: string) => string> = {
  active: (from, to) => `${to} is running with ${from}'s output.`,
  blocked: (from, to) => `${from} did not produce an output, so ${to} could not use it.`,
  candidate: (from, to) =>
    `Candidate: ${to} has not started, so ${from}'s output is not consumed yet.`,
  settled: (from) => `The gate did not trip: ${from} neither failed nor was cancelled.`,
  tripped: (from, to) => `${from} failed or was cancelled, which skips ${to}.`,
  unused: (from, to) => `${to} did not receive ${from}'s output.`,
  used: (from, to) => `${from} produced an output that fed ${to}.`,
};

const EDGE_KIND_COPY: Record<EdgeKind, (from: string, to: string) => string> = {
  input: (from, to) => `${to} receives ${from}'s output as a required typed input.`,
  optional: (from, to) => `${to} receives ${from}'s output only when ${from} produced one.`,
  gate: (from, to) => `${to} is skipped when ${from} fails or is cancelled.`,
};

export function renderInspector({
  selection,
  ctx,
  select,
  toggle,
  onOpenRun,
}: {
  selection: GraphSelection | null;
  ctx: GraphScene;
  select(selection: GraphSelection): void;
  toggle(key: string, expanded: boolean): void;
  onOpenRun(runId: string, pipelineId?: string): void;
}) {
  const run = selection ? ctx.runs.get(selection.runId) : undefined;
  if (selection?.kind === "run") {
    const summary = ctx.summaries.get(selection.runId);
    if (summary) {
      const parent = summary.parentRunId ? ctx.runs.get(summary.parentRunId) : undefined;
      const tool = parent?.agentTurn?.calls.find(
        (call) => call.callId === summary.origin?.itemKey
      )?.tool;
      const expanded = ctx.wanted.has(summary.runId);
      return (
        <div class="graph-inspector">
          <div class="graph-kicker">Nested run</div>
          <h3>{summary.pipelineId}</h3>
          <Status value={summary.status} />
          <Facts
            rows={[
              ["Run", <code title={summary.runId}>{shortId(summary.runId)}</code>],
              ...(summary.origin?.stepId
                ? [["Started by", <code>{summary.origin.stepId}</code>] as const]
                : []),
              ...(tool ? [["Tool", <code>{tool}</code>] as const] : []),
              ...(summary.origin?.iteration !== undefined
                ? [["Iteration", String(summary.origin.iteration)] as const]
                : []),
              ...(summary.origin?.itemKey !== undefined && !tool
                ? [["Item", <code>{summary.origin.itemKey}</code>] as const]
                : []),
              ["Duration", duration(summary.durationMs)],
              ["Steps", String(summary.stepCount)],
              ["Nested", String(summary.descendantCount)],
            ]}
          />
          <div class="graph-actions">
            <button
              class="primary-button"
              type="button"
              onClick={() => onOpenRun(summary.runId, summary.pipelineId)}
            >
              Open run
            </button>
            {ctx.expandable.has(summary.runId) && (
              <button
                class="secondary-button"
                type="button"
                onClick={() => toggle(selectionKey(selection), !expanded)}
              >
                {expanded ? "Collapse steps" : "Show steps"}
              </button>
            )}
          </div>
          {ctx.canLoad && !ctx.expandable.has(summary.runId) && (
            <p class="graph-hint">
              This run is nested too deeply to draw here. Open it to see its steps.
            </p>
          )}
        </div>
      );
    }
  }
  if (run && selection?.kind === "item") {
    const step = run.steps.find((candidate) => candidate.id === selection.stepId);
    const detail = step?.progress?.details?.find((candidate) => candidate.id === selection.itemId);
    if (step && detail) {
      return (
        <div class="graph-inspector">
          <div class="graph-kicker">Dynamic item · {step.name || step.id}</div>
          <h3>{detail.name ?? detail.id}</h3>
          <Status
            value={nodeStatus(detail.status ?? "running")}
            outputSource={detail.outputSource}
          />
          <Facts
            rows={[
              ["Item", <code>{detail.id}</code>],
              ...(detail.label ? [["Activity", detail.label] as const] : []),
              ...(detail.total !== undefined
                ? [["Progress", `${detail.completed ?? 0} / ${detail.total}`] as const]
                : []),
            ]}
          />
          <p class="graph-hint">
            Reported by {step.id}'s progress. No nested run was recorded for this item.
          </p>
          <div class="graph-actions">
            <button
              class="secondary-button"
              type="button"
              onClick={() => select({ kind: "step", runId: graphRunId(run), stepId: step.id })}
            >
              Inspect {step.id}
            </button>
          </div>
        </div>
      );
    }
  }
  if (run && selection?.kind === "edge") {
    const source = run.steps.find((step) => step.id === selection.from);
    const target = run.steps.find((step) => step.id === selection.to);
    const kinds = target ? incomingEdges(target).get(selection.from) : undefined;
    if (source && target && kinds) {
      const state = edgeState(kinds, source, target);
      return (
        <div class="graph-inspector">
          <div class="graph-kicker">Connection · {run.pipelineId}</div>
          <h3>
            {source.id} → {target.id}
          </h3>
          {kinds.map((kind) => (
            <p class="graph-hint" key={kind}>
              <b>{EDGE_KIND_LABEL[kind]}.</b> {EDGE_KIND_COPY[kind](source.id, target.id)}
            </p>
          ))}
          <p class={`graph-edge-state ${state}`}>{EDGE_STATE_COPY[state](source.id, target.id)}</p>
          <Facts
            rows={[
              [
                "Source",
                <Status value={nodeStatus(source.status)} outputSource={source.outputSource} />,
              ],
              [
                "Target",
                <Status value={nodeStatus(target.status)} outputSource={target.outputSource} />,
              ],
              ["Output ready", runOffset(run, source.finishedAtMs)],
              ["Consumed", runOffset(run, target.startedAtMs)],
            ]}
          />
          {source.artifacts && source.artifacts.length > 0 && (
            <div class="graph-io">
              <h4>Recorded source artifacts</h4>
              <StepArtifacts artifacts={source.artifacts} stepId={source.id} />
            </div>
          )}
          <div class="graph-actions">
            {[source, target].map((step) => (
              <button
                class="secondary-button"
                type="button"
                key={step.id}
                onClick={() => select({ kind: "step", runId: graphRunId(run), stepId: step.id })}
              >
                Inspect {step.id}
              </button>
            ))}
          </div>
        </div>
      );
    }
  }
  if (run && selection?.kind === "step") {
    const step = run.steps.find((candidate) => candidate.id === selection.stepId);
    if (step) {
      const childPage = ctx.childRunPages.get(selection.runId)?.(step.id);
      return (
        <StepInspector
          run={run}
          step={step}
          childRuns={childPage?.runs ?? []}
          childTotal={childPage?.total ?? 0}
          onOpenRun={onOpenRun}
          onSelectInput={(id) =>
            select({ kind: "edge", runId: graphRunId(run), from: id, to: step.id })
          }
          onSelectConsumer={(id) =>
            select({ kind: "edge", runId: graphRunId(run), from: step.id, to: id })
          }
        />
      );
    }
  }
  return null;
}
