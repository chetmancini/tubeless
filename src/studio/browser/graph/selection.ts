import { graphKey } from "./input.js";

export type GraphSelection =
  | { kind: "step"; runId: string; stepId: string }
  | { kind: "edge"; runId: string; from: string; to: string }
  | { kind: "run"; runId: string }
  | { kind: "item"; runId: string; stepId: string; itemId: string };

export function selectionKey(selection: GraphSelection): string {
  const { kind, runId } = selection;
  switch (kind) {
    case "step":
      return graphKey(kind, runId, selection.stepId);
    case "edge":
      return graphKey(kind, runId, selection.from, selection.to);
    case "run":
      return graphKey(kind, runId);
    case "item":
      return graphKey(kind, runId, selection.stepId, selection.itemId);
  }
}
