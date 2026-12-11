import { orderPipelineEventPage } from "../../run-store/run-store-reader.js";
import { projectPipelineLog } from "../../run-store/run-projection.js";
import type { PipelineRunEventReader } from "../../run-store/run-store.js";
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
  async function read(limit: number, afterId?: number) {
    const events = await store.listEvents({ runId, afterId, limit });
    if (events.length > limit || events.some((event) => event.runId !== runId))
      throw new Error("Log reader returned events outside the requested run or page limit.");
    return orderPipelineEventPage(events, afterId);
  }

  const reset = cursor !== undefined && cursor.historyId !== historyId;
  const start = reset ? undefined : cursor?.afterId;
  const events = await read(STUDIO_LOG_SCAN_LIMIT, start);
  const end = events.at(-1)?.id ?? start;
  // An exhausted cursor is valid only while the run still exists.
  if (end === undefined || (!events.length && !(await read(1)).length)) return undefined;

  // The final event ID and hasMore=false reserve the largest envelope for this slice.
  const page: StudioLogPage = {
    cursor: { runId, historyId, afterId: end },
    reset,
    hasMore: false,
    logs: [],
  };
  let remaining = STUDIO_LOG_PAGE_BYTES - bytes(page);
  for (const event of events) {
    if (event.name === "pipeline.log") {
      const log = projectPipelineLog(event);
      const size = bytes(log) + (page.logs.length ? 1 : 0);
      if (size > remaining) {
        if (!page.logs.length)
          throw new StudioRequestError(
            "log_too_large",
            "A log record exceeds the Studio page limit.",
            413,
            "Inspect the original trace for this record."
          );
        page.hasMore = true;
        return page;
      }
      page.logs.push(log);
      remaining -= size;
    }
    page.cursor.afterId = event.id;
  }
  // Probe even short pages because adapters can impose their own smaller limits.
  page.hasMore = events.length > 0 && (await read(1, end)).length > 0;
  return page;
}
