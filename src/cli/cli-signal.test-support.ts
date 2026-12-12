import { expect } from "vitest";

export function captureSignalListeners() {
  const before = {
    SIGINT: process.listeners("SIGINT"),
    SIGTERM: process.listeners("SIGTERM"),
  };
  return {
    listener(signal: keyof typeof before): () => void {
      const added = process.listeners(signal).filter((fn) => !before[signal].includes(fn));
      expect(added, `new ${signal} listeners`).toHaveLength(1);
      return () => added[0].call(process, signal);
    },
    assertRestored() {
      expect(process.listeners("SIGINT")).toEqual(before.SIGINT);
      expect(process.listeners("SIGTERM")).toEqual(before.SIGTERM);
    },
  };
}
