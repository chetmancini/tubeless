import { expect, it, vi } from "vitest";
import { defer } from "../core/child-pipeline.test-support.js";
import {
  createMemoryAgentCheckpointStore,
  defineAgent,
  defineTool,
  pipelineTool,
  type AgentModel,
  type AgentModelRequest,
  type AgentTranscriptRecord,
} from "./agent.js";
import type { AgentCall, Awaitable, Tools } from "./agent-types.js";
import { schema, textSchema } from "./agent.test-support.js";
import { remote } from "./environment.test-support.js";

const write = { id: "w", tool: "write", input: { path: "a", content: "one" } };
const propose = (...calls: AgentCall<Tools>[]) => ({
  conversation: null,
  decision: { kind: "continue", calls },
});
const check = { id: "c", tool: "check", input: "selected" };
const done = { decision: { kind: "finish", result: { answer: "done" } }, conversation: ["done"] };

it("checkpoints rejected calls in order without dispatching or charging any before correction", async () => {
  const environment = remote();
  const controller = new AbortController();
  const records: AgentTranscriptRecord[] = [];
  const seen: AgentModelRequest[] = [];
  const agent = defineAgent({
    id: "recovery",
    implementationVersion: "v1",
    durability: { store: createMemoryAgentCheckpointStore(), key: "batch" },
    limits: { maxCalls: 2, maxConcurrency: 2 },
    environment,
    transcript: {
      write(record) {
        records.push(record);
      },
    },
    model(request, context) {
      seen.push(request);
      if (context.turn > 2) return done;
      if (seen.length === 2) controller.abort();
      const maxLines = context.turn === 1 ? 2011 : 2000;
      return {
        ...propose(write, { id: "r", tool: "read", input: { path: "a", maxLines } }),
        conversation: [context.turn === 1 ? "proposed" : "corrected"],
      };
    },
  });
  const task = { task: "Write and read" };
  expect((await agent.run(task, undefined, { signal: controller.signal })).status).toBe(
    "cancelled"
  );
  expect(environment.write).not.toHaveBeenCalled();
  expect(environment.read).not.toHaveBeenCalled();
  expect(seen[1].outcomes).toMatchObject([
    { id: "w", ok: false, error: { code: "TUBELESS_AGENT_BATCH_REJECTED" } },
    {
      id: "r",
      ok: false,
      error: {
        code: "TUBELESS_AGENT_INVALID_TOOL_INPUT",
        message: expect.stringContaining("tool.maxLines exceeds 2000 by 11"),
      },
    },
  ]);
  expect(
    records.flatMap((record) =>
      "event" in record && record.event.kind === "outcome" ? [record.event.outcome] : []
    )
  ).toEqual(seen[1].outcomes);
  expect(await agent.runOrThrow(task)).toEqual({ answer: "done" });
  expect(seen[2]).toEqual(seen[1]);
  expect(seen[3].outcomes).toMatchObject([
    { id: "w", ok: true },
    { id: "r", ok: true },
  ]);
  expect(environment.write).toHaveBeenCalledOnce();
  expect(environment.read).toHaveBeenCalledOnce();
});

it("reports argument names and exact overages without echoing content", async () => {
  const environment = remote();
  const messages: string[] = [];
  const inputs = [
    { path: "a", content: "é".repeat(524289) },
    { path: "a", content: "x".repeat(1048579) },
    { path: "a", content: "", unexpected: "private" },
    { path: "a".repeat(4099), content: "" },
  ];
  await defineAgent({
    id: "sizes",
    environment,
    model({ outcomes }, { turn }) {
      const last = outcomes[0];
      if (last && !last.ok) messages.push(last.error.message);
      if (turn > inputs.length) return done;
      return propose({ ...write, input: inputs[turn - 1] });
    },
  }).runOrThrow({ task: "Write" });
  expect(messages).toEqual([
    expect.stringContaining("tool.content exceeds 1048576 UTF-8 bytes by 2"),
    expect.stringContaining("tool.content exceeds 1048576 UTF-8 bytes by 3"),
    expect.stringContaining("Unknown tool argument: unexpected"),
    expect.stringContaining("tool.path exceeds 4096 code units by 3"),
  ]);
  expect(messages.join("")).not.toContain("private");
  expect(environment.write).not.toHaveBeenCalled();
});

it("returns runtime-only issue paths while keeping custom validator messages private", async () => {
  const run = vi.fn(() => "ok");
  const model = vi.fn<AgentModel>().mockReturnValueOnce(propose(check)).mockReturnValue(done);
  const agent = defineAgent({
    id: "custom",
    environment: remote(),
    tools: {
      check: defineTool({
        description: "Check the selection",
        outputSchema: textSchema,
        run,
        inputSchema: schema<string>(
          () => ({
            issues: [{ path: ["rows", 1, { key: "id" }], message: "private account data" }],
          }),
          { type: "string" }
        ),
      }),
    },
    model,
  });
  await agent.runOrThrow({ task: "Check" });
  const feedback = JSON.stringify(model.mock.calls[1][0].outcomes);
  expect(feedback).toContain("rows.1.id");
  expect(feedback).not.toContain("private");
  expect(run).not.toHaveBeenCalled();
});

it("bounds rejected proposals by the decision limit even when no calls are admitted", async () => {
  const model = vi.fn(() => propose({ id: "bad", tool: "missing", input: {} }));
  const agent = defineAgent({
    id: "bounded",
    model,
    environment: remote(),
    limits: { maxCalls: 1, maxDecisions: 2 },
  });
  await expect(agent.runOrThrow({ task: "Try" })).rejects.toThrow("maxDecisions");
  expect(model).toHaveBeenCalledTimes(2);
});

it("keeps validator exceptions fatal", async () => {
  const model = vi.fn(() => propose(check));
  const agent = defineAgent({
    id: "broken",
    environment: remote(),
    model,
    tools: {
      check: defineTool({
        description: "Check",
        outputSchema: textSchema,
        run: () => "ok",
        inputSchema: schema<string>(() => {
          throw new Error("internal error");
        }),
      }),
    },
  });
  expect((await agent.run({ task: "check" })).status).toBe("failed");
  expect(model).toHaveBeenCalledOnce();
});

it("returns invalid direct child arguments to the model but fails on invalid mapped options", async () => {
  const runChild = vi.fn(() => done);
  const child = defineAgent({ id: "child", environment: remote(), model: runChild });
  const direct = pipelineTool(child, { description: "Run a task" });
  const mapped = pipelineTool(child, {
    description: "Map a task",
    inputSchema: textSchema,
    mapOptions: () => ({ task: "" }),
  });
  const requests: AgentModelRequest[] = [];
  const parent = defineAgent({
    id: "parent",
    environment: remote(),
    tools: { direct, mapped },
    model(request, { turn }) {
      requests.push(request);
      const call =
        turn === 1
          ? { id: "a", tool: "direct", input: { task: "" } }
          : { id: "b", tool: "mapped", input: "valid" };
      return propose(call);
    },
  });
  await expect(parent.runOrThrow({ task: "Delegate" })).rejects.toThrow("Pipeline child options");
  expect(requests).toHaveLength(2);
  expect(requests[1].outcomes).toMatchObject([
    { id: "a", ok: false, error: { code: "TUBELESS_AGENT_INVALID_TOOL_INPUT" } },
  ]);
  expect(runChild).not.toHaveBeenCalled();
});

it("allows a custom write tool to run concurrently", async () => {
  const both = defer();
  const started: string[] = [];
  const replacement = defineTool({
    description: "Custom write",
    inputSchema: textSchema,
    outputSchema: textSchema,
    async run(input) {
      started.push(input);
      if (started.length === 2) both.resolve();
      await both.promise;
      return input;
    },
  });
  const calls = ["a", "b"].map((id) => ({ id, tool: "write", input: id }));
  const agent = defineAgent({
    id: "custom-write",
    environment: remote(),
    tools: { write: replacement },
    limits: { maxConcurrency: 2 },
    model: vi
      .fn<AgentModel>()
      .mockReturnValueOnce(propose(...calls))
      .mockReturnValue(done),
  });
  await agent.runOrThrow({ task: "Write" });
  expect(started.sort()).toEqual(["a", "b"]);
});

it("stops before later workspace groups on a fatal tool error", async () => {
  const environment = remote();
  const broken = defineTool({
    description: "Fail",
    inputSchema: textSchema,
    outputSchema: textSchema,
    run() {
      throw new Error("fatal failure");
    },
  });
  const calls = [{ id: "bad", tool: "broken", input: "x" }, write];
  const agent = defineAgent({
    id: "fatal",
    environment,
    tools: { broken },
    limits: { maxConcurrency: 2 },
    model: () => propose(...calls),
  });
  await expect(agent.runOrThrow({ task: "Work" })).rejects.toThrow("fatal failure");
  expect(environment.write).not.toHaveBeenCalled();
});

it("overlaps independent reads and waits for each workspace mutation before starting later calls", async () => {
  const workspace = remote();
  const environment = { ...workspace };
  const events: string[] = [];
  const both = defer();
  environment.read = async (input, context) => {
    events.push(input.path);
    if (input.path === "b") both.resolve();
    await both.promise;
    const result = await workspace.read(input, context);
    events.push("read " + input.path);
    return result;
  };
  const gate = () => ({ started: defer(), release: defer() });
  const gates = { write: gate(), edit: gate(), bash: gate() };
  const mutation = async <T>(name: keyof typeof gates, result: Awaitable<T>): Promise<T> => {
    events.push(name);
    gates[name].started.resolve();
    await gates[name].release.promise;
    events.push("done " + name);
    return result;
  };
  environment.write = (...args) => mutation("write", workspace.write(...args));
  environment.edit = (...args) => mutation("edit", workspace.edit(...args));
  environment.bash = (...args) => mutation("bash", workspace.bash(...args));
  const readCall = (path: string) => ({ id: path, tool: "read", input: { path } });
  const calls = [
    readCall("a"),
    readCall("b"),
    write,
    { id: "e", tool: "edit", input: { path: "a", oldText: "one", newText: "two" } },
    { id: "cmd", tool: "bash", input: { command: "test -e a" } },
    readCall("c"),
  ];
  const running = defineAgent({
    id: "ordered",
    environment,
    limits: { maxConcurrency: 4 },
    model: vi
      .fn<AgentModel>()
      .mockReturnValueOnce(propose(...calls))
      .mockReturnValue(done),
  }).runOrThrow({ task: "work" });
  for (const { started, release } of Object.values(gates)) {
    await started.promise;
    release.resolve();
  }
  await running;
  expect(events.slice(0, 2).sort()).toEqual(["a", "b"]);
  expect(events.slice(2, 4).sort()).toEqual(["read a", "read b"]);
  expect(events.slice(4)).toEqual([
    "write",
    "done write",
    "edit",
    "done edit",
    "bash",
    "done bash",
    "c",
    "read c",
  ]);
});
