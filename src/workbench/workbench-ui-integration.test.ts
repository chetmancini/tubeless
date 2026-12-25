import { existsSync } from "node:fs";
import { appendFile, mkdtemp, writeFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import * as studioListener from "../studio/server/listener.js";
import { projectPipelineRun } from "../run-store/run-store.js";
import { openSqlitePipelineRunStore } from "../run-store/run-store-sqlite.js";
import { TUBELESS_WORKBENCH_EXIT_CODE, runWorkbenchCli } from "./workbench.js";
import { runRemote } from "./workbench-remote.js";
import "./cloud/command/index.js";
import "./remote/catalog.js";
import "./remote/execution.js";
import "./remote/setup.js";
import {
  captureIo,
  writeActualPipelineCommandModule,
  writeGatedPipelineCommandModule,
  writeModule,
  writeStudioConfig,
} from "./workbench.test-support.js";

// Send the public Host header over a connection to the local Studio listener.
function studioRequests(port: number, mount = "") {
  return (
    route: string,
    {
      headers = {},
      body,
      method = body === undefined ? "GET" : "POST",
    }: { headers?: Record<string, string>; body?: string; method?: string } = {}
  ) =>
    new Promise<{ status: number | undefined; challenge: string | undefined; body: string }>(
      (resolve, reject) => {
        const request = httpRequest(
          {
            host: "127.0.0.1",
            port,
            path: mount + route,
            method,
            headers:
              body === undefined
                ? headers
                : { ...headers, "content-length": String(Buffer.byteLength(body)) },
          },
          (response) => {
            let content = "";
            response.setEncoding("utf8");
            response.on("data", (chunk: string) => {
              content += chunk;
            });
            response.on("error", reject);
            response.on("end", () =>
              resolve({
                status: response.statusCode,
                challenge: response.headers["www-authenticate"],
                body: content,
              })
            );
          }
        );
        request.on("error", reject);
        request.end(body);
      }
    );
}

// Each startup or snapshot wait allows 10 s, and some tests run three in a row; keep headroom.
describe("workbench UI integration", { timeout: 60_000 }, () => {
  it("serves and cleanly stops the optional local studio command", async () => {
    const { directory } = await writeModule("export {};");
    const controller = new AbortController();
    const io = { ...captureIo(directory), signal: controller.signal };
    const command = runWorkbenchCli(
      ["ui", "--store", path.join(directory, "runs.sqlite"), "--port", "0"],
      io
    );

    await vi.waitFor(() => expect(io.output.join("")).toContain("Tubeless local studio: http://"), {
      timeout: 10_000,
    });
    const url = /Tubeless local studio: (http:\/\/[^\n]+)/.exec(io.output.join(""))?.[1];
    expect(url).toBeDefined();
    await expect(fetch(url!)).resolves.toMatchObject({ status: 200 });
    await expect(
      fetch(`${url}/api/capabilities`).then((response) => response.json())
    ).resolves.toEqual({ canCancel: false, canClearHistory: true });
    const cleared = await fetch(`${url}/api/history`, {
      headers: { "x-tubeless-studio-clear-history": "1" },
      method: "DELETE",
    });
    expect(cleared.status).toBe(200);
    await expect(cleared.json()).resolves.toMatchObject({ cleared: true, eventCount: 0 });

    controller.abort();
    await expect(command).resolves.toBe(TUBELESS_WORKBENCH_EXIT_CODE.success);
  });

  it("loads and launches explicitly registered commands from a project", async () => {
    const { directory } = await writeActualPipelineCommandModule();
    await writeStudioConfig(directory);
    const controller = new AbortController();
    const io = { ...captureIo(directory), signal: controller.signal };
    const command = runWorkbenchCli(
      [
        "ui",
        "--store",
        path.join(directory, "runs.sqlite"),
        "--port",
        "0",
        "config/tubeless.project.mjs",
      ],
      io
    );

    onTestFinished(async () => {
      controller.abort();
      await command;
    });

    await vi.waitFor(() => expect(io.output.join("")).toContain("Tubeless local studio: http://"), {
      timeout: 10_000,
    });
    const url = /Tubeless local studio: (http:\/\/[^\n]+)/.exec(io.output.join(""))?.[1];
    expect(url).toBeDefined();
    const commands = (await fetch(`${url}/api/commands`).then((response) => response.json())) as {
      commands: { id: string; name: string; parameters: { flag: string; type: string }[] }[];
    };
    expect(commands).toEqual({
      commands: [
        expect.objectContaining({
          id: "command-fixture",
          name: "Studio fixture",
        }),
      ],
    });
    const commandId = commands.commands[0]?.id;
    expect(commandId).toBeDefined();
    expect(commands.commands[0]?.parameters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ flag: "dry-run", type: "boolean" }),
        expect.objectContaining({ flag: "message", type: "string" }),
        expect.objectContaining({ flag: "mode", type: "string" }),
        expect.objectContaining({ flag: "target", type: "string" }),
      ])
    );

    const planResponse = await fetch(`${url}/api/commands/${encodeURIComponent(commandId)}/plan`, {
      body: JSON.stringify({ dryRun: true, targets: ["work"] }),
      headers: { "content-type": "application/json", "x-tubeless-studio-plan": "1" },
      method: "POST",
    });
    expect(planResponse.status).toBe(200);
    await expect(planResponse.json()).resolves.toMatchObject({
      plan: {
        dryRun: true,
        ok: true,
        pipelineId: "command-fixture",
        steps: [expect.objectContaining({ id: "work", selected: true })],
      },
    });
    await expect(
      fetch(`${url}/api/snapshot`).then((response) => response.json())
    ).resolves.toMatchObject({ runs: [] });

    const invalid = await fetch(`${url}/api/commands/${encodeURIComponent(commandId)}/runs`, {
      body: JSON.stringify({ values: {} }),
      headers: { "content-type": "application/json", "x-tubeless-studio-launch": "1" },
      method: "POST",
    });
    expect(invalid.status).toBe(400);
    await expect(invalid.json()).resolves.toMatchObject({
      accepted: false,
      errors: [expect.stringContaining("Missing required option --message")],
    });

    const launched = await fetch(`${url}/api/commands/${encodeURIComponent(commandId)}/runs`, {
      body: JSON.stringify({ values: { message: "from-studio", targets: ["work"] } }),
      headers: { "content-type": "application/json", "x-tubeless-studio-launch": "1" },
      method: "POST",
    });
    expect(launched.status).toBe(202);
    const launch = (await launched.json()) as { runId: string };
    expect(launch.runId).toContain("command-fixture");
    const recorded = (await fetch(`${url}/api/snapshot`).then((response) => response.json())) as {
      runs: { runId: string }[];
    };
    expect(recorded.runs).toContainEqual(expect.objectContaining({ runId: launch.runId }));
    await vi.waitFor(
      async () => {
        const snapshot = (await fetch(`${url}/api/snapshot`).then((response) =>
          response.json()
        )) as {
          runs: { runId: string; status: string }[];
        };
        expect(snapshot.runs).toContainEqual(
          expect.objectContaining({ runId: launch.runId, status: "completed" })
        );
      },
      { timeout: 10_000 }
    );

    controller.abort();
    await expect(command).resolves.toBe(TUBELESS_WORKBENCH_EXIT_CODE.success);
  });

  it("holds the launch POST until mapOptions records a store row", async () => {
    const gateDirectory = await mkdtemp(path.join(os.tmpdir(), "tubeless-gate-"));
    const gateFile = path.join(gateDirectory, "gate");
    const startedFile = path.join(gateDirectory, "started");
    const { directory } = await writeGatedPipelineCommandModule({
      mapOptionsSource: `async (values) => {
        const gateFile = ${JSON.stringify(gateFile)};
        writeFileSync(${JSON.stringify(startedFile)}, "started");
        while (!existsSync(gateFile)) {
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        return values;
      }`,
    });
    await writeStudioConfig(directory, "GatedCommand");
    const controller = new AbortController();
    const io = { ...captureIo(directory), signal: controller.signal };
    const command = runWorkbenchCli(
      [
        "ui",
        "--store",
        path.join(directory, "runs.sqlite"),
        "--port",
        "0",
        "config/tubeless.project.mjs",
      ],
      io
    );

    await vi.waitFor(() => expect(io.output.join("")).toContain("Tubeless local studio: http://"), {
      timeout: 10_000,
    });
    const url = /Tubeless local studio: (http:\/\/[^\n]+)/.exec(io.output.join(""))?.[1];
    expect(url).toBeDefined();
    const commands = (await fetch(`${url}/api/commands`).then((response) => response.json())) as {
      commands: { id: string }[];
    };
    const commandId = commands.commands[0]?.id;
    expect(commandId).toBeDefined();

    let resolved = false;
    const launchPromise = fetch(`${url}/api/commands/${encodeURIComponent(commandId)}/runs`, {
      body: JSON.stringify({ values: { message: "x" } }),
      headers: { "content-type": "application/json", "x-tubeless-studio-launch": "1" },
      method: "POST",
    }).then((response) => {
      resolved = true;
      return response;
    });
    await vi.waitFor(() => expect(existsSync(startedFile)).toBe(true), { timeout: 10_000 });
    await vi.waitFor(
      async () => {
        const snapshot = (await fetch(`${url}/api/snapshot`).then((response) =>
          response.json()
        )) as {
          liveRunIds: string[];
        };
        expect(snapshot.liveRunIds).toEqual([]);
      },
      { timeout: 10_000 }
    );
    expect(resolved).toBe(false);
    await writeFile(gateFile, "go");
    const launched = await launchPromise;
    expect(launched.status).toBe(202);
    const launch = (await launched.json()) as { runId: string };
    const snapshot = (await fetch(`${url}/api/snapshot`).then((response) => response.json())) as {
      runs: { runId: string }[];
    };
    expect(snapshot.runs).toContainEqual(expect.objectContaining({ runId: launch.runId }));

    controller.abort();
    await expect(command).resolves.toBe(TUBELESS_WORKBENCH_EXIT_CODE.success);
  });

  it("rejects a launch when mapOptions throws before recording a run", async () => {
    const { directory } = await writeGatedPipelineCommandModule({
      mapOptionsSource: `async () => {
        throw new Error("map exploded");
      }`,
    });
    await writeStudioConfig(directory, "GatedCommand");
    const controller = new AbortController();
    const io = { ...captureIo(directory), signal: controller.signal };
    const command = runWorkbenchCli(
      [
        "ui",
        "--store",
        path.join(directory, "runs.sqlite"),
        "--port",
        "0",
        "config/tubeless.project.mjs",
      ],
      io
    );

    await vi.waitFor(() => expect(io.output.join("")).toContain("Tubeless local studio: http://"), {
      timeout: 10_000,
    });
    const url = /Tubeless local studio: (http:\/\/[^\n]+)/.exec(io.output.join(""))?.[1];
    expect(url).toBeDefined();
    const commands = (await fetch(`${url}/api/commands`).then((response) => response.json())) as {
      commands: { id: string }[];
    };
    const commandId = commands.commands[0]?.id;
    expect(commandId).toBeDefined();

    const failed = await fetch(`${url}/api/commands/${encodeURIComponent(commandId)}/runs`, {
      body: JSON.stringify({ values: { message: "x" } }),
      headers: { "content-type": "application/json", "x-tubeless-studio-launch": "1" },
      method: "POST",
    });
    expect(failed.status).toBe(400);
    await expect(failed.json()).resolves.toEqual({
      accepted: false,
      code: "launch_rejected",
      errors: [
        `Pipeline command exited (${TUBELESS_WORKBENCH_EXIT_CODE.execution}) before recording a run.`,
      ],
      hint: "Review errors and retry only after resolving the reported cause.",
      message: "Pipeline launch was rejected.",
    });
    await expect(
      fetch(`${url}/api/snapshot`).then((response) => response.json())
    ).resolves.toMatchObject({ runs: [] });

    controller.abort();
    await expect(command).resolves.toBe(TUBELESS_WORKBENCH_EXIT_CODE.success);
  });

  it("rejects a pending launch when the studio shuts down", async () => {
    const gateDirectory = await mkdtemp(path.join(os.tmpdir(), "tubeless-gate-"));
    const gateFile = path.join(gateDirectory, "gate");
    const startedFile = path.join(gateDirectory, "started");
    const { directory } = await writeGatedPipelineCommandModule({
      mapOptionsSource: `async (values, context) => {
        const gateFile = ${JSON.stringify(gateFile)};
        writeFileSync(${JSON.stringify(startedFile)}, "started");
        while (!existsSync(gateFile)) {
          if (context.signal?.aborted) throw context.signal.reason;
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        return values;
      }`,
    });
    await writeStudioConfig(directory, "GatedCommand");
    const controller = new AbortController();
    const io = { ...captureIo(directory), signal: controller.signal };
    const command = runWorkbenchCli(
      [
        "ui",
        "--store",
        path.join(directory, "runs.sqlite"),
        "--port",
        "0",
        "config/tubeless.project.mjs",
      ],
      io
    );

    await vi.waitFor(() => expect(io.output.join("")).toContain("Tubeless local studio: http://"), {
      timeout: 10_000,
    });
    const url = /Tubeless local studio: (http:\/\/[^\n]+)/.exec(io.output.join(""))?.[1];
    expect(url).toBeDefined();
    const commands = (await fetch(`${url}/api/commands`).then((response) => response.json())) as {
      commands: { id: string }[];
    };
    const commandId = commands.commands[0]?.id;
    expect(commandId).toBeDefined();

    let resolved = false;
    const launchPromise = fetch(`${url}/api/commands/${encodeURIComponent(commandId)}/runs`, {
      body: JSON.stringify({ values: { message: "x" } }),
      headers: { "content-type": "application/json", "x-tubeless-studio-launch": "1" },
      method: "POST",
    }).then((response) => {
      resolved = true;
      return response;
    });
    await vi.waitFor(() => expect(existsSync(startedFile)).toBe(true), { timeout: 10_000 });
    await vi.waitFor(
      async () => {
        const snapshot = (await fetch(`${url}/api/snapshot`).then((response) =>
          response.json()
        )) as {
          liveRunIds: string[];
        };
        expect(snapshot.liveRunIds).toEqual([]);
      },
      { timeout: 10_000 }
    );
    expect(resolved).toBe(false);
    controller.abort();
    const failed = await launchPromise;
    expect(failed.status).toBe(400);
    await expect(failed.json()).resolves.toEqual({
      accepted: false,
      code: "launch_rejected",
      errors: ["The local studio is stopping."],
      hint: "Review errors and retry only after resolving the reported cause.",
      message: "Pipeline launch was rejected.",
    });
    await expect(command).resolves.toBe(TUBELESS_WORKBENCH_EXIT_CODE.success);
  });

  it("cancels one live studio launch without aborting a sibling", async () => {
    const { directory } = await writeActualPipelineCommandModule();
    await writeStudioConfig(directory);
    const controller = new AbortController();
    const io = { ...captureIo(directory), signal: controller.signal };
    const command = runWorkbenchCli(
      [
        "ui",
        "--store",
        path.join(directory, "runs.sqlite"),
        "--port",
        "0",
        "config/tubeless.project.mjs",
      ],
      io
    );

    await vi.waitFor(() => expect(io.output.join("")).toContain("Tubeless local studio: http://"), {
      timeout: 10_000,
    });
    const url = /Tubeless local studio: (http:\/\/[^\n]+)/.exec(io.output.join(""))?.[1];
    expect(url).toBeDefined();
    await expect(
      fetch(`${url}/api/capabilities`).then((response) => response.json())
    ).resolves.toEqual({ canCancel: true, canClearHistory: true });
    const commands = (await fetch(`${url}/api/commands`).then((response) => response.json())) as {
      commands: { id: string }[];
    };
    const commandId = commands.commands[0]?.id;
    expect(commandId).toBeDefined();

    const launchWait = async (message: string) => {
      const launched = await fetch(`${url}/api/commands/${encodeURIComponent(commandId)}/runs`, {
        body: JSON.stringify({ values: { message, mode: "wait" } }),
        headers: { "content-type": "application/json", "x-tubeless-studio-launch": "1" },
        method: "POST",
      });
      expect(launched.status).toBe(202);
      return (await launched.json()) as { runId: string };
    };
    const first = await launchWait("first");
    const second = await launchWait("second");
    await vi.waitFor(
      async () => {
        const snapshot = (await fetch(`${url}/api/snapshot`).then((response) =>
          response.json()
        )) as {
          liveRunIds: string[];
          runs: { runId: string; status: string }[];
        };
        expect(snapshot.runs).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ runId: first.runId, status: "running" }),
            expect.objectContaining({ runId: second.runId, status: "running" }),
          ])
        );
        expect(snapshot.liveRunIds).toEqual(expect.arrayContaining([first.runId, second.runId]));
        expect(snapshot.liveRunIds).toHaveLength(2);
      },
      { timeout: 10_000 }
    );

    const cancelled = await fetch(`${url}/api/runs/${encodeURIComponent(first.runId)}/cancel`, {
      headers: { "x-tubeless-studio-cancel": "1" },
      method: "POST",
    });
    expect(cancelled.status).toBe(202);
    await expect(cancelled.json()).resolves.toEqual({ cancelled: true, runId: first.runId });
    await vi.waitFor(
      async () => {
        const snapshot = (await fetch(`${url}/api/snapshot`).then((response) =>
          response.json()
        )) as {
          liveRunIds: string[];
          runs: { runId: string; status: string }[];
        };
        expect(snapshot.runs).toContainEqual(
          expect.objectContaining({
            runId: first.runId,
            status: "cancelled",
          })
        );
        expect(snapshot.runs).toContainEqual(
          expect.objectContaining({ runId: second.runId, status: "running" })
        );
        expect(snapshot.liveRunIds).toEqual([second.runId]);
        const detail = await fetch(`${url}/api/runs/${encodeURIComponent(first.runId)}`).then(
          (response) => response.json()
        );
        expect(detail.run.error.message).toContain("run was cancelled");
      },
      { timeout: 10_000 }
    );
    const stale = await fetch(`${url}/api/runs/${encodeURIComponent(first.runId)}/cancel`, {
      headers: { "x-tubeless-studio-cancel": "1" },
      method: "POST",
    });
    expect(stale.status).toBe(404);

    controller.abort();
    await expect(command).resolves.toBe(TUBELESS_WORKBENCH_EXIT_CODE.success);
    const store = await openSqlitePipelineRunStore(path.join(directory, "runs.sqlite"));
    try {
      const sibling = projectPipelineRun(await store.listEvents({ runId: second.runId }));
      expect(sibling).toMatchObject({
        runId: second.runId,
        status: "cancelled",
        error: { message: expect.stringContaining("local studio is stopping") },
      });
    } finally {
      await store.close();
    }
  });

  it("rejects browser-triggered execution on a non-loopback host", async () => {
    const { directory } = await writeActualPipelineCommandModule();
    const commandIo = captureIo(directory);
    await expect(
      runWorkbenchCli(
        ["ui", "--host", "0.0.0.0", "--command", "pipeline.mjs", "--port", "0"],
        commandIo
      )
    ).resolves.toBe(TUBELESS_WORKBENCH_EXIT_CODE.usage);
    expect(commandIo.errors.join("")).toContain(
      "Browser-triggered execution requires a loopback --host or authenticated --public-url."
    );

    await writeStudioConfig(directory);
    const projectIo = captureIo(directory);
    await expect(
      runWorkbenchCli(
        ["ui", "--host", "0.0.0.0", "--port", "0", "config/tubeless.project.mjs"],
        projectIo
      )
    ).resolves.toBe(TUBELESS_WORKBENCH_EXIT_CODE.usage);
    expect(projectIo.errors.join("")).toContain(
      "Browser-triggered execution requires a loopback --host or authenticated --public-url."
    );
  });

  it("keeps a non-loopback studio read-only and history-immutable", async () => {
    const { directory } = await writeModule("export {};");
    const controller = new AbortController();
    const io = { ...captureIo(directory), signal: controller.signal };
    const command = runWorkbenchCli(
      ["ui", "--host", "0.0.0.0", "--store", path.join(directory, "runs.sqlite"), "--port", "0"],
      io
    );

    await vi.waitFor(() => expect(io.output.join("")).toContain("Tubeless local studio: http://"), {
      timeout: 10_000,
    });
    const url = /Tubeless local studio: (http:\/\/[^\n]+)/.exec(io.output.join(""))?.[1];
    expect(url).toMatch(/^http:\/\/0\.0\.0\.0:\d+$/);
    await expect(
      fetch(`${url}/api/capabilities`).then((response) => response.json())
    ).resolves.toEqual({ canCancel: false, canClearHistory: false });
    await expect(
      fetch(`${url}/api/history`, {
        headers: { "x-tubeless-studio-clear-history": "1" },
        method: "DELETE",
      }).then((response) => response.status)
    ).resolves.toBe(405);
    await expect(
      fetch(`${url}/api/commands/fixture/runs`, {
        body: JSON.stringify({ values: {} }),
        headers: { "content-type": "application/json", "x-tubeless-studio-launch": "1" },
        method: "POST",
      }).then((response) => response.status)
    ).resolves.toBe(405);

    controller.abort();
    await expect(command).resolves.toBe(TUBELESS_WORKBENCH_EXIT_CODE.success);
  });
});

it("serves a Railway project with only readiness public and the mounted database writable", async () => {
  const { directory } = await writeActualPipelineCommandModule();
  await writeStudioConfig(directory);
  const projectFile = "config/tubeless.project.mjs";
  await appendFile(
    path.join(directory, projectFile),
    '\nif (process.env.TUBELESS_STUDIO_PASSWORD) throw new Error("Unexpected admin credential");\n'
  );
  const password = "ab".repeat(32);
  vi.stubEnv("TUBELESS_STUDIO_PASSWORD", password);
  vi.stubEnv("RAILWAY_PUBLIC_DOMAIN", "studio.example.test");
  vi.stubEnv("RAILWAY_DEPLOYMENT_ID", "deployment-42");
  vi.stubEnv("RAILWAY_VOLUME_MOUNT_PATH", directory);
  vi.stubEnv("PORT", "8080");
  const start = studioListener.startPipelineRunStudio;
  const listen = vi
    .spyOn(studioListener, "startPipelineRunStudio")
    .mockImplementation((options) => {
      expect(options.port).toBe(8080);
      return start({ ...options, port: 0 });
    });
  const controller = new AbortController();
  const io = { ...captureIo(directory), signal: controller.signal };
  const command = runWorkbenchCli(["ui", "--railway", projectFile], io);
  try {
    await vi.waitFor(() => expect(io.output.join("")).toContain("https://studio.example.test/"));
    const studio = await listen.mock.results[0].value;
    const host = "studio.example.test";
    const authorization = "Basic " + Buffer.from("admin:" + password).toString("base64");
    const send = studioRequests(studio.port);
    expect((await send("/healthz")).status).toBe(200);
    expect((await send("/api/health")).status).toBe(401);
    expect(await send("/", { headers: { host } })).toMatchObject({
      status: 401,
      challenge: expect.stringMatching(/^Basic /),
    });
    expect((await send("/api/commands", { headers: { host } })).status).toBe(401);
    expect((await send("/", { headers: { authorization } })).status).toBe(403);
    expect((await send("/", { headers: { host, authorization } })).status).toBe(200);

    const client = captureIo(directory);
    const fetchCatalog: typeof fetch = async (url, options) => {
      const target = new URL(String(url));
      const result = await send(target.pathname, {
        headers: {
          host: target.host,
          ...Object.fromEntries(new Headers(options?.headers)),
        },
      });
      return new Response(result.body, {
        status: result.status,
        headers: { "content-type": "application/json" },
      });
    };
    expect(
      await runRemote(
        ["pipelines", "list", "--host", `https://${host}`, "--provider", "railway", "--json"],
        client,
        { fetch: fetchCatalog, env: { TUBELESS_STUDIO_PASSWORD: password } }
      )
    ).toBe(0);
    expect(JSON.parse(client.output.join(""))).toMatchObject({
      projectId: "studio",
      deploymentId: "deployment-42",
      commands: [
        {
          id: "command-fixture",
          parameters: expect.arrayContaining([expect.objectContaining({ key: "message" })]),
        },
      ],
    });

    const endpoint = "/api/commands/command-fixture/runs";
    const headers = {
      authorization,
      host,
      "content-type": "application/json",
      "x-tubeless-studio-launch": "1",
    };
    const body = JSON.stringify({ values: { message: "railway" } });
    expect((await send(endpoint, { headers, body })).status).toBe(403);
    const accepted = await send(endpoint, {
      headers: { ...headers, origin: "https://" + host },
      body,
    });
    expect(accepted.status).toBe(202);
    const { runId } = JSON.parse(accepted.body) as { runId: string };
    await vi.waitFor(async () => {
      const detail = await send("/api/runs/" + encodeURIComponent(runId), {
        headers: { authorization, host },
      });
      expect(JSON.parse(detail.body)).toMatchObject({ run: { status: "completed" } });
    });
    expect(existsSync(path.join(directory, "runs.sqlite"))).toBe(true);
    expect(io.output.join("") + io.errors.join("")).not.toContain(password);
  } finally {
    controller.abort();
    await command;
    listen.mockRestore();
    vi.unstubAllEnvs();
  }
});

it("runs remote-bind commands in gateway mode and retains history without reviving live ownership", async () => {
  // Observe the real listener so the OS can assign its port without a reservation gap.
  const startStudio = vi.spyOn(studioListener, "startPipelineRunStudio");
  onTestFinished(() => startStudio.mockRestore());
  const token = "a1".repeat(32);
  const previous = process.env.TUBELESS_STUDIO_GATEWAY_TOKEN;
  process.env.TUBELESS_STUDIO_GATEWAY_TOKEN = token;
  try {
    const { directory } = await writeActualPipelineCommandModule();
    await writeStudioConfig(directory);
    const publicUrl = "https://studio.example.test/admin/pipelines";
    const args = [
      "ui",
      "--host",
      "0.0.0.0",
      "--port",
      "0",
      "--public-url",
      publicUrl,
      "--store",
      path.join(directory, "runs.sqlite"),
      "config/tubeless.project.mjs",
    ];
    const controller = new AbortController();
    const io = { ...captureIo(directory), signal: controller.signal };
    const command = runWorkbenchCli(args, io);
    const headers = {
      authorization: "Bearer " + token,
      host: new URL(publicUrl).host,
      origin: new URL(publicUrl).origin,
    };
    let runId = "";
    try {
      await vi.waitFor(
        () => expect(io.output.join("")).toContain("Tubeless gateway studio: " + publicUrl + "/"),
        { timeout: 10_000 }
      );
      const studio = await startStudio.mock.results[0].value;
      const send = studioRequests(studio.port, "/admin/pipelines");
      expect(io.output.join("") + io.errors.join("")).not.toContain(token);
      expect(process.env.TUBELESS_STUDIO_GATEWAY_TOKEN).toBeUndefined();
      expect((await send("/api/health")).status).toBe(401);
      expect(JSON.parse((await send("/api/capabilities", { headers })).body)).toEqual({
        canCancel: true,
        canClearHistory: false,
      });
      const response = await send("/api/commands/command-fixture/runs", {
        headers: {
          ...headers,
          "content-type": "application/json",
          "x-tubeless-studio-launch": "1",
        },
        body: JSON.stringify({ values: { message: "gateway", mode: "wait" } }),
      });
      expect(response.status).toBe(202);
      runId = (JSON.parse(response.body) as { runId: string }).runId;
    } finally {
      controller.abort();
      await expect(command, io.errors.join("")).resolves.toBe(0);
    }
    // Studio removes the token from its environment; a restart provisions it again.
    process.env.TUBELESS_STUDIO_GATEWAY_TOKEN = token;
    const restartController = new AbortController();
    const restartIo = { ...captureIo(directory), signal: restartController.signal };
    const restart = runWorkbenchCli(args, restartIo);
    try {
      await vi.waitFor(
        () => expect(restartIo.output.join("")).toContain("Tubeless gateway studio:"),
        { timeout: 10_000 }
      );
      const restartedStudio = await startStudio.mock.results[1].value;
      const send = studioRequests(restartedStudio.port, "/admin/pipelines");
      const snapshot = JSON.parse((await send("/api/snapshot", { headers })).body);
      expect(snapshot).toMatchObject({
        liveRunIds: [],
        runs: [expect.objectContaining({ runId, status: "cancelled" })],
      });
      expect(
        (
          await send("/api/runs/" + encodeURIComponent(runId) + "/cancel", {
            method: "POST",
            headers: { ...headers, "x-tubeless-studio-cancel": "1" },
          })
        ).status
      ).toBe(404);
    } finally {
      restartController.abort();
      await expect(restart, restartIo.errors.join("")).resolves.toBe(0);
    }
  } finally {
    if (previous === undefined) delete process.env.TUBELESS_STUDIO_GATEWAY_TOKEN;
    else process.env.TUBELESS_STUDIO_GATEWAY_TOKEN = previous;
  }
}, 60_000);

it("keeps hosted NDJSON history read-only for every mutation", async () => {
  // Observe the real listener so the OS can assign its port without a reservation gap.
  const startStudio = vi.spyOn(studioListener, "startPipelineRunStudio");
  onTestFinished(() => startStudio.mockRestore());
  const previous = process.env.TUBELESS_STUDIO_GATEWAY_TOKEN;
  const token = "a1".repeat(32);
  process.env.TUBELESS_STUDIO_GATEWAY_TOKEN = token;
  try {
    const { directory } = await writeModule("export {};");
    const trace = path.join(directory, "trace.ndjson");
    await writeFile(trace, "");
    const controller = new AbortController();
    const io = { ...captureIo(directory), signal: controller.signal };
    const publicUrl = "https://studio.example.test/admin/pipelines";
    const command = runWorkbenchCli(
      ["ui", "--host", "0.0.0.0", "--port", "0", "--public-url", publicUrl, "--trace", trace],
      io
    );
    const headers = {
      authorization: "Bearer " + token,
      host: new URL(publicUrl).host,
      origin: new URL(publicUrl).origin,
      "content-type": "application/json",
      "x-tubeless-studio-launch": "1",
      "x-tubeless-studio-plan": "1",
      "x-tubeless-studio-cancel": "1",
      "x-tubeless-studio-clear-history": "1",
    };
    try {
      await vi.waitFor(() => expect(io.output.join("")).toContain("Tubeless gateway studio:"), {
        timeout: 10_000,
      });
      const studio = await startStudio.mock.results[0].value;
      const send = studioRequests(studio.port, "/admin/pipelines");
      expect(JSON.parse((await send("/api/capabilities", { headers })).body)).toEqual({
        canCancel: false,
        canClearHistory: false,
      });
      expect(JSON.parse((await send("/api/commands", { headers })).body)).toEqual({ commands: [] });
      for (const [route, method] of [
        ["commands/fixture/runs", "POST"],
        ["runs/old/cancel", "POST"],
        ["history", "DELETE"],
      ])
        expect((await send("/api/" + route, { method, headers, body: "{}" })).status).toBe(405);
    } finally {
      controller.abort();
      await expect(command, io.errors.join("")).resolves.toBe(0);
    }
  } finally {
    if (previous === undefined) delete process.env.TUBELESS_STUDIO_GATEWAY_TOKEN;
    else process.env.TUBELESS_STUDIO_GATEWAY_TOKEN = previous;
  }
}, 60_000);
