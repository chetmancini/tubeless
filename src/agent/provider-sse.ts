import { throwIfAborted } from "../utilities/abort.js";
import { cancelBody } from "../utilities/read-body.js";
import { EventStreamError, readEventStream } from "./event-stream.js";
import { MAX_RESPONSE_BYTES } from "./provider-limits.js";
import { record } from "./provider-schema.js";

/** Connection loss or premature EOF. Protocol and provider errors are distinct. */
export class InterruptedStreamError extends Error {}

const MAX_EVENT_BYTES = MAX_RESPONSE_BYTES + 4096;
const EVENT_ERRORS = {
  "stream-size": "stream exceeds 16 MiB",
  "event-size": "stream event exceeds 2 MiB",
  "event-count": "stream has too many events",
  utf8: "stream contains invalid UTF-8",
} as const;

export async function* readProviderEvents(
  response: Response,
  signal: AbortSignal,
  provider: string
): AsyncGenerator<string> {
  if (
    !response.body ||
    !response.headers.get("content-type")?.toLowerCase().includes("text/event-stream")
  ) {
    cancelBody(response.body);
    throw new Error(`${provider} did not return an event stream`);
  }
  try {
    yield* readEventStream(response.body, signal, {
      maxStreamBytes: 16_777_216,
      maxEventBytes: MAX_EVENT_BYTES,
      maxEvents: 65_536,
      fatalUtf8: true,
    });
  } catch (error) {
    throwIfAborted(signal, `${provider} stream`);
    if (error instanceof EventStreamError)
      throw new Error(`${provider} ${EVENT_ERRORS[error.kind]}`);
    throw new InterruptedStreamError(`${provider} stream interrupted`);
  }
}

/** Decode an untrusted event without forwarding provider text in parse errors. */
export function parseProviderEvent(data: string, provider: string): Record<string, unknown> {
  let event: unknown;
  try {
    event = JSON.parse(data);
  } catch {
    throw new Error(`${provider} stream contains invalid JSON`);
  }
  if (!record(event)) throw new Error(`${provider} stream contains an invalid event`);
  return event;
}
