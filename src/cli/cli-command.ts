import * as path from "path";
import { openCheckpoint } from "../node/checkpoint.js";
import { inMemoryCheckpointStore } from "../utilities/checkpoint-store.js";
import { resolveParam, type ResolvedParamValue } from "./cli-param-value.js";
import { compileCommandParameters } from "./cli-parser.js";
import {
  CliHelpRequested,
  CliValidationError,
  type CliCommand,
  type CliCommandConfig,
  type CliContext,
  type CliParams,
  type CliParamsSchema,
  type CliParseResult,
} from "./cli-types.js";
import {
  cliValidationReportLines,
  isCliValidationError,
  isPipelineExecutionError,
  toExitCode,
} from "./cli-exit.js";
import { manageMainSignal } from "./cli-signal.js";

function resolveContext(overrides?: Partial<CliContext>): CliContext {
  return {
    cwd: overrides?.cwd ?? process.cwd(),
    env: overrides?.env ?? process.env,
    log: overrides?.log ?? console,
    reporterOutput: overrides?.reporterOutput,
    pipelineContext: overrides?.pipelineContext,
    signal: overrides?.signal,
    checkpoint: overrides?.checkpoint,
  };
}

export function createCommand<const TSchema extends CliParamsSchema, TResult = void>(
  config: CliCommandConfig<TSchema, TResult>,
  mainExits?: { validation?: number }
): CliCommand<TSchema, TResult> {
  const parameters = compileCommandParameters(config);
  const { descriptor, helpText } = parameters;

  function resolveValues(
    readValue: (key: string) => unknown,
    context: CliContext,
    errors: string[],
    input: "argv" | "structured"
  ): CliParseResult<TSchema> {
    const values: Record<string, ResolvedParamValue> = { resume: false };
    for (const entry of parameters.entries) {
      const { key, param } = entry;
      const raw = readValue(key);
      const envValue = raw === undefined && param.env ? context.env?.[param.env] : undefined;
      const resolutionSource =
        raw !== undefined
          ? input === "structured"
            ? "structured"
            : "argv"
          : envValue !== undefined
            ? "env"
            : "default";
      Object.defineProperty(values, key, {
        value: resolveParam(
          entry,
          raw === undefined ? envValue : raw,
          context.cwd,
          errors,
          resolutionSource
        ),
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
    if (errors.length > 0) return { kind: "error", errors, helpText };
    const typedValues = values as CliParams<TSchema>;
    const validationErrors = config.validate?.(typedValues, context) ?? [];
    return validationErrors.length > 0
      ? { kind: "error", errors: validationErrors, helpText }
      : { kind: "values", values: typedValues };
  }

  function parseWithContext(argv: readonly string[], context: CliContext): CliParseResult<TSchema> {
    const tokenized = parameters.tokenize(argv);
    if (tokenized.help) return { kind: "help", helpText };
    return resolveValues(
      (key) => tokenized.values.get(key),
      context,
      [...tokenized.errors],
      "argv"
    );
  }

  function parse(
    argv: readonly string[] = process.argv.slice(2),
    contextOverrides?: Partial<CliContext>
  ): CliParseResult<TSchema> {
    return parseWithContext(argv, resolveContext(contextOverrides));
  }

  function parseStructuredWithContext(
    structuredValues: Record<string, unknown>,
    context: CliContext
  ): CliParseResult<TSchema> {
    const errors: string[] = [];
    for (const key of Object.keys(structuredValues)) {
      if (!parameters.byKey.has(key)) {
        errors.push(`Unknown parameter: ${key}`);
      }
    }
    return resolveValues(
      (key) => (Object.hasOwn(structuredValues, key) ? structuredValues[key] : undefined),
      context,
      errors,
      "structured"
    );
  }

  function attachCheckpoint(context: CliContext, values: CliParams<TSchema>): CliContext {
    const checkpointConfig = config.checkpoint;
    if (!checkpointConfig) {
      return context;
    }
    const resolvedPath = path.isAbsolute(checkpointConfig.path)
      ? checkpointConfig.path
      : path.join(context.cwd, checkpointConfig.path);
    const store = context.checkpoint ?? openCheckpoint(resolvedPath);
    const hadExisting = store.entries().size > 0;

    if (values.resume) {
      if (hadExisting) {
        context.log.log(
          `Resuming from checkpoint: ${store.entries().size} item(s) already recorded.`
        );
      } else {
        context.log.warn(
          `--resume was passed, but no checkpoint was found at ${resolvedPath}; starting fresh.`
        );
      }
    } else if (hadExisting) {
      if (values.dryRun) {
        context.log.log("Dry run: leaving existing checkpoint untouched (would start fresh).");
      } else {
        store.clear();
        context.log.log("Starting fresh — cleared existing checkpoint.");
      }
    }

    const checkpoint = values.dryRun
      ? inMemoryCheckpointStore(!values.resume && hadExisting ? new Map() : store.entries())
      : store;
    return { ...context, checkpoint };
  }

  function finalizeCheckpoint(context: CliContext, values: CliParams<TSchema>): void {
    const checkpointConfig = config.checkpoint;
    if (!checkpointConfig || !context.checkpoint || values.dryRun || context.signal?.aborted) {
      return;
    }
    if (checkpointConfig.clearOnSuccess === false) {
      return;
    }
    context.checkpoint.clear();
  }

  async function executeValues(values: CliParams<TSchema>, context: CliContext): Promise<TResult> {
    const runContext = attachCheckpoint(context, values);
    const value = await config.run(values, runContext);
    finalizeCheckpoint(runContext, values);
    return value;
  }

  function parseValues(
    values: Record<string, unknown>,
    contextOverrides?: Partial<CliContext>
  ): CliParseResult<TSchema> {
    const context = resolveContext(contextOverrides);
    return parseStructuredWithContext(values, context);
  }

  async function execute(
    values: CliParams<TSchema>,
    contextOverrides?: Partial<CliContext>
  ): Promise<TResult> {
    return executeValues(values, resolveContext(contextOverrides));
  }

  async function run(
    argv: readonly string[] = process.argv.slice(2),
    contextOverrides?: Partial<CliContext>
  ): Promise<TResult> {
    const context = resolveContext(contextOverrides);
    const result = parseWithContext(argv, context);
    if (result.kind === "help") throw new CliHelpRequested(result.helpText);
    if (result.kind === "error") throw new CliValidationError(result.errors, result.helpText);
    return executeValues(result.values, context);
  }

  function reportMainFailure(error: unknown, context: CliContext): number {
    context.log.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
    return mainExits || isCliValidationError(error) || isPipelineExecutionError(error)
      ? toExitCode(error)
      : 1;
  }

  async function main(
    argv: readonly string[] = process.argv.slice(2),
    contextOverrides?: Partial<CliContext>
  ): Promise<void> {
    const context = resolveContext(contextOverrides);
    let result: CliParseResult<TSchema>;
    try {
      result = parseWithContext(argv, context);
    } catch (error) {
      process.exitCode = reportMainFailure(error, context);
      return;
    }
    if (result.kind === "help") {
      context.log.log(result.helpText);
      process.exitCode = 0;
      return;
    }
    if (result.kind === "error") {
      for (const line of cliValidationReportLines(result.errors, result.helpText)) {
        context.log.error(line);
      }
      process.exitCode = mainExits?.validation ?? 1;
      return;
    }
    const managedSignal = manageMainSignal(context);
    let failureCode: number | undefined;
    try {
      await executeValues(result.values, managedSignal.context);
    } catch (error) {
      failureCode = reportMainFailure(error, context);
    } finally {
      managedSignal.finish(failureCode);
    }
  }

  return { descriptor, execute, parse, parseValues, run, main };
}

/** Create a typed command from a declarative parameter schema and run handler. */
export function defineCommand<const TSchema extends CliParamsSchema, TResult = void>(
  config: CliCommandConfig<TSchema, TResult>
): CliCommand<TSchema, TResult> {
  return createCommand(config);
}
