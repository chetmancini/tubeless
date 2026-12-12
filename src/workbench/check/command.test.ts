import { spawnSync } from "node:child_process";
import { mkdtemp, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readDetectedNodeCheckPlan } from "../../check/node-check.js";
import { runWorkbenchCli } from "../workbench.js";
import { captureIo } from "../workbench.test-support.js";

describe("tubeless check plan", () => {
  let cwd: string;
  beforeEach(async () => {
    cwd = await mkdtemp(join(tmpdir(), "tubeless-check-plan-"));
  });
  afterEach(async () => {
    await rm(cwd, { recursive: true, force: true });
  });

  function write(name: string, contents = "") {
    return writeFile(join(cwd, name), contents);
  }

  it("keeps parser excerpts out of the package executable's output without Bun", async () => {
    await write("package.json", '{"private-marker":}');
    const result = spawnSync(
      process.execPath,
      [resolve("dist/workbench/workbench-launcher.js"), "check", "plan", "--json"],
      { cwd, encoding: "utf8", env: { ...process.env, PATH: cwd } }
    );
    expect(result.status).toBe(4);
    expect(result.stderr).toBe("");
    expect(JSON.parse(result.stdout)).toEqual({
      ok: false,
      error: { message: "Invalid JSON in package.json." },
    });
  });

  async function check(...args: string[]) {
    const io = captureIo(cwd);
    const code = await runWorkbenchCli(["check", ...args], io);
    return { code, stdout: io.output.join(""), stderr: io.errors.join("") };
  }

  it.each([
    ["package-lock.json", "npm", ["npm", "ci"]],
    ["pnpm-lock.yaml", "pnpm", ["pnpm", "install", "--frozen-lockfile"]],
    ["bun.lock", "bun", ["bun", "install", "--frozen-lockfile"]],
    ["yarn.lock", "yarn", ["yarn", "install", "--frozen-lockfile"]],
  ] as const)("returns the detector result for %s", async (lock, manager, install) => {
    await write("package.json", JSON.stringify({ scripts: { test: "node --test" } }));
    await write(lock);
    const result = await check("plan", "--json");
    const plan = await readDetectedNodeCheckPlan(cwd);
    expect(result).toEqual({ code: 0, stdout: JSON.stringify(plan) + "\n", stderr: "" });
    expect(plan.commands).toMatchObject([
      { id: "install", argv: install, dependsOn: [] },
      { id: "test", argv: [manager, "run", "test"], dependsOn: ["install"] },
    ]);
  });

  it.each([process.execPath, "bun"])(
    "previews with %s without loading modules or running scripts",
    async (runtime) => {
      const marker = 'require("node:fs").writeFileSync("executed", "")';
      await write("package.json", JSON.stringify({ scripts: { test: `node -e '${marker}'` } }));
      await write("tubeless.project.ts", 'throw new Error("project imported")');
      await write("vitest.config.ts", 'throw new Error("config imported")');
      await write("tubeless.check.json", "invalid recipe");
      const files = await readdir(cwd);
      const result = spawnSync(
        runtime,
        [resolve("dist/workbench/workbench-launcher.js"), "check", "plan"],
        {
          cwd,
          encoding: "utf8",
        }
      );
      expect(result.status, result.stderr).toBe(0);
      expect(result.stderr).toBe("");
      expect(result.stdout).toContain("preview only");
      expect(result.stdout).toContain("npm run test");
      expect(result.stdout).toContain("Uses package.json script test.");
      expect(result.stdout).not.toContain(marker);
      expect(result.stdout).not.toContain("Warning");
      expect(await readdir(cwd)).toEqual(files);
    }
  );

  it("explains unlocked installs, manager versions and prerequisites", async () => {
    await write(
      "package.json",
      JSON.stringify({
        packageManager: "pnpm@10.1.0",
        devDependencies: { vitest: "*" },
      })
    );
    const { code, stdout, stderr } = await check("plan");
    expect(code).toBe(0);
    expect(stderr).toBe("");
    expect(stdout).toContain("pnpm@10.1.0");
    expect(stdout).toContain("pnpm install");
    expect(stdout).toContain("may resolve new dependency versions");
    expect(stdout).toContain("pnpm exec vitest run  (requires install)");
    expect(stdout).toContain("Detected vitest dependency.");
  });

  it.each([{}, { scripts: { test: 'echo "Error: no test specified" && exit 1' } }])(
    "reports an empty preview for %j",
    async (metadata) => {
      await write("package.json", JSON.stringify(metadata));
      expect(await check("plan")).toEqual({
        code: 0,
        stdout: expect.stringContaining("No checks detected."),
        stderr: "",
      });
      const result = await check("plan", "--json");
      expect(result.code).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({
        recipe: "detected-node-check-v1",
        commands: [],
      });
    }
  );

  it.each([
    ["missing metadata", async () => {}, 2, "Could not read package.json"],
    ["malformed JSON", () => write("package.json", '{"private-marker":}'), 4, "Invalid JSON"],
    ["invalid metadata", () => write("package.json", "null"), 4, "Invalid package.json"],
    ["oversized metadata", () => write("package.json", " ".repeat(65537)), 4, "oversized"],
    ["symlink", () => symlink("other", join(cwd, "package.json")), 4, "Invalid or oversized"],
    [
      "mixed lockfiles",
      async () => {
        await write("package.json", "{}");
        await write("bun.lock");
        await write("yarn.lock");
      },
      4,
      "Conflicting package manager",
    ],
    [
      "ambiguous test runner",
      async () => {
        await write("package.json", "{}");
        await write("jest.config.ts");
        await write("vitest.config.ts");
      },
      4,
      "Define a test script",
    ],
  ] as const)("reports %s without leaking metadata", async (_, setup, code, message) => {
    await setup();
    const human = await check("plan");
    expect(human).toEqual({ code, stdout: "", stderr: expect.stringContaining(message) });
    expect(human.stderr).not.toContain("private-marker");
    const json = await check("plan", "--json");
    expect(json.code).toBe(code);
    expect(json.stderr).toBe("");
    expect(json.stdout).not.toContain("private-marker");
    expect(JSON.parse(json.stdout)).toEqual({
      ok: false,
      error: { message: expect.stringContaining(message) },
    });
  });

  it("shows help without reading package.json", async () => {
    expect(await check("--help")).toEqual({
      code: 0,
      stdout: expect.stringContaining("tubeless check plan [--json]"),
      stderr: "",
    });
  });

  it.each([[], ["run"], ["plan", "."], ["plan", "--execute"]])(
    "rejects unsupported arguments before discovery (%#)",
    async (...args) => {
      expect(await check(...args)).toEqual({
        code: 1,
        stdout: "",
        stderr: expect.stringContaining("Usage: tubeless check plan"),
      });
    }
  );
});
