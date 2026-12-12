import { renderReport, type CommandResult } from "./report.js";
import type { ActionRequest } from "./request.js";

function displayArgs(args: readonly string[]): string {
  return args.map((arg) => (/[\s"]/u.test(arg) ? JSON.stringify(arg) : arg)).join(" ");
}

export interface ActionHost {
  run(args: readonly string[]): CommandResult;
  writeSummary(markdown: string): void;
  writeOutputs(outputs: { readonly plan: string; readonly mermaid: string }): void;
  comment(body: string): Promise<void>;
  log(line: string): void;
}

export async function executeAction(request: ActionRequest, host: ActionHost): Promise<number> {
  if (request.pipeline === "") throw new Error("pipeline is required.");

  function run(...args: string[]): CommandResult {
    host.log(`tubeless ${displayArgs(args)}`);
    return host.run(args);
  }

  const { pipeline, mode } = request;
  const plan = mode === "dry-run" ? run("plan", "--dry-run", pipeline) : run("plan", pipeline);
  const graph = run("graph", pipeline);

  // TODO(tubeless-cloud): When cloud-token is set and mode is run, POST the run
  // to the Tubeless Cloud HTTP API instead of invoking `tubeless run`.
  // docs/cli.md documents `tubeless cloud run` only. src/workbench/cloud/protocol.ts
  // marks that HTTP transport as an internal CLI contract, and this repository
  // does not document a public request shape. Skip dispatch until it does, and
  // do not run the pipeline locally in its place.
  let execution: CommandResult | "cloud-blocked" | undefined;
  if (mode === "dry-run") execution = run("run", pipeline, "--", "--dry-run");
  if (mode === "run") execution = request.hasCloudToken ? "cloud-blocked" : run("run", pipeline);

  const markdown = renderReport({ pipeline, mode, plan, graph, execution });
  host.writeOutputs({
    plan: plan.stdout,
    mermaid: graph.exitCode === 0 ? graph.stdout.trim() : "",
  });
  if (request.summary) host.writeSummary(markdown);
  if (request.comment) {
    if (request.pullRequest === undefined) host.log("No pull request; skipped the sticky comment.");
    else await host.comment(markdown);
  }

  if (plan.exitCode !== 0) return plan.exitCode;
  if (graph.exitCode !== 0) return graph.exitCode;
  return execution === "cloud-blocked" ? 1 : (execution?.exitCode ?? 0);
}
