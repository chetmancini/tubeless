import { throwIfAborted } from "../utilities/abort.js";
import { readBodyChunks } from "../utilities/read-body.js";

export class EventStreamError extends Error {
  constructor(readonly kind: "stream-size" | "event-size" | "event-count" | "utf8") {
    super(kind);
  }
}

/** Decode SSE data fields only, dispatching an event on its closing blank line. */
export async function* readEventStream(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
  {
    maxStreamBytes,
    maxEventBytes = maxStreamBytes,
    maxEvents = Infinity,
    fatalUtf8 = false,
  }: {
    maxStreamBytes: number;
    maxEventBytes?: number;
    maxEvents?: number;
    fatalUtf8?: boolean;
  }
): AsyncGenerator<string> {
  const decoder = new TextDecoder("utf-8", { fatal: fatalUtf8, ignoreBOM: true });
  let data: string[] = [];
  let eventBytes = 0;
  let streamBytes = 0;
  let events = 0;
  let firstLine = true;
  let afterCR = false;
  let buffer = new Uint8Array(Math.min(4096, maxEventBytes));
  let length = 0;
  const decodeLine = () => {
    try {
      return decoder.decode(buffer.subarray(0, length));
    } catch {
      throw new EventStreamError("utf8");
    }
  };
  const line = (): string | undefined => {
    const decoded = decodeLine();
    const value = firstLine ? decoded.replace(/^\uFEFF/, "") : decoded;
    const bytes = value.length === decoded.length ? length : length - 3;
    firstLine = false;
    length = 0;
    if (value === "") {
      eventBytes = 0;
      if (!data.length) return;
      if (++events > maxEvents) throw new EventStreamError("event-count");
      const raw = data.join("\n");
      data = [];
      return raw;
    }
    eventBytes += bytes;
    if (value.startsWith("data:")) data.push(value.slice(5).replace(/^ /, ""));
  };
  for await (const chunk of readBodyChunks(body, signal)) {
    streamBytes += chunk.byteLength;
    if (streamBytes > maxStreamBytes) throw new EventStreamError("stream-size");
    for (const byte of chunk) {
      if (afterCR && byte === 10) {
        afterCR = false;
        continue;
      }
      afterCR = byte === 13;
      if (byte === 10 || byte === 13) {
        const event = line();
        if (event !== undefined) {
          yield event;
          throwIfAborted(signal, "Event stream");
        }
        continue;
      }
      if (length + eventBytes >= maxEventBytes) throw new EventStreamError("event-size");
      if (length === buffer.length) {
        const grown = new Uint8Array(Math.min(buffer.length * 2, maxEventBytes));
        grown.set(buffer);
        buffer = grown;
      }
      buffer[length++] = byte;
    }
  }
  if (fatalUtf8 && length) decodeLine();
}
