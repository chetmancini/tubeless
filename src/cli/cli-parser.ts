import * as path from "path";
import { createTokenizer } from "./cli-argv.js";
import { indexCommandParameters, isMultipleParam, type CliParamEntry } from "./cli-params.js";
import type {
  CliCommandConfig,
  CliCommandDescriptor,
  CliParam,
  CliParameterDescriptor,
  CliParamsSchema,
} from "./cli-types.js";

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
type MutableCliParameterDescriptor = Mutable<CliParameterDescriptor>;
type MutableCliCommandDescriptor = Mutable<CliCommandDescriptor>;

function defaultCommandName(): string {
  const entry = process.argv[1];
  if (!entry) {
    return "command";
  }
  return path.basename(entry).replace(/\.[^./]+$/, "");
}

function commandDescriptor(
  config: Pick<CliCommandConfig<CliParamsSchema, unknown>, "description" | "name">,
  entries: readonly CliParamEntry[],
  positionals: readonly CliParamEntry[]
): CliCommandDescriptor {
  const positionalSet = new Set(positionals);
  let positionalIndex = 0;
  const ordered = entries.map((entry) =>
    positionalSet.has(entry) ? positionals[positionalIndex++] : entry
  );
  const parameters = ordered.map((entry): CliParameterDescriptor => {
    const { key, param, flag } = entry;
    const defaultValue = param.type === "boolean" ? (param.default ?? false) : param.default;
    const required =
      param.type !== "boolean" &&
      !isMultipleParam(param) &&
      !param.optional &&
      param.default === undefined &&
      param.env === undefined;
    const descriptor: MutableCliParameterDescriptor = {
      flag,
      key,
      multiple: isMultipleParam(param),
      positional: positionalSet.has(entry),
      required,
      type: param.type,
    };
    if (param.group !== undefined) {
      descriptor.group = param.group;
    }
    if (param.exclusive === true) {
      descriptor.exclusive = true;
    }
    if (param.type === "string" && param.choices) {
      descriptor.choices = Object.freeze([...param.choices]);
    }
    if (defaultValue !== undefined) {
      descriptor.default = defaultValue;
    }
    if (param.description !== undefined) {
      descriptor.description = param.description;
    }
    if (param.env !== undefined) {
      descriptor.environment = param.env;
    }
    if (param.type === "number" && param.integer) {
      descriptor.integer = true;
    }
    if (param.type === "number" && param.max !== undefined) {
      descriptor.max = param.max;
    }
    if (param.type === "number" && param.min !== undefined) {
      descriptor.min = param.min;
    }
    if (param.type === "path" && param.mustExist) {
      descriptor.mustExist = true;
    }
    if (param.type === "path" && param.kind) {
      descriptor.pathKind = param.kind;
    }
    if (param.short !== undefined) {
      descriptor.short = param.short;
    }
    return Object.freeze(descriptor);
  });
  const command: MutableCliCommandDescriptor = {
    name: config.name ?? defaultCommandName(),
    parameters: Object.freeze(parameters),
  };
  if (config.description !== undefined) {
    command.description = config.description;
  }
  return Object.freeze(command);
}

function usageToken(flag: string, param: CliParam): string {
  if (param.type === "boolean") return `--${flag}`;
  return isMultipleParam(param) ? `--${flag} <${param.type}...>` : `--${flag} <${param.type}>`;
}

function positionalUsageToken(key: string, param: CliParam): string {
  const name = isMultipleParam(param) ? `<${key}...>` : `<${key}>`;
  const optional =
    param.type !== "boolean" &&
    (param.optional || param.default !== undefined || isMultipleParam(param));
  return optional ? `[${name}]` : name;
}

function describeParam(param: CliParam): string {
  const metadata: string[] = [];
  if (param.type === "number") {
    if (param.integer) metadata.push("integer");
    if (param.min !== undefined) metadata.push(`min: ${param.min}`);
    if (param.max !== undefined) metadata.push(`max: ${param.max}`);
  }
  if (param.type === "path" && param.kind && param.mustExist) {
    metadata.push(`must be a ${param.kind}`);
  }
  if (isMultipleParam(param)) {
    metadata.push("repeatable");
  } else if (param.type === "boolean") {
    if (param.default === true) metadata.push("default: true");
  } else if (param.default !== undefined) {
    metadata.push(`default: ${JSON.stringify(param.default)}`);
  } else if (!param.optional) {
    metadata.push("required");
  }
  if (param.env) {
    metadata.push(`env: ${param.env}`);
  }
  if (param.type === "string" && param.choices) {
    metadata.push(`one of: ${param.choices.join(", ")}`);
  }
  const bracketed = metadata.length > 0 ? `[${metadata.join(", ")}]` : undefined;
  return [param.description, bracketed].filter(Boolean).join(" ");
}

const HELP_ROW: readonly [usage: string, summary: string] = [
  "-h, --help",
  "Show this help message.",
];

function renderHelp(
  name: string,
  description: string | undefined,
  entries: readonly CliParamEntry[],
  positionals: readonly CliParamEntry[]
): string {
  const domainRows: (readonly [string, string])[] = [];
  const executionRows: (readonly [string, string])[] = [];
  for (const { flag, param } of entries) {
    const longUsage = usageToken(flag, param);
    const usage = param.short ? `-${param.short}, ${longUsage}` : longUsage;
    (param.group === "execution" ? executionRows : domainRows).push([usage, describeParam(param)]);
  }
  domainRows.push(HELP_ROW);
  const width = Math.max(10, ...[...domainRows, ...executionRows].map(([usage]) => usage.length));
  const positionalUsage = positionals
    .map(({ key, param }) => positionalUsageToken(key, param))
    .join(" ");
  const lines = [`Usage: ${name} [options]${positionalUsage ? ` ${positionalUsage}` : ""}`];
  if (description) {
    lines.push("", description);
  }
  const pushSection = (title: string, rows: readonly (readonly [string, string])[]): void => {
    lines.push("", title);
    for (const [usage, summary] of rows) {
      lines.push(summary ? `  ${usage.padEnd(width)}  ${summary}` : `  ${usage}`);
    }
  };
  pushSection("Options:", domainRows);
  if (executionRows.length > 0) {
    pushSection("Pipeline controls:", executionRows);
  }
  return lines.join("\n");
}

export function compileCommandParameters(
  config: Pick<
    CliCommandConfig<CliParamsSchema, unknown>,
    "params" | "checkpoint" | "resume" | "positionals" | "name" | "description"
  >
) {
  const { entries, byKey, byFlag, byShort, positionals } = indexCommandParameters(config);
  const descriptor = commandDescriptor(config, entries, positionals);
  const helpText = renderHelp(descriptor.name, descriptor.description, entries, positionals);
  return {
    entries,
    byKey,
    descriptor,
    helpText,
    tokenize: createTokenizer(byFlag, byShort, positionals),
  };
}
