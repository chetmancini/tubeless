import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { createAbortError, throwIfAborted } from "../../utilities/abort.js";
import {
  DEFAULT_BACKGROUND_MAX_CONCURRENT,
  DEFAULT_BACKGROUND_MAX_RETAINED_JOBS,
  DEFAULT_BACKGROUND_MAX_RUNTIME_MS,
  DEFAULT_BACKGROUND_RETENTION_MS,
  DEFAULT_BASH_TIMEOUT_MS,
  MAX_BASH_TIMEOUT_MS,
} from "../default-tool-limits.js";
import type {
  AgentBackgroundCommandCancelInput,
  AgentBackgroundCommandResult,
  AgentBackgroundCommands,
  AgentBackgroundCommandStartInput,
  AgentBackgroundCommandWaitInput,
  AgentEnvironmentContext,
} from "../environment.js";
import { ToolError } from "../tool-error.js";
import {
  spawnBackgroundJob,
  type BackgroundJobOutcome,
  type ManagedBackgroundJob,
} from "./process.js";

const MAX_TIMER_MS = 2_147_483_647;
const ALLOWED_OPTION_KEYS = new Set([
  "maxConcurrent",
  "maxRuntimeMs",
  "retentionMs",
  "maxRetainedJobs",
]);

/** Configuration for opt-in local background bash commands in `createNodeAgentEnvironment`. */
export interface NodeBackgroundCommandsOptions {
  /** Maximum concurrently running background jobs. Defaults to 4. */
  readonly maxConcurrent?: number;
  /** Maximum job lifetime in milliseconds before stopping as timed out. Defaults to 900000 (15 minutes). */
  readonly maxRuntimeMs?: number;
  /** Retention window in milliseconds for terminal job outcomes before expiry. Defaults to 600000 (10 minutes). */
  readonly retentionMs?: number;
  /** Maximum number of terminal job outcomes retained in memory. Defaults to 64. */
  readonly maxRetainedJobs?: number;
}

interface ResolvedOptions {
  readonly maxConcurrent: number;
  readonly maxRuntimeMs: number;
  readonly retentionMs: number;
  readonly maxRetainedJobs: number;
}

interface RetainedEntry {
  readonly result: AgentBackgroundCommandResult;
  readonly timer: ReturnType<typeof setTimeout>;
}

function positiveInt(value: number | undefined, fallback: number, name: string, max?: number) {
  const resolved = value ?? fallback;
  if (!Number.isSafeInteger(resolved) || resolved < 1 || (max !== undefined && resolved > max)) {
    const range = max === undefined ? "a positive safe integer" : `an integer between 1 and ${max}`;
    throw new Error(`Invalid backgroundCommands.${name}: expected ${range}`);
  }
  return resolved;
}

function resolveOptions(options: NodeBackgroundCommandsOptions): ResolvedOptions {
  for (const key of Object.keys(options)) {
    if (!ALLOWED_OPTION_KEYS.has(key))
      throw new Error(`Unsupported backgroundCommands option: ${key}`);
  }
  return {
    maxConcurrent: positiveInt(
      options.maxConcurrent,
      DEFAULT_BACKGROUND_MAX_CONCURRENT,
      "maxConcurrent"
    ),
    maxRuntimeMs: positiveInt(
      options.maxRuntimeMs,
      DEFAULT_BACKGROUND_MAX_RUNTIME_MS,
      "maxRuntimeMs",
      MAX_TIMER_MS
    ),
    retentionMs: positiveInt(
      options.retentionMs,
      DEFAULT_BACKGROUND_RETENTION_MS,
      "retentionMs",
      MAX_TIMER_MS
    ),
    maxRetainedJobs: positiveInt(
      options.maxRetainedJobs,
      DEFAULT_BACKGROUND_MAX_RETAINED_JOBS,
      "maxRetainedJobs"
    ),
  };
}

function resolveWaitMs(value: number | null | undefined, minimum: 0 | 1): number {
  const resolved = value ?? DEFAULT_BASH_TIMEOUT_MS;
  if (!Number.isSafeInteger(resolved) || resolved < minimum || resolved > MAX_BASH_TIMEOUT_MS) {
    throw new Error(
      `Invalid background command waitMs: expected an integer between ${minimum} and ${MAX_BASH_TIMEOUT_MS}`
    );
  }
  return resolved;
}

function unwrapOutcome(outcome: BackgroundJobOutcome): AgentBackgroundCommandResult {
  if (!outcome.ok) throw outcome.error;
  return outcome.result;
}

/** Await a non-rejecting promise with optional AbortSignal cancellation and optional timeout fallback. */
function awaitWithBounds<T>(
  promise: Promise<T>,
  signal: AbortSignal | undefined,
  timeout?: { readonly ms: number; readonly fallback: () => T }
): Promise<T> {
  if (!signal && !timeout) return promise;
  if (signal?.aborted) return Promise.reject(createAbortError(signal, "Background command"));
  return new Promise<T>((resolveResult, rejectResult) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cleanup = () => {
      if (timer !== undefined) clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      rejectResult(createAbortError(signal!, "Background command"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    if (timeout) {
      timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        resolveResult(timeout.fallback());
      }, timeout.ms);
    }
    void promise.then((value) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolveResult(value);
    });
  });
}

async function waitForJob(
  job: ManagedBackgroundJob,
  waitMs: number,
  signal: AbortSignal | undefined
): Promise<AgentBackgroundCommandResult> {
  const outcome = await awaitWithBounds<BackgroundJobOutcome>(job.done, signal, {
    ms: waitMs,
    fallback: () => ({ ok: true, result: job.snapshot() }),
  });
  return unwrapOutcome(outcome);
}

const SHUTDOWN_SIGNALS: readonly NodeJS.Signals[] =
  process.platform === "win32" ? ["SIGINT"] : ["SIGINT", "SIGTERM"];
const liveJobs = new Set<ManagedBackgroundJob>();
let hostHooksRegistered = false;

function killAllLiveJobs() {
  for (const job of liveJobs) job.forceKill();
}

function unregisterHostHooks() {
  if (!hostHooksRegistered) return;
  process.removeListener("exit", killAllLiveJobs);
  for (const [signal, handler] of shutdownHandlers) process.removeListener(signal, handler);
  hostHooksRegistered = false;
}

const shutdownHandlers = new Map<NodeJS.Signals, () => void>(
  SHUTDOWN_SIGNALS.map((signal) => [
    signal,
    () => {
      // Preserve host-owned signal handling when another listener is installed.
      if (process.listenerCount(signal) > 1) return;
      killAllLiveJobs();
      unregisterHostHooks();
      process.kill(process.pid, signal);
    },
  ])
);

function trackLiveJob(job: ManagedBackgroundJob) {
  liveJobs.add(job);
  if (hostHooksRegistered) return;
  process.on("exit", killAllLiveJobs);
  for (const [signal, handler] of shutdownHandlers) process.on(signal, handler);
  hostHooksRegistered = true;
}

function untrackLiveJob(job: ManagedBackgroundJob) {
  liveJobs.delete(job);
  if (liveJobs.size === 0) unregisterHostHooks();
}

export function createNodeBackgroundCommands(options: NodeBackgroundCommandsOptions = {}): {
  readonly capability: AgentBackgroundCommands;
  close(): Promise<void>;
} {
  const settings = resolveOptions(options);
  const activeJobs = new Map<string, ManagedBackgroundJob>();
  const retainedJobs = new Map<string, RetainedEntry>();
  const discardedJobs = new Set<string>();
  let managerClosed = false;
  let closing: Promise<void> | undefined;

  const deleteRetained = (jobId: string) => {
    const entry = retainedJobs.get(jobId);
    if (!entry) return;
    clearTimeout(entry.timer);
    retainedJobs.delete(jobId);
  };

  const retainResult = (jobId: string, result: AgentBackgroundCommandResult) => {
    if (managerClosed) return;
    deleteRetained(jobId);
    const timer = setTimeout(() => {
      retainedJobs.delete(jobId);
    }, settings.retentionMs);
    timer.unref();
    retainedJobs.set(jobId, { result, timer });
    while (retainedJobs.size > settings.maxRetainedJobs) {
      const oldest = retainedJobs.keys().next().value;
      if (oldest === undefined) break;
      deleteRetained(oldest);
    }
  };

  const ensureOpen = () => {
    if (managerClosed) throw new Error("Background command manager is closed");
  };

  const lookupJob = (
    jobId: string
  ):
    | { readonly kind: "retained"; readonly result: AgentBackgroundCommandResult }
    | { readonly kind: "active"; readonly job: ManagedBackgroundJob } => {
    const retained = retainedJobs.get(jobId);
    if (retained) return { kind: "retained", result: retained.result };
    const active = activeJobs.get(jobId);
    if (active) return { kind: "active", job: active };
    throw new ToolError(
      "BACKGROUND_JOB_NOT_FOUND",
      `Background command job not found or expired: ${jobId}`
    );
  };

  const start = async (
    input: AgentBackgroundCommandStartInput,
    context: AgentEnvironmentContext
  ): Promise<AgentBackgroundCommandResult> => {
    throwIfAborted(context.signal, "Background command");
    ensureOpen();
    const waitMs = resolveWaitMs(input.waitMs, 0);
    if (activeJobs.size >= settings.maxConcurrent) {
      throw new ToolError(
        "BACKGROUND_CONCURRENCY_LIMIT",
        `Background command limit reached (${settings.maxConcurrent} concurrent jobs). Wait for or cancel an active job before starting another.`
      );
    }
    const cwd = resolve(context.cwd, input.cwd ?? ".");
    const jobId = `bg_${randomUUID()}`;
    const job = spawnBackgroundJob({
      jobId,
      command: input.command,
      cwd,
      maxRuntimeMs: settings.maxRuntimeMs,
    });
    activeJobs.set(jobId, job);
    trackLiveJob(job);
    void job.done.then((outcome) => {
      activeJobs.delete(jobId);
      untrackLiveJob(job);
      const discarded = discardedJobs.delete(jobId);
      if (outcome.ok && !discarded) retainResult(jobId, outcome.result);
    });

    try {
      const started = await awaitWithBounds(job.ready, context.signal);
      if (!started.ok) throw started.error;
      if (waitMs === 0) return job.snapshot();
      return await waitForJob(job, waitMs, context.signal);
    } catch (error) {
      if (context.signal?.aborted) {
        discardedJobs.add(jobId);
        deleteRetained(jobId);
        job.stop("cancelled");
        await job.done;
        discardedJobs.delete(jobId);
        throw createAbortError(context.signal, "Background command");
      }
      throw error;
    }
  };

  const wait = async (
    input: AgentBackgroundCommandWaitInput,
    context: AgentEnvironmentContext
  ): Promise<AgentBackgroundCommandResult> => {
    throwIfAborted(context.signal, "Background command");
    ensureOpen();
    const waitMs = resolveWaitMs(input.waitMs, 1);
    const entry = lookupJob(input.jobId);
    return entry.kind === "retained" ? entry.result : waitForJob(entry.job, waitMs, context.signal);
  };

  const cancel = async (
    input: AgentBackgroundCommandCancelInput,
    context: AgentEnvironmentContext
  ): Promise<AgentBackgroundCommandResult> => {
    throwIfAborted(context.signal, "Background command");
    ensureOpen();
    const entry = lookupJob(input.jobId);
    if (entry.kind === "retained") return entry.result;
    entry.job.stop("cancelled");
    return unwrapOutcome(await awaitWithBounds(entry.job.done, context.signal));
  };

  const close = () => {
    if (closing) return closing;
    managerClosed = true;
    for (const entry of retainedJobs.values()) clearTimeout(entry.timer);
    retainedJobs.clear();
    const jobs = [...activeJobs.values()];
    for (const job of jobs) {
      discardedJobs.add(job.jobId);
      job.stop("cancelled");
    }
    closing = Promise.all(jobs.map((job) => job.done)).then(() => {
      for (const job of jobs) untrackLiveJob(job);
    });
    return closing;
  };

  return {
    capability: Object.freeze({ start, wait, cancel }),
    close,
  };
}
