import { withRetry } from "../../dist/utilities/retry.js";

let inputs: number[] = [];
let valid = true;

// success=5 exercises exhaustion even with the largest attempt budget.
export async function retry(
  max: 1 | 2 | 3 | 4,
  success: 1 | 2 | 3 | 4 | 5,
  cap: 0 | 3 | 20,
  stop: boolean
) {
  if (inputs.length) return;
  inputs = [max, success, cap, stop ? 1 : 0];
  let calls = 0;
  let sleeps = 0;
  let result = 0;
  const failure = new Error("retry");
  try {
    result = await withRetry(
      async ({ attempt }) => {
        calls++;
        if (attempt !== calls) valid = false;
        if (calls !== success) throw failure;
        return calls;
      },
      {
        maxAttempts: max,
        baseDelayMs: 2,
        maxDelayMs: cap,
        shouldRetry: () => !stop,
        sleep: async (delay) => {
          if (delay !== Math.min(cap, [2, 4, 8][sleeps])) valid = false;
          sleeps++;
        },
      }
    );
  } catch (error) {
    if (error !== failure) throw error;
  }
  const allowed = stop ? 1 : max;
  valid =
    valid &&
    calls === Math.min(success, allowed) &&
    sleeps === calls - 1 &&
    result === (success <= allowed ? success : 0);
}

export const boundedAttemptsAndBackoff = () => valid;
