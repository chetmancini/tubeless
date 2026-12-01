import { describe, expect, it, vi } from "vitest";
import { PIPELINE_FINALIZE_STEP_ID } from "./pipeline-step-metadata.js";
import { PipelineRunState } from "./pipeline-run-state.js";
import type {
  PipelineError,
  PipelinePlan,
  PipelinePlanStep,
  PipelineStepStatus,
} from "./pipeline-types.js";

function plannedStep(id: string): PipelinePlanStep {
  return {
    dependencies: [],
    dryRun: "run",
    id,
    optionalDependencies: [],
    runtimeSkipPossible: false,
    selected: true,
    selectionReasons: [{ kind: "all" }],
    skipAfterFailureOf: [],
  };
}

function testPlan(steps: PipelinePlanStep[]): PipelinePlan {
  return { dryRun: false, errors: [], ok: true, pipelineId: "test", steps };
}

function testError(
  kind: PipelineError["kind"],
  code: PipelineError["code"],
  stepId: string
): PipelineError {
  return { code, kind, message: `${kind} failed`, phase: "execution", stepId };
}

function setup(ids: string[]) {
  const statuses: PipelineStepStatus[] = [];
  const lifecycle = {
    finalizeComplete: vi.fn(),
    finalizeError: vi.fn(),
    finalizeStart: vi.fn(),
    flush: vi.fn(() => Promise.resolve()),
    pipelineComplete: vi.fn(),
    pipelineStart: vi.fn(),
    stepStatus: (event: PipelineStepStatus) => statuses.push(event),
  };
  let timestamp = 100;
  const steps = ids.map(plannedStep);
  const state = new PipelineRunState<string>(
    "test",
    false,
    timestamp++,
    { runId: "run-test" },
    () => timestamp++,
    lifecycle
  );
  state.start(testPlan(steps), []);
  for (const step of steps) state.planStep(step);
  return { lifecycle, state, statuses, steps };
}

describe("PipelineRunState", () => {
  it.each([undefined, "first", "second"])(
    "orders run errors ahead of step errors regardless of contextual stepId (%s)",
    async (stepId) => {
      const { state, steps, statuses, lifecycle } = setup(["first", "second", "skipped"]);
      const firstFailure = testError("step", "TUBELESS_STEP_FAILED", "first");
      const secondFailure = testError("step", "TUBELESS_STEP_FAILED", "second");
      const runError: PipelineError = {
        code: "TUBELESS_RUN_CANCELLED",
        kind: "cancellation",
        phase: "execution",
        message: "run stopped",
        stepId,
      };
      const finalError: PipelineError = {
        code: "TUBELESS_FINALIZATION_FAILED",
        kind: "finalization",
        phase: "finalization",
        stepId: PIPELINE_FINALIZE_STEP_ID,
        message: "finalization failed",
      };
      state.failStep(steps[1], state.beginAttempt(steps[1]), secondFailure);
      state.skipStep(steps[2], { reason: "filtered" });
      state.failStep(steps[0], state.beginAttempt(steps[0]), firstFailure);
      state.recordRunErrors([runError]);
      state.beginFinalization();
      state.failFinalization(finalError, 1);
      const result = await state.finish();

      expect(result.steps.map(({ id }) => id)).toEqual(["first", "second", "skipped"]);
      expect(result.errors).toEqual([runError, firstFailure, secondFailure, finalError]);
      expect(
        statuses
          .filter(({ status }) => status === "failed" || status === "skipped")
          .map(({ step }) => step.id)
      ).toEqual(["second", "skipped", "first"]);
      expect(lifecycle.pipelineComplete).toHaveBeenCalledWith(result);
    }
  );

  it("rejects invalid step and run transitions", async () => {
    const { state, steps } = setup(["work"]);
    expect(() =>
      state.completeStep(steps[0], { attemptId: "missing", startedAtMs: 0 }, "x")
    ).toThrowError("Invalid step status transition for work: planned -> completed");
    await expect(state.finish()).rejects.toThrowError(
      "Cannot finish pipeline run while step work is planned"
    );
    state.skipStep(steps[0], { reason: "filtered" });
    await state.finish();
    expect(() => state.beginFinalization()).toThrowError(
      "Invalid pipeline run transition: expected running, found finished"
    );
  });
});
