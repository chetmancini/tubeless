import {
  count,
  object,
  type CheckFailure,
  type CheckReportResult,
  type CheckTest,
} from "./contract.js";
import {
  adaptReport,
  location,
  milliseconds,
  requireReport,
  type CheckReportOptions,
  type ReportBuilder,
} from "./normalize.js";

function outcome(value: unknown): CheckTest["outcome"] {
  switch (value) {
    case "passed":
    case "failed":
    case "skipped":
      return value;
    case "xpassed":
      return "passed";
    case "error":
      return "failed";
    case "xfailed":
      return "skipped";
    default:
      throw new Error("Invalid pytest outcome");
  }
}

function stageFailure(
  stage: Record<string, unknown>,
  phase: string,
  file: string,
  base: string,
  report: ReportBuilder
): CheckFailure {
  const crash = object(stage.crash);
  const stack = typeof stage.longrepr === "string" ? stage.longrepr : undefined;
  const crashFile =
    typeof crash.path === "string" ? report.sourcePath(crash.path, base) : undefined;
  return {
    message:
      typeof crash.message === "string" ? crash.message : (stack ?? `pytest ${phase} failed`),
    ...(stack === undefined ? {} : { stack }),
    ...(crash.path === undefined
      ? { file }
      : crashFile
        ? { file: crashFile, ...location(crash.lineno) }
        : {}),
  };
}

/** Normalize the pytest-json-report plugin's session JSON. */
export function pytestCheckReport(
  content: string | undefined,
  options: CheckReportOptions
): CheckReportResult {
  return adaptReport(content, options, "pytest", (input, report) => {
    const raw = object(JSON.parse(input));
    const summary = object(raw.summary);
    requireReport(typeof raw.root === "string" && count(raw.exitcode) && count(summary.total));
    const base = report.sourcePath(raw.root);
    requireReport(
      base !== undefined &&
        (raw.tests === undefined || Array.isArray(raw.tests)) &&
        (raw.collectors === undefined || Array.isArray(raw.collectors))
    );
    for (const value of (raw.collectors ?? []) as unknown[]) {
      const entry = object(value);
      requireReport(typeof entry.nodeid === "string" && typeof entry.outcome === "string");
      if (entry.outcome !== "failed") continue;
      const path = entry.nodeid.split("::", 1)[0];
      const file = path && report.sourcePath(path, base);
      const message =
        typeof entry.longrepr === "string" ? entry.longrepr : "pytest collection failed";
      report.addFailure({ message, stack: message, ...(file ? { file } : {}) });
    }
    for (const value of (raw.tests ?? []) as unknown[]) {
      const test = object(value);
      requireReport(
        typeof test.nodeid === "string" && (test.lineno === undefined || count(test.lineno))
      );
      const separator = test.nodeid.indexOf("::");
      requireReport(separator > 0);
      const parameter = test.nodeid.indexOf("[", separator + 2);
      const name = parameter < 0 ? test.nodeid : test.nodeid.slice(0, parameter);
      const parts = name.split("::");
      const path = parts.shift()!;
      const title = parts.pop();
      requireReport(title);
      const file = report.file(path, base);
      const failures: CheckFailure[] = [];
      let durationMs: number | undefined;
      for (const phase of ["setup", "call", "teardown"]) {
        const stage = object(test[phase]);
        if (stage.duration !== undefined)
          durationMs = (durationMs ?? 0) + milliseconds(stage.duration);
        if (stage.outcome === "failed")
          failures.push(stageFailure(stage, phase, file, base, report));
      }
      const status = outcome(test.outcome);
      if (status === "failed" && !failures.length)
        failures.push({ message: `pytest reported ${String(test.outcome)}`, file });
      report.addTest({
        file,
        suite: parts,
        title: title + (parameter < 0 ? "" : test.nodeid.slice(parameter)),
        outcome: status,
        ...location(test.lineno === undefined ? undefined : test.lineno + 1),
        ...(durationMs === undefined ? {} : { durationMs }),
        failures,
      });
    }
    report.expectTests(summary.total);
    if (raw.exitcode !== 0 && raw.exitcode !== 1 && raw.exitcode !== 5) report.markIncomplete();
  });
}
