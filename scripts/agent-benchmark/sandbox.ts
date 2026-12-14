import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import { inference, usage, type Provider, type RequestFrame } from "./provider.ts";

const execute = promisify(execFile);
export const image = "tubeless-agent-benchmark:local";
export const isolation = [
  "--rm",
  "--network",
  "none",
  "--cap-drop=ALL",
  "--security-opt=no-new-privileges",
  "--pids-limit=128",
  "--memory=2g",
  "--cpus=2",
  "--user",
  String(process.getuid?.() || 1000),
];
export type Trial = {
  harness: string;
  provider: Provider;
  model: string;
  task: string;
  cwd: string;
  timeoutMs: number;
};

export async function runAgent(trial: Trial, key: string, transport: typeof fetch = fetch) {
  const { provider, harness, model, task, cwd, timeoutMs } = trial;
  const name = "tubeless-eval-" + randomUUID();
  const started = performance.now();
  const child = spawn("docker", [
    "run",
    "-i",
    "--name",
    name,
    ...isolation,
    "--tmpfs",
    "/home/node:mode=1777",
    "-e",
    "HOME=/home/node",
    "-v",
    cwd + ":/work",
    "-v",
    resolve("dist") + ":/app/dist:ro",
    "-v",
    resolve("package.json") + ":/app/package.json:ro",
    "-v",
    resolve("scripts/agent-benchmark/guest.ts") + ":/app/guest.ts:ro",
    image,
    "node",
    "/app/guest.ts",
    harness,
    provider,
    model,
    task,
  ]);
  const controller = new AbortController();
  const { signal } = controller;
  const counters = { input: 0, output: 0, cached: 0, calls: 0 };
  let requests = 0;
  let measured = 0;
  const receipts = new Set<string>();
  let complete = false;
  let failure: string | undefined;
  let cleanup: Promise<unknown> | undefined;
  function stop(reason: string) {
    if (signal.aborted) return;
    failure = reason;
    controller.abort();
    child.kill("SIGKILL");
    cleanup = execute("docker", ["rm", "-f", name], { timeout: 10000 }).catch(() => undefined);
  }
  const timer = setTimeout(() => stop("timeout"), timeoutMs);
  const cancel = () => stop("interrupted");
  process.once("SIGINT", cancel);
  process.once("SIGTERM", cancel);
  const send = (value: object) => child.stdin.write(JSON.stringify(value) + "\n");
  async function forward(frame: RequestFrame) {
    const { id } = frame;
    if (requests >= 40) return stop("request-limit");
    requests++;
    const request = inference(frame, provider, model, key);
    for (const match of frame.body.matchAll(/verified-([a-f0-9]{64})/g)) receipts.add(match[1]);
    const response = await transport(request, { signal });
    if (!response.ok || !response.body) return stop("provider-" + response.status);
    send({ id, status: response.status, type: response.headers.get("content-type") });
    const chunks: Buffer[] = [];
    for await (const bytes of response.body) {
      const chunk = Buffer.from(bytes);
      chunks.push(chunk);
      send({ id, chunk: chunk.toString("base64") });
    }
    const tokens = usage(Buffer.concat(chunks).toString(), provider);
    if (tokens) {
      measured++;
      for (const field of Object.keys(counters) as (keyof typeof counters)[])
        counters[field] += tokens[field];
    }
    send({ id, end: true });
  }
  child.stdin.on("error", () => stop("transport"));
  child.stderr.resume();
  createInterface({ input: child.stdout }).on("line", (line) => {
    if (signal.aborted) return;
    try {
      const frame = JSON.parse(line);
      if ("complete" in frame) complete = frame.complete === true;
      else void forward(frame).catch(() => stop("transport"));
    } catch {
      stop("transport");
    }
  });
  try {
    const exit = await new Promise<number | null>((done, reject) => {
      child.once("error", reject);
      child.once("close", done);
    });
    await cleanup;
    return {
      receipts,
      durationMs: Math.round(performance.now() - started),
      requests,
      usage: measured === requests && requests > 0 ? counters : null,
      failure: failure ?? (exit === 0 && complete && requests > 0 ? null : "harness"),
    };
  } finally {
    clearTimeout(timer);
    controller.abort();
    process.off("SIGINT", cancel);
    process.off("SIGTERM", cancel);
  }
}
