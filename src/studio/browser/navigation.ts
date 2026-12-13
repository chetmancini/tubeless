import type { PipelineEntry } from "./pipeline-catalog.js";
import type { StudioHistoryQuery, StudioSnapshot } from "./transport.js";

type RelatedRun = { runId: string; pipelineId: string };

/**
 * List scope for opening a run: keep the current scope, including all pipelines, when
 * the list shows the run; otherwise scope to the run's own pipeline when it is known.
 */
export function scopeForRun(
  runId: string,
  currentScope: string | undefined,
  listed: readonly { runId: string }[],
  detail?: { ancestors: readonly RelatedRun[]; children: readonly RelatedRun[] },
  pipelineId?: string
): string | undefined {
  if (listed.some((run) => run.runId === runId)) return currentScope;
  if (pipelineId) return pipelineId;
  return (
    detail?.ancestors.find((run) => run.runId === runId)?.pipelineId ??
    detail?.children.find((run) => run.runId === runId)?.pipelineId
  );
}

/**
 * The sidebar summarizes at most STUDIO_PIPELINE_LIMIT pipelines. An older one still
 * exists when a definition names it or its own scoped history read finds runs; while
 * a search is active, an empty result does not prove the pipeline is gone.
 */
export function pipelineFromHistory(
  pipelineId: string,
  snapshot: Pick<StudioSnapshot, "definitions" | "matchingRootCount"> | null,
  snapshotQuery?: Pick<StudioHistoryQuery, "pipelineId" | "query">
): PipelineEntry | undefined {
  const recorded =
    snapshot?.definitions.some((definition) => definition.pipelineId === pipelineId) ||
    (snapshotQuery?.pipelineId === pipelineId &&
      ((snapshot?.matchingRootCount ?? 0) > 0 || Boolean(snapshotQuery.query)));
  return recorded ? { pipelineId, name: pipelineId } : undefined;
}
