import { describe, expect, it, vi } from "vitest";
import type { PipelineTraceEvent } from "../tracing/tracing.js";
import { BatchingTraceExporter, boundHostedEvent } from "./trace-batching.js";

const TEXT_LIMIT = 65_536;

const startEvent: PipelineTraceEvent = {
  version: 3,
  name: "pipeline.started",
  runId: "r",
  pipelineId: "p",
  timestampMs: 1,
  payload: { dryRun: false, planOk: true, stepCount: 0, targetIds: [] },
};
const logEvent: PipelineTraceEvent = {
  version: 3,
  name: "pipeline.log",
  runId: "r",
  pipelineId: "p",
  timestampMs: 1,
  payload: { level: "log", message: "x" },
};

describe("batching exporter", () => {
  it("flushes the top-level start immediately without sending the next batch early", async () => {
    const sent: PipelineTraceEvent[][] = [];
    const exporter = new BatchingTraceExporter(
      async (events) => void sent.push(events),
      () => {}
    );
    await exporter.export(startEvent);
    expect(sent).toEqual([[startEvent]]);
    await exporter.export(logEvent);
    expect(sent).toEqual([[startEvent]]);
    await exporter.flush();
    expect(sent).toEqual([[startEvent], [logEvent]]);
  });

  it("flushes at the event limit", async () => {
    const send = vi.fn(async (_events: PipelineTraceEvent[]) => {});
    const exporter = new BatchingTraceExporter(send, () => {});
    for (let index = 0; index < 49; index++) await exporter.export(logEvent);
    expect(send).not.toHaveBeenCalled();
    await exporter.export(logEvent);
    expect(send).toHaveBeenCalledExactlyOnceWith(Array(50).fill(logEvent));
  });

  it("flushes a partial batch after the batching delay", async () => {
    vi.useFakeTimers();
    try {
      const send = vi.fn(async (_events: PipelineTraceEvent[]) => {});
      const exporter = new BatchingTraceExporter(send, () => {});
      await exporter.export(logEvent);
      await vi.advanceTimersByTimeAsync(249);
      expect(send).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(send).toHaveBeenCalledExactlyOnceWith([logEvent]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reports one failed delivery and never sends later batches", async () => {
    const onFailure = vi.fn();
    const send = vi.fn(async () => {
      throw new Error("down");
    });
    const exporter = new BatchingTraceExporter(send, onFailure);
    await expect(exporter.export(startEvent)).rejects.toThrow("down");
    await exporter.export(logEvent);
    await expect(exporter.flush()).rejects.toThrow("down");
    expect(send).toHaveBeenCalledTimes(1);
    expect(onFailure).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: "down" }));
  });
});

describe("hosted trace text", () => {
  it("returns a short event unchanged", () => {
    expect(boundHostedEvent(logEvent)).toEqual(logEvent);
  });

  it("bounds long log messages without mutating the input", () => {
    const message = "x".repeat(200_000);
    const event: PipelineTraceEvent = { ...logEvent, payload: { level: "log", message } };
    const bounded = boundHostedEvent(event);
    expect(bounded.name).toBe("pipeline.log");
    if (bounded.name !== "pipeline.log") throw new Error("Expected a log event");
    expect(bounded.payload.message.length).toBeLessThan(66_000);
    expect(bounded.payload.message.startsWith(message.slice(0, TEXT_LIMIT))).toBe(true);
    expect(bounded.payload.message.endsWith("[truncated 134464 characters]")).toBe(true);
    expect(event.payload.message).toBe(message);
  });

  it("bounds error messages and stacks without mutating the input", () => {
    const text = "x".repeat(200_000);
    const event: PipelineTraceEvent = {
      version: 3,
      name: "step.failed",
      runId: "r",
      pipelineId: "p",
      stepId: "s",
      timestampMs: 1,
      payload: { status: "failed" },
      error: {
        code: "TUBELESS_STEP_FAILED",
        kind: "step",
        phase: "execution",
        message: text,
        stack: text,
      },
    };
    const bounded = boundHostedEvent(event);
    expect(bounded.name).toBe("step.failed");
    if (bounded.name !== "step.failed") throw new Error("Expected a failed step event");
    for (const value of [bounded.error.message, bounded.error.stack]) {
      expect(value?.length).toBeLessThan(66_000);
      expect(value?.startsWith(text.slice(0, TEXT_LIMIT))).toBe(true);
      expect(value?.endsWith("[truncated 134464 characters]")).toBe(true);
    }
    expect(event.error.message).toBe(text);
    expect(event.error.stack).toBe(text);
  });

  it.each([0, TEXT_LIMIT, TEXT_LIMIT + 1])(
    "bounds progress and skip messages only above the limit (%i)",
    (length) => {
      const message = "x".repeat(length);
      const events: PipelineTraceEvent[] = [
        {
          version: 3,
          name: "step.running",
          runId: "r",
          pipelineId: "p",
          stepId: "s",
          attemptId: "a",
          timestampMs: 1,
          payload: { progress: { completed: 1, message } },
        },
        {
          version: 3,
          name: "step.skipped",
          runId: "r",
          pipelineId: "p",
          stepId: "s",
          timestampMs: 1,
          payload: { status: "skipped", reason: "policy", message },
        },
      ];
      const original = structuredClone(events);
      const expected =
        length > TEXT_LIMIT ? `${"x".repeat(TEXT_LIMIT)}… [truncated 1 characters]` : message;
      expect(events.map(boundHostedEvent)).toEqual([
        { ...original[0], payload: { progress: { completed: 1, message: expected } } },
        { ...original[1], payload: { status: "skipped", reason: "policy", message: expected } },
      ]);
      expect(events).toEqual(original);
    }
  );
});
