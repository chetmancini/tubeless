import {
  count,
  isCheckOutcome,
  nonNegativeNumber,
  object,
  type CheckReportResult,
} from "./contract.js";
import {
  adaptReport,
  location,
  requireReport,
  type CheckReportOptions,
  type ReportBuilder,
} from "./normalize.js";

function readAssertions(content: string, report: ReportBuilder, jest: boolean): void {
  const raw = object(JSON.parse(content));
  requireReport(
    Array.isArray(raw.testResults) && count(raw.numTotalTests) && typeof raw.success === "boolean"
  );
  let hasFailure = false;
  for (const value of raw.testResults as unknown[]) {
    const suite = object(value);
    requireReport(
      typeof suite.name === "string" &&
        (suite.status === "passed" ||
          suite.status === "failed" ||
          (jest && suite.status === "skipped")) &&
        Array.isArray(suite.assertionResults) &&
        (typeof suite.message === "string" || (jest && suite.message == null))
    );
    const file = report.file(suite.name);
    if (suite.message) {
      report.addFailure({ message: suite.message, stack: suite.message, file });
    }
    let failedAssertion = false;
    for (const assertion of suite.assertionResults as unknown[]) {
      const test = object(assertion);
      const messages = test.failureMessages;
      requireReport(
        typeof test.title === "string" &&
          Array.isArray(test.ancestorTitles) &&
          test.ancestorTitles.every((name: unknown) => typeof name === "string") &&
          (messages === null ||
            (Array.isArray(messages) &&
              messages.every((message: unknown) => typeof message === "string"))) &&
          (test.duration == null || nonNegativeNumber(test.duration))
      );
      const position = object(test.location);
      requireReport(
        test.location == null || (position.line !== undefined && position.column !== undefined)
      );
      const status = jest && test.status === "disabled" ? "skipped" : test.status;
      requireReport(isCheckOutcome(status));
      const outcome =
        jest && test.wouldRun === true
          ? "pending"
          : jest && status === "pending"
            ? "skipped"
            : status;
      if (outcome === "failed") failedAssertion = true;
      report.addTest({
        file,
        suite: test.ancestorTitles,
        title: test.title,
        outcome,
        ...(test.duration == null ? {} : { durationMs: test.duration }),
        ...location(position.line, position.column),
        failures: (messages ?? []).map((message: string) => ({ message, stack: message, file })),
      });
    }
    if (suite.status === "failed" && !suite.message && !failedAssertion)
      report.addFailure({ file, message: "Test suite failed without a diagnostic." });
    hasFailure ||= failedAssertion || Boolean(suite.message) || suite.status === "failed";
  }
  if (!raw.success && !hasFailure)
    report.addFailure({ message: "Test run failed without a diagnostic." });
  report.expectTests(raw.numTotalTests);
  if (
    raw.wasInterrupted === true ||
    (!jest && typeof raw.numPendingTestSuites === "number" && raw.numPendingTestSuites > 0)
  ) {
    report.markIncomplete();
  }
}

/** Normalize the Vitest 5 JSON reporter. */
export function vitestCheckReport(
  content: string | undefined,
  options: CheckReportOptions
): CheckReportResult {
  if (content !== undefined && !/^5\.\d+\.\d+(?:[-+].*)?$/.test(options.toolVersion))
    return { state: "unsupported-version" };
  return adaptReport(content, options, "vitest", (input, report) =>
    readAssertions(input, report, false)
  );
}

/** Normalize Jest's CLI JSON results. */
export function jestCheckReport(
  content: string | undefined,
  options: CheckReportOptions
): CheckReportResult {
  return adaptReport(content, options, "jest", (input, report) =>
    readAssertions(input, report, true)
  );
}
