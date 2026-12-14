import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createAgentTestWorkspace } from "tubeless/testing";
import { image, isolation } from "./sandbox.ts";
import { snapshot, type fixture } from "./tasks.ts";

const execute = promisify(execFile);
export async function check(cwd: string, script: "check.mjs" | "hidden.mjs") {
  try {
    const marker = "benchmark-check-complete";
    const { stdout } = await execute(
      "docker",
      [
        "run",
        ...isolation,
        "--read-only",
        "--tmpfs",
        "/tmp:size=32m",
        "-v",
        cwd + ":/work:ro",
        image,
        "timeout",
        "10",
        "node",
        "--input-type=module",
        "-e",
        `await import("./${script}"); console.log("${marker}")`,
      ],
      { timeout: 20000, maxBuffer: 65536 }
    );
    return { ok: stdout.endsWith(marker + "\n"), output: stdout };
  } catch (error) {
    if (
      !(error instanceof Error) ||
      !("code" in error) ||
      typeof error.code !== "number" ||
      error.code >= 125
    )
      throw new Error("Grader infrastructure failed");
    return {
      ok: false,
      output:
        "stderr" in error && typeof error.stderr === "string"
          ? error.stderr.slice(0, 3000)
          : "Check failed",
    };
  }
}

export async function grade(
  cwd: string,
  spec: Awaited<ReturnType<typeof fixture>>,
  receipts: Set<string>
) {
  const files = await snapshot(cwd, spec);
  if (!files) return { scope: false, verified: false, visible: false, hidden: false };
  const verified = receipts.has(spec.digest(files));
  const sandbox = await createAgentTestWorkspace({ ...files, "hidden.mjs": spec.hidden });
  try {
    const visible = await check(sandbox.cwd, "check.mjs");
    const hidden = await check(sandbox.cwd, "hidden.mjs");
    return { scope: true, verified, visible: visible.ok, hidden: hidden.ok };
  } finally {
    await sandbox.close();
  }
}
