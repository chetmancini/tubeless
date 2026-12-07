import { PassThrough } from "node:stream";
import { expect, it, vi } from "vitest";
import { CLOUDFLARE_DEV_DEPENDENCIES } from "../workbench-init-cloudflare.js";
import {
  cfCommands,
  connectCloudflare,
  discoverCloudflare,
  tubelessWorkerNames,
  workerOrigin,
  type CloudflareRemoteContext,
} from "./cloudflare.js";
import type { RemoteProcess } from "./process.js";

type Call = Parameters<RemoteProcess>[0];

function context(
  options: {
    execute?: RemoteProcess;
    env?: Record<string, string | undefined>;
    ask?: (label: string) => Promise<string>;
    fetch?: typeof globalThis.fetch;
    tty?: boolean;
  } = {}
): Omit<CloudflareRemoteContext, "ask"> & { ask: (label: string) => Promise<string> } {
  const stdin = new PassThrough();
  if (options.tty) Object.assign(stdin, { isTTY: true });
  return {
    execute: options.execute ?? vi.fn(async () => ""),
    env: options.env ?? { CLOUDFLARE_API_TOKEN: "token", CLOUDFLARE_ACCOUNT_ID: "account" },
    ask: options.ask ?? (async () => ""),
    fetch: options.fetch,
    signal: new AbortController().signal,
    io: {
      cwd: "/work",
      stdin,
      stdout: { write: () => {} },
      stderr: { write: () => {} },
    },
  };
}

function cfArgs(call: Call): readonly string[] {
  const start = call.args.indexOf("--quiet");
  if (start === -1) throw new Error(`Not a cf JSON command: ${call.args.join(" ")}`);
  return call.args.slice(start + 1);
}

it("pages through Cloudflare lists until a short page arrives", async () => {
  const pages: Record<number, unknown[]> = {
    1: Array.from({ length: 25 }, (_, id) => ({ id: String(id) })),
    2: [{ id: "25" }],
  };
  const execute: RemoteProcess = vi.fn(async ({ args }) => {
    const page = Number(args[args.indexOf("--page") + 1]);
    return JSON.stringify(pages[page] ?? []);
  });
  expect(await cfCommands(context({ execute })).list(["workers", "list"], "account")).toEqual([
    ...Array.from({ length: 25 }, (_, id) => ({ id: String(id) })),
    { id: "25" },
  ]);
  const calls = vi.mocked(execute).mock.calls.map(([call]) => call);
  expect(calls.map((call) => call.args.at(-1))).toEqual(["25", "25"]);
  expect(calls.map((call) => call.args[call.args.indexOf("--page") + 1])).toEqual(["1", "2"]);
  expect(calls[0].args.slice(0, 3)).toEqual([
    "--yes",
    `cf@${CLOUDFLARE_DEV_DEPENDENCIES.cf}`,
    "--quiet",
  ]);
  expect(calls[0].env).toMatchObject({ CLOUDFLARE_ACCOUNT_ID: "account" });
  expect(calls[0].cwd).toBe("/work");
});

it.each([["{}"], ["[1]"], ["[null]"]])("rejects an invalid Cloudflare list: %s", async (body) => {
  const execute: RemoteProcess = vi.fn(async () => body);
  await expect(
    cfCommands(context({ execute })).list(["workers", "list"], "account")
  ).rejects.toThrow("Cloudflare returned an invalid list.");
});

it("uses an explicit or environment account without querying Cloudflare", async () => {
  const execute: RemoteProcess = vi.fn(async () => {
    throw new Error("unexpected command");
  });
  await expect(cfCommands(context({ execute })).account("explicit")).resolves.toBe("explicit");
  await expect(cfCommands(context({ execute })).account()).resolves.toBe("account");
  expect(execute).not.toHaveBeenCalled();
});

it("requires a terminal or token when Cloudflare is not authenticated", async () => {
  const execute: RemoteProcess = vi.fn(async () => JSON.stringify({ authenticated: false }));
  await expect(cfCommands(context({ execute, env: {} })).account()).rejects.toThrow(
    "Run cf auth login or set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID."
  );
  expect(vi.mocked(execute).mock.calls.map(([call]) => cfArgs(call).slice(0, 2))).toEqual([
    ["auth", "whoami"],
  ]);
});

it("opens an interactive Cloudflare login when a terminal is available", async () => {
  const execute: RemoteProcess = vi.fn(async ({ args }) => {
    if (args.includes("whoami")) return JSON.stringify({ authenticated: false });
    if (args.includes("login")) return "";
    throw new Error(`Unexpected command: ${args.join(" ")}`);
  });
  const input = context({ execute, env: { CLOUDFLARE_ACCOUNT_ID: "account" }, tty: true });
  await expect(cfCommands(input).account()).resolves.toBe("account");
  const login = vi.mocked(execute).mock.calls.find(([call]) => call.args.includes("login"));
  expect(login?.[0].interactive).toBe(true);
});

it("chooses among authenticated accounts and ignores malformed rows", async () => {
  const execute: RemoteProcess = vi.fn(async ({ args }) => {
    if (args.includes("whoami")) return JSON.stringify({ authenticated: true });
    if (args.includes("accounts"))
      return JSON.stringify([
        { id: "first", name: "First" },
        { id: 7, name: "Malformed" },
        { id: "second", name: "Second" },
      ]);
    return "";
  });
  const labels: string[] = [];
  const input = context({
    execute,
    env: {},
    ask: async () => "2",
  });
  input.io.stderr.write = (chunk: string) => void labels.push(chunk);
  await expect(cfCommands(input).account()).resolves.toBe("second");
  expect(labels.join("")).toContain("First");
});

it("rejects an unauthenticated identity response", async () => {
  const execute: RemoteProcess = vi.fn(async () => "null");
  await expect(cfCommands(context({ execute, env: {} })).account()).rejects.toThrow(
    "Run cf auth login or set CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID."
  );
});

it("prefers a custom domain and falls back to workers.dev", () => {
  expect(
    workerOrigin({
      references: {
        domains: [{ hostname: "jobs.example.test" }, { hostname: "not a host" }, "ignored"],
      },
      subdomain: { enabled: true, url: "https://jobs.workers.dev" },
    })
  ).toBe("https://jobs.example.test");
  expect(
    workerOrigin({
      references: { domains: [] },
      subdomain: { enabled: true, url: "https://jobs.workers.dev/" },
    })
  ).toBe("https://jobs.workers.dev");
  expect(() =>
    workerOrigin({ subdomain: { enabled: false, url: "https://jobs.workers.dev" } })
  ).toThrow("This Worker has no enabled hostname.");
});

it("requires an enabled Worker hostname", () => {
  expect(() => workerOrigin({})).toThrow(
    "This Worker has no enabled hostname. Enable workers.dev or attach a custom domain."
  );
  expect(() =>
    workerOrigin({ references: { domains: [{ hostname: "http://insecure.test" }] } })
  ).toThrow("This Worker has no enabled hostname.");
});

it("keeps only Workers that expose both Tubeless Durable Object classes", async () => {
  const execute: RemoteProcess = vi.fn(async ({ args }) => {
    expect(cfArgs({ args, command: "npx", cwd: "", env: {}, signal: AbortSignal.abort() })).toEqual(
      ["durable-objects", "namespaces", "list", "--page", "1", "--per-page", "25"]
    );
    return JSON.stringify([
      { class: "TubelessRun", script: "jobs" },
      { class: "TubelessStudio", script: "jobs" },
      { class: "TubelessRun", script: "runs-only" },
      { class: "TubelessStudio", script: "studio-only" },
      { class: "TubelessStudio", script: 42 },
      { class: "Unrelated", script: "jobs" },
    ]);
  });
  expect(await tubelessWorkerNames(cfCommands(context({ execute })), "account")).toEqual(
    new Set(["jobs"])
  );
});

it("verifies the execution API and reports the project and display name", async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValue(Response.json({ projectId: "jobs", deploymentId: "release-1" }));
  await expect(connectCloudflare("http://localhost:8787", context({ fetch }))).resolves.toEqual({
    destination: {
      provider: "cloudflare",
      host: "http://localhost:8787",
      access: "user",
      projectId: "jobs",
    },
    displayName: "jobs",
    studio: "http://localhost:8787",
  });
  expect(fetch).toHaveBeenCalledExactlyOnceWith(
    "http://localhost:8787/api/executions/v1",
    expect.any(Object)
  );
});

it("accepts the legacy collection response without a project", async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValue(Response.json({ code: "execution_not_found" }, { status: 404 }));
  const connected = await connectCloudflare("http://localhost:8787", context({ fetch }));
  expect(connected.destination.projectId).toBeUndefined();
  expect(connected.displayName).toBe("localhost");
});

it.each([
  [Response.json({ code: "not_found" }, { status: 404 }), 404],
  [Response.json({ code: "internal" }, { status: 500 }), 500],
  [Response.json({ projectId: "jobs", deploymentId: "bad id" }), 200],
  [Response.json({ projectId: 7, deploymentId: "release-1" }), 200],
])("rejects an unverifiable execution API: %#", async (response, status) => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(response);
  await expect(connectCloudflare("http://localhost:8787", context({ fetch }))).rejects.toThrow(
    `Could not verify the Tubeless execution API at http://localhost:8787 (HTTP ${status}).`
  );
});

it("rejects a JSON execution API body that is not an object", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json([1]));
  await expect(connectCloudflare("http://localhost:8787", context({ fetch }))).rejects.toThrow(
    "Could not verify the Tubeless execution API at http://localhost:8787 (HTTP 200)."
  );
});

it("infers a service token when credentials are configured", async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValue(Response.json({ projectId: "jobs", deploymentId: "release-1" }));
  const connected = await connectCloudflare(
    "https://jobs.test",
    context({
      fetch,
      env: { CF_ACCESS_CLIENT_ID: "client", CF_ACCESS_CLIENT_SECRET: "secret" },
    })
  );
  expect(connected.destination.access).toBe("service");
});

it("cancels a non-JSON execution API body", async () => {
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    pull() {},
    cancel() {
      cancelled = true;
    },
  });
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValue(new Response(body, { headers: { "content-type": "text/plain" } }));
  await expect(connectCloudflare("http://localhost:8787", context({ fetch }))).rejects.toThrow(
    "Could not verify the Tubeless execution API"
  );
  await vi.waitFor(() => expect(cancelled).toBe(true));
});

it("discovers only complete Tubeless Workers and returns the chosen origin", async () => {
  const execute: RemoteProcess = vi.fn(async ({ args }) => {
    if (args.includes("durable-objects"))
      return JSON.stringify([
        { class: "TubelessRun", script: "jobs" },
        { class: "TubelessStudio", script: "jobs" },
        { class: "TubelessRun", script: "other" },
        { class: "TubelessStudio", script: "other" },
      ]);
    return JSON.stringify([
      { name: "jobs", subdomain: { enabled: true, url: "https://jobs.test" } },
      { name: "unrelated", subdomain: { enabled: true, url: "https://unrelated.test" } },
      { name: "other", references: { domains: [{ hostname: "other.test" }] } },
      { name: 42 },
    ]);
  });
  const input = context({ execute, ask: async () => "2" });
  await expect(discoverCloudflare(input)).resolves.toBe("https://other.test");
});

it("reports when discovery finds no Tubeless Workers", async () => {
  const execute: RemoteProcess = vi.fn(async ({ args }) =>
    args.includes("durable-objects") ? "[]" : JSON.stringify([{ name: "unrelated" }])
  );
  const ask = vi.fn(async () => "1");
  await expect(discoverCloudflare(context({ execute, ask }))).rejects.toThrow(
    "No Tubeless Workers found. Re-run remote connect with the Studio URL."
  );
  expect(ask).not.toHaveBeenCalled();
});
