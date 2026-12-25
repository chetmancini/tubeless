import { wireEnum, wireNumber, wireString } from "../tracing/wire-schema.js";
import type { PipelineRunSummary } from "./run-store-reader.js";
import { sqliteStatement, type SqliteDatabase } from "./sqlite-database.js";

const terminalStatus = wireEnum(["completed", "failed", "cancelled"]);
const id = wireString();
const text = wireString({ allowEmpty: true });
const number = wireNumber();

export const RUN_SUMMARY_INDEX_STATEMENTS: readonly string[] = [
  `CREATE INDEX IF NOT EXISTS pipeline_run_events_pipeline_run_idx
    ON pipeline_run_events(pipeline_id, run_id, id)`,
  `CREATE INDEX IF NOT EXISTS pipeline_run_events_lifecycle_idx
    ON pipeline_run_events(event_name, run_id, id, pipeline_id)
    WHERE event_name = 'pipeline.started' OR event_name = 'pipeline.completed'`,
];

function indexedSummaryEvents(scoped: boolean): string {
  const pipelineFilter = scoped ? "AND pipeline_id = :pipelineId" : "";
  // Seek past the previous run's entire range of events. A run can exist without
  // lifecycle events, so find its first row independently of the lifecycle index.
  return `WITH RECURSIVE first_events(first_id, run_id) AS (
    SELECT id, run_id FROM pipeline_run_events WHERE id = (
      SELECT id FROM pipeline_run_events ${scoped ? "WHERE pipeline_id = :pipelineId" : ""}
      ORDER BY run_id, id LIMIT 1
    )
    UNION ALL
    SELECT next.id, next.run_id
    FROM first_events previous
    JOIN pipeline_run_events next ON next.id = (
      SELECT id FROM pipeline_run_events WHERE run_id > previous.run_id ${pipelineFilter}
      ORDER BY run_id, id LIMIT 1
    )
  ), runs AS (
    SELECT first_id,
           (SELECT id FROM pipeline_run_events
            WHERE run_id = first_events.run_id AND event_name = 'pipeline.started' ${pipelineFilter}
            ORDER BY id LIMIT 1) AS start_id,
           (SELECT id FROM pipeline_run_events
            WHERE run_id = first_events.run_id AND event_name = 'pipeline.completed' ${pipelineFilter}
            ORDER BY id DESC LIMIT 1) AS completion_id
    FROM first_events
  )`;
}

function legacySummaryEvents(scoped: boolean): string {
  return `WITH runs AS (
    SELECT MIN(id) AS first_id,
           MIN(id) FILTER (WHERE event_name = 'pipeline.started') AS start_id,
           MAX(id) FILTER (WHERE event_name = 'pipeline.completed') AS completion_id
    FROM pipeline_run_events ${scoped ? "WHERE pipeline_id = :pipelineId" : ""}
    GROUP BY run_id
  )`;
}

/**
 * Match RunProjection in insertion order: identity comes from the first event,
 * start time from the first start (or first event), and outcome from the last completion.
 * Inspect the contributing payloads only; detail and event reads validate the full trace.
 */
export function listSqliteRunSummaries(
  database: SqliteDatabase,
  pipelineId?: string,
  indexed = true
): PipelineRunSummary[] {
  const scoped = pipelineId !== undefined;
  // Keep the selected runs as the outer loop even when ANALYZE has populated statistics.
  const query = `${indexed ? indexedSummaryEvents(scoped) : legacySummaryEvents(scoped)}
  SELECT first.run_id, first.pipeline_id, first.correlation_id,
         COALESCE(start.timestamp_ms, first.timestamp_ms) AS started_at_ms,
         json_valid(first.payload_json) AND (start.id IS NULL OR json_valid(start.payload_json)) AS inputs_valid,
         completion.id AS completion_id,
         json_extract(completion.payload_json, '$.status') AS terminal_status, completion.duration_ms,
         json_extract(completion.payload_json, '$.humanWaitMs') AS human_wait_ms,
         json_extract(completion.payload_json, '$.activeDurationMs') AS active_duration_ms
  FROM runs
  CROSS JOIN pipeline_run_events first ON first.id = runs.first_id
  LEFT JOIN pipeline_run_events start ON start.id = runs.start_id
  LEFT JOIN pipeline_run_events completion ON completion.id = runs.completion_id
  ORDER BY started_at_ms DESC, first_id ASC`;
  // SAFETY: The statement names these columns. Validate their values before returning a summary.
  const rows = sqliteStatement(database, query).all(
    ...(scoped ? [{ ":pipelineId": pipelineId }] : [])
  ) as Record<string, unknown>[];
  return rows.map((row) => {
    if (!row.inputs_valid) throw new Error("Invalid JSON in history summary input.");
    return {
      pipelineId: id.decode(row.pipeline_id, "pipelineId"),
      runId: id.decode(row.run_id, "runId"),
      startedAtMs: number.decode(row.started_at_ms, "startedAtMs"),
      status:
        row.completion_id === null
          ? "running"
          : terminalStatus.decode(row.terminal_status, "pipeline.completed.status"),
      ...(row.correlation_id === null
        ? {}
        : { correlationId: text.decode(row.correlation_id, "correlationId") }),
      ...(row.duration_ms === null
        ? {}
        : { durationMs: number.decode(row.duration_ms, "durationMs") }),
      ...(row.human_wait_ms === null || row.human_wait_ms === undefined
        ? {}
        : { humanWaitMs: number.decode(row.human_wait_ms, "humanWaitMs") }),
      ...(row.active_duration_ms === null || row.active_duration_ms === undefined
        ? {}
        : { activeDurationMs: number.decode(row.active_duration_ms, "activeDurationMs") }),
    };
  });
}
