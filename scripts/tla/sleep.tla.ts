import { abortableSleep, isAbortError } from "../../dist/utilities/abort.js";

let kind = "none";
let timer = false;
let outcome = "pending";

// Deliver abort before the timer fires. Record listener failures in the trace.
export async function sleepAndAbort(reason: "symbol" | "nullPrototype" | "string" | "error") {
  if (kind !== "none") return;
  kind = reason;
  const clock = globalThis as unknown as { setTimeout(): number; clearTimeout(): void };
  const { setTimeout, clearTimeout } = clock;
  clock.setTimeout = () => {
    timer = true;
    return 1;
  };
  clock.clearTimeout = () => {
    timer = false;
  };
  let listener: (() => void) | undefined;
  const signal = {
    aborted: false,
    reason: undefined as unknown,
    addEventListener(_event: string, callback: () => void) {
      listener = callback;
    },
    removeEventListener() {
      listener = undefined;
    },
  };
  try {
    const asleep = abortableSleep(100, signal as unknown as AbortSignal, "Wait");
    void asleep.then(
      () => {
        outcome = "resolved";
      },
      (error: unknown) => {
        outcome = isAbortError(error) ? "cancelled" : "wrong error";
      }
    );
    signal.aborted = true;
    signal.reason = {
      symbol: Symbol("stop"),
      nullPrototype: Object.create(null) as object,
      error: new Error("stop"),
      string: "stop",
    }[reason];
    if (!listener) throw new Error("Sleep did not subscribe to cancellation");
    try {
      listener();
    } catch {
      outcome = "listener threw";
      return;
    }
    await Promise.resolve();
  } finally {
    clock.setTimeout = setTimeout;
    clock.clearTimeout = clearTimeout;
  }
}

export const cancelSettlesSleep = () => kind === "none" || (!timer && outcome === "cancelled");
