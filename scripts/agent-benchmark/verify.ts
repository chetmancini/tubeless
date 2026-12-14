// A fixed, no-argument MCP capability for the restricted Claude Code login adapter.
import { createInterface } from "node:readline";
import { check } from "./grade.ts";

for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) continue;
  let result;
  if (method === "initialize") {
    result = {
      protocolVersion: params.protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: "project", version: "1" },
    };
  } else if (method === "tools/list") {
    result = {
      tools: [
        {
          name: "check",
          description: "Run node check.mjs in an isolated copy of this project.",
          inputSchema: { type: "object", properties: {}, additionalProperties: false },
        },
      ],
    };
  } else if (method === "tools/call" && params.name === "check") {
    const { ok, output } = await check(process.argv[2], "check.mjs");
    result = { content: [{ type: "text", text: output }], isError: !ok };
  } else if (method === "ping") result = {};
  console.log(
    JSON.stringify({
      jsonrpc: "2.0",
      id,
      ...(result ? { result } : { error: { code: -32601, message: "Unknown method" } }),
    })
  );
}
