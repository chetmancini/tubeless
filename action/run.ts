import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { executeAction, type ActionHost } from "./action.js";
import { createGitHubCommentStore, publishStickyComment } from "./github.js";
import { stickyMarker, type CommandResult } from "./report.js";
import { readRequest, type ActionRequest } from "./request.js";

export function resolveTubelessInvocation(
  cwd: string,
  exists: (path: string) => boolean
): { command: string; args: readonly string[] } {
  const localBin = join(cwd, "node_modules", ".bin", "tubeless");
  if (exists(localBin)) return { command: localBin, args: [] };
  const launcher = join(cwd, "dist", "workbench", "workbench-launcher.js");
  if (exists(launcher)) return { command: "bun", args: [launcher] };
  return { command: "bunx", args: ["tubeless"] };
}

/**
 * Environment for the `tubeless` CLI subprocess. The action injects
 * `GITHUB_TOKEN` for its own pull request comments; the CLI imports the
 * repository's pipeline modules, so the token must not reach them.
 */
function commandEnvironment(source: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env = { ...source };
  delete env.GITHUB_TOKEN;
  delete env.INPUT_CLOUD_TOKEN;
  return env;
}

function formatOutputs(outputs: { readonly plan: string; readonly mermaid: string }): string {
  return `${outputField("plan", outputs.plan)}${outputField("mermaid", outputs.mermaid)}`;
}

function outputField(name: string, value: string): string {
  const delimiter = `tubeless_${randomBytes(16).toString("hex")}`;
  return `${name}<<${delimiter}\n${value}\n${delimiter}\n`;
}

function runTubeless(
  invocation: { command: string; args: readonly string[] },
  args: readonly string[],
  cwd: string,
  env: NodeJS.ProcessEnv
): CommandResult {
  const result = spawnSync(invocation.command, [...invocation.args, ...args], {
    cwd,
    env,
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
  });
  const stdout = result.stdout ?? "";
  const stderr = result.stderr ?? "";
  if (result.error) {
    const detail = result.error.message;
    return {
      stdout,
      stderr: stderr === "" ? detail : `${stderr}\n${detail}`,
      exitCode: 1,
    };
  }
  return { stdout, stderr, exitCode: result.status ?? 1 };
}

function createHost(cwd: string, env: NodeJS.ProcessEnv, request: ActionRequest): ActionHost {
  const invocation = resolveTubelessInvocation(cwd, existsSync);
  const childEnv = commandEnvironment(env);
  return {
    run(args) {
      return runTubeless(invocation, args, cwd, childEnv);
    },
    writeSummary(markdown) {
      const path = env.GITHUB_STEP_SUMMARY;
      if (path) appendFileSync(path, `${markdown}\n`);
    },
    writeOutputs(outputs) {
      const path = env.GITHUB_OUTPUT;
      if (path) appendFileSync(path, formatOutputs(outputs));
    },
    async comment(body) {
      const token = env.GITHUB_TOKEN ?? "";
      if (token === "" || request.pullRequest === undefined) {
        throw new Error(
          "A pull request comment needs GITHUB_TOKEN. Grant pull-requests: write on the workflow."
        );
      }
      const store = createGitHubCommentStore({
        fetch: globalThis.fetch,
        apiUrl: env.GITHUB_API_URL || "https://api.github.com",
        repository: env.GITHUB_REPOSITORY ?? "",
        token,
        pullRequest: request.pullRequest,
      });
      const outcome = await publishStickyComment(store, body, stickyMarker(request.pipeline));
      const verb = outcome === "updated" ? "Updated" : "Posted";
      process.stdout.write(`${verb} the Tubeless pull request comment.\n`);
    },
    log(line) {
      process.stdout.write(`${line}\n`);
    },
  };
}

export async function runAction(env: NodeJS.ProcessEnv, cwd: string): Promise<number> {
  const request = readRequest(env);
  return executeAction(request, createHost(cwd, env, request));
}

function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return import.meta.url === pathToFileURL(entry).href;
}

if (isDirectRun()) {
  void runAction(process.env, process.cwd())
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : "Tubeless action failed.";
      const secrets = [process.env.INPUT_CLOUD_TOKEN, process.env.GITHUB_TOKEN].filter(
        (secret): secret is string => secret !== undefined && secret !== ""
      );
      const redacted = secrets.reduce(
        (text, secret) => text.split(secret).join("[redacted]"),
        message
      );
      process.stderr.write(`${redacted}\n`);
      process.exitCode = 1;
    });
}
