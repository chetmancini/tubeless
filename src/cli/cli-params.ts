import type {
  CliBooleanParam,
  CliCheckpointConfig,
  CliCommandConfig,
  CliNumberParam,
  CliParam,
  CliParamsSchema,
  CliStringParam,
} from "./cli-types.js";

export interface CliParamEntry {
  flag: string;
  key: string;
  param: CliParam;
}

const DRY_RUN_KEY = "dryRun";
const DRY_RUN_PARAM: CliBooleanParam = {
  type: "boolean",
  description: "Preview without making changes.",
  group: "execution",
};
const RESUME_KEY = "resume";
const RESERVED_FLAG_NAMES: ReadonlySet<string> = new Set([
  "help",
  "dry-run",
  "resume",
  "no-resume",
]);

function snapshotParam(param: CliParam): CliParam {
  const common = {
    description: param.description,
    exclusive: param.exclusive,
    flag: param.flag,
    group: param.group,
    short: param.short,
    env: param.env,
  };
  switch (param.type) {
    case "boolean":
      return { ...common, type: "boolean", default: param.default };
    case "string": {
      const choices = param.choices;
      return {
        ...common,
        type: "string",
        choices: choices && [...choices],
        default: param.default,
        multiple: param.multiple,
        optional: param.optional,
      };
    }
    case "number":
      return {
        ...common,
        type: "number",
        default: param.default,
        integer: param.integer,
        min: param.min,
        max: param.max,
        multiple: param.multiple,
        optional: param.optional,
      };
    case "path":
      return {
        ...common,
        type: "path",
        default: param.default,
        kind: param.kind,
        mustExist: param.mustExist,
        optional: param.optional,
      };
  }
}

function buildEffectiveSchema(
  params: CliParamsSchema,
  checkpoint: CliCheckpointConfig | undefined,
  resume: true | undefined
): CliParamsSchema {
  if (Object.prototype.hasOwnProperty.call(params, DRY_RUN_KEY)) {
    throw new Error(
      `"${DRY_RUN_KEY}" is a reserved parameter provided automatically by every command; remove it from params.`
    );
  }
  if (Object.prototype.hasOwnProperty.call(params, RESUME_KEY)) {
    throw new Error(
      `"${RESUME_KEY}" is a reserved parameter; set resume: true on the command instead of declaring it in params.`
    );
  }
  const effectiveParams: CliParamsSchema = {
    [DRY_RUN_KEY]: DRY_RUN_PARAM,
  };
  if (checkpoint || resume === true) {
    effectiveParams[RESUME_KEY] = {
      type: "boolean",
      description: "Resume: skip work that's already done instead of starting fresh.",
      default: checkpoint?.defaultResume ?? false,
      group: "execution",
    };
  }
  for (const [key, param] of Object.entries(params)) {
    Object.defineProperty(effectiveParams, key, {
      value: snapshotParam(param),
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }
  return effectiveParams;
}

export function flagName(key: string, param: CliParam): string {
  return param.flag ?? key.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
}

export function isMultipleParam(
  param: CliParam
): param is (CliStringParam | CliNumberParam) & { multiple: true } {
  return (param.type === "string" || param.type === "number") && param.multiple === true;
}

function indexFlags(entries: readonly CliParamEntry[]) {
  const byFlag = new Map<string, CliParamEntry>();
  const byShort = new Map<string, CliParamEntry>();
  for (const entry of entries) {
    const { key, param, flag } = entry;
    const isBuiltInKey = key === DRY_RUN_KEY || key === RESUME_KEY;
    if (!isBuiltInKey && RESERVED_FLAG_NAMES.has(flag)) {
      throw new Error(
        `--${flag} is a reserved flag; remove "${key}" from params or give it a different flag name.`
      );
    }
    const existing = byFlag.get(flag);
    if (existing) {
      throw new Error(
        `Duplicate --${flag} flag: both "${existing.key}" and "${key}" resolve to it`
      );
    }
    byFlag.set(flag, entry);

    if (param.short === undefined) continue;
    if (!/^[A-Za-z]$/.test(param.short) || param.short === "h") {
      throw new Error(
        `"${key}" has invalid short alias "${param.short}"; aliases must be one letter other than "h".`
      );
    }
    const existingShort = byShort.get(param.short);
    if (existingShort) {
      throw new Error(
        `Duplicate -${param.short} alias: both "${existingShort.key}" and "${key}" resolve to it`
      );
    }
    byShort.set(param.short, entry);
  }
  return { byFlag, byShort };
}

function assertValidMultipleParams(entries: readonly CliParamEntry[]): void {
  for (const { key, param } of entries) {
    if (!isMultipleParam(param)) {
      continue;
    }
    if (param.default !== undefined) {
      throw new Error(
        `"${key}" combines multiple: true with a default; multiple params always resolve to [] when absent and cannot declare a default.`
      );
    }
    if (param.optional) {
      throw new Error(
        `"${key}" combines multiple: true with optional; multiple params always resolve to [] when absent and are never undefined.`
      );
    }
  }
}

function resolvePositionals(
  positionals: readonly string[],
  byKey: ReadonlyMap<string, CliParamEntry>
): CliParamEntry[] {
  const seen = new Set<string>();
  let sawOptional = false;
  return positionals.map((key, index) => {
    const entry = byKey.get(key);
    if (!entry) {
      throw new Error(`Unknown positional parameter "${key}"; it must be declared in params.`);
    }
    const { param } = entry;
    if (seen.has(key)) {
      throw new Error(`Duplicate positional parameter "${key}".`);
    }
    seen.add(key);
    if (param.type === "boolean") {
      throw new Error(`"${key}" is boolean and cannot be used as a positional parameter.`);
    }
    if (isMultipleParam(param) && index !== positionals.length - 1) {
      throw new Error(`Repeatable positional parameter "${key}" must be last.`);
    }
    const optional = param.optional || param.default !== undefined || isMultipleParam(param);
    if (sawOptional && !optional) {
      throw new Error(
        `Required positional parameter "${key}" cannot follow an optional positional parameter.`
      );
    }
    sawOptional ||= optional;
    return entry;
  });
}

function assertValidEnvironmentFallbacks(entries: readonly CliParamEntry[]): void {
  for (const { key, param } of entries) {
    if (param.env === undefined) continue;
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(param.env)) {
      throw new Error(`"${key}" has invalid environment variable name "${param.env}".`);
    }
    if (isMultipleParam(param)) {
      throw new Error(
        `"${key}" combines multiple: true with env; repeatable environment values are ambiguous, so pass repeated flags instead.`
      );
    }
  }
}

export function indexCommandParameters(
  config: Pick<
    CliCommandConfig<CliParamsSchema, unknown>,
    "params" | "checkpoint" | "resume" | "positionals"
  >
) {
  const schema = buildEffectiveSchema(config.params, config.checkpoint, config.resume);
  const entries = Object.entries(schema).map(([key, param]) => ({
    key,
    param,
    flag: flagName(key, param),
  }));
  const { byFlag, byShort } = indexFlags(entries);
  assertValidMultipleParams(entries);
  assertValidEnvironmentFallbacks(entries);
  const byKey = new Map(entries.map((entry) => [entry.key, entry]));
  const positionals = resolvePositionals([...(config.positionals ?? [])], byKey);
  return { entries, byKey, byFlag, byShort, positionals };
}
