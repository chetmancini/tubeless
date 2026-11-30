import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { revealWithin } from "../components/common.js";
import type { RunScene } from "./scene.js";

const MARGIN = 18;

interface GraphPanelProps {
  scene: RunScene;
  children: ComponentChildren;
  hasInspector: boolean;
  /** Includes the owning run so equal step IDs in nested runs stay distinct. */
  selectedStepKey?: string;
  focusRequest?: number;
}

export function GraphPanel({
  scene,
  children,
  hasInspector,
  selectedStepKey,
  focusRequest,
}: GraphPanelProps) {
  const canvas = useRef<HTMLDivElement>(null);
  const width = scene.width + MARGIN * 2;
  const height = scene.height + MARGIN * 2;
  useLayoutEffect(() => {
    const scrollport = canvas.current;
    if (!scrollport || selectedStepKey === undefined) return;
    const reveal = () => {
      const node = scrollport.querySelector(".graph-node.step.selected");
      if (node) revealWithin(scrollport, node);
    };
    reveal();
    const resize = new ResizeObserver(reveal);
    resize.observe(scrollport);
    if (scrollport.firstElementChild) resize.observe(scrollport.firstElementChild);
    return () => resize.disconnect();
  }, [selectedStepKey, focusRequest]);

  return (
    <section class="graph-panel" aria-label="Run graph">
      <div class="graph-canvas" ref={canvas}>
        <svg
          width={width}
          height={height}
          viewBox={`${-MARGIN} ${-MARGIN} ${width} ${height}`}
          role="group"
          aria-label={`${scene.run.pipelineId} step graph`}
        >
          {children}
        </svg>
      </div>
      <div class="graph-legend" aria-hidden="true">
        <span>
          <i class="running" />
          Running
        </span>
        <span>
          <i class="completed" />
          Completed
        </span>
        <span>
          <i class="failed" />
          Failed
        </span>
        <span>
          <i class="cancelled" />
          Cancelled
        </span>
        <span>
          <i class="skipped" />
          Skipped
        </span>
        <span>
          <i class="planned" />
          Planned
        </span>
        <span>
          <b class="candidate" />
          Candidate input
        </span>
        <span>
          <b class="used" />
          Consumed input
        </span>
        <span>
          <b class="gate" />
          Failure gate
        </span>
        <span>
          <i class="run" />
          Nested run
        </span>
        {!hasInspector && (
          <span class="graph-legend-hint">
            Select a step, connection, or nested run to inspect it.
          </span>
        )}
      </div>
    </section>
  );
}
