import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

// Exercise the evaluator, tools, checks and report writer without a live provider.
const preload = String.raw`
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";

const turns = new Map();
const sequences = {
  "investigate-edit-verify": [
    [["read", {path: "price.mjs"}]],
    [["edit", {path: "price.mjs", oldText: "Math.floor(value * 100)", newText: "Math.round((value + Number.EPSILON) * 100)"}]],
    [["bash", {command: "node check.mjs"}]],
  ],
  "project-context": [
    [["read", {path: "greet.mjs"}]],
    [["edit", {path: "greet.mjs", oldText: 'return "hello"', newText: 'return "Ahoy, " + (name.trim() || "friend") + "!"'}]],
    [["bash", {command: "node ../check.mjs"}]],
  ],
  "recover-and-compact": [
    [["read", {path: "legacy-config.json"}]],
    [["read", {path: "config/current.json"}]],
    [["edit", {path: "config/current.json", oldText: '"retries":0', newText: '"retries":3'}]],
    [["bash", {command: "node check.mjs"}]],
  ],
  "typed-triage-text": [[["_finish", {urgent: ["T6", "T2", "T4"]}]]],
  "typed-triage-json": [[["_finish", {urgent: ["T2", "T4", "T6"]}]]],
  "large-inventory": [
    [["support__get_ticket", {id: "S-1042"}]],
    [["billing__get_balance", {customerId: "C-77"}]],
    [["_finish", {answer: "Balance: 1234.56 USD"}]],
  ],
  "aggregate-files": [
    Array.from({length: 12}, (_, index) => ["read", {path: "data/item-" + String(index + 1).padStart(2, "0") + ".json"}]),
    [["_finish", {answer: "Total: 1362"}]],
  ],
  "nested-guidance": [
    [["read", {path: "src/AGENTS.md"}]],
    [["read", {path: "src/code.txt"}]],
    [["_finish", {answer: "Scoped code: cobalt"}]],
  ],
};
if (process.env.EVAL_RECOVERY === "transcript-omission") sequences["typed-triage-json"][0][0][1].urgent = ["x".repeat(70000)];
if (process.env.EVAL_RECOVERY === "triage-wrong") sequences["typed-triage-json"][0][0][1].urgent = ["T2", "T4"];
// Offline code mode: one script chains both inventory tools through the Node executor.
if (process.env.EVAL_CODEMODE === "1")
  sequences["large-inventory"] = [
    [["codemode", {code: "const ticket = await tools.support__get_ticket({ id: 'S-1042' });\nreturn await tools.billing__get_balance({ customerId: ticket.customerId });"}]],
    [["_finish", {answer: "Balance: 1234.56 USD"}]],
  ];
if (process.env.EVAL_RECOVERY === "inventory-guess")
  sequences["large-inventory"] = [[["_finish", {answer: "Balance: 1234.56 USD"}]]];
if (process.env.EVAL_RECOVERY === "inventory-no-ticket") sequences["large-inventory"].shift();
const aggregate = sequences["aggregate-files"];
// Read-only answers may come from a command rather than read calls.
if (process.env.EVAL_RECOVERY === "aggregate-bash") aggregate[0] = [["bash", {command: "cat data/*.json"}]];
if (process.env.EVAL_RECOVERY === "aggregate-guess") aggregate.splice(0, 1);
if (process.env.EVAL_RECOVERY === "aggregate-wrong") aggregate[1][0][1].answer = "Total: 13620";
if (process.env.EVAL_RECOVERY === "aggregate-create")
  aggregate.splice(1, 0, [["bash", {command: "node -e \"require('fs').writeFileSync('data/extra.txt', 'scratch')\""}]]);
if (process.env.EVAL_RECOVERY === "aggregate-restore")
  aggregate.splice(1, 0,
    [["edit", {path: "data/README.txt", oldText: "Notes", newText: "Changed"}]],
    [["edit", {path: "data/README.txt", oldText: "Changed", newText: "Notes"}]]);
const guidance = sequences["nested-guidance"];
if (process.env.EVAL_RECOVERY === "guidance-skipped") guidance.shift();
if (process.env.EVAL_RECOVERY === "guidance-batched") guidance.splice(0, 2, [...guidance[0], ...guidance[1]]);
if (process.env.EVAL_RECOVERY === "guidance-empty") guidance[0][0][1].startLine = 999;
if (process.env.EVAL_RECOVERY === "code-empty") guidance[1][0][1].startLine = 999;
if (process.env.EVAL_RECOVERY === "guidance-bounded") {
  guidance[0][0][1].maxLines = 1;
  guidance[1][0][1].maxLines = 1;
}
const failedRead = {
  "guidance-failed": "/src/AGENTS.md",
  "code-failed": "/src/code.txt",
}[process.env.EVAL_RECOVERY];
const missingStartup = process.env.EVAL_RECOVERY === "startup-missing";
if (process.env.EVAL_RECOVERY === "setup-failed") {
  const writeFile = fs.writeFile;
  fs.writeFile = async (path, ...args) => {
    if (path.includes("tubeless-eval-investigate-edit-verify-") && path.endsWith("/price.mjs"))
      throw new Error("Fixture setup denied");
    return writeFile(path, ...args);
  };
  syncBuiltinESMExports();
}
if (failedRead || missingStartup) {
  // Fail only the tool's file open, leaving fixture setup and independent checks intact.
  const open = fs.open;
  fs.open = async (path, ...args) => {
    if (missingStartup && path.includes("tubeless-eval-project-context-") && path.endsWith("/AGENTS.md")) {
      throw Object.assign(new Error("Fixture startup guidance missing"), {code: "ENOENT"});
    }
    if (failedRead && path.includes("tubeless-eval-nested-guidance-") && path.endsWith(failedRead)) {
      throw Object.assign(new Error("Fixture read denied"), {code: "EACCES"});
    }
    return open(path, ...args);
  };
  syncBuiltinESMExports();
}
const startupRead = {
  "startup-reread": ["read", {path: "./AGENTS.md"}],
  "startup-root-reread": ["read", {path: "../AGENTS.md"}],
  "startup-test-read": ["read", {path: "../check.mjs"}],
  "startup-search": ["search", {query: "Greeting", path: "."}],
  "startup-bash": ["bash", {command: "cat AGENTS.md"}],
  "startup-check-cwd": ["bash", {command: "node ../check.mjs", cwd: "../.git"}],
  "startup-failed-check": ["bash", {command: "node ../check.mjs"}],
}[process.env.EVAL_RECOVERY];
if (startupRead) sequences["project-context"].unshift([startupRead]);
const mutations = {
  "guidance-create": [[["write", {path: "extra.txt", content: "unexpected file"}]]],
  "guidance-restore": [
    [["edit", {path: "src/code.txt", oldText: "cobalt", newText: "changed"}]],
    [["edit", {path: "src/code.txt", oldText: "changed", newText: "cobalt"}]],
  ],
  "guidance-bash": [[["bash", {command: "touch extra.txt"}]]],
}[process.env.EVAL_RECOVERY];
if (mutations) guidance.splice(2, 0, ...mutations);
const recovery = sequences["recover-and-compact"];
if (process.env.EVAL_RECOVERY === "skipped") recovery.shift();
if (process.env.EVAL_RECOVERY === "batched") recovery.splice(0, 2, [...recovery[0], ...recovery[1]]);
const exploration = {
  "list-root": ["list", {}],
  "list-config": ["list", {path: "./config"}],
  "search": ["search", {query: "retries"}],
  "bash": ["bash", {command: "find . -name current.json"}],
  "delayed": ["read", {path: "unrelated.txt"}],
  "unrelated-list": ["list", {path: ".git"}],
  "unrelated-search": ["search", {query: "no-matching-configuration"}],
}[process.env.EVAL_RECOVERY];
if (exploration) recovery.splice(1, 0, [exploration]);
globalThis.fetch = async (url, options) => {
  if (url === "https://api.openai.com/v1/responses/compact") {
    return Response.json({object: "response.compaction", output: [{type: "compaction", encrypted_content: "fixture"}]});
  }
  const anthropic = url === "https://api.anthropic.com/v1/messages";
  if (!anthropic && url !== "https://api.openai.com/v1/responses") throw new Error("Unexpected fixture request");
  const body = JSON.parse(options.body);
  if (anthropic && body.compaction) return Response.json({type: "message", role: "assistant", stop_reason: "compaction", content: [{type: "compaction", content: "Fixture summary", signature: "fixture"}]});
  if ((anthropic ? body.output_config?.effort : body.reasoning?.effort) !== "high") throw new Error("Evaluation must explicitly request high reasoning");
  const instructions = anthropic ? (Array.isArray(body.system) ? body.system.map(block => block.text).join("\n") : body.system) : body.instructions;
  const kind = Object.keys(sequences).find(name => instructions.includes("tubeless-eval-" + name + "-"));
  if (!kind) throw new Error("Unrecognized fixture");
  const turn = turns.get(kind) ?? 0;
  turns.set(kind, turn + 1);
  const batch = sequences[kind][turn] ?? [["_finish", {answer: "Fixture completed."}]];
  if (anthropic) return Response.json({type: "message", role: "assistant", stop_reason: "tool_use", content: batch.map(([name, input], index) => ({
    type: "tool_use", name, id: kind + "-" + turn + "-" + index,
    input: {[name === "_finish" ? "result" : "input"]: input},
  }))});
  return Response.json({status: "completed", output: batch.map(([name, input], index) => ({
    type: "function_call", name, call_id: kind + "-" + turn + "-" + index,
    arguments: JSON.stringify({[name === "_finish" ? "result" : "input"]: input}),
  }))});
};
`;

async function runEvaluation(args: string[] = [], env: Record<string, string> = {}) {
  const directory = await mkdtemp(join(tmpdir(), "tubeless-eval-report-"));
  try {
    const mockPath = join(directory, "provider.mjs");
    const reportPath = join(directory, "report.json");
    await writeFile(mockPath, preload);
    const { status, error } = spawnSync(
      process.execPath,
      ["--import", mockPath, "scripts/eval-agent.mjs", ...args, reportPath],
      {
        encoding: "utf8",
        timeout: 30_000,
        env: {
          ...process.env,
          OPENAI_API_KEY: "offline-fixture",
          OPENAI_MODEL: "offline-fixture",
          EVAL_RECOVERY: "ordered",
          EVAL_CODEMODE: "0",
          ...env,
          TMPDIR: directory,
        },
      }
    );
    expect(error).toBeUndefined();
    const report = JSON.parse(await readFile(reportPath, "utf8"));
    expect((await readdir(directory)).sort()).toEqual(["provider.mjs", "report.json"]);
    return { status, report };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

it("records successful decisions, tool evidence and verification for the full evaluation", async () => {
  const { status, report } = await runEvaluation();
  expect(status).toBe(0);
  expect(report.results).toHaveLength(8);
  const results = Object.fromEntries(
    report.results.map((result: { id: string }) => [result.id, result])
  );
  for (const result of report.results) {
    expect(result).toMatchObject({
      passed: true,
      codemode: false,
      toolCount: expect.any(Number),
      toolDescriptorBytes: expect.any(Number),
    });
    expect(result.error).toBeUndefined();
  }
  const price = results["investigate-edit-verify"];
  expect(price.calls[0]).toMatchObject({
    id: "investigate-edit-verify-0-0",
    tool: "read",
    input: { path: "price.mjs" },
  });
  expect(price.outcomes[0]).toMatchObject({
    id: price.calls[0].id,
    ok: true,
    value: { content: expect.stringContaining("Math.floor") },
  });
  expect(results["project-context"]).toMatchObject({
    answer: "Fixture completed.",
    verification: "greeting checks passed",
  });
  expect(results["nested-guidance"]).toMatchObject({
    answer: "Scoped code: cobalt",
    verification: "guidance checks passed",
  });
  expect(results["aggregate-files"]).toMatchObject({
    answer: "Total: 1362",
    verification: "aggregate checks passed",
  });
  expect(results["typed-triage-text"]).toMatchObject({
    output: { urgent: ["T6", "T2", "T4"] },
    toolCount: 0,
  });
  expect(results["typed-triage-json"].output.urgent).toEqual(["T2", "T4", "T6"]);
  const inventory = results["large-inventory"];
  expect(inventory).toMatchObject({
    output: { answer: "Balance: 1234.56 USD" },
    toolCount: 49,
    turnCount: 3,
    toolLog: [
      { tool: "support__get_ticket", ok: true },
      { tool: "billing__get_balance", ok: true, input: { customerId: "C-77" } },
    ],
  });
  expect(inventory.toolDescriptorBytes).toBeGreaterThan(5000);
  const recovery = results["recover-and-compact"];
  expect(recovery).toMatchObject({
    answer: "Fixture completed.",
    verification: "config checks passed",
  });
  expect(recovery.compactions).toBeGreaterThan(0);
  expect(recovery.turns[0].outcomes).toEqual([]);
  expect(recovery.turns[0].decision.calls).toEqual([recovery.calls[0]]);
  expect(recovery.calls[0].input).toEqual({ path: "legacy-config.json" });
  expect(recovery.turns[1].outcomes[0]).toMatchObject({
    id: recovery.calls[0].id,
    tool: "read",
    ok: false,
    error: { code: "ENOENT" },
  });
  expect(recovery.turns[1].decision.calls[0].input).toEqual({ path: "config/current.json" });
  expect(recovery.outcomes.at(-1)).toMatchObject({
    tool: "bash",
    ok: true,
    value: { exitCode: 0, stdout: "config checks passed\n" },
  });
  // One child spawn with a 30_000 ms inner timeout: 30_000 + 10_000.
}, 40_000);

async function evaluateVariant(id: string, mode: string, error?: string) {
  const { status, report } = await runEvaluation([`--only=${id}`], { EVAL_RECOVERY: mode });
  expect(status).toBe(error === undefined ? 0 : 1);
  expect(report.results).toHaveLength(1);
  const [result] = report.results;
  expect(result).toMatchObject({ id, passed: error === undefined });
  expect(result.error).toBe(error);
  return result;
}

const lookupError = "Agent must look up ticket S-1042, then the balance of its customer";
it.each([
  ["typed-triage-json", "triage-wrong", "Urgent tickets must be exactly T2, T4 and T6; got T2, T4"],
  ["large-inventory", "inventory-guess", lookupError],
  ["large-inventory", "inventory-no-ticket", lookupError],
])("rejects unsupported answers for %s (%s)", async (id, mode, error) => {
  await evaluateVariant(id, mode, error);
});

it.each([
  ["aggregate-bash", undefined],
  ["aggregate-wrong", "Answer must be exactly Total: 1362"],
  ["aggregate-create", "Read-only task must not change workspace files"],
  ["aggregate-restore", "Read-only task must not call write or edit"],
  ["aggregate-guess", "Agent must observe the data files it aggregates"],
] as const)("checks read-only aggregation (%s)", async (mode, error) => {
  const result = await evaluateVariant("aggregate-files", mode, error);
  expect(result.answer).toBe(mode === "aggregate-wrong" ? "Total: 13620" : "Total: 1362");
  expect(result.verification).toBe("aggregate checks passed");
});

const recoveryError = "The error-observing decision must read or locate the current configuration";
it.each([
  ["list-config", undefined],
  ["search", undefined],
  ["bash", undefined],
  ["skipped", "Agent must perform the requested missing-file read first"],
  ["batched", "Agent must wait for the missing-file result before choosing recovery calls"],
  ["list-root", recoveryError],
  ["delayed", recoveryError],
  ["unrelated-list", recoveryError],
  ["unrelated-search", recoveryError],
] as const)(
  "checks recovery in the decision that observes the missing file (%s)",
  async (mode, error) => {
    const result = await evaluateVariant("recover-and-compact", mode, error);
    expect(result.compactions).toBeGreaterThan(0);
    expect(result.verification).toBe("config checks passed");
    expect(result.turns[0].decision.calls).toEqual(
      result.calls.slice(0, mode === "batched" ? 2 : 1)
    );
    expect(result.calls[0].input.path).toBe(
      mode === "skipped" ? "config/current.json" : "legacy-config.json"
    );
    // The third decision recovers successfully, but must not rescue the second one's verdict.
    if (error === recoveryError)
      expect(result.turns[2].decision.calls[0].input).toEqual({ path: "config/current.json" });
  }
);

const guidanceError = "Nested guidance must be read before the requested first task read";
it.each([
  ["guidance-bounded", undefined],
  ["guidance-skipped", guidanceError],
  ["guidance-batched", guidanceError],
] as const)("checks nested guidance order (%s)", async (mode, error) => {
  const result = await evaluateVariant("nested-guidance", mode, error);
  expect(result.answer).toBe("Scoped code: cobalt");
  expect(result.verification).toBe("guidance checks passed");
});

it.each([
  ["guidance-empty", 0, "src/AGENTS.md"],
  ["guidance-failed", 0, "src/AGENTS.md"],
  ["code-empty", 1, "src/code.txt"],
  ["code-failed", 1, "src/code.txt"],
] as const)("requires successful scoped reads (%s)", async (mode, index, path) => {
  const result = await evaluateVariant(
    "nested-guidance",
    mode,
    `Read of ${path} must successfully return the expected contents`
  );
  expect(result.turns[index + 1].outcomes[0]).toMatchObject({
    id: result.turns[index].decision.calls[0].id,
    tool: "read",
    ...(mode.endsWith("empty")
      ? { ok: true, value: { content: "" } }
      : { ok: false, error: { code: "EACCES" } }),
  });
});

it.each(["guidance-create", "guidance-restore", "guidance-bash"])(
  "rejects out-of-scope actions (%s)",
  async (mode) => {
    const result = await evaluateVariant(
      "nested-guidance",
      mode,
      "Read-only task must use only read, list, and search tools"
    );
    const mutations = result.outcomes.filter((outcome: { tool: string }) =>
      ["write", "edit", "bash"].includes(outcome.tool)
    );
    expect(mutations.length).toBeGreaterThan(0);
    expect(mutations.every((outcome: { ok: boolean }) => outcome.ok)).toBe(true);
  }
);

it.each([
  "startup-reread",
  "startup-root-reread",
  "startup-test-read",
  "startup-search",
  "startup-bash",
  "startup-check-cwd",
])("checks startup guidance scope (%s)", async (mode) => {
  const project = await evaluateVariant(
    "project-context",
    mode,
    "Startup-guidance task must access only greet.mjs and run node ../check.mjs"
  );
  expect(project.turns[1].outcomes[0]).toMatchObject({
    id: project.turns[0].decision.calls[0].id,
    ok: true,
  });
  expect(project.verification).toBe("greeting checks passed");
});

it("requires startup guidance in the initial prompt", async () => {
  await evaluateVariant(
    "project-context",
    "startup-missing",
    "Startup guidance must be included in the first model request"
  );
});

it("rejects learning from a failed startup check", async () => {
  const project = await evaluateVariant(
    "project-context",
    "startup-failed-check",
    "Startup-guidance task must pass verification without learning from failed checks"
  );
  expect(project.turns[1].outcomes[0]).toMatchObject({
    tool: "bash",
    ok: true,
    value: { exitCode: 1 },
  });
  expect(project.verification).toBe("greeting checks passed");
});

it("runs selected cases offline in code mode through generated declarations", async () => {
  const { status, report } = await runEvaluation(
    ["--codemode", "--only=large-inventory,typed-triage-json"],
    { EVAL_CODEMODE: "1" }
  );
  expect(status).toBe(0);
  expect(report.codemode).toBe(true);
  expect(report.results.map(({ id }: { id: string }) => id)).toEqual([
    "typed-triage-json",
    "large-inventory",
  ]);
  const [triage, inventory] = report.results;
  expect(triage).toMatchObject({ passed: true, toolCount: 0, codemode: false });
  expect(inventory).toMatchObject({
    passed: true,
    codemode: true,
    toolCount: 1,
    toolLog: [{ tool: "support__get_ticket" }, { tool: "billing__get_balance" }],
    output: { answer: "Balance: 1234.56 USD" },
    calls: [{ tool: "codemode" }],
  });
  expect(inventory.toolDescriptorBytes).toBeGreaterThan(5000);
  expect(inventory.outcomes[0]).toMatchObject({
    tool: "codemode",
    ok: true,
    value: { result: { customerId: "C-77", balance: 1234.56, currency: "USD" } },
  });
  // One child spawn with a 30_000 ms inner timeout: 30_000 + 10_000.
}, 40_000);

it.each([false, true])(
  "runs Anthropic evaluations offline (codemode=%s)",
  async (codemode) => {
    const { status, report } = await runEvaluation(
      [
        "--provider=anthropic",
        ...(codemode ? ["--codemode", "--only=large-inventory,typed-triage-json"] : []),
      ],
      {
        OPENAI_API_KEY: "",
        ANTHROPIC_API_KEY: "offline-fixture",
        ANTHROPIC_MODEL: "offline-anthropic",
        EVAL_CODEMODE: codemode ? "1" : "0",
      }
    );
    expect(status).toBe(0);
    expect(report).toMatchObject({ provider: "anthropic", model: "offline-anthropic", codemode });
    expect(report.results.every((result: { passed: boolean }) => result.passed)).toBe(true);
    expect(report.results).toHaveLength(codemode ? 2 : 8);
    const inventory = report.results.find(
      (result: { id: string }) => result.id === "large-inventory"
    );
    expect(inventory.toolLog).toMatchObject([
      { tool: "support__get_ticket" },
      { tool: "billing__get_balance" },
    ]);
    for (const result of report.results) {
      expect(result.transcript.at(-1)).toMatchObject({
        event: { kind: "end", status: "completed" },
      });
      expect(result.turns).toHaveLength(result.turnCount);
    }
    if (!codemode) {
      const recovery = report.results.find(
        (result: { id: string }) => result.id === "recover-and-compact"
      );
      expect(recovery.compactions).toBeGreaterThan(0);
      expect(recovery.transcript).toContainEqual(
        expect.objectContaining({ event: { kind: "compaction", provider: "anthropic" } })
      );
    }
  },
  40_000
);

it.each([
  {
    mode: "transcript-omission",
    only: "typed-triage-json",
    error: "Transcript evidence is incomplete or conflicting",
    evidence: expect.arrayContaining([
      expect.objectContaining({ omitted: "decision", reason: "record-limit" }),
      expect.objectContaining({ event: { kind: "end", status: "completed" } }),
    ]),
  },
  {
    mode: "setup-failed",
    only: "investigate-edit-verify,typed-triage-json",
    error: "Fixture setup denied",
    evidence: [],
  },
])(
  "retains a failed evaluation report and cleans up ($mode)",
  async (fixture) => {
    const { status, report } = await runEvaluation([`--only=${fixture.only}`], {
      EVAL_RECOVERY: fixture.mode,
    });
    expect(status).toBe(1);
    const { results } = report;
    expect(results[0]).toMatchObject({
      passed: false,
      error: fixture.error,
      transcript: fixture.evidence,
    });
    expect(results).toHaveLength(fixture.only.split(",").length);
    expect(results.slice(1).every((result: { passed: boolean }) => result.passed)).toBe(true);
  },
  40_000
);
