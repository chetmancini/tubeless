import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { plan } from "./plan.mjs";
const graph = Object.freeze({ unrelated: ["gone"], x: ["z"], y: ["z"], z: [], ["__proto__"]: [] });
assert.deepEqual(plan(graph, ["y", "x", "x", "__proto__"]), ["z", "y", "x", "__proto__"]);
assert.throws(() => plan(graph, ["constructor"]), { message: "missing: constructor" });
assert.deepEqual(plan({ b: ["c"], a: [], c: [] }), ["c", "b", "a"]);
function cli(input, args, out, error = "") {
  const r = spawnSync(process.execPath, ["cli.mjs", ...args], { input: JSON.stringify(input), encoding: "utf8" });
  assert.deepEqual([r.status, r.stdout, r.stderr], [error ? 2 : 0, out, error]);
}
cli(graph, ["--target", "y", "--target", "x"], '["z","y","x"]\n');
cli(graph, [], "", "missing: gone\n");
cli({ top: ["b"], b: ["a"], a: ["b"] }, [], "", "cycle: b -> a -> b\n");
for (const args of [["--target"], ["--unknown"], ["--target", "--target", "x"]]) cli(graph, args, "", "usage\n");
