import { isLaunchIdentifier } from "../../utilities/launch-identifier.js";
import type { CliParameterDescriptor } from "../../cli/cli.js";
import type { PipelinePlan, PipelineRunControls } from "../../core/pipeline.js";
import type { StudioLaunchContext } from "./launch-metadata.js";

export interface PipelineRunStudioCommand {
  canPlan: boolean;
  description?: string;
  readonly id: string;
  readonly name: string;
  readonly parameters: readonly CliParameterDescriptor[];
  readonly definitionId?: string;
}

export type PipelineRunStudioLaunchResult =
  | { accepted: true; runId: string }
  | { accepted: false; errors: readonly string[] };

export type PipelineRunStudioCancelResult =
  | { cancelled: true; runId: string }
  | { cancelled: false };

export interface PipelineRunStudioLaunchRequest {
  readonly idempotencyKey?: string;
  readonly values: Record<
    string,
    boolean | number | string | readonly number[] | readonly string[]
  >;
}

export interface PipelineRunStudioLauncher {
  readonly commands: readonly PipelineRunStudioCommand[];
  launch(
    commandId: string,
    values: PipelineRunStudioLaunchRequest["values"],
    context?: StudioLaunchContext
  ): Promise<PipelineRunStudioLaunchResult>;
  cancel?(runId: string): PipelineRunStudioCancelResult | Promise<PipelineRunStudioCancelResult>;
  /** Live run ids owned by this launcher. Required with `cancel` for studio to advertise Cancel run. */
  liveRunIds?(): readonly string[] | Promise<readonly string[]>;
  plan?(commandId: string, input: PipelineRunControls): PipelinePlan | Promise<PipelinePlan>;
}

export function parseStudioLaunchRequest(
  value: unknown
): PipelineRunStudioLaunchRequest | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value) || !("values" in value)) {
    return undefined;
  }
  const values = value.values;
  const idempotencyKey = "idempotencyKey" in value ? value.idempotencyKey : undefined;
  if (idempotencyKey !== undefined && !isLaunchIdentifier(idempotencyKey)) return undefined;
  if (typeof values !== "object" || values === null || Array.isArray(values)) return undefined;
  const entries = Object.entries(values);
  if (entries.length > 128) return undefined;
  for (const [key, entry] of entries) {
    if (key.length === 0 || key.length > 4_096) return undefined;
    if (typeof entry === "boolean") continue;
    if (typeof entry === "number" && Number.isFinite(entry)) continue;
    if (typeof entry === "string" && entry.length <= 4_096) continue;
    if (
      Array.isArray(entry) &&
      entry.length <= 128 &&
      (entry.every((item) => typeof item === "string" && item.length <= 4_096) ||
        entry.every((item) => typeof item === "number" && Number.isFinite(item)))
    ) {
      continue;
    }
    return undefined;
  }
  return {
    values: values as PipelineRunStudioLaunchRequest["values"],
    ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
  };
}
