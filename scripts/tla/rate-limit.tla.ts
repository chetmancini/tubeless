import { RateLimiter } from "../../dist/utilities/rate-limit.js";

let times: number[] = [];
let interval = 0;
let late = false;
let concurrent = false;

// Use indices because TLA-ts cannot enumerate a literal above 2^31 - 1.
// Advance one real limiter timer at a time, allowing a late first callback.
export async function wait(size: 0 | 1 | 2 | 3, lag: boolean, queued: boolean) {
  if (interval !== 0) return;
  interval = [100, 1_073_741_824, 2_147_483_647, 2_147_483_648][size];
  late = lag;
  concurrent = queued;
  const limiter = new RateLimiter(interval);
  const clock = globalThis as unknown as {
    setTimeout(callback: () => void, delay: number): number;
  };
  const oldTimer = clock.setTimeout;
  const oldNow = Date.now;
  let now = 0;
  const timers: { due: number; callback: () => void }[] = [];
  Date.now = () => now;
  clock.setTimeout = (callback, delay) => {
    if (delay <= 0 || delay > 2_147_483_647) throw new Error("Invalid timer delay");
    timers.push({ callback, due: now + delay });
    return timers.length;
  };
  async function drainTimers() {
    // Two queued intervals, each spanning at most two timer segments.
    for (let tick = 0; tick < 4 && timers.length > 0; tick++) {
      const timer = timers.shift()!;
      now = Math.max(now, timer.due + (late && now === 0 ? 100 : 0));
      timer.callback();
      // Allow the timer continuation and the caller to record their start.
      await Promise.resolve();
      await Promise.resolve();
    }
  }
  try {
    await limiter.wait();
    times = [now];
    const start = () => limiter.wait().then(() => now);
    const second = start();
    const queuedThird = concurrent ? start() : undefined;
    await drainTimers();
    times.push(await second);
    const third = queuedThird ?? start();
    await drainTimers();
    times.push(await third);
  } finally {
    Date.now = oldNow;
    clock.setTimeout = oldTimer;
  }
}

export const actualGaps = () =>
  interval === 0 ||
  (times.length === 3 && times[0] === 0 && times[1] >= interval && times[2] - times[1] >= interval);
