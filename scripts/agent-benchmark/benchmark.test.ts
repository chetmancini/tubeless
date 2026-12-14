import { execFileSync } from "node:child_process";
import { symlink, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { compare } from "./analyze.ts";
import { inference, usage } from "./provider.ts";
import { passed, summarize, type Sample } from "./report.ts";
import { fixture, snapshot, tasks, workspace, type Task } from "./tasks.ts";

const sample: Sample = {
  id: "queue",
  hash: "v1",
  harness: "pi",
  round: 1,
  durationMs: 12,
  requests: 1,
  failure: null,
  checks: { verified: true, scope: true, visible: true, hidden: true },
  usage: { input: 120, output: 50, cached: 40, calls: 4 },
};
const metadata = { model: "test", selected: ["pi", "codex"], cases: ["queue"], repeats: 3 };

it("includes unsuccessful trials, distinguishes missing measurements and marks partial runs", () => {
  const report = summarize(metadata, [
    sample,
    {
      ...sample,
      round: 2,
      durationMs: 16,
      usage: null,
      checks: { ...sample.checks, verified: false },
    },
    { ...sample, round: 3, durationMs: 900, failure: "timeout" },
  ]);
  expect(report.complete).toBe(false);
  expect(report.rows[0]).toMatchObject({
    attempts: 3,
    correct: 2,
    passed: 1,
    errors: 1,
    measured: 1,
    medianMs: 14,
    medianInput: 120,
    byTask: { queue: 1 },
  });
  expect(report.rows[1]).toMatchObject({ attempts: 0, medianMs: null, medianCalls: null });
});
it("rejects repeated trials and fixture drift", () => {
  expect(() => summarize(metadata, [sample, sample])).toThrow("Duplicate");
  expect(() => summarize(metadata, [{ ...sample, durationMs: -1 }])).toThrow(
    "Invalid trial observation"
  );
  expect(() => summarize({ ...metadata, cases: [] }, [])).toThrow("Invalid trial matrix");
  expect(() => summarize(metadata, [sample, { ...sample, round: 2, hash: "v2" }])).toThrow(
    "Fixture changed"
  );
});
it.each(["scope", "visible", "hidden", "verified"])("requires %s for an end-to-end pass", (key) => {
  expect(passed({ ...sample, checks: { ...sample.checks, [key]: false } })).toBe(false);
});
it.each(Object.keys(tasks) as Task[])(
  "keeps %s grading code outside the starting project",
  async (id) => {
    const spec = await fixture(id);
    expect(spec.files).not.toHaveProperty("hidden.mjs");
    expect(spec.hidden).toContain("assert.");
    expect(spec.hash).toEqual((await fixture(id)).hash);
    expect(spec.editable.every((name) => Object.hasOwn(spec.files, name))).toBe(true);
  }
);
it("binds verification to edited bytes and rejects test tampering, additions and links", async () => {
  const { work, spec } = await workspace("queue");
  try {
    const file = join(work.cwd, "deliver.mjs");
    await writeFile(file, "changed");
    const changed = await snapshot(work.cwd, spec);
    expect(changed).toEqual({ ...spec.files, "deliver.mjs": "changed" });
    expect(spec.digest(changed ?? {})).not.toBe(spec.digest(spec.files));
    const extra = join(work.cwd, "temp");
    await writeFile(extra, "");
    expect(await snapshot(work.cwd, spec)).toBeNull();
    await unlink(extra);
    await unlink(file);
    await symlink("public.mjs", file);
    expect(await snapshot(work.cwd, spec)).toBeNull();
    await unlink(file);
    await writeFile(file, "changed");
    await writeFile(join(work.cwd, "public.mjs"), "");
    expect(await snapshot(work.cwd, spec)).toBeNull();
  } finally {
    await work.close();
  }
});

it("normalizes streamed and non-streamed provider usage and counts only work tools", () => {
  const response = {
    usage: { input_tokens: 100, input_tokens_details: { cached_tokens: 80 }, output_tokens: 25 },
    output: [
      { type: "function_call", name: "read" },
      { type: "function_call", name: "_finish" },
      { type: "message" },
    ],
  };
  const expected = { input: 100, cached: 80, output: 25, calls: 1 };
  expect(usage(JSON.stringify(response), "openai")).toEqual(expected);
  expect(
    usage(
      "data: " + JSON.stringify({ type: "response.completed", response }) + "\r\n\r\ndata: [DONE]",
      "openai"
    )
  ).toEqual(expected);
  const events = [
    {
      type: "message_start",
      message: {
        usage: { input_tokens: 15, cache_read_input_tokens: 80, cache_creation_input_tokens: 5 },
      },
    },
    { type: "content_block_start", content_block: { type: "tool_use", name: "read" } },
    { type: "message_delta", usage: { output_tokens: 25 } },
  ];
  expect(usage(events.map((e) => "data: " + JSON.stringify(e)).join("\n\n"), "anthropic")).toEqual(
    expected
  );
  expect(usage("{}", "openai")).toBeNull();
});
it("restricts the relay to the selected inference endpoint, model and local tools", async () => {
  const frame = {
    path: "/v1/responses",
    id: 1,
    body: JSON.stringify({ model: "test", store: true }),
  };
  const request = inference(frame, "openai", "test", "fake");
  expect(request.url).toBe("https://api.openai.com/v1/responses");
  expect(await request.json()).toEqual({ model: "test", store: false });
  expect(() => inference(frame, "openai", "other", "fake")).toThrow("Unexpected");
  expect(() => inference({ ...frame, path: "/files" }, "openai", "test", "fake")).toThrow(
    "Unexpected"
  );
  const body = JSON.stringify({
    model: "test",
    tools: [{ type: "namespace", tools: [{ type: "web_search" }] }],
  });
  expect(() => inference({ ...frame, body }, "openai", "test", "fake")).toThrow("Unexpected");
});
it("defaults to a free dry run and rejects unknown selections before invoking Docker", () => {
  const run = (...args: string[]) =>
    execFileSync(process.execPath, ["scripts/agent-benchmark/benchmark.ts", ...args], {
      encoding: "utf8",
      env: { PATH: "" },
      stdio: "pipe",
    });
  expect(run("--repeats", "2")).toContain("24 trials");
  expect(() => run("--live", "--harnesses", "pi,pi")).toThrow("Invalid benchmark selection");
  expect(() => run("--live", "--provider", "anthropic", "--harnesses", "codex")).toThrow(
    "Invalid benchmark selection"
  );
  expect(() => run("--live", "--tasks", "unknown")).toThrow("Invalid benchmark selection");
});

it("pairs outcomes on task and round, keeping different models and broken runs separate", () => {
  const run = {
    metadata: {
      ...metadata,
      repeats: 1,
      started: "one",
      image: "image",
      revision: "rev",
      provider: "openai",
      timeoutMs: 1000,
    },
    samples: [sample, { ...sample, harness: "codex", checks: { ...sample.checks, hidden: false } }],
  };
  const next = {
    metadata: { ...run.metadata, started: "two" },
    samples: [
      { ...sample, harness: "codex" },
      { ...sample, failure: "timeout" },
    ],
  };
  expect(compare([run, next]).pairs).toEqual([
    { left: "pi", right: "codex", both: 0, leftOnly: 1, rightOnly: 0, neither: 0, errors: 1 },
  ]);
  expect(() => compare([run, run])).toThrow("Duplicate campaign");
  expect(() => compare([run, { ...next, metadata: { ...next.metadata, model: "other" } }])).toThrow(
    "matching configurations"
  );
  expect(() => compare([{ ...run, samples: [sample] }])).toThrow("incomplete");
});
