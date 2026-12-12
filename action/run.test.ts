import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveTubelessInvocation, runAction } from "./run.js";

describe("action CLI adapter", () => {
  it("prefers a local tubeless install, then a built launcher", () => {
    const cwd = "/work";
    expect(resolveTubelessInvocation(cwd, () => false)).toEqual({
      command: "bunx",
      args: ["tubeless"],
    });
    expect(resolveTubelessInvocation(cwd, () => true)).toEqual({
      command: `${cwd}/node_modules/.bin/tubeless`,
      args: [],
    });
    expect(
      resolveTubelessInvocation(cwd, (path) =>
        path.endsWith("dist/workbench/workbench-launcher.js")
      )
    ).toEqual({
      command: "bun",
      args: [`${cwd}/dist/workbench/workbench-launcher.js`],
    });
  });

  it("keeps both tokens out of pipeline subprocesses while passing ordinary variables", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "tubeless-action-"));
    try {
      const launcher = join(cwd, "dist", "workbench");
      const summary = join(cwd, "summary.md");
      await mkdir(launcher, { recursive: true });
      await writeFile(
        join(launcher, "workbench-launcher.js"),
        `
        const { CONTROL, GITHUB_TOKEN, INPUT_CLOUD_TOKEN } = process.env;
        console.log(JSON.stringify([process.argv[2], CONTROL, GITHUB_TOKEN, INPUT_CLOUD_TOKEN]));
      `
      );
      const code = await runAction(
        {
          PATH: process.env.PATH,
          INPUT_PIPELINE: "orders",
          INPUT_MODE: "dry-run",
          INPUT_COMMENT: "false",
          GITHUB_STEP_SUMMARY: summary,
          GITHUB_TOKEN: "github-secret",
          INPUT_CLOUD_TOKEN: "cloud-secret",
          CONTROL: "visible",
        },
        cwd
      );
      expect(code).toBe(0);
      const report = await readFile(summary, "utf8");
      for (const command of ["plan", "graph", "run"]) {
        expect(report).toContain(JSON.stringify([command, "visible", null, null]));
      }
      expect(report).not.toContain("github-secret");
      expect(report).not.toContain("cloud-secret");
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});
