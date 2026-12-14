import assert from "node:assert/strict";
import { reconcile } from "./reconcile.mjs";
assert.deepEqual(reconcile(["1,A,1.005\n2,B,1.23", "2,B,4.00"]), { A: 101, B: 400 });
assert.deepEqual(reconcile(["a,x,0.50\nb,x,-0.50"]), { x: 0 });
