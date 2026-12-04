import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { HOSTED_EXECUTIONS_PATH } from "../../hosting/execution-status.js";
import { openSqlitePipelineRunStore } from "../../run-store/run-store-sqlite.js";
import type { WorkbenchLaunch } from "../workbench-studio-launcher.js";
import { openRailwayExecutions } from "./executions.js";

it("persists and delivers cancellation before the run ID is acknowledged", async () => {
  const directory = await mkdtemp(join(tmpdir(), "tubeless-railway-"));
  const filename = join(directory, "runs.sqlite");
  const store = await openSqlitePipelineRunStore(filename);
  const origin = "https://jobs.example.test";
  const endpoint = origin + HOSTED_EXECUTIONS_PATH;
  let settle!: (outcome: Awaited<WorkbenchLaunch["outcome"]>) => void;
  const outcome = new Promise<Awaited<WorkbenchLaunch["outcome"]>>((resolve) => {
    settle = resolve;
  });
  const cancel = vi.fn();
  const executions = await openRailwayExecutions({
    filename,
    origin,
    deployment: { projectId: "fixture" },
    launcher: {
      prepareLaunch: () => ({
        start: () => ({
          acknowledgement: outcome.then(() => ({ accepted: false, errors: ["Cancelled"] })),
          cancel,
          outcome,
        }),
      }),
    },
    store,
  });
  const post = async (url: string, body?: string) =>
    executions.serve(
      new Request(url, {
        method: "POST",
        headers: { "x-tubeless-execution": "1", "content-type": "application/json" },
        body,
      }),
      new URL(url)
    );
  try {
    const receipt = await post(
      endpoint,
      JSON.stringify({ commandId: "fixture", values: {}, idempotencyKey: "test" })
    );
    expect(receipt?.status).toBe(202);
    const { executionId } = await receipt!.json();
    const cancelUrl = endpoint + "/" + executionId + "/cancel";
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await post(cancelUrl);
      expect(response?.status).toBe(202);
      expect(await response!.json()).toEqual({
        executionId,
        commandId: "fixture",
        state: "running",
        cancellationRequested: true,
      });
    }
    expect(cancel).toHaveBeenCalledTimes(1);
    settle({ exitCode: 7, stopping: false, runId: undefined });
    await vi.waitFor(async () => {
      const response = await post(cancelUrl);
      expect(response?.status).toBe(200);
      expect(await response!.json()).toMatchObject({
        state: "cancelled",
        cancellationRequested: true,
      });
    });
    expect(cancel).toHaveBeenCalledTimes(1);
  } finally {
    settle({ exitCode: 7, stopping: false, runId: undefined });
    await executions.close();
    await store.close();
    await rm(directory, { recursive: true, force: true });
  }
});
