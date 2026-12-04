import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CheckProcessOutcome } from "../utilities/check-report.js";
import {
  digestNodeCheckFileInventory,
  type NodeCheckFileInventory,
  type NodeCheckFileRequest,
} from "../utilities/node-check/files.js";
import { resolveNodeCheckPlan, type NodeCheckPlan } from "../utilities/node-check/plan.js";
import { digestNodeCheckPlan } from "../utilities/reproduction-manifest.js";
import * as checkProcess from "./process.js";
import { fileDigest, repositoryPath, requireRegularFile } from "./file-evidence-guards.js";
import { runVitestFiles } from "./vitest-files.js";

type VitestCommand = Extract<NodeCheckPlan["commands"][number], { kind: "vitest" }>;
type FileState = "passed" | "failed" | "skipped";
type Handler = (transport: string) => Promise<void>;

const roots: string[] = [];

async function fixture(): Promise<string> {
  const root = await realpath(await mkdtemp(join(tmpdir(), "vitest-files-guards-")));
  roots.push(root);
  return root;
}

const plan = resolveNodeCheckPlan(
  {
    version: 1,
    toolchain: { node: "24", bun: "1.4.4" },
    checks: [{ id: "test", vitest: { report: ".tubeless-reports/vitest.json" } }],
  },
  { packageManager: "bun@1.4.4", devDependencies: { vitest: "5.1.0" } }
);
const command = plan.commands.find(
  (candidate): candidate is VitestCommand => candidate.kind === "vitest"
)!;
const planDigest = await digestNodeCheckPlan(plan);
const log = { log() {}, error() {}, warn() {} };
const cwd = process.cwd();
const inventoryRequest: NodeCheckFileRequest = { version: 1, stepId: "test", mode: "inventory" };
const fullRequest: NodeCheckFileRequest = { version: 1, stepId: "test", mode: "full" };
const selectedRequest: NodeCheckFileRequest = {
  version: 1,
  stepId: "test",
  mode: "selected",
  files: ["src/a.test.ts"],
};

const exited = (exitCode = 0): CheckProcessOutcome => ({
  status: "exited",
  exitCode,
  signal: null,
  outputComplete: true,
});
const cancelled: CheckProcessOutcome = {
  status: "cancelled",
  exitCode: null,
  signal: null,
  outputComplete: false,
};

function inventory(overrides: Partial<NodeCheckFileInventory> = {}): NodeCheckFileInventory {
  return {
    version: 1,
    complete: true,
    files: ["src/a.test.ts", "src/b.test.ts"],
    stepId: "test",
    planDigest,
    source: { commit: null, treeSha: null, lockfileDigest: "A".repeat(43) },
    toolchain: { node: "24.0.0", bun: "1.4.4", vitest: "5.1.0", platform: "linux", arch: "x64" },
    configuration: null,
    ...overrides,
  };
}

function completion(path: string, state: FileState = "passed") {
  return { path, state, durationMs: state === "skipped" ? null : 1 };
}

function stubProcess(handler: Handler, outcome: CheckProcessOutcome = exited()) {
  const transports: string[] = [];
  vi.spyOn(checkProcess, "runCheckProcess").mockImplementation(async (argv) => {
    const transport = argv[2];
    transports.push(transport);
    await handler(transport);
    return outcome;
  });
  return transports;
}

function writeObservation(value: unknown): Handler {
  return (transport) => writeFile(join(transport, "result.json"), JSON.stringify(value));
}

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("runVitestFiles", () => {
  it("accepts complete inventory evidence and removes the transport directory", async () => {
    const evidence = inventory();
    const transports = stubProcess(
      writeObservation({ inventory: evidence, execution: null, error: null })
    );

    const result = await runVitestFiles(command, inventoryRequest, plan, planDigest, { cwd, log });

    expect(result.process).toEqual(exited());
    expect(result.inventory).toEqual(evidence);
    expect(result.inventoryDigest).toBe(await digestNodeCheckFileInventory(evidence));
    expect(result.execution).toBeNull();
    expect(result.evidenceError).toBeUndefined();
    expect(transports).toHaveLength(1);
    expect(existsSync(transports[0])).toBe(false);
  });

  it("writes the runner input contract", async () => {
    let input: unknown;
    stubProcess(async (transport) => {
      input = JSON.parse(await readFile(join(transport, "input.json"), "utf8"));
      await writeObservation({ inventory: inventory(), execution: null, error: null })(transport);
    });

    await runVitestFiles(command, inventoryRequest, plan, planDigest, { cwd, log }, "A".repeat(43));

    expect(input).toEqual({
      argv: command.argv,
      request: inventoryRequest,
      reportPath: command.report.path,
      version: command.report.version,
      planDigest,
      bun: plan.toolchain.bun,
      expectedInventoryDigest: "A".repeat(43),
    });
  });

  it.each([
    { scope: "full", request: fullRequest, files: ["src/a.test.ts", "src/b.test.ts"] },
    { scope: "selected", request: selectedRequest, files: ["src/a.test.ts"] },
  ])("accepts complete $scope execution evidence", async ({ request, files }) => {
    stubProcess(
      writeObservation({
        inventory: inventory(),
        execution: { complete: true, files: files.map((path) => completion(path)) },
        error: null,
      })
    );

    const result = await runVitestFiles(command, request, plan, planDigest, { cwd, log });

    expect(result.evidenceError).toBeUndefined();
    expect(result.execution).toEqual({
      complete: true,
      files: files.map((path) => completion(path)),
    });
  });

  it("marks an execution incomplete when discovered files are missing from evidence", async () => {
    stubProcess(
      writeObservation({
        inventory: inventory(),
        execution: { complete: true, files: [completion("src/a.test.ts")] },
        error: null,
      })
    );

    const result = await runVitestFiles(command, fullRequest, plan, planDigest, { cwd, log });

    expect(result.execution).toEqual({ complete: false, files: [completion("src/a.test.ts")] });
    expect(result.evidenceError).toBe(
      "Vitest file evidence cannot establish a complete check for the requested scope."
    );
  });

  it("requires passed evidence when the process exits cleanly", async () => {
    stubProcess(
      writeObservation({
        inventory: inventory(),
        execution: {
          complete: true,
          files: [completion("src/a.test.ts", "skipped"), completion("src/b.test.ts", "failed")],
        },
        error: null,
      })
    );

    const result = await runVitestFiles(command, fullRequest, plan, planDigest, { cwd, log });

    expect(result.evidenceError).toBe(
      "Vitest file evidence cannot establish a complete check for the requested scope."
    );
  });

  it("requires file evidence when a clean process reports none", async () => {
    stubProcess(writeObservation({ inventory: inventory(), execution: null, error: null }));

    const result = await runVitestFiles(command, fullRequest, plan, planDigest, { cwd, log });

    expect(result.execution).toBeNull();
    expect(result.evidenceError).toBe(
      "Vitest file evidence cannot establish a complete check for the requested scope."
    );
  });

  it("keeps native process failures independent of file evidence", async () => {
    stubProcess(
      writeObservation({ inventory: inventory(), execution: null, error: null }),
      exited(1)
    );

    const result = await runVitestFiles(command, fullRequest, plan, planDigest, { cwd, log });

    expect(result.process).toMatchObject({ status: "exited", exitCode: 1 });
    expect(result.evidenceError).toBeUndefined();
  });

  it("keeps cancellation independent of file evidence", async () => {
    stubProcess(
      writeObservation({ inventory: inventory(), execution: null, error: null }),
      cancelled
    );

    const result = await runVitestFiles(command, fullRequest, plan, planDigest, { cwd, log });

    expect(result.process).toEqual(cancelled);
    expect(result.evidenceError).toBeUndefined();
  });

  it("surfaces a runner error as evidence", async () => {
    stubProcess(
      writeObservation({
        inventory: inventory(),
        execution: null,
        error: "Unsupported Vitest configuration.",
      })
    );

    const result = await runVitestFiles(command, inventoryRequest, plan, planDigest, { cwd, log });

    expect(result.evidenceError).toBe("Unsupported Vitest configuration.");
  });

  it("rejects inventory that changed after partition planning", async () => {
    const evidence = inventory();
    const matching = await digestNodeCheckFileInventory(evidence);
    const transports = stubProcess(
      writeObservation({ inventory: evidence, execution: null, error: null })
    );

    const accepted = await runVitestFiles(
      command,
      inventoryRequest,
      plan,
      planDigest,
      { cwd, log },
      matching
    );
    const changed = await runVitestFiles(
      command,
      inventoryRequest,
      plan,
      planDigest,
      { cwd, log },
      "A".repeat(43)
    );

    expect(accepted.evidenceError).toBeUndefined();
    expect(changed.inventoryDigest).toBe(matching);
    expect(changed.evidenceError).toBe("Vitest inventory changed after partition planning.");
    expect(transports).toHaveLength(2);
  });

  it.each<[string, Partial<NodeCheckFileInventory>]>([
    ["plan digest", { planDigest: "A".repeat(43) }],
    ["step", { stepId: "types" }],
    [
      "commit",
      {
        source: {
          commit: "a".repeat(40),
          treeSha: null,
          lockfileDigest: "A".repeat(43),
        },
      },
    ],
    [
      "tree",
      {
        source: {
          commit: null,
          treeSha: "b".repeat(40),
          lockfileDigest: "A".repeat(43),
        },
      },
    ],
  ])("rejects an observation whose %s changed after planning", async (_label, overrides) => {
    stubProcess(
      writeObservation({ inventory: inventory(overrides), execution: null, error: null })
    );

    const result = await runVitestFiles(command, inventoryRequest, plan, planDigest, { cwd, log });

    expect(result.inventory).toBeNull();
    expect(result.inventoryDigest).toBeNull();
    expect(result.evidenceError).toBe("Vitest observation does not match the local check context.");
  });

  it("rejects a different Vitest version", async () => {
    stubProcess(writeObservation({ inventory: inventory(), execution: null, error: null }));
    const drifted = {
      ...command,
      report: { ...command.report, version: "5.1.1" },
    } as unknown as VitestCommand;

    const result = await runVitestFiles(drifted, inventoryRequest, plan, planDigest, { cwd, log });

    expect(result.inventory).toBeNull();
    expect(result.evidenceError).toBe("Vitest observation does not match the local check context.");
  });

  it.each<[string, unknown, string]>([
    [
      "missing fields",
      { inventory: inventory(), execution: null },
      "Invalid Vitest file observation fields.",
    ],
    [
      "extra fields",
      { inventory: inventory(), execution: null, error: null, extra: true },
      "Invalid Vitest file observation fields.",
    ],
    [
      "a non-string error",
      { inventory: inventory(), execution: null, error: 1 },
      "Invalid Vitest file observation.",
    ],
    [
      "a missing inventory",
      { inventory: null, execution: null, error: null },
      "Missing Vitest file inventory.",
    ],
    [
      "an incomplete inventory",
      { inventory: { ...inventory(), complete: false }, execution: null, error: null },
      "Expected a complete v1 Vitest file inventory.",
    ],
    [
      "an invalid execution",
      {
        inventory: inventory(),
        execution: {
          complete: true,
          files: [{ path: "../outside.test.ts", state: "passed", durationMs: 1 }],
        },
        error: null,
      },
      "Invalid Vitest file completion.",
    ],
  ])("rejects an observation with %s", async (_label, observation, message) => {
    stubProcess(writeObservation(observation));

    const result = await runVitestFiles(command, inventoryRequest, plan, planDigest, { cwd, log });

    expect(result.process).toEqual(exited());
    expect(result.inventory).toBeNull();
    expect(result.inventoryDigest).toBeNull();
    expect(result.execution).toBeNull();
    expect(result.evidenceError).toBe(message);
  });

  it("reports missing result files as unavailable evidence", async () => {
    stubProcess(async () => {});

    const result = await runVitestFiles(command, inventoryRequest, plan, planDigest, { cwd, log });

    expect(result.inventory).toBeNull();
    expect(result.evidenceError).toBe("Vitest file evidence is missing.");
  });

  it("reports malformed result JSON as invalid evidence", async () => {
    stubProcess((transport) => writeFile(join(transport, "result.json"), "{"));

    const result = await runVitestFiles(command, inventoryRequest, plan, planDigest, { cwd, log });

    expect(result.inventory).toBeNull();
    expect(result.evidenceError).toEqual(expect.any(String));
  });

  it.runIf(process.platform !== "win32")("does not follow a symlinked result file", async () => {
    stubProcess((transport) => symlink("input.json", join(transport, "result.json")));

    const result = await runVitestFiles(command, inventoryRequest, plan, planDigest, { cwd, log });

    expect(result.inventory).toBeNull();
    expect(result.evidenceError).toBe("Vitest file evidence is malformed.");
  });
});

describe("repositoryPath", () => {
  it("returns the repository-relative identity of an absolute in-root file", async () => {
    const root = await fixture();
    await mkdir(join(root, "spec"));
    await writeFile(join(root, "spec/a.test.ts"), "");

    expect(repositoryPath(root, join(root, "spec/a.test.ts"))).toBe("spec/a.test.ts");
  });

  it("rejects non-absolute and out-of-root module IDs", async () => {
    const root = await fixture();

    expect(() => repositoryPath(root, "spec/a.test.ts")).toThrow(/invalid or out-of-root/);
    expect(() => repositoryPath(root, join(root, "..", "outside.test.ts"))).toThrow(
      /invalid or out-of-root/
    );
  });

  it.runIf(process.platform !== "win32")(
    "rejects module IDs that cannot be repository-relative paths",
    async () => {
      const root = await fixture();

      expect(() => repositoryPath(root, join(root, "spec\\a.test.ts"))).toThrow(
        /invalid or out-of-root/
      );
      expect(() => repositoryPath(root, join(root, "spec:a.test.ts"))).toThrow(
        /invalid or out-of-root/
      );
    }
  );
});

describe("requireRegularFile", () => {
  it("accepts a regular file", async () => {
    const root = await fixture();
    await writeFile(join(root, "a.test.ts"), "");

    await expect(requireRegularFile(root, "a.test.ts")).resolves.toBeUndefined();
  });

  it("rejects a directory", async () => {
    const root = await fixture();
    await mkdir(join(root, "spec"));

    await expect(requireRegularFile(root, "spec")).rejects.toThrow(/regular file without symlinks/);
  });

  it.runIf(process.platform !== "win32")("rejects a symlinked file", async () => {
    const root = await fixture();
    await writeFile(join(root, "a.test.ts"), "");
    await symlink("a.test.ts", join(root, "alias.test.ts"));

    await expect(requireRegularFile(root, "alias.test.ts")).rejects.toThrow(
      /regular file without symlinks/
    );
  });
});

describe("fileDigest", () => {
  it("records the compact SHA-256 identity of a file", async () => {
    const root = await fixture();
    await writeFile(join(root, "abc.txt"), "abc");

    expect(await fileDigest(join(root, "abc.txt"))).toBe(
      "ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0"
    );
  });

  it("streams files larger than one read chunk", async () => {
    const root = await fixture();
    const content = "vitest-file-digest\n".repeat(10_000);
    await writeFile(join(root, "large.txt"), content);

    expect(await fileDigest(join(root, "large.txt"))).toBe(
      createHash("sha256").update(content).digest("base64url")
    );
  });
});
