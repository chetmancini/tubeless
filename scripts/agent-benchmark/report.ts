import { rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

export interface Sample {
  harness: string;
  id: string;
  round: number;
  hash: string;
  durationMs: number;
  failure: string | null;
  checks: { scope: boolean; verified: boolean; visible: boolean; hidden: boolean };
  usage: { input: number; output: number; cached: number; calls: number } | null;
  requests: number | null;
}

export function passed(sample: Sample) {
  const { scope, verified, visible, hidden } = sample.checks;
  return sample.failure === null && scope && verified && visible && hidden;
}

function median(numbers: number[]) {
  numbers.sort((a, b) => a - b);
  const middle = Math.floor(numbers.length / 2);
  return numbers.length % 2 === 0 ? (numbers[middle - 1] + numbers[middle]) / 2 : numbers[middle];
}

type Settings = {
  selected: string[];
  cases: string[];
  repeats: number;
  model: string;
  login?: boolean;
};

export function summarize(metadata: Settings, samples: Sample[]) {
  if (
    !Number.isSafeInteger(metadata.repeats) ||
    metadata.repeats < 1 ||
    [metadata.selected, metadata.cases].some(
      (list) => !list.length || list.length !== new Set(list).size
    )
  )
    throw new Error("Invalid trial matrix");
  const cells = new Set<string>();
  const hashes = new Map<string, string>();
  for (const sample of samples) {
    const { harness, id, round, hash, checks, usage } = sample;
    const count = (n: number) => Number.isSafeInteger(n) && n >= 0;
    if (
      !hash ||
      !count(sample.durationMs) ||
      (sample.failure !== null && typeof sample.failure !== "string") ||
      [checks.scope, checks.verified, checks.visible, checks.hidden].some(
        (x) => typeof x !== "boolean"
      ) ||
      (usage !== null && ![usage.input, usage.output, usage.cached, usage.calls].every(count))
    )
      throw new Error("Invalid trial observation");
    const key = JSON.stringify([harness, id, round]);
    if (
      cells.has(key) ||
      !metadata.selected.includes(harness) ||
      !metadata.cases.includes(id) ||
      !Number.isInteger(round) ||
      round < 1 ||
      round > metadata.repeats
    )
      throw new Error("Duplicate or unexpected trial");
    if (hashes.has(id) && hashes.get(id) !== hash)
      throw new Error("Fixture changed during campaign");
    hashes.set(id, hash);
    cells.add(key);
  }
  const expected = metadata.repeats * metadata.cases.length;
  const rows = metadata.selected.map((harness) => {
    const group = samples.filter((s) => s.harness === harness);
    const complete = group.filter((s) => s.failure === null);
    const measured = complete.flatMap((s) => (s.usage ? [s.usage] : []));
    const correct = complete.filter((s) => s.checks.scope && s.checks.visible && s.checks.hidden);
    return {
      harness,
      expected,
      attempts: group.length,
      errors: group.length - complete.length,
      correct: correct.length,
      passed: group.filter(passed).length,
      medianMs: complete.length ? median(complete.map((s) => s.durationMs)) : null,
      measured: measured.length,
      medianInput: measured.length ? median(measured.map((u) => u.input)) : null,
      medianOutput: measured.length ? median(measured.map((u) => u.output)) : null,
      medianCalls: measured.length ? median(measured.map((u) => u.calls)) : null,
      byTask: Object.fromEntries(
        metadata.cases.map((id) => [id, group.filter((s) => s.id === id && passed(s)).length])
      ),
    };
  });
  return { complete: rows.every((row) => row.attempts === expected), rows };
}

export async function save(out: string, metadata: Settings, samples: Sample[]) {
  const summary = summarize(metadata, samples);
  const staging = join(out, "report.tmp");
  await writeFile(
    staging,
    JSON.stringify(
      { metadata, summary, samples: samples.map((s) => ({ ...s, passed: passed(s) })) },
      null,
      2
    ) + "\n"
  );
  await rename(staging, join(out, "report.json"));
  return summary;
}
