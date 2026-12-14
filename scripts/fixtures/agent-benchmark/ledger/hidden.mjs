import assert from "node:assert/strict";
import { parse } from "./parse.mjs";
import { reconcile } from "./reconcile.mjs";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";

assert.deepEqual(parse(" \r\n A , one , -1.005 \r\nB,two,+2.675\nC,x,-0.001"), [
  { id: "A", account: "one", cents: -101 },
  { id: "B", account: "two", cents: 268 },
  { id: "C", account: "x", cents: 0 },
]);
for (const row of ["", "a", "x, ,1", ",z,1", "x,y,1.0001", "x,y,2,3", "x,y,1e1", "x,y,.50", "x,y,2."]) {
  if (row) assert.throws(() => parse(row), { message: "invalid row" });
}
assert.deepEqual(reconcile(["", " \n"]), {});
const batch = ["a,old,1\nb,zero,1.25\nc,zero,-1.25", "a,__proto__,5.225\nd,constructor,3\nd,constructor,2.34"];
const expected = { zero: 0, ["__proto__"]: 523, constructor: 234 };
assert.deepEqual(reconcile(batch), expected);
const files = batch.map((text, i) => {
  const path = "/tmp/ledger-" + i;
  writeFileSync(path, text);
  return path;
});
assert.deepEqual(JSON.parse(execFileSync(process.execPath, ["cli.mjs", ...files], { encoding: "utf8" })), expected);
