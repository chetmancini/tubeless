import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { verifyCoverage } from "./coverage.ts";

// Use Node even when make check is orchestrated by Bun. Run all files in
// one process so the checker can reuse its prepared JavaScript runtime.
const cli = fileURLToPath(new URL("dist/cli.js", import.meta.resolve("tla/package.json")));
const result = spawnSync(
  process.execPath,
  [cli, "-frame", "-strictThrows", "-continue", "-noTE", "scripts/tla/*.tla.ts"],
  { encoding: "utf8", timeout: 5 * 60_000, stdio: ["ignore", "pipe", "inherit"] }
);
try {
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`TLA-ts failed (${result.signal ?? result.status})`);
  for (const summary of verifyCoverage(result.stdout)) console.log(summary);
} catch (error) {
  // Keep complete counterexamples in both CI output and the pipeline trace.
  console.error(result.stdout);
  throw error;
}
