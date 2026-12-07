import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  createCloudNodeCheckBisectRunner,
  createLocalNodeCheckBisectRunner,
  readNodeCheckBisectCommits,
  readNodeCheckGitDiff,
} from "./node-check.js";

const roots: string[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function temp() {
  const root = await mkdtemp(join(tmpdir(), "check-bisect-test-"));
  roots.push(root);
  return root;
}

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", ["-c", "core.hooksPath=/dev/null", ...args], {
    cwd,
    encoding: "utf8",
  }).trim();
}

describe.skipIf(process.platform === "win32")("Git-backed checks", () => {
  let cwd: string;
  let first: string;
  let second: string;
  let third: string;
  let last: string;

  beforeAll(async () => {
    cwd = await mkdtemp(join(tmpdir(), "check-bisect-history-"));
    git(cwd, "init", "-q", "--template=");
    git(cwd, "config", "user.email", "fixture@example.test");
    git(cwd, "config", "user.name", "Fixture");
    git(cwd, "config", "commit.gpgsign", "false");
    const commit = (message: string) => {
      git(cwd, "add", ".");
      git(cwd, "commit", "-qm", message);
      return git(cwd, "rev-parse", "HEAD");
    };
    await writeFile(join(cwd, " old.js"), "export const value = 1;");
    await writeFile(join(cwd, "state"), "good");
    first = commit("good");
    git(cwd, "mv", " old.js", "nèw.js");
    second = commit("rename");
    await writeFile(join(cwd, "state"), "bad");
    third = commit("bad");
    await mkdir(join(cwd, "nested"));
    await writeFile(join(cwd, "nested", "unrelated"), "");
    last = commit("still bad");
    await writeFile(join(cwd, "state"), "uncommitted");
  });

  afterAll(async () => {
    if (cwd) await rm(cwd, { recursive: true, force: true });
  });

  it("reads exact paths and the inclusive first-parent range", async () => {
    const context = { cwd };

    expect(await readNodeCheckGitDiff({ cwd: join(cwd, "nested") }, first, second)).toEqual([
      " old.js",
      "nèw.js",
    ]);
    expect(await readNodeCheckGitDiff(context, first, first)).toEqual([]);
    const commits = await readNodeCheckBisectCommits(context, first, "HEAD");
    expect(commits).toEqual([first, second, third, last]);
    await expect(readNodeCheckBisectCommits(context, last, first)).rejects.toThrow(/first-parent/);
  });

  it("runs the pinned commit in a fresh checkout", async () => {
    vi.stubEnv("GIT_DIR", join(cwd, ".git"));
    const run = createLocalNodeCheckBisectRunner({
      cwd,
      argv: [
        process.execPath,
        "-e",
        `
        const fs = require("node:fs");
        const state = fs.readFileSync("state", "utf8");
        fs.writeFileSync("state", "changed by probe");
        process.exitCode = state === "bad" && !process.env.GIT_DIR ? 1 : 125;
      `,
      ],
    });
    expect(await run(third)).toBe("failed");
    expect(git(cwd, "rev-parse", "HEAD")).toBe(last);
    expect(await readFile(join(cwd, "state"), "utf8")).toBe("uncommitted");
  });

  it("classifies a process that cannot start as inconclusive", async () => {
    const broken = createLocalNodeCheckBisectRunner({ cwd, argv: [join(cwd, "missing-program")] });
    expect(await broken(first)).toBe("inconclusive");
  });
});

it.skipIf(process.platform === "win32")(
  "requires a completed Cloud verdict from the pinned commit",
  async () => {
    const cwd = await temp();
    const commit = "a".repeat(40);
    await writeFile(
      join(cwd, "tubeless"),
      `#!/bin/sh
    test "$1 $2 $3 $4 $5 $6" = "cloud run --id=predicate --workspace=checks --ref=${commit} --json" || exit 2
    printf '%s' "$BISECT_TEST_RESPONSE"
  `,
      { mode: 0o755 }
    );
    vi.stubEnv("PATH", cwd + delimiter + process.env.PATH);
    const run = createCloudNodeCheckBisectRunner({
      cwd,
      workspace: "checks",
      pipelineId: "predicate",
    });
    const output = { status: "completed", pipelineId: "predicate", commit, result: "failed" };
    vi.stubEnv("BISECT_TEST_RESPONSE", JSON.stringify(output));
    expect(await run(commit)).toBe("failed");
    for (const patch of [{ commit: "b".repeat(40) }, { status: "failed" }, { result: null }]) {
      vi.stubEnv("BISECT_TEST_RESPONSE", JSON.stringify({ ...output, ...patch }));
      expect(await run(commit)).toBe("inconclusive");
    }
  }
);
