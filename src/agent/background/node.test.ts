import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createNodeAgentEnvironment, type NodeAgentEnvironment } from "../node-environment.js";

const directories: string[] = [];
const environments: NodeAgentEnvironment[] = [];

async function workspace() {
  const cwd = await mkdtemp(join(tmpdir(), "tubeless-bg-"));
  directories.push(cwd);
  return { cwd };
}

function createCapableEnvironment(
  options?: Parameters<typeof createNodeAgentEnvironment>[0]
): NodeAgentEnvironment {
  const environment = createNodeAgentEnvironment({
    backgroundCommands: true,
    ...options,
  });
  environments.push(environment);
  return environment;
}

afterEach(async () => {
  await Promise.all(environments.splice(0).map((environment) => environment.close()));
  await Promise.all(
    directories.splice(0).map((path) => rm(path, { recursive: true, force: true }))
  );
});

describe("node background commands", () => {
  it("requires explicit opt-in and validates configuration options", async () => {
    const defaultEnvironment = createNodeAgentEnvironment();
    expect(defaultEnvironment.backgroundCommands).toBeUndefined();
    await defaultEnvironment.close();

    const optedOut = createNodeAgentEnvironment({ backgroundCommands: false });
    expect(optedOut.backgroundCommands).toBeUndefined();
    await optedOut.close();

    expect(() =>
      createNodeAgentEnvironment({ backgroundCommands: [] as unknown as boolean })
    ).toThrow("boolean or options object");
    expect(() => createNodeAgentEnvironment({ backgroundCommands: { maxConcurrent: 0 } })).toThrow(
      "maxConcurrent"
    );
    expect(() => createNodeAgentEnvironment({ backgroundCommands: { maxRuntimeMs: -1 } })).toThrow(
      "maxRuntimeMs"
    );
    expect(() => createNodeAgentEnvironment({ backgroundCommands: { retentionMs: 0 } })).toThrow(
      "retentionMs"
    );
    expect(() =>
      createNodeAgentEnvironment({ backgroundCommands: { maxRetainedJobs: 0 } })
    ).toThrow("maxRetainedJobs");
    expect(() =>
      createNodeAgentEnvironment({
        backgroundCommands: { unknownOption: 1 } as unknown as { maxConcurrent: number },
      })
    ).toThrow("Unsupported backgroundCommands option");
  });

  it("hands back a running job, reconnects by ID without relaunching, and retains the terminal result", async () => {
    const context = await workspace();
    const environment = createCapableEnvironment();
    const background = environment.backgroundCommands!;

    const started = await background.start(
      {
        command:
          'printf x >> runs; printf partial; while [ ! -f release ]; do sleep 0.02; done; printf " done"; printf "warn" >&2; exit 3',
        waitMs: 120,
      },
      context
    );
    expect(started).toMatchObject({
      status: "running",
      cwd: context.cwd,
      exitCode: null,
      signal: null,
      exitStatusMissing: false,
      truncated: false,
    });
    expect(started.jobId).toMatch(/^bg_/);

    // Disconnect while waiting: cancels only the wait and keeps the owned job alive.
    const disconnect = new AbortController();
    const reason = new Error("client disconnected");
    const detachedWait = Promise.resolve(
      background.wait(
        { jobId: started.jobId, waitMs: 10_000 },
        { ...context, signal: disconnect.signal }
      )
    ).catch((error: unknown) => error);
    setTimeout(() => disconnect.abort(reason), 40);
    expect(await detachedWait).toBe(reason);

    // Reconnect and wait for completion without polling or relaunching.
    const waiting = background.wait({ jobId: started.jobId, waitMs: 10_000 }, context);
    const secondWaiter = background.wait({ jobId: started.jobId, waitMs: 10_000 }, context);
    await writeFile(join(context.cwd, "release"), "go");
    const [firstResult, secondResult] = await Promise.all([waiting, secondWaiter]);
    expect(firstResult).toEqual({
      jobId: started.jobId,
      status: "completed",
      cwd: context.cwd,
      stdout: "partial done",
      stderr: "warn",
      exitCode: 3,
      signal: null,
      exitStatusMissing: false,
      truncated: false,
    });
    expect(secondResult).toEqual(firstResult);
    expect(await readFile(join(context.cwd, "runs"), "utf8")).toBe("x");

    // Subsequent waits and cancels return the retained completed outcome without mutating status.
    expect(await background.wait({ jobId: started.jobId }, context)).toEqual(firstResult);
    expect(await background.cancel({ jobId: started.jobId }, context)).toEqual(firstResult);
  });

  it("finishes fast commands inline and supports waitMs=0 while still failing bad spawns", async () => {
    const context = await workspace();
    const environment = createCapableEnvironment();
    const background = environment.backgroundCommands!;

    const fast = await background.start({ command: "printf ok", waitMs: 5000 }, context);
    expect(fast).toMatchObject({
      status: "completed",
      stdout: "ok",
      stderr: "",
      exitCode: 0,
      signal: null,
      exitStatusMissing: false,
      truncated: false,
    });

    await expect(
      background.start({ command: "true", cwd: "missing", waitMs: 0 }, context)
    ).rejects.toMatchObject({ code: "BASH_FAILED" });
    await expect(
      background.start({ command: "bad\u0000command", waitMs: 0 }, context)
    ).rejects.toMatchObject({ code: "BASH_FAILED" });

    const immediate = await background.start(
      { command: "while [ ! -f done ]; do sleep 0.02; done; printf ready", waitMs: 0 },
      context
    );
    expect(immediate.status).toBe("running");
    await writeFile(join(context.cwd, "done"), "1");
    expect(await background.wait({ jobId: immediate.jobId, waitMs: 5000 }, context)).toMatchObject({
      jobId: immediate.jobId,
      status: "completed",
      stdout: "ready",
      exitCode: 0,
    });
  });

  it("enforces maxConcurrent and releases capacity and owned process groups on cancel", async () => {
    const context = await workspace();
    const environment = createCapableEnvironment({ backgroundCommands: { maxConcurrent: 2 } });
    const background = environment.backgroundCommands!;

    const first = await background.start(
      {
        command: "trap '' TERM; echo $$ > first.pid; sleep 30 & echo $! > child.pid; wait",
        waitMs: 0,
      },
      context
    );
    const second = await background.start({ command: "sleep 30", waitMs: 0 }, context);
    expect(first.status).toBe("running");
    expect(second.status).toBe("running");

    await vi.waitFor(async () => {
      expect((await readFile(join(context.cwd, "first.pid"), "utf8")).trim()).toMatch(/^\d+$/);
      expect((await readFile(join(context.cwd, "child.pid"), "utf8")).trim()).toMatch(/^\d+$/);
    });
    const firstPid = Number((await readFile(join(context.cwd, "first.pid"), "utf8")).trim());
    const childPid = Number((await readFile(join(context.cwd, "child.pid"), "utf8")).trim());

    await expect(
      background.start({ command: "echo blocked", waitMs: 0 }, context)
    ).rejects.toMatchObject({ code: "BACKGROUND_CONCURRENCY_LIMIT" });

    const cancelled = await background.cancel({ jobId: first.jobId }, context);
    expect(cancelled).toMatchObject({
      jobId: first.jobId,
      status: "cancelled",
      signal: "SIGKILL",
      exitStatusMissing: false,
    });
    await vi.waitFor(() => {
      expect(() => process.kill(firstPid, 0)).toThrow();
      expect(() => process.kill(childPid, 0)).toThrow();
    });

    // Capacity is released immediately once cancel finishes draining the process group.
    const third = await background.start({ command: "printf freed", waitMs: 5000 }, context);
    expect(third).toMatchObject({ status: "completed", stdout: "freed", exitCode: 0 });
  });

  it("cleans up when start is aborted before returning a job ID", async () => {
    const context = await workspace();
    const environment = createCapableEnvironment({ backgroundCommands: { maxConcurrent: 1 } });
    const background = environment.backgroundCommands!;
    const controller = new AbortController();
    const reason = new Error("abort start");

    const starting = Promise.resolve(
      background.start(
        { command: "echo $$ > aborted.pid; sleep 30", waitMs: 10_000 },
        { ...context, signal: controller.signal }
      )
    ).catch((error: unknown) => error);

    await vi.waitFor(async () =>
      expect((await readFile(join(context.cwd, "aborted.pid"), "utf8")).trim()).toMatch(/^\d+$/)
    );
    const pid = Number((await readFile(join(context.cwd, "aborted.pid"), "utf8")).trim());
    controller.abort(reason);
    expect(await starting).toBe(reason);
    expect(() => process.kill(pid, 0)).toThrow();

    // Slot was freed and no unreachable job remains active.
    const next = await background.start({ command: "printf slot-ok", waitMs: 5000 }, context);
    expect(next).toMatchObject({ status: "completed", stdout: "slot-ok", exitCode: 0 });
  });

  it("stops jobs that exceed maxRuntimeMs as timed_out distinct from wait timeouts", async () => {
    const context = await workspace();
    const environment = createCapableEnvironment({
      backgroundCommands: { maxConcurrent: 1, maxRuntimeMs: 800 },
    });
    const background = environment.backgroundCommands!;

    const started = await background.start(
      { command: "printf tick; sleep 30", waitMs: 50 },
      context
    );
    expect(started).toMatchObject({
      status: "running",
    });

    const finished = await background.wait({ jobId: started.jobId, waitMs: 5000 }, context);
    expect(finished).toMatchObject({
      jobId: started.jobId,
      status: "timed_out",
    });

    // Timed-out job also released capacity.
    const afterTimeout = await background.start({ command: "printf ok", waitMs: 5000 }, context);
    expect(afterTimeout).toMatchObject({ status: "completed", stdout: "ok", exitCode: 0 });
  });

  it("bounds retained output to 16 KiB across streams and settles escaped descendants", async () => {
    const context = await workspace();
    const environment = createCapableEnvironment();
    const background = environment.backgroundCommands!;

    const noisy = await background.start(
      { command: "printf err >&2; head -c 100000 /dev/zero | tr '\\0' x", waitMs: 5000 },
      context
    );
    expect(noisy.status).toBe("completed");
    expect(noisy.exitCode).toBe(0);
    expect(noisy.truncated).toBe(true);
    expect(Buffer.byteLength(noisy.stdout) + Buffer.byteLength(noisy.stderr)).toBe(16_384);

    // Escaped descendant keeping both pipes open still settles on cancel with truncated=true.
    await symlink(process.execPath, join(context.cwd, "node"));
    const descendant = `
      process.stdout.write("held stdout");
      process.stderr.write("held stderr");
      require("node:fs").writeFileSync("ready", "ready");
      setTimeout(() => {}, 10000);
    `;
    await writeFile(
      join(context.cwd, "launcher.cjs"),
      `
        const child = require("node:child_process").spawn(
          process.execPath, ["-e", ${JSON.stringify(descendant)}],
          { detached: true, stdio: ["ignore", process.stdout, process.stderr] }
        );
        require("node:fs").writeFileSync("descendant.pid", String(child.pid));
        child.unref();
      `
    );
    const escaped = await background.start(
      { command: "exec ./node launcher.cjs", waitMs: 0 },
      context
    );
    try {
      await vi.waitFor(
        async () => expect(await readFile(join(context.cwd, "ready"), "utf8")).toBe("ready"),
        { timeout: 4000 }
      );
      const cancelled = await background.cancel({ jobId: escaped.jobId }, context);
      expect(cancelled).toMatchObject({
        jobId: escaped.jobId,
        status: "cancelled",
        stdout: "held stdout",
        stderr: "held stderr",
        truncated: true,
      });
    } finally {
      const pidText = await readFile(join(context.cwd, "descendant.pid"), "utf8").catch(() => "");
      const pid = Number(pidText);
      if (Number.isSafeInteger(pid) && pid > 0) {
        try {
          process.kill(pid, "SIGKILL");
        } catch {
          // Already exited.
        }
      }
    }
  });

  it("expires retained results by retentionMs and evicts oldest beyond maxRetainedJobs", async () => {
    const context = await workspace();
    const bounded = createCapableEnvironment({
      backgroundCommands: { retentionMs: 60_000, maxRetainedJobs: 2 },
    });
    const boundedBackground = bounded.backgroundCommands!;

    const first = await boundedBackground.start({ command: "printf 1", waitMs: 5000 }, context);
    const second = await boundedBackground.start({ command: "printf 2", waitMs: 5000 }, context);
    const third = await boundedBackground.start({ command: "printf 3", waitMs: 5000 }, context);

    // First was evicted by maxRetainedJobs: 2.
    await expect(boundedBackground.wait({ jobId: first.jobId }, context)).rejects.toMatchObject({
      code: "BACKGROUND_JOB_NOT_FOUND",
    });
    expect(await boundedBackground.wait({ jobId: second.jobId }, context)).toEqual(second);
    expect(await boundedBackground.wait({ jobId: third.jobId }, context)).toEqual(third);

    // Retained jobs expire after retentionMs.
    const expiring = createCapableEnvironment({
      backgroundCommands: { retentionMs: 250, maxRetainedJobs: 4 },
    });
    const expiringBackground = expiring.backgroundCommands!;
    const transient = await expiringBackground.start(
      { command: "printf transient", waitMs: 5000 },
      context
    );
    await vi.waitFor(
      async () => {
        await expect(
          expiringBackground.wait({ jobId: transient.jobId }, context)
        ).rejects.toMatchObject({
          code: "BACKGROUND_JOB_NOT_FOUND",
        });
      },
      { timeout: 2000 }
    );
  });

  it("closes active jobs on close()/asyncDispose and rejects further operations", async () => {
    const context = await workspace();
    let pid = 0;
    const environment = createNodeAgentEnvironment({ backgroundCommands: true });
    {
      await using owned = environment;
      const started = await owned.backgroundCommands!.start(
        { command: "echo $$ > close.pid; sleep 30", waitMs: 0 },
        context
      );
      await vi.waitFor(async () =>
        expect((await readFile(join(context.cwd, "close.pid"), "utf8")).trim()).toMatch(/^\d+$/)
      );
      pid = Number((await readFile(join(context.cwd, "close.pid"), "utf8")).trim());
      expect(started.status).toBe("running");
    }
    expect(() => process.kill(pid, 0)).toThrow();
    await expect(
      environment.backgroundCommands!.start({ command: "echo closed", waitMs: 0 }, context)
    ).rejects.toThrow("closed");
  });

  it("stops leftover background children in the owned process group on normal completion", async () => {
    const context = await workspace();
    const environment = createCapableEnvironment();
    const result = await environment.backgroundCommands!.start(
      { command: "sleep 30 >/dev/null 2>&1 & echo $! > orphan.pid", waitMs: 5000 },
      context
    );
    expect(result).toMatchObject({ status: "completed", exitCode: 0, signal: null });
    const orphanPid = Number((await readFile(join(context.cwd, "orphan.pid"), "utf8")).trim());
    expect(orphanPid).toBeGreaterThan(0);
    await vi.waitFor(() => expect(() => process.kill(orphanPid, 0)).toThrow(), { timeout: 2000 });
  });

  it("stops active jobs on unhandled host SIGTERM while preserving native signal termination", async () => {
    const context = await workspace();
    const { host, closed, jobPid, cleanup } = await spawnShutdownHost(context.cwd, "");
    try {
      host.kill("SIGTERM");
      const exit = await closed;
      expect(exit.signal).toBe("SIGTERM");
      await vi.waitFor(() => expect(() => process.kill(jobPid, 0)).toThrow(), { timeout: 2000 });
    } finally {
      cleanup();
    }
  });

  it.each([
    ["process.once before job start", `process.once("SIGTERM", () => void handleSignal());`, ""],
    [
      "onFirstProcessSignal before job start",
      `onFirstProcessSignal(["SIGINT", "SIGTERM"], () => void handleSignal());`,
      "",
    ],
    [
      "process.prependOnceListener after job start",
      "",
      `process.prependOnceListener("SIGTERM", () => void handleSignal());`,
    ],
  ])("preserves async host cleanup for %s on SIGTERM", async (_label, beforeStart, afterStart) => {
    const context = await workspace();
    const { host, closed, jobPid, cleanup } = await spawnShutdownHost(
      context.cwd,
      beforeStart,
      afterStart
    );
    try {
      host.kill("SIGTERM");
      await vi.waitFor(
        async () => expect(await readFile(join(context.cwd, "cleanup-started"), "utf8")).toBe("1"),
        { timeout: 4000 }
      );
      expect(host.exitCode).toBeNull();
      expect(host.signalCode).toBeNull();
      host.stdin.end();
      const exit = await closed;
      expect(exit).toEqual({ code: 0, signal: null });
      expect(await readFile(join(context.cwd, "cleanup-done"), "utf8")).toBe("1");
      await vi.waitFor(() => expect(() => process.kill(jobPid, 0)).toThrow(), { timeout: 2000 });
    } finally {
      cleanup();
    }
  });

  it("re-raises a second SIGTERM after a one-shot host handler has fired", async () => {
    const context = await workspace();
    const { host, closed, jobPid, cleanup } = await spawnShutdownHost(
      context.cwd,
      `process.once("SIGTERM", () => void handleSignal());`
    );
    try {
      host.kill("SIGTERM");
      await vi.waitFor(
        async () => expect(await readFile(join(context.cwd, "cleanup-started"), "utf8")).toBe("1"),
        { timeout: 4000 }
      );
      host.kill("SIGTERM");
      const exit = await closed;
      expect(exit.signal).toBe("SIGTERM");
      await vi.waitFor(() => expect(() => process.kill(jobPid, 0)).toThrow(), { timeout: 2000 });
    } finally {
      cleanup();
    }
  });
});

async function spawnShutdownHost(cwd: string, beforeStart: string, afterStart = "") {
  const nodeModuleUrl = pathToFileURL(join(process.cwd(), "dist/agent/node.js")).href;
  const signalModuleUrl = pathToFileURL(join(process.cwd(), "dist/cli/cli-signal.js")).href;
  const hostScript = `
    import { writeFile } from "node:fs/promises";
    import { createNodeAgentEnvironment } from ${JSON.stringify(nodeModuleUrl)};
    import { onFirstProcessSignal } from ${JSON.stringify(signalModuleUrl)};
    const env = createNodeAgentEnvironment({ backgroundCommands: true });
    const handleSignal = async () => {
      await writeFile(${JSON.stringify(join(cwd, "cleanup-started"))}, "1");
      await new Promise((resolve) => {
        process.stdin.resume();
        process.stdin.once("end", resolve);
      });
      await env.close();
      await writeFile(${JSON.stringify(join(cwd, "cleanup-done"))}, "1");
      process.exit(0);
    };
    ${beforeStart}
    await env.backgroundCommands.start(
      { command: "echo $$ > job.pid; sleep 30", waitMs: 0 },
      { cwd: ${JSON.stringify(cwd)} }
    );
    ${afterStart}
    await writeFile(${JSON.stringify(join(cwd, "host-ready"))}, "ready");
    setInterval(() => {}, 1000);
  `;
  const host = spawn(process.execPath, ["--input-type=module", "-e", hostScript], {
    cwd,
    stdio: ["pipe", "ignore", "pipe"],
  });
  const closed = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
    host.once("close", (code, signal) => resolve({ code, signal }));
  });
  try {
    await vi.waitFor(
      async () => {
        expect(await readFile(join(cwd, "host-ready"), "utf8")).toBe("ready");
        expect((await readFile(join(cwd, "job.pid"), "utf8")).trim()).toMatch(/^\d+$/);
      },
      { timeout: 4000 }
    );
  } catch (error) {
    host.kill("SIGKILL");
    throw error;
  }
  const jobPid = Number((await readFile(join(cwd, "job.pid"), "utf8")).trim());
  return {
    host,
    closed,
    jobPid,
    cleanup() {
      host.kill("SIGKILL");
      try {
        process.kill(-jobPid, "SIGKILL");
      } catch {
        // Already terminated.
      }
    },
  };
}
