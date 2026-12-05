import { object, type CheckFailure, type CheckReportResult } from "./contract.js";
import { adaptReport, location, requireReport, type CheckReportOptions } from "./normalize.js";

/** Normalize the English diagnostics emitted by tsc --pretty false. */
export function tscCheckReport(
  content: string | undefined,
  options: CheckReportOptions
): CheckReportResult {
  return adaptReport(content, options, "tsc", (input, report) => {
    let failure: CheckFailure | undefined;
    for (const line of input.split(/\r?\n/)) {
      const diagnostic =
        /^(?:(.+)\((\d+),(\d+)\): )?(error|warning|suggestion|message) (TS\d+): (.*)$/.exec(line);
      if (diagnostic) {
        if (failure) report.addFailure({ ...failure, message: failure.message.trimEnd() });
        const [, path, row, column, severity, code, message] = diagnostic;
        const file = path && report.sourcePath(path);
        failure = {
          message: `${severity} ${code}: ${message}`,
          ...(file ? { file, ...location(Number(row), Number(column)) } : {}),
        };
      } else if (line.trim()) {
        requireReport(failure && /^\s/.test(line));
        failure.message += `\n${line}`;
      }
    }
    if (failure) report.addFailure({ ...failure, message: failure.message.trimEnd() });
    else if (options.process.status !== "exited" || options.process.exitCode !== 0)
      report.markIncomplete();
  });
}

/** Normalize ESLint --format json output. */
export function eslintCheckReport(
  content: string | undefined,
  options: CheckReportOptions
): CheckReportResult {
  return adaptReport(content, options, "eslint", (input, report) => {
    const results: unknown = JSON.parse(input);
    requireReport(Array.isArray(results));
    for (const result of results as unknown[]) {
      const entry = object(result);
      requireReport(typeof entry.filePath === "string" && Array.isArray(entry.messages));
      const file = report.sourcePath(entry.filePath);
      for (const value of entry.messages as unknown[]) {
        const diagnostic = object(value);
        requireReport(
          typeof diagnostic.message === "string" &&
            (diagnostic.severity === 1 || diagnostic.severity === 2) &&
            (diagnostic.ruleId == null || typeof diagnostic.ruleId === "string")
        );
        const severity = diagnostic.severity === 2 ? "error" : "warning";
        const rule = diagnostic.ruleId ? ` ${diagnostic.ruleId}` : "";
        report.addFailure({
          message: `${severity}${rule}: ${diagnostic.message}`,
          ...(file ? { file, ...location(diagnostic.line, diagnostic.column) } : {}),
        });
      }
    }
  });
}

/** Normalize Oxlint --format json output. */
export function oxlintCheckReport(
  content: string | undefined,
  options: CheckReportOptions
): CheckReportResult {
  return adaptReport(content, options, "oxlint", (input, report) => {
    const raw = object(JSON.parse(input));
    requireReport(Array.isArray(raw.diagnostics));
    for (const value of raw.diagnostics as unknown[]) {
      const diagnostic = object(value);
      requireReport(
        typeof diagnostic.message === "string" &&
          typeof diagnostic.severity === "string" &&
          (diagnostic.code == null || typeof diagnostic.code === "string") &&
          (diagnostic.filename == null || typeof diagnostic.filename === "string") &&
          (diagnostic.labels == null || Array.isArray(diagnostic.labels))
      );
      const file = diagnostic.filename && report.sourcePath(diagnostic.filename);
      const span = object(object(diagnostic.labels?.[0]).span);
      const code = diagnostic.code ? ` ${diagnostic.code}` : "";
      report.addFailure({
        message: `${diagnostic.severity}${code}: ${diagnostic.message}`,
        ...(file ? { file, ...location(span.line, span.column) } : {}),
      });
    }
  });
}
