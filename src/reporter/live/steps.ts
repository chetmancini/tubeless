import type {
  PipelinePlanStep,
  PipelineStepProgress,
  PipelineStepStatus,
} from "../../core/pipeline.js";
import { hasVisibleStepProgress } from "../../core/progress.js";
import { PIPELINE_FINALIZE_STEP_ID } from "../../core/pipeline-step-metadata.js";
import type { ReporterTheme } from "../reporter.js";
import { formatDurationMs, outputSourceSuffix, stepDisplayName } from "../reporter-format.js";
import { safeTerminalText } from "../terminal-text.js";
import { elapsedToken, shimmerToken, SPINNER_TOKEN } from "./frame.js";

export type StepState = PipelineStepStatus & {
  /** Wall-clock ms from Date.now() when the step entered the running state. */
  startedAtMs?: number;
  details?: PipelineStepProgress["details"];
};

type Steps = ReadonlyMap<string, StepState>;

export function stepLabel(steps: Steps, stepId: string): string {
  const step = steps.get(stepId)?.step;
  if (step) return stepDisplayName(step);
  return stepId === PIPELINE_FINALIZE_STEP_ID ? "finalize" : safeTerminalText(stepId);
}

function safeNumber(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

function formatCount(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function renderProgress(progress: PipelineStepProgress, width: number, unicode: boolean): string {
  const message = progress.message ? ` ${safeTerminalText(progress.message)}` : "";
  if (progress.total === undefined || safeNumber(progress.total) <= 0) {
    return `${formatCount(safeNumber(progress.completed))}${message}`;
  }
  const completed = safeNumber(progress.completed);
  const total = safeNumber(progress.total);
  const ratio = Math.max(0, Math.min(1, completed / total));
  const filled = Math.round(ratio * width);
  const bar = `${unicode ? "█".repeat(filled) : "=".repeat(filled)}${
    unicode ? "░".repeat(width - filled) : "-".repeat(width - filled)
  }`;
  return `[${bar}] ${Math.round(ratio * 100)}% ${formatCount(completed)}/${formatCount(total)}${message}`;
}

function renderProgressDetail(
  detail: NonNullable<PipelineStepProgress["details"]>[number],
  theme: ReporterTheme,
  progressBarWidth: number,
  parentStatus: PipelineStepStatus["status"]
): string {
  const status =
    (detail.status ?? "running") === "running" && parentStatus !== "running"
      ? parentStatus
      : (detail.status ?? "running");
  const symbol =
    status === "completed"
      ? theme.styled.complete(theme.symbols.complete)
      : status === "failed"
        ? theme.styled.fail(theme.symbols.fail)
        : status === "skipped" || status === "cancelled"
          ? theme.styled.skip(theme.symbols.skip)
          : status === "pending"
            ? theme.styled.description(theme.symbols.pending)
            : theme.styled.start(SPINNER_TOKEN);
  const id = safeTerminalText(detail.name ?? detail.id);
  const label =
    (detail.label ? safeTerminalText(detail.label) : "") + outputSourceSuffix(detail.outputSource);
  const labelText = status === "cancelled" ? `cancelled${label ? `: ${label}` : ""}` : label;
  const running = status === "running";
  const body = labelText ? `${id} ${labelText}` : id;
  const paintedBody =
    running && theme.colorEnabled
      ? shimmerToken(body)
      : `${id}${labelText ? ` ${theme.styled.description(labelText)}` : ""}`;
  const depth = Math.max(0, Math.min(32, Math.floor(safeNumber(detail.depth ?? 0))));
  const progress =
    detail.completed === undefined
      ? ""
      : ` ${renderProgress(
          { completed: detail.completed, total: detail.total },
          progressBarWidth,
          theme.unicodeEnabled
        )}`;
  return `${"  ".repeat(depth + 2)}${symbol} ${paintedBody}${progress}`;
}

const WAITING_NAME_LIMIT = 3;

function skipDetail(state: Extract<StepState, { status: "skipped" }>, steps: Steps): string {
  if (state.dependencyId === undefined) return safeTerminalText(state.message ?? state.reason);
  const dependency = stepLabel(steps, state.dependencyId);
  const outcome = steps.get(state.dependencyId)?.status;
  return outcome === "failed" || outcome === "cancelled" || outcome === "skipped"
    ? `not run: ${dependency} ${outcome}`
    : `${state.reason}: ${dependency}`;
}

function waitingDetail(step: PipelinePlanStep, steps: Steps): string {
  const pending = [...new Set([...step.dependencies, ...step.optionalDependencies])].filter(
    (id) => {
      const status = steps.get(id)?.status;
      return status === "planned" || status === "running";
    }
  );
  if (pending.length === 0) return "waiting";
  const shown = pending.slice(0, WAITING_NAME_LIMIT).map((id) => stepLabel(steps, id));
  const more = pending.length - shown.length;
  return `waiting on ${shown.join(", ")}${more > 0 ? ` +${more} more` : ""}`;
}

function renderStep(
  state: StepState,
  theme: ReporterTheme,
  progressBarWidth: number,
  steps: Steps
): string {
  const { step } = state;
  const displayName = stepDisplayName(
    step,
    state.status === "planned" ? undefined : state.outputSource
  );
  switch (state.status) {
    case "running": {
      const progress =
        state.progress && hasVisibleStepProgress(state.progress)
          ? ` ${renderProgress(state.progress, progressBarWidth, theme.unicodeEnabled)}`
          : "";
      const elapsed =
        state.startedAtMs !== undefined
          ? ` ${theme.styled.duration(elapsedToken(state.startedAtMs))}`
          : "";
      return `  ${theme.styled.start(SPINNER_TOKEN)} ${shimmerToken(displayName)}${progress}${elapsed}`;
    }
    case "completed":
      return `  ${theme.styled.complete(theme.symbols.complete)} ${displayName} ${theme.styled.duration(
        `(${formatDurationMs(state.finishedAtMs - state.startedAtMs)})`
      )}`;
    case "failed":
      return `  ${theme.styled.fail(theme.symbols.fail)} ${displayName} ${theme.styled.duration(
        `(${formatDurationMs(state.finishedAtMs - state.startedAtMs)})`
      )}: ${safeTerminalText(state.error.message)}`;
    case "cancelled":
      return `  ${theme.styled.skip(theme.symbols.skip)} ${displayName}: cancelled: ${safeTerminalText(
        state.error.message
      )}`;
    case "skipped":
      return `  ${theme.styled.skip(theme.symbols.skip)} ${displayName} ${theme.styled.duration(
        `(${skipDetail(state, steps)})`
      )}`;
    case "planned":
      return `  ${theme.styled.description(theme.symbols.pending)} ${displayName} ${theme.styled.description(
        waitingDetail(step, steps)
      )}`;
  }
}

export function appendStepLines(
  lines: string[],
  steps: Steps,
  theme: ReporterTheme,
  progressBarWidth: number
): void {
  for (const state of steps.values()) {
    lines.push(renderStep(state, theme, progressBarWidth, steps));
    for (const detail of state.details ?? []) {
      lines.push(renderProgressDetail(detail, theme, progressBarWidth, state.status));
    }
  }
}
