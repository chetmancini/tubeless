import type { ParsedSubcommand } from "../../workbench-subcommand.js";
import { isFollowCursor } from "../follow-protocol.js";
import {
  CloudRunUsageError,
  type CloudRunInputArguments,
  type PreparedCloudRunInput,
} from "../run-input.js";
import { CLOUD_SPEC, LOG_FILTER_KEYS } from "../spec.js";
import type { DownloadAction } from "./download.js";
import type { QueryLogsAction } from "./log-query.js";

export type ObservationMode = { kind: "stream"; cursor?: string } | { kind: "poll" };
export type PipelineSelector = { id: string } | { name: string };
export type CloudAction<Input = PreparedCloudRunInput> =
  | { kind: "list" }
  | { kind: "inspect" | "cancel" | "artifacts"; runId: string }
  | DownloadAction
  | { kind: "logs"; runId: string; mode?: ObservationMode }
  | QueryLogsAction
  | { kind: "follow"; runId: string; mode: ObservationMode }
  | {
      kind: "run";
      pipeline: PipelineSelector;
      input: Input;
      mode?: ObservationMode;
    };

type CloudCliAction =
  | CloudAction<CloudRunInputArguments>
  | {
      kind: "reproduce";
      path: string;
      container?: { image?: string };
    };

export function parseAction({
  values,
  positionals,
}: ParsedSubcommand<typeof CLOUD_SPEC.options>): CloudCliAction {
  const [operation, selector] = positionals;
  const command = CLOUD_SPEC.subcommands.find((name) => name === operation);
  if (!command) throw new CloudRunUsageError(`Pass one of: ${CLOUD_SPEC.subcommands.join(", ")}.`);
  if (command === "reproduce") {
    if (positionals.length !== 2)
      throw new CloudRunUsageError("Pass one reproduction manifest file.");
    if (!values.execute)
      throw new CloudRunUsageError("Pass --execute to authorize running the pinned source.");
    if (values.image !== undefined && !values.docker)
      throw new CloudRunUsageError("--image requires --docker.");
    return {
      kind: "reproduce",
      path: selector,
      container: values.docker ? { image: values.image } : undefined,
    };
  }

  const noSelector = command === "list" || (command === "run" && values.id !== undefined);
  const wanted = command === "download" ? 3 : noSelector ? 1 : 2;
  if (positionals.length !== wanted)
    throw new CloudRunUsageError("Pass exactly the required command arguments.");
  if (values.workspace !== undefined && !values.workspace.trim())
    throw new CloudRunUsageError("Pass a nonempty workspace ID.");

  if (command === "list") return { kind: "list" };
  if (command === "run") {
    if (values.id !== undefined && !values.id.trim())
      throw new CloudRunUsageError("Pass a nonempty pipeline ID.");
    if (values.poll && values.detach)
      throw new CloudRunUsageError("--poll cannot be combined with --detach or --cursor.");
    return {
      kind: "run",
      pipeline: values.id === undefined ? { name: selector } : { id: values.id },
      input: values,
      mode: values.detach ? undefined : { kind: values.poll ? "poll" : "stream" },
    };
  }

  if (!selector.trim()) throw new CloudRunUsageError("Pass a nonempty run ID.");
  if (command === "inspect" || command === "cancel" || command === "artifacts")
    return { kind: command, runId: selector };
  if (command === "download" || command === "manifest") {
    const path = values.output;
    if (!path?.trim() || path === "-") throw new CloudRunUsageError("Pass --output <file-path>.");
    if (command === "manifest") return { kind: command, runId: selector, path };
    const name = positionals[2];
    if (!name.trim()) throw new CloudRunUsageError("Pass a nonempty artifact name.");
    return { kind: command, runId: selector, path, name };
  }
  if (command === "logs") {
    const { after } = values;
    const filters = new URLSearchParams();
    for (const key of LOG_FILTER_KEYS) {
      const value = values[key];
      if (value !== undefined) filters.set(key, String(value));
    }
    if (after !== undefined || filters.size) {
      if (values.follow || values.poll || values.cursor !== undefined)
        throw new CloudRunUsageError(
          "Log queries use --after for pagination. Remove --follow, --poll and --cursor."
        );
      if (values.regex && !values.query) throw new CloudRunUsageError("Pass --query with --regex.");
      const position = Number(after ?? 0);
      if (after !== undefined && (!/^(0|[1-9]\d*)$/.test(after) || !Number.isSafeInteger(position)))
        throw new CloudRunUsageError("Pass a nonnegative log position with --after.");
      return { kind: "query-logs", runId: selector, filters, after: position };
    }
  }
  if (command === "logs" && !values.follow) {
    if (values.poll || values.cursor !== undefined)
      throw new CloudRunUsageError("Pass --follow to observe an existing run with cloud logs.");
    return { kind: "logs", runId: selector };
  }
  if (values.cursor !== undefined) {
    if (values.poll)
      throw new CloudRunUsageError("--poll cannot be combined with --detach or --cursor.");
    if (!isFollowCursor(values.cursor))
      throw new CloudRunUsageError("Pass a valid nonempty run-following cursor.");
  }
  return {
    kind: command,
    runId: selector,
    mode: values.poll ? { kind: "poll" } : { kind: "stream", cursor: values.cursor },
  };
}
