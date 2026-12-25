import { executionScope } from "./execution-scope.js";
import {
  HUMAN_WAIT_RECORDER,
  measureHumanWait,
  type HumanWaitRecorder,
  type TimeInterval,
} from "./approval/human-wait.js";
import { PipelineHandlerFailure } from "./pipeline-execution-error.js";
import {
  STEP_CACHE,
  STEP_INPUT,
  STEP_NESTED_PIPELINE,
  STEP_ORCHESTRATION,
} from "./pipeline-step-metadata.js";
import { executeWithStepCache } from "./pipeline-cache.js";
import { artifactRecordSchema, type ArtifactRecord } from "../tracing/artifact-metadata.js";
import type { AnyStep } from "./pipeline-steps.js";
import type {
  PipelineExecutionContext,
  PipelineLogger,
  PipelineStepProgress,
  StepSkipDecision,
} from "./pipeline-types.js";
import type { PipelineTraceAttributes } from "../tracing/tracing-contracts.js";
import { validateStandardSchema } from "./pipeline-validation.js";
import { prepareStepOutput, type RunOutputObservation } from "./pipeline-output-observer.js";

export interface NormalizedStepSkipDecision {
  reason: string;
  value?: unknown;
}

function normalizeStepSkipDecision(decision: StepSkipDecision): NormalizedStepSkipDecision | null {
  if (decision == null || decision === false) return null;
  if (typeof decision === "string") {
    const reason = decision.trim();
    return reason.length > 0 ? { reason } : null;
  }
  if (typeof decision === "object" && typeof decision.reason === "string") {
    const reason = decision.reason.trim();
    if (reason.length === 0) return null;
    return { reason, value: decision.value };
  }
  return null;
}

export async function evaluateStepSkip<TOptions extends object>(
  step: AnyStep<TOptions>,
  inputs: Record<string, unknown>,
  context: PipelineExecutionContext<TOptions>
): Promise<NormalizedStepSkipDecision | null> {
  if (typeof step.skip !== "function") return null;
  return normalizeStepSkipDecision(await step.skip(inputs, context));
}

export async function validateStepOutput<TOptions extends object>(
  step: AnyStep<TOptions>,
  value: unknown,
  boundary: string
): Promise<unknown> {
  return step.outputSchema
    ? validateStandardSchema(step.outputSchema, value, boundary)
    : Promise.resolve(value);
}

export async function executeStepAttempt<TOptions extends object>(input: {
  attemptId: string;
  pipelineId: string;
  onCacheHit?(): void;
  context: PipelineExecutionContext<TOptions>;
  dryRun: boolean;
  inputs: Record<string, unknown>;
  log: PipelineLogger;
  onArtifact?(record: ArtifactRecord, preview: boolean): void;
  onHumanWait?(
    waitIntervals: readonly TimeInterval[],
    activeIntervals?: readonly TimeInterval[]
  ): void;
  onProgress(progress: PipelineStepProgress): void;
  onReportAttempt(attempt: number, attributes?: PipelineTraceAttributes): void;
  outputBoundary: string;
  observation?: RunOutputObservation;
  step: AnyStep<TOptions>;
}): Promise<unknown> {
  const { step, observation } = input;
  const handlerOwned = !step[STEP_NESTED_PIPELINE] && !step[STEP_ORCHESTRATION];
  const leaf = handlerOwned && !step[STEP_INPUT];
  let acceptsReports = true;
  const waitRecorder: HumanWaitRecorder | undefined =
    !input.dryRun && input.onHumanWait
      ? {
          record: (waitIntervals, activeIntervals) => {
            if (acceptsReports) input.onHumanWait?.(waitIntervals, activeIntervals);
          },
        }
      : undefined;
  const stepContext = {
    ...input.context,
    ...(waitRecorder ? { [HUMAN_WAIT_RECORDER]: waitRecorder } : {}),
    recordArtifact: (record: ArtifactRecord) => {
      if (!acceptsReports) return;
      const snapshot = artifactRecordSchema.decode(record, "artifact record");
      const preview =
        input.dryRun && (typeof step.dryRun === "function" || snapshot.operation === "write");
      input.onArtifact?.(snapshot, preview);
    },
    attemptId: input.attemptId,
    log: input.log,
    reportAttempt: input.onReportAttempt,
    reportProgress: (progress: PipelineStepProgress) => {
      if (acceptsReports) input.onProgress(progress);
    },
  };
  const run = async () => {
    try {
      if (input.dryRun && typeof step.dryRun === "function") {
        return await step.dryRun(input.inputs, stepContext);
      }
      if (!input.dryRun && step[STEP_INPUT]) {
        return await measureHumanWait(stepContext, () =>
          Promise.resolve(step.run(input.inputs, stepContext))
        );
      }
      return await step.run(input.inputs, stepContext);
    } catch (error) {
      throw handlerOwned ? new PipelineHandlerFailure(error) : error;
    } finally {
      acceptsReports = false;
    }
  };
  const output = await executeWithStepCache({
    cache: step[STEP_CACHE],
    pipelineId: input.pipelineId,
    stepId: step.id,
    inputs: input.inputs,
    context: input.context,
    run: () => {
      const scope = executionScope(input.context);
      return scope && leaf ? scope.run(run, input.context.signal) : run();
    },
    onArtifact: (record) => input.onArtifact?.(record, false),
    validate: (value, origin) =>
      prepareStepOutput(
        value,
        (raw) => validateStepOutput(step, raw, input.outputBoundary),
        observation,
        { stepId: step.id, attemptId: input.attemptId, origin }
      ),
    onHit: () => {
      acceptsReports = false;
      input.onCacheHit?.();
    },
  });
  if (output.commit) await output.commit();
  return output.value;
}
