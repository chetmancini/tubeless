import { createHash } from "node:crypto";
import { readdir, readFile, lstat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createAgentTestWorkspace } from "tubeless/testing";

export const tasks = {
  ledger: {
    goal: "Repair our import and reconciliation pipeline. Totals drift on fractional amounts and corrected transactions. Implement FORMAT.md end to end without changing the CLI or public API.",
    editable: ["parse.mjs", "reconcile.mjs"],
  },
  queue: {
    goal: "Our delivery worker is serial and loses the whole batch when a send fails. Implement bounded parallel delivery, retry and duplicate handling according to CONTRACT.md.",
    editable: ["deliver.mjs"],
  },
  planner: {
    goal: "Implement targeted execution planning in the CLI and library. Follow SPEC.md, including the ordering rules and diagnostics.",
    editable: ["plan.mjs", "cli.mjs"],
  },
  migration: {
    goal: "Complete the routing rollout in CHANGE.md. Upgrade the checked-in data and ship the backwards-compatible reader and reusable migration.",
    editable: ["routes.json", "load.mjs"],
  },
};
export type Task = keyof typeof tasks;

export async function fixture(id: Task) {
  const { goal, editable } = tasks[id];
  const directory = resolve("scripts/fixtures/agent-benchmark", id);
  const names = (await readdir(directory)).sort();
  const files: Record<string, string> = { "notes.txt": "Uncommitted work. Keep intact.\n" };
  for (const name of names)
    if (name !== "hidden.mjs") files[name] = await readFile(join(directory, name), "utf8");
  const prompt =
    goal +
    " Edit only " +
    editable.join(" and ") +
    ". Run node check.mjs to verify your final changes. No external packages. Leave all other files intact.";
  const digest = (contents: Record<string, string>) =>
    createHash("sha256")
      .update(JSON.stringify(editable.map((name) => contents[name])))
      .digest("hex");
  files["check.mjs"] = `import "./public.mjs";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
const files = ${JSON.stringify(editable)}.map(name => readFileSync(name, "utf8"));
console.log("verified-" + createHash("sha256").update(JSON.stringify(files)).digest("hex"));
`;
  const hidden = await readFile(join(directory, "hidden.mjs"), "utf8");
  const hash = createHash("sha256").update(JSON.stringify({ files, prompt, hidden })).digest("hex");
  return { files, prompt, hash, hidden, editable, digest };
}

export async function snapshot(cwd: string, spec: Awaited<ReturnType<typeof fixture>>) {
  const contents: Record<string, string> = {};
  const entries = await readdir(cwd);
  if (entries.length !== Object.keys(spec.files).length) return null;
  for (const name of Object.keys(spec.files)) {
    if (!entries.includes(name)) return null;
    const path = join(cwd, name);
    const stat = await lstat(path);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 256 * 1024) return null;
    contents[name] = await readFile(path, "utf8");
    if (!spec.editable.includes(name) && contents[name] !== spec.files[name]) return null;
  }
  return contents;
}

export async function workspace(id: Task) {
  const spec = await fixture(id);
  const work = await createAgentTestWorkspace(spec.files, { name: id });
  return { spec, work };
}
