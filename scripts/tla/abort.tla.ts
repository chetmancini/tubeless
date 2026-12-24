import { createAbortError, isAbortError } from "../../dist/utilities/abort.js";

let reasonKind = "none";
let recognized = false;

export function cancel(kind: "symbol" | "nullPrototype" | "text" | "error" | "null" | "object") {
  if (reasonKind !== "none") return;
  reasonKind = kind;
  const reasons = {
    symbol: Symbol("stop"),
    nullPrototype: Object.create(null) as object,
    text: "stop",
    error: new Error("stop"),
    null: null,
    object: {},
  };
  const reason = reasons[kind];
  // Registration mutates the helper's WeakSet, so it belongs in the action.
  try {
    const error = createAbortError({ aborted: true, reason } as AbortSignal, "Wait");
    recognized = isAbortError(error) && (!(reason instanceof Error) || error === reason);
  } catch {
    // Keep the failing reason in the counterexample even if construction throws.
    recognized = false;
  }
}

export const alwaysProducesCancellation = () => reasonKind === "none" || recognized;
