import { expect, it } from "vitest";
import type { PipelineRun } from "../../core/pipeline-types.js";
import type { PipelineTraceEvent } from "../../tracing/tracing.js";
import { decodeRunnerBatch } from "../attempt/batch.js";
import { createRunnerAttempt } from "./trace.js";

it("acknowledges each split progress batch before preparing the stage completion", async () => {
  let markFirstSent!: () => void;
  const firstSent = new Promise<void>((resolve) => {
    markFirstSent = resolve;
  });
  let acknowledgeFirst!: () => void;
  const firstAcknowledged = new Promise<void>((resolve) => {
    acknowledgeFirst = resolve;
  });
  const batches: Awaited<ReturnType<typeof decodeRunnerBatch>>[] = [];
  const attempt = createRunnerAttempt({
    id: "stage",
    async send(bytes) {
      const batch = await decodeRunnerBatch(bytes);
      batches.push(batch);
      if (batch.sequence === 0) {
        markFirstSent();
        await firstAcknowledged;
      }
    },
    onFailure() {},
  });
  const base = {
    version: 3 as const,
    runId: "child",
    parentRunId: "parent",
    pipelineId: "pipeline",
    timestampMs: 1,
  };
  const log: PipelineTraceEvent = {
    ...base,
    name: "pipeline.log",
    payload: { level: "log", message: "x".repeat(60_000) },
  };
  for (let index = 0; index < 20; index++) await attempt.exporter.export(log);
  const report: PipelineRun<string> = {
    version: 2,
    runId: "child",
    parentRunId: "parent",
    pipelineId: "pipeline",
    dryRun: false,
    status: "completed",
    startedAtMs: 0,
    finishedAtMs: 1,
    errors: [],
    steps: [],
    finalized: true,
    value: "result",
  };
  const completion: PipelineTraceEvent = {
    ...base,
    name: "pipeline.completed",
    payload: { dryRun: false, errorCount: 0, finalized: true, status: "completed", stepCount: 0 },
  };
  const prepare = attempt.prepareCompletion(completion, report);
  await Promise.race([firstSent, prepare]);
  expect(batches.map(({ sequence }) => sequence)).toEqual([0]);
  expect(() => attempt.exporter.export(log)).toThrow("Runner trace attempt is sealed.");
  await expect(attempt.prepareCompletion(completion, report)).rejects.toThrow(
    "Runner trace attempt is sealed."
  );

  acknowledgeFirst();
  const deliver = await prepare;
  expect(batches.flatMap(({ events }) => events)).toEqual(Array(20).fill(log));
  await deliver();
  expect(batches.map(({ sequence }) => sequence)).toEqual([0, 1, 2]);
  expect(batches.at(-1)).toMatchObject({ attemptId: "stage", events: [completion], report });
});
