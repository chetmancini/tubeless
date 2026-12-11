import { RunProjection } from "../../run-store/run-projection.js";
import type { PipelineRunEventReader, StoredPipelineRun } from "../../run-store/run-store.js";
import { readPipelineEventPages } from "../../run-store/run-store-reader.js";

/**
 * Full and log-free projections share one retention budget. This keeps the selected run
 * and the expanded children touched most recently; an older open is rebuilt on demand.
 */
export const STUDIO_OPEN_RUN_LIMIT = 32;

export type DetailLogs = "include" | "omit";

interface RetainedRun {
  lastEventId: number;
  readonly projection: RunProjection;
}

/** Run detail retention; the server state serializes reads and clearing. */
export class StudioRunDetails {
  readonly #runs = new Map<string, RetainedRun>();

  constructor(private readonly store: Pick<PipelineRunEventReader, "listEvents">) {}

  clear(): void {
    this.#runs.clear();
  }

  async read(runId: string, logs: DetailLogs = "include"): Promise<StoredPipelineRun | undefined> {
    // A new run stays local until every page folds, so a failed read rebuilds it.
    const key = `${logs}:${runId}`;
    let retained = this.#runs.get(key);
    for await (const page of readPipelineEventPages(this.store, {
      afterId: retained?.lastEventId,
      limit: 100_000,
      runId,
    })) {
      for (const event of page) {
        if (retained) retained.projection.append(event);
        else
          retained = {
            lastEventId: event.id,
            projection: new RunProjection(event, { retainLogs: logs === "include" }),
          };
        retained.lastEventId = event.id;
      }
    }
    if (!retained) return undefined;
    this.#retainRun(key, retained);
    return retained.projection.snapshot();
  }

  #retainRun(key: string, retained: RetainedRun): void {
    this.#runs.delete(key);
    this.#runs.set(key, retained);
    while (this.#runs.size > STUDIO_OPEN_RUN_LIMIT) {
      const oldest = this.#runs.keys().next().value;
      if (oldest === undefined) return;
      this.#runs.delete(oldest);
    }
  }
}
