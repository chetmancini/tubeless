// Portable declarations compile without ambient Node types.
import {
  CHECK_REPORT_LIMITS,
  cargoTestCheckReport,
  eslintCheckReport,
  goTestCheckReport,
  jestCheckReport,
  nodeTestCheckReport,
  oxlintCheckReport,
  pytestCheckReport,
  tscCheckReport,
  vitestCheckReport as portableVitestCheckReport,
  readCheckReport,
  decodeCheckReportResult,
  projectStructuredErrors,
  structuredError,
  STRUCTURED_ERROR_LIMITS,
  type CheckReport,
  type CheckReportResult,
  type CheckReportOptions,
  type CheckProcessOutcome,
} from "tubeless/check-report";
import { vitestCheckReport } from "tubeless/node";

const process: CheckProcessOutcome = {
  status: "exited",
  exitCode: 1,
  signal: null,
  outputComplete: true,
};
const context: CheckReport["context"] = { pipelineId: "check", runId: "run", stepId: "test" };
const decoded: CheckReportResult = readCheckReport(undefined);
const options: CheckReportOptions = {
  root: "/source",
  toolVersion: "5.1.0",
  context,
  process,
};
const adapted: CheckReportResult = vitestCheckReport(undefined, options);
for (const adapter of [
  cargoTestCheckReport,
  eslintCheckReport,
  goTestCheckReport,
  jestCheckReport,
  nodeTestCheckReport,
  oxlintCheckReport,
  pytestCheckReport,
  tscCheckReport,
  portableVitestCheckReport,
]) {
  const result: CheckReportResult = adapter(undefined, options);
}
const limit: number = CHECK_REPORT_LIMITS.bytes;

const bounded = structuredError({ message: "failure", sourceCode: "EFAIL" });
const projected = projectStructuredErrors([bounded]);
const result = decodeCheckReportResult(adapted);
const errorLimit: number = STRUCTURED_ERROR_LIMITS.bytes;
