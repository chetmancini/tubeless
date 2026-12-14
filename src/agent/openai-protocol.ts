import { providerCallInput, providerDecision, type ProviderCall } from "./provider-tools.js";
import { record, strictParameter } from "./provider-schema.js";

export function outputItems(body: unknown): Record<string, unknown>[] {
  if (!record(body) || !Array.isArray(body.output) || !body.output.every(record))
    throw new Error("OpenAI returned invalid output items");
  return body.output;
}

/** A new prompt cannot supply missing outputs from an earlier tool batch. */
export function checkOpenAIHistory(history: readonly Record<string, unknown>[]) {
  const pending = new Set<string>();
  for (const item of history) {
    if (item.type !== "function_call" && item.type !== "function_call_output") continue;
    if (typeof item.call_id !== "string" || !item.call_id.trim())
      throw new Error("Invalid OpenAI conversation call ID");
    if (item.type === "function_call") pending.add(item.call_id);
    else pending.delete(item.call_id);
  }
  if (pending.size) throw new Error("OpenAI conversation has unfinished tool calls");
}

export function openaiDecision(output: readonly Record<string, unknown>[]) {
  const calls: ProviderCall[] = [];
  for (const item of output) {
    if (item.type === "reasoning") continue;
    if (item.type === "message") {
      if (
        !Array.isArray(item.content) ||
        item.content.some((part: unknown) => !record(part) || part.type !== "output_text")
      )
        throw new Error("OpenAI refused the request or returned invalid message content");
      continue;
    }
    if (
      item.type !== "function_call" ||
      typeof item.call_id !== "string" ||
      typeof item.name !== "string" ||
      typeof item.arguments !== "string"
    )
      throw new Error("Invalid OpenAI function call");
    let args: unknown;
    try {
      args = JSON.parse(item.arguments);
    } catch {
      throw new Error("OpenAI function arguments must be JSON");
    }
    calls.push({
      id: item.call_id,
      tool: item.name,
      input: providerCallInput("OpenAI function", item.name, args),
    });
  }
  const decision = providerDecision("OpenAI", calls);
  if (!decision) throw new Error("OpenAI returned no function calls");
  return decision;
}

export function parameter(name: string, schema: Readonly<Record<string, unknown>>, label = name) {
  return strictParameter(name, schema, label, {
    provider: "OpenAI",
    closedObjects: true,
    requireEveryProperty: true,
  });
}
