import { wireString, type WireSchema } from "../../tracing/wire-schema.js";
import { MAX_ATTEMPT_ID_LENGTH } from "./store.js";

export const ATTEMPT_BATCH_BYTE_LIMIT = 1_048_576;
export const ATTEMPT_BATCH_EVENT_LIMIT = 50;
export const attemptIdSchema = wireString({ maxLength: MAX_ATTEMPT_ID_LENGTH });

export class HostedInputError extends Error {
  constructor(readonly status = 400) {
    super(status === 413 ? "Hosted request body is too large." : "Invalid hosted request.");
  }
}

/** Sanitize decoder diagnostics before a request reaches application handling. */
export function decodeHostedJson<T>(body: Uint8Array, schema: WireSchema<T>): T {
  try {
    return schema.decode(
      JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body)),
      "request"
    );
  } catch {
    throw new HostedInputError();
  }
}
