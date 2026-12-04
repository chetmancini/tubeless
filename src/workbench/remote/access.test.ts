import { PassThrough } from "node:stream";
import { expect, it, vi } from "vitest";
import { railwayHeaders, workerHeaders } from "./access.js";
import type { RemoteProcess, RemoteProcessContext } from "./process.js";

const password = "ab".repeat(32);
const jwt = "header.payload.signature";

function context(
  options: {
    execute?: RemoteProcess;
    tty?: boolean;
    env?: Record<string, string | undefined>;
  } = {}
): RemoteProcessContext & { execute: RemoteProcess } {
  const execute = options.execute ?? vi.fn(async () => "");
  const stdin = new PassThrough();
  if (options.tty) Object.assign(stdin, { isTTY: true });
  return {
    execute,
    env: options.env ?? {},
    signal: new AbortController().signal,
    io: {
      cwd: "/work",
      stdin,
      stdout: { write: () => {} },
      stderr: { write: () => {} },
    },
  };
}

it("requires an HTTPS Railway Studio origin", () => {
  expect(() => railwayHeaders("http://studio.test", context())).toThrow(
    "Railway Studio requires an HTTPS origin."
  );
});

it.each([
  [{}],
  [{ TUBELESS_STUDIO_PASSWORD: "secret" }],
  [{ TUBELESS_STUDIO_PASSWORD: "a".repeat(63) }],
  [{ TUBELESS_STUDIO_PASSWORD: "A".repeat(64) }],
])("requires the 64-character Railway admin password: %j", (env) => {
  expect(() => railwayHeaders("https://studio.test", context({ env }))).toThrow(
    "Set TUBELESS_STUDIO_PASSWORD to the Railway Studio admin password."
  );
});

it("signs Railway requests with basic authorization", () => {
  const headers = railwayHeaders(
    "https://studio.test",
    context({ env: { TUBELESS_STUDIO_PASSWORD: password } })
  );
  expect(headers.get("accept")).toBe("application/json");
  expect(headers.get("authorization")).toBe(
    `Basic ${Buffer.from(`admin:${password}`).toString("base64")}`
  );
});

it("sends no Access token to a loopback HTTP Worker", async () => {
  const execute = vi.fn(async () => "") as unknown as RemoteProcess;
  const headers = await workerHeaders("http://localhost:8787", context({ execute }), "user");
  expect(headers.get("accept")).toBe("application/json");
  expect(headers.has("cf-access-token")).toBe(false);
  expect(execute).not.toHaveBeenCalled();
});

it("uses the browser Access token when cloudflared returns one", async () => {
  const execute = vi.fn(async ({ args }: Parameters<RemoteProcess>[0]) => {
    expect(args).toEqual(["access", "token", "--app=https://jobs.test"]);
    return ` ${jwt}\n`;
  }) as unknown as RemoteProcess;
  const headers = await workerHeaders("https://jobs.test", context({ execute }), "user");
  expect(headers.get("cf-access-token")).toBe(jwt);
  expect(execute).toHaveBeenCalledTimes(1);
});

it("explains the Access sign-in when no terminal is available", async () => {
  const execute = vi.fn(async () => "") as unknown as RemoteProcess;
  await expect(workerHeaders("https://jobs.test", context({ execute }), "user")).rejects.toThrow(
    "Cloudflare Access sign-in failed. Install cloudflared and run cloudflared access login --quiet https://jobs.test, or use an Access service token."
  );
  expect(execute).toHaveBeenCalledTimes(1);
});

it("opens an interactive login once and retries the token", async () => {
  let signedIn = false;
  const execute = vi.fn(async ({ args }: Parameters<RemoteProcess>[0]) => {
    if (args[1] === "login") signedIn = true;
    return signedIn ? jwt : "";
  }) as unknown as RemoteProcess;
  const headers = await workerHeaders("https://jobs.test", context({ execute, tty: true }), "user");
  expect(headers.get("cf-access-token")).toBe(jwt);
  const calls = vi.mocked(execute).mock.calls.map(([call]) => call);
  expect(calls).toHaveLength(3);
  expect(calls[1]).toMatchObject({
    args: ["access", "login", "--quiet", "--app=https://jobs.test"],
    interactive: true,
  });
});

it("reports a failed interactive login without leaking cloudflared output", async () => {
  const execute = vi.fn(async ({ args }: Parameters<RemoteProcess>[0]) => {
    if (args[1] === "login") throw new Error("cloudflared said: token=secret");
    return "";
  }) as unknown as RemoteProcess;
  await expect(
    workerHeaders("https://jobs.test", context({ execute, tty: true }), "user")
  ).rejects.toThrow("Cloudflare Access sign-in failed.");
});

it("still fails when login succeeds without returning a token", async () => {
  const execute = vi.fn(async () => "") as unknown as RemoteProcess;
  await expect(
    workerHeaders("https://jobs.test", context({ execute, tty: true }), "user")
  ).rejects.toThrow("Cloudflare Access sign-in failed.");
  expect(execute).toHaveBeenCalledTimes(3);
});

it.each([[{}], [{ CF_ACCESS_CLIENT_ID: "client" }], [{ CF_ACCESS_CLIENT_SECRET: "secret" }]])(
  "requires both Access service token values: %j",
  async (env) => {
    await expect(workerHeaders("https://jobs.test", context({ env }), "service")).rejects.toThrow(
      "Set CF_ACCESS_CLIENT_ID and CF_ACCESS_CLIENT_SECRET for this origin."
    );
  }
);

it("sends Access service token headers", async () => {
  const headers = await workerHeaders(
    "https://jobs.test",
    context({ env: { CF_ACCESS_CLIENT_ID: "client", CF_ACCESS_CLIENT_SECRET: "secret" } }),
    "service"
  );
  expect(headers.get("CF-Access-Client-Id")).toBe("client");
  expect(headers.get("CF-Access-Client-Secret")).toBe("secret");
});
