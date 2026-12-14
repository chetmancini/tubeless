import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { load } from "./load.mjs";
const config = JSON.parse(readFileSync("routes.json"));
assert.equal(config.version, 2);
assert.deepEqual(load(config).map((r) => r.id), ["preview", "invoices", "support"]);
assert.equal(load([{ id: "test", owner: "a", dest: "x" }])[0].enabled, true);
