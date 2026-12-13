import type { StoredRunSummary } from "../../run-store/run-history.js";
import type { StudioRoute } from "../shared/route.js";
import { latestStatus, type PipelineCatalog } from "./pipeline-catalog.js";

type SearchRun = Pick<StoredRunSummary, "pipelineId" | "runId" | "status" | "startedAtMs">;

export interface SearchItem {
  key: string;
  label: string;
  status?: ReturnType<typeof latestStatus> | "nested work";
  detail?: string | Pick<SearchRun, "runId" | "startedAtMs">;
  route: StudioRoute;
  query?: string;
}

interface SearchGroup {
  label: string;
  items: SearchItem[];
}

/** Only rebuild candidates when global summaries change, independent of list filters and the clock. */
export function searchIndex(catalog: PipelineCatalog, live: readonly SearchRun[]): SearchGroup[] {
  const runItem = (group: "live" | "finished", run: SearchRun): SearchItem => ({
    key: group + ":" + run.runId,
    label: catalog.byId.get(run.pipelineId)?.name ?? run.pipelineId,
    status: group === "live" && run.status !== "running" ? "nested work" : run.status,
    detail: { runId: run.runId, startedAtMs: run.startedAtMs },
    route: { pipelineId: run.pipelineId, runId: run.runId },
  });
  const finished = catalog.all.flatMap(({ pipelineId, summary }) =>
    summary?.latestFinished ? [{ pipelineId, ...summary.latestFinished }] : []
  );
  finished.sort((a, b) => b.startedAtMs - a.startedAtMs);
  return [
    {
      label: "Studio",
      items: [
        { key: "overview", label: "Activity overview", route: {} },
        { key: "history", label: "Run history", route: { history: true } },
      ],
    },
    { label: "Live runs", items: live.map((run) => runItem("live", run)) },
    {
      label: "Pipelines",
      items: catalog.all.map(({ pipelineId, name, summary }) => ({
        key: "pipeline:" + pipelineId,
        label: name,
        detail: name === pipelineId ? undefined : pipelineId,
        status: latestStatus(summary),
        route: { pipelineId },
      })),
    },
    {
      label: "Latest finished per pipeline",
      items: finished.map((run) => runItem("finished", run)),
    },
  ];
}

function matches(items: SearchItem[], needle: string): SearchItem[] {
  if (!needle) return items.slice(0, 4);
  // Preserve the catalog or recency order within each rank.
  const exact: SearchItem[] = [];
  const prefix: SearchItem[] = [];
  const other: SearchItem[] = [];
  for (const item of items) {
    const name = item.label.toLowerCase();
    const fields = [name, item.route.pipelineId?.toLowerCase(), item.route.runId?.toLowerCase()];
    if (fields.includes(needle)) exact.push(item);
    else if (name.startsWith(needle)) prefix.push(item);
    else if (fields.some((field) => field?.includes(needle)) || item.status?.includes(needle))
      other.push(item);
  }
  return [...exact, ...prefix, ...other].slice(0, 8);
}

export function searchGroups(index: readonly SearchGroup[], input: string): SearchGroup[] {
  const query = input.trim();
  const needle = query.toLowerCase();
  const groups = index.map(({ label, items }) => ({ label, items: matches(items, needle) }));
  if (query)
    groups.push({
      label: "All history",
      items: [
        {
          key: "search",
          label: `Search run history for “${query}”`,
          route: { history: true },
          query,
        },
      ],
    });
  return groups.filter(({ items }) => items.length);
}
