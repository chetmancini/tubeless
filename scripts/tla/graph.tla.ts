import { topologicalSort, targetClosure, stepEdges } from "../../dist/core/pipeline-graph.js";
import type { AnyStep } from "../../dist/core/pipeline-steps.js";

let edges: boolean[] = [];
let correct = true;

// All 64 directed graphs without self-edges. The edge ab means A requires B.
// C's dependency on B exercises the same edge under two policies.
export function graph(
  ab: boolean,
  ac: boolean,
  ba: boolean,
  bc: boolean,
  ca: boolean,
  cb: boolean
) {
  if (edges.length) return;
  edges = [ab, ac, ba, bc, ca, cb];
  const a: AnyStep = { id: "a", run: () => 0 },
    b: AnyStep = { id: "b", run: () => 0 },
    c: AnyStep = { id: "c", run: () => 0 };
  Object.assign(a, { dependsOn: ab ? [b] : [], optionalDependsOn: ac ? [c] : [] });
  Object.assign(b, { skipAfterFailureOf: ba ? [a] : [], dependsOn: bc ? [c] : [] });
  Object.assign(c, {
    dependsOn: ca ? [a] : [],
    optionalDependsOn: cb ? [b] : [],
    skipAfterFailureOf: cb ? [b] : [],
  });
  const ordered = topologicalSort([a, b, c]);
  const cycle = (ab && ba) || (ac && ca) || (bc && cb) || (ab && bc && ca) || (ac && cb && ba);
  const selected = targetClosure(a);
  correct =
    selected.has(a) &&
    selected.has(b) === ab &&
    selected.has(c) === (ab && bc) &&
    stepEdges(c).length === (ca ? 1 : 0) + (cb ? 1 : 0);
  if (cycle) {
    correct = correct && ordered === null;
    return;
  }
  if (!ordered || ordered.length !== 3) {
    correct = false;
    return;
  }
  const i = ordered.indexOf(a),
    j = ordered.indexOf(b),
    k = ordered.indexOf(c);
  correct =
    correct &&
    i >= 0 &&
    j >= 0 &&
    k >= 0 &&
    (!ab || j < i) &&
    (!ac || k < i) &&
    (!ba || i < j) &&
    (!bc || k < j) &&
    (!ca || i < k) &&
    (!cb || j < k);
}

export const detectsCyclesAndOrdersDependencies = () => correct;
