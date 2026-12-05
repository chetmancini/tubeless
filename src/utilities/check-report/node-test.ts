import { count, nonNegativeNumber, object, type CheckReportResult } from "./contract.js";
import {
  adaptReport,
  jsonLines,
  location,
  requireReport,
  type CheckReportOptions,
} from "./normalize.js";

function errorDetail(error: Record<string, unknown>): { message: string; stack?: string } {
  const cause = object(error.cause);
  const message = typeof cause.message === "string" ? cause.message : error.message;
  const stack = typeof cause.stack === "string" ? cause.stack : error.stack;
  return {
    message: typeof message === "string" ? message : "node:test reported a failure",
    ...(typeof stack === "string" ? { stack } : {}),
  };
}

/** Normalize newline-delimited Node TestsStream events with serialized Error details. */
export function nodeTestCheckReport(
  content: string | undefined,
  options: CheckReportOptions
): CheckReportResult {
  return adaptReport(content, options, "node:test", (input, report) => {
    // Start and result events are emitted in report order. Execution-order
    // events such as enqueue and complete can be interleaved across files.
    const ancestry: string[] = [];
    const stderrByFile = new Map<string, string[]>();
    let expected: number | undefined;
    let fileFailures = 0;
    for (const value of jsonLines(input)) {
      const event = object(value);
      requireReport(typeof event.type === "string" && event.type.startsWith("test:"));
      const data = object(event.data);
      if (event.type === "test:stderr") {
        const path = data.entryFile ?? data.file;
        requireReport(typeof path === "string" && typeof data.message === "string");
        const file = report.sourcePath(path);
        if (file) {
          const chunks = stderrByFile.get(file) ?? [];
          chunks.push(data.message);
          stderrByFile.set(file, chunks);
        }
        continue;
      }
      if (event.type === "test:summary" && data.file === undefined) {
        const counts = object(data.counts);
        requireReport(expected === undefined && count(counts.tests));
        expected = counts.tests;
        continue;
      }
      if (event.type !== "test:start" && event.type !== "test:pass" && event.type !== "test:fail")
        continue;
      requireReport(count(data.nesting) && data.nesting <= 32 && typeof data.name === "string");
      if (data.nesting > ancestry.length) report.markIncomplete();
      if (event.type === "test:start") {
        ancestry.splice(data.nesting, ancestry.length, data.name);
        continue;
      }
      const suite = ancestry.slice(0, data.nesting);
      ancestry.splice(data.nesting);
      const details = object(data.details);
      const error = object(details.error);
      const failed = event.type === "test:fail";
      const outcome = data.skip
        ? "skipped"
        : data.todo
          ? "todo"
          : error.failureType === "cancelledByParent"
            ? "pending"
            : failed
              ? "failed"
              : "passed";
      const path = data.file ?? data.entryFile;
      requireReport(typeof path === "string");
      const file = report.file(path);
      const position = location(data.line, data.column);
      const failure = { ...errorDetail(error), file, ...position };
      const fileFailure = failed && (error.exitCode != null || error.signal != null);
      if (fileFailure) {
        fileFailures++;
        const stderr = stderrByFile.get(file)?.join("").trim();
        stderrByFile.delete(file);
        report.addFailure(
          stderr ? { ...failure, message: `${failure.message}\n${stderr}`, stack: stderr } : failure
        );
        report.markIncomplete();
      } else if (details.type === "suite") {
        if (outcome === "failed" && error.failureType !== "subtestsFailed")
          report.addFailure(failure);
      } else {
        requireReport(details.duration_ms === undefined || nonNegativeNumber(details.duration_ms));
        report.addTest({
          file,
          suite,
          title: data.name,
          outcome,
          ...position,
          ...(details.duration_ms === undefined ? {} : { durationMs: details.duration_ms }),
          failures: outcome === "failed" ? [failure] : [],
        });
      }
    }
    if (expected === undefined || ancestry.length || fileFailures > expected)
      report.markIncomplete();
    if (expected !== undefined) report.expectTests(Math.max(0, expected - fileFailures));
  });
}
