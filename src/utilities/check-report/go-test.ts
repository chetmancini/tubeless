import { object, type CheckReportResult } from "./contract.js";
import {
  adaptReport,
  jsonLines,
  milliseconds,
  requireReport,
  type CheckReportOptions,
  type ReportBuilder,
} from "./normalize.js";

interface PackageRun {
  output: string[];
  active: Map<string, string[]>;
  failedTest: boolean;
}

function goTest(
  report: ReportBuilder,
  pkg: string,
  name: string,
  outcome: "passed" | "failed" | "skipped" | "pending",
  chunks: string[],
  elapsed?: unknown
): void {
  const suite = name.split("/");
  const title = suite.pop()!;
  const message = chunks.join("").trim() || `${name} failed`;
  report.addTest({
    file: `<go:${pkg}>`,
    suite,
    title,
    outcome,
    ...(elapsed === undefined ? {} : { durationMs: milliseconds(elapsed) }),
    failures: outcome === "failed" ? [{ message }] : [],
  });
}

/** Normalize the interleaved test and build events from go test -json. */
export function goTestCheckReport(
  content: string | undefined,
  options: CheckReportOptions
): CheckReportResult {
  return adaptReport(content, options, "go test", (input, report) => {
    const packages = new Map<string, PackageRun>();
    const builds = new Map<string, string[]>();
    let terminal = false;
    for (const value of jsonLines(input)) {
      const event = object(value);
      const action = event.Action;
      if (action === "build-output" || action === "build-fail") {
        requireReport(typeof event.ImportPath === "string" && event.ImportPath);
        const output = builds.get(event.ImportPath) ?? [];
        if (action === "build-output") {
          requireReport(typeof event.Output === "string");
          output.push(event.Output);
          builds.set(event.ImportPath, output);
        } else {
          terminal = true;
          report.addFailure({
            message: output.join("").trim() || `Failed to build ${event.ImportPath}`,
          });
          builds.delete(event.ImportPath);
        }
        continue;
      }
      requireReport(
        typeof event.Package === "string" &&
          event.Package &&
          (event.Test === undefined || typeof event.Test === "string")
      );
      const pkg = event.Package;
      const test = event.Test;
      if (action === "start") {
        requireReport(!test && !packages.has(pkg));
        packages.set(pkg, { output: [], active: new Map(), failedTest: false });
        continue;
      }
      const run = packages.get(pkg);
      requireReport(run);
      switch (action) {
        case "run":
          requireReport(test && !run.active.has(test));
          run.active.set(test, []);
          break;
        case "output": {
          requireReport(typeof event.Output === "string");
          if (
            event.OutputType === "frame" ||
            (!test && event.Output.startsWith(`FAIL\t${pkg}\t`)) ||
            /^\s*(?:=== |--- (?:PASS|FAIL|SKIP): |FAIL\s*$|PASS\s*$)/.test(event.Output)
          )
            break;
          const chunks = test ? (run.active.get(test) ?? []) : run.output;
          chunks.push(event.Output);
          if (test) run.active.set(test, chunks);
          break;
        }
        case "pass":
        case "fail":
        case "skip":
        case "bench":
          if (test) {
            const status = action === "fail" ? "failed" : action === "skip" ? "skipped" : "passed";
            goTest(report, pkg, test, status, run.active.get(test) ?? [], event.Elapsed);
            run.active.delete(test);
            if (action === "fail") run.failedTest = true;
          } else {
            requireReport(action !== "bench");
            for (const [name, output] of run.active) goTest(report, pkg, name, "pending", output);
            if (action === "fail" && !event.FailedBuild) {
              const message = run.output.join("").trim();
              if (message || !run.failedTest) {
                report.addFailure({ message: message || `Tests failed in ${pkg}` });
              }
            }
            packages.delete(pkg);
            terminal = true;
          }
          break;
        case "pause":
        case "cont":
        case "attr":
        case "artifacts":
          break;
        default:
          throw new Error("Invalid Go test action");
      }
    }
    if (!terminal || packages.size) report.markIncomplete();
    for (const [pkg, run] of packages) {
      for (const [name, output] of run.active) goTest(report, pkg, name, "pending", output);
    }
  });
}
