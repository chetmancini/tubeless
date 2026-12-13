/* Interactive sample pipelines for the homepage Pipeline Bench. */

export type BenchStep = {
  id: string;
  name: string;
  col: number;
  row: number;
  ms: number;
  output: string;
  deps: string[];
  skipped?: boolean;
};

export type SourceChunk = {
  step?: string;
  code: string;
};

export type BenchFigure = {
  step: string;
  value: string;
  label: string;
};

export type BenchPipeline = {
  id: string;
  title: string;
  file: string;
  job: string;
  approval?: {
    question: string;
    hint: string;
    approved: string;
    declined: string;
    refund: string;
  };
  figures: BenchFigure[];
  source: SourceChunk[];
  steps: BenchStep[];
};

const json = (value: unknown) => JSON.stringify(value, null, 2);

export const BENCH_PIPELINES: BenchPipeline[] = [
  {
    id: "typed-dag",
    title: "Data import",
    file: "pipelines/import.ts",
    job: "Validate orders and look up accounts in parallel. Once both finish, join the results and write a report.",
    figures: [
      { step: "load", value: "1,284", label: "rows loaded" },
      { step: "validate", value: "1,279", label: "valid records" },
      { step: "enrich", value: "94%", label: "cache hit rate" },
      { step: "report", value: "18 KB", label: "artifact written" },
    ],
    source: [
      {
        code: `import { createSteps, definePipeline } from "tubeless";
import { crm, parseCsv, writeReport } from "./lib";

const { step } = createSteps<{ path: string }>();
`,
      },
      {
        step: "load",
        code: `const load = step("load", {
  name: "Load CSV",
  run: (_in, ctx) => parseCsv(ctx.options.path),
});`,
      },
      { code: "" },
      {
        step: "validate",
        code: `const validate = step("validate", {
  name: "Validate",
  dependsOn: [load],
  run: ({ load }) => load.filter((r) => r.sku && r.cents > 0),
});`,
      },
      { code: "" },
      {
        step: "enrich",
        code: `const enrich = step("enrich", {
  name: "Enrich",
  dependsOn: [load],
  run: ({ load }) => crm.lookupBatch(load.map((r) => r.accountId)),
});`,
      },
      { code: "" },
      {
        step: "normalize",
        code: `const normalize = step("normalize", {
  name: "Normalize",
  dependsOn: [validate, enrich],
  run: ({ validate, enrich }) =>
    validate.map((row) => ({ ...row, tier: enrich[row.accountId] })),
});`,
      },
      { code: "" },
      {
        step: "report",
        code: `const report = step("report", {
  name: "Report",
  dependsOn: [normalize],
  dryRun: "skip",
  run: ({ normalize }) => writeReport("out/import.json", normalize),
});`,
      },
      {
        code: `
export const orders = definePipeline({
  id: "typed-import",
  steps: [load, validate, enrich, normalize, report],
});

export const runImport = (path: string) =>
  orders.run({ path }, { maxConcurrency: 2 });`,
      },
    ],
    steps: [
      {
        id: "load",
        name: "Load CSV",
        col: 0,
        row: 1,
        ms: 190,
        output: json({ file: "orders-2026-12.csv", rows: 1284, encoding: "utf8" }),
        deps: [],
      },
      {
        id: "validate",
        name: "Validate",
        col: 1,
        row: 0,
        ms: 120,
        output: json({ kept: 1279, dropped: 5, reason: "missing sku" }),
        deps: ["load"],
      },
      {
        id: "enrich",
        name: "Enrich",
        col: 1,
        row: 2,
        ms: 640,
        output: json({ accounts: 412, cacheHits: 387, cacheHitRate: "94%" }),
        deps: ["load"],
      },
      {
        id: "normalize",
        name: "Normalize",
        col: 2,
        row: 1,
        ms: 210,
        output: json({ normalized: 1279, tiers: { pro: 814, team: 465 } }),
        deps: ["validate", "enrich"],
      },
      {
        id: "report",
        name: "Report",
        col: 3,
        row: 1,
        ms: 140,
        output: json({ path: "out/import.json", bytes: 18432, ok: true }),
        deps: ["normalize"],
      },
    ],
  },
  {
    id: "agent-loop",
    title: "AI agent",
    file: "pipelines/agent.ts",
    job: "A coding agent finds a rounding error, edits the file and asks a second agent to run the tests.",
    figures: [
      { step: "turn1", value: "2", label: "parallel tools" },
      { step: "edit", value: "1", label: "file patched" },
      { step: "verifier", value: "14/14", label: "tests passing" },
      { step: "finish", value: "4", label: "parent turns" },
    ],
    source: [
      {
        code: `import { defineAgent, pipelineTool } from "tubeless/agent";
import { openaiModel } from "tubeless/agent/openai";
const verifier = defineAgent({
  id: "verifier",
  model: openaiModel(),
  instructions: "Run the tests and summarize the results.",
});
`,
      },
      {
        step: "turn1",
        code: `export const codingAgent = defineAgent({
  id: "coding-agent",
  model: openaiModel({ model: "gpt-5.4-mini" }),
  limits: { maxTurns: 8, maxCalls: 24, maxConcurrency: 2 },`,
      },
      { code: "" },
      {
        step: "read",
        code: `  // The model can request read and search together.`,
      },
      { code: "" },
      {
        step: "search",
        code: `  instructions: "Find the pricing bug, fix it and call verify.",`,
      },
      { code: "" },
      {
        step: "edit",
        code: `  // The built-in edit tool applies the change.`,
      },
      { code: "" },
      {
        step: "verifier",
        code: `  tools: {
    verify: pipelineTool(verifier, { description: "Verify a fix." }),
  },`,
      },
      { code: "" },
      {
        step: "finish",
        code: `});`,
      },
    ],
    steps: [
      {
        id: "turn1",
        name: "Model",
        col: 0,
        row: 1,
        ms: 520,
        output: json({ decision: "continue", calls: ["read", "search"] }),
        deps: [],
      },
      {
        id: "read",
        name: "Read",
        col: 1,
        row: 0,
        ms: 60,
        output: json({ path: "src/pricing.ts", lines: 84, bytes: 2410 }),
        deps: ["turn1"],
      },
      {
        id: "search",
        name: "Search",
        col: 1,
        row: 2,
        ms: 90,
        output: json({ query: "applyDiscount", matches: 3, files: 2 }),
        deps: ["turn1"],
      },
      {
        id: "edit",
        name: "Edit",
        col: 2,
        row: 1,
        ms: 480,
        output: json({ path: "src/pricing.ts", hunks: 1, linesChanged: 4 }),
        deps: ["read", "search"],
      },
      {
        id: "verifier",
        name: "Verify",
        col: 3,
        row: 1,
        ms: 1120,
        output: json({ childPipeline: "verifier", command: "vitest run", passed: 14, failed: 0 }),
        deps: ["edit"],
      },
      {
        id: "finish",
        name: "Answer",
        col: 4,
        row: 1,
        ms: 340,
        output: json({ status: "completed", summary: "Fixed rounding bug in applyDiscount; 14/14 tests pass." }),
        deps: ["verifier"],
      },
    ],
  },
  {
    id: "release-gates",
    title: "Release",
    file: "pipelines/release.ts",
    job: "Check a release without publishing it. Both checks must pass before a real publish can run.",
    figures: [
      { step: "build", value: "dist/", label: "bundle built" },
      { step: "checks", value: "312", label: "tests passed" },
      { step: "pack", value: "42 KB", label: "tarball verified" },
      { step: "publish", value: "Skipped", label: "dry-run safe" },
    ],
    source: [
      {
        code: `import { createSteps, definePipeline } from "tubeless";
import { buildPkg, packVerify, publishNpm, runChecks } from "./ops";

const { step } = createSteps();
`,
      },
      {
        step: "build",
        code: `const build = step("build", {
  name: "Build",
  run: () => buildPkg(),
});`,
      },
      { code: "" },
      {
        step: "checks",
        code: `const checks = step("checks", {
  name: "Test",
  dependsOn: [build],
  run: ({ build }) => runChecks(build.dir),
});`,
      },
      { code: "" },
      {
        step: "pack",
        code: `const pack = step("pack", {
  name: "Pack",
  dependsOn: [build],
  run: ({ build }) => packVerify(build.dir),
});`,
      },
      { code: "" },
      {
        step: "publish",
        code: `const publish = step("publish", {
  name: "Publish",
  dependsOn: [pack],
  skipAfterFailureOf: [checks],
  dryRun: "skip",
  run: ({ pack }) => publishNpm(pack.tarball),
});`,
      },
      {
        code: `
export const release = definePipeline({
  id: "release",
  steps: [build, checks, pack, publish],
});

export const preview = () =>
  release.run(undefined, { dryRun: true, maxConcurrency: 2 });`,
      },
    ],
    steps: [
      {
        id: "build",
        name: "Build",
        col: 0,
        row: 1,
        ms: 480,
        output: json({ dir: "dist", files: 24, dts: true }),
        deps: [],
      },
      {
        id: "checks",
        name: "Test",
        col: 1,
        row: 0,
        ms: 820,
        output: json({ lint: "ok", typecheck: "ok", tests: "312 passed" }),
        deps: ["build"],
      },
      {
        id: "pack",
        name: "Pack",
        col: 1,
        row: 2,
        ms: 390,
        output: json({ tarball: "package.tgz", bytes: 43018 }),
        deps: ["build"],
      },
      {
        id: "publish",
        name: "Publish",
        col: 2,
        row: 1,
        ms: 10,
        skipped: true,
        output: json({ status: "skipped", reason: "dryRun: skip policy applied" }),
        deps: ["checks", "pack"],
      },
    ],
  },
  {
    id: "returns",
    title: "Returns",
    file: "pipelines/returns.ts",
    job: "A cyclist returned a jersey. Check the order and the warehouse inspection in parallel, then wait for a manager to approve the refund.",
    approval: {
      question: "Refund $89 for the jersey?",
      hint: "Demo · Unworn, tags attached",
      approved: "Sample refund · $89",
      declined: "Refund skipped",
      refund: json({ order: 1042, refundedCents: 8900 }),
    },
    figures: [
      { step: "request", value: "#1042", label: "order" },
      { step: "purchase", value: "$89", label: "paid" },
      { step: "condition", value: "Unworn", label: "condition" },
      { step: "review", value: "Pending", label: "decision" },
    ],
    source: [
      {
        code: `import { createSteps, definePipeline } from "tubeless";
import { lookupOrder, inspectReturn, askManager, issueRefund } from "./shop";

const { step, waitForInput } = createSteps<{ returnId: string }>();
`,
      },
      {
        step: "request",
        code: `const request = step("request", {
  run: (_inputs, ctx) => ctx.options.returnId,
});`,
      },
      { code: "" },
      {
        step: "purchase",
        code: `const purchase = step("purchase", {
  dependsOn: [request],
  run: ({ request }) => lookupOrder(request),
});`,
      },
      { code: "" },
      {
        step: "condition",
        code: `const condition = step("condition", {
  dependsOn: [request],
  run: ({ request }) => inspectReturn(request),
});`,
      },
      { code: "" },
      {
        step: "review",
        code: `const review = waitForInput("review", {
  dependsOn: [purchase, condition],
  read: async ({ purchase, condition }, ctx) => ({
    purchase,
    approved: await askManager(purchase, condition, ctx.signal),
  }),
});`,
      },
      { code: "" },
      {
        step: "refund",
        code: `const refund = step("refund", {
  dependsOn: [review],
  skip: ({ review }) => review.approved === true
    ? false
    : "Manager declined",
  dryRun: "skip",
  run: ({ review }) => issueRefund(review.purchase),
});`,
      },
      {
        code: `
export const returns = definePipeline({
  id: "returns",
  steps: [request, purchase, condition, review, refund],
});

export const processReturn = (returnId: string) =>
  returns.run({ returnId }, { maxConcurrency: 2 });`,
      },
    ],
    steps: [
      {
        id: "request",
        name: "Return",
        col: 0,
        row: 1,
        ms: 15,
        output: json("RET-1042"),
        deps: [],
      },
      {
        id: "purchase",
        name: "Order",
        col: 1,
        row: 0,
        ms: 180,
        output: json({ order: 1042, item: "Jersey", paidCents: 8900 }),
        deps: ["request"],
      },
      {
        id: "condition",
        name: "Inspect",
        col: 1,
        row: 2,
        ms: 320,
        output: json({ condition: "Unworn", tagsAttached: true }),
        deps: ["request"],
      },
      {
        id: "review",
        name: "Review",
        col: 2,
        row: 1,
        ms: 0,
        output: json({ status: "Awaiting manager decision" }),
        deps: ["purchase", "condition"],
      },
      {
        id: "refund",
        name: "Refund",
        col: 3,
        row: 1,
        ms: 460,
        output: json({ status: "Waiting for approval" }),
        deps: ["review"],
      },
    ],
  },
];

export function wallClockMs(pipeline: BenchPipeline): number {
  const longest = new Map<number, number>();
  for (const step of pipeline.steps) {
    longest.set(step.col, Math.max(longest.get(step.col) ?? 0, step.ms));
  }
  return [...longest.values()].reduce((sum, ms) => sum + ms, 0);
}
