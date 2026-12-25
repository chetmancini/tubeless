import { mkdir, mkdtemp, rm, writeFile, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TUBELESS_WORKBENCH_EXIT_CODE, type WorkbenchCliIo } from "./workbench-shared.js";
import { runUi } from "./workbench-ui.js";
import "../run-store/agents/transcript/ndjson.js";
import "../run-store/run-store-ndjson.js";
import "../run-store/run-store-sqlite.js";
import "../studio/server/listener.js";
import "./railway/executions.js";

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { force: true, recursive: true }))
  );
});

function captureIo(cwd: string): WorkbenchCliIo & { errors: string[]; output: string[] } {
  const errors: string[] = [];
  const output: string[] = [];
  return {
    cwd,
    errors,
    output,
    stderr: {
      write: (chunk) => {
        errors.push(chunk);
      },
    },
    stdout: {
      write: (chunk) => {
        output.push(chunk);
      },
    },
  };
}

async function tempDir(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), "tubeless-ui-"));
  directories.push(directory);
  return directory;
}

async function writeCommandFixture(): Promise<{ directory: string; filePath: string }> {
  const directory = await tempDir();
  const filePath = path.join(directory, "pipeline.mjs");
  const cliModuleUrl = pathToFileURL(path.resolve("dist/cli/cli.js")).href;
  const pipelineModuleUrl = pathToFileURL(path.resolve("dist/core/pipeline.js")).href;
  await writeFile(
    filePath,
    `
      import { definePipelineCommand } from ${JSON.stringify(cliModuleUrl)};
      import { createSteps, definePipeline, requireOutputs } from ${JSON.stringify(pipelineModuleUrl)};
      const { step } = createSteps();
      const work = step("work", {
        run: (_inputs, context) => context.options.message,
      });
      export const CommandPipeline = definePipeline({
        id: "command-fixture",
        steps: [work],
        targets: [work],
        finalize: requireOutputs([work], ({ work }) => work),
      });
      export const FixtureCommand = definePipelineCommand(CommandPipeline, {
          name: "Studio fixture",
          params: {
            message: { type: "string", description: "Message to process." },
          },
          reporter: false,
        }
      );
    `
  );
  return { directory, filePath };
}

async function writeSchemaPipelineFixture(): Promise<{ directory: string; filePath: string }> {
  const directory = await tempDir();
  const filePath = path.join(directory, "pipeline.mjs");
  const pipelineModuleUrl = pathToFileURL(path.resolve("dist/core/pipeline.js")).href;
  await writeFile(
    filePath,
    `
      import { createSteps, definePipeline } from ${JSON.stringify(pipelineModuleUrl)};
      const optionsSchema = {
        "~standard": {
          version: 1,
          vendor: "fixture",
          validate: (value) => ({ value }),
          jsonSchema: { input: () => ({
            type: "object",
            properties: { message: { type: "string" } },
            required: ["message"],
          }) },
        },
      };
      const { step } = createSteps(optionsSchema);
      const work = step("work", { run: (_inputs, context) => context.options.message });
      export const Pipeline = definePipeline({ id: "schema-fixture", steps: [work] });
    `
  );
  return { directory, filePath };
}

async function writeStudioConfig(directory: string): Promise<string> {
  const projectModuleUrl = pathToFileURL(path.resolve("dist/project/project.js")).href;
  const configDirectory = path.join(directory, "config");
  await mkdir(configDirectory);
  const filePath = path.join(configDirectory, "tubeless.project.mjs");
  await writeFile(
    filePath,
    `
    import { defineProject } from ${JSON.stringify(projectModuleUrl)};
    import { FixtureCommand } from "../pipeline.mjs";
    export default defineProject("studio", [FixtureCommand], {
      cwd: "..",
      tracing: {
        exporters: () => {
          const events = [];
          launches.push(events);
          return [{ export: event => { events.push(event); } }];
        },
      },
    });
    export const launches = [];
  `
  );
  return filePath;
}

function studioUrl(output: string): string {
  const url = /Tubeless local studio: (http:\/\/[^\n]+)/.exec(output)?.[1];
  expect(url).toBeDefined();
  return url!;
}

// Each startup or snapshot wait allows 10 s, and some tests run three in a row; keep headroom.
describe("runUi", { timeout: 60_000 }, () => {
  it("prints help and exits 0", async () => {
    const io = captureIo(await tempDir());

    const exitCode = await runUi(["--help"], io);

    expect(exitCode).toBe(TUBELESS_WORKBENCH_EXIT_CODE.success);
    expect(io.output.join("")).toContain("Usage: tubeless ui [options] [project-file]");
    expect(io.output.join("")).toContain("--command <path>");
    expect(io.output.join("")).toContain("--port <number>");
    expect(io.errors).toEqual([]);
  });

  it("rejects a non-integer or out-of-range --port", async () => {
    const directory = await tempDir();
    for (const argv of [
      ["--port", "abc"],
      ["--port=-1"],
      ["--port", "65536"],
      ["--port="],
      ["--port", " "],
      ["--port", "0x10"],
      ["--port", "1e3"],
    ]) {
      const io = captureIo(directory);
      const exitCode = await runUi(argv, io);
      expect(exitCode).toBe(TUBELESS_WORKBENCH_EXIT_CODE.usage);
      expect(io.errors.join("")).toContain("Error: --port must be an integer from 0 to 65535.");
    }
  });

  it("rejects conflicting registration flags", async () => {
    const directory = await tempDir();
    const exportOnly = captureIo(directory);
    expect(await runUi(["--export", "FixtureCommand"], exportOnly)).toBe(
      TUBELESS_WORKBENCH_EXIT_CODE.usage
    );
    expect(exportOnly.errors.join("")).toContain(
      "Error: --export requires exactly one registered --command."
    );

    const exportWithStudio = captureIo(directory);
    expect(
      await runUi(
        ["--export", "FixtureCommand", "--command", "pipeline.mjs", "studio.mjs"],
        exportWithStudio
      )
    ).toBe(TUBELESS_WORKBENCH_EXIT_CODE.usage);
    expect(exportWithStudio.errors.join("")).toContain(
      "Error: --export requires exactly one registered --command."
    );

    const twoStudios = captureIo(directory);
    expect(await runUi(["first.mjs", "second.mjs"], twoStudios)).toBe(
      TUBELESS_WORKBENCH_EXIT_CODE.usage
    );
    expect(twoStudios.errors.join("")).toContain("Error: Pass at most one project file.");

    const duplicate = captureIo(directory);
    expect(await runUi(["--command", "pipeline.mjs", "--command", "pipeline.mjs"], duplicate)).toBe(
      TUBELESS_WORKBENCH_EXIT_CODE.usage
    );
    expect(duplicate.errors.join("")).toContain("is duplicated.");

    const nonLoopback = captureIo(directory);
    expect(await runUi(["--host", "0.0.0.0", "--command", "pipeline.mjs"], nonLoopback)).toBe(
      TUBELESS_WORKBENCH_EXIT_CODE.usage
    );
    expect(nonLoopback.errors.join("")).toContain(
      "Error: Browser-triggered execution requires a loopback --host or authenticated --public-url."
    );
  });

  it("rejects launch registrations for a read-only NDJSON trace", async () => {
    const directory = await tempDir();
    const io = captureIo(directory);

    expect(await runUi(["--trace", "run.ndjson", "--command", "pipeline.mjs"], io)).toBe(
      TUBELESS_WORKBENCH_EXIT_CODE.usage
    );
    expect(io.errors.join("")).toContain(
      "An NDJSON trace is read-only and cannot register launchable commands."
    );

    const malformedPath = path.join(directory, "malformed.ndjson");
    await writeFile(malformedPath, '{"token":"do-not-echo"}\n');
    const malformedIo = captureIo(directory);
    expect(await runUi(["--trace", malformedPath], malformedIo)).toBe(
      TUBELESS_WORKBENCH_EXIT_CODE.load
    );
    expect(malformedIo.errors.join("")).toContain("line 1 is invalid");
    expect(malformedIo.errors.join("")).not.toContain("do-not-echo");
  });

  it("serves an NDJSON trace with history-only capabilities", async () => {
    const directory = await tempDir();
    const tracePath = path.join(directory, "run.ndjson");
    const events = [
      {
        name: "pipeline.started",
        payload: { dryRun: false, planOk: true, stepCount: 0, targetIds: [] },
        pipelineId: "portable",
        runId: "portable-run",
        timestampMs: 1_700_000_000_000,
        version: 2,
      },
      {
        durationMs: 5,
        name: "pipeline.completed",
        payload: {
          dryRun: false,
          errorCount: 0,
          finalized: false,
          status: "completed",
          stepCount: 0,
        },
        pipelineId: "portable",
        runId: "portable-run",
        timestampMs: 1_700_000_000_005,
        version: 2,
      },
    ];
    await writeFile(tracePath, `${events.map((event) => JSON.stringify(event)).join("\n")}\n`);
    const controller = new AbortController();
    const io = { ...captureIo(directory), signal: controller.signal };
    const pending = runUi(["--trace", tracePath, "--port", "0"], io);

    try {
      await vi.waitFor(
        () => expect(io.output.join("")).toContain("Tubeless local studio: http://"),
        { timeout: 10_000 }
      );
      expect(io.output.join("")).toContain(`Trace artifact: ${tracePath}`);
      const url = studioUrl(io.output.join(""));
      await expect(
        fetch(`${url}/api/capabilities`).then((response) => response.json())
      ).resolves.toEqual({ canCancel: false, canClearHistory: false });
      await expect(
        fetch(`${url}/api/snapshot`).then((response) => response.json())
      ).resolves.toMatchObject({
        runs: [expect.objectContaining({ runId: "portable-run", status: "completed" })],
      });
    } finally {
      controller.abort();
      await pending.catch(() => undefined);
    }
    await expect(pending).resolves.toBe(TUBELESS_WORKBENCH_EXIT_CODE.success);
  });

  it("registers studio commands and clears launch bookkeeping after the run settles", async () => {
    const { directory } = await writeCommandFixture();
    const config = await writeStudioConfig(directory);
    const { launches } = (await import(pathToFileURL(config).href)) as {
      launches: { name: string; runId: string }[][];
    };
    const controller = new AbortController();
    const io = { ...captureIo(directory), signal: controller.signal };
    const pending = runUi(
      [
        "--store",
        path.join(directory, "runs.sqlite"),
        "--port",
        "0",
        "config/tubeless.project.mjs",
      ],
      io
    );
    try {
      await vi.waitFor(
        () => expect(io.output.join("")).toContain("Tubeless local studio: http://"),
        { timeout: 10_000 }
      );
      const url = studioUrl(io.output.join(""));
      const payload = (await fetch(`${url}/api/commands`).then((response) => response.json())) as {
        commands: {
          canPlan: boolean;
          id: string;
          name: string;
          parameters: { flag: string; type: string }[];
        }[];
      };

      expect(payload).toEqual({
        commands: [
          expect.objectContaining({
            canPlan: true,
            id: "command-fixture",
            name: "Studio fixture",
          }),
        ],
      });
      expect(payload.commands[0]?.parameters).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ flag: "message", type: "string" }),
          expect.objectContaining({ flag: "target", type: "string" }),
        ])
      );
      expect(payload.commands[0]?.parameters.some(({ flag }) => flag === "resume")).toBe(false);

      const commandId = payload.commands[0]?.id;
      expect(commandId).toBeDefined();
      expect(launches).toEqual([]);
      const launched = await fetch(`${url}/api/commands/${encodeURIComponent(commandId)}/runs`, {
        body: JSON.stringify({ values: { message: "from-studio" } }),
        headers: { "content-type": "application/json", "x-tubeless-studio-launch": "1" },
        method: "POST",
      });
      expect(launched.status).toBe(202);
      const launch = (await launched.json()) as { runId: string };
      await vi.waitFor(
        async () => {
          const snapshot = (await fetch(`${url}/api/snapshot`).then((response) =>
            response.json()
          )) as {
            liveRunIds: string[];
            runs: { runId: string; status: string }[];
          };
          expect(snapshot.runs).toContainEqual(
            expect.objectContaining({ runId: launch.runId, status: "completed" })
          );
          expect(snapshot.liveRunIds).toEqual([]);
          expect(launches).toHaveLength(1);
          expect(launches[0]?.at(-1)).toMatchObject({
            name: "pipeline.completed",
            runId: launch.runId,
          });
        },
        { timeout: 10_000 }
      );
    } finally {
      controller.abort();
      await pending.catch(() => undefined);
    }
    await expect(pending).resolves.toBe(TUBELESS_WORKBENCH_EXIT_CODE.success);
  });

  it("registers a directly exported schema-backed pipeline", async () => {
    const { directory } = await writeSchemaPipelineFixture();
    const controller = new AbortController();
    const io = { ...captureIo(directory), signal: controller.signal };
    const pending = runUi(
      ["--store", path.join(directory, "runs.sqlite"), "--port", "0", "--command", "pipeline.mjs"],
      io
    );
    try {
      await vi.waitFor(
        () => expect(io.output.join("")).toContain("Tubeless local studio: http://"),
        { timeout: 10_000 }
      );
      const url = studioUrl(io.output.join(""));
      await expect(
        fetch(`${url}/api/commands`).then((response) => response.json())
      ).resolves.toEqual({
        commands: [
          expect.objectContaining({
            id: "schema-fixture",
            parameters: expect.arrayContaining([
              expect.objectContaining({ flag: "message", required: true }),
            ]),
          }),
        ],
      });
    } finally {
      controller.abort();
      await pending.catch(() => undefined);
    }
    await expect(pending).resolves.toBe(TUBELESS_WORKBENCH_EXIT_CODE.success);
  });

  it("logs a launch failure once and keeps serving when error reporting itself throws", async () => {
    const directory = await tempDir();
    const filePath = path.join(directory, "pipeline.mjs");
    const cliModuleUrl = pathToFileURL(path.resolve("dist/cli/cli.js")).href;
    const pipelineModuleUrl = pathToFileURL(path.resolve("dist/core/pipeline.js")).href;
    await writeFile(
      filePath,
      `
      import { definePipelineCommand } from ${JSON.stringify(cliModuleUrl)};
      import { createSteps, definePipeline, requireOutputs } from ${JSON.stringify(pipelineModuleUrl)};
      const { step } = createSteps();
      const work = step("work", {
        run: () => {
          throw new Error("intentional launch failure");
        },
      });
      export const CommandPipeline = definePipeline({
        id: "failing-fixture", steps: [work], targets: [work],
        finalize: requireOutputs([work], ({ work }) => work),
      });
      export const FixtureCommand = definePipelineCommand(CommandPipeline, {
          params: {
            message: { type: "string", description: "Message to process." },
          },
          reporter: false,
        }
      );
    `
    );
    await writeStudioConfig(directory);
    const controller = new AbortController();
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const io = {
      ...captureIo(directory),
      signal: controller.signal,
      stderr: {
        write: (_chunk: string): void => {
          throw new Error("EPIPE: broken pipe");
        },
      },
    };
    const pending = runUi(
      [
        "--store",
        path.join(directory, "runs.sqlite"),
        "--port",
        "0",
        "config/tubeless.project.mjs",
      ],
      io
    );

    try {
      await vi.waitFor(
        () => expect(io.output.join("")).toContain("Tubeless local studio: http://"),
        { timeout: 10_000 }
      );
      const url = studioUrl(io.output.join(""));
      const commandId = await fetch(`${url}/api/commands`).then(async (response) => {
        expect(response.status).toBe(200);
        const payload = (await response.json()) as { commands: { id: string }[] };
        return payload.commands[0]?.id;
      });
      expect(commandId).toBe("failing-fixture");
      const launched = await fetch(`${url}/api/commands/${encodeURIComponent(commandId)}/runs`, {
        body: JSON.stringify({ values: { message: "boom" } }),
        headers: { "content-type": "application/json", "x-tubeless-studio-launch": "1" },
        method: "POST",
      });
      // Either the acknowledgement wins the race (202, with the execution
      // failure surfacing afterwards) or the execution rejection wins (500).
      // Both paths must log the failure exactly once without crashing.
      expect([202, 500]).toContain(launched.status);
      await launched.json().catch(() => undefined);
      await vi.waitFor(
        async () => {
          const snapshot = (await fetch(`${url}/api/snapshot`).then((response) =>
            response.json()
          )) as { liveRunIds: string[] };
          expect(snapshot.liveRunIds).toEqual([]);
        },
        { timeout: 10_000 }
      );
      expect(await fetch(`${url}/api/commands`).then((response) => response.status)).toBe(200);
      expect(consoleError).toHaveBeenCalledTimes(1);
      expect(String(consoleError.mock.calls[0]?.[0])).toContain("EPIPE");
    } finally {
      controller.abort();
      await pending.catch(() => undefined);
      consoleError.mockRestore();
      process.off("unhandledRejection", onUnhandled);
    }
    await expect(pending).resolves.toBe(TUBELESS_WORKBENCH_EXIT_CODE.success);
    expect(unhandled).toEqual([]);
  });
});

it("rejects invalid hosting before importing modules or opening stores", async () => {
  const directory = await tempDir();
  const marker = path.join(directory, "imported");
  const store = path.join(directory, "runs.sqlite");
  await writeFile(
    path.join(directory, "project.mjs"),
    `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(marker)}, "imported"); export default {};`
  );
  const previous = process.env.TUBELESS_STUDIO_GATEWAY_TOKEN;
  try {
    for (const [url, token] of [
      ["https://example.test/admin", undefined],
      ["https://example.test/admin", "weak"],
      ["https://example.test/a/../b", "a1".repeat(32)],
      [undefined, "a1".repeat(32)],
    ]) {
      if (token === undefined) delete process.env.TUBELESS_STUDIO_GATEWAY_TOKEN;
      else process.env.TUBELESS_STUDIO_GATEWAY_TOKEN = token;
      const io = captureIo(directory);
      expect(
        await runUi(["--store", store, ...(url ? ["--public-url", url] : []), "project.mjs"], io)
      ).toBe(TUBELESS_WORKBENCH_EXIT_CODE.usage);
      expect(io.errors.join("")).toContain("--public-url");
      if (token) expect(io.errors.join("")).not.toContain(token);
      expect(io.output).toEqual([]);
      await expect(access(marker)).rejects.toThrow();
      await expect(access(store)).rejects.toThrow();
    }
  } finally {
    if (previous === undefined) delete process.env.TUBELESS_STUDIO_GATEWAY_TOKEN;
    else process.env.TUBELESS_STUDIO_GATEWAY_TOKEN = previous;
  }
});
