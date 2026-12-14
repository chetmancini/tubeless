import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { promisify } from "node:util";
import type { Trial } from "./sandbox.ts";

const execute = promisify(execFile);

// Use the CLI's own login. Never read its credentials or give the host agent a shell.
export async function runLogin({ task, model, cwd, timeoutMs }: Trial) {
  const mcp = JSON.stringify({
    mcpServers: {
      project: {
        command: process.execPath,
        args: [resolve("scripts/agent-benchmark/verify.ts"), cwd],
      },
    },
  });
  const receipts = new Set<string>();
  const start = performance.now();
  const args = [
    "-p",
    "--restricted",
    "--permission-mode",
    "acceptEdits",
    "--strict-mcp-config",
    "--no-session-persistence",
    "--model",
    model,
    "--effort",
    "low",
    "--max-turns",
    "40",
    "--output-format",
    "stream-json",
    "--verbose",
    "--mcp-config",
    mcp,
    "--tools",
    "Read,Edit,Write,Glob,Grep",
    "--allowedTools",
    "mcp__project__check",
    "--",
    task + " Use the project check tool to run node check.mjs.",
  ];
  try {
    const pending = execute("claude", args, {
      cwd,
      env: {
        HOME: process.env.HOME,
        PATH: process.env.PATH,
        USER: process.env.USER,
        LOGNAME: process.env.LOGNAME,
        TMPDIR: process.env.TMPDIR,
        SHELL: process.env.SHELL,
      },
      timeout: timeoutMs,
      killSignal: "SIGKILL",
      maxBuffer: 8 * 1024 * 1024,
    });
    pending.child.stdin?.end();
    const { stdout } = await pending;
    let calls = 0;
    const events = stdout
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    for (const event of events) {
      if (event.type === "assistant")
        calls += event.message.content.filter(
          (part: { type: string }) => part.type === "tool_use"
        ).length;
      if (event.type === "user")
        for (const match of JSON.stringify(event.message.content).matchAll(
          /verified-([a-f0-9]{64})/g
        ))
          receipts.add(match[1]);
    }
    const result = events.at(-1);
    const tokens = result.usage;
    const complete =
      result.type === "result" &&
      result.subtype === "success" &&
      !result.is_error &&
      Object.hasOwn(result.modelUsage, model);
    return {
      durationMs: Math.round(performance.now() - start),
      requests: null,
      receipts,
      failure: complete ? null : "harness",
      usage: {
        input:
          tokens.input_tokens + tokens.cache_read_input_tokens + tokens.cache_creation_input_tokens,
        output: tokens.output_tokens,
        cached: tokens.cache_read_input_tokens,
        calls,
      },
    };
  } catch (error) {
    return {
      durationMs: Math.round(performance.now() - start),
      requests: null,
      receipts,
      usage: null,
      failure: error instanceof Error && "killed" in error && error.killed ? "timeout" : "harness",
    };
  }
}
