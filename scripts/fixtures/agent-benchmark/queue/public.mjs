import assert from "node:assert/strict";
import { deliver } from "./deliver.mjs";
const seen = [];
const results = await deliver([{ id: "a" }, { id: "b" }, { id: "a" }], (job, n) => {
  seen.push(job.id);
  if (job.id === "b" && n === 1) throw Object.assign(Error("busy"), { retryable: true });
  return job.id;
});
assert.equal(seen.length, 3);
assert.deepEqual(results.map((result) => result.attempts), [1, 2, 1]);
