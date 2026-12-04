import { NdjsonFormatError, readNdjson } from "../../utilities/read-body.js";
import {
  wireArray,
  wireBoolean,
  wireDiscriminatedUnion,
  wireEnum,
  wireLiteral,
  wireNumber,
  wireObject,
  wireOptional,
  wireRefine,
  wireString,
  wireTransform,
  wireUnion,
  type InferWireSchema,
  type WireSchema,
} from "../../tracing/wire-schema.js";
import {
  CloudClientError,
  cloudLogLevelSchema,
  cloudRunStatusSchema,
  cloudTimestampSchema,
  type CliRun,
} from "./protocol.js";

export const FOLLOW_MEDIA_TYPE = "application/x-ndjson";
const MAX_EVENT_BYTES = 32 * 1024;
const MAX_STREAM_BYTES = 256 * 1024;
const MAX_STREAM_EVENTS = 128;

const cursorSchema = wireString({ maxLength: 2400 });

export function isFollowCursor(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 2400;
}

const capabilitySchema = wireObject({
  version: wireNumber({ integer: true }),
  transport: wireString({ allowEmpty: true }),
});

export function assertRunFollowingCapability(capability: unknown): void {
  if (capability === undefined)
    throw new CloudClientError(
      "This Cloud service does not advertise run following. Attach with --poll to use retained status and logs.",
      "unsupported_capability"
    );
  let discovery: InferWireSchema<typeof capabilitySchema>;
  try {
    discovery = capabilitySchema.decode(capability, "capability");
  } catch {
    throw new CloudClientError(
      "Cloud returned invalid run-following discovery.",
      "invalid_response"
    );
  }
  if (discovery.version !== 1 || discovery.transport !== "ndjson")
    throw new CloudClientError(
      "This CLI does not support the Cloud service's run-following version or transport. Use --poll for retained status and logs.",
      "unsupported_capability"
    );
}

type FollowOutcome = "completed" | "failed" | "cancelled" | "interrupted";
export type FollowProjection = Pick<CliRun, "pipelineId" | "status">;

const followLogSchema = wireObject({
  position: wireNumber({ integer: true, minimum: 1 }),
  level: cloudLogLevelSchema,
  message: wireString({ allowEmpty: true, maxLength: 4000 }),
  time: wireOptional(cloudTimestampSchema),
  command: wireOptional(wireString({ allowEmpty: true })),
  channel: wireOptional(wireEnum(["stdout", "stderr"])),
  truncated: wireOptional(wireBoolean()),
});
export type FollowLog = InferWireSchema<typeof followLogSchema>;

export type FollowGap =
  | { reason: "retention"; from: number; through: number }
  | {
      reason: "retention" | "source_truncated" | "output_unavailable";
      from?: never;
      through?: never;
    };

const gapRangeSchema = wireRefine(
  wireObject({
    reason: wireLiteral("retention"),
    from: wireNumber({ integer: true, minimum: 1 }),
    through: wireNumber({ integer: true, minimum: 1 }),
  }),
  (value, path) => {
    if (value.through < value.from) throw new Error(`${path} must not move backwards`);
  }
);

const gapNoticeSchema = wireObject(
  { reason: wireEnum(["retention", "source_truncated", "output_unavailable"]) },
  { strict: true }
);

const gapSchema: WireSchema<FollowGap> = wireUnion([gapRangeSchema, gapNoticeSchema]);

const endPayloadSchema = wireUnion([
  wireObject({
    reason: wireEnum(["deadline", "backpressure", "unavailable"]),
    resumable: wireLiteral(true),
  }),
  wireObject({
    reason: wireEnum(["authorization_lost", "run_unavailable"]),
    resumable: wireLiteral(false),
  }),
]);

type FollowEnd = InferWireSchema<typeof endPayloadSchema>;

export type FollowEvent = { cursor: string } & (
  | { type: "snapshot" | "progress"; payload: { run: FollowProjection } }
  | { type: "terminal"; payload: { run: FollowProjection; outcome: FollowOutcome } }
  | { type: "log"; payload: FollowLog }
  | { type: "gap"; payload: FollowGap }
  | { type: "heartbeat"; payload: Record<string, never> }
  | { type: "end"; payload: FollowEnd }
);

/** Cloud frames are bound to the requested workspace and run, so the schema is contextual. */
function createFollowEventSchema(workspace: string, runId: string): WireSchema<FollowEvent> {
  const envelope = {
    version: wireLiteral(1),
    workspaceId: wireLiteral(workspace),
    runId: wireLiteral(runId),
    cursor: cursorSchema,
  };
  // Follow projections omit input and logs and can truncate other fields.
  // The terminal status read decodes the full projection with parseCliRun.
  const projection = wireTransform(
    wireObject({
      id: wireLiteral(runId),
      pipelineId: wireString(),
      pipelineName: wireString(),
      status: cloudRunStatusSchema,
      createdAt: cloudTimestampSchema,
      durationMs: wireNumber({ minimum: 0 }),
      truncatedFields: wireOptional(wireArray(wireString({ allowEmpty: true }))),
    }),
    (run): FollowProjection => ({ pipelineId: run.pipelineId, status: run.status })
  );
  const terminalPayload = wireRefine(
    wireObject({
      run: projection,
      outcome: wireEnum(["completed", "failed", "cancelled", "interrupted"]),
    }),
    (value, path) => {
      const expected = value.outcome === "interrupted" ? "failed" : value.outcome;
      if (expected !== value.run.status)
        throw new Error(`${path} outcome conflicts with the run status`);
    }
  );
  return wireDiscriminatedUnion("type", {
    snapshot: wireTransform(
      wireObject({
        ...envelope,
        type: wireLiteral("snapshot"),
        payload: wireObject({ run: projection }),
      }),
      (event): FollowEvent => ({
        cursor: event.cursor,
        type: "snapshot",
        payload: event.payload,
      })
    ),
    progress: wireTransform(
      wireObject({
        ...envelope,
        type: wireLiteral("progress"),
        payload: wireObject({ run: projection }),
      }),
      (event): FollowEvent => ({
        cursor: event.cursor,
        type: "progress",
        payload: event.payload,
      })
    ),
    terminal: wireTransform(
      wireObject({
        ...envelope,
        type: wireLiteral("terminal"),
        payload: terminalPayload,
      }),
      (event): FollowEvent => ({
        cursor: event.cursor,
        type: "terminal",
        payload: event.payload,
      })
    ),
    log: wireTransform(
      wireObject({ ...envelope, type: wireLiteral("log"), payload: followLogSchema }),
      (event): FollowEvent => ({ cursor: event.cursor, type: "log", payload: event.payload })
    ),
    gap: wireTransform(
      wireObject({ ...envelope, type: wireLiteral("gap"), payload: gapSchema }),
      (event): FollowEvent => ({ cursor: event.cursor, type: "gap", payload: event.payload })
    ),
    heartbeat: wireTransform(
      wireObject({
        ...envelope,
        type: wireLiteral("heartbeat"),
        payload: wireObject({}, { strict: true }),
      }),
      (event): FollowEvent => ({
        cursor: event.cursor,
        type: "heartbeat",
        payload: event.payload,
      })
    ),
    end: wireTransform(
      wireObject({ ...envelope, type: wireLiteral("end"), payload: endPayloadSchema }),
      (event): FollowEvent => ({ cursor: event.cursor, type: "end", payload: event.payload })
    ),
  });
}

export type FollowBoundary = Extract<FollowEvent, { type: "end" | "terminal" }>;

function invalidStream(): never {
  throw new CloudClientError("Cloud returned an invalid run-following stream.", "invalid_response");
}

export async function readFollowStream(
  body: ReadableStream<Uint8Array>,
  workspace: string,
  runId: string,
  signal: AbortSignal,
  consume: (event: FollowEvent) => Promise<void>
): Promise<FollowBoundary> {
  const schema = createFollowEventSchema(workspace, runId);
  let count = 0;
  try {
    for await (const value of readNdjson(body, signal, MAX_EVENT_BYTES, MAX_STREAM_BYTES)) {
      let event: FollowEvent;
      try {
        event = schema.decode(value, "event");
      } catch {
        return invalidStream();
      }
      // Cloud can close observation during the first disclosure check.
      if (
        ++count > MAX_STREAM_EVENTS ||
        (count === 1
          ? event.type !== "snapshot" && event.type !== "end"
          : event.type === "snapshot")
      )
        return invalidStream();
      await consume(event);
      if (event.type === "terminal" || event.type === "end") return event;
    }
  } catch (error) {
    if (error instanceof NdjsonFormatError) return invalidStream();
    throw error;
  }
  throw new CloudClientError(
    "Cloud connection ended before a terminal event or observation boundary.",
    "transport_error"
  );
}
