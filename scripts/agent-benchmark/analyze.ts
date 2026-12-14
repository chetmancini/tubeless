// Recompute a comparison from complete report files without Docker or a model key.
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";
import { passed, summarize, type Sample } from "./report.ts";

type Campaign = {
  metadata: Parameters<typeof summarize>[0] & {
    provider: string;
    started: string;
    image: string;
    revision: string;
    timeoutMs: number;
    effort?: string;
    runtimeSha256?: string;
    loginVersion?: string;
  };
  samples: Sample[];
};

export function compare(campaigns: Campaign[]) {
  if (!campaigns.length) throw new Error("Supply at least one report");
  const base = campaigns[0].metadata;
  const group = (m: Campaign["metadata"]) =>
    JSON.stringify([
      m.provider,
      m.model,
      m.effort,
      m.timeoutMs,
      m.login ?? false,
      m.loginVersion,
      m.image,
      m.revision,
      m.runtimeSha256,
      [...m.selected].sort(),
      [...m.cases].sort(),
    ]);
  const runs = new Set<string>();
  const samples: Sample[] = [];
  let repeats = 0;
  for (const { metadata, samples: trials } of campaigns) {
    if (group(metadata) !== group(base)) throw new Error("Compare only matching configurations");
    if (runs.has(metadata.started)) throw new Error("Duplicate campaign");
    runs.add(metadata.started);
    if (!summarize(metadata, trials).complete) throw new Error("Campaign is incomplete");
    for (const trial of trials) samples.push({ ...trial, round: trial.round + repeats });
    repeats += metadata.repeats;
  }
  const summary = summarize({ ...base, repeats }, samples);
  const pairs = [];
  for (const [index, left] of base.selected.entries()) {
    for (const right of base.selected.slice(index + 1)) {
      const counts = { left, right, leftOnly: 0, rightOnly: 0, both: 0, neither: 0, errors: 0 };
      const candidates = samples.filter((s) => s.harness === right);
      for (const a of samples.filter((s) => s.harness === left)) {
        const b = candidates.find((s) => s.round === a.round && s.id === a.id);
        if (!b) throw new Error("Missing paired trial");
        if (a.failure || b.failure) counts.errors++;
        else if (passed(a) && passed(b)) counts.both++;
        else if (passed(a)) counts.leftOnly++;
        else if (passed(b)) counts.rightOnly++;
        else counts.neither++;
      }
      pairs.push(counts);
    }
  }
  return { model: base.model, repeats, rows: summary.rows, pairs };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const campaigns: Campaign[] = await Promise.all(
    process.argv.slice(2).map(async (path) => JSON.parse(await readFile(path, "utf8")))
  );
  const { model, repeats, rows, pairs } = compare(campaigns);
  console.log(model, repeats, "round(s)");
  console.table(rows.map(({ byTask, ...row }) => ({ ...row, ...byTask })));
  if (pairs.length) console.table(pairs);
}
