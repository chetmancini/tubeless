import { isJsonObject } from "../canonical-json.js";

export const NODE_CHECK_TOOLCHAIN = Object.freeze({ node: "24", bun: "1.4.4" } as const);
export const NODE_CHECK_VITEST_VERSION = "5.1.0";

export function exactFields(
  value: unknown,
  keys: readonly string[],
  label: string
): Record<string, unknown> {
  if (
    !isJsonObject(value) ||
    Object.keys(value).length !== keys.length ||
    !keys.every((key) => Object.hasOwn(value, key))
  )
    throw new TypeError(`Invalid ${label} fields.`);
  return value;
}

export function isDigest(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(value);
}

export function isGitObjectId(value: unknown): value is string {
  return typeof value === "string" && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value);
}

export function isNodeCheckStepId(value: unknown): value is string {
  return typeof value === "string" && /^[a-z][a-z0-9-]{0,47}$/.test(value);
}

/** Report files are confined to one dedicated directory. */
export function isNodeCheckReportPath(value: unknown): value is string {
  return typeof value === "string" && /^\.tubeless-reports\/[a-zA-Z0-9_-]{1,80}\.json$/.test(value);
}
