import { realpath } from "node:fs/promises";
import {
  createSteps,
  definePipeline,
  type PipelineContext,
  type PipelineStepContext,
  type Step,
} from "../core/pipeline.js";
import type { NodeCheckCommand, NodeCheckPlan } from "../utilities/node-check/plan.js";
import { vitestCheckReport } from "../node/vitest-report.js";
import { prepareCheckReport, readCheckReportFile } from "../node/check-files.js";
import type { CheckProcessOutcome } from "../utilities/check-report.js";
import type { NodeCheckExecution } from "./node-check.js";
import { createCgroupSampler } from "./cgroup-sampler.js";

export type NodeCheckContext = Partial<PipelineContext> & {
  cwd: string;
  /** Receive one NDJSON line per best-effort Linux cgroup v2 resource sample. */
  writeResourceSample?: (line: string) => void;
};

type CommandRunner = (
  command: NodeCheckCommand,
  context: Pick<PipelineStepContext<object>, "cwd" | "signal" | "log">
) => Promise<CheckProcessOutcome>;

type VitestCommand = Extract<NodeCheckCommand, { kind: "vitest" }>;
type ReportContext = Pick<PipelineStepContext<object>, "cwd" | "runId" | "attemptId">;

type FileCheckRunner = { stepId: string } & (
  | {
      mode: "inventory" | "files";
      run: (
        command: VitestCommand,
        context: PipelineStepContext<object>
      ) => Promise<{ process: CheckProcessOutcome; evidenceError?: string }>;
    }
  | {
      mode: "partitions";
      run: (command: VitestCommand, context: PipelineStepContext<object>) => Promise<void>;
    }
);

const PIPELINE_ID = "node-check";

export async function collectVitestReport(
  command: VitestCommand,
  context: ReportContext,
  process: CheckProcessOutcome
): Promise<NodeCheckExecution["reports"][number]["result"]> {
  const file = await readCheckReportFile(context.cwd, command.report.path);
  if ("result" in file) return file.result;
  return vitestCheckReport(file.content, {
    root: await realpath(context.cwd),
    toolVersion: command.report.version,
    context: {
      pipelineId: PIPELINE_ID,
      runId: context.runId,
      stepId: command.id,
      attemptId: context.attemptId,
    },
    process,
  });
}

export function requireCheckSuccess(
  label: string,
  outcome: CheckProcessOutcome,
  evidenceError?: string
): void {
  if (outcome.status !== "exited" || outcome.exitCode !== 0) {
    const message = `${label}: ${outcome.status} (${outcome.exitCode ?? outcome.signal ?? "unknown"}).`;
    throw Object.assign(new Error(evidenceError ? `${message} ${evidenceError}` : message), {
      code: "NATIVE_PROCESS_FAILED",
    });
  }
  if (evidenceError) throw new Error(evidenceError);
}

function bindCommand(
  command: NodeCheckCommand,
  run: CommandRunner,
  fileCheck: FileCheckRunner | undefined,
  { commands, reports }: Pick<NodeCheckExecution, "commands" | "reports">
): (ctx: PipelineStepContext<object>) => Promise<CheckProcessOutcome | undefined> {
  const vitest = command.kind === "vitest" ? command : undefined;
  const files =
    vitest && fileCheck?.stepId === vitest.id
      ? {
          mode: fileCheck.mode,
          run: (ctx: PipelineStepContext<object>) => fileCheck.run(vitest, ctx),
        }
      : undefined;
  if (files?.mode === "partitions") {
    return async (ctx) => {
      await files.run(ctx);
      return undefined;
    };
  }
  const report: NodeCheckExecution["reports"][number] | undefined =
    vitest && files?.mode !== "inventory"
      ? { stepId: vitest.id, path: vitest.report.path, result: { state: "missing" } }
      : undefined;
  if (report) reports.push(report);

  return async (ctx) => {
    if (report) await prepareCheckReport(ctx.cwd, report.path);
    const observation = files ? await files.run(ctx) : undefined;
    const outcome = observation?.process ?? (await run(command, ctx));
    commands.push({ id: command.id, process: outcome });
    if (report && vitest) {
      report.result = await collectVitestReport(vitest, ctx, outcome);
    }
    ctx.signal?.throwIfAborted();
    requireCheckSuccess(`Native command ${command.id}`, outcome, observation?.evidenceError);
    if (report && !observation) requireCompleteReport(report);
    return outcome;
  };
}

function requireCompleteReport({ stepId, result }: NodeCheckExecution["reports"][number]): void {
  if (
    result.state !== "available" ||
    result.report.completeness !== "complete" ||
    result.report.tests.some((test) => test.outcome === "failed") ||
    result.report.failures.length
  ) {
    throw new Error(
      `Expected complete Vitest report for ${stepId}; collection cannot establish a complete gate.`
    );
  }
}

/** Schedule an already verified plan, with process admission owned by the caller. */
export async function executeNodeCheckPlan(
  plan: NodeCheckPlan,
  context: NodeCheckContext,
  run: CommandRunner,
  dryRun?: boolean,
  fileCheck?: FileCheckRunner
): Promise<NodeCheckExecution> {
  const { step } = createSteps();
  const steps = new Map<string, Step<string, CheckProcessOutcome | undefined, object>>();
  const commands: NodeCheckExecution["commands"] = [];
  const reports: NodeCheckExecution["reports"] = [];
  const { writeResourceSample } = context;
  const sample =
    writeResourceSample && !dryRun ? createCgroupSampler(writeResourceSample) : undefined;
  for (const command of plan.commands) {
    const execute = bindCommand(command, run, fileCheck, { commands, reports });
    const dependsOn = command.dependsOn.map((id) => {
      const dependency = steps.get(id);
      if (!dependency) throw new Error(`Check dependency ${id} must precede ${command.id}.`);
      return dependency;
    });
    steps.set(
      command.id,
      step(command.id, {
        description: command.reason,
        dependsOn,
        dryRun: "skip",
        run: async (_inputs, ctx) => {
          using _resources = sample?.({
            runId: ctx.runId,
            stepId: command.id,
            attemptId: ctx.attemptId,
          });
          return await execute(ctx);
        },
      })
    );
  }
  const target = fileCheck?.mode === "inventory" ? steps.get(fileCheck.stepId) : undefined;
  const pipeline = definePipeline({
    id: PIPELINE_ID,
    steps: [...steps.values()],
    ...(target ? { targets: [target] } : {}),
  });
  const execution = await pipeline.run(
    {},
    { maxConcurrency: plan.maxConcurrency, dryRun, ...(target ? { targets: [target.id] } : {}) },
    context
  );
  return { version: 1, run: execution, commands, reports };
}
