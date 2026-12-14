// Exercise the pinned clients and the full transport offline. These are protocol tests,
// never examples of model performance.
import assert from "node:assert/strict";
import { runAgent } from "./sandbox.ts";
import { harnesses, models } from "./provider.ts";
import { tasks, type Task, workspace } from "./tasks.ts";
import { grade } from "./grade.ts";

function stream(events: { type: string; [key: string]: unknown }[]) {
  return new Response(
    events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""),
    { headers: { "content-type": "text/event-stream" } }
  );
}

const counts = { input_tokens: 150, output_tokens: 10 };
const result = { answer: "OK" };

function anthropic(streaming: boolean) {
  const message = {
    type: "message",
    id: "msg_test",
    model: models.anthropic,
    role: "assistant",
    usage: counts,
  };
  if (!streaming)
    return Response.json({
      ...message,
      stop_reason: "tool_use",
      content: [{ type: "tool_use", id: "toolu_test", name: "_finish", input: { result } }],
    });
  return stream([
    {
      type: "message_start",
      message: { ...message, content: [], stop_reason: null, stop_sequence: null },
    },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "OK" } },
    { type: "content_block_stop", index: 0 },
    {
      type: "message_delta",
      delta: { stop_reason: "end_turn", stop_sequence: null },
      usage: { output_tokens: 10 },
    },
    { type: "message_stop" },
  ]);
}

function openai(streaming: boolean) {
  const response = {
    id: "resp_test",
    object: "response",
    status: "completed",
    model: models.openai,
    usage: { ...counts, total_tokens: 160 },
  };
  if (!streaming)
    return Response.json({
      ...response,
      output: [
        {
          type: "function_call",
          name: "_finish",
          call_id: "call_1",
          arguments: JSON.stringify({ result }),
        },
      ],
    });
  const part = { type: "output_text", text: "OK", annotations: [] };
  const item = {
    type: "message",
    role: "assistant",
    id: "msg_test",
    status: "completed",
    content: [part],
  };
  const position = { item_id: item.id, output_index: 0, content_index: 0 };
  return stream([
    { type: "response.created", response: { ...response, output: [], status: "in_progress" } },
    {
      type: "response.output_item.added",
      output_index: 0,
      item: { ...item, status: "in_progress", content: [] },
    },
    { type: "response.content_part.added", ...position, part: { ...part, text: "" } },
    { type: "response.output_text.delta", ...position, delta: "OK" },
    { type: "response.output_text.done", ...position, text: "OK" },
    { type: "response.content_part.done", ...position, part },
    { type: "response.output_item.done", output_index: 0, item },
    { type: "response.completed", response: { ...response, output: [item] } },
  ]);
}

for (const provider of ["openai", "anthropic"] as const) {
  for (const harness of harnesses[provider]) {
    const { work } = await workspace("queue");
    try {
      const trial = {
        harness,
        provider,
        model: models[provider],
        task: "Reply OK.",
        cwd: work.cwd,
        timeoutMs: 15000,
      };
      const observation = await runAgent(trial, "local", async (request) => {
        assert(request instanceof Request);
        const body = await request.json();
        return provider === "openai" ? openai(body.stream) : anthropic(body.stream);
      });
      assert.equal(
        observation.failure,
        null,
        `${provider} ${harness} failed: ${observation.failure}`
      );
      assert.equal(observation.requests, 1);
      assert.deepEqual(observation.usage, { input: 150, output: 10, cached: 0, calls: 0 });
      console.log("OK", provider, harness);
    } finally {
      await work.close();
    }
  }
}
for (const id of Object.keys(tasks) as Task[]) {
  const { work, spec } = await workspace(id);
  try {
    assert.deepEqual(await grade(work.cwd, spec, new Set()), {
      scope: true,
      verified: false,
      visible: false,
      hidden: false,
    });
    console.log("Baseline rejected", id);
  } finally {
    await work.close();
  }
}

const { work } = await workspace("ledger");
try {
  const trial = {
    harness: "tubeless",
    provider: "openai",
    model: models.openai,
    task: "Reply OK.",
    cwd: work.cwd,
    timeoutMs: 15000,
  } as const;
  const denied = await runAgent(
    trial,
    "local",
    async () => new Response("private error", { status: 401 })
  );
  assert.equal(denied.failure, "provider-401");
  assert.equal(denied.usage, null);
  const timedOut = await runAgent(
    { ...trial, timeoutMs: 2000 },
    "local",
    (_, options) =>
      new Promise<Response>((_, reject) => {
        options?.signal?.addEventListener("abort", () => reject(new Error("timeout")), {
          once: true,
        });
      })
  );
  assert.equal(timedOut.failure, "timeout");
  console.log("Provider failure and timeout recorded");
} finally {
  await work.close();
}
