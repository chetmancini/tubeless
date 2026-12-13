import {
  STUDIO_ACTIVITY_LIVE_LIMIT,
  STUDIO_LOG_SCAN_LIMIT,
  STUDIO_HISTORY_PAGE_SIZE,
  STUDIO_PIPELINE_LIMIT,
  STUDIO_PIPELINE_RECENT_RUNS,
} from "./limits.js";
import type { CliParameterDescriptor } from "../../cli/cli.js";
import { studioLaunchMetadataSchema } from "./launch-metadata.js";
import type {
  PipelineChildRunControls,
  PipelineError,
  PipelinePlan,
  PipelineRunControls,
} from "../../core/pipeline.js";
import {
  storedDefinitionSummarySchema,
  storedPipelineDefinitionSchema,
  storedPipelineRunSchema,
  storedPipelineLogSchema,
  storedRunSummarySchema,
} from "../../run-store/run-store-schema.js";
import { pipelineMetadataSchema } from "../../tracing/graph-metadata.js";
import {
  agentTranscriptPageSchema,
  type AgentTranscriptPage,
} from "../../tracing/agent-transcript.js";
import {
  agentMetadataSchema,
  iterationControlsSchema,
  pipelineDefinitionIdentitySchema,
  pipelineDefinitionSnapshotSchema,
  pipelineTraceErrorSchema,
  remoteSchema,
  selectionReasonsSchema,
} from "../../tracing/tracing-schema.js";
import {
  wireArray,
  wireBoolean,
  wireCustom,
  wireEnum,
  wireLiteral,
  wireNumber,
  wireObject,
  wireOptional,
  wireRefine,
  wireRecord,
  wireString,
  wireTransform,
  wireUnion,
  type InferWireSchema,
  type WireSchema,
} from "../../tracing/wire-schema.js";

const text = wireString({ allowEmpty: true });
const id = wireString();
const number = wireNumber();
const count = wireNumber({ integer: true, minimum: 0 });
const planControls = wireTransform(
  iterationControlsSchema,
  (controls): PipelineChildRunControls => {
    const { targets, stepIds, ...common } = controls;
    if (targets !== undefined && stepIds !== undefined)
      throw new Error("Child selectors are mutually exclusive.");
    return targets !== undefined ? { ...common, targets } : { ...common, stepIds };
  }
);
const strings = wireArray(id);

export const studioParameterSchema: WireSchema<CliParameterDescriptor> = wireRefine(
  wireObject({
    choices: wireOptional(wireArray(text)),
    default: wireOptional(wireUnion([text, number, wireBoolean()])),
    description: wireOptional(text),
    environment: wireOptional(text),
    exclusive: wireOptional(wireLiteral(true)),
    flag: id,
    group: wireOptional(wireLiteral("execution")),
    integer: wireOptional(wireBoolean()),
    key: id,
    max: wireOptional(number),
    min: wireOptional(number),
    multiple: wireBoolean(),
    mustExist: wireOptional(wireBoolean()),
    pathKind: wireOptional(wireEnum(["directory", "file"])),
    positional: wireBoolean(),
    required: wireBoolean(),
    short: wireOptional(text),
    type: wireEnum(["boolean", "number", "path", "string"]),
  }),
  (parameter, path) => {
    const expected =
      parameter.type === "boolean" ? "boolean" : parameter.type === "number" ? "number" : "string";
    if (parameter.default !== undefined && typeof parameter.default !== expected)
      throw new Error(`${path}.default must be a ${expected}`);
  }
);
export const studioCommandsSchema = wireObject({
  projectId: wireOptional(id),
  deploymentId: wireOptional(id),
  commands: wireArray(
    wireObject({
      canPlan: wireBoolean(),
      id,
      name: id,
      description: wireOptional(text),
      definitionId: wireOptional(id),
      parameters: wireArray(studioParameterSchema),
    })
  ),
});

const studioPlanSchema: WireSchema<PipelinePlan> = wireObject({
  definition: wireOptional(pipelineDefinitionSnapshotSchema),
  dryRun: wireBoolean(),
  ok: wireBoolean(),
  pipelineId: id,
  errors: wireArray(
    wireCustom<PipelineError>(pipelineTraceErrorSchema.jsonSchema, (value, path) => ({
      ...pipelineTraceErrorSchema.decode(value, path),
      ...wireObject({ message: text, stepId: wireOptional(text) }).decode(value, path),
    }))
  ),
  steps: wireArray(
    wireObject({
      metadata: wireOptional(pipelineMetadataSchema),
      agent: wireOptional(agentMetadataSchema),
      dependencies: strings,
      description: wireOptional(text),
      dryRun: wireEnum(["custom", "run", "skip"]),
      id,
      name: wireOptional(text),
      optionalDependencies: strings,
      runtimeSkipPossible: wireBoolean(),
      selected: wireBoolean(),
      selectionReasons: selectionReasonsSchema,
      skipAfterFailureOf: strings,
      skipReason: wireOptional(
        wireEnum([
          "dry-run",
          "failed-dependency",
          "fail-fast",
          "filtered",
          "policy",
          "unmet-dependency",
        ])
      ),
      remote: wireOptional(remoteSchema),
      nestedPipeline: wireOptional(
        wireRefine(
          wireObject({
            mode: wireEnum(["single", "for-each", "iterate"]),
            maxIterations: wireOptional(wireNumber({ integer: true, minimum: 1 })),
            controls: wireOptional(planControls),
            identity: wireOptional(pipelineDefinitionIdentitySchema),
            concurrency: wireOptional(wireUnion([number, wireLiteral("dynamic")])),
            pipelineId: id,
            stepIds: wireArray(id),
          }),
          (nested, path) => {
            if ((nested.mode === "iterate") !== (nested.maxIterations !== undefined))
              throw new Error(`${path}: only iterate requires maxIterations`);
          }
        )
      ),
    })
  ),
});

const finishedStatuses = ["completed", "failed", "cancelled"] as const;
const pipelineRunStatus = wireEnum(["running", ...finishedStatuses]);
const pipelineRunOutcome = wireObject({ runId: id, status: pipelineRunStatus });

export const studioPipelineSummarySchema = wireObject({
  pipelineId: id,
  topLevelRunCount: count,
  nestedRunCount: count,
  runningCount: count,
  latestStartedAtMs: number,
  /** Outcome of the newest run at any depth; `recent` lists top-level runs when any exist. */
  latestStatus: pipelineRunStatus,
  /** Newest finished run in the same scope as `recent`, regardless of its length. */
  latestFinished: wireOptional(
    wireObject({
      runId: id,
      status: wireEnum(finishedStatuses),
      startedAtMs: number,
      durationMs: wireOptional(number),
    })
  ),
  recent: wireArray(pipelineRunOutcome, { maxItems: STUDIO_PIPELINE_RECENT_RUNS }),
});
export const studioSnapshotSchema = wireObject({
  historyId: wireOptional(id),
  activeRunCount: count,
  activeRootRuns: wireArray(storedRunSummarySchema, { maxItems: STUDIO_ACTIVITY_LIVE_LIMIT }),
  hasMoreActiveRootRuns: wireBoolean(),
  completedRunCount: count,
  failedRunCount: count,
  generatedAtMs: number,
  lastEventId: count,
  revision: count,
  runCount: count,
  eventCount: count,
  rootRunCount: count,
  matchingRootCount: count,
  offset: count,
  definitions: wireArray(storedDefinitionSummarySchema),
  pipelines: wireArray(studioPipelineSummarySchema, { maxItems: STUDIO_PIPELINE_LIMIT }),
  liveRunIds: wireArray(id),
  runs: wireArray(storedRunSummarySchema, { maxItems: STUDIO_HISTORY_PAGE_SIZE }),
  selectedRun: wireOptional(storedRunSummarySchema),
});
export const studioChildStepSchema = wireObject({
  stepId: wireOptional(id),
  count,
});
export const studioRunDetailSchema = wireObject({
  launch: wireOptional(wireUnion([studioLaunchMetadataSchema, wireLiteral(null)])),
  // Whether the transcript view is available, including live agents awaiting their first record.
  transcriptAvailable: wireOptional(wireBoolean()),
  run: storedPipelineRunSchema,
  ancestors: wireArray(storedRunSummarySchema),
  children: wireArray(storedRunSummarySchema),
  childCount: count,
  childSteps: wireArray(studioChildStepSchema),
  descendantCount: count,
});
export const studioChildRunsSchema = wireObject({
  children: wireArray(storedRunSummarySchema),
  page: count,
  childCount: count,
});
export const studioLogCursorSchema = wireObject({
  runId: id,
  historyId: id,
  afterId: count,
});
export const studioLogPageSchema = wireObject({
  cursor: studioLogCursorSchema,
  logs: wireArray(storedPipelineLogSchema, { maxItems: STUDIO_LOG_SCAN_LIMIT }),
  hasMore: wireBoolean(),
  reset: wireBoolean(),
});
export type StudioLogCursor = InferWireSchema<typeof studioLogCursorSchema>;
export type StudioLogPage = InferWireSchema<typeof studioLogPageSchema>;

export const studioTranscriptPageSchema = wireObject({
  sourceId: id,
  transcript: agentTranscriptPageSchema,
  turnRuns: wireRecord(id),
  live: wireBoolean(),
});
export const studioDefinitionSchema = wireObject({ definition: storedPipelineDefinitionSchema });
export const studioDefinitionRunsSchema = wireObject({
  runs: wireArray(storedRunSummarySchema, { maxItems: STUDIO_HISTORY_PAGE_SIZE }),
  offset: count,
  runCount: count,
});
export const studioCapabilitiesSchema = wireObject({
  canCancel: wireBoolean(),
  canClearHistory: wireBoolean(),
});
export const studioClearResultSchema = wireObject({
  cleared: wireLiteral(true),
  eventCount: number,
});
export const studioCancelResultSchema = wireObject({ cancelled: wireLiteral(true), runId: text });
export const studioLaunchResultSchema = wireObject({ accepted: wireLiteral(true), runId: id });
export const studioPlanResponseSchema = wireObject({ plan: studioPlanSchema });

const planSelection = wireOptional(
  wireArray(wireString({ allowEmpty: true, maxLength: 4_096 }), {
    maxItems: 128,
  })
);
const planInputFields = {
  dryRun: wireOptional(wireBoolean()),
  stepIds: planSelection,
  targets: planSelection,
};
const planInputSchema = wireObject(planInputFields);
export type StudioPlanInput = InferWireSchema<typeof planInputSchema>;

export function isStudioPlanInputField(key: string): key is keyof StudioPlanInput {
  return Object.hasOwn(planInputFields, key);
}

export function parseStudioPlanInput(value: unknown): PipelineRunControls | undefined {
  const input = parseStudioPayload(planInputSchema, value);
  if (!input) return undefined;
  // The planner owns validation of empty and mutually exclusive selections.
  const controls: PipelineRunControls = {};
  if (input.dryRun === true) controls.dryRun = true;
  if (input.stepIds !== undefined) controls.stepIds = input.stepIds;
  if (input.targets !== undefined) controls.targets = input.targets;
  return controls;
}

export type StudioSnapshot = InferWireSchema<typeof studioSnapshotSchema>;
export type StudioPipelineSummary = InferWireSchema<typeof studioPipelineSummarySchema>;
export type StudioChildStep = InferWireSchema<typeof studioChildStepSchema>;
export type StudioRunDetail = InferWireSchema<typeof studioRunDetailSchema>;
export type StudioChildRuns = InferWireSchema<typeof studioChildRunsSchema>;
export type StudioTranscriptPage = InferWireSchema<typeof studioTranscriptPageSchema>;
export type StudioDefinitionRuns = InferWireSchema<typeof studioDefinitionRunsSchema>;
export type StudioCapabilities = InferWireSchema<typeof studioCapabilitiesSchema>;
export type StudioClearResult = Pick<InferWireSchema<typeof studioClearResultSchema>, "eventCount">;

/** Only a new history can restart the sequence. An empty final poll may repeat its cursor. */
export function matchesStudioLogQuery(
  page: StudioLogPage,
  runId: string,
  cursor?: StudioLogCursor
): boolean {
  const next = page.cursor;
  if (next.runId !== runId || (cursor && cursor.runId !== runId)) return false;
  const reset = cursor !== undefined && cursor.historyId !== next.historyId;
  if (page.reset !== reset) return false;

  let last = reset ? undefined : cursor?.afterId;
  if (last !== undefined && (next.afterId < last || (page.hasMore && next.afterId === last)))
    return false;
  for (const log of page.logs) {
    if (log.id > next.afterId || (last !== undefined && log.id <= last)) return false;
    last = log.id;
  }
  return true;
}

export function matchesStudioTranscriptQuery(
  page: AgentTranscriptPage,
  runId: string,
  afterSequence: number
): boolean {
  return page.runId === runId && page.records.every((record) => record.sequence > afterSequence);
}

export function parseStudioPayload<T>(schema: WireSchema<T>, value: unknown): T | undefined {
  try {
    return schema.decode(value, "Studio response");
  } catch {
    return undefined;
  }
}
