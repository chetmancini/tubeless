import {
  decideStepDisposition,
  hasPublishedOutput,
  type DependencyState,
} from "../../dist/core/pipeline-disposition.js";
import type { CompiledStep } from "../../dist/core/pipeline-graph.js";

type RequiredState =
  | "completed"
  | "failed"
  | "cancelled"
  | "policy"
  | "filtered"
  | "dry-run"
  | "unmet-dependency"
  | "fail-fast"
  | "failed-dependency";
type GateState = "completed" | "failed" | "cancelled" | "filtered";

let chosen = false;
let selected = false;
let replacement = false;
let dry = false;
let required: RequiredState = "completed";
let gate: GateState = "completed";

export function plan(
  include: boolean,
  supplied: boolean,
  dryRun: boolean,
  input: RequiredState,
  guard: GateState
) {
  if (chosen) return;
  chosen = true;
  selected = include;
  replacement = supplied;
  dry = dryRun;
  required = input;
  gate = guard;
}

function dependency(state: RequiredState): DependencyState {
  if (state === "failed" || state === "cancelled" || state === "completed")
    return { status: state };
  return { status: "skipped", reason: state };
}

function step(id: string): CompiledStep {
  return {
    id,
    run: () => 0,
    dryRun: "skip",
    dependsOn: [],
    skipAfterFailureOf: [],
    optionalDependsOn: [],
  };
}

export const publishesExactlyOnSuccessOrPolicy = () =>
  hasPublishedOutput(dependency(required)) === (required === "completed" || required === "policy");

export const dispositionMatchesContract = () => {
  const states = new Map([
    ["a", dependency(required)],
    ["g", dependency(gate)],
  ]);
  const result = decideStepDisposition({
    selected,
    hasReplacementOutput: replacement,
    dryRun: dry,
    dependencyStates: states,
    step: { ...step("target"), dependsOn: [step("a")], skipAfterFailureOf: [step("g")] },
  });
  if (!selected) return result.kind === "skip" && result.reason === "filtered";
  if (replacement) return result.kind === "run";
  if (gate === "cancelled" || gate === "failed")
    return (
      result.kind === "skip" && result.reason === "failed-dependency" && result.dependencyId === "g"
    );
  if (required !== "policy" && required !== "completed")
    return (
      result.kind === "skip" && result.reason === "unmet-dependency" && result.dependencyId === "a"
    );
  return dry ? result.kind === "skip" && result.reason === "dry-run" : result.kind === "run";
};
