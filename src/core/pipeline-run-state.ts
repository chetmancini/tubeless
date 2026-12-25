import type { PipelineStepOutputSource } from "../tracing/tracing-constants.js";
import { computeTiming, type HumanWaitRecorder, type TimeInterval } from "./approval/human-wait.js";
import { isCancellationOnly } from "./pipeline-execution-error.js";
import type { PipelineLifecycleObserver } from "./lifecycle.js";
import { RUN_MODEL_VERSION } from "./pipeline-ids.js";
import type {
  PipelineError,
  PipelinePlan,
  PipelinePlanStep,
  PipelineRun,
  PipelineRunStatus,
  PipelineStepCancelledReport,
  PipelineStepCompleteReport,
  PipelineStepFailedReport,
  PipelineStepProgress,
  PipelineStepReport,
  PipelineStepSkipReason,
  PipelineStepSkippedReport,
  PipelineStepStatus,
} from "./pipeline-types.js";

export interface PipelineStepAttempt {
  outputSource?: PipelineStepOutputSource;
  attemptId: string;
  startedAtMs: number;
}

type RunPhase = "created" | "finalizing" | "finished" | "running";

type StepTransitionEffects = {
  error?: { record: boolean; value: PipelineError };
  output?: { value: unknown };
};

type PipelineFinalization<TResult> =
  | { finalized: false; value: undefined }
  | { finalized: true; value: TResult };

function terminalRunStatus(errors: readonly PipelineError[]): PipelineRunStatus {
  if (errors.length === 0) return "completed";
  return isCancellationOnly(errors) ? "cancelled" : "failed";
}

function stepReportFromStatus(
  event: Exclude<PipelineStepStatus, { status: "planned" | "running" }>
): PipelineStepReport {
  const base = {
    id: event.id,
    name: event.name,
    description: event.description,
    finishedAtMs: event.finishedAtMs,
    ...(event.activeDurationMs !== undefined ? { activeDurationMs: event.activeDurationMs } : {}),
    ...(event.humanWaitMs !== undefined ? { humanWaitMs: event.humanWaitMs } : {}),
    ...(event.outputSource ? { outputSource: event.outputSource } : {}),
  };
  switch (event.status) {
    case "completed":
      return {
        ...base,
        attemptId: event.attemptId,
        startedAtMs: event.startedAtMs,
        status: "completed",
      };
    case "failed":
      return {
        ...base,
        attemptId: event.attemptId,
        error: event.error,
        startedAtMs: event.startedAtMs,
        status: "failed",
      };
    case "cancelled": {
      const report: PipelineStepCancelledReport = {
        ...base,
        error: event.error,
        status: "cancelled",
      };
      if (event.attemptId) report.attemptId = event.attemptId;
      if (event.startedAtMs !== undefined) report.startedAtMs = event.startedAtMs;
      return report;
    }
    case "skipped": {
      const report: PipelineStepSkippedReport = {
        ...base,
        reason: event.reason,
        status: "skipped",
      };
      if (event.attemptId) report.attemptId = event.attemptId;
      if (event.startedAtMs !== undefined) report.startedAtMs = event.startedAtMs;
      if (event.dependencyId) report.dependencyId = event.dependencyId;
      if (event.message) report.message = event.message;
      return report;
    }
  }
}

export class PipelineRunState<TResult> {
  readonly #attemptTimings = new Map<string, { wait: TimeInterval[]; active: TimeInterval[] }>();
  readonly #runWaitIntervals: TimeInterval[] = [];
  readonly #runActiveIntervals: TimeInterval[] = [];
  readonly #currentStepStatuses = new Map<string, PipelineStepStatus["status"]>();
  readonly #errors: PipelineError[] = [];
  readonly #runErrors = new Set<PipelineError>();
  readonly #outputs = new Map<string, unknown>();
  readonly #stepOrder = new Map<string, number>();
  readonly #reportsByStepId = new Map<string, PipelineStepReport>();
  #definitionIdentity: PipelineRun["definitionIdentity"];
  #finalizationAttempted = false;
  #finalization: PipelineFinalization<TResult> = { finalized: false, value: undefined };
  #nextAttemptSequence = 0;
  #phase: RunPhase = "created";

  constructor(
    readonly pipelineId: string,
    readonly dryRun: boolean,
    readonly startedAtMs: number,
    readonly identity: { correlationId?: string; parentRunId?: string; runId: string },
    readonly now: () => number,
    readonly lifecycle: Pick<
      PipelineLifecycleObserver,
      | "pipelineStart"
      | "stepStatus"
      | "finalizeStart"
      | "finalizeComplete"
      | "finalizeError"
      | "pipelineComplete"
      | "flush"
    >,
    readonly parentWaitRecorder?: HumanWaitRecorder
  ) {}

  get errors(): readonly PipelineError[] {
    return this.#errors;
  }

  get outputs(): ReadonlyMap<string, unknown> {
    return this.#outputs;
  }

  get reportsByStepId(): ReadonlyMap<string, PipelineStepReport> {
    return this.#reportsByStepId;
  }

  start(plan: PipelinePlan, targetIds: readonly string[]): void {
    this.#expectPhase("created");
    this.#phase = "running";
    this.#definitionIdentity = plan.definition?.identity;
    plan.steps.forEach((step, index) => this.#stepOrder.set(step.id, index));
    this.lifecycle.pipelineStart(plan, targetIds);
  }

  planStep(step: PipelinePlanStep): void {
    this.#applyStepStatus({ pipelineId: this.pipelineId, status: "planned", step });
  }

  beginAttempt(
    step: PipelinePlanStep,
    startedAtMs = this.now(),
    outputSource?: PipelineStepOutputSource
  ): PipelineStepAttempt {
    const attempt = {
      attemptId: `${this.identity.runId}:attempt:${(this.#nextAttemptSequence += 1).toString(36)}`,
      startedAtMs,
      ...(outputSource ? { outputSource } : {}),
    };
    this.#applyStepStatus({
      attemptId: attempt.attemptId,
      ...(attempt.outputSource ? { outputSource: attempt.outputSource } : {}),
      pipelineId: this.pipelineId,
      status: "running",
      step,
    });
    return attempt;
  }

  reportProgress(
    step: PipelinePlanStep,
    attempt: PipelineStepAttempt,
    progress: PipelineStepProgress
  ): void {
    this.#applyStepStatus({
      attemptId: attempt.attemptId,
      ...(attempt.outputSource ? { outputSource: attempt.outputSource } : {}),
      pipelineId: this.pipelineId,
      progress,
      status: "running",
      step,
    });
  }

  recordAttemptTiming(
    attemptId: string,
    waitIntervals: readonly TimeInterval[],
    activeIntervals: readonly TimeInterval[] = []
  ): void {
    let entry = this.#attemptTimings.get(attemptId);
    if (!entry) {
      entry = { wait: [], active: [] };
      this.#attemptTimings.set(attemptId, entry);
    }
    entry.wait.push(...waitIntervals);
    entry.active.push(...activeIntervals);
  }

  #finalizeAttemptTiming(
    attempt: PipelineStepAttempt | undefined,
    finishedAtMs: number
  ): { activeDurationMs: number; humanWaitMs: number } | undefined {
    if (!attempt) return undefined;
    const recorded = this.#attemptTimings.get(attempt.attemptId);
    this.#attemptTimings.delete(attempt.attemptId);
    const timing = computeTiming(
      attempt.startedAtMs,
      finishedAtMs,
      recorded?.wait ?? [],
      recorded?.active ?? []
    );
    this.#runWaitIntervals.push(...timing.waitIntervals);
    this.#runActiveIntervals.push(...timing.activeIntervals);
    return { activeDurationMs: timing.activeDurationMs, humanWaitMs: timing.humanWaitMs };
  }

  completeStep(step: PipelinePlanStep, attempt: PipelineStepAttempt, value: unknown): void {
    const finishedAtMs = this.now();
    const timing = this.#finalizeAttemptTiming(attempt, finishedAtMs);
    const report: PipelineStepCompleteReport = {
      ...attempt,
      ...timing,
      id: step.id,
      name: step.name,
      description: step.description,
      finishedAtMs,
      status: "completed",
    };
    this.#applyStepStatus({ ...report, pipelineId: this.pipelineId, step }, { output: { value } });
  }

  skipStep(
    step: PipelinePlanStep,
    input: {
      attempt?: PipelineStepAttempt;
      dependencyId?: string;
      message?: string;
      output?: { value: unknown };
      reason: PipelineStepSkipReason;
    }
  ): void {
    const finishedAtMs = this.now();
    const timing = this.#finalizeAttemptTiming(input.attempt, finishedAtMs);
    const report: PipelineStepSkippedReport = {
      ...input.attempt,
      ...timing,
      id: step.id,
      name: step.name,
      description: step.description,
      finishedAtMs,
      reason: input.reason,
      status: "skipped",
    };
    if (input.dependencyId) report.dependencyId = input.dependencyId;
    if (input.message) report.message = input.message;
    this.#applyStepStatus(
      { ...report, pipelineId: this.pipelineId, step },
      input.output ? { output: input.output } : undefined
    );
  }

  failStep(step: PipelinePlanStep, attempt: PipelineStepAttempt, error: PipelineError): void {
    if (error.kind === "cancellation") {
      this.cancelStep(step, error, true, attempt);
      return;
    }
    const finishedAtMs = this.now();
    const timing = this.#finalizeAttemptTiming(attempt, finishedAtMs);
    const report: PipelineStepFailedReport = {
      ...attempt,
      ...timing,
      id: step.id,
      name: step.name,
      description: step.description,
      error,
      finishedAtMs,
      status: "failed",
    };
    this.#applyStepStatus(
      { ...report, pipelineId: this.pipelineId, step },
      { error: { record: true, value: error } }
    );
  }

  cancelStep(
    step: PipelinePlanStep,
    error: PipelineError,
    recordError: boolean,
    attempt?: PipelineStepAttempt
  ): void {
    const finishedAtMs = this.now();
    const timing = this.#finalizeAttemptTiming(attempt, finishedAtMs);
    const report: PipelineStepCancelledReport = {
      ...attempt,
      ...timing,
      id: step.id,
      name: step.name,
      description: step.description,
      error,
      finishedAtMs,
      status: "cancelled",
    };
    this.#applyStepStatus(
      { ...report, pipelineId: this.pipelineId, step },
      { error: { record: recordError, value: error } }
    );
  }

  recordRunErrors(errors: readonly PipelineError[]): void {
    this.#expectPhase("running");
    for (const error of errors) this.#runErrors.add(error);
    this.#errors.push(...errors);
  }

  beginFinalization(): void {
    this.#expectPhase("running");
    this.#expectAllStepsTerminal();
    if (this.#finalizationAttempted) throw new Error("Pipeline finalization already attempted");
    this.#finalizationAttempted = true;
    this.#phase = "finalizing";
    this.lifecycle.finalizeStart();
  }

  completeFinalization(value: TResult, durationMs: number): void {
    this.#expectPhase("finalizing");
    this.#finalization = { finalized: true, value };
    this.#phase = "running";
    this.lifecycle.finalizeComplete(durationMs, value);
  }

  failFinalization(error: PipelineError, durationMs: number): void {
    this.#expectPhase("finalizing");
    this.#errors.push(error);
    this.#phase = "running";
    this.lifecycle.finalizeError(error, durationMs);
  }

  async finish(): Promise<PipelineRun<TResult>> {
    this.#expectPhase("running");
    this.#expectAllStepsTerminal();
    this.#phase = "finished";
    const errorOrder = (error: PipelineError): number => {
      // A run-level diagnostic may identify a step without becoming a step failure.
      if (this.#runErrors.has(error)) return -1;
      if (error.phase === "finalization") return this.#stepOrder.size;
      return error.stepId === undefined ? -1 : (this.#stepOrder.get(error.stepId) ?? -1);
    };
    // Live observations retain event order; only the finished record is ordered by plan.
    const errors = [...this.#errors].sort((left, right) => errorOrder(left) - errorOrder(right));
    const steps = [...this.#reportsByStepId.values()].sort(
      (left, right) => this.#stepOrder.get(left.id)! - this.#stepOrder.get(right.id)!
    );
    const finishedAtMs = this.now();
    const timing = computeTiming(
      this.startedAtMs,
      finishedAtMs,
      this.#runWaitIntervals,
      this.#runActiveIntervals
    );
    this.parentWaitRecorder?.record(timing.waitIntervals, timing.activeIntervals);
    const result: PipelineRun<TResult> = {
      activeDurationMs: timing.activeDurationMs,
      pipelineId: this.pipelineId,
      dryRun: this.dryRun,
      errors,
      finishedAtMs,
      humanWaitMs: timing.humanWaitMs,
      runId: this.identity.runId,
      startedAtMs: this.startedAtMs,
      status: terminalRunStatus(this.#errors),
      steps,
      version: RUN_MODEL_VERSION,
      ...this.#finalization,
    };
    if (this.#definitionIdentity) result.definitionIdentity = this.#definitionIdentity;
    if (this.identity.correlationId !== undefined) {
      result.correlationId = this.identity.correlationId;
    }
    if (this.identity.parentRunId) result.parentRunId = this.identity.parentRunId;
    this.lifecycle.pipelineComplete(result);
    await this.lifecycle.flush();
    return result;
  }

  #applyStepStatus(event: PipelineStepStatus, effects: StepTransitionEffects = {}): void {
    this.#expectPhase("running");
    const previous = this.#currentStepStatuses.get(event.step.id);
    const valid =
      (previous === undefined && event.status === "planned") ||
      (previous === "planned" &&
        (event.status === "running" ||
          event.status === "skipped" ||
          event.status === "cancelled")) ||
      (previous === "running" &&
        (event.status === "running" ||
          event.status === "completed" ||
          event.status === "skipped" ||
          event.status === "cancelled" ||
          event.status === "failed"));
    if (!valid) {
      throw new Error(
        `Invalid step status transition for ${event.step.id}: ${previous ?? "unobserved"} -> ${event.status}`
      );
    }

    this.#currentStepStatuses.set(event.step.id, event.status);
    if (event.status !== "planned" && event.status !== "running") {
      const report = stepReportFromStatus(event);
      this.#reportsByStepId.set(event.step.id, report);
    }
    if (effects.output) this.#outputs.set(event.step.id, effects.output.value);
    if (effects.error?.record) this.#errors.push(effects.error.value);
    this.lifecycle.stepStatus(event);
  }

  #expectPhase(expected: RunPhase): void {
    if (this.#phase !== expected) {
      throw new Error(
        `Invalid pipeline run transition: expected ${expected}, found ${this.#phase}`
      );
    }
  }

  #expectAllStepsTerminal(): void {
    for (const [stepId, status] of this.#currentStepStatuses) {
      if (status === "planned" || status === "running") {
        throw new Error(`Cannot finish pipeline run while step ${stepId} is ${status}`);
      }
    }
  }
}
