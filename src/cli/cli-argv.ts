import { didYouMean } from "../utilities/suggest.js";
import { isMultipleParam, type CliParamEntry } from "./cli-params.js";

export interface TokenizeResult {
  values: Map<string, string | boolean | string[]>;
  errors: string[];
  help: boolean;
}

function longFlagNames(entries: readonly CliParamEntry[]): string[] {
  const names = entries.flatMap(({ flag, param }) =>
    param.type === "boolean" ? [flag, `no-${flag}`] : [flag]
  );
  names.push("help");
  return names;
}

function tokenize(
  argv: readonly string[],
  paramByFlag: ReadonlyMap<string, CliParamEntry>,
  paramByShort: ReadonlyMap<string, CliParamEntry>,
  positionalEntries: readonly CliParamEntry[],
  flagNames: readonly string[]
): TokenizeResult {
  const values = new Map<string, string | boolean | string[]>();
  const errors: string[] = [];
  let help = false;
  let positionalIndex = 0;
  let afterOptions = false;
  let unknownFlagValueIndex = -1;

  const assignValue = (entry: CliParamEntry, value: string | boolean): void => {
    if (isMultipleParam(entry.param)) {
      const collected = values.get(entry.key);
      const array = Array.isArray(collected) ? collected : [];
      // SAFETY: only string/number params support `multiple`, and `assignValue` is only
      // reached with boolean values for boolean params, so `value` here is always a string.
      array.push(value as string);
      values.set(entry.key, array);
      return;
    }
    values.set(entry.key, value);
  };

  const nextPositionalEntry = (): CliParamEntry | undefined => {
    while (
      positionalIndex < positionalEntries.length &&
      values.has(positionalEntries[positionalIndex].key) &&
      !isMultipleParam(positionalEntries[positionalIndex].param)
    ) {
      positionalIndex++;
    }
    return positionalEntries[positionalIndex];
  };

  const assignPositional = (token: string): void => {
    const entry = nextPositionalEntry();
    if (!entry) {
      errors.push(`Unexpected argument: ${token}`);
      return;
    }
    assignValue(entry, token);
    if (!isMultipleParam(entry.param)) {
      positionalIndex++;
    }
  };

  const nextValue = (index: number, name: string): string | undefined => {
    const next = argv[index + 1];
    if (
      next === undefined ||
      next.startsWith("--") ||
      next === "-h" ||
      (next.length === 2 && next.startsWith("-") && paramByShort.has(next[1]))
    ) {
      errors.push(`Missing value for --${name}`);
      return undefined;
    }
    return next;
  };

  for (let index = 0; index < argv.length; index++) {
    const token = argv[index];
    if (!afterOptions && token === "--") {
      afterOptions = true;
      continue;
    }
    if (!afterOptions && (token === "--help" || token === "-h")) {
      help = true;
      continue;
    }
    if (afterOptions || !token.startsWith("-")) {
      if (index === unknownFlagValueIndex && !nextPositionalEntry()) continue;
      assignPositional(token);
      continue;
    }

    if (!token.startsWith("--")) {
      if (nextPositionalEntry()?.param.type === "number" && /^-\d/.test(token)) {
        assignPositional(token);
        continue;
      }
      if (token.length !== 2) {
        errors.push(`Unknown option: ${token}`);
        continue;
      }
      const entry = paramByShort.get(token[1]);
      if (!entry) {
        errors.push(`Unknown option: ${token}`);
        continue;
      }
      if (entry.param.type === "boolean") {
        assignValue(entry, true);
        continue;
      }
      const value = nextValue(index, entry.flag);
      if (value !== undefined) {
        assignValue(entry, value);
        index++;
      }
      continue;
    }

    const body = token.slice(2);
    const bodyEqualsIndex = body.indexOf("=");
    const bodyName = bodyEqualsIndex === -1 ? body : body.slice(0, bodyEqualsIndex);

    const negated = !paramByFlag.has(bodyName) && bodyName.startsWith("no-");
    const withoutNegation = negated ? body.slice(3) : body;
    const equalsIndex = withoutNegation.indexOf("=");
    const name = equalsIndex === -1 ? withoutNegation : withoutNegation.slice(0, equalsIndex);
    const inlineValue = equalsIndex === -1 ? undefined : withoutNegation.slice(equalsIndex + 1);

    const entry = paramByFlag.get(name);
    if (!entry) {
      const suggestion = didYouMean(bodyName, flagNames, (flag) => `--${flag}`);
      errors.push(`Unknown option: --${body}${suggestion ? `. ${suggestion}` : ""}`);
      if (bodyEqualsIndex === -1) unknownFlagValueIndex = index + 1;
      continue;
    }

    if (entry.param.type !== "boolean") {
      if (negated) {
        errors.push(`--no-${name} is only valid for boolean options`);
        continue;
      }
      let value: string;
      if (inlineValue !== undefined) {
        value = inlineValue;
      } else {
        const next = nextValue(index, name);
        if (next === undefined) continue;
        value = next;
        index++;
      }
      assignValue(entry, value);
      continue;
    }

    if (negated && inlineValue !== undefined) {
      errors.push(`--no-${name} cannot be combined with a value`);
    } else if (inlineValue === undefined) {
      values.set(entry.key, !negated);
    } else if (inlineValue === "true") {
      values.set(entry.key, true);
    } else if (inlineValue === "false") {
      values.set(entry.key, false);
    } else {
      errors.push(`--${name} must be true or false, got "${inlineValue}"`);
    }
  }

  return { values, errors, help };
}

export function createTokenizer(
  byFlag: ReadonlyMap<string, CliParamEntry>,
  byShort: ReadonlyMap<string, CliParamEntry>,
  positionals: readonly CliParamEntry[]
) {
  const flagNames = longFlagNames([...byFlag.values()]);
  return (argv: readonly string[]) => tokenize(argv, byFlag, byShort, positionals, flagNames);
}
