import assert from "node:assert/strict";
import { deliver } from "./deliver.mjs";
import { setImmediate as tick } from "node:timers/promises";
const jobs = Object.freeze(["a", "b", "a", "c", "d", "b"].map((id, payload) => Object.freeze({ id, payload })));
for (const limits of [{ concurrency: 0 }, { concurrency: 1.5 }, { retries: -1 }, { retries: NaN }]) {
  let called = false;
  await assert.rejects(deliver(jobs, () => { called = true; }, limits), RangeError);
  assert.equal(called, false);
}
let release;
const gate = new Promise((done) => { release = done; });
const calls = [];
const work = deliver(jobs, async (job, n) => {
  assert.equal(job, jobs.find((j) => j.id === job.id));
  calls.push(job.id + n);
  if (job.id === "a") await gate;
  if (job.id === "b") throw Object.assign(Error("later"), { retryable: true });
  if (job.id === "c") throw Error("no");
  return job.payload;
}, { concurrency: 2, retries: 2 });
await tick();
assert.deepEqual(calls, ["a1", "b1", "b2", "b3", "c1", "d1"]);
release();
const a = { id: "a", ok: true, value: 0, attempts: 1 };
const b = { id: "b", ok: false, error: "later", attempts: 3 };
assert.deepEqual(await work, [a, b, a, { id: "c", ok: false, error: "no", attempts: 1 },
  { id: "d", ok: true, value: 4, attempts: 1 }, b]);
assert.deepEqual(await deliver([jobs[0]], () => 42), [{ ...a, value: 42 }]);
assert.deepEqual(await deliver([], () => 1), []);
