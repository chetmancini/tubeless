import {
  wireArray,
  wireBoolean,
  wireEnum,
  wireLiteral,
  wireNumber,
  wireObject,
  wireOptional,
  wireString,
  type InferWireSchema,
} from "../../tracing/wire-schema.js";
import { CloudClientError, cloudLogLevelSchema, cloudTimestampSchema } from "./protocol.js";

const queriedLogSchema = wireObject({
  time: wireOptional(cloudTimestampSchema),
  position: wireNumber({ integer: true, minimum: 1 }),
  level: cloudLogLevelSchema,
  message: wireString({ allowEmpty: true }),
  command: wireOptional(wireString({ allowEmpty: true })),
  step: wireOptional(wireString({ allowEmpty: true })),
  channel: wireOptional(wireEnum(["stdout", "stderr"])),
  matched: wireBoolean(),
  truncated: wireOptional(wireLiteral(true)),
});
const logQueryPageSchema = wireObject({
  version: wireLiteral(1),
  runId: wireString(),
  logs: wireArray(queriedLogSchema, { maxItems: 256 }),
  nextCursor: wireNumber({ integer: true, minimum: 0 }),
  hasMore: wireBoolean(),
  complete: wireBoolean(),
  truncated: wireBoolean(),
});
export type RunLogQueryPage = InferWireSchema<typeof logQueryPageSchema>;

export function parsePage(value: unknown, runId: string, after: number): RunLogQueryPage {
  const page = logQueryPageSchema.decode(value, "log query");
  if (
    page.runId !== runId ||
    page.nextCursor < after ||
    (page.hasMore && (page.nextCursor === after || page.complete))
  )
    throw new Error("Conflicting log query page.");
  let cursor = after;
  for (const log of page.logs) {
    if (log.position <= cursor || log.position > page.nextCursor)
      throw new Error("Conflicting log query position.");
    cursor = log.position;
  }
  return page;
}

export type QueryCloudLogs = (
  workspaceId: string,
  runId: string,
  filters: URLSearchParams,
  after: number
) => Promise<RunLogQueryPage>;

export function params(filters: URLSearchParams, after: number, token?: string): URLSearchParams {
  if (token && [...filters.values()].some((value) => value.includes(token)))
    throw new CloudClientError(
      "A log query must not contain the Cloud credential.",
      "invalid_request"
    );
  const parameters = new URLSearchParams(filters);
  parameters.set("after", String(after));
  return parameters;
}
