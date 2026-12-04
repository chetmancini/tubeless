import { describe, expect, it, vi } from "vitest";
import type { HostedExecutionStatus } from "../execution-status.js";
import { HOSTED_EXECUTIONS_PATH } from "../execution-status.js";
import { EXECUTION_FOLLOW_CAPABILITY } from "./follow.js";
import { isExecutionPath, serveHostedExecutionRequest, type HostedExecutionApi } from "./http.js";

const ORIGIN = "https://studio.test";
const EXECUTION = HOSTED_EXECUTIONS_PATH;
const GUARD = {
  origin: ORIGIN,
  "content-type": "application/json",
  "x-tubeless-execution": "1",
};

const status: HostedExecutionStatus = {
  executionId: "launch:one",
  commandId: "task",
  state: "running",
  cancellationRequested: false,
  runId: "run-1",
};

function app(overrides: Partial<HostedExecutionApi> = {}): HostedExecutionApi {
  return {
    origin: ORIGIN,
    deployment: { projectId: "project", deploymentId: "release" },
    launch: async () => ({ accepted: true, launchId: "launch-1" }),
    get: () => undefined,
    ...overrides,
  };
}

function send(target: HostedExecutionApi, path: string, init?: RequestInit): Promise<Response> {
  const url = new URL(`${ORIGIN}${path}`);
  return serveHostedExecutionRequest(new Request(url, init), url, target);
}

function post(body: unknown, headers: Record<string, string> = {}): RequestInit {
  return {
    method: "POST",
    headers: { ...GUARD, ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  };
}

const launchBody = {
  commandId: "task",
  values: { name: "Ada" },
  idempotencyKey: "key-1",
};

describe("hosted execution routing", () => {
  it("recognizes only the versioned execution subtree", () => {
    expect(isExecutionPath(EXECUTION)).toBe(true);
    expect(isExecutionPath(`${EXECUTION}/launch:one`)).toBe(true);
    expect(isExecutionPath(`${EXECUTION}0`)).toBe(false);
    expect(isExecutionPath("/api/executions")).toBe(false);
  });

  it("guards writes with the execution header and same origin while allowing reads", async () => {
    const target = app();
    const missingGuard = await send(
      target,
      EXECUTION,
      post(launchBody, { "x-tubeless-execution": "" })
    );
    expect(missingGuard.status).toBe(403);
    expect(await missingGuard.json()).toMatchObject({ code: "execution_guard_required" });

    const crossOrigin = await send(
      target,
      EXECUTION,
      post(launchBody, { origin: "https://other.test" })
    );
    expect(crossOrigin.status).toBe(403);
    expect(await crossOrigin.json()).toMatchObject({ code: "execution_guard_required" });

    const read = await send(target, EXECUTION);
    expect(read.status).toBe(200);
    expect(await read.json()).toEqual(target.deployment);
  });

  it("requires a bounded JSON body before parsing a launch", async () => {
    const target = app();
    const missingType = await send(
      target,
      EXECUTION,
      post(launchBody, { "content-type": "text/plain" })
    );
    expect(missingType.status).toBe(415);
    expect(await missingType.json()).toMatchObject({ code: "content_type_required" });

    const tooLarge = await send(
      target,
      EXECUTION,
      post({
        ...launchBody,
        values: { padding: "x".repeat(65_536) },
      })
    );
    expect(tooLarge.status).toBe(413);
    expect(await tooLarge.json()).toMatchObject({ code: "request_body_too_large" });

    const malformed = await send(target, EXECUTION, post("{"));
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toMatchObject({ code: "invalid_json" });

    const invalid = await send(
      target,
      EXECUTION,
      post({ commandId: "task", values: {}, idempotencyKey: "not valid" })
    );
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({ code: "invalid_launch" });
  });

  it("maps admission results onto the launch response", async () => {
    const launch = vi.fn(app().launch);
    const accepted = await send(app({ launch }), EXECUTION, post(launchBody));
    expect(launch).toHaveBeenCalledWith("task", { name: "Ada" }, "key-1");
    expect(accepted.status).toBe(202);
    expect(await accepted.json()).toEqual({ executionId: "launch-1" });

    const conflict = await send(
      app({
        launch: async () => ({
          accepted: false,
          code: "idempotency_conflict",
          errors: ["The idempotency key was already used."],
          launchId: "launch-1",
        }),
      }),
      EXECUTION,
      post(launchBody)
    );
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toEqual({
      code: "idempotency_conflict",
      errors: ["The idempotency key was already used."],
      executionId: "launch-1",
    });

    const rejected = await send(
      app({
        launch: async () => ({
          accepted: false,
          code: "invalid_launch",
          errors: ["Unknown command."],
        }),
      }),
      EXECUTION,
      post(launchBody)
    );
    expect(rejected.status).toBe(400);
    expect(await rejected.json()).toEqual({
      accepted: false,
      code: "invalid_launch",
      errors: ["Unknown command."],
    });
  });

  it("reads status, cancellation, and follow events by decoded execution id", async () => {
    const get = vi.fn(() => status);
    const read = await send(
      app({ get, events: async () => new Response("follow") }),
      `${EXECUTION}/${encodeURIComponent("launch:one")}`
    );
    expect(get).toHaveBeenCalledWith("launch:one");
    expect(read.status).toBe(200);
    expect(await read.json()).toEqual({
      ...status,
      runFollowing: EXECUTION_FOLLOW_CAPABILITY,
    });

    const plain = await send(app({ get }), `${EXECUTION}/launch:one`);
    expect(await plain.json()).toEqual(status);

    const cancelling = await send(
      app({
        cancel: async () => ({ ...status, cancellationRequested: true }),
      }),
      `${EXECUTION}/launch:one/cancel`,
      post({})
    );
    expect(cancelling.status).toBe(202);
    expect(await cancelling.json()).toMatchObject({
      state: "running",
      cancellationRequested: true,
    });

    const events = vi.fn(async () => new Response("follow"));
    const response = await send(app({ events }), `${EXECUTION}/launch:one/events?cursor=12`);
    expect(events).toHaveBeenCalledWith("launch:one", 12);
    expect(await response.text()).toBe("follow");

    const firstPage = vi.fn(async () => new Response("start"));
    await send(app({ events: firstPage }), `${EXECUTION}/launch:one/events`);
    expect(firstPage).toHaveBeenCalledWith("launch:one", 0);
  });

  it("rejects unsafe cursors and unavailable execution operations", async () => {
    for (const cursor of ["-1", "1.5", "x", "99999999999999999", "9007199254740992"]) {
      const response = await send(
        app({ events: async () => new Response("unused") }),
        `${EXECUTION}/launch/events?cursor=${encodeURIComponent(cursor)}`
      );
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ code: "invalid_cursor" });
    }

    expect(
      (await send(app({ cancel: async () => status }), `${EXECUTION}/launch/events`, post({})))
        .status
    ).toBe(405);
    expect(
      (await send(app({ get: () => status }), `${EXECUTION}/launch:one/cancel`, post({}))).status
    ).toBe(405);
    expect((await send(app(), `${EXECUTION}/launch:one`, post({}))).status).toBe(405);
    expect(
      (await send(app({ events: async () => undefined }), `${EXECUTION}/launch/events`)).status
    ).toBe(404);
    expect((await send(app(), `${EXECUTION}/unknown`)).status).toBe(404);
    expect((await send(app(), `${EXECUTION}/not%20valid`)).status).toBe(404);
  });
});
