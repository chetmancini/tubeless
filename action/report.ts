import type { Mode } from "./request.js";

export interface CommandResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

const FOOTER_LINKS =
  "[Tubeless](https://tubeless.io) · [Schedule this on Tubeless Cloud](https://cloud.tubeless.io)";

const CLOUD_DISPATCH_UNAVAILABLE =
  "Cloud dispatch is not available yet. This action did not call the Tubeless Cloud HTTP API and did not run the pipeline locally.";

const PLAN_LIMIT = 16_000;
const EXECUTION_LIMIT = 12_000;
const MERMAID_LIMIT = 20_000;

export function stickyMarker(pipeline: string): string {
  const safe = pipeline.replaceAll(/-{2,}/gu, "-").replaceAll(/[^\w./:@>+-]/gu, "_");
  return `<!-- tubeless-action pipeline="${safe}" -->`;
}

function stripAnsi(value: string): string {
  return value.replaceAll(/\u001b\[[0-9;]*m/gu, "");
}

function commandText(result: CommandResult): string {
  return [result.stdout, result.stderr]
    .map((part) => stripAnsi(part).trim())
    .filter((part) => part !== "")
    .join("\n");
}

function fenced(language: string, source: string, limit: number): string {
  const trimmed = source.trim();
  const truncated = trimmed.length > limit;
  const body = (truncated ? trimmed.slice(0, limit) : trimmed).replaceAll("```", "'''");
  const suffix = truncated ? "\n[truncated]" : "";
  return `\`\`\`${language}\n${body}${suffix}\n\`\`\``;
}

function mermaidSection(graph: CommandResult): string {
  if (graph.exitCode !== 0) return fenced("text", commandText(graph), EXECUTION_LIMIT);
  const body = stripAnsi(graph.stdout).trim().replaceAll("```", "'''");
  if (body === "") return "_The graph was empty._";
  if (body.length > MERMAID_LIMIT)
    return `${fenced("text", body, EXECUTION_LIMIT)}\n\n_Mermaid source was too large to embed._`;
  return `\`\`\`mermaid\n${body}\n\`\`\``;
}

function inlineCode(value: string): string {
  return `\`${value.replaceAll("`", "'")}\``;
}

export function renderReport(input: {
  readonly pipeline: string;
  readonly mode: Mode;
  readonly plan: CommandResult;
  readonly graph: CommandResult;
  readonly execution?: CommandResult | "cloud-blocked";
}): string {
  const lines = [
    stickyMarker(input.pipeline),
    "",
    "## Tubeless",
    "",
    `${inlineCode(input.pipeline)} · mode ${inlineCode(input.mode)}`,
    "",
    "### Plan",
    "",
    fenced("text", commandText(input.plan), PLAN_LIMIT),
    "",
    "### Graph",
    "",
    mermaidSection(input.graph),
  ];
  if (input.execution === "cloud-blocked")
    lines.push("", "### Tubeless Cloud", "", CLOUD_DISPATCH_UNAVAILABLE);
  else if (input.execution) {
    const title = input.mode === "dry-run" ? "Dry run" : "Run";
    lines.push(
      "",
      `### ${title}`,
      "",
      fenced("text", commandText(input.execution), EXECUTION_LIMIT)
    );
  }
  lines.push("", "---", FOOTER_LINKS, "");
  return lines.join("\n");
}
