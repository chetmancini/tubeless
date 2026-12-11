import { cp, readFile } from "node:fs/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseReproductionManifest } from "../../utilities/reproduction-manifest.js";
import * as checkProcess from "../process.js";
import { prepareReproductionPlan, withReproductionWorkspace } from "./source.js";

const pinned = new URL(
  "../../../fixtures/reproduction/node-check-failure-v1.json",
  import.meta.url
);
const fixture = new URL("../../../scripts/fixtures/node-check/", import.meta.url);
const exited = { status: "exited", exitCode: 0, signal: null, outputComplete: true } as const;
const nativeRun = checkProcess.runCheckProcess;

afterEach(() => {
  vi.restoreAllMocks();
});

async function prepare(
  listTree: typeof checkProcess.runCheckProcess,
  signal = new AbortController().signal
) {
  const manifest = await parseReproductionManifest(await readFile(pinned));
  const { commit, treeSha } = manifest.source;
  vi.spyOn(checkProcess, "runCheckProcess").mockImplementation(async (argv, timeout, options) => {
    if (argv.includes("ls-tree")) return listTree(argv, timeout, options);
    if (argv.includes("rev-parse")) options.stdout?.(`${commit}\n${treeSha}\n`);
    if (argv.includes("write-tree")) options.stdout?.(`${treeSha}\n`);
    if (argv.includes("checkout")) await cp(fixture, options.cwd, { recursive: true });
    return exited;
  });
  return withReproductionWorkspace(signal, (location) =>
    prepareReproductionPlan(manifest, location, manifest.nodeCheck.digest)
  );
}

describe.skipIf(process.platform === "win32")("reproduction tree validation", () => {
  it("streams more than 128 KiB of regular file modes across chunk boundaries", async () => {
    const plan = await prepare((_, timeout, options) => {
      options.stdout?.("1007");
      return nativeRun(
        [process.execPath, "-e", 'process.stdout.write("55\\n" + "100644\\n".repeat(20000))'],
        timeout,
        options
      );
    });
    expect(plan.recipe).toBe("node-check-v1");
  });

  it.each(["120000\n", "160000\n", "100644", "1006444\n", "\n"])(
    "rejects a late unsupported or malformed mode %j",
    async (tail) => {
      await expect(
        prepare(async (_, __, options) => {
          options.stdout?.("100755\n".repeat(20_000));
          options.stdout?.(tail);
          return exited;
        })
      ).rejects.toThrow("Unsupported Git tree");
    }
  );

  it.each([{ outputComplete: false }, { exitCode: 1 }])(
    "rejects a failed inspection despite valid modes %j",
    async (outcome) => {
      await expect(
        prepare(async (_, __, options) => {
          options.stdout?.("100644\n");
          return { ...exited, ...outcome };
        })
      ).rejects.toThrow("Cannot inspect the recorded Git tree");
    }
  );

  it("propagates cancellation during inspection", async () => {
    const controller = new AbortController();
    await expect(
      prepare(async () => {
        controller.abort(new Error("Cancelled tree inspection"));
        return exited;
      }, controller.signal)
    ).rejects.toThrow("Cancelled tree inspection");
  });
});
