import { runConcurrentPartial } from "../../dist/utilities/batch.js";

let inputs: number[] = [];
let valid = true;

// Each worker yields once. A failed worker stops new work once its rejection
// is observed, but already admitted siblings must drain.
export async function run(limit: 1 | 2 | 3, failAt: 0 | 1 | 2 | 3) {
  if (inputs.length) return;
  inputs = [limit, failAt];
  let active = 0;
  const started: number[] = [];
  const failure = new Error("worker failed");
  const result = await runConcurrentPartial([0, 1, 2], { concurrency: limit }, async (item) => {
    started.push(item);
    active++;
    if (active > limit) valid = false;
    await Promise.resolve();
    active--;
    if (item === failAt) throw failure;
    return item + 1;
  });
  valid =
    valid &&
    active === 0 &&
    result.ok === (failAt === 3) &&
    (result.ok || result.failure === failure);
  if (limit === 1 && failAt < 3 && started.length !== failAt + 1) valid = false;
  for (const index of [0, 1, 2]) {
    const success = started.includes(index) && index !== failAt;
    if (
      result.completedIndexes.has(index) !== success ||
      result.results[index] !== (success ? index + 1 : undefined)
    )
      valid = false;
  }
  if (result.ok && started.length !== 3) valid = false;
}

export const boundedAndDrained = () => valid;
