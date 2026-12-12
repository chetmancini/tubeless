import type { decodeRunnerBatch } from "../../hosting/attempt/batch.js";
import { decodeRunnerReport } from "../../hosting/runner-protocol.js";
import type { PipelineTraceEvent } from "../../tracing/tracing.js";
import type { LeasedRunnerJob } from "./lease.js";

export function prepareRunnerBatch(
  batch: Awaited<ReturnType<typeof decodeRunnerBatch>>,
  job: LeasedRunnerJob,
  root: string,
  firstBatch: boolean,
  runner: "local" | "Cloudflare"
) {
  const events = firstBatch
    ? withRunnerLog(batch.events, batch.attemptId, root, runner)
    : [...batch.events];
  const completed = events.some(
    (event) => event.name === "pipeline.completed" && event.runId === root
  );
  if (job.kind === "root") {
    if (batch.report !== undefined)
      throw new TypeError("A root attempt does not carry a stage report.");
    return { kind: "root" as const, events, completed };
  }
  if (batch.report === undefined) {
    if (completed) throw new TypeError("Remote stage completion requires its result.");
    return { kind: "stage-progress" as const, events };
  }
  // Progress and nested histories arrive first. The terminal batch holds one event.
  const completion = batch.events[0];
  if (
    firstBatch ||
    batch.events.length !== 1 ||
    completion.name !== "pipeline.completed" ||
    completion.runId !== root
  )
    throw new TypeError("Remote stage result requires its terminal event.");

  const report = decodeRunnerReport(batch.report);
  const { stage } = job;
  if (
    report.runId !== root ||
    report.pipelineId !== job.pipelineId ||
    report.parentRunId !== stage.parentRunId ||
    report.dryRun !== ("controls" in stage ? stage.controls.dryRun === true : stage.dryRun) ||
    report.definitionIdentity?.definitionId !== job.definitionId ||
    report.correlationId !== stage.correlationId ||
    completion.payload.status !== report.status ||
    completion.payload.finalized !== report.finalized ||
    completion.payload.dryRun !== report.dryRun
  )
    throw new TypeError("Remote stage result does not match its completion.");
  return { kind: "stage-result" as const, events, report };
}

function withRunnerLog(
  events: readonly PipelineTraceEvent[],
  attemptId: string,
  root: string,
  runner: "local" | "Cloudflare"
): PipelineTraceEvent[] {
  const index = events.findIndex(
    (event) => event.runId === root && event.name === "pipeline.started"
  );
  const started = events[index];
  const { payload: _payload, ...identity } = started;
  const log: PipelineTraceEvent = {
    ...identity,
    name: "pipeline.log",
    payload: {
      level: "log",
      message: `Runner ${runner} · attempt ${attemptId}`,
    },
  };
  return [...events.slice(0, index + 1), log, ...events.slice(index + 1)];
}
