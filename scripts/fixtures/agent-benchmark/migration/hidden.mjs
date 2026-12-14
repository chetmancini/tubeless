import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { upgrade, load } from "./load.mjs";
const saved = JSON.parse(readFileSync("routes.json"));
assert.deepEqual(saved, {
  version: 2, order: ["preview", "invoices", "support"],
  routes: {
    preview: { target: "canary", owner: "tooling", active: false, tags: ["test"] },
    invoices: { target: "queue", owner: "accounts", active: true, timeout: 0 },
    support: { target: "inbox", owner: "oncall", active: true, tags: [] }
  }
});
const rows = ["10", "1", "__proto__"].map((id) => ({ id, dest: "a", owner: "b", opts: { v: [0] } }));
const v2 = upgrade(rows);
assert.deepEqual(v2.order, ["10", "1", "__proto__"]);
assert.deepEqual(load(v2), rows.map((r) => ({ ...r, enabled: true })));
load(v2)[0].opts.v.push(1);
assert.deepEqual(v2.routes["10"].opts.v, [0]);
v2.routes["10"].opts.v.push(2);
load(rows)[0].opts.v.push(3);
assert.deepEqual(rows[0].opts.v, [0]);
for (const bad of [[rows[0], rows[0]], { ...saved, version: 3 }, { ...saved, order: [] },
  { ...saved, order: ["support","preview","preview"] }, { ...saved, order: [...saved.order, "other"] }]) {
  assert.throws(() => load(bad), { message: "invalid routes" });
}
assert.throws(() => upgrade([rows[0], rows[0]]), { message: "invalid routes" });
