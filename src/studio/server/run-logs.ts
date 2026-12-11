import { projectPipelineLog } from "../../run-store/run-projection.js";
import type { PipelineRunEventReader, StoredPipelineLog } from "../../run-store/run-store.js";
import { STUDIO_LOG_PAGE_BYTES, STUDIO_LOG_SCAN_LIMIT } from "../shared/limits.js";
import {
  studioLogCursorSchema,
  type StudioLogCursor,
  type StudioLogPage,
} from "../shared/schema.js";
import { StudioRequestError } from "./http.js";

export function logCursor(url: URL, runId: string): StudioLogCursor | undefined {
  const values = url.searchParams.getAll("cursor");
  if (!values.length) return undefined;
  try {
    const cursor = studioLogCursorSchema.decode(JSON.parse(values[0]), "cursor");
    if (values.length === 1 && cursor.runId === runId) return cursor;
  } catch {
    // Malformed JSON and invalid fields have the same public diagnostic.
  }
  throw new StudioRequestError(
    "invalid_cursor",
    "Invalid log cursor.",
    400,
    "Use the cursor returned by the previous log page for this run."
  );
}

const encoder = new TextEncoder();
const bytes = (value: unknown) => encoder.encode(JSON.stringify(value)).byteLength;

/** Scan a bounded slice of this run, including events that don't produce log rows. */
export async function readLogPage(
  store: Pick<PipelineRunEventReader, "listEvents">,
  runId: string,
  historyId: string,
  cursor?: StudioLogCursor
): Promise<StudioLogPage | undefined> {
  const reset = cursor !== undefined && cursor.historyId !== historyId;
  let afterId = reset ? undefined : cursor?.afterId;
  const events = await store.listEvents({ runId, afterId, limit: STUDIO_LOG_SCAN_LIMIT });
  if (
    !events.length &&
    (afterId === undefined || !(await store.listEvents({ runId, limit: 1 })).length)
  )
    return undefined;

  const logs: StoredPipelineLog[] = [];
  // Reserve the largest possible envelope before appending any encoded records.
  let remaining =
    STUDIO_LOG_PAGE_BYTES -
    bytes({
      cursor: { runId, historyId, afterId: Number.MAX_SAFE_INTEGER },
      reset: false,
      hasMore: false,
      logs,
    });
  let hasMore = false;
  for (const event of events) {
    if (event.runId !== runId || (afterId !== undefined && event.id <= afterId))
      throw new Error("Invalid run log event order.");
    if (event.name === "pipeline.log") {
      const log = projectPipelineLog(event);
      const size = bytes(log) + (logs.length ? 1 : 0);
      if (size > remaining) {
        if (!logs.length)
          throw new StudioRequestError(
            "log_too_large",
            "A log record exceeds the Studio page limit.",
            413,
            "Inspect the original trace for this record."
          );
        hasMore = true;
        break;
      }
      logs.push(log);
      remaining -= size;
    }
    afterId = event.id;
  }
  if (afterId === undefined) return undefined;
  // Adapters may cap pages below our requested limit.
  if (!hasMore && events.length)
    hasMore = (await store.listEvents({ runId, afterId, limit: 1 })).length > 0;
  return { cursor: { runId, historyId, afterId }, reset, hasMore, logs };
}
