import { resolve } from "node:path";
import type { CheckReportResult } from "../utilities/check-report/contract.js";
import { vitestCheckReport as adaptVitestReport } from "../utilities/check-report/jest-json.js";
import type { CheckReportOptions } from "../utilities/check-report/normalize.js";

/** Caller supplies actual process observations and invocation identity; no subprocess is launched. */
export interface VitestReportOptions extends CheckReportOptions {
  /** Source root, resolved relative to the current directory when needed. */
  root: string;
}

/** Adapt Vitest 5 JSON reporter output, never console text. Retries are final outcomes only. */
export function vitestCheckReport(
  content: string | undefined,
  options: VitestReportOptions
): CheckReportResult {
  return adaptVitestReport(content, { ...options, root: resolve(options.root) });
}
