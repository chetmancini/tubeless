import { isAbortError } from "../utilities/abort.js";
import { brandTubelessError } from "../utilities/tubeless-error.js";
import {
  PIPELINE_CAUSE_DEPTH_LIMIT,
  PIPELINE_FAN_OUT_FAILURE_LIMIT,
  PIPELINE_FAN_OUT_TEXT_LIMIT,
} from "../tracing/tracing-constants.js";
import { formatPipelineError } from "./pipeline-diagnostics.js";
import { PIPELINE_FINALIZE_STEP_ID } from "./pipeline-step-metadata.js";
import type {
  PipelineError,
  PipelineErrorCause,
  PipelineFanOutDiagnostics,
  PipelineRun,
  PipelineRuntime,
} from "./pipeline-types.js";
import { PipelineBoundaryValidationError } from "./pipeline-validation.js";

export function isCancellationOnly(errors: readonly PipelineError[]): boolean {
  return errors.length > 0 && errors.every(({ kind }) => kind === "cancellation");
}

export class PipelineChildError extends Error {
  readonly fanOut?: PipelineFanOutDiagnostics;
  readonly handlerFailures?: readonly unknown[];

  constructor(
    message: string,
    readonly cancelled = false,
    cause?: unknown,
    fanOut?: {
      failures: readonly { error: Error; key: string; index: number; cancelled: boolean }[];
      failureCount: number;
      schedulerError?: Error;
    }
  ) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "PipelineChildError";
    if (fanOut) {
      const { failures, failureCount, schedulerError } = fanOut;
      this.fanOut = {
        failures: failures
          .slice(0, PIPELINE_FAN_OUT_FAILURE_LIMIT)
          .map(({ error, key, index, cancelled }) => ({
            index,
            key: key.slice(0, PIPELINE_FAN_OUT_TEXT_LIMIT),
            keyTruncated: key.length > PIPELINE_FAN_OUT_TEXT_LIMIT,
            cancelled,
            error: fanOutCause(error),
          })),
        failureCount,
        omittedFailureCount:
          failureCount - Math.min(failures.length, PIPELINE_FAN_OUT_FAILURE_LIMIT),
      };
      if (schedulerError !== undefined) this.fanOut.schedulerError = fanOutCause(schedulerError);
      // Retain leaf exceptions for classification, not every child's full run and outputs.
      if (!cancelled && schedulerError === undefined && failures.length === failureCount)
        this.handlerFailures = collectHandlerFailures(
          failures.map(({ error, cancelled }) =>
            cancelled ? undefined : childHandlerFailures(error)
          )
        );
    }
  }
}

const originalPipelineErrors = new WeakMap<PipelineError, unknown>();

/** Private provenance carried from an application handler to the diagnostic boundary. */
export class PipelineHandlerFailure {
  constructor(readonly error: unknown) {}
}

/** Private provenance for a host output encoder or persistence failure. */
export class PipelineOutputObservationFailure extends Error {
  constructor(cause: unknown) {
    super("Step output observation failed", { cause });
    this.name = "PipelineOutputObservationFailure";
  }
}

function originalPipelineError(error: PipelineError): unknown {
  const failure = originalPipelineErrors.get(error);
  return failure instanceof PipelineHandlerFailure ? failure.error : failure;
}

function childHandlerFailures(error: unknown): readonly unknown[] | undefined {
  if (error instanceof PipelineExecutionError) return pipelineHandlerFailures(error.result);
  if (!(error instanceof PipelineChildError) || error.cancelled) return undefined;
  return error.fanOut ? error.handlerFailures : childHandlerFailures(error.cause);
}

function collectHandlerFailures(
  groups: readonly (readonly unknown[] | undefined)[]
): readonly unknown[] | undefined {
  return groups.length > 0 && groups.every((group) => group !== undefined && group.length > 0)
    ? groups.flatMap((group) => group!)
    : undefined;
}

/** Application-handler evidence only; any other failure origin makes the run unclassified. */
export function pipelineHandlerFailures(
  result: PipelineRun<unknown>
): readonly unknown[] | undefined {
  if (result.status !== "failed") return undefined;
  return collectHandlerFailures(
    result.errors.map((error) => {
      if (error.code === "TUBELESS_STEP_FAILED") {
        const failure = originalPipelineErrors.get(error);
        return failure instanceof PipelineHandlerFailure ? [failure.error] : undefined;
      }
      return error.code === "TUBELESS_CHILD_FAILED"
        ? childHandlerFailures(originalPipelineError(error))
        : undefined;
    })
  );
}

function defaultExecutionErrorMessage(result: PipelineRun<unknown>): string {
  const firstError = result.errors[0];
  const disposition = isCancellationOnly(result.errors) ? "cancelled" : "failed";
  return firstError
    ? `Pipeline ${result.pipelineId} ${disposition}: ${formatPipelineError(firstError)}`
    : `Pipeline ${result.pipelineId} ${disposition}`;
}

function firstOriginalPipelineError(errors: readonly PipelineError[]): unknown {
  for (const error of errors) {
    if (originalPipelineErrors.has(error)) return originalPipelineError(error);
  }
  return undefined;
}

/** Error thrown by `runOrThrow` when a pipeline run does not complete successfully. */
export class PipelineExecutionError extends Error {
  constructor(
    readonly result: PipelineRun<unknown>,
    message = defaultExecutionErrorMessage(result)
  ) {
    const cause = firstOriginalPipelineError(result.errors);
    super(message, cause === undefined ? undefined : { cause });
    this.name = "PipelineExecutionError";
    brandTubelessError(this, "pipeline-execution");
  }
}

export function runValueOrThrow<TResult>(result: PipelineRun<TResult>): TResult {
  if (result.status !== "completed") throw new PipelineExecutionError(result);
  return result.value!;
}

function readErrorField(value: object, field: "cause" | "code" | "message" | "name"): unknown {
  try {
    return (value as Record<string, unknown>)[field];
  } catch {
    return undefined;
  }
}

function safeErrorMessage(value: unknown): string {
  try {
    return String(value);
  } catch {
    return "Unknown thrown value";
  }
}

function normalizePipelineCause(
  value: unknown,
  seen: WeakSet<object>,
  depth = 0
): PipelineErrorCause {
  if (depth >= PIPELINE_CAUSE_DEPTH_LIMIT) {
    return { message: "Cause chain truncated" };
  }
  if (typeof value !== "object" || value === null) {
    return { message: safeErrorMessage(value) };
  }
  if (seen.has(value)) {
    return { message: "Circular cause" };
  }
  seen.add(value);

  const message = readErrorField(value, "message");
  const name = readErrorField(value, "name");
  const sourceCode = readErrorField(value, "code");
  const nested = readErrorField(value, "cause");
  const cause: PipelineErrorCause = {
    message: typeof message === "string" ? message : safeErrorMessage(value),
  };
  if (typeof name === "string") cause.name = name;
  if (typeof sourceCode === "string") cause.sourceCode = sourceCode;
  if (nested !== undefined) cause.cause = normalizePipelineCause(nested, seen, depth + 1);
  return cause;
}

export function fanOutCause(error: unknown): PipelineErrorCause {
  const cause = normalizePipelineCause(error, new WeakSet<object>());
  let current: PipelineErrorCause | undefined = cause;
  while (current) {
    current.message = current.message.slice(0, PIPELINE_FAN_OUT_TEXT_LIMIT);
    if (current.name) current.name = current.name.slice(0, PIPELINE_FAN_OUT_TEXT_LIMIT);
    if (current.sourceCode) {
      current.sourceCode = current.sourceCode.slice(0, PIPELINE_FAN_OUT_TEXT_LIMIT);
    }
    current = current.cause;
  }
  return cause;
}

function normalizedNestedCause(error: unknown): PipelineErrorCause | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const cause = readErrorField(error, "cause");
  if (cause === undefined) return undefined;
  if (error instanceof PipelineChildError && error.fanOut) return fanOutCause(cause);
  const seen = new WeakSet<object>();
  seen.add(error);
  return normalizePipelineCause(cause, seen);
}

export function toPipelineError(
  failure: unknown,
  classification: Omit<PipelineError, "cause" | "message" | "sourceCode" | "stack">
): PipelineError {
  const error = failure instanceof PipelineHandlerFailure ? failure.error : failure;
  const sourceCode =
    typeof error === "object" && error !== null ? readErrorField(error, "code") : undefined;
  const cause = normalizedNestedCause(error);
  const pipelineError: PipelineError = {
    ...classification,
    message: error instanceof Error ? error.message : safeErrorMessage(error),
  };
  if (error instanceof Error && error.stack) pipelineError.stack = error.stack;
  if (typeof sourceCode === "string") pipelineError.sourceCode = sourceCode;
  if (cause) pipelineError.cause = cause;
  if (error instanceof PipelineBoundaryValidationError) pipelineError.issues = error.issues;
  if (error instanceof PipelineChildError && error.fanOut) pipelineError.fanOut = error.fanOut;
  originalPipelineErrors.set(pipelineError, failure);
  return pipelineError;
}

export function isPipelineCancellation(
  error: unknown,
  runtime: Pick<PipelineRuntime, "signal">
): boolean {
  if (isAbortError(error)) return true;
  if (runtime.signal?.aborted === true && error === runtime.signal.reason) return true;
  if (error instanceof PipelineChildError) return error.cancelled;
  return error instanceof PipelineExecutionError && error.result.status === "cancelled";
}

/** Classify a failed attempt without exposing error subclasses to execution. */
export function stepExecutionError(
  failure: unknown,
  runtime: Pick<PipelineRuntime, "signal">,
  stepId?: string
): PipelineError {
  const error = failure instanceof PipelineHandlerFailure ? failure.error : failure;
  const cancelled = isPipelineCancellation(error, runtime);
  const childFailure =
    error instanceof PipelineExecutionError || error instanceof PipelineChildError;
  const validationFailure = error instanceof PipelineBoundaryValidationError;
  const observationFailure = error instanceof PipelineOutputObservationFailure;
  return toPipelineError(failure, {
    code: cancelled
      ? "TUBELESS_RUN_CANCELLED"
      : validationFailure
        ? "TUBELESS_STEP_OUTPUT_VALIDATION_FAILED"
        : observationFailure
          ? "TUBELESS_STEP_OUTPUT_OBSERVATION_FAILED"
          : childFailure
            ? "TUBELESS_CHILD_FAILED"
            : "TUBELESS_STEP_FAILED",
    kind: cancelled
      ? "cancellation"
      : validationFailure
        ? "validation"
        : childFailure
          ? "child"
          : "step",
    phase: "execution",
    stepId,
  });
}

export function finalizationError(
  error: unknown,
  runtime: Pick<PipelineRuntime, "signal">
): PipelineError {
  const cancelled = isPipelineCancellation(error, runtime);
  const validationFailure = error instanceof PipelineBoundaryValidationError;
  return toPipelineError(error, {
    code: cancelled
      ? "TUBELESS_FINALIZATION_CANCELLED"
      : validationFailure
        ? "TUBELESS_FINAL_RESULT_VALIDATION_FAILED"
        : "TUBELESS_FINALIZATION_FAILED",
    kind: cancelled ? "cancellation" : validationFailure ? "validation" : "finalization",
    phase: "finalization",
    stepId: PIPELINE_FINALIZE_STEP_ID,
  });
}
