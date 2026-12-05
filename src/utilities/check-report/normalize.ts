import {
  CHECK_REPORT_LIMITS as L,
  checkReportCompleteness,
  readCheckReport,
  nonNegativeNumber,
  optionalLocation,
  type CheckFailure,
  type CheckReport,
  type CheckReportResult,
  type CheckTest,
  type CheckToolName,
} from "./contract.js";

/** Observations supplied by the caller. Adapters do not execute the tool or read files. */
export interface CheckReportOptions {
  /** Absolute source root as seen by the tool. */
  root: string;
  toolVersion: string;
  context: CheckReport["context"];
  process: CheckReport["process"];
}

export function requireReport(condition: unknown): asserts condition {
  if (!condition) throw new Error("Invalid tool report");
}

export function milliseconds(seconds: unknown): number {
  requireReport(nonNegativeNumber(seconds));
  const durationMs = seconds * 1000;
  requireReport(nonNegativeNumber(durationMs));
  return durationMs;
}

export function location(line: unknown, column?: unknown): Pick<CheckFailure, "line" | "column"> {
  requireReport(optionalLocation(line, 1) && optionalLocation(column, 0));
  return { line, column };
}

function absolutePath(value: string): { volume: string; parts: string[] } | undefined {
  const match = /^([A-Za-z]:)\//.exec(value) ?? /^\/\/([^/]+\/[^/]+)(?:\/|$)/.exec(value);
  if (match) {
    return { volume: match[1].toLowerCase(), parts: value.slice(match[0].length).split("/") };
  }
  return value.startsWith("/") ? { volume: "", parts: value.split("/") } : undefined;
}

function compactPath(parts: readonly string[]): string[] {
  const compact: string[] = [];
  for (const part of parts) {
    if (part === "..") compact.pop();
    else if (part && part !== ".") compact.push(part);
  }
  return compact;
}

function lastNonFailedTest(tests: readonly CheckTest[]): number {
  for (let index = tests.length - 1; index >= 0; index--)
    if (tests[index].outcome !== "failed") return index;
  return -1;
}

const utf8 = new TextEncoder();

export function adaptReport(
  content: string | undefined,
  options: CheckReportOptions,
  tool: CheckToolName,
  parse: (content: string, report: ReportBuilder) => void
): CheckReportResult {
  if (content === undefined) return { state: "missing" };
  if (content.length > L.inputBytes || utf8.encode(content).byteLength > L.inputBytes)
    return { state: "oversized" };
  try {
    requireReport(typeof options.toolVersion === "string" && options.toolVersion.length > 0);
    const report = new ReportBuilder(tool, options);
    parse(content, report);
    return report.finish();
  } catch {
    return { state: "malformed" };
  }
}

export function* jsonLines(content: string): Generator<unknown> {
  for (const line of content.split("\n")) {
    if (line.trim()) yield JSON.parse(line);
  }
}

type ObservedTest = Omit<CheckTest, "id" | "ambiguous" | "failures"> & {
  failures?: CheckFailure[];
};

export class ReportBuilder {
  readonly #report: CheckReport;
  readonly #root: string[];
  readonly #volume: string;
  readonly #duplicates = new Map<string, { count: number; first?: CheckTest }>();
  #observed = 0;

  constructor(name: CheckToolName, options: CheckReportOptions) {
    const root = absolutePath(options.root.replaceAll("\\", "/"));
    requireReport(root && !options.root.includes("\0"));
    this.#volume = root.volume;
    this.#root = compactPath(root.parts);
    this.#report = {
      version: 1,
      tool: { name, version: options.toolVersion },
      context: options.context,
      process: options.process,
      completeness: "complete",
      truncated: false,
      omittedTests: 0,
      tests: [],
      failures: [],
    };
  }

  file(path: string, base = ""): string {
    const file = this.sourcePath(path, base);
    requireReport(file);
    return file;
  }

  /** Returns an empty string for the root itself and undefined for out-of-root paths. */
  sourcePath(path: string, base = ""): string | undefined {
    if (!path || path.includes("\0")) return undefined;
    const input = path.replaceAll("\\", "/");
    const absolute = absolutePath(input);
    if (absolute ? absolute.volume !== this.#volume : /^[A-Za-z]:/.test(input)) return undefined;
    const parts = compactPath(
      absolute?.parts ?? [...this.#root, ...base.split("/"), ...input.split("/")]
    );
    if (
      parts.length < this.#root.length ||
      this.#root.some((part, index) =>
        this.#volume ? part.toLowerCase() !== parts[index].toLowerCase() : part !== parts[index]
      )
    )
      return undefined;
    const relative = parts.slice(this.#root.length).join("/");
    return relative.length <= L.identity ? relative : undefined;
  }

  markIncomplete(): void {
    this.#report.completeness = "incomplete";
  }

  expectTests(count: number): void {
    if (count !== this.#observed) this.markIncomplete();
    this.#report.omittedTests = Math.max(0, count - this.#observed);
  }

  #clip(value: string, limit: number): string {
    if (value.length > limit) this.#report.truncated = true;
    return value.slice(0, limit);
  }

  #detail(failure: CheckFailure): CheckFailure {
    return {
      ...failure,
      message: this.#clip(failure.message, L.message),
      ...(failure.stack === undefined ? {} : { stack: this.#clip(failure.stack, L.stack) }),
    };
  }

  addFailure(failure: CheckFailure): void {
    if (this.#report.failures.length === 16) this.#report.truncated = true;
    else this.#report.failures.push(this.#detail(failure));
  }

  addTest(test: ObservedTest): void {
    this.#observed++;
    const key = JSON.stringify([test.file, test.suite, test.title]);
    const group = this.#duplicates.get(key) ?? { count: 0 };
    const id = JSON.stringify([test.file, test.suite, test.title, group.count]);
    requireReport(test.file && test.suite.length <= 32 && id.length <= L.identity);
    if (group.first) group.first.ambiguous = true;
    group.count++;
    this.#duplicates.set(key, group);
    const tests = this.#report.tests;
    if (tests.length === L.tests) {
      this.#report.truncated = true;
      const replace = test.outcome === "failed" ? lastNonFailedTest(tests) : -1;
      if (replace === -1) return;
      tests.splice(replace, 1);
    }
    const { failures = [], ...fields } = test;
    if (failures.length > L.failures) this.#report.truncated = true;
    const retained: CheckTest = {
      ...fields,
      id,
      ambiguous: group.count > 1,
      failures: failures.slice(0, L.failures).map((failure) => this.#detail(failure)),
    };
    group.first ??= retained;
    tests.push(retained);
  }

  finish(): CheckReportResult {
    const report = this.#report;
    report.omittedTests += this.#observed - report.tests.length;
    report.completeness = checkReportCompleteness(report);
    for (const entries of [report.tests, report.failures]) {
      while (utf8.encode(JSON.stringify(report)).byteLength > L.bytes && entries.length) {
        const discard = entries === report.tests ? lastNonFailedTest(report.tests) : -1;
        entries.splice(discard < 0 ? entries.length - 1 : discard, 1);
        if (entries === report.tests) report.omittedTests++;
        report.truncated = true;
        this.markIncomplete();
      }
    }
    return readCheckReport(JSON.stringify(report));
  }
}
