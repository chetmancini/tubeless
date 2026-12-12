import { readDetectedNodeCheckPlan } from "../../check/node-check.js";
import type { DetectedNodeCheckPlan } from "../../utilities/node-check/detect.js";
import { WORKBENCH_SPECS } from "../workbench-command-specs.js";
import {
  shellWord,
  terminalSafeText,
  TUBELESS_WORKBENCH_EXIT_CODE as exit,
  writeUsageError,
  type WorkbenchCliIo,
} from "../workbench-shared.js";
import { renderWorkbenchUsage, runWorkbenchSubcommand } from "../workbench-subcommand.js";

const spec = WORKBENCH_SPECS.check;

function renderPreview({ packageManager, lockfile, commands }: DetectedNodeCheckPlan): string {
  const { name, version } = packageManager;
  const lines = [
    "Detected checks (preview only, nothing executed)",
    `Manager    ${version ? `${name}@${version}` : name}`,
    `Lockfile   ${lockfile ?? "none"}`,
  ];
  if (!commands.length) lines.push("No checks detected.");
  for (const { id, argv, dependsOn, reason } of commands) {
    const command = argv.map((arg) => shellWord(terminalSafeText(arg))).join(" ");
    const dependencies = dependsOn.length ? `  (requires ${dependsOn.join(", ")})` : "";
    lines.push(
      `${id.padEnd(11)}${command}${dependencies}`,
      `           ${terminalSafeText(reason)}`
    );
    if (id === "install" && !lockfile)
      lines.push("           Warning: installation may resolve new dependency versions.");
  }
  return lines.join("\n") + "\n";
}

function reportFailure(error: unknown, json: boolean, io: WorkbenchCliIo): number {
  // The detector uses TypeError for metadata diagnostics. JSON parser messages can quote file contents.
  const invalid = error instanceof TypeError || error instanceof SyntaxError;
  const message =
    error instanceof TypeError
      ? terminalSafeText(error.message)
      : error instanceof SyntaxError
        ? "Invalid JSON in package.json."
        : "Could not read package.json or list the current directory.";
  if (json) io.stdout.write(JSON.stringify({ ok: false, error: { message } }) + "\n");
  else io.stderr.write(`Error: ${message}\n`);
  return invalid ? exit.validation : exit.load;
}

export async function runCheck(argv: readonly string[], io: WorkbenchCliIo): Promise<number> {
  return runWorkbenchSubcommand(
    {
      spec,
      async run({ positionals, values }, commandIo) {
        if (positionals[0] !== "plan")
          return writeUsageError(commandIo, "Expected check plan.", renderWorkbenchUsage(spec));
        let plan: DetectedNodeCheckPlan;
        try {
          plan = await readDetectedNodeCheckPlan(commandIo.cwd);
        } catch (error) {
          return reportFailure(error, values.json === true, commandIo);
        }
        commandIo.stdout.write(values.json ? JSON.stringify(plan) + "\n" : renderPreview(plan));
        return exit.success;
      },
    },
    argv,
    io
  );
}
