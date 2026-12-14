// Evaluate saved edits again without granting generated code access to the host.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { check } from "./grade.ts";
import { tasks, workspace, type Task } from "./tasks.ts";

const [id, changesPath, ...rest] = process.argv.slice(2);
if (!Object.hasOwn(tasks, id) || !changesPath || rest.length)
  throw new Error("Usage: replay.ts TASK CHANGES.json");
const { work, spec } = await workspace(id as Task);
try {
  const changes = JSON.parse(await readFile(changesPath, "utf8"));
  for (const [name, value] of Object.entries(changes)) {
    if (
      !spec.editable.includes(name) ||
      typeof value !== "string" ||
      Buffer.byteLength(value) > 256 * 1024
    )
      throw new Error("Invalid change");
    await writeFile(join(work.cwd, name), value);
  }
  await writeFile(join(work.cwd, "hidden.mjs"), spec.hidden);
  console.log("Current fixture SHA-256", spec.hash);
  for (const script of ["check.mjs", "hidden.mjs"] as const) {
    const result = await check(work.cwd, script);
    console.log(script, result.ok ? "PASS" : "FAIL");
    if (!result.ok) {
      console.log(JSON.stringify(result.output));
      process.exitCode = 1;
    }
  }
} finally {
  await work.close();
}
