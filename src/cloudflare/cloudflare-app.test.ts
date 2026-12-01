import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  Miniflare,
  NoOpLog,
  Response as MiniflareResponse,
  type WorkerOptions,
  type WorkerdStructuredLog,
} from "miniflare";
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFailed, vi } from "vitest";
import { manifestModules } from "./cloudflare-workerd.test-support.js";

const AUD = "a".repeat(64);
const ISSUER = "https://test.cloudflareaccess.com";

const WORKER = String.raw`
import { env } from "cloudflare:workers";
import { createSteps, definePipeline } from "./core/pipeline.js";
import { defineProject } from "./project/project.js";
import { createCloudflareApp } from "./cloudflare/cloudflare.js";
import { createR2CacheStore, jsonCacheCodec } from "./cloudflare/cloudflare-cache.js";
import { defineAgentLoop } from "./agent/agent.js";
import { createCloudflareAgentTranscriptWriter } from "./cloudflare/cloudflare-transcript.js";
let bucket;
const bindCacheBucket = (value) => { bucket = value; };
const r2Cache = { store: createR2CacheStore(() => { if (!bucket) throw new Error("Bind the R2 cache bucket in cloudflare/worker.ts before running cached steps."); return bucket; }), codec: jsonCacheCodec };
const schema = (validate, input) => ({ "~standard": { vendor: "test", version: 1, validate, jsonSchema: { input: () => input } } });
const nameInput = { type: "object", properties: { name: { type: "string" } }, required: ["name"] };
const emptyInput = { type: "object", properties: {} };
const transcript = createCloudflareAgentTranscriptWriter(() => env.TUBELESS_STUDIO.getByName("default"));
const agent = (id, capture) => defineAgentLoop({
  id, inputSchema: schema(value => ({ value: value ?? {} }), emptyInput),
  resultSchema: schema(value => ({ value }), { type: "string" }),
  defaultTools: [], tools: {}, initialState: () => 0, reduce: () => 0,
  decide: () => ({ kind: "finish", result: "private-answer" }),
  ...(capture ? { transcript: { ...transcript, redact: event => event.kind === "decision" ? { ...event, decision: { kind: "finish", result: "[redacted]" } } : event } } : {}),
});
const greetSteps = createSteps(schema((v) => typeof v?.name === "string" && v.name.length >= 3 ? { value: v } : { issues: [{ message: "Expected at least 3 characters", path: ["name"] }] }, nameInput));
const greet = greetSteps.step("greet", { run: (_i, c) => { c.log.log("hello " + c.options.name); return "hi " + c.options.name; } });
const slowSteps = createSteps(schema((v) => ({ value: v ?? {} }), emptyInput));
const wait = slowSteps.step("wait", { run: (_i, c) => new Promise((resolve, reject) => { const t = setTimeout(resolve, 20000, "done"); c.signal.addEventListener("abort", () => { clearTimeout(t); reject(c.signal.reason); }, { once: true }); }) });
const cachedSteps = createSteps(schema((v) => ({ value: v ?? {} }), emptyInput));
const cached = cachedSteps.step("cached", { cache: { version: "v1" }, run: () => ({ ok: true }) });
const r2Cached = cachedSteps.step("r2-cached", { cache: { version: "v1", ...r2Cache }, run: () => ({ rows: [1, 2, 3] }) });
const nestedAgent = slowSteps.fromPipeline("nested-agent", { pipeline: agent("nested-captured-agent", true) });
const app = createCloudflareApp(defineProject("worker-test", [
  definePipeline({ id: "greeting", name: "Greeting", steps: [greet], finalize: greet }),
  definePipeline({ id: "trace-timeout", steps: [greet], finalize: greet }),
  definePipeline({ id: "slow", steps: [wait], finalize: wait }),
  definePipeline({ id: "cached", steps: [cached], finalize: cached }),
  definePipeline({ id: "r2-cached", steps: [r2Cached], finalize: r2Cached }),
  agent("captured-agent", true),
  agent("uncaptured-agent", false),
  definePipeline({ id: "agent-parent", steps: [nestedAgent] }),
], { tracing: {
  exporters: () => [{ export(event) { if (event.name === "pipeline.completed") console.log("project-export:" + event.runId); } }],
} }), { deploymentId: "worker-test-v1", tracing: {
  exporters: ({ env, pipelineId, launchId }) => {
    const events = [];
    return [
      ...(pipelineId === "trace-timeout" ? [{ export: () => new Promise(() => {}) }] : []),
      { export() { throw new Error("optional app destination unavailable"); } },
      {
        export(event) { events.push(event); },
        async flush() {
          const completed = events.findLast(event => event.name === "pipeline.completed");
          if (completed) await env.TUBELESS_BUCKET.put("traces/" + completed.runId, JSON.stringify({ pipelineId, launchId, audience: env.ACCESS_AUD, events }));
        },
      },
    ];
  },
} });
bindCacheBucket(env.TUBELESS_BUCKET);
export default app.worker;
export const { TubelessStudio, TubelessRun } = app.durableObjects;
`;

const OPEN_WORKER = String.raw`
import { createSteps, definePipeline } from "./core/pipeline.js";
import { defineProject } from "./project/project.js";
import { createCloudflareApp } from "./cloudflare/cloudflare.js";
const schema = { "~standard": { vendor: "test", version: 1, validate: (v) => ({ value: v ?? {} }), jsonSchema: { input: () => ({ type: "object", properties: {} }) } } };
const echo = createSteps(schema).step("echo", { run: () => "ok" });
const app = createCloudflareApp(defineProject("open-test", [definePipeline({ id: "echo", steps: [echo], finalize: echo })]));
export default app.worker;
export const { TubelessStudio, TubelessRun } = app.durableObjects;
`;

const LIMITS_WORKER = String.raw`
import { defineProject } from "./project/project.js";
import { createCloudflareApp } from "./cloudflare/cloudflare.js";
const project = defineProject("limits-test", []);
export default {
  fetch(request) {
    const maxRunDurationMs = Number(new URL(request.url).searchParams.get("ms"));
    try {
      createCloudflareApp(project, { limits: { maxRunDurationMs } });
      return new Response("accepted");
    } catch (error) {
      return new Response(error.message, { status: 400 });
    }
  },
};
`;

// dispatchFetch reaches the first worker, so it forwards each request unchanged to the named one.
const GATE_ROUTER = String.raw`
export default { fetch: (request, env) => env[request.headers.get("x-gate-target")].fetch(request) };
`;

let mf: Miniflare;
let gates: Miniflare;
let workerLogs: string[] = [];
let persist: string | undefined;
let keys: CryptoKeyPair;
let jwk: JsonWebKey;

const b64url = (bytes: Uint8Array) => {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
};
async function accessToken(claims?: Record<string, unknown>): Promise<string> {
  const encode = (value: unknown) => b64url(new TextEncoder().encode(JSON.stringify(value)));
  const head = encode({ alg: "RS256", kid: "k1" });
  const body = encode({
    iss: ISSUER,
    aud: [AUD],
    exp: Math.floor(Date.now() / 1000) + 600,
    email: "ops@example.com",
    ...claims,
  });
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    keys.privateKey,
    new TextEncoder().encode(`${head}.${body}`)
  );
  return `${head}.${body}.${b64url(new Uint8Array(signature))}`;
}

interface CallInit {
  readonly method?: string;
  readonly headers?: Record<string, string>;
  readonly body?: string;
}

async function call(path: string, init: CallInit = {}, authenticated = true) {
  const headers = { ...init.headers };
  if (authenticated) headers["cf-access-jwt-assertion"] = await accessToken();
  return mf.dispatchFetch(`http://localhost${path}`, { ...init, headers });
}
const mutation = (extra: Record<string, string>, body?: unknown): CallInit => ({
  method: "POST",
  headers: {
    origin: "http://localhost",
    ...extra,
    ...(body === undefined ? {} : { "content-type": "application/json" }),
  },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
const launch = (command: string, values: Record<string, unknown>) =>
  call(`/api/commands/${command}/runs`, mutation({ "x-tubeless-studio-launch": "1" }, { values }));

async function runStatus(runId: string, until: (status: string) => boolean): Promise<string> {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    const response = await call(`/api/runs/${encodeURIComponent(runId)}`);
    if (response.status === 200) {
      const status = ((await response.json()) as { run: { status: string } }).run.status;
      if (until(status)) return status;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Run ${runId} did not reach the expected status.`);
}

beforeAll(async () => {
  keys = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"]
  );
  jwk = { ...(await crypto.subtle.exportKey("jwk", keys.publicKey)), kid: "k1" } as JsonWebKey;
  persist = mkdtempSync(join(tmpdir(), "tubeless-workers-"));
  mf = new Miniflare({
    resourcePersistencePath: persist,
    telemetry: { enabled: false },
    log: new NoOpLog(),
    handleStructuredLogs: ({ level, message }: WorkerdStructuredLog) => {
      workerLogs.push(`[${level}] ${message}`);
    },
    workers: [
      {
        config: {
          name: "tubeless-test",
          compatibilityDate: "2026-10-01",
          compatibilityFlags: ["nodejs_compat"],
          manifest: { mainModule: "worker.js", modules: manifestModules(WORKER) },
          env: {
            TUBELESS_STUDIO: {
              type: "durable-object",
              worker: "tubeless-test",
              exportName: "TubelessStudio",
            },
            TUBELESS_RUN: {
              type: "durable-object",
              worker: "tubeless-test",
              exportName: "TubelessRun",
            },
            TUBELESS_BUCKET: { type: "r2", name: "tubeless-test" },
            ACCESS_TEAM_DOMAIN: { type: "text", value: "test.cloudflareaccess.com" },
            ACCESS_AUD: { type: "text", value: AUD },
          },
          exports: {
            TubelessStudio: { type: "durable-object", storage: "sqlite" },
            TubelessRun: { type: "durable-object", storage: "sqlite" },
          },
        },
        dev: {
          outboundService: {
            type: "fetcher",
            handler: async (request) =>
              request.url === `${ISSUER}/cdn-cgi/access/certs`
                ? MiniflareResponse.json({ keys: [jwk] })
                : new MiniflareResponse("Outbound requests are blocked in tests.", { status: 502 }),
          },
        },
      },
    ],
  });
  const gateWorker = (name: string, env: WorkerOptions["config"]["env"]): WorkerOptions => ({
    config: {
      name,
      compatibilityDate: "2026-10-01",
      compatibilityFlags: ["nodejs_compat"],
      manifest: { mainModule: "worker.js", modules: manifestModules(OPEN_WORKER) },
      env: {
        TUBELESS_STUDIO: { type: "durable-object", worker: name, exportName: "TubelessStudio" },
        TUBELESS_RUN: { type: "durable-object", worker: name, exportName: "TubelessRun" },
        ...env,
      },
      exports: {
        TubelessStudio: { type: "durable-object", storage: "sqlite" },
        TubelessRun: { type: "durable-object", storage: "sqlite" },
      },
    },
  });
  gates = new Miniflare({
    resourcePersistencePath: join(persist, "gates"),
    telemetry: { enabled: false },
    log: new NoOpLog(),
    handleStructuredLogs: ({ level, message }: WorkerdStructuredLog) => {
      workerLogs.push(`[${level}] ${message}`);
    },
    workers: [
      {
        config: {
          name: "gate-router",
          compatibilityDate: "2026-10-01",
          manifest: { mainModule: "worker.js", modules: manifestModules(GATE_ROUTER) },
          env: Object.fromEntries(
            [
              "tubeless-open",
              "tubeless-blank",
              "tubeless-half",
              "tubeless-limits",
              "tubeless-no-studio",
            ].map((worker) => [worker, { type: "worker", worker }])
          ),
        },
      },
      gateWorker("tubeless-open", {}),
      gateWorker("tubeless-blank", {
        ACCESS_TEAM_DOMAIN: { type: "text", value: "" },
        ACCESS_AUD: { type: "text", value: " " },
      }),
      gateWorker("tubeless-half", { ACCESS_AUD: { type: "text", value: AUD } }),
      gateWorker("tubeless-no-studio", { TUBELESS_STUDIO: { type: "text", value: "unbound" } }),
      {
        config: {
          name: "tubeless-limits",
          compatibilityDate: "2026-10-01",
          compatibilityFlags: ["nodejs_compat"],
          manifest: { mainModule: "worker.js", modules: manifestModules(LIMITS_WORKER) },
        },
      },
    ],
  });
}, 60_000);

afterAll(async () => {
  try {
    await Promise.all([mf?.dispose(), gates?.dispose()]);
  } finally {
    if (persist) rmSync(persist, { recursive: true, force: true });
  }
});

beforeEach(() => {
  workerLogs = [];
  onTestFailed(() => {
    if (workerLogs.length > 0) console.error(`Worker logs:\n${workerLogs.join("\n")}`);
  });
});

describe("tubeless/cloudflare on workerd", { timeout: 60_000 }, () => {
  it("requires Cloudflare Access", async () => {
    expect((await call("/api/snapshot", {}, false)).status).toBe(401);
    expect((await call("/", {}, false)).status).toBe(403);
  });

  it("describes the project and deployment only after authenticating remote discovery", async () => {
    const path = "/api/executions/v1";
    expect((await call(path, {}, false)).status).toBe(401);
    const discovered = await call(path);
    expect(discovered.headers.get("cache-control")).toBe("no-store");
    expect(await discovered.json()).toMatchObject({
      projectId: "worker-test",
      deploymentId: "worker-test-v1",
    });
  });

  it("authenticates the execution API and records the verified service actor", async () => {
    const path = "/api/executions/v1";
    const body = {
      commandId: "greeting",
      idempotencyKey: "service-1",
      values: { name: "ada" },
      actor: { id: "forged", kind: "service" },
      trigger: "schedule",
    };
    const headers = { "x-tubeless-execution": "1", "cf-access-client-id": "unverified" };
    expect((await call(path, mutation(headers, body), false)).status).toBe(401);
    expect((await call(path, mutation({}, body))).status).toBe(403);
    expect(
      (await call(path, mutation({ ...headers, origin: "https://foreign.example" }, body))).status
    ).toBe(403);
    const response = await call(
      path,
      mutation(
        {
          ...headers,
          "cf-access-jwt-assertion": await accessToken({ sub: "", common_name: "ci-service" }),
        },
        body
      ),
      false
    );
    expect(response.status).toBe(202);
    const { executionId } = (await response.json()) as { executionId: string };
    const executionPath = `${path}/${executionId}`;
    expect((await call(executionPath, {}, false)).status).toBe(401);
    expect((await call(`${executionPath}/events`, {}, false)).status).toBe(401);
    expect((await call(`${executionPath}/events?cursor=-1`)).status).toBe(400);
    expect((await call(`${path}/missing/events`)).status).toBe(404);
    expect((await call(`${executionPath}/cancel`, mutation(headers), false)).status).toBe(401);
    await vi.waitFor(async () => {
      expect(await (await call(executionPath)).json()).toMatchObject({
        executionId,
        state: "completed",
        runId: expect.any(String),
      });
    });
    const { runId } = (await (await call(executionPath)).json()) as { runId: string };
    expect(await (await call(`/api/runs/${runId}`)).json()).toMatchObject({
      launch: {
        launchId: executionId,
        actor: { kind: "service", id: "ci-service" },
        trigger: "code",
      },
    });
  });

  it("serves Studio and the project's commands", async () => {
    const page = await call("/");
    expect(page.status).toBe(200);
    expect(page.headers.get("content-security-policy")).toContain("script-src 'sha256-");
    const catalog = (await (await call("/api/commands")).json()) as {
      commands: { id: string }[];
    };
    expect(catalog).toMatchObject({ projectId: "worker-test", deploymentId: "worker-test-v1" });
    expect(catalog.commands.map((command) => command.id)).toEqual([
      "greeting",
      "trace-timeout",
      "slow",
      "cached",
      "r2-cached",
      "captured-agent",
      "uncaptured-agent",
      "agent-parent",
    ]);
  });

  it("persists only opted-in redacted agent content behind history authorization", async () => {
    for (const command of ["captured-agent", "uncaptured-agent"]) {
      const response = await launch(command, {});
      expect(response.status).toBe(202);
      const { runId } = (await response.json()) as { runId: string };
      expect(await runStatus(runId, (status) => status !== "running")).toBe("completed");
      const path = `/api/runs/${encodeURIComponent(runId)}/transcript`;
      expect((await call(path, {}, false)).status).toBe(401);
      const page = (await (await call(path)).json()) as {
        live: boolean;
        transcript: { status: string; records: unknown[] };
      };
      expect(page.live).toBe(true);
      expect(page.transcript.status).toBe(
        command === "captured-agent" ? "complete" : "unavailable"
      );
      if (command === "captured-agent") {
        expect(page.transcript.records).toHaveLength(2);
        expect(JSON.stringify(page)).toContain("[redacted]");
        expect(JSON.stringify(page)).not.toContain("private-answer");
      } else expect(page.transcript.records).toEqual([]);
    }
  });

  it("rejects cross-origin mutations", async () => {
    const response = await call("/api/commands/greeting/runs", {
      ...mutation({ "x-tubeless-studio-launch": "1" }, { values: { name: "ada" } }),
      headers: {
        origin: "https://evil.example",
        "x-tubeless-studio-launch": "1",
        "content-type": "application/json",
      },
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "untrusted_origin" });
  });

  it("launches a run, acknowledges with its id, and records completion and logs", async () => {
    const response = await launch("greeting", { name: "ada" });
    expect(response.status).toBe(202);
    const { runId } = (await response.json()) as { runId: string };
    expect(await runStatus(runId, (status) => status !== "running")).toBe("completed");
    const detail = JSON.stringify(
      await (await call(`/api/runs/${encodeURIComponent(runId)}`)).json()
    );
    expect(detail).toContain("hello ada");
    expect(JSON.parse(detail)).toMatchObject({
      launch: {
        actor: { id: "ops@example.com", label: "ops@example.com", kind: "user" },
        trigger: "manual",
        inputs: { recorded: [] },
      },
    });
  });

  it("passes bindings to fresh per-launch exporters and awaits delivery beside project exporters", async () => {
    // SAFETY: Miniflare's mapped binding types collapse to Request with this compiler;
    // the configured binding is an R2 bucket and this test uses only its get/text surface.
    const bucket = (await mf.getR2Bucket("TUBELESS_BUCKET", "tubeless-test")) as unknown as {
      get(key: string): Promise<{ text(): Promise<string> } | null>;
    };
    const runIds: string[] = [];
    for (const name of ["ada", "grace"]) {
      const response = await launch("greeting", { name });
      const { runId } = (await response.json()) as { runId: string };
      runIds.push(runId);
      expect(await runStatus(runId, (status) => status !== "running")).toBe("completed");
      await vi.waitFor(async () => {
        const object = await bucket.get(`traces/${runId}`);
        expect(object).not.toBeNull();
        const trace = JSON.parse(await object!.text()) as {
          audience: string;
          pipelineId: string;
          launchId: string;
          events: { name: string; runId: string }[];
        };
        expect(trace.audience).toBe(AUD);
        expect(trace.pipelineId).toBe("greeting");
        expect(trace.launchId).toEqual(expect.any(String));
        expect(new Set(trace.events.map((event) => event.runId))).toEqual(new Set([runId]));
        expect(trace.events.at(-1)?.name).toBe("pipeline.completed");
      });
      expect(workerLogs.some((line) => line.includes(`project-export:${runId}`))).toBe(true);
    }
    expect(new Set(runIds).size).toBe(2);
  });

  it("finishes Studio history when an application exporter never settles", async () => {
    const response = await launch("trace-timeout", { name: "ada" });
    expect(response.status).toBe(202);
    const { runId } = (await response.json()) as { runId: string };
    expect(await runStatus(runId, (status) => status !== "running")).toBe("completed");
    expect(
      workerLogs.some((line) =>
        line.includes("Application trace exporter export exceeded its delivery deadline")
      )
    ).toBe(true);
    expect(workerLogs.some((line) => line.includes(`project-export:${runId}`))).toBe(true);
  });

  it("records an options-schema rejection as a failed run", async () => {
    const response = await launch("greeting", { name: "ab" });
    expect(response.status).toBe(202);
    const { runId } = (await response.json()) as { runId: string };
    expect(await runStatus(runId, (status) => status !== "running")).toBe("failed");
  });

  it("cancels a live run", async () => {
    const { runId } = (await (await launch("slow", {})).json()) as { runId: string };
    const snapshot = (await (await call("/api/snapshot")).json()) as { liveRunIds: string[] };
    expect(snapshot.liveRunIds).toContain(runId);
    const cancel = await call(
      `/api/runs/${encodeURIComponent(runId)}/cancel`,
      mutation({ "x-tubeless-studio-cancel": "1" })
    );
    expect(cancel.status).toBe(202);
    expect(await runStatus(runId, (status) => status !== "running")).toBe("cancelled");
  });

  it("reuses a cached step through R2 bound from the Worker entry", async () => {
    const stepSource = async () => {
      const response = await launch("r2-cached", {});
      expect(response.status).toBe(202);
      const { runId } = (await response.json()) as { runId: string };
      expect(await runStatus(runId, (status) => status !== "running")).toBe("completed");
      const { run } = (await (await call(`/api/runs/${encodeURIComponent(runId)}`)).json()) as {
        run: { steps: { id: string; outputSource?: string }[] };
      };
      return run.steps.find((step) => step.id === "r2-cached")?.outputSource;
    };
    expect(await stepSource()).toBeUndefined();
    expect(await stepSource()).toBe("cache");
  });

  it("fails a cached step that has no Workers cache store without breaking Studio", async () => {
    const { runId } = (await (await launch("cached", {})).json()) as { runId: string };
    expect(await runStatus(runId, (status) => status !== "running")).toBe("failed");
    const { run } = (await (await call(`/api/runs/${encodeURIComponent(runId)}`)).json()) as {
      run: { error?: { message: string; cause?: { message: string } } };
    };
    expect(run.error?.message).toMatch(/cache encode failed/i);
    expect(run.error?.cause?.message).toMatch(/serialize|not implemented/i);
    expect((await call("/api/snapshot")).status).toBe(200);
  });

  it("records explicitly opted-in child agents under their structural parent", async () => {
    const { runId } = (await (await launch("agent-parent", {})).json()) as { runId: string };
    expect(await runStatus(runId, (status) => status !== "running")).toBe("completed");
    const detail = (await (await call(`/api/runs/${encodeURIComponent(runId)}`)).json()) as {
      children: { pipelineId: string; runId: string }[];
    };
    const child = detail.children.find((child) => child.pipelineId === "nested-captured-agent")!;
    expect(child).toBeDefined();
    const page = (await (
      await call(`/api/runs/${encodeURIComponent(child.runId)}/transcript`)
    ).json()) as { transcript: { status: string; records: { parentRunId: string }[] } };
    expect(page.transcript.status).toBe("complete");
    expect(page.transcript.records).toHaveLength(2);
    expect(page.transcript.records.every((record) => record.parentRunId === runId)).toBe(true);
  });

  it("clears captured content under history authorization and accepts new runs", async () => {
    const response = await launch("captured-agent", {});
    const { runId } = (await response.json()) as { runId: string };
    await runStatus(runId, (status) => status !== "running");
    const init: CallInit = {
      method: "DELETE",
      headers: { origin: "http://localhost", "x-tubeless-studio-clear-history": "1" },
    };
    expect((await call("/api/history", init, false)).status).toBe(401);
    expect((await call("/api/history", init)).status).toBe(200);
    expect((await call(`/api/runs/${encodeURIComponent(runId)}/transcript`)).status).toBe(404);
    const snapshot = (await (await call("/api/snapshot")).json()) as { eventCount: number };
    expect(snapshot.eventCount).toBe(0);
    const next = await launch("uncaptured-agent", {});
    expect(next.status).toBe(202);
    const nextRun = (await next.json()) as { runId: string };
    expect(await runStatus(nextRun.runId, (status) => status !== "running")).toBe("completed");
  });
});

describe("tubeless/cloudflare Worker gate and limits on workerd", { timeout: 60_000 }, () => {
  const gate = (worker: string, url: string) =>
    gates.dispatchFetch(url, { headers: { "x-gate-target": worker } });

  it("fails closed without Access bindings except on loopback hosts", async () => {
    for (const worker of ["tubeless-open", "tubeless-blank"]) {
      const remote = await gate(worker, "https://studio.example.com/api/snapshot");
      expect(remote.status).toBe(503);
      expect(await remote.json()).toMatchObject({ code: "access_not_configured" });
    }
    expect((await gate("tubeless-open", "http://localhost/api/snapshot")).status).toBe(200);
  });

  it("rejects a half-configured Access binding pair", async () => {
    for (const origin of ["https://studio.example.com", "http://localhost"]) {
      const response = await gate("tubeless-half", `${origin}/api/snapshot`);
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({ code: "access_misconfigured" });
    }
  });

  it("answers 503 when the Studio object cannot be reached", async () => {
    const api = await gate("tubeless-no-studio", "http://localhost/api/snapshot");
    expect(api.status).toBe(503);
    expect(await api.json()).toMatchObject({ code: "studio_unavailable" });
    const page = await gate("tubeless-no-studio", "http://localhost/");
    expect(page.status).toBe(503);
    expect(page.headers.get("content-type")).toMatch(/^text\/plain/);
    expect(await page.text()).toMatch(/Studio is temporarily unavailable/);
    expect(workerLogs.join("\n")).toMatch(/getByName/);
  });

  it("validates limits.maxRunDurationMs", async () => {
    for (const ms of [840_001, 0, 1.5]) {
      const response = await gate("tubeless-limits", `http://localhost/?ms=${ms}`);
      expect(response.status).toBe(400);
      expect(await response.text()).toMatch(/no greater than 840000/);
    }
    const accepted = await gate("tubeless-limits", "http://localhost/?ms=840000");
    expect(await accepted.text()).toBe("accepted");
  });
});
