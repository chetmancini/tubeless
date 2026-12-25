import {
  backgroundCommandTools,
  defineAgent,
  type AgentBackgroundCommandResult,
  type AgentEnvironmentProvider,
} from "tubeless/agent";
import { createNodeAgentEnvironment } from "tubeless/agent/node";

/** Replace the environment to run the same agent against a remote workspace. */
export function createEnvironmentWorkspaceAgent(environment: AgentEnvironmentProvider) {
  return defineAgent({
    id: "environment-workspace-agent",
    name: "Environment workspace agent",
    description: "List a workspace through caller-supplied capabilities without model credentials.",
    environment,
    projectContext: false,
    limits: { maxTurns: 2, maxDecisions: 2, maxCalls: 1 },
    model: (request, context) => {
      if (context.turn === 1)
        return {
          conversation: null,
          decision: {
            kind: "continue",
            calls: [{ id: "list", tool: "list", input: { path: null } }],
          },
        };
      const listing = request.outcomes[0];
      if (!listing || !listing.ok) throw new Error("Workspace listing failed");
      return {
        conversation: null,
        decision: { kind: "finish", result: { answer: JSON.stringify(listing.value) } },
      };
    },
  });
}

// Resolve the local adapter only during execution; plans and dry runs perform no workspace I/O.
export const EnvironmentWorkspaceAgent = createEnvironmentWorkspaceAgent(() =>
  createNodeAgentEnvironment()
);

/**
 * Start a command through an opt-in Node background command manager, receive a running job ID
 * when it outlives `waitMs`, and wait for completion in the next turn without relaunching it.
 */
export async function runBackgroundCommandExample(cwd?: string) {
  await using environment = createNodeAgentEnvironment({
    backgroundCommands: { maxConcurrent: 2 },
  });
  const agent = defineAgent({
    id: "background-command-agent",
    name: "Background command agent",
    description: "Manage a background bash job through an opt-in capable environment.",
    environment,
    projectContext: false,
    tools: backgroundCommandTools,
    limits: { maxTurns: 3, maxDecisions: 3, maxCalls: 2 },
    model: (request, context) => {
      if (context.turn === 1) {
        return {
          conversation: null,
          decision: {
            kind: "continue",
            calls: [
              {
                id: "start",
                tool: "bash_start",
                input: {
                  command: "sleep 0.15; printf 'build passed'",
                  cwd: null,
                  waitMs: 25,
                },
              },
            ],
          },
        };
      }
      const previous = request.outcomes[0];
      if (!previous?.ok) throw new Error("Background command call failed");
      const job = previous.value as AgentBackgroundCommandResult;
      if (job.status === "running") {
        return {
          conversation: null,
          decision: {
            kind: "continue",
            calls: [{ id: "wait", tool: "bash_wait", input: { jobId: job.jobId, waitMs: 5000 } }],
          },
        };
      }
      return {
        conversation: null,
        decision: {
          kind: "finish",
          result: { answer: `${job.status}:${job.exitCode}:${job.stdout}` },
        },
      };
    },
  });
  return await agent.runOrThrow(
    { task: "Run build and wait for completion" },
    undefined,
    cwd ? { cwd } : {}
  );
}
