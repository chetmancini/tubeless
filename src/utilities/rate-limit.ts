import { createAbortError, MAX_TIMEOUT_DELAY_MS, throwIfAborted } from "./abort.js";

/** Resolve waits in arrival order, at least one interval apart, with cancellation support. */
export class RateLimiter {
  private nextAt = 0;
  private readonly pending = new Set<() => void>();
  private timer?: ReturnType<typeof setTimeout>;

  constructor(private readonly intervalMs: number) {
    if (!Number.isFinite(intervalMs)) {
      throw new Error(`intervalMs must be a finite number, got ${intervalMs}`);
    }
  }

  wait(signal?: AbortSignal): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      throwIfAborted(signal, "Rate limit wait");
      if (this.intervalMs <= 0) {
        resolve();
        return;
      }

      const start = () => {
        signal?.removeEventListener("abort", cancel);
        resolve();
      };
      const cancel = () => {
        if (!signal || !this.pending.delete(start)) return;
        if (this.pending.size === 0) {
          clearTimeout(this.timer);
          this.timer = undefined;
        }
        reject(createAbortError(signal, "Rate limit wait"));
      };
      signal?.addEventListener("abort", cancel, { once: true });
      this.pending.add(start);
      if (this.pending.size === 1) this.drain();
    });
  }

  private drain(): void {
    this.timer = undefined;
    const now = Date.now();
    if (now >= this.nextAt) {
      const start = this.pending.values().next().value;
      if (!start) return;
      this.pending.delete(start);
      // A late wake starts a new interval. Never release a backlog in a burst.
      this.nextAt = now + Math.ceil(this.intervalMs);
      start();
    }
    if (this.pending.size > 0) {
      // Recheck the deadline after each timer, including partial waits above the cap.
      const delay = Math.min(this.nextAt - now, MAX_TIMEOUT_DELAY_MS);
      this.timer = setTimeout(() => this.drain(), delay);
    }
  }
}
