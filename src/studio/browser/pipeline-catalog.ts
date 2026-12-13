import type { StudioPipelineSummary } from "../shared/schema.js";
import type { PipelineRunStudioCommand } from "../shared/protocol.js";

/** A pipeline Studio can show: a registered command, recorded runs, or both. */
export interface PipelineEntry {
  pipelineId: string;
  name: string;
  command?: PipelineRunStudioCommand;
  summary?: StudioPipelineSummary;
}

export interface PipelineCatalog {
  pipelines: readonly PipelineEntry[];
  nested: readonly PipelineEntry[];
  all: readonly PipelineEntry[];
  byId: ReadonlyMap<string, PipelineEntry>;
}

const byName = (left: PipelineEntry, right: PipelineEntry) =>
  left.name.localeCompare(right.name, undefined, { sensitivity: "base" }) ||
  left.pipelineId.localeCompare(right.pipelineId);

/**
 * Merge registered commands with recorded pipelines. Pipelines recorded only as child
 * runs, and not registered, are listed separately so they stay reachable.
 */
export function pipelineCatalog(
  commands: readonly PipelineRunStudioCommand[],
  summaries: readonly StudioPipelineSummary[]
): PipelineCatalog {
  const entries = new Map<string, PipelineEntry>();
  for (const command of commands)
    entries.set(command.id, { pipelineId: command.id, name: command.name, command });
  for (const summary of summaries) {
    const { pipelineId } = summary;
    const entry = entries.get(pipelineId) ?? { pipelineId, name: pipelineId };
    entries.set(pipelineId, { ...entry, summary });
  }
  const pipelines: PipelineEntry[] = [];
  const nested: PipelineEntry[] = [];
  for (const entry of entries.values())
    (entry.command || entry.summary?.topLevelRunCount ? pipelines : nested).push(entry);
  pipelines.sort(byName);
  nested.sort(byName);
  return { pipelines, nested, all: [...pipelines, ...nested], byId: entries };
}

export function matchesPipeline({ name, pipelineId }: PipelineEntry, needle: string): boolean {
  return (
    !needle || name.toLowerCase().includes(needle) || pipelineId.toLowerCase().includes(needle)
  );
}

/** Status dot: any running run wins, otherwise the newest run at any depth. */
export function latestStatus(summary: StudioPipelineSummary | undefined) {
  if (!summary) return "idle";
  return summary.runningCount ? "running" : summary.latestStatus;
}
