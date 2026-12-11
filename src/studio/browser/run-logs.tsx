import { createContext, type ComponentChildren } from "preact";
import { useContext, useEffect, useLayoutEffect, useMemo, useReducer } from "preact/hooks";
import type { StoredPipelineRun } from "../../run-store/run-store.js";
import { RunLogLoader } from "./run-log-loader.js";
import type { StudioApi } from "./transport.js";

const LogContext = createContext<((id: string) => RunLogLoader) | undefined>(undefined);

/** Keep the main run across tab switches and only the last inspected child. */
export function RunLogProvider({
  api,
  historyId,
  runId,
  children,
}: {
  api?: Pick<StudioApi, "loadLogs">;
  historyId?: string;
  runId?: string;
  children: ComponentChildren;
}) {
  const lookup = useMemo(() => {
    if (!api || !runId || !historyId) return;
    const root = new RunLogLoader(api, runId, historyId);
    let child: RunLogLoader | undefined;
    return (id: string) => {
      if (id === runId) return root;
      if (child?.runId !== id) child = new RunLogLoader(api, id, historyId);
      return child;
    };
  }, [api, runId, historyId]);
  return <LogContext.Provider value={lookup}>{children}</LogContext.Provider>;
}

export function useRunLogs(run: Partial<Pick<StoredPipelineRun, "runId" | "logCount" | "logs">>) {
  const lookup = useContext(LogContext);
  const count = run.logCount ?? 0;
  const loader = run.runId && count && !run.logs?.length ? lookup?.(run.runId) : undefined;
  const [, refresh] = useReducer<number, void>((version) => version + 1, 0);
  // Only one view is mounted at a time. Keep its pages when the view closes.
  useLayoutEffect(() => () => loader?.cancel(), [loader]);
  const load = () => void loader?.update(count, refresh);
  useEffect(load, [loader, count]);
  const logs = loader?.logs ?? run.logs ?? [];
  const notice = loader?.error ? (
    <div role="alert">
      {loader.error}{" "}
      <button type="button" class="secondary-button" onClick={load}>
        Retry
      </button>
    </div>
  ) : loader && logs.length < count ? (
    <p role="status">Loading logs…</p>
  ) : null;
  return { logs, notice };
}
