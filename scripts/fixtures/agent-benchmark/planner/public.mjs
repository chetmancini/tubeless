import assert from "node:assert/strict";
import { plan } from "./plan.mjs";
const graph = { ship: ["test", "pack"], test: ["build"], pack: ["build"], build: [], docs: [] };
assert.deepEqual(plan(graph, ["ship"]), ["build", "test", "pack", "ship"]);
assert.throws(() => plan({ x: ["x"] }), { message: "cycle: x -> x" });
