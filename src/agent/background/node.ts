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
  AgentBackgroundCommandResult,
  AgentBackgroundCommands,
  AgentEnvironmentContext,
} from "../environment.js";
import { ToolError } from "../tool-error.js";
import {
  spawnBackgroundJob,
  type BackgroundJobOutcome,
  type ManagedBackgroundJob,
} from "./process.js";

const MAX_TIMER_MS = 2_147_483_647;
const DEFAULT_OPTIONS = {
  maxConcurrent: DEFAULT_BACKGROUND_MAX_CONCURRENT,
  maxRuntimeMs: DEFAULT_BACKGROUND_MAX_RUNTIME_MS,
  retentionMs: DEFAULT_BACKGROUND_RETENTION_MS,
  maxRetainedJobs: DEFAULT_BACKGROUND_MAX_RETAINED_JOBS,
} as const;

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

function resolveOptions(options: NodeBackgroundCommandsOptions) {
  for (const key of Object.keys(options)) {
    if (!Object.hasOwn(DEFAULT_OPTIONS, key))
      throw new Error(`Unsupported backgroundCommands option: ${key}`);
  }
  return {
    maxConcurrent: positiveInt(
      options.maxConcurrent,
      DEFAULT_OPTIONS.maxConcurrent,
      "maxConcurrent"
    ),
    maxRuntimeMs: positiveInt(
      options.maxRuntimeMs,
      DEFAULT_OPTIONS.maxRuntimeMs,
      "maxRuntimeMs",
      MAX_TIMER_MS
    ),
    retentionMs: positiveInt(
      options.retentionMs,
      DEFAULT_OPTIONS.retentionMs,
      "retentionMs",
      MAX_TIMER_MS
    ),
    maxRetainedJobs: positiveInt(
      options.maxRetainedJobs,
      DEFAULT_OPTIONS.maxRetainedJobs,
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
    const settle = (finish: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      finish();
    };
    const onAbort = () =>
      settle(() => rejectResult(createAbortError(signal!, "Background command")));
    signal?.addEventListener("abort", onAbort, { once: true });
    if (timeout)
      timer = setTimeout(() => settle(() => resolveResult(timeout.fallback())), timeout.ms);
    void promise.then((value) => settle(() => resolveResult(value)));
  });
}

async function waitForJob(
  job: ManagedBackgroundJob,
  waitMs: number,
  signal: AbortSignal | undefined
): Promise<AgentBackgroundCommandResult> {
  return unwrapOutcome(
    await awaitWithBounds<BackgroundJobOutcome>(job.done, signal, {
      ms: waitMs,
      fallback: () => ({ ok: true, result: job.snapshot() }),
    })
  );
}

const SHUTDOWN_SIGNALS: readonly NodeJS.Signals[] =
  process.platform === "win32" ? ["SIGINT"] : ["SIGINT", "SIGTERM"];
const liveJobs = new Set<ManagedBackgroundJob>();
let movingShutdownListener = false;

function killAllLiveJobs() {
  for (const job of liveJobs) job.forceKill();
}

function unregisterHostHooks() {
  process.removeListener("exit", killAllLiveJobs);
  process.removeListener("newListener", onNewProcessListener);
  for (const [signal, handler] of shutdownHandlers) process.removeListener(signal, handler);
}

const shutdownHandlers = new Map<NodeJS.Signals, () => void>(
  SHUTDOWN_SIGNALS.map((signal) => [
    signal,
    () => {
      // Prepending keeps this handler ahead of one-shot/self-removing host listeners
      // so listenerCount still reflects them during dispatch.
      if (process.listenerCount(signal) > 1) return;
      killAllLiveJobs();
      unregisterHostHooks();
      process.kill(process.pid, signal);
    },
  ])
);

function onNewProcessListener(event: string | symbol, listener: unknown) {
  if (movingShutdownListener) return;
  const signal = SHUTDOWN_SIGNALS.find((candidate) => candidate === event);
  if (!signal) return;
  const handler = shutdownHandlers.get(signal);
  if (!handler || listener === handler) return;
  queueMicrotask(() => {
    if (liveJobs.size === 0) return;
    const listeners = process.rawListeners(signal);
    if (listeners[0] === handler || !listeners.includes(handler)) return;
    movingShutdownListener = true;
    try {
      process.removeListener(signal, handler);
      process.prependListener(signal, handler);
    } finally {
      movingShutdownListener = false;
    }
  });
}

function trackLiveJob(job: ManagedBackgroundJob) {
  if (liveJobs.size === 0) {
    process.on("exit", killAllLiveJobs);
    for (const [signal, handler] of shutdownHandlers) process.prependListener(signal, handler);
    process.on("newListener", onNewProcessListener);
  }
  liveJobs.add(job);
}

function untrackLiveJob(job: ManagedBackgroundJob) {
  if (liveJobs.delete(job) && liveJobs.size === 0) unregisterHostHooks();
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
    input: Parameters<AgentBackgroundCommands["start"]>[0],
    context: AgentEnvironmentContext
  ): Promise<AgentBackgroundCommandResult> => {
    throwIfAborted(context.signal, "Background command");
    if (managerClosed) throw new Error("Background command manager is closed");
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
    input: Parameters<AgentBackgroundCommands["wait"]>[0],
    context: AgentEnvironmentContext
  ): Promise<AgentBackgroundCommandResult> => {
    throwIfAborted(context.signal, "Background command");
    if (managerClosed) throw new Error("Background command manager is closed");
    const waitMs = resolveWaitMs(input.waitMs, 1);
    const entry = lookupJob(input.jobId);
    return entry.kind === "retained" ? entry.result : waitForJob(entry.job, waitMs, context.signal);
  };

  const cancel = async (
    input: Parameters<AgentBackgroundCommands["cancel"]>[0],
    context: AgentEnvironmentContext
  ): Promise<AgentBackgroundCommandResult> => {
    throwIfAborted(context.signal, "Background command");
    if (managerClosed) throw new Error("Background command manager is closed");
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
    closing = Promise.all(jobs.map((job) => job.done)).then(() => undefined);
    return closing;
  };

  return {
    capability: Object.freeze({ start, wait, cancel }),
    close,
  };
}
