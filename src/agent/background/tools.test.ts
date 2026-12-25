import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defer } from "../../core/child-pipeline.test-support.js";
import { createPipelineTestRuntime } from "../../testing/testing.js";
import type { PipelineTraceEvent } from "../../tracing/tracing-contracts.js";
import {
  backgroundCommandTools,
  createMemoryAgentCheckpointStore,
  defineAgent,
  defineAgentLoop,
  ToolError,
  type AgentBackgroundCommandResult,
  type AgentBackgroundCommands,
  type AgentCall,
  type AgentEnvironment,
  type AgentEnvironmentContext,
  type AgentOutcome,
} from "../agent.js";
import { anthropicModel } from "../anthropic.js";
import { emptyInput, schema } from "../agent.test-support.js";
import { remote } from "../environment.test-support.js";
import { createNodeAgentEnvironment, type NodeAgentEnvironment } from "../node-environment.js";
import { openaiModel } from "../openai.js";

const directories: string[] = [];
const environments: NodeAgentEnvironment[] = [];

async function workspace() {
  const cwd = await mkdtemp(join(tmpdir(), "tubeless-bg-tools-"));
  directories.push(cwd);
  return cwd;
}

afterEach(async () => {
  await Promise.all(environments.splice(0).map((environment) => environment.close()));
  await Promise.all(
    directories.splice(0).map((path) => rm(path, { recursive: true, force: true }))
  );
});

const outcomesSchema = schema<readonly AgentOutcome<typeof backgroundCommandTools>[]>((value) => ({
  value: value as AgentOutcome<typeof backgroundCommandTools>[],
}));

function runBackgroundLoop(
  environment: AgentEnvironment,
  calls: readonly AgentCall<typeof backgroundCommandTools>[]
) {
  const decide = (
    state: readonly AgentOutcome<typeof backgroundCommandTools>[],
    context: { turn: number }
  ) => (context.turn === 1 ? { kind: "continue", calls } : { kind: "finish", result: state });
  return defineAgentLoop({
    id: "background-loop",
    environment,
    inputSchema: emptyInput,
    resultSchema: outcomesSchema,
    tools: backgroundCommandTools,
    initialState: (): readonly AgentOutcome<typeof backgroundCommandTools>[] => [],
    decide,
    dryRun: decide,
    reduce: (_state, outcomes) => outcomes,
  });
}

describe("background command tools", () => {
  it("refuses background tools on environments without backgroundCommands and leaves default bash unchanged", async () => {
    const cwd = await workspace();
    const localDefault = createNodeAgentEnvironment();
    environments.push(localDefault);
    const outcomes = await runBackgroundLoop(localDefault, [
      { id: "s", tool: "bash_start", input: { command: "touch should-not-exist", waitMs: 0 } },
      { id: "w", tool: "bash_wait", input: { jobId: "bg_1" } },
      { id: "c", tool: "bash_cancel", input: { jobId: "bg_1" } },
    ]).runOrThrow({}, undefined, { cwd });
    expect(outcomes).toMatchObject([
      { id: "s", ok: false, error: { code: "BACKGROUND_COMMANDS_UNSUPPORTED" } },
      { id: "w", ok: false, error: { code: "BACKGROUND_COMMANDS_UNSUPPORTED" } },
      { id: "c", ok: false, error: { code: "BACKGROUND_COMMANDS_UNSUPPORTED" } },
    ]);
    await expect(readFile(join(cwd, "should-not-exist"))).rejects.toMatchObject({ code: "ENOENT" });

    // Default bash still stops on timeout even on an environment with backgroundCommands enabled.
    const capable = createNodeAgentEnvironment({ backgroundCommands: true });
    environments.push(capable);
    const bashResult = await runBackgroundLoop(capable, [
      { id: "b", tool: "bash", input: { command: "printf hi; sleep 30", timeoutMs: 800 } },
    ]).runOrThrow({}, undefined, { cwd });
    const bashOutcome = bashResult[0];
    expect(bashOutcome).toMatchObject({
      ok: true,
      tool: "bash",
      value: { stdout: "hi", timedOut: true },
    });
    if (!bashOutcome?.ok || bashOutcome.tool !== "bash") throw new Error("Expected bash result");
    expect("jobId" in bashOutcome.value).toBe(false);
  });

  it("validates environment backgroundCommands capability shape and result invariants", async () => {
    const malformed = {
      ...remote(),
      backgroundCommands: { start: vi.fn() } as unknown as AgentBackgroundCommands,
    };
    const badEnvRun = await runBackgroundLoop(malformed, [
      { id: "s", tool: "bash_start", input: { command: "echo hi" } },
    ]).run({});
    expect(badEnvRun.status).toBe("failed");

    // Distinct valid outcomes: missing exit status, signal, timed_out, cancelled, truncated.
    const validResults: readonly AgentBackgroundCommandResult[] = [
      {
        jobId: "job-missing-status",
        status: "completed",
        cwd: "/remote/project",
        stdout: "done",
        stderr: "",
        exitCode: null,
        signal: null,
        exitStatusMissing: true,
        timedOut: false,
        cancelled: false,
        truncated: false,
      },
      {
        jobId: "job-signalled",
        status: "completed",
        cwd: "/remote/project",
        stdout: "",
        stderr: "killed",
        exitCode: null,
        signal: "SIGKILL",
        exitStatusMissing: false,
        timedOut: false,
        cancelled: false,
        truncated: true,
      },
      {
        jobId: "job-timeout",
        status: "timed_out",
        cwd: "/remote/project",
        stdout: "",
        stderr: "",
        exitCode: null,
        signal: "SIGTERM",
        exitStatusMissing: false,
        timedOut: true,
        cancelled: false,
        truncated: false,
      },
      {
        jobId: "job-cancelled",
        status: "cancelled",
        cwd: "/remote/project",
        stdout: "",
        stderr: "",
        exitCode: null,
        signal: null,
        exitStatusMissing: true,
        timedOut: false,
        cancelled: true,
        truncated: false,
      },
    ];
    for (const expected of validResults) {
      const environment: AgentEnvironment = {
        ...remote(),
        backgroundCommands: {
          start: vi.fn(() => expected),
          wait: vi.fn(() => expected),
          cancel: vi.fn(() => expected),
        },
      };
      const [outcome] = await runBackgroundLoop(environment, [
        { id: "w", tool: "bash_wait", input: { jobId: expected.jobId } },
      ]).runOrThrow({});
      expect(outcome).toEqual({ id: "w", tool: "bash_wait", ok: true, value: expected });
    }

    // Contradictory or oversized results fail output validation before committing state.
    const invalidResults: readonly AgentBackgroundCommandResult[] = [
      {
        jobId: "bad-running",
        status: "running",
        cwd: "/remote/project",
        stdout: "",
        stderr: "",
        exitCode: 0,
        signal: null,
        exitStatusMissing: false,
        timedOut: false,
        cancelled: false,
        truncated: false,
      },
      {
        jobId: "bad-missing-flag",
        status: "completed",
        cwd: "/remote/project",
        stdout: "",
        stderr: "",
        exitCode: null,
        signal: null,
        exitStatusMissing: false,
        timedOut: false,
        cancelled: false,
        truncated: false,
      },
      {
        jobId: "bad-both-exit-and-signal",
        status: "completed",
        cwd: "/remote/project",
        stdout: "",
        stderr: "",
        exitCode: 0,
        signal: "SIGKILL",
        exitStatusMissing: false,
        timedOut: false,
        cancelled: false,
        truncated: false,
      },
      {
        jobId: "bad-cancel-flag",
        status: "cancelled",
        cwd: "/remote/project",
        stdout: "",
        stderr: "",
        exitCode: null,
        signal: "SIGTERM",
        exitStatusMissing: false,
        timedOut: false,
        cancelled: false,
        truncated: false,
      },
      {
        jobId: "bad-size",
        status: "completed",
        cwd: "/remote/project",
        stdout: "x".repeat(16_385),
        stderr: "",
        exitCode: 0,
        signal: null,
        exitStatusMissing: false,
        timedOut: false,
        cancelled: false,
        truncated: true,
      },
    ];
    for (const invalid of invalidResults) {
      const environment: AgentEnvironment = {
        ...remote(),
        backgroundCommands: {
          start: vi.fn(() => invalid),
          wait: vi.fn(() => invalid),
          cancel: vi.fn(() => invalid),
        },
      };
      const run = await runBackgroundLoop(environment, [
        { id: "w", tool: "bash_wait", input: { jobId: invalid.jobId } },
      ]).run({});
      expect(run.status).toBe("failed");
    }
  });

  it("satisfies OpenAI and Anthropic strict descriptors, codemode, and dry-run skip policy", async () => {
    expect(() =>
      defineAgent({
        id: "openai-bg",
        model: openaiModel({ apiKey: "test" }),
        tools: backgroundCommandTools,
      })
    ).not.toThrow();
    expect(() =>
      defineAgent({
        id: "anthropic-bg",
        model: anthropicModel({ apiKey: "test" }),
        tools: backgroundCommandTools,
      })
    ).not.toThrow();

    // Dry runs skip all background command tools without invoking the capability.
    const start = vi.fn();
    const wait = vi.fn();
    const cancel = vi.fn();
    const environment: AgentEnvironment = {
      ...remote(),
      backgroundCommands: { start, wait, cancel },
    };
    for (const call of [
      { id: "s", tool: "bash_start", input: { command: "echo hi" } },
      { id: "w", tool: "bash_wait", input: { jobId: "bg_1" } },
      { id: "c", tool: "bash_cancel", input: { jobId: "bg_1" } },
    ] as const) {
      expect((await runBackgroundLoop(environment, [call]).run({}, { dryRun: true })).status).toBe(
        "failed"
      );
    }
    expect(start).not.toHaveBeenCalled();
    expect(wait).not.toHaveBeenCalled();
    expect(cancel).not.toHaveBeenCalled();

    // Codemode exposes typed declarations and executes background tools cleanly.
    const cwd = await workspace();
    const localCapable = createNodeAgentEnvironment({ backgroundCommands: true });
    environments.push(localCapable);
    let codemodeDescription = "";
    const coded = defineAgent({
      id: "codemode-bg",
      projectContext: false,
      environment: localCapable,
      defaultTools: [],
      tools: backgroundCommandTools,
      codemode: true,
      model: (request, context) => {
        if (context.turn === 1) {
          codemodeDescription = context.capabilities[0]?.description ?? "";
          return {
            conversation: null,
            decision: {
              kind: "continue",
              calls: [
                {
                  id: "script",
                  tool: "codemode",
                  input: {
                    code: `
                      const started = await tools.bash_start({ command: "printf coded", cwd: null, waitMs: 5000 });
                      const waited = await tools.bash_wait({ jobId: started.jobId, waitMs: 5000 });
                      return { status: waited.status, stdout: waited.stdout, exitCode: waited.exitCode };
                    `,
                  },
                },
              ],
            },
          };
        }
        return {
          conversation: null,
          decision: { kind: "finish", result: { answer: JSON.stringify(request.outcomes[0]) } },
        };
      },
    });
    const answer = JSON.parse((await coded.runOrThrow({ task: "run" }, undefined, { cwd })).answer);
    expect(codemodeDescription).toContain("bash_start(");
    expect(codemodeDescription).toContain("bash_wait(");
    expect(codemodeDescription).toContain("bash_cancel(");
    expect(answer).toMatchObject({
      ok: true,
      value: { result: { status: "completed", stdout: "coded", exitCode: 0 } },
    });
  });

  it("serializes bash_start/bash_cancel while allowing concurrent bash_wait in model batches", async () => {
    const firstStarted = defer();
    const secondStarted = defer();
    const releaseWaits = defer();
    const order: string[] = [];
    const environment: AgentEnvironment = {
      ...remote(),
      backgroundCommands: {
        start: vi.fn(async ({ command }) => {
          order.push(`start:${command}:begin`);
          await new Promise((resolve) => setTimeout(resolve, 25));
          order.push(`start:${command}:end`);
          return {
            jobId: `job-${command}`,
            status: "running" as const,
            cwd: "/remote/project",
            stdout: "",
            stderr: "",
            exitCode: null,
            signal: null,
            exitStatusMissing: false,
            timedOut: false,
            cancelled: false,
            truncated: false,
          };
        }),
        wait: vi.fn(async ({ jobId }) => {
          order.push(`wait:${jobId}:begin`);
          if (jobId === "job-a") firstStarted.resolve();
          if (jobId === "job-b") secondStarted.resolve();
          await releaseWaits.promise;
          return {
            jobId,
            status: "completed" as const,
            cwd: "/remote/project",
            stdout: jobId,
            stderr: "",
            exitCode: 0,
            signal: null,
            exitStatusMissing: false,
            timedOut: false,
            cancelled: false,
            truncated: false,
          };
        }),
        cancel: vi.fn(),
      },
    };
    const agent = defineAgent({
      id: "scheduled-bg",
      projectContext: false,
      environment,
      tools: backgroundCommandTools,
      limits: { maxConcurrency: 2 },
      model: (_request, context) => {
        if (context.turn === 1) {
          return {
            conversation: null,
            decision: {
              kind: "continue",
              calls: [
                { id: "s1", tool: "bash_start", input: { command: "a", cwd: null, waitMs: 0 } },
                { id: "s2", tool: "bash_start", input: { command: "b", cwd: null, waitMs: 0 } },
              ],
            },
          };
        }
        if (context.turn === 2) {
          return {
            conversation: null,
            decision: {
              kind: "continue",
              calls: [
                { id: "w1", tool: "bash_wait", input: { jobId: "job-a", waitMs: 5000 } },
                { id: "w2", tool: "bash_wait", input: { jobId: "job-b", waitMs: 5000 } },
              ],
            },
          };
        }
        return { conversation: null, decision: { kind: "finish", result: { answer: "ok" } } };
      },
    });

    const running = agent.runOrThrow({ task: "overlap waits" });
    await Promise.all([firstStarted.promise, secondStarted.promise]);
    releaseWaits.resolve();
    expect(await running).toEqual({ answer: "ok" });
    // Both starts were serialized; both waits started concurrently before releaseWaits resolved.
    expect(order.slice(0, 4)).toEqual([
      "start:a:begin",
      "start:a:end",
      "start:b:begin",
      "start:b:end",
    ]);
    expect(new Set(order.slice(4))).toEqual(new Set(["wait:job-a:begin", "wait:job-b:begin"]));
  });

  it("reconnects on durable agent resume without relaunching the original background command", async () => {
    const cwd = await workspace();
    const environment = createNodeAgentEnvironment({ backgroundCommands: true });
    environments.push(environment);
    const store = createMemoryAgentCheckpointStore();
    const firstWaitStarted = defer();
    const originalWait = environment.backgroundCommands!.wait;
    let waitAttempts = 0;
    const wrappedEnvironment: AgentEnvironment = {
      ...environment,
      backgroundCommands: {
        start: environment.backgroundCommands!.start,
        cancel: environment.backgroundCommands!.cancel,
        wait(input, context) {
          if (++waitAttempts === 1) firstWaitStarted.resolve();
          return originalWait(input, context);
        },
      },
    };

    const agent = defineAgent({
      id: "durable-bg",
      implementationVersion: "v1",
      projectContext: false,
      environment: wrappedEnvironment,
      tools: backgroundCommandTools,
      durability: { store, key: "bg-resume-1" },
      model: (request, context) => {
        if (context.turn === 1) {
          return {
            conversation: null,
            decision: {
              kind: "continue",
              calls: [
                {
                  id: "launch",
                  tool: "bash_start",
                  input: {
                    command:
                      "printf x >> runs; while [ ! -f done ]; do sleep 0.02; done; printf finished",
                    cwd: null,
                    waitMs: 50,
                  },
                },
              ],
            },
          };
        }
        if (context.turn === 2) {
          const started = request.outcomes[0];
          if (!started?.ok || started.tool !== "bash_start")
            throw new Error("Expected started background job");
          const value = started.value as AgentBackgroundCommandResult;
          return {
            conversation: null,
            decision: {
              kind: "continue",
              calls: [
                { id: "await", tool: "bash_wait", input: { jobId: value.jobId, waitMs: 10_000 } },
              ],
            },
          };
        }
        const waited = request.outcomes[0];
        if (!waited?.ok) throw new Error("Expected waited outcome");
        return {
          conversation: null,
          decision: { kind: "finish", result: { answer: JSON.stringify(waited.value) } },
        };
      },
    });

    const controller = new AbortController();
    const interrupted = agent.run({ task: "build" }, undefined, { cwd, signal: controller.signal });
    await firstWaitStarted.promise;
    controller.abort(new Error("disconnect during wait"));
    expect((await interrupted).status).toBe("cancelled");

    // Job finishes while disconnected; resuming durable agent replays bash_wait (replay: "safe")
    // and gets the original result without relaunching bash_start!
    await writeFile(join(cwd, "done"), "1");
    const resumed = await agent.runOrThrow({ task: "build" }, undefined, { cwd });
    expect(JSON.parse(resumed.answer)).toMatchObject({
      status: "completed",
      stdout: "finished",
      exitCode: 0,
    });
    expect(await readFile(join(cwd, "runs"), "utf8")).toBe("x");
    expect(waitAttempts).toBe(2);
  });

  it("normalizes remote SDK cancellation on background wait and preserves recoverable ToolError", async () => {
    const started = defer();
    const events: PipelineTraceEvent[] = [];
    const runtime = createPipelineTestRuntime();
    runtime.context.tracing = {
      exporter: {
        export(event) {
          events.push(event);
        },
      },
    };
    const environment: AgentEnvironment = {
      ...remote(),
      backgroundCommands: {
        start: vi.fn(() => {
          throw new ToolError("BACKGROUND_CONCURRENCY_LIMIT", "limit reached");
        }),
        wait: vi.fn(
          (_input, context: AgentEnvironmentContext) =>
            new Promise<never>((_resolve, reject) => {
              context.signal!.addEventListener(
                "abort",
                () =>
                  reject(
                    Object.assign(new Error("remote cancelled"), { code: "REMOTE_CANCELLED" })
                  ),
                { once: true }
              );
              started.resolve();
            })
        ),
        cancel: vi.fn(),
      },
    };

    const recoverable = await runBackgroundLoop(environment, [
      { id: "s", tool: "bash_start", input: { command: "echo hi" } },
    ]).runOrThrow({});
    expect(recoverable).toEqual([
      {
        id: "s",
        tool: "bash_start",
        ok: false,
        error: { code: "BACKGROUND_CONCURRENCY_LIMIT", message: "limit reached" },
      },
    ]);

    const running = runtime.run(
      runBackgroundLoop(environment, [{ id: "w", tool: "bash_wait", input: { jobId: "bg_1" } }]),
      {}
    );
    await started.promise;
    runtime.abort(new Error("operator stopped"));
    expect((await running).status).toBe("cancelled");
    expect(events.some(({ name }) => name === "step.failed")).toBe(false);
  });
});
