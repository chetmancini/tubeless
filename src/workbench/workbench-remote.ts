import { manageCliSignal } from "../cli/cli-signal.js";
import { isLaunchIdentifier } from "../utilities/launch-identifier.js";
import type { CloudAction, ObservationMode } from "./cloud/command/action.js";
import type { CloudRunInputArguments } from "./cloud/run-input.js";
import type { CloudCommandDependencies } from "./cloud/shared.js";
import type { RemoteExecution } from "./remote/execution.js";
import type { RemoteProcess } from "./remote/process.js";
import {
  removeRemote,
  remoteDirectory,
  selectRemote,
  type RemoteDestination,
} from "./remote/profiles.js";
import { DEFAULT_PIPELINE_PROJECT_FILE } from "./workbench-project-loader.js";
import { REMOTE_SPEC as SPEC } from "./remote/spec.js";
import { normalizeRemoteOrigin } from "./workbench-remote-io.js";
import {
  errorMessage,
  terminalSafeText,
  writeUsageError,
  type WorkbenchCliIo,
} from "./workbench-shared.js";
import {
  renderWorkbenchUsage,
  type ParsedSubcommand,
  runWorkbenchSubcommand,
} from "./workbench-subcommand.js";

type Values = ParsedSubcommand<typeof SPEC.options>["values"];

function executionRequest(
  operation: string,
  args: readonly string[],
  values: Values
): RemoteExecution {
  if (operation === "runner") {
    if (args.length) throw new Error("Use --project to select the runner project.");
    const deploymentId = values["deployment-id"];
    if (!isLaunchIdentifier(deploymentId))
      throw new Error("Pass the exact Worker revision with --deployment-id.");
    return {
      kind: operation,
      deploymentId,
      projectFile: values.project ?? DEFAULT_PIPELINE_PROJECT_FILE,
    };
  }
  if (operation !== "run" && operation !== "status" && operation !== "cancel") {
    const choices = SPEC.subcommands.map((name) =>
      name === "pipelines" ? [name, ...SPEC.subcommandPositionals[name]].join(" ") : name
    );
    throw new Error(`Choose remote ${choices.slice(0, -1).join(", ")} or ${choices.at(-1)}.`);
  }
  if (args.length !== 1) throw new Error("Pass one command or execution ID.");
  const id = args[0];
  if (operation === "run") return { ...values, kind: operation, commandId: id };
  if (!isLaunchIdentifier(id)) throw new Error("Pass the execution ID from an admission receipt.");
  return { ...values, kind: operation, executionId: id };
}

function cloudAction(
  request: Exclude<RemoteExecution, { kind: "runner" }>,
  poll?: boolean
): CloudAction<CloudRunInputArguments> {
  const mode: ObservationMode = poll ? { kind: "poll" } : { kind: "stream" };
  if (
    poll &&
    ((request.kind === "run" && request.detach) || (request.kind === "status" && !request.follow))
  )
    throw new Error("Use --poll with an attached run or remote status --follow.");
  switch (request.kind) {
    case "run":
      return {
        kind: "run",
        pipeline: { name: request.commandId },
        input: request,
        mode: request.detach ? undefined : mode,
      };
    case "status":
      return request.follow
        ? { kind: "logs", runId: request.executionId, mode }
        : { kind: "inspect", runId: request.executionId };
    case "cancel":
      return { kind: "cancel", runId: request.executionId };
  }
}

async function resolveDestination(directory: string, values: Values): Promise<RemoteDestination> {
  if (values.host === undefined) {
    if (values.provider !== undefined) throw new Error("Use --provider with --host.");
    return selectRemote(directory, values.remote);
  }
  if (values.remote !== undefined) throw new Error("Choose --host or --remote.");
  const host = normalizeRemoteOrigin(values.host, "Remote host");
  if (values.provider === "railway") return { provider: "railway", host };
  if (values.provider !== undefined && values.provider !== "cloudflare")
    throw new Error("Choose --provider cloudflare or --provider railway for a direct Studio URL.");
  return { provider: "cloudflare", host, access: "service" };
}

export async function runRemote(
  argv: readonly string[],
  io: WorkbenchCliIo,
  dependencies: CloudCommandDependencies & { execute?: RemoteProcess } = {}
): Promise<number> {
  return runWorkbenchSubcommand(
    {
      spec: SPEC,
      async run({ values, positionals: [operation, ...args] }, commandIo) {
        const env = dependencies.env ?? process.env;
        const directory = remoteDirectory(env);
        const context = { io: commandIo, env, execute: dependencies.execute };
        const usage = renderWorkbenchUsage(SPEC, operation);
        const runConnected = async (run: (signal: AbortSignal) => Promise<number>) => {
          const managed = manageCliSignal(commandIo.signal);
          try {
            return await run(managed.signal);
          } catch (error) {
            commandIo.stderr.write(`${terminalSafeText(errorMessage(error))}\n`);
            return managed.signal.aborted ? 7 : 2;
          } finally {
            managed.cleanup();
          }
        };
        if (operation === "remove") {
          if (args.length !== 1) return writeUsageError(commandIo, "Pass one remote name.", usage);
          return runConnected(async (signal) => {
            signal.throwIfAborted();
            await removeRemote(directory, args[0]);
            commandIo.stdout.write(`Removed remote "${args[0]}".\n`);
            return 0;
          });
        }
        if (operation === "pipelines") {
          if (args.length !== 1 || args[0] !== "list")
            return writeUsageError(commandIo, "Use remote pipelines list.", usage);
          return runConnected(async (signal) => {
            const destination = await resolveDestination(directory, values);
            if (destination.provider === "tubeless-cloud") {
              const { runCloudCommand } = await import("./cloud/command/index.js");
              return runCloudCommand(
                {
                  host: destination.host,
                  workspace: destination.workspaceId,
                  json: values.json,
                  action: { kind: "list" },
                },
                { ...commandIo, signal },
                dependencies
              );
            }
            const { listRemotePipelines } = await import("./remote/catalog.js");
            await listRemotePipelines(destination, values.json, {
              ...context,
              signal,
              fetch: dependencies.fetch,
            });
            return 0;
          });
        }
        if (operation === "connect" || operation === "create" || operation === "list") {
          if (args.length > (operation === "connect" ? 1 : 0))
            return writeUsageError(
              commandIo,
              operation === "connect"
                ? "Pass at most one Studio URL."
                : `remote ${operation} takes no positional arguments.`,
              usage
            );
          return runConnected(async (signal) => {
            const { setupRemote } = await import("./remote/setup.js");
            return setupRemote(operation, args[0], values, {
              ...context,
              signal,
              directory,
              dependencies,
            });
          });
        }

        let request: RemoteExecution;
        let destination: RemoteDestination;
        try {
          request = executionRequest(operation, args, values);
          destination = await resolveDestination(directory, values);
          if (request.kind === "runner") {
            if (destination.provider !== "cloudflare")
              throw new Error("Select a self-hosted Cloudflare remote to enroll a Bun runner.");
          } else if (destination.provider === "tubeless-cloud") {
            const action = cloudAction(request, values.poll);
            const { runCloudCommand } = await import("./cloud/command/index.js");
            return await runCloudCommand(
              {
                host: destination.host,
                workspace: destination.workspaceId,
                json: request.json,
                action,
              },
              commandIo,
              dependencies
            );
          }
          if (values.poll) throw new Error("--poll is only supported for Tubeless Cloud remotes.");
        } catch (error) {
          return writeUsageError(commandIo, errorMessage(error), usage);
        }
        const { executeOnRemote } = await import("./remote/execution.js");
        return executeOnRemote(destination, request, context, dependencies);
      },
    },
    argv,
    io
  );
}
