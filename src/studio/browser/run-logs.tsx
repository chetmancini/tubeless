import { createContext, type ComponentChildren } from "preact";
import { useContext, useEffect, useMemo, useReducer } from "preact/hooks";
import type { StoredPipelineLog, StoredPipelineRun } from "../../run-store/run-store.js";
import type { StudioLogCursor } from "../shared/schema.js";
import type { StudioApi } from "./transport.js";

type LogApi = Pick<StudioApi, "loadLogs">;

/** One serial reader per displayed run. A failed page never advances the cursor. */
export class RunLogLoader {
  #cursor?: StudioLogCursor;
  #request?: AbortController;
  #wanted = 0;
  readonly #listeners = new Set<() => void>();
  #logs: StoredPipelineLog[] = [];
  error?: string;

  constructor(
    private readonly api: LogApi,
    private readonly runId: string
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
    this.#wanted = count;
    if (this.#request || count <= this.#logs.length) return;
    const request = new AbortController();
    this.#request = request;
    this.error = undefined;
    this.#notify();
    try {
      for (;;) {
        const target = this.#wanted;
        const page = await this.api.loadLogs(this.runId, this.#cursor, request.signal);
        if (request.signal.aborted) return;
        if (page.reset) this.#logs = [];
        this.#logs.push(...page.logs);
        this.#cursor = page.cursor;
        if (page.hasMore) continue;
        if (page.reset || this.#logs.length >= this.#wanted) break;
        if (target === this.#wanted) throw new Error("Log history changed. Refresh the run.");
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

const LogContext = createContext<((id: string) => RunLogLoader) | undefined>(undefined);

/** Keep the main run across tab switches and only the last inspected child. */
export function RunLogProvider({
  api,
  runId,
  children,
}: {
  api?: LogApi;
  runId: string;
  children: ComponentChildren;
}) {
  const lookup = useMemo(() => {
    if (!api) return;
    const root = new RunLogLoader(api, runId);
    let child: { id: string; loader: RunLogLoader } | undefined;
    return (id: string) => {
      if (id === runId) return root;
      if (child?.id !== id) child = { id, loader: new RunLogLoader(api, id) };
      return child.loader;
    };
  }, [api, runId]);
  return <LogContext.Provider value={lookup}>{children}</LogContext.Provider>;
}

export function useRunLogs(run: Partial<Pick<StoredPipelineRun, "runId" | "logCount" | "logs">>) {
  const lookup = useContext(LogContext);
  const count = run.logCount ?? 0;
  const loader = run.runId && count && !run.logs?.length ? lookup?.(run.runId) : undefined;
  const [, refresh] = useReducer((version: number) => version + 1, 0);
  useEffect(() => loader?.subscribe(() => refresh(undefined)), [loader]);
  useEffect(() => {
    void loader?.update(count);
  }, [loader, count]);
  const logs = loader?.logs ?? run.logs ?? [];
  const notice = loader?.error ? (
    <div role="alert">
      {loader.error}{" "}
      <button type="button" class="secondary-button" onClick={() => void loader.update(count)}>
        Retry
      </button>
    </div>
  ) : loader && logs.length < count ? (
    <p role="status">Loading logs…</p>
  ) : null;
  return { logs, notice };
}
