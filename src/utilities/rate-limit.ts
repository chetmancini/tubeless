import { abortableSleep, throwIfAborted } from "./abort.js";

/** Serialize reservations at a fixed minimum interval with cancellation support. */
export class RateLimiter {
  private nextAt = 0;
  /** Slot of the most recent wait that actually resolved, i.e. whose operation started. */
  private lastStartedSlot: number | undefined;
  private readonly pending: { slot: number }[] = [];

  constructor(private readonly intervalMs: number) {
    if (!Number.isFinite(intervalMs)) {
      throw new Error(`intervalMs must be a finite number, got ${intervalMs}`);
    }
  }

  async wait(signal?: AbortSignal): Promise<void> {
    throwIfAborted(signal, "Rate limit wait");
    if (this.intervalMs <= 0) return;

    const slot = Math.max(Date.now(), this.nextAt);
    this.nextAt = slot + this.intervalMs;
    const reservation = { slot };
    this.pending.push(reservation);

    try {
      const waitMs = Math.max(0, slot - Date.now());
      if (waitMs > 0) {
        await abortableSleep(waitMs, signal, "Rate limit wait");
      }
    } catch (error) {
      this.release(reservation);
      throw error;
    } finally {
      this.forget(reservation);
    }
    this.lastStartedSlot = slot;
  }

  private forget(reservation: { slot: number }): void {
    const index = this.pending.indexOf(reservation);
    if (index >= 0) this.pending.splice(index, 1);
  }

  private release(reservation: { slot: number }): void {
    this.forget(reservation);
    if (this.pending.length > 0) {
      this.nextAt = Math.max(...this.pending.map((item) => item.slot)) + this.intervalMs;
      return;
    }
    // Nothing queued: roll back only as far as the last started call's spacing;
    // without one, unlatch so the next caller starts immediately.
    this.nextAt =
      this.lastStartedSlot === undefined ? Date.now() : this.lastStartedSlot + this.intervalMs;
  }
}
