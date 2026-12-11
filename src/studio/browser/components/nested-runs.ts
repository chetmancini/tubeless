import { useEffect, useMemo, useState } from "preact/hooks";
import type { StoredRunSummary } from "../../../run-store/run-history.js";
import type { StudioApi, StudioRunDetail } from "../transport.js";

type ChildApi = Pick<StudioApi, "loadChildRuns">;
interface ChildPages {
  api: ChildApi;
  runId: string;
  extra: StoredRunSummary[];
  loading: boolean;
  error?: string;
}

export function useNestedRuns(api: ChildApi | undefined, detail: StudioRunDetail) {
  const { runId } = detail.run;
  const [pages, setPages] = useState<ChildPages>();
  const loader = useMemo(() => {
    let wanted: StudioRunDetail | undefined;
    let loaded: { detail: StudioRunDetail; through: number } | undefined;
    let extra: StoredRunSummary[] = [];
    let requested = 0;
    let loading = false;

    // Page boundaries can move independently for each parent step. Reload the open
    // window on a new detail, coalescing revisions behind a single pending read.
    const load = async (more = false) => {
      if (!api || !wanted || loading) return;
      if (more) requested++;
      if (!requested) return;
      loading = true;
      setPages({ api, runId, extra, loading });
      while (wanted) {
        const revision: StudioRunDetail = wanted;
        let page = revision === loaded?.detail ? loaded.through : 0;
        const next = page ? [...extra] : [];
        const seen = new Set([...revision.children, ...next].map((child) => child.runId));
        try {
          while (page < requested && seen.size < revision.childCount) {
            const result = await api.loadChildRuns(runId, page + 1);
            if (!wanted) return;
            if (!result) throw new Error("This run is no longer in history.");
            const previous = seen.size;
            for (const child of result.children) {
              if (seen.has(child.runId)) continue;
              seen.add(child.runId);
              next.push(child);
            }
            if (seen.size === previous) throw new Error("Could not load more runs.");
            page++;
          }
          // Finish even if another revision arrived, so frequent updates cannot
          // keep a later page from ever loading. Only one refresh can be queued.
          loaded = { detail: revision, through: page };
          extra = next;
          loading = revision !== wanted;
          setPages({ api, runId, extra, loading });
          if (loading) continue;
          requested = page;
        } catch (cause) {
          if (!wanted) return;
          if (revision !== wanted) continue;
          loading = false;
          const error = cause instanceof Error ? cause.message : "Could not load more runs.";
          setPages({ api, runId, extra, loading, error });
        }
        return;
      }
    };
    return {
      update(next: StudioRunDetail) {
        wanted = next;
        void load();
      },
      showMore(retry: boolean) {
        void load(!retry);
      },
      dispose() {
        wanted = undefined;
      },
    };
  }, [api, runId]);
  useEffect(() => () => loader.dispose(), [loader]);
  useEffect(() => loader.update(detail), [loader, detail]);

  const current = pages?.runId === runId && pages.api === api ? pages : undefined;
  const children = new Map(detail.children.map((child) => [child.runId, child]));
  for (const child of current?.extra ?? []) {
    if (!children.has(child.runId)) children.set(child.runId, child);
  }
  return {
    children: [...children.values()],
    loading: current?.loading ?? false,
    error: current?.error,
    showMore: () => loader.showMore(current?.error !== undefined),
  };
}
