import { spawn } from "node:child_process";
import { once } from "node:events";
import { rm, writeFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pathToFileURL } from "node:url";
import { expect, it, onTestFinished, vi } from "vitest";
import { HOSTED_EXECUTIONS_PATH } from "../../hosting/execution-status.js";
import {
  openSqliteDatabase,
  openSqlitePipelineRunStore,
} from "../../run-store/run-store-sqlite.js";
import { sqliteStatement } from "../../run-store/sqlite-database.js";
import { runRemote } from "../workbench-remote.js";
import "../cloud/command/index.js";
import "../remote/catalog.js";
import "../remote/execution.js";
import "../remote/setup.js";
import {
  captureIo,
  writeActualPipelineCommandModule,
  writeModule,
  writeStudioConfig,
} from "../workbench.test-support.js";

const host = "https://jobs.example.test";
const password = "cd".repeat(32);
const authorization = `Basic ${Buffer.from(`admin:${password}`).toString("base64")}`;

async function startStudio(directory: string, deploymentId: string) {
  const listener = createServer().listen(0, "127.0.0.1");
  await once(listener, "listening");
  const address = listener.address();
  if (!address || typeof address === "string") throw new Error("No test listener address.");
  const port = address.port;
  listener.close();
  await once(listener, "close");
  const child = spawn(
    "bun",
    [resolve("dist/workbench/workbench-bin.js"), "ui", "--railway", "config/tubeless.project.mjs"],
    {
      cwd: directory,
      env: {
        ...process.env,
        PORT: String(port),
        RAILWAY_VOLUME_MOUNT_PATH: directory,
        TUBELESS_STUDIO_PUBLIC_URL: host,
        TUBELESS_STUDIO_PASSWORD: password,
        RAILWAY_DEPLOYMENT_ID: deploymentId,
      },
      stdio: ["ignore", "pipe", "pipe"],
    }
  );
  let logs = "";
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    logs += chunk;
  });
  child.stdout.resume();
  const closed = once(child, "close");
  const stop = async () => {
    child.kill("SIGKILL");
    await closed;
  };
  onTestFinished(stop);
  // Model Railway's HTTPS proxy while still testing the server's public Host check.
  const request: typeof fetch = (url, options) =>
    new Promise((resolve, reject) => {
      const target = new URL(String(url));
      const headers = new Headers(options?.headers);
      headers.set("host", target.host);
      const outgoing = httpRequest(
        {
          host: "127.0.0.1",
          port,
          path: target.pathname + target.search,
          method: options?.method,
          headers: Object.fromEntries(headers),
          signal: options?.signal ?? undefined,
        },
        (response) => {
          resolve(
            new Response(Readable.toWeb(response) as ReadableStream<Uint8Array>, {
              status: response.statusCode,
              headers: { "content-type": response.headers["content-type"] ?? "" },
            })
          );
        }
      );
      outgoing.on("error", reject);
      outgoing.end(typeof options?.body === "string" ? options.body : undefined);
    });
  await vi.waitFor(
    async () => {
      expect(child.exitCode, logs).toBeNull();
      expect((await request(`${host}/healthz`)).status).toBe(200);
    },
    { timeout: 5_000 }
  );
  return { request, stop, logs: () => logs };
}

it("streams live output across windows and cancels an attached Railway run", async () => {
  const cli = pathToFileURL(resolve("dist/cli/cli.js")).href;
  const pipeline = pathToFileURL(resolve("dist/core/pipeline.js")).href;
  const { directory } = await writeModule(`
    import { existsSync } from "node:fs";
    import { join } from "node:path";
    import { definePipelineCommand } from ${JSON.stringify(cli)};
    import { createSteps, definePipeline } from ${JSON.stringify(pipeline)};
    const { step } = createSteps();
    const work = step("work", {
      description: "Emit a burst of trace events while the CLI is attached.",
      run: async (_inputs, context) => {
        while (!existsSync(join(context.cwd, "emit"))) await context.sleep(10, context.signal);
        for (let index = 0; index < 100; index++) context.log.log("line:" + index + ":end");
        context.reportProgress({ completed: 1, total: 2, message: "waiting for cancellation" });
        await context.sleep(60_000, context.signal);
      },
    });
    export const FixtureCommand = definePipelineCommand(definePipeline({ id: "stream", steps: [work] }), {
      params: {},
      reporter: false,
    });
  `);
  await writeStudioConfig(directory);
  const studio = await startStudio(directory, "release-1");
  const controller = new AbortController();
  const direct = ["--host", host, "--provider", "railway"];
  const env = { TUBELESS_STUDIO_PASSWORD: password };
  const attached = captureIo(directory);
  const cursors: number[] = [];
  let executionId: string | undefined;
  const follow = runRemote(
    ["run", "stream", ...direct],
    { ...attached, signal: controller.signal },
    {
      env,
      fetch: (url, init) => {
        const target = new URL(String(url));
        const match = /\/([^/]+)\/events$/.exec(target.pathname);
        if (match) {
          executionId = match[1];
          cursors.push(Number(target.searchParams.get("cursor")));
        }
        return studio.request(url, init);
      },
    }
  );
  try {
    await vi.waitFor(() => expect(attached.output.join("")).toContain(": running"));
    await writeFile(join(directory, "emit"), "");
    await vi.waitFor(() => {
      expect(attached.output.join(""), studio.logs()).toContain("1/2 waiting for cancellation");
    });
    expect(cursors[0]).toBe(0);
    expect(cursors[1]).toBeGreaterThan(0);
    expect(attached.output.join("").match(/line:\d+:end/g)).toEqual(
      Array.from({ length: 100 }, (_, index) => "line:" + index + ":end")
    );
    if (!executionId) throw new Error("No execution was followed.");
    const cancel = captureIo(directory);
    expect(
      await runRemote(["cancel", executionId, "--json", ...direct], cancel, {
        env,
        fetch: studio.request,
      }),
      cancel.errors.join("")
    ).toBe(0);
    expect(JSON.parse(cancel.output.join(""))).toMatchObject({ cancellationRequested: true });
    expect(await follow, attached.errors.join("")).toBe(7);
    expect(attached.output.join("")).toContain("Execution " + executionId + ": cancelled");
  } finally {
    controller.abort();
    await follow;
    await studio.stop();
    await rm(directory, { recursive: true, force: true });
  }
});

it("repairs a terminal status after SQLite temporarily rejects the write", async () => {
  const { directory } = await writeActualPipelineCommandModule();
  await writeStudioConfig(directory);
  const studio = await startStudio(directory, "release-1");
  const db = await openSqliteDatabase(join(directory, "runs.sqlite"), { create: false });
  try {
    db.exec(`CREATE TRIGGER reject_completion BEFORE UPDATE OF state ON tubeless_railway_executions
      WHEN NEW.state = 'completed' BEGIN SELECT RAISE(ABORT, 'test outcome write blocked'); END;`);
    const response = await studio.request(host + HOSTED_EXECUTIONS_PATH, {
      method: "POST",
      headers: { authorization, "content-type": "application/json", "x-tubeless-execution": "1" },
      body: JSON.stringify({
        commandId: "command-fixture",
        values: { message: "CI" },
        idempotencyKey: "write-retry",
      }),
    });
    expect(response.status).toBe(202);
    const { executionId } = await response.json();
    await vi.waitFor(() => expect(studio.logs()).toContain("test outcome write blocked"));
    const read = sqliteStatement(
      db,
      "SELECT state FROM tubeless_railway_executions WHERE execution_id = ?"
    );
    expect(read.all(executionId)).toEqual([{ state: "running" }]);
    const unavailable = await studio.request(`${host}${HOSTED_EXECUTIONS_PATH}/${executionId}`, {
      headers: { authorization },
    });
    expect(unavailable.status).toBe(500);

    db.exec("DROP TRIGGER reject_completion");
    const status = captureIo(directory);
    expect(
      await runRemote(
        ["status", executionId, "--follow", "--json", "--host", host, "--provider", "railway"],
        status,
        {
          env: { TUBELESS_STUDIO_PASSWORD: password },
          fetch: studio.request,
          sleep: async () => {
            throw new Error("The recovered outcome is still running.");
          },
        }
      ),
      status.errors.join("")
    ).toBe(0);
    expect(JSON.parse(status.output.join(""))).toMatchObject({ executionId, state: "completed" });
    expect(read.all(executionId)).toEqual([{ state: "completed" }]);
  } finally {
    db.close();
    await studio.stop();
    await rm(directory, { recursive: true, force: true });
  }
});

it("submits and follows Railway jobs and preserves their receipts after a process is killed", async () => {
  const { directory } = await writeActualPipelineCommandModule();
  await writeStudioConfig(directory);
  const env = { XDG_CONFIG_HOME: join(directory, "config"), TUBELESS_STUDIO_PASSWORD: password };
  const first = await startStudio(directory, "release-1");
  const endpoint = host + HOSTED_EXECUTIONS_PATH;
  const post = {
    method: "POST",
    body: JSON.stringify({
      commandId: "command-fixture",
      values: { message: "CI" },
      idempotencyKey: "guards",
    }),
  };
  expect((await first.request(endpoint, post)).status).toBe(401);
  expect((await first.request(endpoint, { ...post, headers: { authorization } })).status).toBe(403);
  expect(
    (
      await first.request(endpoint, {
        ...post,
        headers: {
          authorization,
          origin: "https://other.example.test",
          "x-tubeless-execution": "1",
        },
      })
    ).status
  ).toBe(403);

  const connection = captureIo(directory);
  expect(
    await runRemote(["connect", host, "--provider", "railway", "--name", "jobs"], connection, {
      env,
      fetch: first.request,
    }),
    connection.errors.join("")
  ).toBe(0);
  let lostReply: { status: number; receipt: unknown } | undefined;
  const loseFirstReply: typeof fetch = async (url, init) => {
    const response = await first.request(url, init);
    if (init?.method === "POST" && !lostReply) {
      lostReply = { status: response.status, receipt: await response.json() };
      throw new Error("lost reply after admission");
    }
    return response;
  };
  const run = [
    "run",
    "command-fixture",
    "--input-file",
    "-",
    "--idempotency-key",
    "ci.1",
    "--json",
  ];
  const submitted = captureIo(directory);
  expect(
    await runRemote([...run, "--remote", "jobs"], submitted, {
      env,
      fetch: loseFirstReply,
      readStdin: async () => '{"message":"CI"}',
    }),
    submitted.errors.join("")
  ).toBe(0);
  const completed = JSON.parse(submitted.output.join(""));
  expect(lostReply).toEqual({ status: 202, receipt: { executionId: completed.executionId } });
  expect(completed).toMatchObject({ state: "completed", runId: expect.any(String) });

  const direct = ["--host", host, "--provider", "railway"];
  const invalid = captureIo(directory);
  expect(
    await runRemote([...run, ...direct], invalid, {
      env,
      fetch: first.request,
      readStdin: async () => '{"message":"different"}',
    })
  ).toBe(6);
  expect(invalid.errors.join("")).toContain(completed.executionId);
  expect(
    await runRemote(["run", "command-fixture", ...direct], invalid, { env, fetch: first.request })
  ).toBe(4);
  expect(invalid.errors.join("")).toContain("message");
  const store = await openSqlitePipelineRunStore(join(directory, "runs.sqlite"), {
    initialize: false,
  });
  try {
    expect(
      (await store.listEvents()).filter(({ name }) => name === "pipeline.started")
    ).toHaveLength(1);
  } finally {
    await store.close();
  }

  await writeFile(join(directory, "wait.json"), '{"message":"interrupt","mode":"wait"}');
  const waitRun = [
    "run",
    "command-fixture",
    "--input-file",
    "wait.json",
    "--idempotency-key",
    "ci.wait",
    "--detach",
    "--json",
    ...direct,
  ];
  const pending = captureIo(directory);
  expect(await runRemote(waitRun, pending, { env, fetch: first.request })).toBe(0);
  const { executionId } = JSON.parse(pending.output.join(""));
  await vi.waitFor(async () => {
    const response = await first.request(`${endpoint}/${executionId}`, {
      headers: { authorization },
    });
    expect(await response.json()).toMatchObject({ state: "running", runId: expect.any(String) });
  });
  await first.stop();

  const second = await startStudio(directory, "release-2");
  const retry = captureIo(directory);
  expect(await runRemote(waitRun, retry, { env, fetch: second.request })).toBe(0);
  expect(JSON.parse(retry.output.join(""))).toEqual({ executionId });
  const status = captureIo(directory);
  expect(
    await runRemote(["status", executionId, "--follow", "--json", "--remote", "jobs"], status, {
      env,
      fetch: second.request,
    })
  ).toBe(6);
  expect(JSON.parse(status.output.join(""))).toMatchObject({
    executionId,
    state: "outcome_unknown",
    reason: "host_terminated",
  });
  const retained = await second.request(`${endpoint}/${completed.executionId}`, {
    headers: { authorization },
  });
  expect(await retained.json()).toEqual({
    ...completed,
    runFollowing: { version: 1, transport: "ndjson" },
  });
  await second.stop();
  await rm(directory, { recursive: true, force: true });
});
