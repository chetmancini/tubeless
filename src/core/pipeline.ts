import { PipelineExecutionError, runValueOrThrow } from "./pipeline-execution-error.js";
import {
  defaultPipelineContext,
  executePlannedRun,
  resolvePipelineRuntime,
} from "./pipeline-execute.js";
import { RUN_MODEL_VERSION } from "./pipeline-ids.js";
import { compilePipeline } from "./pipeline-compiler.js";
import type {
  DefaultPipelineResult,
  DefaultPipelineTargets,
  PipelineDefinition,
  StepIds,
  StepsInputOptions,
  StepsOptionsSchema,
  TargetIds,
} from "./pipeline-definition.js";
import { PipelineDefinitionError } from "./pipeline-errors.js";
import { requireOutputs } from "./pipeline-finalizer.js";
import { registerCompiledPipeline, type CompiledRunInvocation } from "./pipeline-identity.js";
import { renderPipelineMermaid } from "./pipeline-mermaid.js";
import { buildPipelinePlan } from "./pipeline-plan.js";
import { hasOutputRecovery, invalidOutputRecovery, prepareRunControls } from "./run-controls.js";
import type { AnyStep } from "./pipeline-steps.js";
import type {
  InferSchemaOutput,
  Pipeline,
  PipelineContext,
  PipelineDefinitionSnapshot,
  PipelineError,
  PipelineMermaidOptions,
  PipelinePlan,
  PipelineRun,
  PipelineRunControls,
  StandardSchemaV1,
} from "./pipeline-types.js";

export { PipelineExecutionError, RUN_MODEL_VERSION };
export { isPipelineErrorCode, PIPELINE_ERROR_CODES } from "./pipeline-types.js";
export { createSteps } from "./pipeline-steps.js";
export type {
  PipelineCacheOptions,
  StepCacheEntry,
  StepCache,
  StepCacheCodec,
  StepCacheContext,
  StepCachePolicy,
  StepCacheStore,
} from "./pipeline-cache.js";
export type { IterationDecision, IterationState } from "./iteration.js";
export { PipelineDefinitionError, requireOutputs };
export type {
  PipelineDefinitionIdentity,
  PipelineDefinitionSnapshot,
  PipelineLogger,
  PipelineExecutionJournal,
  PipelineContext,
  PipelineRunControls,
  PipelineChildRunControls,
  PipelineStepOutputContext,
  PipelineStepOutputObserver,
  PipelineStepOutputRecord,
  PipelineExecutionContext,
  PipelineStepProgressDetailStatus,
  PipelineStepProgressDetail,
  PipelineStepProgress,
  PipelineStepContext,
  RemoteStepAdapter,
  PipelineErrorPhase,
  PipelineErrorKind,
  PipelineErrorCode,
  PipelineValidationIssue,
  PipelineError,
  PipelineFanOutDiagnostics,
  PipelineFanOutFailure,
  StandardSchemaV1,
  PipelineErrorCause,
  PipelineStepCompleteReport,
  PipelineStepSkippedReport,
  PipelineStepCancelledReport,
  PipelineStepFailedReport,
  PipelineStepReport,
  PipelineStepReportStatus,
  PipelineRunStatus,
  PipelineRun,
  PipelineStepSkipReason,
  StepSkipDecision,
  PipelineStepStatus,
  PipelineStepLifecycleStatus,
  PipelineStepPlannedEvent,
  PipelineStepStartEvent,
  PipelineStepProgressEvent,
  PipelineStepCancelledEvent,
  PipelineStepFailedEvent,
  PipelineStepSkippedEvent,
  PipelineStepCompleteEvent,
  PipelineHooks,
  PipelineStepSelectionReason,
  PipelinePlanStep,
  PipelinePlan,
  PipelineMermaidDirection,
  PipelineMermaidOptions,
  Pipeline,
  PipelineInput,
  PipelineResult,
} from "./pipeline-types.js";

export type { PipelineDefinition } from "./pipeline-definition.js";

export type {
  ForEachItemFailurePolicy,
  ForEachItemOutput,
  ForEachSettledItem,
  Step,
  MappedChildProgressOptions,
} from "./pipeline-steps.js";

type DuplicateStepIds<
  TSteps extends readonly AnyStep[],
  TSeen extends string = never,
> = TSteps extends readonly [infer THead, ...infer TTail]
  ? THead extends AnyStep
    ? TTail extends readonly AnyStep[]
      ? THead["id"] extends TSeen
        ? THead["id"] | DuplicateStepIds<TTail, TSeen>
        : DuplicateStepIds<TTail, TSeen | THead["id"]>
      : never
    : never
  : never;

type CheckedStepTuple<TSteps extends readonly AnyStep[]> =
  string extends StepIds<TSteps>
    ? unknown
    : DuplicateStepIds<TSteps> extends never
      ? unknown
      : {
          /** Compile-time diagnostic: every literal step ID in a definition must be unique. */
          readonly __duplicateStepIds: DuplicateStepIds<TSteps>;
        };

/**
 * Compile a typed step graph into a validated, executable pipeline.
 * Prefer inferred type arguments to preserve the literal id. For an explicit
 * result contract, annotate the finalizer's return type; partially supplied type
 * arguments use defaults for remaining parameters, including the id's string type.
 */
export function definePipeline<
  const TSteps extends readonly AnyStep[],
  TResult = DefaultPipelineResult<TSteps>,
  const TTargets extends readonly TSteps[number][] = DefaultPipelineTargets<TSteps>,
  const TResultSchema extends StandardSchemaV1 | undefined = undefined,
  const TId extends string = string,
>(
  definition: PipelineDefinition<TSteps, TResult, TTargets, TResultSchema> &
    CheckedStepTuple<TSteps> & { readonly id: TId }
): Pipeline<
  StepsInputOptions<TSteps>,
  TResultSchema extends StandardSchemaV1 ? InferSchemaOutput<TResultSchema> : TResult,
  StepIds<TSteps>,
  TargetIds<TTargets>,
  TId
> & {
  readonly definition: PipelineDefinitionSnapshot;
  readonly optionsSchema: StepsOptionsSchema<TSteps>;
} {
  const compiled = compilePipeline<TSteps, TResult, TTargets, TResultSchema>(definition);
  type TInputOptions = StepsInputOptions<TSteps>;
  type TPipelineResult = TResultSchema extends StandardSchemaV1
    ? InferSchemaOutput<TResultSchema>
    : TResult;
  type TStepId = StepIds<TSteps>;
  type TTargetId = TargetIds<TTargets>;
  // SAFETY: each compiled step id is a string key of `TSteps`.
  const stepIds = compiled.stepIds as readonly TStepId[];
  // SAFETY: each compiled target id is a string key of `TTargets`.
  const targetIds = compiled.targetIds as readonly TTargetId[];

  function prepareRun(
    controls: PipelineRunControls<TStepId, TTargetId>,
    additionalErrors: readonly PipelineError[] = []
  ): { controls: PipelineRunControls<TStepId, TTargetId>; plan: PipelinePlan } {
    const prepared = prepareRunControls(controls);
    return {
      controls: prepared.controls,
      plan: buildPipelinePlan(compiled, prepared.controls, [
        ...prepared.errors,
        ...additionalErrors,
      ]),
    };
  }

  function plan(controls: PipelineRunControls<TStepId, TTargetId> = {}): PipelinePlan {
    return prepareRun(controls).plan;
  }

  function toMermaid(options: PipelineMermaidOptions = {}): string {
    return renderPipelineMermaid(compiled.orderedSteps, options);
  }

  async function executeCompiled(
    input: CompiledRunInvocation<TInputOptions, TStepId, TTargetId>,
    overrides?: ReadonlyMap<AnyStep, unknown>
  ): Promise<PipelineRun<TPipelineResult>> {
    return executePlannedRun({
      compiled,
      controls: input.controls,
      domainOptions: input.options,
      plan: input.plan,
      runtime: resolvePipelineRuntime(input.context),
      overrides,
      preparedOptions: input.preparedOptions,
    });
  }

  async function run(
    options?: TInputOptions,
    controls: PipelineRunControls<TStepId, TTargetId> = {},
    context: Partial<PipelineContext> = defaultPipelineContext()
  ): Promise<PipelineRun<TPipelineResult>> {
    const prepared = prepareRun(controls);
    // SAFETY: the public signature permits omission only when {} satisfies the
    // input type. Schemas still validate the default object during execution.
    const input = options === undefined ? ({} as TInputOptions) : options;
    return executeCompiled({ ...prepared, options: input, context });
  }

  async function runOrThrow(
    options?: TInputOptions,
    controls: PipelineRunControls<TStepId, TTargetId> = {},
    context: Partial<PipelineContext> = defaultPipelineContext()
  ): Promise<TPipelineResult> {
    return runValueOrThrow(await run(options, controls, context));
  }

  const pipeline = {
    id: definition.id,
    ...(definition.name === undefined ? {} : { name: definition.name }),
    ...(definition.description === undefined ? {} : { description: definition.description }),
    ...(compiled.definition.metadata === undefined
      ? {}
      : { metadata: compiled.definition.metadata }),
    definition: compiled.definition,
    // SAFETY: compilation verifies that every step belongs to the same options schema.
    optionsSchema: compiled.optionsSchema as StepsOptionsSchema<TSteps> &
      (StandardSchemaV1 | undefined),
    stepIds,
    targetIds,
    plan,
    run,
    runOrThrow,
    toMermaid,
  };
  registerCompiledPipeline<TInputOptions, TPipelineResult, TStepId, TTargetId>(pipeline, {
    run: executeCompiled,
    runWithOverrides({ options, controls, context, overrides }) {
      const resolved = new Map<AnyStep, unknown>();
      for (const [step, value] of overrides) {
        const compiledStep = compiled.compiledByAuthorStep.get(step);
        if (!compiledStep)
          throw new TypeError(
            `Override step ${step.id} does not belong to pipeline ${compiled.id}`
          );
        resolved.set(compiledStep, value);
      }
      const errors =
        overrides.size > 0 && hasOutputRecovery(controls)
          ? [
              invalidOutputRecovery(
                "Test overrides cannot be combined with output recovery controls"
              ),
            ]
          : [];
      const prepared = prepareRun(controls, errors);
      return executeCompiled(
        { ...prepared, options: options === undefined ? ({} as TInputOptions) : options, context },
        resolved
      );
    },
  });
  return pipeline;
}

export type {
  ArtifactJsonValue,
  ArtifactMetadata,
  ArtifactRecord,
} from "../tracing/artifact-metadata.js";
export type { ArtifactLoader, ArtifactSaver, ArtifactResult } from "./pipeline-artifacts.js";

export { querySteps } from "./pipeline-query.js";
export type { PipelineStepQuery } from "./pipeline-query.js";
export type { PipelineMetadata, PipelineMetadataValue } from "../tracing/graph-metadata.js";

export { HUMAN_APPROVAL_ERROR_CODES, HumanApprovalError } from "./approval/types.js";
export type {
  HumanActionAuthorization,
  HumanApprovalContext,
  HumanApprovalDecision,
  HumanApprovalErrorCode,
  HumanApprovalExecutionIdentity,
  HumanApprovalGroup,
  HumanApprovalGroupItem,
  HumanApprovalPreview,
  HumanApprovalReceipt,
  HumanApprovalRecord,
  HumanApprovalRecordStatus,
  HumanApprovalRequest,
  HumanApprovalRequestInput,
  HumanApprovalResponseInput,
  HumanApprovalStore,
  StandingPermission,
  StandingPermissionInput,
  StandingPermissionStore,
} from "./approval/types.js";
export { bindHumanApprovalRequest, verifyHumanApprovalReceipt } from "./approval/binding.js";
export {
  createMemoryHumanApprovalStore,
  type MemoryHumanApprovalStoreOptions,
} from "./approval/memory-store.js";
export {
  createMemoryStandingPermissionStore,
  type MemoryStandingPermissionStoreOptions,
} from "./approval/standing-store.js";
export {
  authorizeHumanAction,
  consumeHumanApproval,
  waitForHumanApproval,
  waitForHumanApprovalGroup,
} from "./approval/wait.js";
