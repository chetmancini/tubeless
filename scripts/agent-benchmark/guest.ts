// Only this file, the public package build and the task workspace enter the agent container.
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer, type ServerResponse } from "node:http";
import { createInterface } from "node:readline";
import { defineAgent } from "tubeless/agent";
import { openaiModel } from "tubeless/agent/openai";
import { anthropicModel } from "tubeless/agent/anthropic";

const [harness, provider, model, task] = process.argv.slice(2);
const origin = "http://127.0.0.1:8080";
const baseUrl = provider === "openai" ? origin + "/v1" : origin;
const send = (data: object) => process.stdout.write(JSON.stringify(data) + "\n");

// Docker has no external network. Only inference requests leave via the parent's stdio.
let sequence = 0;
const pending = new Map<number, ServerResponse>();
const proxy = createServer(async (request, response) => {
  const path = request.url?.split("?")[0];
  if (request.method !== "POST" || !["/v1/responses", "/v1/messages"].includes(path ?? "")) {
    response.writeHead(404).end();
    return;
  }
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk);
  const id = ++sequence;
  pending.set(id, response);
  response.on("close", () => pending.delete(id));
  send({
    id,
    path,
    body: Buffer.concat(chunks).toString(),
    beta: request.headers["anthropic-beta"],
  });
});
createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, status, type, chunk, end } = JSON.parse(line);
  const response = pending.get(id);
  if (!response) return;
  if (status) response.writeHead(status, { "content-type": type });
  if (chunk) response.write(Buffer.from(chunk, "base64"));
  if (end) response.end();
});

async function run() {
  if (harness === "tubeless") {
    const options = { baseUrl, model, apiKey: "local", reasoningEffort: "low" } as const;
    const agent = defineAgent({
      id: "benchmark",
      model: provider === "openai" ? openaiModel(options) : anthropicModel(options),
      limits: { maxTurns: 40, maxCalls: 100, maxDecisions: 40, maxConcurrency: 4 },
    });
    await agent.runOrThrow({ task }, undefined, { log: { log() {}, warn() {}, error() {} } });
    return true;
  }
  let args: string[];
  if (harness === "pi") {
    await mkdir("/tmp/pi", { recursive: true });
    await writeFile(
      "/tmp/pi/models.json",
      JSON.stringify({ providers: { [provider]: { baseUrl } } })
    );
    args = [
      "--offline",
      "--no-session",
      "--no-extensions",
      "--no-skills",
      "--no-mcp",
      "--no-approve",
      "--provider",
      provider,
      "--model",
      model,
      "--thinking",
      "low",
      "--mode",
      "json",
      "-p",
      task,
    ];
  } else if (harness === "codex") {
    // The outer container is already disposable, unprivileged and network-isolated.
    args = [
      "exec",
      "--json",
      "--ephemeral",
      "--skip-git-repo-check",
      "--ignore-user-config",
      "-c",
      'web_search="disabled"',
      "--sandbox",
      "danger-full-access",
      "-m",
      model,
      "-c",
      'model_reasoning_effort="low"',
      "-c",
      'model_provider="benchmark"',
      "-c",
      'model_providers.benchmark={name="benchmark",base_url="' +
        baseUrl +
        '",wire_api="responses",env_key="OPENAI_API_KEY"}',
      task,
    ];
  } else if (harness === "claude") {
    args = [
      "--bare",
      "--strict-mcp-config",
      "--no-session-persistence",
      "--output-format",
      "json",
      "--model",
      model,
      "--effort",
      "low",
      "--tools",
      "Read,Write,Edit,Glob,Grep,Bash",
      "--allowedTools",
      "Read,Write,Edit,Glob,Grep,Bash",
      "-p",
      task,
    ];
  } else throw new Error("Unknown adapter");
  const child = spawn(harness, args, {
    stdio: ["ignore", "pipe", "inherit"],
    env: {
      ...process.env,
      PI_CODING_AGENT_DIR: "/tmp/pi",
      OPENAI_API_KEY: "local",
      ANTHROPIC_BASE_URL: origin,
      ANTHROPIC_API_KEY: "local",
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    },
  });
  let complete = false;
  createInterface({ input: child.stdout }).on("line", (line) => {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      return;
    }
    if (harness === "codex") complete ||= event.type === "turn.completed";
    if (harness === "claude")
      complete ||= event.type === "result" && event.subtype === "success" && !event.is_error;
    if (harness === "pi" && event.type === "agent_end") {
      const last = event.messages.at(-1);
      complete = last?.role === "assistant" && last.stopReason === "stop";
    }
  });
  return new Promise<boolean>((resolve) => {
    child.on("close", (code) => resolve(code === 0 && complete));
  });
}

await new Promise<void>((resolve) => proxy.listen(8080, "127.0.0.1", resolve));
try {
  send({ complete: await run() });
} finally {
  proxy.closeAllConnections();
  proxy.close();
  process.stdin.destroy();
}
