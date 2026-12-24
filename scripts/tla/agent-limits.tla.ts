import { validAgentLimit, DEFAULT_AGENT_LIMITS } from "../../dist/agent/agent-limits.js";

type Limit = "maxCalls" | "maxDepth" | "maxConcurrency" | "maxDecisions" | "maxTurns";
let key: Limit = "maxCalls";
let count = 0;
let chosen = false;

// TLA-ts enumerates integers from -3 through 3.
export function choose(limit: Limit, value: number) {
  if (chosen) return;
  chosen = true;
  key = limit;
  count = value;
}

export const positiveUnlessOptional = () =>
  validAgentLimit(key, count) ===
  (count > 0 || (count === 0 && (key === "maxCalls" || key === "maxDepth")));
export const defaultsAreValid = () => validAgentLimit(key, DEFAULT_AGENT_LIMITS[key]);
