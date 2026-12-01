import type { PipelineTraceEvent, PipelineTraceExporter } from "../tracing/tracing.js";

import { ATTEMPT_BATCH_EVENT_LIMIT } from "./attempt/protocol.js";

/**
 * Durable Object SQLite rejects a string or row over 2 MB. These trace strings have no
 * schema limit, so bound each one here; one oversized event would otherwise fail its batch.
 */
const HOSTED_TRACE_TEXT_LIMIT = 65_536;

function boundHostedText(text: string): string {
  if (text.length <= HOSTED_TRACE_TEXT_LIMIT) return text;
  return `${text.slice(0, HOSTED_TRACE_TEXT_LIMIT)}… [truncated ${text.length - HOSTED_TRACE_TEXT_LIMIT} characters]`;
}

/** Bound hosted history text without changing the original event or local history. */
export function boundHostedEvent(event: PipelineTraceEvent): PipelineTraceEvent {
  let bounded = event;
  switch (event.name) {
    case "pipeline.log": {
      const message = boundHostedText(event.payload.message);
      if (message !== event.payload.message) {
        bounded = { ...event, payload: { ...event.payload, message } };
      }
      break;
    }
    case "step.running": {
      const progress = event.payload.progress;
      if (progress?.message !== undefined) {
        const message = boundHostedText(progress.message);
        if (message !== progress.message) {
          bounded = { ...event, payload: { ...event.payload, progress: { ...progress, message } } };
        }
      }
      break;
    }
    case "step.skipped": {
      if (event.payload.message !== undefined) {
        const message = boundHostedText(event.payload.message);
        if (message !== event.payload.message) {
          bounded = { ...event, payload: { ...event.payload, message } };
        }
      }
      break;
    }
    default:
      break;
  }
  if ("error" in bounded && bounded.error) {
    const error = bounded.error;
    const message = boundHostedText(error.message);
    const stack = error.stack === undefined ? undefined : boundHostedText(error.stack);
    if (message !== error.message || stack !== error.stack) {
      return {
        ...bounded,
        error: { ...error, message, ...(stack === undefined ? {} : { stack }) },
      };
    }
  }
  return bounded;
}

const TRACE_BATCH_DELAY_MS = 250;

export class BatchingTraceExporter implements PipelineTraceExporter {
  readonly #pending: PipelineTraceEvent[] = [];
  #timer: ReturnType<typeof setTimeout> | undefined;
  #chain: Promise<void> = Promise.resolve();

  constructor(
    private readonly send: (events: PipelineTraceEvent[]) => Promise<void>,
    private readonly onFailure: (error: unknown) => void
  ) {}

  export(event: PipelineTraceEvent): void | Promise<void> {
    this.#pending.push(boundHostedEvent(event));
    if (
      (event.name === "pipeline.started" && event.parentRunId === undefined) ||
      this.#pending.length >= ATTEMPT_BATCH_EVENT_LIMIT
    ) {
      return this.flush();
    }
    this.#timer ??= setTimeout(() => {
      // oxlint-disable-next-line landmines/no-silent-catch -- flush reports delivery failures via onFailure.
      void this.flush().catch(() => {});
    }, TRACE_BATCH_DELAY_MS);
  }

  flush(): Promise<void> {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    const events = this.#pending.splice(0);
    if (events.length > 0) {
      this.#chain = this.#chain.then(async () => {
        try {
          await this.send(events);
        } catch (error) {
          this.onFailure(error);
          throw error;
        }
      });
    }
    return this.#chain;
  }
}
