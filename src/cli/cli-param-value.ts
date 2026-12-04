import * as fs from "fs";
import * as path from "path";
import { didYouMean } from "../utilities/suggest.js";
import { isMultipleParam, type CliParamEntry } from "./cli-params.js";
import type { CliNumberParam, CliParam } from "./cli-types.js";

export type ResolvedParamValue = string | number | boolean | (string | number)[] | undefined;

type ParamValueSource = "argv" | "env" | "default" | "structured";

function isBooleanValue(value: unknown): value is boolean {
  return typeof value === "boolean";
}

function isStringValue(value: unknown): value is string {
  return typeof value === "string";
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function structuredShapeError(label: string, param: CliParam, value: unknown): string | undefined {
  if (param.type === "boolean") {
    return isBooleanValue(value) ? undefined : `${label} must be a boolean value.`;
  }
  if (isMultipleParam(param)) {
    if (!Array.isArray(value)) return `${label} must be an array.`;
    if (param.type === "number") {
      return value.every(isFiniteNumber) ? undefined : `${label} must contain only finite numbers.`;
    }
    return value.every(isStringValue) ? undefined : `${label} must contain only strings.`;
  }
  if (param.type === "number") {
    return isFiniteNumber(value) ? undefined : `${label} must be a finite number.`;
  }
  return isStringValue(value) ? undefined : `${label} must be a string value.`;
}

export function resolveParam(
  { flag, key, param }: CliParamEntry,
  raw: unknown,
  cwd: string,
  errors: string[],
  source: ParamValueSource
): ResolvedParamValue {
  if (source === "structured") {
    const shapeError = structuredShapeError(`--${param.flag ?? key}`, param, raw);
    if (shapeError !== undefined) {
      errors.push(shapeError);
      return undefined;
    }
  }

  const showRawValue = source !== "env";
  const sourceLabel = showRawValue ? `--${flag}` : `environment variable ${param.env}`;

  if (param.type === "boolean") {
    if (isBooleanValue(raw)) return raw;
    if (isStringValue(raw)) {
      if (raw === "true") return true;
      if (raw === "false") return false;
      errors.push(
        showRawValue
          ? `${sourceLabel} must be true or false, got "${raw}"`
          : `${sourceLabel} must be true or false`
      );
    }
    return param.default ?? false;
  }

  if (isMultipleParam(param)) {
    const rawValues = Array.isArray(raw) ? raw : [];
    const resolved: (string | number)[] = [];
    for (const item of rawValues) {
      if (param.type === "string") {
        if (!isStringValue(item)) {
          errors.push(`${sourceLabel} must contain only strings.`);
          continue;
        }
        if (param.choices && !param.choices.includes(item)) {
          errors.push(choiceError(sourceLabel, param.choices, item, showRawValue));
          continue;
        }
        resolved.push(item);
        continue;
      }
      const numericItem =
        typeof item === "string" || typeof item === "number" ? item : String(item);
      const value = validateNumberValue(sourceLabel, param, numericItem, errors, showRawValue);
      if (value !== undefined) resolved.push(value);
    }
    return resolved;
  }

  if (param.type === "string") {
    const value = isStringValue(raw) ? raw : param.default;
    if (value === undefined) {
      if (param.optional) return undefined;
      errors.push(`Missing required option --${flag}`);
      return undefined;
    }
    if (param.choices && !param.choices.includes(value)) {
      errors.push(choiceError(sourceLabel, param.choices, value, showRawValue));
    }
    return value;
  }

  if (param.type === "number") {
    const rawValue = isStringValue(raw) || typeof raw === "number" ? raw : param.default;
    if (rawValue === undefined) {
      if (param.optional) return undefined;
      errors.push(`Missing required option --${flag}`);
      return undefined;
    }
    return validateNumberValue(sourceLabel, param, rawValue, errors, showRawValue);
  }

  const rawString = isStringValue(raw) ? raw : param.default;
  if (rawString === undefined) {
    if (param.optional) return undefined;
    errors.push(`Missing required option --${flag}`);
    return undefined;
  }
  const resolved = path.isAbsolute(rawString) ? rawString : path.join(cwd, rawString);
  if (param.mustExist) {
    if (!fs.existsSync(resolved)) {
      errors.push(
        showRawValue
          ? `${sourceLabel} path does not exist: ${resolved}`
          : `${sourceLabel} path does not exist`
      );
      return undefined;
    }
    if (param.kind) {
      const stats = fs.statSync(resolved);
      const matches = param.kind === "directory" ? stats.isDirectory() : stats.isFile();
      if (!matches) {
        errors.push(
          showRawValue
            ? `${sourceLabel} must be a ${param.kind}: ${resolved}`
            : `${sourceLabel} must be a ${param.kind}`
        );
        return undefined;
      }
    }
  }
  return resolved;
}

// Plain decimals only. Number("") and Number(" ") are 0, and Number() also
// accepts hex and exponent forms that a flag value should not imply.
const DECIMAL_NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;

function decimalNumber(rawValue: string): number | undefined {
  if (!DECIMAL_NUMBER.test(rawValue)) return undefined;
  const value = Number(rawValue);
  return Number.isFinite(value) ? value : undefined;
}

function choiceError(
  sourceLabel: string,
  choices: readonly string[],
  value: string,
  showRawValue: boolean
): string {
  const expected = `${sourceLabel} must be one of: ${choices.join(", ")}`;
  if (!showRawValue) return expected;
  const suggestion = didYouMean(value, choices);
  return `${expected} (got "${value}")${suggestion ? `. ${suggestion}` : ""}`;
}

function validateNumberValue(
  label: string,
  param: CliNumberParam,
  rawValue: string | number,
  errors: string[],
  showRawValue: boolean
): number | undefined {
  const value = typeof rawValue === "number" ? rawValue : decimalNumber(rawValue);
  const received = showRawValue ? `, got "${rawValue}"` : "";
  if (value === undefined || !Number.isFinite(value)) {
    errors.push(`${label} must be a number${received}`);
    return undefined;
  }
  if (param.integer && !Number.isInteger(value)) {
    errors.push(`${label} must be an integer${received}`);
    return undefined;
  }
  if (param.min !== undefined && value < param.min) {
    errors.push(`${label} must be >= ${param.min}${showRawValue ? `, got ${value}` : ""}`);
    return undefined;
  }
  if (param.max !== undefined && value > param.max) {
    errors.push(`${label} must be <= ${param.max}${showRawValue ? `, got ${value}` : ""}`);
    return undefined;
  }
  return value;
}
