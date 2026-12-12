import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { captureSignalListeners } from "../cli/cli-signal.test-support.js";
import { TUBELESS_WORKBENCH_EXIT_CODE, runWorkbenchCli } from "./workbench.js";
import {
  captureIo,
  writeActualPipelineCommandModule,
  writeActualPipelineModule,
} from "./workbench.test-support.js";

describe("workbench CLI lifecycle", () => {
  it("uses stable validation, planning, execution, and cancellation exit codes", async () => {
    const { directory } = await writeActualPipelineCommandModule();
    const validationIo = captureIo(directory);
    const planningIo = captureIo(directory);
    const executionIo = captureIo(directory);
    const cancellationIo = captureIo(directory);

    const validationExit = await runWorkbenchCli(["run", "pipeline.mjs"], validationIo);
    const planningExit = await runWorkbenchCli(
      ["plan", "pipeline.mjs", "--target", "work", "--target", "work"],
      planningIo
    );
    const executionExit = await runWorkbenchCli(
      ["run", "pipeline.mjs", "--", "--message", "hello", "--mode", "failure"],
      executionIo
    );
    const cancellationExit = await runWorkbenchCli(
      ["run", "pipeline.mjs", "--", "--message", "hello", "--mode", "cancel"],
      cancellationIo
    );

    expect(validationExit).toBe(TUBELESS_WORKBENCH_EXIT_CODE.validation);
    expect(validationIo.errors.join("")).toContain("Missing required option --message");
    expect(planningExit).toBe(TUBELESS_WORKBENCH_EXIT_CODE.planning);
    expect(planningIo.output.join("")).toContain("TUBELESS_PLANNING_TARGET_SELECTION_DUPLICATE");
    expect(executionExit).toBe(TUBELESS_WORKBENCH_EXIT_CODE.execution);
    expect(executionIo.errors.join("")).toContain("TUBELESS_STEP_FAILED");
    expect(executionIo.errors.join("")).toContain("intentional command failure");
    // The fixture's requireOutputs finalizer failure is a consequence, not a second cause.
    expect(executionIo.errors.join("")).not.toContain("Required pipeline outputs missing");
    expect(cancellationExit).toBe(TUBELESS_WORKBENCH_EXIT_CODE.cancellation);
    expect(cancellationIo.errors.join("")).toContain("TUBELESS_RUN_CANCELLED");
  });

  it("prints command help only through the application-argument boundary", async () => {
    const { directory } = await writeActualPipelineCommandModule();
    const workbenchHelpIo = captureIo(directory);
    const commandHelpIo = captureIo(directory);

    expect(await runWorkbenchCli(["run", "--help"], workbenchHelpIo)).toBe(
      TUBELESS_WORKBENCH_EXIT_CODE.success
    );
    expect(await runWorkbenchCli(["run", "pipeline.mjs", "--", "--help"], commandHelpIo)).toBe(
      TUBELESS_WORKBENCH_EXIT_CODE.success
    );
    expect(workbenchHelpIo.output.join("")).toContain("Pass application flags after --");
    expect(workbenchHelpIo.output.join("")).not.toContain("--message");
    expect(commandHelpIo.output.join("")).toContain("--message <string>");
  });

  it("rejects raw pipelines and application flags outside the command boundary", async () => {
    const pipelineFixture = await writeActualPipelineModule();
    const rawPipelineIo = captureIo(pipelineFixture.directory);
    const misplacedFlagFixture = await writeActualPipelineCommandModule();
    const misplacedFlagIo = captureIo(misplacedFlagFixture.directory);

    expect(await runWorkbenchCli(["run", "pipeline.mjs"], rawPipelineIo)).toBe(
      TUBELESS_WORKBENCH_EXIT_CODE.load
    );
    expect(rawPipelineIo.errors.join("")).toContain(
      'Cannot derive a CLI for directly loaded pipeline "planning-fixture"'
    );
    expect(rawPipelineIo.errors.join("")).toContain("export a definePipelineCommand");
    expect(
      await runWorkbenchCli(
        ["run", "pipeline.mjs", "--message", "outside-boundary"],
        misplacedFlagIo
      )
    ).toBe(TUBELESS_WORKBENCH_EXIT_CODE.usage);
    expect(misplacedFlagIo.errors.join("")).toContain("Pass application flags after --");
  });

  it.each([
    ["SIGINT", "wait", TUBELESS_WORKBENCH_EXIT_CODE.cancellation, /TUBELESS_RUN_CANCELLED/],
    ["SIGTERM", "wait", TUBELESS_WORKBENCH_EXIT_CODE.cancellation, /TUBELESS_RUN_CANCELLED/],
    [
      "SIGINT",
      "fail-after-abort",
      TUBELESS_WORKBENCH_EXIT_CODE.execution,
      /TUBELESS_STEP_FAILED[\s\S]*intentional failure after abort/,
    ],
  ] as const)(
    "handles %s during %s and restores both listeners",
    async (signal, mode, exit, diagnostic) => {
      const { directory, filePath } = await writeActualPipelineCommandModule();
      const io = captureIo(directory);
      const signals = captureSignalListeners();
      const running = runWorkbenchCli(
        ["run", "pipeline.mjs", "--", "--message", "hello", "--mode", mode],
        io
      );
      const fixture = (await import(pathToFileURL(filePath).href)) as { started: Promise<void> };
      await fixture.started;
      signals.listener(signal)();

      expect(await running).toBe(exit);
      const errors = io.errors.join("");
      expect(errors.split(`${signal} received; cancelling pipeline work.`)).toHaveLength(2);
      expect(errors).toMatch(diagnostic);
      signals.assertRestored();
    }
  );
});
