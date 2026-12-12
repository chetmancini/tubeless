import type { CliContext } from "./cli-types.js";

/** Watch for the first terminal signal, then restore default signal handling. */
export function onFirstProcessSignal<const TSignal extends NodeJS.Signals>(
  signals: readonly TSignal[],
  onFirst: (signal: TSignal) => void
): () => void {
  let handled = false;
  const removeAll = (): void => {
    for (const { signal, listener } of listeners) {
      process.removeListener(signal, listener);
    }
  };
  const listeners = signals.map((signal) => {
    const listener = (): void => {
      if (handled) return;
      handled = true;
      removeAll();
      onFirst(signal);
    };
    process.on(signal, listener);
    return { signal, listener };
  });
  return removeAll;
}

const TERMINAL_SIGNALS = ["SIGINT", "SIGTERM"] as const;
type TerminalSignal = (typeof TERMINAL_SIGNALS)[number];

export function manageCliSignal(
  signal?: AbortSignal,
  onInterrupt?: (signal: TerminalSignal) => void
) {
  if (signal) return { signal, cleanup() {} };
  const controller = new AbortController();
  const cleanup = onFirstProcessSignal(TERMINAL_SIGNALS, (signal) => {
    onInterrupt?.(signal);
    controller.abort();
  });
  return { signal: controller.signal, cleanup };
}

/** Conventional 128 + signal number exit codes. */
const SIGNAL_EXIT_CODES = { SIGINT: 130, SIGTERM: 143 } satisfies Record<TerminalSignal, number>;

/**
 * Give real CLI entrypoints graceful cancellation without making `run()` or
 * `parse()` mutate process-global signal handlers. Embedded callers can pass
 * their own signal through the context instead.
 */
export function manageMainSignal(context: CliContext) {
  let interruptionCode: number | undefined;
  const { signal, cleanup } = manageCliSignal(context.signal, (signal) => {
    interruptionCode = SIGNAL_EXIT_CODES[signal];
    context.log.warn(`${signal} received; cancelling pipeline work.`);
  });
  return {
    context: { ...context, signal },
    finish(failureCode?: number) {
      cleanup();
      const code = interruptionCode ?? failureCode;
      if (code !== undefined) process.exitCode = code;
    },
  };
}
