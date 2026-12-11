import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  CHECK_REPORT_LIMITS,
  cargoTestCheckReport,
  decodeCheckReportResult,
  eslintCheckReport,
  goTestCheckReport,
  jestCheckReport,
  nodeTestCheckReport,
  oxlintCheckReport,
  pytestCheckReport,
  readCheckReport,
  tscCheckReport,
  vitestCheckReport,
  type CheckReport,
  type CheckReportOptions,
} from "tubeless/check-report";

const options = {
  root: "/fixture",
  toolVersion: "1.2.3",
  context: { pipelineId: "check", runId: "run", stepId: "test", attemptId: "attempt" },
  process: { status: "exited", exitCode: 1, signal: null, outputComplete: true },
} satisfies CheckReportOptions;

function fixture(name: string): string {
  return readFileSync(new URL(`../../../fixtures/diagnostics/${name}`, import.meta.url), "utf8");
}

const adapters = [
  ["tsc", tscCheckReport, "tsc-plain.txt", "7.0.2"],
  ["oxlint", oxlintCheckReport, "oxlint-json.json", "1.96.0"],
  ["eslint", eslintCheckReport, "eslint-json.json", "10.16.0"],
  ["jest", jestCheckReport, "jest-json.json", "30.5.2"],
  ["node:test", nodeTestCheckReport, "node-test-json.jsonl", "22.18.0"],
  ["pytest", pytestCheckReport, "pytest-json.json", "9.2.0"],
  ["go test", goTestCheckReport, "go-test-json.jsonl", "1.27.4"],
  ["cargo test", cargoTestCheckReport, "cargo-test-json.jsonl", "1.100.1"],
] as const satisfies ReadonlyArray<
  readonly [CheckReport["tool"]["name"], typeof tscCheckReport, string, string]
>;

function findTest(report: CheckReport, title: string) {
  const result = report.tests.find((test) => test.title === title);
  if (!result) throw new Error(`No reported test named ${title}`);
  return result;
}

describe.each([
  ["Jest", jestCheckReport, "30.5.2"],
  ["Vitest", vitestCheckReport, "5.1.0"],
] as const)("%s failure diagnostics", (_, adapt, toolVersion) => {
  it.each([
    [
      false,
      "failed",
      "",
      "passed",
      [{ file: "a.js", message: "Test suite failed without a diagnostic." }],
    ],
    [false, "passed", "", "passed", [{ message: "Test run failed without a diagnostic." }]],
    [false, "failed", "setup", "passed", [{ file: "a.js", message: "setup", stack: "setup" }]],
    [false, "failed", "", "failed", []],
    [true, "passed", "", "passed", []],
  ] as const)(
    "success %s, suite %s, message %j, assertion %s",
    (success, status, message, assertion, failures) => {
      const result = adapt(
        JSON.stringify({
          success,
          numTotalTests: 1,
          testResults: [
            {
              name: "/fixture/a.js",
              status,
              message,
              assertionResults: [
                { title: "example", ancestorTitles: [], status: assertion, failureMessages: [] },
              ],
            },
          ],
        }),
        { ...options, toolVersion, process: { ...options.process, exitCode: 0 } }
      );
      expect(result).toMatchObject({
        state: "available",
        report: { failures, tests: [{ outcome: assertion }], process: { exitCode: 0 } },
      });
    }
  );
});

describe("structured check adapters", () => {
  it.each(adapters)(
    "%s round-trips a native report through the v1 contract",
    (name, adapt, file, version) => {
      const result = adapt(fixture(file), { ...options, toolVersion: version });
      expect(result.state).toBe("available");
      if (result.state !== "available") throw new Error(result.state);
      const { report } = result;
      expect(report).toMatchObject({
        version: 1,
        tool: { name, version },
        context: options.context,
        process: options.process,
        completeness: "complete",
        truncated: false,
        omittedTests: 0,
      });
      expect(readCheckReport(JSON.stringify(report))).toEqual(result);
      expect(decodeCheckReportResult(result)).toEqual(result);
      expect(
        report.failures.length > 0 || report.tests.some((test) => test.outcome === "failed")
      ).toBe(true);
    }
  );

  it.each(adapters)(
    "%s distinguishes absence, invalid input, oversized input and interrupted capture",
    (_, adapt, file) => {
      expect(adapt(undefined, options)).toEqual({ state: "missing" });
      expect(adapt("{", options)).toEqual({ state: "malformed" });
      expect(adapt("🧪".repeat(500_001), options)).toEqual({ state: "oversized" });
      const process = {
        status: "cancelled",
        exitCode: null,
        signal: null,
        outputComplete: false,
      } as const;
      expect(adapt(fixture(file), { ...options, process })).toMatchObject({
        state: "available",
        report: { process, completeness: "incomplete" },
      });
    }
  );

  it("reads Windows tsc locations, global errors, continuation lines, and a silent success", () => {
    const result = tscCheckReport(
      [
        "c:\\repo\\folder (sample)\\check.ts(12,4): error TS2322: Type mismatch.",
        "  The target expects a string.",
        "error TS5042: Option 'project' cannot be mixed with source files.",
      ].join("\r\n"),
      { ...options, root: "C:\\Repo" }
    );
    expect(result).toMatchObject({
      report: {
        tests: [],
        failures: [
          {
            file: "folder (sample)/check.ts",
            line: 12,
            column: 4,
            message: "error TS2322: Type mismatch.\n  The target expects a string.",
          },
          { message: expect.stringContaining("TS5042") },
        ],
      },
    });
    expect(
      tscCheckReport("", { ...options, process: { ...options.process, exitCode: 0 } })
    ).toMatchObject({
      report: { completeness: "complete", tests: [], failures: [] },
    });
    expect(tscCheckReport("", options)).toMatchObject({ report: { completeness: "incomplete" } });
  });

  it("retains lint location and severity and bounds lengthy diagnostics", () => {
    expect(oxlintCheckReport(fixture("oxlint-json.json"), options)).toMatchObject({
      report: {
        tests: [],
        failures: [
          {
            file: "check.js",
            line: 1,
            column: 1,
            message: expect.stringContaining("eslint(no-debugger)"),
          },
        ],
      },
    });
    const messages = Array.from({ length: 25 }, (_, index) => ({
      ruleId: index ? "rule" : null,
      severity: index ? 1 : 2,
      line: 1,
      column: 4,
      message: "ü".repeat(4_000),
    }));
    const result = eslintCheckReport(
      JSON.stringify([{ filePath: "/fixture/lint.js", messages }]),
      options
    );
    if (result.state !== "available") throw new Error(result.state);
    expect(result.report).toMatchObject({
      completeness: "incomplete",
      truncated: true,
      omittedTests: 0,
      tests: [],
    });
    expect(result.report.failures[0]).toMatchObject({
      file: "lint.js",
      line: 1,
      column: 4,
      message: expect.stringMatching(/^error: /),
    });
    expect(result.report.failures[1].message).toMatch(/^warning rule: /);
    expect(result.report.failures[0].message).toHaveLength(CHECK_REPORT_LIMITS.message);
    expect(Buffer.byteLength(JSON.stringify(result.report))).toBeLessThanOrEqual(
      CHECK_REPORT_LIMITS.bytes
    );
  });

  it("maps Jest skips and keeps suite setup diagnostics", () => {
    const result = jestCheckReport(fixture("jest-json.json"), options);
    if (result.state !== "available") throw new Error(result.state);
    expect(findTest(result.report, "fails")).toMatchObject({
      suite: ["group"],
      file: "check.test.js",
      line: 2,
      outcome: "failed",
      failures: [{ message: expect.stringContaining("Expected: 2") }],
    });
    expect(findTest(result.report, "skipped").outcome).toBe("skipped");
    expect(findTest(result.report, "later").outcome).toBe("todo");
    expect(result.report.failures).toContainEqual(
      expect.objectContaining({
        file: "broken.test.js",
        message: expect.stringContaining("broken setup"),
      })
    );
    expect(
      jestCheckReport(fixture("jest-json.json").replaceAll("/fixture/", "/outside/"), options)
    ).toEqual({ state: "malformed" });
  });

  it("uses ordered Node starts for ancestry and the global summary for completeness", () => {
    const content = fixture("node-test-json.jsonl");
    const result = nodeTestCheckReport(content, options);
    if (result.state !== "available") throw new Error(result.state);
    expect(findTest(result.report, "fails")).toMatchObject({
      suite: ["group"],
      line: 3,
      outcome: "failed",
      failures: [
        { message: "broken assertion", stack: expect.stringContaining("Error: broken assertion") },
      ],
    });
    expect(findTest(result.report, "child")).toMatchObject({
      suite: ["parent"],
      outcome: "passed",
    });
    expect(findTest(result.report, "later").outcome).toBe("todo");
    expect(
      nodeTestCheckReport(content.trimEnd().split("\n").slice(0, -1).join("\n"), options)
    ).toMatchObject({
      report: {
        completeness: "incomplete",
        tests: expect.arrayContaining([expect.objectContaining({ title: "fails" })]),
      },
    });
  });

  it("captures module initialization errors from the Node reporter for each failed file", () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "tubeless-node-report-")));
    const reporter = fileURLToPath(
      new URL("../../../examples/diagnostics/node-test-reporter.mjs", import.meta.url)
    );
    try {
      for (const directory of ["first", "second"]) {
        mkdirSync(join(root, directory));
        writeFileSync(
          join(root, directory, "sample.test.mjs"),
          `throw new Error("${directory} setup detail");\n`
        );
      }
      writeFileSync(
        join(root, "passing.test.mjs"),
        'import { test } from "node:test";\nconsole.error("passing file log");\ntest("passes", () => {});\n'
      );
      const child = spawnSync(
        process.execPath,
        [
          "--test",
          "--test-concurrency=2",
          `--test-reporter=${reporter}`,
          "first/sample.test.mjs",
          "second/sample.test.mjs",
          "passing.test.mjs",
        ],
        { cwd: root, encoding: "utf8", timeout: 10_000 }
      );
      expect(child.error).toBeUndefined();
      expect(child.status).toBe(1);
      const result = nodeTestCheckReport(child.stdout, { ...options, root });
      expect(result).toMatchObject({
        state: "available",
        report: {
          completeness: "incomplete",
          omittedTests: 0,
          tests: [{ title: "passes", outcome: "passed" }],
          failures: ["first", "second"].map((directory) => ({
            file: `${directory}/sample.test.mjs`,
            message: expect.stringContaining(`Error: ${directory} setup detail`),
            stack: expect.stringContaining("at file:"),
          })),
        },
      });
      if (result.state !== "available") throw new Error(result.state);
      expect(result.report.failures[0]?.message).not.toContain("second setup detail");
      expect(result.report.failures[1]?.message).not.toContain("first setup detail");
      expect(JSON.stringify(result)).not.toContain("passing file log");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("maps pytest fixtures, parameterized IDs, and expected failures", () => {
    const result = pytestCheckReport(
      fixture("pytest-json.json").replaceAll("/fixture", "/fixture/python"),
      options
    );
    if (result.state !== "available") throw new Error(result.state);
    expect(findTest(result.report, "test_expected").outcome).toBe("skipped");
    expect(findTest(result.report, "test_unexpected").outcome).toBe("passed");
    expect(findTest(result.report, "test_value[a::b]")).toMatchObject({
      suite: ["TestGroup"],
      file: "python/test_cases.py",
      outcome: "failed",
      failures: [
        { file: "python/test_cases.py", message: expect.stringContaining("AssertionError") },
      ],
    });
    expect(findTest(result.report, "test_setup").failures[0]).toMatchObject({
      message: "ValueError: bad setup",
    });
    const summaryOnly = JSON.parse(fixture("pytest-json.json"));
    delete summaryOnly.tests;
    expect(pytestCheckReport(JSON.stringify(summaryOnly), options)).toMatchObject({
      report: { tests: [], completeness: "incomplete", omittedTests: 4 },
    });
  });

  it("associates interleaved Go failures and scoped names with their package", () => {
    const result = goTestCheckReport(fixture("go-test-json.jsonl"), options);
    if (result.state !== "available") throw new Error(result.state);
    expect(findTest(result.report, "fails")).toMatchObject({
      suite: ["TestRuns"],
      file: "<go:example.com/check>",
      outcome: "failed",
      failures: [{ message: expect.stringContaining("broken assertion") }],
    });
    expect(result.report.failures).toEqual([
      { message: expect.stringContaining("bad.go:2:14: undefined: missing") },
    ]);
    const events = [
      { Action: "start", Package: "first" },
      { Action: "start", Package: "second" },
      { Action: "run", Package: "first", Test: "Repeated" },
      { Action: "pass", Package: "first", Test: "Repeated" },
      { Action: "run", Package: "first", Test: "Repeated" },
      { Action: "fail", Package: "first", Test: "Repeated", Elapsed: 0.25 },
      { Action: "fail", Package: "first" },
      { Action: "run", Package: "second", Test: "Repeated" },
    ];
    expect(
      goTestCheckReport(events.map((event) => JSON.stringify(event)).join("\n"), options)
    ).toMatchObject({
      report: {
        completeness: "incomplete",
        tests: [
          { file: "<go:first>", ambiguous: true, outcome: "passed" },
          { file: "<go:first>", ambiguous: true, outcome: "failed", durationMs: 250 },
          { file: "<go:second>", ambiguous: false, outcome: "pending" },
        ],
      },
    });
  });

  it.each(["frame", undefined])(
    "retains Go TestMain cleanup output after a test failure with frame metadata %s",
    (OutputType) => {
      const Package = "example.com/check";
      const events = [
        { Action: "start" },
        { Action: "run", Test: "TestFails" },
        { Action: "output", Test: "TestFails", Output: "assertion failed\n" },
        { Action: "fail", Test: "TestFails" },
        { Action: "output", Output: "FAIL\n", OutputType },
        { Action: "output", Output: "connection cleanup failed\n" },
        { Action: "output", Output: `FAIL\t${Package}\t0.003s\n`, OutputType },
        { Action: "fail" },
      ];
      const content = events.map((event) => JSON.stringify({ Package, ...event })).join("\n");
      expect(goTestCheckReport(content, options)).toMatchObject({
        report: {
          completeness: "complete",
          tests: [
            { title: "TestFails", outcome: "failed", failures: [{ message: "assertion failed" }] },
          ],
          failures: [{ message: "connection cleanup failed" }],
        },
      });
    }
  );

  it("uses Cargo harness scopes, tracks partial suites and retains compiler messages", () => {
    const content = fixture("cargo-test-json.jsonl");
    const result = cargoTestCheckReport(content, options);
    if (result.state !== "available") throw new Error(result.state);
    expect(findTest(result.report, "broken")).toMatchObject({
      file: "<cargo:libtest-1>",
      outcome: "failed",
      failures: [{ message: expect.stringContaining("broken assertion") }],
    });
    expect(findTest(result.report, "it_works")).toMatchObject({
      suite: ["tests"],
      outcome: "passed",
    });
    const half = content.trimEnd().split("\n").slice(0, -2).join("\n");
    expect(cargoTestCheckReport(half, options)).toMatchObject({
      report: { completeness: "incomplete", omittedTests: 1 },
    });
    const compilerOutput = [
      {
        reason: "compiler-message",
        message: {
          level: "error",
          message: "missing name",
          spans: [{ file_name: "src/lib.rs", is_primary: true, line_start: 2, column_start: 5 }],
        },
      },
      { reason: "build-finished", success: false },
    ];
    expect(
      cargoTestCheckReport(compilerOutput.map((event) => JSON.stringify(event)).join("\n"), options)
    ).toMatchObject({
      report: {
        tests: [],
        completeness: "incomplete",
        failures: [{ file: "src/lib.rs", line: 2, column: 5, message: "missing name" }],
      },
    });
  });
});
