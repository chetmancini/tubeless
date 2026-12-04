import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { preferredScrollBehavior } from "../components/common.js";
import type { StudioApi } from "../transport.js";
import { RunDetailLoader } from "../run-detail-loader.js";
import { GraphPanel } from "./graph-panel.js";
import { graphRunId, type GraphDetail } from "./input.js";
import { Drawer, renderInspector } from "./inspector.js";
import { RunSceneView, type GraphUi } from "./scene-view.js";
import { buildGraphScene, type RunLoad } from "./scene.js";
import { selectionKey, type GraphSelection } from "./selection.js";

const TERMINAL: Record<string, true> = { cancelled: true, completed: true, failed: true };

function usePulse(): (key: string, status: string) => boolean {
  const seen = useRef(new Map<string, string>());
  const pulsing = useRef(new Set<string>());
  return (key, status) => {
    const previous = seen.current.get(key);
    seen.current.set(key, status);
    if (previous !== undefined && previous !== status) {
      if (TERMINAL[status]) pulsing.current.add(key);
      else pulsing.current.delete(key);
    }
    return pulsing.current.has(key);
  };
}

export interface RunGraphProps {
  detail: GraphDetail;
  /** Loads nested run steps for in-place expansion; nested runs stay collapsed without it. */
  api?: Pick<StudioApi, "loadRunDetail">;
  onOpenRun(runId: string, pipelineId?: string): void;
  /** Top-level step to select, following the page URL. */
  selectedStepId?: string;
  /** Changes when a diagnostic asks to reveal the selected step. */
  focusRequest?: number;
  /** Reports a top-level step selection, or null for any other selection or none. */
  onSelectStep?(stepId: string | null): void;
}

/** Live top-to-bottom DAG of one run's steps with expandable child pipelines. */
export function RunGraph({
  detail,
  api,
  onOpenRun,
  selectedStepId,
  focusRequest,
  onSelectStep,
}: RunGraphProps) {
  const runId = graphRunId(detail.run);
  const [toggles, setToggles] = useState<ReadonlyMap<string, boolean>>(new Map());
  const opened = useRef<ReadonlySet<string>>(new Set());
  const loaders = useMemo(() => new Map<string, RunDetailLoader>(), [api, runId]);
  const [loaded, setLoaded] = useState<{
    owner: typeof loaders;
    runs: ReadonlyMap<string, RunLoad>;
  }>({ owner: loaders, runs: new Map() });
  const loads = loaded.owner === loaders ? loaded.runs : new Map<string, RunLoad>();
  useEffect(
    () => () => {
      for (const loader of loaders.values()) loader.dispose();
    },
    [loaders]
  );
  const [selection, setSelection] = useState<GraphSelection | null>(() =>
    selectedStepId ? { kind: "step", runId, stepId: selectedStepId } : null
  );
  const pulse = usePulse();
  const drawer = useRef<HTMLDivElement>(null);
  const select = (next: GraphSelection | null) => {
    setSelection(next);
    onSelectStep?.(next?.kind === "step" && next.runId === runId ? next.stepId : null);
  };
  useEffect(() => {
    setSelection((current) => {
      const ownStep = current?.kind === "step" && current.runId === runId;
      if (!selectedStepId) return ownStep ? null : current;
      return ownStep && current.stepId === selectedStepId
        ? current
        : { kind: "step", runId, stepId: selectedStepId };
    });
  }, [runId, selectedStepId]);
  useEffect(() => {
    if (focusRequest)
      drawer.current?.scrollIntoView({ block: "nearest", behavior: preferredScrollBehavior() });
  }, [focusRequest]);
  const ctx = useMemo(
    () =>
      buildGraphScene(detail, {
        loads,
        toggles,
        opened: opened.current,
        canLoad: api !== undefined,
      }),
    [api, detail, loads, toggles]
  );
  opened.current = ctx.opened;
  const { scene } = ctx;
  useEffect(() => {
    for (const [id, loader] of loaders) {
      if (!ctx.wanted.has(id)) {
        loader.dispose();
        loaders.delete(id);
      }
    }
    if (!api) return;
    for (const id of ctx.wanted) {
      let loader = loaders.get(id);
      if (!loader) {
        loader = new RunDetailLoader(api, id, (detail) => {
          setLoaded((previous) => {
            const runs = previous.owner === loaders ? previous.runs : new Map<string, RunLoad>();
            return {
              owner: loaders,
              runs: new Map(runs).set(id, detail ?? runs.get(id) ?? "missing"),
            };
          });
        });
        loaders.set(id, loader);
      }
      loader.update(ctx.summaries.get(id)!);
    }
  }, [api, ctx, loaders]);

  const toggle = (key: string, expanded: boolean) =>
    setToggles((previous) => new Map(previous).set(key, expanded));
  const ui: GraphUi = { selection, select, toggle, pulse };
  const inspector = renderInspector({ selection, ctx, select, toggle, onOpenRun });
  return (
    <div class={`steps-layout${inspector ? " has-drawer" : ""}`}>
      <GraphPanel
        scene={scene}
        hasInspector={Boolean(inspector)}
        selectedStepKey={selection?.kind === "step" ? selectionKey(selection) : undefined}
        focusRequest={focusRequest}
      >
        <RunSceneView scene={scene} ui={ui} />
      </GraphPanel>
      {inspector && (
        <div ref={drawer} class="drawer-slot">
          <Drawer onClose={() => select(null)}>{inspector}</Drawer>
        </div>
      )}
    </div>
  );
}
