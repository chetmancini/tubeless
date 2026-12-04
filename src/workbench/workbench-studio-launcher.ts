import type {
  PipelineCommandContract,
  PipelineCommandParseResult,
} from "../cli/cli-pipeline-command-contract.js";
import type { ProjectOptions } from "../project/pipeline-project.js";
import { createLaunchTracing, type LaunchTracing } from "../hosting/launch-tracing.js";
import type { PipelineRunControls } from "../core/pipeline.js";
import type {
  PipelineRunStudioCommand,
  PipelineRunStudioLauncher,
  PipelineRunStudioLaunchRequest,
  PipelineRunStudioLaunchResult,
  PipelineRunStudioCancelResult,
} from "../studio/shared/protocol.js";
import type { PipelineTraceExporter } from "../tracing/tracing.js";
import { executeHostedCommand, hostedCommandContext } from "../hosting/hosting-commands.js";
import { WorkbenchLaunchSession, type TrackedWorkbenchLaunch } from "./workbench-launch-session.js";
import { errorMessage, type WorkbenchCliIo } from "./workbench-shared.js";

/** Loaded and validated by the UI command before opening its store. */
export interface WorkbenchStudioRegistration {
  readonly command: Pick<PipelineCommandContract, "parseValues" | "execute" | "plan">;
  readonly commandIo: WorkbenchCliIo;
  readonly descriptor: PipelineRunStudioCommand;
  readonly tracing?: ProjectOptions["tracing"];
}

export interface WorkbenchLaunch {
  cancel(): void;
  readonly acknowledgement: Promise<PipelineRunStudioLaunchResult>;
  readonly outcome: Promise<{
    readonly exitCode: number | undefined;
    readonly stopping: boolean;
    readonly runId: string | undefined;
  }>;
}

/** Own live Studio executions; the caller owns the server and trace destination. */
export class WorkbenchStudioLauncher implements PipelineRunStudioLauncher {
  readonly commands: readonly PipelineRunStudioCommand[];
  readonly #commandById: ReadonlyMap<string, WorkbenchStudioRegistration>;
  readonly #sessions = new Map<string, WorkbenchLaunchSession>();
  readonly #active = new Set<WorkbenchLaunch["outcome"]>();
  readonly #controller = new AbortController();
  readonly #stopping: Promise<void>;
  #markStopping!: () => void;

  constructor(
    registrations: readonly WorkbenchStudioRegistration[],
    private readonly exporter: PipelineTraceExporter
  ) {
    this.commands = registrations.map(({ descriptor }) => descriptor);
    this.#commandById = new Map(registrations.map((entry) => [entry.descriptor.id, entry]));
    this.#stopping = new Promise((resolve) => {
      this.#markStopping = resolve;
    });
  }

  plan(commandId: string, input: PipelineRunControls) {
    const registration = this.#commandById.get(commandId);
    if (!registration?.command.plan) {
      throw new Error("Pipeline planning is not available for this command.");
    }
    return registration.command.plan(input);
  }

  async launch(
    commandId: string,
    values: PipelineRunStudioLaunchRequest["values"]
  ): Promise<PipelineRunStudioLaunchResult> {
    const launch = this.prepareLaunch(commandId, values);
    return "errors" in launch
      ? { accepted: false, errors: launch.errors }
      : launch.start().acknowledgement;
  }

  /** Parse once before the host commits its admission record. */
  prepareLaunch(
    commandId: string,
    values: PipelineRunStudioLaunchRequest["values"],
    exporter = this.exporter
  ): { errors: readonly string[] } | { start(): WorkbenchLaunch } {
    if (this.#controller.signal.aborted) {
      return { errors: ["The local studio is stopping."] };
    }
    const registration = this.#commandById.get(commandId);
    if (!registration) return { errors: ["Pipeline command not found."] };
    const session = new WorkbenchLaunchSession({
      onRunRecorded: (runId) => this.#sessions.set(runId, session),
      signal: this.#controller.signal,
      stopping: this.#stopping,
      store: exporter,
    });
    let parsed: PipelineCommandParseResult;
    try {
      parsed = registration.command.parseValues(
        values,
        hostedCommandContext(registration.commandIo, session.signal, {
          tracing: { exporter: session.exporter },
        })
      );
    } catch (error) {
      return { errors: [errorMessage(error)] };
    }
    if (parsed.kind === "error") return { errors: parsed.errors };
    if (parsed.kind === "help") {
      return { errors: ["Help is not a launchable value set."] };
    }
    return { start: () => this.#start(registration, parsed.values, session) };
  }

  #start(
    registration: WorkbenchStudioRegistration,
    values: Record<string, unknown>,
    session: WorkbenchLaunchSession
  ): WorkbenchLaunch {
    const launchTracing = createLaunchTracing({
      context: {
        pipelineId: registration.descriptor.id,
        cwd: registration.commandIo.cwd,
        signal: session.signal,
      },
      configurations: [registration.tracing],
      exporters: [session.exporter],
    });
    let tracing: ReturnType<LaunchTracing["prepare"]>;
    try {
      tracing = launchTracing.prepare();
    } catch (error) {
      const closing = launchTracing.close();
      return this.#track(session, {
        acknowledgement: closing.then(() => ({ accepted: false, errors: [errorMessage(error)] })),
        exitCode: closing.then(() => undefined),
      });
    }
    const execution = executeHostedCommand(
      registration.command,
      values,
      registration.commandIo,
      session.signal,
      { tracing }
    ).finally(() => launchTracing.close());
    return this.#track(
      session,
      session.track(execution, (error) => {
        try {
          registration.commandIo.stderr.write(`Error: ${errorMessage(error)}\n`);
        } catch {
          console.error(error instanceof Error ? (error.stack ?? error.message) : error);
        }
      })
    );
  }

  #track(session: WorkbenchLaunchSession, launch: TrackedWorkbenchLaunch): WorkbenchLaunch {
    const outcome = launch.exitCode.then((exitCode) => {
      this.#active.delete(outcome);
      const runId = session.runId;
      if (runId && this.#sessions.get(runId) === session) this.#sessions.delete(runId);
      return { exitCode, stopping: this.#controller.signal.aborted, runId };
    });
    this.#active.add(outcome);
    return {
      cancel: () => session.cancel(),
      acknowledgement: launch.acknowledgement,
      outcome,
    };
  }

  cancel(runId: string): PipelineRunStudioCancelResult {
    const session = this.#sessions.get(runId);
    if (!session) return { cancelled: false };
    session.cancel();
    return { cancelled: true, runId };
  }

  liveRunIds(): readonly string[] {
    return [...this.#sessions.keys()];
  }

  isBusy(): boolean {
    return this.#active.size > 0;
  }

  /** Release pending launch responses before closing the HTTP server. */
  stop(): void {
    this.#markStopping();
    this.#controller.abort(new DOMException("The local studio is stopping.", "AbortError"));
  }

  /** Wait for all admitted commands before the caller closes the trace destination. */
  async drain(): Promise<void> {
    await Promise.allSettled(this.#active);
  }
}
