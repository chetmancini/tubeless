// Every model retains its inputs as state, so each input combination must
// produce a distinct state in addition to the initial one.
const models = {
  abort: [6, "alwaysProducesCancellation"],
  "agent-limits": [5 * 7, "positiveUnlessOptional", "defaultsAreValid"],
  batch: [3 * 4, "boundedAndDrained"],
  disposition: [8 * 9 * 4, "publishesExactlyOnSuccessOrPolicy", "dispositionMatchesContract"],
  graph: [2 ** 6, "detectsCyclesAndOrdersDependencies"],
  "rate-limit": [4 * 2 * 2, "actualGaps"],
  retry: [4 * 5 * 3 * 2, "boundedAttemptsAndBackoff"],
  sleep: [4, "cancelSettlesSleep"],
} as const;

// The pinned CLI can exit successfully after skipping an export or falling
// back to undefined for an unsupported domain. Check its frame and search
// statistics too, failing closed if the CLI's report format changes.
export function verifyCoverage(output: string): string[] {
  const notes = output.match(/^tla-ts .+$/gm);
  if (notes) throw new Error(notes.join("\n"));
  const reports = output.split(/^Checking /m).slice(1);
  const summaries: string[] = [];
  for (const [name, [cases, ...invariants]] of Object.entries(models)) {
    const file = name + ".tla.ts";
    const report = reports.find((part) => part.startsWith(file + "\n"));
    if (!report) throw new Error(`Missing TLA-ts model: ${file}`);
    const frame = report
      .match(/^INVARIANTS\n((?:  \w+\n)+)/m)?.[1]
      .trim()
      .split(/\s+/);
    for (const invariant of invariants) {
      if (!frame?.includes(invariant)) throw new Error(`${file}: missing invariant ${invariant}`);
    }
    const states = Number(
      report.match(/(\d+) distinct states found, 0 states left on queue\./)?.[1]
    );
    if (!(states >= cases + 1))
      throw new Error(`${file}: expected at least ${cases + 1} states and an empty queue`);
    summaries.push(`${file}: ${states} states, ${invariants.join(", ")}`);
  }
  if (reports.length !== summaries.length)
    throw new Error("Register every TLA-ts model in coverage.ts");
  return summaries;
}
