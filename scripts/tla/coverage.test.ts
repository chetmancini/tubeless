import { describe, expect, it } from "vitest";
import { verifyCoverage } from "./coverage.ts";

const abort = `Checking abort.tla.ts
INVARIANTS
  alwaysProducesCancellation
7 states generated, 7 distinct states found, 0 states left on queue.
`;

describe("TLA-ts coverage guard", () => {
  it("rejects a missing model even when earlier searches completed", () => {
    expect(() => verifyCoverage(abort)).toThrow("Missing TLA-ts model: agent-limits.tla.ts");
  });

  it("rejects a skipped action even when the checker exits successfully", () => {
    expect(() => verifyCoverage("tla-ts calls no skip: it is a generator\n" + abort)).toThrow(
      "tla-ts calls no skip"
    );
  });

  it("requires the expected invariant in the TLA+ frame", () => {
    expect(() => verifyCoverage(abort.replace("alwaysProducesCancellation", "other"))).toThrow(
      "missing invariant alwaysProducesCancellation"
    );
  });

  it.each(["6 distinct states found, 0", "7 distinct states found, 1"])(
    "rejects reduced or incomplete coverage (%s remaining)",
    (stats) => {
      expect(() => verifyCoverage(abort.replace("7 distinct states found, 0", stats))).toThrow(
        "expected at least 7 states and an empty queue"
      );
    }
  );
});
