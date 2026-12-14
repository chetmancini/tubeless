export const models = { openai: "gpt-5.4-mini", anthropic: "claude-sonnet-4-6" };
export type Provider = keyof typeof models;
export const harnesses = {
  openai: ["tubeless", "pi", "codex"],
  anthropic: ["tubeless", "pi", "claude"],
};

export interface RequestFrame {
  id: number;
  path: string;
  body: string;
  beta?: string;
}

type Tool = { type?: string; tools?: Tool[] };
function localTool(tool: Tool): boolean {
  if (tool.type === "namespace") return Array.isArray(tool.tools) && tool.tools.every(localTool);
  return tool.type === undefined || tool.type === "function" || tool.type === "custom";
}

// Never forward arbitrary URLs, authorization, hosted tools or different models.
export function inference(frame: RequestFrame, provider: Provider, model: string, key: string) {
  const openai = provider === "openai";
  const path = openai ? "/v1/responses" : "/v1/messages";
  const body = JSON.parse(frame.body);
  if (
    frame.path !== path ||
    body.model !== model ||
    (body.tools && !body.tools.every(localTool)) ||
    body.mcp_servers ||
    body.background ||
    body.prompt ||
    body.conversation ||
    body.previous_response_id ||
    body.container
  )
    throw new Error("Unexpected inference request");
  const headers = new Headers({ "content-type": "application/json" });
  if (openai) {
    body.store = false;
    headers.set("authorization", "Bearer " + key);
  } else {
    headers.set("x-api-key", key);
    headers.set("anthropic-version", "2023-06-01");
    if (frame.beta) headers.set("anthropic-beta", frame.beta);
  }
  return new Request((openai ? "https://api.openai.com" : "https://api.anthropic.com") + path, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    redirect: "error",
  });
}

export function usage(text: string, provider: Provider) {
  const events = text.trimStart().startsWith("{")
    ? [JSON.parse(text)]
    : text
        .split(/\r?\n/)
        .filter((line) => line.startsWith("data: ") && line !== "data: [DONE]")
        .map((line) => JSON.parse(line.slice(6)));
  if (provider === "openai") {
    const result = events.find((e) => e.type === "response.completed")?.response ?? events[0];
    if (
      !Number.isSafeInteger(result?.usage?.input_tokens) ||
      !Number.isSafeInteger(result?.usage?.output_tokens)
    )
      return null;
    return {
      input: result.usage.input_tokens,
      output: result.usage.output_tokens,
      cached: result.usage.input_tokens_details?.cached_tokens ?? 0,
      calls: result.output.filter(
        (item: { type: string; name: string }) =>
          ["function_call", "custom_tool_call", "local_shell_call"].includes(item.type) &&
          item.name !== "_finish"
      ).length,
    };
  }
  const message = events.find((e) => e.type === "message_start")?.message ?? events[0];
  const counters = { ...message?.usage, ...events.find((e) => e.type === "message_delta")?.usage };
  if (!Number.isSafeInteger(counters.input_tokens) || !Number.isSafeInteger(counters.output_tokens))
    return null;
  const cached = counters.cache_read_input_tokens ?? 0;
  return {
    input: counters.input_tokens + cached + (counters.cache_creation_input_tokens ?? 0),
    output: counters.output_tokens,
    cached,
    calls: (message.content ?? [])
      .concat(events.map((e) => e.content_block).filter(Boolean))
      .filter(
        (item: { type: string; name: string }) =>
          item.type === "tool_use" && item.name !== "_finish"
      ).length,
  };
}
