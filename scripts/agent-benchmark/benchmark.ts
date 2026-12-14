import { execFileSync } from "node:child_process";
import { mkdir, writeFile, readFile, readdir } from "node:fs/promises";
import { parseArgs } from "node:util";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { passed, save, type Sample } from "./report.ts";
import { snapshot, workspace, tasks, type Task } from "./tasks.ts";
import { runAgent, image } from "./sandbox.ts";
import { runLogin } from "./login.ts";
import { grade } from "./grade.ts";
import { models, harnesses } from "./provider.ts";

const { values } = parseArgs({
  options: {
    "claude-login": { type: "boolean" },
    live: { type: "boolean" },
    provider: { type: "string" },
    model: { type: "string" },
    harnesses: { type: "string" },
    tasks: { type: "string" },
    repeats: { type: "string", default: "1" },
    out: { type: "string" },
    "timeout-ms": { type: "string", default: "180000" },
  },
});
const login = values["claude-login"] ?? false;
const provider = values.provider ?? (login ? "anthropic" : "openai");
if (provider !== "openai" && provider !== "anthropic") throw new Error("Unknown provider");
const model = values.model ?? models[provider];
const selected = values.harnesses?.split(",") ?? (login ? ["claude"] : harnesses[provider]);
if (login && (selected.join() !== "claude" || provider !== "anthropic"))
  throw new Error("Choose only Claude for --claude-login");
const cases = (values.tasks?.split(",") ?? Object.keys(tasks)) as Task[];
const repeats = Number(values.repeats);
const timeoutMs = Number(values["timeout-ms"]);
if (
  !/^[a-zA-Z0-9._-]+$/.test(model) ||
  !Number.isSafeInteger(repeats) ||
  repeats < 1 ||
  repeats > 100 ||
  !Number.isSafeInteger(timeoutMs) ||
  timeoutMs < 1000 ||
  timeoutMs > 900000 ||
  new Set(selected).size !== selected.length ||
  selected.some((h) => !harnesses[provider].includes(h)) ||
  new Set(cases).size !== cases.length ||
  cases.some((id) => !Object.hasOwn(tasks, id))
)
  throw new Error("Invalid benchmark selection");
const plan = Array.from({ length: repeats }, (_, round) =>
  cases.flatMap((id, index) =>
    selected.map((_, offset) => ({
      id,
      round: round + 1,
      harness: selected[(offset + round + index) % selected.length],
    }))
  )
).flat();
const settings = { login, provider, model, repeats, timeoutMs, selected, cases };
console.log(settings, plan.length, "trials");
if (!values.live) {
  console.log("Dry run. Use --live to spend provider credits.");
  process.exit(0);
}
const key = login ? "login" : process.env[provider.toUpperCase() + "_API_KEY"];
if (!key) throw new Error("Missing provider API key");
const out = values.out ?? "logs/agent-benchmark/" + Date.now();
await mkdir(join(out, ".."), { recursive: true });
await mkdir(out);
const command = (binary: string, ...args: string[]) =>
  execFileSync(binary, args, { encoding: "utf8" }).trim();
const source = createHash("sha256");
for (const path of [
  "guest.ts",
  "benchmark.ts",
  "login.ts",
  "verify.ts",
  "tasks.ts",
  "grade.ts",
  "report.ts",
  "sandbox.ts",
  "provider.ts",
  "Dockerfile",
])
  source.update(await readFile(join("scripts/agent-benchmark", path)));
const runtime = createHash("sha256");
for (const name of (await readdir("dist", { recursive: true }))
  .filter((name) => name.endsWith(".js"))
  .sort()) {
  runtime.update(name).update(await readFile(join("dist", name)));
}
const metadata = {
  runtimeSha256: runtime.digest("hex"),
  ...settings,
  benchmarkSha256: source.digest("hex"),
  effort: "low",
  loginVersion: login ? command("claude", "--version") : undefined,
  started: new Date().toISOString(),
  revision: command("git", "rev-parse", "HEAD"),
  image: command("docker", "image", "inspect", image, "--format", "{{.Id}}"),
  versions: command(
    "docker",
    "run",
    "--rm",
    "--network",
    "none",
    image,
    "sh",
    "-c",
    "node -v && codex --version && pi --offline --version && claude --version"
  ).split("\n"),
};
const samples: Sample[] = [];
console.log("Writing", out);
await save(out, metadata, samples);
for (const { id, round, harness } of plan) {
  const { work, spec } = await workspace(id);
  try {
    console.log("Running", id, round, harness);
    const trial = {
      harness,
      model,
      provider,
      task: spec.prompt,
      cwd: work.cwd,
      timeoutMs,
    } as const;
    const { receipts, ...result } = login ? await runLogin(trial) : await runAgent(trial, key);
    const checks = await grade(work.cwd, spec, receipts);
    const files = await snapshot(work.cwd, spec);
    if (files) {
      const changes = Object.fromEntries(
        spec.editable
          .filter((name) => files[name] !== spec.files[name])
          .map((name) => [name, files[name]])
      );
      await writeFile(
        join(out, [round, id, harness, "changes.json"].join("-")),
        JSON.stringify(changes, null, 2) + "\n",
        { mode: 0o600 }
      );
    }
    const sample = { id, round, harness, hash: spec.hash, ...result, checks };
    samples.push(sample);
    console.log(JSON.stringify(sample));
    await save(out, metadata, samples);
    if (result.failure === "interrupted" || result.failure?.startsWith("provider-")) break;
  } finally {
    await work.close();
  }
}
const summary = await save(out, metadata, samples);
console.table(summary.rows.map(({ byTask, ...row }) => ({ ...row, ...byTask })));
if (!summary.complete || samples.some((s) => s.failure)) process.exitCode = 2;
else if (!samples.every(passed)) process.exitCode = 1;
