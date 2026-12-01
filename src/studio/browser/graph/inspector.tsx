import { Fragment, type ComponentChildren } from "preact";
import type { StoredRunSummary } from "../../../run-store/run-history.js";
import type { GraphRun, GraphStep } from "./input.js";
import { ErrorDiagnostics, LogLines } from "../components/debugging.js";
import { Status, StepTelemetry } from "../components/steps.js";
import { duration } from "../format.js";
import { useEscapeDismiss } from "../escape-dismiss.js";

import { incomingEdges, type EdgeKind } from "./dependencies.js";

export const EDGE_KIND_LABEL: Record<EdgeKind, string> = {
  input: "Required input",
  optional: "Optional input",
  gate: "Failure gate",
};

export const runOffset = (run: GraphRun, ms: number | undefined) =>
  ms === undefined || run.startedAtMs === undefined ? "—" : "+" + duration(ms - run.startedAtMs);

export function Facts({ rows }: { rows: readonly (readonly [string, ComponentChildren])[] }) {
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
  const logs = (run.logs ?? []).filter((log) => log.stepId === step.id);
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
          {logs.length ? (
            <LogLines logs={logs} showStep={false} />
          ) : (
            <p class="graph-hint">No logs available for this step</p>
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
