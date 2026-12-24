import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_TIMEOUT_DELAY_MS } from "./abort.js";
import { RateLimiter } from "./rate-limit.js";

describe("RateLimiter", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("resolves immediately for the first call", async () => {
    vi.useFakeTimers();
    const limiter = new RateLimiter(1000);
    const first = limiter.wait();
    expect(vi.getTimerCount()).toBe(0);
    await first;
  });

  it.each([false, true])("spaces starts after a late timer (already queued=%s)", async (queued) => {
    vi.useFakeTimers({ now: 0 });
    const limiter = new RateLimiter(100);
    await limiter.wait();
    const second = limiter.wait();
    const third = queued ? limiter.wait() : undefined;
    // Both timers may be overdue when the event loop resumes.
    const now = Date.now;
    vi.spyOn(Date, "now").mockImplementation(() => now() + 100);
    await vi.advanceTimersByTimeAsync(100);
    await second;
    const started = (third ?? limiter.wait()).then(() => Date.now());
    await vi.advanceTimersByTimeAsync(100);
    expect(await started).toBe(300);
  });

  it.each([1_073_741_824, MAX_TIMEOUT_DELAY_MS, MAX_TIMEOUT_DELAY_MS + 1])(
    "waits for every queued deadline with interval %i",
    async (interval) => {
      vi.useFakeTimers({ now: 0 });
      const limiter = new RateLimiter(interval);
      await limiter.wait();
      const starts = [limiter.wait(), limiter.wait()].map((wait) => wait.then(() => Date.now()));
      await vi.advanceTimersByTimeAsync(2 * interval);
      expect(await Promise.all(starts)).toEqual([interval, 2 * interval]);
    }
  );

  it("can cancel during the remainder of a long wait", async () => {
    vi.useFakeTimers({ now: 0 });
    const limiter = new RateLimiter(MAX_TIMEOUT_DELAY_MS + 100);
    const controller = new AbortController();
    await limiter.wait();
    const pending = limiter.wait(controller.signal);
    await vi.advanceTimersByTimeAsync(MAX_TIMEOUT_DELAY_MS);
    controller.abort("stop");
    await expect(pending).rejects.toThrow("Rate limit wait aborted: stop");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("gives the next queued caller the first available start after cancellation", async () => {
    vi.useFakeTimers({ now: 0 });
    const limiter = new RateLimiter(100);
    const controller = new AbortController();
    await limiter.wait();
    const cancelled = limiter.wait(controller.signal);
    const next = limiter.wait().then(() => Date.now());
    controller.abort("stop");
    await expect(cancelled).rejects.toThrow("Rate limit wait aborted: stop");
    await vi.advanceTimersByTimeAsync(200);
    expect(await next).toBe(100);
  });

  it("spaces out consecutive calls by the interval", async () => {
    vi.useFakeTimers();
    const limiter = new RateLimiter(100);

    await limiter.wait();
    const second = limiter.wait();
    let resolved = false;
    void second.then(() => {
      resolved = true;
    });

    await vi.advanceTimersByTimeAsync(50);
    expect(resolved).toBe(false);
    await vi.advanceTimersByTimeAsync(50);
    await second;
    expect(resolved).toBe(true);
  });

  it.each([0, -1])("does not wait when intervalMs is %p", async (intervalMs) => {
    vi.useFakeTimers();
    const limiter = new RateLimiter(intervalMs);
    await limiter.wait();
    const second = limiter.wait();
    expect(vi.getTimerCount()).toBe(0);
    await second;
  });

  it.each([NaN, Infinity, -Infinity])("rejects a non-finite intervalMs of %p", (intervalMs) => {
    expect(() => new RateLimiter(intervalMs)).toThrow(/intervalMs/);
  });

  it("rejects immediately when the signal is already aborted", async () => {
    const limiter = new RateLimiter(1000);
    const controller = new AbortController();
    controller.abort("stop");

    await expect(limiter.wait(controller.signal)).rejects.toThrow("Rate limit wait aborted: stop");
  });

  it("rejects a pending wait once the signal is aborted", async () => {
    vi.useFakeTimers();
    const limiter = new RateLimiter(100);
    const controller = new AbortController();

    await limiter.wait();
    const second = limiter.wait(controller.signal);
    const assertion = expect(second).rejects.toThrow("Rate limit wait aborted: stop");
    await vi.advanceTimersByTimeAsync(10);
    controller.abort("stop");
    await assertion;
  });

  it("reclaims a sequential slot after a pending wait is aborted", async () => {
    vi.useFakeTimers();
    const limiter = new RateLimiter(100);
    const controller = new AbortController();

    await limiter.wait();
    const second = limiter.wait(controller.signal);
    const assertion = expect(second).rejects.toThrow("Rate limit wait aborted: stop");
    await vi.advanceTimersByTimeAsync(10);
    controller.abort("stop");
    await assertion;

    const third = limiter.wait();
    let resolved = false;
    void third.then(() => {
      resolved = true;
    });

    await vi.advanceTimersByTimeAsync(89);
    expect(resolved).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await third;
    expect(resolved).toBe(true);
  });

  it("reclaims the later concurrent reservation when it is aborted", async () => {
    vi.useFakeTimers();
    const limiter = new RateLimiter(100);
    const controller = new AbortController();

    await limiter.wait();
    const first = limiter.wait();
    const second = limiter.wait(controller.signal);
    let firstResolved = false;
    void first.then(() => {
      firstResolved = true;
    });

    controller.abort("stop");
    await expect(second).rejects.toThrow("Rate limit wait aborted: stop");

    const third = limiter.wait();
    let thirdResolved = false;
    void third.then(() => {
      thirdResolved = true;
    });

    await vi.advanceTimersByTimeAsync(99);
    expect(firstResolved).toBe(false);
    expect(thirdResolved).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await first;
    expect(firstResolved).toBe(true);
    expect(thirdResolved).toBe(false);

    await vi.advanceTimersByTimeAsync(99);
    expect(thirdResolved).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await third;
    expect(thirdResolved).toBe(true);
  });

  it("does not stall the next caller after queued waits abort one by one", async () => {
    vi.useFakeTimers();
    const limiter = new RateLimiter(100);
    const firstController = new AbortController();
    const secondController = new AbortController();

    await limiter.wait();
    const first = limiter.wait(firstController.signal);
    const second = limiter.wait(secondController.signal);

    firstController.abort("stop");
    await expect(first).rejects.toThrow("Rate limit wait aborted: stop");
    secondController.abort("stop");
    await expect(second).rejects.toThrow("Rate limit wait aborted: stop");

    const next = limiter.wait();
    let resolved = false;
    void next.then(() => {
      resolved = true;
    });

    await vi.advanceTimersByTimeAsync(99);
    expect(resolved).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await next;
    expect(resolved).toBe(true);
  });

  it("reclaims batch-aborted slots back to the last started call", async () => {
    vi.useFakeTimers();
    const limiter = new RateLimiter(100);
    const controller = new AbortController();

    await limiter.wait();
    const queued = [0, 1, 2].map(() => limiter.wait(controller.signal));
    const failures = queued.map((wait) =>
      expect(wait).rejects.toThrow("Rate limit wait aborted: stop")
    );

    controller.abort("stop");
    await Promise.all(failures);

    const next = limiter.wait();
    let resolved = false;
    void next.then(() => {
      resolved = true;
    });

    await vi.advanceTimersByTimeAsync(99);
    expect(resolved).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await next;
    expect(resolved).toBe(true);
  });

  it("spaces overlapping successful waits by the interval", async () => {
    vi.useFakeTimers();
    const limiter = new RateLimiter(100);

    await limiter.wait();
    const first = limiter.wait();
    const second = limiter.wait();
    let firstResolved = false;
    let secondResolved = false;
    void first.then(() => {
      firstResolved = true;
    });
    void second.then(() => {
      secondResolved = true;
    });

    await vi.advanceTimersByTimeAsync(99);
    expect(firstResolved).toBe(false);
    expect(secondResolved).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await first;
    expect(firstResolved).toBe(true);
    expect(secondResolved).toBe(false);

    await vi.advanceTimersByTimeAsync(99);
    expect(secondResolved).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await second;
    expect(secondResolved).toBe(true);
  });
});
