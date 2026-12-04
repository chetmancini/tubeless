import type { ComponentChildren } from "preact";
import { EDGE_KIND_LABEL, type EdgeKind } from "./dependencies.js";
import { graphRunId, nodeStatus, type GraphRun, type GraphStep } from "./input.js";
import { selectionKey, type GraphSelection } from "./selection.js";
import {
  CENTER_Y,
  FRAME_HEADER,
  FRAME_PADDING,
  LABEL_Y,
  RADIUS,
  type ExpansionScene,
  type RunScene,
} from "./scene.js";

const LABEL_CHARS = 18;

const ICON_PATH: Record<string, string> = {
  completed: "M-6 .5 -2 4.5 6.5-4.5",
  failed: "M-4.5-4.5 4.5 4.5M4.5-4.5-4.5 4.5",
  cancelled: "M-4-4H4V4H-4Z",
  skipped: "M-5 5 5-5",
};

/** Draw an edge as a gate once it trips, even when the source is also an input. */
function edgeLook(edge: Pick<RunScene["edges"][number], "kinds" | "state">): EdgeKind {
  return edge.state === "tripped" ? "gate" : edge.kinds[0];
}

function truncate(label: string, chars = LABEL_CHARS): string {
  return label.length > chars ? label.slice(0, Math.max(1, chars - 1)) + "…" : label;
}

export interface GraphUi {
  readonly selection: GraphSelection | null;
  select(selection: GraphSelection): void;
  toggle(key: string, expanded: boolean): void;
  /** True while a node shows its one-shot terminal transition. */
  pulse(key: string, status: string): boolean;
}

function activate(action: () => void) {
  return (event: KeyboardEvent) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    action();
  };
}

function ExpandBadge({
  count,
  expanded,
  label,
  onToggle,
}: {
  count: number;
  expanded: boolean;
  label: string;
  onToggle(): void;
}) {
  const toggle = () => onToggle();
  return (
    <g
      class={`graph-badge${expanded ? " expanded" : ""}`}
      transform={`translate(${RADIUS - 2} ${RADIUS - 3})`}
      role="button"
      tabindex={0}
      aria-expanded={expanded}
      aria-label={`${expanded ? "Collapse" : "Expand"} ${label}`}
      onClick={(event) => {
        event.stopPropagation();
        toggle();
      }}
      onKeyDown={activate(toggle)}
    >
      <circle r={8} />
      <text dy={3}>{expanded ? "−" : count > 99 ? "99+" : count}</text>
    </g>
  );
}

interface GraphNodeProps {
  badge?: ComponentChildren;
  cx: number;
  kind: "item" | "run" | "step";
  label: string;
  onSelect(): void;
  pulse: boolean;
  selected: boolean;
  status: string;
  title: string;
}

function GraphNode(props: GraphNodeProps) {
  const icon = ICON_PATH[props.status];
  return (
    <g
      class={`graph-node ${props.kind} ${props.status}${props.selected ? " selected" : ""}${props.pulse ? " pulse" : ""}`}
      transform={`translate(${props.cx} ${CENTER_Y})`}
    >
      <g
        class="graph-hit"
        role="button"
        tabindex={0}
        aria-pressed={props.selected}
        aria-label={`${props.title}: ${props.status}`}
        onClick={props.onSelect}
        onKeyDown={activate(props.onSelect)}
      >
        <title>{`${props.title} · ${props.status}`}</title>
        <circle class="graph-halo" r={RADIUS + 8} />
        <circle class="graph-focus" r={RADIUS + 4} />
        <circle class="graph-disc" r={RADIUS} />
        {props.kind === "run" && <circle class="graph-ring" r={RADIUS - 4} />}
        <circle class="graph-spinner" r={RADIUS} pathLength={100} />
        {icon && <path class="graph-icon" d={icon} pathLength={20} />}
        <text class="graph-label" y={LABEL_Y - CENTER_Y}>
          {truncate(props.label)}
        </text>
      </g>
      {props.badge}
    </g>
  );
}

function sameSelection(left: GraphSelection | null, right: GraphSelection): boolean {
  return left !== null && selectionKey(left) === selectionKey(right);
}

function ExpansionView({
  expansion,
  run,
  step,
  ui,
}: {
  expansion: ExpansionScene;
  run: GraphRun;
  step: GraphStep;
  ui: GraphUi;
}) {
  return (
    <g class="graph-expansion" transform={`translate(${expansion.x} ${expansion.y})`}>
      <rect class="graph-frame" width={expansion.width} height={expansion.height} rx={10} />
      {expansion.links.map((path) => (
        <path key={path} class="graph-sequence" d={path} />
      ))}
      {expansion.items.map((item) => {
        if (item.kind === "item") {
          const selection: GraphSelection = {
            kind: "item",
            runId: graphRunId(run),
            stepId: step.id,
            itemId: item.detail.id,
          };
          const status = nodeStatus(item.detail.status ?? "running");
          return (
            <g key={"item:" + item.detail.id} transform={`translate(${item.x} ${item.y})`}>
              <GraphNode
                cx={item.width / 2}
                kind="item"
                label={item.label}
                title={item.label}
                status={status}
                selected={sameSelection(ui.selection, selection)}
                pulse={ui.pulse(selectionKey(selection), status)}
                onSelect={() => ui.select(selection)}
              />
            </g>
          );
        }
        const { summary } = item;
        const selection: GraphSelection = { kind: "run", runId: summary.runId };
        const badge = (
          <ExpandBadge
            count={summary.stepCount}
            expanded={item.expanded}
            label={item.label}
            onToggle={() => ui.toggle(selectionKey(selection), !item.expanded)}
          />
        );
        if (item.graph) {
          const label =
            item.label === summary.pipelineId
              ? item.label
              : `${item.label} · ${summary.pipelineId}`;
          return (
            <g key={summary.runId} transform={`translate(${item.x} ${item.y})`}>
              <rect
                class={`graph-run-frame ${summary.status}${sameSelection(ui.selection, selection) ? " selected" : ""}`}
                width={item.width}
                height={item.height}
                rx={8}
              />
              <g
                class="graph-run-header"
                role="button"
                tabindex={0}
                aria-label={`Inspect nested run ${item.label}`}
                onClick={() => ui.select(selection)}
                onKeyDown={activate(() => ui.select(selection))}
              >
                <title>{label}</title>
                <rect width={item.width} height={FRAME_HEADER - 4} rx={8} />
                <foreignObject x={10} width={item.width - 40} height={FRAME_HEADER - 4}>
                  <div class="graph-run-label" aria-hidden="true">
                    {label}
                  </div>
                </foreignObject>
              </g>
              <g transform={`translate(${item.width - 12 - (RADIUS - 2)} ${11 - (RADIUS - 3)})`}>
                {badge}
              </g>
              <g transform={`translate(${(item.width - item.graph.width) / 2} ${FRAME_HEADER})`}>
                <RunSceneView scene={item.graph} ui={ui} />
              </g>
            </g>
          );
        }
        return (
          <g key={summary.runId} transform={`translate(${item.x} ${item.y})`}>
            <GraphNode
              cx={item.width / 2}
              kind="run"
              label={item.unavailable ? "unavailable" : item.expanded ? "loading…" : item.label}
              title={`${item.label} (${summary.pipelineId})`}
              status={summary.status}
              selected={sameSelection(ui.selection, selection)}
              pulse={ui.pulse(selectionKey(selection), summary.status)}
              onSelect={() => ui.select(selection)}
              badge={item.unavailable || !item.expandable ? undefined : badge}
            />
          </g>
        );
      })}
      {expansion.more && (
        <text class="graph-more" x={expansion.width / 2} y={expansion.height - FRAME_PADDING}>
          {expansion.more}
        </text>
      )}
    </g>
  );
}

export function RunSceneView({ scene, ui }: { scene: RunScene; ui: GraphUi }) {
  const runId = graphRunId(scene.run);
  return (
    <g class="graph-run">
      {scene.edges.map((edge) => {
        const selection: GraphSelection = { kind: "edge", runId, from: edge.from, to: edge.to };
        const select = () => ui.select(selection);
        return (
          <g
            key={edge.from + "->" + edge.to}
            class={`graph-edge-group ${edgeLook(edge)} ${edge.state}${sameSelection(ui.selection, selection) ? " selected" : ""}`}
            role="button"
            tabindex={0}
            aria-label={`Connection ${edge.from} to ${edge.to}`}
            onClick={select}
            onKeyDown={activate(select)}
          >
            <title>{`${edge.from} → ${edge.to} · ${edge.kinds.map((kind) => EDGE_KIND_LABEL[kind]).join(", ")}`}</title>
            <path class="graph-edge-hit" d={edge.path} />
            <path class="graph-edge" d={edge.path} />
            {edge.state === "active" && <path class="graph-edge-flow" d={edge.path} />}
            <path class="graph-edge-head" d={edge.head} />
          </g>
        );
      })}
      {scene.steps.map((node) => {
        const { step } = node;
        const selection: GraphSelection = { kind: "step", runId, stepId: step.id };
        const status = nodeStatus(step.status);
        return (
          <g key={step.id} transform={`translate(${node.x} ${node.y})`}>
            {node.expansion && (
              <ExpansionView expansion={node.expansion} run={scene.run} step={step} ui={ui} />
            )}
            <GraphNode
              cx={node.width / 2}
              kind="step"
              label={step.name || step.id}
              title={step.name ? `${step.name} (${step.id})` : step.id}
              status={status}
              selected={sameSelection(ui.selection, selection)}
              pulse={ui.pulse(node.key, status)}
              onSelect={() => ui.select(selection)}
              badge={
                node.itemCount > 0 && (
                  <ExpandBadge
                    count={node.itemCount}
                    expanded={node.expanded}
                    label={step.name || step.id}
                    onToggle={() => ui.toggle(node.key, !node.expanded)}
                  />
                )
              }
            />
          </g>
        );
      })}
    </g>
  );
}
