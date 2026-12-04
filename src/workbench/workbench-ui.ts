import { WORKBENCH_SPECS } from "./workbench-command-specs.js";
import { renderWorkbenchUsage, runWorkbenchSubcommand } from "./workbench-subcommand.js";
import { studioDescriptor } from "../hosting/hosting-commands.js";
import { parseStudioHosting } from "../studio/server/hosting.js";
import * as path from "node:path";
import type { SqlitePipelineRunStore } from "../run-store/run-store-sqlite.js";
import {
  DEFAULT_PIPELINE_PROJECT_FILE,
  loadPipelineProjectFile,
  createModuleRegistration,
} from "./workbench-project-loader.js";
import { readRailwayStudioSettings } from "./railway/studio.js";
import type { openRailwayExecutions } from "./railway/executions.js";
import { onFirstProcessSignal } from "../cli/cli-signal.js";
import type { PipelineRunEventReader } from "../run-store/run-store.js";
import type { AgentTranscriptReader } from "../tracing/agent-transcript.js";
import {
  WorkbenchStudioLauncher,
  type WorkbenchStudioRegistration,
} from "./workbench-studio-launcher.js";
import {
  DEFAULT_PIPELINE_RUN_STORE,
  errorMessage,
  TUBELESS_WORKBENCH_EXIT_CODE,
  writeUsageError,
  type WorkbenchCliIo,
} from "./workbench-shared.js";

const UI_USAGE = renderWorkbenchUsage(WORKBENCH_SPECS.ui);

export async function runUi(argv: readonly string[], io: WorkbenchCliIo): Promise<number> {
  return runWorkbenchSubcommand(
    {
      spec: WORKBENCH_SPECS.ui,
      async run(parsed) {
        const directCommandFiles = parsed.values.command ?? [];
        const railway = parsed.values.railway;
        const projectFile =
          parsed.positionals[0] ?? (railway ? DEFAULT_PIPELINE_PROJECT_FILE : undefined);
        if (
          railway &&
          (parsed.values.host !== undefined ||
            parsed.values.port !== undefined ||
            parsed.values.store !== undefined ||
            parsed.values.trace !== undefined ||
            parsed.values.transcript !== undefined ||
            directCommandFiles.length > 0)
        ) {
          return writeUsageError(
            io,
            "--railway serves a project catalog and uses Railway's listener and volume settings.",
            UI_USAGE
          );
        }
        if (parsed.values.store && parsed.values.trace) {
          return writeUsageError(io, "Use --store or --trace, not both.", UI_USAGE);
        }
        if (parsed.values.trace && (directCommandFiles.length > 0 || projectFile)) {
          return writeUsageError(
            io,
            "An NDJSON trace is read-only and cannot register launchable commands.",
            UI_USAGE
          );
        }
        if (parsed.values.export && (directCommandFiles.length !== 1 || projectFile)) {
          return writeUsageError(
            io,
            "--export requires exactly one registered --command.",
            UI_USAGE
          );
        }
        const portText = parsed.values.port ?? "4317";
        let port = /^\d+$/.test(portText) ? Number(portText) : Number.NaN;
        if (!Number.isInteger(port) || port < 0 || port > 65_535) {
          return writeUsageError(io, "--port must be an integer from 0 to 65535.", UI_USAGE);
        }

        let hosting: ReturnType<typeof parseStudioHosting>;
        let railwayFilename: string | undefined;
        const gatewayToken = process.env.TUBELESS_STUDIO_GATEWAY_TOKEN;
        // Launched commands and their child processes inherit this environment;
        // keep the backend token only in the parsed hosting configuration.
        delete process.env.TUBELESS_STUDIO_GATEWAY_TOKEN;
        try {
          if (railway) {
            if (gatewayToken !== undefined) {
              throw new Error("--railway uses TUBELESS_STUDIO_PASSWORD for authentication.");
            }
            const settings = await readRailwayStudioSettings(parsed.values["public-url"]);
            ({ hosting, port, filename: railwayFilename } = settings);
          } else {
            hosting = parseStudioHosting(parsed.values["public-url"], gatewayToken);
          }
        } catch (error) {
          return writeUsageError(io, errorMessage(error), UI_USAGE);
        }
        const host = railway ? "0.0.0.0" : (parsed.values.host ?? "127.0.0.1").toLowerCase();
        const isLoopbackHost = host === "127.0.0.1" || host === "::1" || host === "localhost";
        if ((directCommandFiles.length > 0 || projectFile) && !isLoopbackHost && !hosting) {
          return writeUsageError(
            io,
            "Browser-triggered execution requires a loopback --host or authenticated --public-url.",
            UI_USAGE
          );
        }
        const sources = directCommandFiles.map((file) =>
          createModuleRegistration(file, io.cwd, parsed.values.export)
        );
        let projectId: string | undefined;
        if (projectFile) {
          const loaded = await loadPipelineProjectFile(projectFile, io);
          if ("exitCode" in loaded) return loaded.exitCode;
          projectId = loaded.project.id;
          sources.push(...loaded.registrations);
        }
        const identities = new Set<string>();
        for (const source of sources) {
          if (identities.has(source.identity)) {
            return writeUsageError(
              io,
              `Studio command source ${JSON.stringify(source.source)} is duplicated.`,
              UI_USAGE
            );
          }
          identities.add(source.identity);
        }

        const registrations: WorkbenchStudioRegistration[] = [];
        for (const source of sources) {
          const loaded = await source.loadCommand(io);
          if ("exitCode" in loaded) return loaded.exitCode;
          registrations.push({
            tracing: source.tracing,
            command: loaded.command,
            commandIo: loaded.commandIo,
            descriptor: studioDescriptor(loaded.command),
          });
        }
        const registrationIds = new Set<string>();
        for (const registration of registrations) {
          if (registrationIds.has(registration.descriptor.id)) {
            return writeUsageError(
              io,
              `Studio command id ${JSON.stringify(registration.descriptor.id)} is duplicated.`,
              UI_USAGE
            );
          }
          registrationIds.add(registration.descriptor.id);
        }

        const filename =
          railwayFilename ??
          path.resolve(
            io.cwd,
            parsed.values.trace ?? parsed.values.store ?? DEFAULT_PIPELINE_RUN_STORE
          );
        let store: PipelineRunEventReader | undefined;
        let transcripts: AgentTranscriptReader | undefined;
        let writableStore: SqlitePipelineRunStore | undefined;
        let server:
          | Awaited<
              ReturnType<typeof import("../studio/server/listener.js").startPipelineRunStudio>
            >
          | undefined;
        let disposeProcessSignals: (() => void) | undefined;
        let launcher: WorkbenchStudioLauncher | undefined;
        let executions: Awaited<ReturnType<typeof openRailwayExecutions>> | undefined;
        let storeOpened = false;
        try {
          const { startPipelineRunStudio } = await import("../studio/server/listener.js");
          if (parsed.values.transcript) {
            const { openNdjsonAgentTranscriptReader } =
              await import("../run-store/agents/transcript/ndjson.js");
            transcripts = await openNdjsonAgentTranscriptReader(
              path.resolve(io.cwd, parsed.values.transcript)
            );
          }
          if (parsed.values.trace) {
            const { openNdjsonPipelineRunStore } = await import("../run-store/run-store-ndjson.js");
            store = await openNdjsonPipelineRunStore(filename);
          } else {
            const { openSqlitePipelineRunStore } = await import("../run-store/run-store-sqlite.js");
            writableStore = await openSqlitePipelineRunStore(filename);
            store = writableStore;
          }
          storeOpened = true;
          if ((railway || registrations.length > 0) && writableStore) {
            launcher = new WorkbenchStudioLauncher(registrations, writableStore);
          }
          const catalogIdentity =
            railway && projectId
              ? { projectId, deploymentId: process.env.RAILWAY_DEPLOYMENT_ID || undefined }
              : undefined;
          if (catalogIdentity && launcher && writableStore && hosting?.kind === "railway") {
            const { openRailwayExecutions } = await import("./railway/executions.js");
            executions = await openRailwayExecutions({
              filename,
              origin: hosting.origin,
              deployment: catalogIdentity,
              launcher,
              store: writableStore,
            });
          }
          const studioOptions: Parameters<typeof startPipelineRunStudio>[0] = {
            catalogIdentity,
            executionApi: executions?.serve,
            host,
            hosting,
            launcher,
            port,
            store,
            transcripts,
          };
          if (isLoopbackHost && writableStore && !hosting) {
            studioOptions.history = {
              clear: () => writableStore!.clearHistory(),
              isBusy: () => launcher?.isBusy() ?? false,
            };
          }
          server = await startPipelineRunStudio(studioOptions);
          io.stdout.write(`Tubeless ${hosting?.kind ?? "local"} studio: ${server.url}\n`);
          io.stdout.write(`${parsed.values.trace ? "Trace artifact" : "Run store"}: ${filename}\n`);
          if (registrations.length > 0) {
            io.stdout.write(
              `Launchable commands: ${registrations.map(({ descriptor }) => descriptor.name).join(", ")}\n`
            );
          }
          io.stdout.write("Press Ctrl-C to stop.\n");

          await new Promise<void>((resolve) => {
            const stop = (): void => {
              launcher?.stop();
              resolve();
            };
            if (io.signal?.aborted) {
              stop();
              return;
            }
            if (io.signal) {
              io.signal.addEventListener("abort", stop, { once: true });
              return;
            }
            disposeProcessSignals = onFirstProcessSignal(["SIGINT", "SIGTERM"], () => stop());
          });
          return TUBELESS_WORKBENCH_EXIT_CODE.success;
        } catch (error) {
          io.stderr.write(`Error: ${errorMessage(error)}\n`);
          return parsed.values.trace && !storeOpened
            ? TUBELESS_WORKBENCH_EXIT_CODE.load
            : TUBELESS_WORKBENCH_EXIT_CODE.execution;
        } finally {
          launcher?.stop();
          await server?.close();
          await launcher?.drain();
          await executions?.close();
          await store?.close();
          await transcripts?.close();
          disposeProcessSignals?.();
        }
      },
    },
    argv,
    io
  );
}
