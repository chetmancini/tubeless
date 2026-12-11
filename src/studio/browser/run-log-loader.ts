import type { StoredPipelineLog } from "../../run-store/run-store.js";
import type { StudioLogCursor } from "../shared/schema.js";
import type { StudioApi } from "./transport.js";

/** One serial reader per displayed run. A failed page never advances the cursor. */
export class RunLogLoader {
  #cursor?: StudioLogCursor;
  #request?: AbortController;
  #wanted = 0;
  readonly #listeners = new Set<() => void>();
  #logs: StoredPipelineLog[] = [];
  error?: string;

  constructor(
    private readonly api: Pick<StudioApi, "loadLogs">,
    readonly runId: string,
    private readonly historyId: string
  ) {}

  get logs(): readonly StoredPipelineLog[] {
    return this.#logs;
  }

  subscribe(listener: () => void) {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
      if (!this.#listeners.size) {
        this.#request?.abort();
        this.#request = undefined;
      }
    };
  }

  async update(count: number) {
    this.#wanted = Math.max(this.#wanted, count);
    if (this.#request || this.#wanted <= this.#logs.length) return;
    const request = new AbortController();
    this.#request = request;
    this.error = undefined;
    this.#notify();
    try {
      // hasMore includes non-log events. Stop once the displayed detail is satisfied,
      // even if the producer keeps appending events faster than we can scan them.
      while (this.#logs.length < this.#wanted) {
        const target = this.#wanted;
        const page = await this.api.loadLogs(this.runId, this.#cursor, request.signal);
        if (request.signal.aborted) return;
        if (page.cursor.historyId !== this.historyId) {
          // A fresh snapshot owns the replacement run, even when its ID is reused.
          this.#logs = [];
          this.#cursor = undefined;
          throw new Error("Log history changed. Refresh the run.");
        }
        this.#logs.push(...page.logs);
        this.#cursor = page.cursor;
        if (!page.hasMore && this.#logs.length < target)
          throw new Error("Log history ended before the recorded count. Refresh the run.");
      }
    } catch (error) {
      if (request.signal.aborted) return;
      this.error = error instanceof Error ? error.message : "Could not load run logs.";
    } finally {
      if (this.#request === request) {
        this.#request = undefined;
        this.#notify();
      }
    }
  }

  #notify() {
    for (const listener of this.#listeners) listener();
  }
}
