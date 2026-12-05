import { count, object, type CheckReportResult } from "./contract.js";
import {
  adaptReport,
  jsonLines,
  location,
  milliseconds,
  requireReport,
  type CheckReportOptions,
} from "./normalize.js";

interface LibtestSuite {
  count: number;
  observed: number;
  active: Set<string>;
}

/** Normalize Cargo JSON build messages and nightly libtest JSON test events. */
export function cargoTestCheckReport(
  content: string | undefined,
  options: CheckReportOptions
): CheckReportResult {
  return adaptReport(content, options, "cargo test", (input, report) => {
    let suite: LibtestSuite | undefined;
    let index = 0;
    let expected = 0;
    let buildFailed = false;
    let sawCompilerError = false;
    for (const value of jsonLines(input)) {
      const event = object(value);
      if (typeof event.reason === "string") {
        if (event.reason === "build-finished") {
          requireReport(typeof event.success === "boolean");
          buildFailed = !event.success;
        } else if (event.reason === "compiler-message") {
          const diagnostic = object(event.message);
          if (diagnostic.level !== "error" && diagnostic.level !== "failure-note") continue;
          requireReport(typeof diagnostic.message === "string");
          const span = object(
            Array.isArray(diagnostic.spans)
              ? diagnostic.spans.find((value: unknown) => object(value).is_primary === true)
              : undefined
          );
          const file =
            typeof span.file_name === "string" ? report.sourcePath(span.file_name) : undefined;
          report.addFailure({
            message: diagnostic.message,
            ...(typeof diagnostic.rendered === "string" ? { stack: diagnostic.rendered } : {}),
            ...(file ? { file, ...location(span.line_start, span.column_start) } : {}),
          });
          sawCompilerError = true;
        }
        continue;
      }
      if (event.type === "suite") {
        if (event.event === "started") {
          requireReport(
            !suite && count(event.test_count) && Number.isSafeInteger(expected + event.test_count)
          );
          suite = { count: event.test_count, observed: 0, active: new Set() };
          expected += suite.count;
          index++;
        } else {
          requireReport(
            suite && (event.event === "ok" || event.event === "failed" || event.event === "timeout")
          );
          if (suite.observed !== suite.count || suite.active.size) report.markIncomplete();
          if (event.event === "timeout")
            report.addFailure({ message: `Cargo test suite ${index} timed out` });
          suite = undefined;
        }
        continue;
      }
      requireReport(
        suite && typeof event.name === "string" && (event.type === "test" || event.type === "bench")
      );
      if (event.event === "started" || event.event === "timeout") {
        suite.active.add(event.name);
        continue;
      }
      const failed = event.event === "failed" || event.event === "allowed_fail";
      requireReport(
        failed || event.event === "ok" || event.event === "ignored" || event.type === "bench"
      );
      suite.active.delete(event.name);
      suite.observed++;
      const names = event.name.includes(" - ") ? [event.name] : event.name.split("::");
      const title = names.pop()!;
      const output = typeof event.stdout === "string" ? event.stdout.trim() : "";
      report.addTest({
        file: `<cargo:libtest-${index}>`,
        suite: names,
        title,
        outcome: failed ? "failed" : event.event === "ignored" ? "skipped" : "passed",
        ...(event.exec_time === undefined ? {} : { durationMs: milliseconds(event.exec_time) }),
        failures: failed ? [{ message: output || `${event.name} failed` }] : [],
      });
    }
    if (suite || index === 0 || buildFailed) report.markIncomplete();
    if (buildFailed && !sawCompilerError) report.addFailure({ message: "Cargo build failed" });
    report.expectTests(expected);
  });
}
