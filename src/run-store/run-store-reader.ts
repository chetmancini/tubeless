import { DEFAULT_RUN_EVENT_PAGE_SIZE } from "./run-store-query.js";
import type {
  PipelineRunEventQuery,
  PipelineRunEventReader,
  StoredPipelineEvent,
  StoredPipelineRun,
} from "./run-store.js";
import { createPipelineRunProjector } from "./run-store.js";

export type PipelineRunSummary = Pick<
  StoredPipelineRun,
  | "pipelineId"
  | "runId"
  | "startedAtMs"
  | "status"
  | "correlationId"
  | "durationMs"
  | "humanWaitMs"
  | "activeDurationMs"
>;

/** History can use an indexed summary read when the underlying event encoding supports it. */
export interface PipelineRunHistoryReader extends PipelineRunEventReader {
  listRunSummaries?(pipelineId?: string): Promise<readonly PipelineRunSummary[]>;
}

/** Order one adapter page after the cursor, keeping the first copy of each event. */
export function orderPipelineEventPage(
  page: readonly StoredPipelineEvent[],
  afterId?: number
): StoredPipelineEvent[] {
  return [...page]
    .sort((left, right) => left.id - right.id)
    .filter(
      (event, index, ordered) =>
        (afterId === undefined || event.id > afterId) &&
        (index === 0 || event.id !== ordered[index - 1].id)
    );
}

/**
 * Read an event source to exhaustion with bounded, ordered pages. A reader may
 * impose a smaller page cap than requested; only a page that cannot advance the
 * cursor ends the scan. The caller owns the reader and backpressure between pages.
 */
export async function* readPipelineEventPages(
  reader: Pick<PipelineRunEventReader, "listEvents">,
  query: PipelineRunEventQuery = {}
): AsyncGenerator<readonly StoredPipelineEvent[]> {
  const selection = { ...query, limit: query.limit ?? DEFAULT_RUN_EVENT_PAGE_SIZE };
  let afterId = selection.afterId;
  for (;;) {
    const events = await reader.listEvents({ ...selection, afterId });
    const page = orderPipelineEventPage(events, afterId);
    if (!page.length) return;
    afterId = page[page.length - 1].id;
    const next = page.filter(
      (event) =>
        (selection.runId === undefined || event.runId === selection.runId) &&
        (selection.pipelineId === undefined || event.pipelineId === selection.pipelineId)
    );
    if (next.length > 0) yield next;
  }
}

/** Fold an adapter-selected subtree in event order, retaining the supplied root snapshot. */
export async function readPipelineRunTree(
  reader: Pick<PipelineRunEventReader, "listEvents">,
  root: StoredPipelineRun
): Promise<StoredPipelineRun[]> {
  const projector = createPipelineRunProjector({ retainLogs: false, retainArtifacts: false });
  for await (const page of readPipelineEventPages(reader, { rootRunId: root.runId }))
    projector.append(page);
  return [root, ...projector.snapshot().runs.filter((run) => run.runId !== root.runId)];
}
