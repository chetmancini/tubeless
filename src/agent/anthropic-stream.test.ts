import { describe, expect, it } from "vitest";
import { readAnthropicStream } from "./anthropic-stream.js";

describe("readAnthropicStream", () => {
  it("treats empty tool-input deltas as an empty argument object", async () => {
    const events = [
      JSON.stringify({
        type: "message_start",
        message: { type: "message", role: "assistant", content: [], usage: {} },
      }),
      JSON.stringify({
        type: "content_block_start",
        index: 0,
        content_block: { type: "tool_use", id: "call", name: "noargs", input: {} },
      }),
      JSON.stringify({
        type: "content_block_delta",
        index: 0,
        delta: { type: "input_json_delta", partial_json: "" },
      }),
      JSON.stringify({
        type: "content_block_delta",
        index: 0,
        delta: { type: "input_json_delta", partial_json: "" },
      }),
      JSON.stringify({ type: "content_block_stop", index: 0 }),
      JSON.stringify({ type: "message_delta", delta: { stop_reason: "tool_use" }, usage: {} }),
      JSON.stringify({ type: "message_stop" }),
    ];
    const message = await readAnthropicStream(
      (async function* () {
        yield* events;
      })(),
      async () => {}
    );
    expect(message.content).toEqual([{ type: "tool_use", id: "call", name: "noargs", input: {} }]);
  });
});
