import { expect, it } from "vitest";
import { onFirstProcessSignal } from "./cli-signal.js";
import { captureSignalListeners } from "./cli-signal.test-support.js";

it("restores both listeners on the first signal and ignores a queued second signal", () => {
  const signals = captureSignalListeners();
  const events: string[] = [];
  const dispose = onFirstProcessSignal(["SIGINT", "SIGTERM"], (signal) => events.push(signal));
  try {
    const interrupt = signals.listener("SIGINT");
    const terminate = signals.listener("SIGTERM");
    interrupt();
    signals.assertRestored();
    terminate();
    expect(events).toEqual(["SIGINT"]);
  } finally {
    dispose();
  }
});
