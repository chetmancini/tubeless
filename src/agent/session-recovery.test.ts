import { afterEach, expect, it, vi } from "vitest";
import { createAgentSession, defineAgent, type AgentModel } from "./agent.js";
import { anthropicModel } from "./anthropic.js";
import { openaiModel } from "./openai.js";
import { remote } from "./environment.test-support.js";

afterEach(() => vi.unstubAllGlobals());

function chat(model: AgentModel) {
  return defineAgent({ id: "chat", projectContext: false, environment: remote(), model });
}

it.each([
  { name: "OpenAI", model: openaiModel },
  { name: "Anthropic", model: anthropicModel },
])("rejects an empty restored $name history before sending the prompt", async ({ model }) => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  const session = createAgentSession(chat(model({ apiKey: "fixture" })), { conversation: [] });
  await expect(session.runOrThrow({ task: "next" })).rejects.toThrow("Cannot resume an empty");
  expect(fetcher).not.toHaveBeenCalled();
});

async function resume(model: AgentModel, proposal: object, finish: object) {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(proposal))
    .mockResolvedValueOnce(Response.json(finish))
    .mockResolvedValueOnce(Response.json(finish));
  vi.stubGlobal("fetch", fetcher);
  const agent = chat(model);
  const first = createAgentSession(agent);
  await first.runOrThrow({ task: "Read" });
  const resumed = createAgentSession(agent, { conversation: first.conversation });
  await resumed.runOrThrow({ task: "Continue" });
  expect(fetcher).toHaveBeenCalledTimes(3);
  const body = (index: number) => JSON.parse(String(fetcher.mock.calls[index][1]?.body));
  return { corrected: body(1), next: body(2) };
}

it("keeps ordered OpenAI errors and closes the finish call exactly once on resume", async () => {
  const call = { type: "function_call", status: "completed", arguments: '{"input":{}}' };
  const finish = {
    ...call,
    call_id: "finish",
    name: "_finish",
    arguments: '{"result":{"answer":"Done."}}',
  };
  const { corrected, next } = await resume(
    openaiModel({ apiKey: "fixture" }),
    {
      status: "completed",
      output: [
        { ...call, call_id: "first", name: "list" },
        { ...call, call_id: "other", name: "not_registered" },
      ],
    },
    { status: "completed", output: [finish] }
  );
  expect(corrected.input.slice(-2)).toMatchObject([
    {
      type: "function_call_output",
      call_id: "first",
      output: expect.stringContaining("TUBELESS_AGENT_BATCH_REJECTED"),
    },
    {
      type: "function_call_output",
      call_id: "other",
      output: expect.stringContaining("TUBELESS_AGENT_UNKNOWN_TOOL"),
    },
  ]);
  expect(next.input).toEqual([
    ...corrected.input,
    finish,
    { type: "function_call_output", call_id: "finish", output: '{"answer":"Done."}' },
    { role: "user", content: "Continue" },
  ]);
});

it("keeps ordered Anthropic errors and closes the finish use exactly once on resume", async () => {
  const message = { type: "message", role: "assistant", stop_reason: "tool_use" };
  const finish = {
    type: "tool_use",
    id: "last",
    name: "_finish",
    input: { result: { answer: "Done." } },
  };
  const { corrected, next } = await resume(
    anthropicModel({ apiKey: "fixture" }),
    {
      ...message,
      content: [
        { type: "tool_use", id: "first", name: "list", input: { input: {} } },
        {
          type: "tool_use",
          id: "other",
          name: "read",
          input: { input: { path: "a", maxLines: 2003 } },
        },
      ],
    },
    { ...message, content: [finish] }
  );
  expect(corrected.messages[2].content).toMatchObject([
    {
      type: "tool_result",
      tool_use_id: "first",
      is_error: true,
      content: expect.stringContaining("TUBELESS_AGENT_BATCH_REJECTED"),
    },
    {
      type: "tool_result",
      tool_use_id: "other",
      is_error: true,
      content: expect.stringContaining("maxLines exceeds 2000 by 3"),
    },
  ]);
  expect(next.messages).toMatchObject([
    ...corrected.messages,
    { role: "assistant", content: [finish] },
    {
      role: "user",
      content: [
        { type: "tool_result", tool_use_id: "last" },
        { type: "text", text: "Continue" },
      ],
    },
  ]);
});
