export {
  STRUCTURED_ERROR_LIMITS,
  structuredError,
  projectStructuredErrors,
  type StructuredError,
  type StructuredErrors,
} from "./structured-error.js";

export {
  CHECK_REPORT_LIMITS,
  checkReportCompleteness,
  decodeCheckReportResult,
  readCheckReport,
  type CheckFailure,
  type CheckProcessOutcome,
  type CheckReport,
  type CheckReportResult,
  type CheckTest,
  type CheckToolName,
} from "./check-report/contract.js";
export type { CheckReportOptions } from "./check-report/normalize.js";
export {
  eslintCheckReport,
  oxlintCheckReport,
  tscCheckReport,
} from "./check-report/diagnostics.js";
export { jestCheckReport, vitestCheckReport } from "./check-report/jest-json.js";
export { nodeTestCheckReport } from "./check-report/node-test.js";
export { pytestCheckReport } from "./check-report/pytest.js";
export { goTestCheckReport } from "./check-report/go-test.js";
export { cargoTestCheckReport } from "./check-report/cargo-test.js";
