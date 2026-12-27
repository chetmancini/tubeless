import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createSteps, definePipeline } from "../pipeline.js";
import {
  createMemoryHumanApprovalStore,
  waitForHumanApproval,
  type HumanApprovalRequest,
  type HumanApprovalStore,
} from "./index.js";
import { CHILD_PLACEMENT, type ChildPlacement } from "../child-placement.js";
import { decodeRunnerReport } from "../../hosting/runner-protocol.js";
import { retainedJournal } from "../execution-journal.test-support.js";
import { defineAgentLoop, defineTool, pipelineTool } from "../../agent/agent.js";
import { emptyInput, numberSchema } from "../../agent/agent.test-support.js";
import { remote } from "../../agent/environment.test-support.js";
import type { PipelineTraceEvent } from "../../tracing/tracing.js";
import { projectPipelineRunStore } from "../../run-store/run-store.js";
import { openSqlitePipelineRunStore } from "../../run-store/run-store-sqlite.js";
import { projectAgentHistory } from "../../run-store/agents/history.js";
import { createRunHistoryIndex, summarizeRun } from "../../run-store/run-history.js";

const quiet = { log() {}, warn() {}, error() {} };

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function observeWait<TAnswer>(
  store: HumanApprovalStore<TAnswer>,
  onWait: (request: Pick<HumanApprovalRequest, "requestId" | "revision" | "binding">) => void
): HumanApprovalStore<TAnswer> {
  return {
    ...store,
    wait: (request, signal) => {
      const pending = store.wait(request, signal);
      onWait(request);
      return pending;
    },
  };
}

describe("human wait timing", () => {
  it("separates waitForInput duration from active runtime on steps, runs, traces and run-store", async () => {
    let clock = 1_000;
    const { step, waitForInput } = createSteps();
    const prepare = step("prepare", {
      run: () => {
        clock += 25;
        return "draft";
      },
    });
    const approve = waitForInput("approve", {
      dependsOn: [prepare],
      read: async () => {
        clock += 5_000;
        return "yes";
      },
    });
    const publish = step("publish", {
      dependsOn: [approve],
      run: ({ approve: decision }) => {
        clock += 40;
        return decision;
      },
    });
    const pipeline = definePipeline({
      id: "timed-approval",
      steps: [prepare, approve, publish],
      finalize: (outputs) => {
        clock += 10;
        return outputs.publish;
      },
    });

    const events: PipelineTraceEvent[] = [];
    const run = await pipeline.run(
      {},
      {},
      {
        log: quiet,
        now: () => clock,
        tracing: {
          exporter: {
            export: (event) => {
              events.push(event);
            },
          },
        },
      }
    );

    expect(run.status).toBe("completed");
    expect(run.finishedAtMs - run.startedAtMs).toBe(5_075);
    expect(run.humanWaitMs).toBe(5_000);
    expect(run.activeDurationMs).toBe(75);

    const [prepareStep, approveStep, publishStep] = run.steps;
    expect(prepareStep).toMatchObject({ humanWaitMs: 0, activeDurationMs: 25 });
    expect(approveStep).toMatchObject({ humanWaitMs: 5_000, activeDurationMs: 0 });
    expect(publishStep).toMatchObject({ humanWaitMs: 0, activeDurationMs: 40 });

    const storedEvents = events.map((event, id) => ({ ...event, id }));
    const snapshot = projectPipelineRunStore(storedEvents, clock);
    const storedRun = snapshot.runs[0];
    expect(storedRun.durationMs).toBe(5_075);
    expect(storedRun.humanWaitMs).toBe(5_000);
    expect(storedRun.activeDurationMs).toBe(75);
    expect(storedRun.steps.find((s) => s.id === "approve")).toMatchObject({
      durationMs: 5_000,
      humanWaitMs: 5_000,
      activeDurationMs: 0,
    });
    expect(storedRun.steps.find((s) => s.id === "approve")?.attempt).toMatchObject({
      humanWaitMs: 5_000,
      activeDurationMs: 0,
    });

    const summary = summarizeRun(storedRun, createRunHistoryIndex(snapshot.runs));
    expect(summary).toMatchObject({
      durationMs: 5_075,
      humanWaitMs: 5_000,
      activeDurationMs: 75,
    });

    const dir = mkdtempSync(join(tmpdir(), "tubeless-human-wait-"));
    try {
      const store = await openSqlitePipelineRunStore(join(dir, "runs.sqlite"));
      try {
        for (const event of events) await store.export(event);
        await store.flush?.();
        const summaries = await store.listRunSummaries!();
        expect(summaries[0]).toMatchObject({
          durationMs: 5_075,
          humanWaitMs: 5_000,
          activeDurationMs: 75,
        });
      } finally {
        await store.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("merges overlapping human waits and keeps concurrent active work in activeDurationMs", async () => {
    let clock = 0;
    const activeDone = deferred();
    const waitADone = deferred();
    const waitBDone = deferred();
    const activeCompleted = deferred();
    const waitACompleted = deferred();
    const started = { active: false, waitA: false, waitB: false };
    const ready = deferred();
    const checkStarted = () => {
      if (started.active && started.waitA && started.waitB) ready.resolve();
    };

    const { step, waitForInput } = createSteps();
    const active = step("active", {
      run: async () => {
        started.active = true;
        checkStarted();
        await activeDone.promise;
        return "computed";
      },
    });
    const waitA = waitForInput("wait-a", {
      read: async () => {
        started.waitA = true;
        checkStarted();
        await waitADone.promise;
        return "a";
      },
    });
    const waitB = waitForInput("wait-b", {
      read: async () => {
        started.waitB = true;
        checkStarted();
        await waitBDone.promise;
        return "b";
      },
    });
    const pipeline = definePipeline({ id: "concurrent-wait", steps: [active, waitA, waitB] });

    const runPromise = pipeline.run(
      {},
      { maxConcurrency: 3 },
      {
        log: quiet,
        now: () => clock,
        hooks: {
          onStepComplete: ({ id }) => {
            if (id === "active") activeCompleted.resolve();
            if (id === "wait-a") waitACompleted.resolve();
          },
        },
      }
    );
    await ready.promise;

    // [0, 100]: active step runs concurrently with waitA and waitB.
    clock = 100;
    activeDone.resolve();
    await activeCompleted.promise;

    // [100, 400]: waitA finishes while waitB is still waiting.
    clock = 400;
    waitADone.resolve();
    await waitACompleted.promise;

    // [400, 600]: waitB finishes.
    clock = 600;
    waitBDone.resolve();

    const run = await runPromise;
    expect(run.status).toBe("completed");
    expect(run.finishedAtMs - run.startedAtMs).toBe(600);
    // Overlapping waits [0, 400] and [0, 600] merge to [0, 600] = 600ms (never 1000ms).
    expect(run.humanWaitMs).toBe(600);
    // [0, 100] had active work running; only [100, 600] (500ms) was pure human wait.
    expect(run.activeDurationMs).toBe(100);
  });

  it("propagates human wait time through nested pipelines and agent tools and reports zero for dry runs and journal replay", async () => {
    let clock = 500;
    const baseApprovalStore = createMemoryHumanApprovalStore<string>({ now: () => clock });
    const records = new Map<string, Buffer>();
    const events: PipelineTraceEvent[] = [];

    const { step, waitForInput } = createSteps(emptyInput);
    const childWork = step("child-work", {
      run: () => {
        clock += 20;
        return 1;
      },
    });
    const childWait = waitForInput("child-wait", {
      dependsOn: [childWork],
      dryRun: () => "preview",
      read: async () => {
        clock += 2_000;
        return "confirmed";
      },
    });
    const childPipeline = definePipeline({
      id: "child-input",
      implementationVersion: "1",
      steps: [childWork, childWait],
      finalize: childWait,
    });

    const approveTool = defineTool({
      description: "Approve and apply",
      inputSchema: emptyInput,
      outputSchema: numberSchema,
      replay: "safe",
      run: async (_input, context) => {
        clock += 15;
        const waitingOnHuman =
          deferred<Pick<HumanApprovalRequest, "requestId" | "revision" | "binding">>();
        const approvalStore = observeWait(baseApprovalStore, waitingOnHuman.resolve);
        const waiting = waitForHumanApproval(
          approvalStore,
          {
            requestId: "agent-tool-approval",
            account: "acct:prod",
            action: { op: "apply" },
            preview: { summary: "Apply change to prod" },
          },
          context
        );
        const pending = await waitingOnHuman.promise;
        clock += 3_000;
        await baseApprovalStore.respond({
          requestId: pending.requestId,
          revision: pending.revision,
          binding: pending.binding,
          decision: "approved",
          decidedBy: "reviewer@example.com",
        });
        await waiting;
        clock += 10;
        return 7;
      },
    });

    const agent = defineAgentLoop({
      id: "approval-agent",
      implementationVersion: "1",
      defaultTools: [],
      environment: remote(),
      inputSchema: emptyInput,
      resultSchema: numberSchema,
      initialState: () => 0,
      tools: {
        confirm: pipelineTool(childPipeline, { description: "Confirm via pipeline wait" }),
        approve: approveTool,
      },
      decide: (state, context) => {
        clock += 5;
        if (context.turn === 1) {
          return {
            kind: "continue",
            calls: [{ id: "c1", tool: "confirm", input: {} }],
          };
        }
        if (context.turn === 2) {
          return {
            kind: "continue",
            calls: [{ id: "c2", tool: "approve", input: {} }],
          };
        }
        return { kind: "finish", result: state };
      },
      reduce: (_state, outcomes) => (outcomes[0]?.ok ? Number(outcomes[0].value) || 1 : 0),
    });

    const run = await agent.run(
      {},
      {},
      {
        log: quiet,
        now: () => clock,
        tracing: {
          exporter: {
            export: (event) => {
              events.push(event);
            },
          },
        },
      }
    );

    expect(run.status).toBe("completed");
    expect(run.humanWaitMs).toBe(5_000);
    // Active: turn1 decide (5) + childWork (20) + turn2 decide (5) + tool pre/post (15+10) + turn3 decide (5) = 60ms.
    expect(run.activeDurationMs).toBe(60);

    const snapshot = projectPipelineRunStore(
      events.map((event, id) => ({ ...event, id })),
      clock
    );
    const agentHistory = projectAgentHistory(snapshot.runs);
    expect(agentHistory.agents[0]).toMatchObject({
      humanWaitMs: 5_000,
      activeDurationMs: 60,
    });
    expect(agentHistory.agents[0]?.turns[0]).toMatchObject({
      humanWaitMs: 2_000,
      activeDurationMs: 25,
    });
    expect(agentHistory.agents[0]?.turns[1]).toMatchObject({
      humanWaitMs: 3_000,
      activeDurationMs: 30,
    });

    // Dry runs record zero human wait.
    const dry = await childPipeline.run({}, { dryRun: true }, { log: quiet, now: () => clock });
    expect(dry.humanWaitMs).toBe(0);

    // Journal-restored input steps record zero human wait on replay.
    const read = vi.fn(() => {
      clock += 4_000;
      return "ok";
    });
    const { waitForInput: waitStep } = createSteps();
    const journaled = definePipeline({
      id: "journal-wait",
      implementationVersion: "1",
      steps: [waitStep("wait", { read })],
    });
    const first = await journaled.run(
      {},
      {},
      { log: quiet, now: () => clock, executionJournal: retainedJournal(records) }
    );
    expect(first.humanWaitMs).toBe(4_000);
    expect(first.activeDurationMs).toBe(0);

    const replayed = await journaled.run(
      {},
      {},
      { log: quiet, now: () => clock, executionJournal: retainedJournal(records) }
    );
    expect(replayed.humanWaitMs).toBe(0);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("propagates humanWaitMs and activeDurationMs from a placed remote child report", async () => {
    let clock = 2_000;
    const { step: childStep, waitForInput } = createSteps();
    const childWork = childStep("remote-work", {
      run: () => {
        clock += 35;
        return "prepared";
      },
    });
    const childWait = waitForInput("remote-wait", {
      dependsOn: [childWork],
      read: () => {
        clock += 4_000;
        return "approved";
      },
    });
    const remoteChild = definePipeline({
      id: "remote-child",
      implementationVersion: "1",
      steps: [childWork, childWait],
      finalize: childWait,
    });

    const { step, fromPipeline } = createSteps();
    const before = step("before", {
      run: () => {
        clock += 15;
        return "ready";
      },
    });
    const placed = fromPipeline("placed", {
      dependsOn: [before],
      pipeline: remoteChild,
    });
    const parent = definePipeline({
      id: "parent-with-placed-child",
      implementationVersion: "1",
      steps: [before, placed],
      finalize: placed,
    });

    const placeChild: ChildPlacement = ({ pipeline, options, controls, context }) =>
      (async () => {
        // Run the child isolated without sharing the parent's in-process wait recorder,
        // then round-trip its report through the remote runner protocol decoder.
        const raw = await pipeline.run(options, controls, {
          log: quiet,
          now: () => clock,
          parentRunId: context.parentRunId,
        });
        return decodeRunnerReport(JSON.parse(JSON.stringify(raw)));
      })();

    const run = await parent.run({}, {}, {
      log: quiet,
      now: () => clock,
      [CHILD_PLACEMENT]: placeChild,
    } as Record<PropertyKey, unknown>);

    expect(run.status).toBe("completed");
    expect(run.finalized && run.value).toBe("approved");
    expect(run.humanWaitMs).toBe(4_000);
    expect(run.activeDurationMs).toBe(50);
    expect(run.steps.find((s) => s.id === "placed")).toMatchObject({
      humanWaitMs: 4_000,
      activeDurationMs: 35,
    });
  });
});
