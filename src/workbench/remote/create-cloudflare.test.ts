import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  CLOUDFLARE_DEV_DEPENDENCIES,
  CLOUDFLARE_REMOTE_SETTINGS,
} from "../workbench-init-cloudflare.js";
import * as init from "../workbench-init.js";
import { createCloudflareRemote } from "./create-cloudflare.js";
import type { RemoteProcess } from "./process.js";

vi.mock("../workbench-init.js", { spy: true });

const roots: string[] = [];
afterEach(async () => {
  vi.clearAllMocks();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});
beforeEach(() => {
  vi.mocked(init.initProject).mockResolvedValue(0);
  vi.mocked(init.initDeployment).mockResolvedValue(0);
});

const worker = {
  id: "worker-id",
  name: "jobs",
  subdomain: { enabled: true, url: "https://jobs.test" },
};
const settings = {
  name: "jobs",
  accountId: "account",
  teamDomain: "team.cloudflareaccess.com",
  audience: "audience-1",
};
const namespaces = [
  { class: "TubelessRun", script: "jobs" },
  { class: "TubelessStudio", script: "jobs" },
];
const application = {
  name: "Tubeless jobs",
  destinations: [{ type: "worker", worker_id: "worker-id" }],
  aud: "audience-1",
};

type Fake = {
  node: string;
  cloudflared: string | null;
  team: unknown;
  workers: Record<string, unknown>[];
  workersAfterDeploy?: Record<string, unknown>[];
  namespaces: Record<string, unknown>[];
  applications: Record<string, unknown>[];
  audience: unknown;
};

async function fixture(
  options: {
    fake?: Partial<Fake>;
    ask?: (label: string) => Promise<string>;
    saved?: Record<string, unknown>;
    config?: boolean;
    files?: Record<string, string>;
    name?: string;
    email?: string;
    yes?: boolean;
    project?: string;
    account?: string;
  } = {}
) {
  const cwd = await mkdtemp(join(tmpdir(), "tubeless-remote-create-"));
  roots.push(cwd);
  await writeFile(
    join(cwd, "package.json"),
    JSON.stringify({ name: "tubeless", devDependencies: CLOUDFLARE_DEV_DEPENDENCIES })
  );
  await mkdir(join(cwd, "node_modules", ".bin"), { recursive: true });
  await writeFile(join(cwd, "node_modules", ".bin", "cf"), "");
  for (const [file, contents] of Object.entries(options.files ?? {})) {
    const path = join(cwd, file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, contents);
  }
  if (options.saved !== undefined) {
    await mkdir(join(cwd, "cloudflare"), { recursive: true });
    await writeFile(join(cwd, CLOUDFLARE_REMOTE_SETTINGS), JSON.stringify(options.saved));
  }
  if (options.config) await writeFile(join(cwd, "cloudflare.config.ts"), "");

  const state: Fake = {
    node: "v24.22.0",
    cloudflared: "header.payload.signature",
    team: { auth_domain: "team.cloudflareaccess.com" },
    workers: [],
    namespaces,
    applications: [],
    audience: { aud: "audience-1" },
    ...options.fake,
  };
  state.workers = [...state.workers];

  const execute: RemoteProcess = vi.fn(async ({ command, args }) => {
    if (command === "node") return state.node;
    if (command === "cloudflared") {
      if (state.cloudflared === null) throw new Error("spawn cloudflared ENOENT");
      return state.cloudflared;
    }
    if (command === "bun") return "";
    if (command === "npx") {
      if (args.includes("deploy")) {
        if (state.workersAfterDeploy) state.workers = [...state.workersAfterDeploy];
        return "";
      }
      const subcommand = args.slice(args.indexOf("--quiet") + 1);
      const [group] = subcommand;
      if (group === "workers") return JSON.stringify(state.workers);
      if (group === "durable-objects") return JSON.stringify(state.namespaces);
      if (group === "zero-trust" && subcommand[1] === "organization")
        return JSON.stringify(state.team);
      if (group === "zero-trust" && subcommand[3] === "list")
        return JSON.stringify(state.applications);
      if (group === "zero-trust" && subcommand[3] === "create")
        return JSON.stringify(state.audience);
      if (group === "auth") return JSON.stringify({ authenticated: true });
    }
    throw new Error(`Unexpected command: ${command} ${args.join(" ")}`);
  });

  const directory = join(cwd, "remotes");
  const output: string[] = [];
  const context = {
    io: {
      cwd,
      stdout: { write: (chunk: string) => void output.push(chunk) },
      stderr: { write: (chunk: string) => void output.push(chunk) },
    },
    env: { CLOUDFLARE_API_TOKEN: "token", CLOUDFLARE_ACCOUNT_ID: "account" },
    signal: new AbortController().signal,
    execute,
    ask: options.ask ?? (async () => "jobs"),
    fetch: vi.fn<typeof globalThis.fetch>(async () =>
      Response.json({ projectId: "jobs", deploymentId: "release-1" })
    ),
    directory,
    name: options.name ?? "jobs",
    email: options.email,
    yes: options.yes,
    project: options.project,
    account: options.account,
  };
  return { cwd, directory, state, execute, context, output };
}

it("rejects a Worker name outside the Cloudflare rules", async () => {
  const { context } = await fixture({ name: "My Worker" });
  await expect(createCloudflareRemote(context)).rejects.toThrow(
    "Use a Worker name of up to 53 lowercase letters, digits or hyphens."
  );
});

it("rejects a name that is already a saved remote", async () => {
  const { context, directory } = await fixture();
  await mkdir(directory, { recursive: true });
  await writeFile(
    join(directory, "jobs.json"),
    JSON.stringify({ version: 1, provider: "railway", host: "https://railway.test" })
  );
  await expect(createCloudflareRemote(context)).rejects.toThrow(
    'Remote "jobs" already exists. Choose another --name or use the saved remote.'
  );
});

it("refuses to reuse a scaffold linked to another Worker or account", async () => {
  const { context } = await fixture({ saved: settings, name: "other" });
  await expect(createCloudflareRemote(context)).rejects.toThrow(
    "The existing Cloudflare scaffold is linked to another Worker or account. Run remote connect for the other destination."
  );
  const { context: anotherAccount } = await fixture({
    saved: { ...settings, accountId: "different-account" },
    account: "account",
  });
  await expect(createCloudflareRemote(anotherAccount)).rejects.toThrow(
    "The existing Cloudflare scaffold is linked to another Worker or account."
  );
});

it.each(["cloudflare.config.ts", "wrangler.jsonc", "wrangler.json", "wrangler.toml"])(
  "refuses to overwrite unmanaged %s",
  async (file) => {
    const { context } = await fixture({ files: { [file]: "{}" } });
    await expect(createCloudflareRemote(context)).rejects.toThrow(
      `Existing ${file} found. Deploy it normally and use remote connect to attach it.`
    );
  }
);

it("requires the managed configuration when resuming", async () => {
  const { context } = await fixture({ saved: settings });
  await expect(createCloudflareRemote(context)).rejects.toThrow(
    "Restore cloudflare.config.ts for this managed project before resuming setup."
  );
});

it("requires a supported Node.js and cloudflared", async () => {
  const unsupported = await fixture({ fake: { node: "v20.19.0" } });
  await expect(createCloudflareRemote(unsupported.context)).rejects.toThrow(
    "Cloudflare deployment requires Node.js 22.23+, 24.22+, or 26.12+."
  );
  const missing = await fixture({ fake: { cloudflared: null } });
  await expect(createCloudflareRemote(missing.context)).rejects.toThrow(
    "Install cloudflared to sign in to the new Studio, then rerun remote create."
  );
});

it("requires Cloudflare Zero Trust with a valid team domain", async () => {
  const { context } = await fixture({ fake: { team: { auth_domain: "example.com" } } });
  await expect(createCloudflareRemote(context)).rejects.toThrow(
    "Enable Cloudflare Zero Trust for this account, then rerun remote create."
  );
});

it("refuses an existing Worker when no scaffold is saved", async () => {
  const { context } = await fixture({ fake: { workers: [worker] } });
  await expect(createCloudflareRemote(context)).rejects.toThrow(
    "A Worker with that name already exists in this account. Use remote connect or choose another name."
  );
});

it("refuses to redeploy a Worker without Tubeless Durable Object classes", async () => {
  const { context } = await fixture({
    saved: settings,
    config: true,
    fake: { workers: [worker], namespaces: [] },
  });
  await expect(createCloudflareRemote(context)).rejects.toThrow(
    "The existing Worker lacks the Tubeless Durable Object classes. Refusing to redeploy it."
  );
});

it("rejects an Access application that is missing or points elsewhere", async () => {
  for (const applications of [
    [application, { ...application }],
    [{ ...application, destinations: [{ type: "worker", worker_id: "other" }] }],
    [{ ...application, destinations: undefined }],
  ]) {
    const { context } = await fixture({
      saved: settings,
      config: true,
      fake: { workers: [worker], applications },
    });
    await expect(createCloudflareRemote(context)).rejects.toThrow(
      'Access application "Tubeless jobs" is ambiguous or points to another Worker.'
    );
  }
});

it("rejects an Access application without an audience", async () => {
  const { context } = await fixture({
    saved: settings,
    config: true,
    fake: { workers: [worker], applications: [{ ...application, aud: undefined }] },
  });
  await expect(createCloudflareRemote(context)).rejects.toThrow(
    "Cloudflare did not return an Access audience."
  );
});

it("rejects an invalid Access email before asking for confirmation", async () => {
  const ask = vi.fn(async () => "y");
  const { context } = await fixture({
    saved: settings,
    config: true,
    email: "not-an-email",
    ask,
    fake: { workers: [worker], applications: [] },
  });
  await expect(createCloudflareRemote(context)).rejects.toThrow(
    "Pass one valid Access email address."
  );
  expect(ask).not.toHaveBeenCalled();
});

it("reports a declined confirmation", async () => {
  const { context } = await fixture({
    saved: settings,
    config: true,
    email: "user@example.test",
    ask: async () => "n",
    fake: { workers: [worker], applications: [] },
  });
  await expect(createCloudflareRemote(context)).rejects.toThrow("Remote creation cancelled.");
});

it("reports a missing deployed Worker so setup can resume", async () => {
  const { context } = await fixture({
    email: "user@example.test",
    yes: true,
    project: "jobs.mjs",
    fake: { workers: [], workersAfterDeploy: [] },
  });
  await expect(createCloudflareRemote(context)).rejects.toThrow(
    "Cloudflare did not return the deployed Worker. Rerun remote create to resume."
  );
});

it("reports an invalid generated settings file", async () => {
  const { context } = await fixture({
    files: { [CLOUDFLARE_REMOTE_SETTINGS]: JSON.stringify({ name: 1 }) },
  });
  await expect(createCloudflareRemote(context)).rejects.toThrow(
    "The generated Cloudflare remote settings file is invalid."
  );
});

it("requires project initialization to succeed", async () => {
  vi.mocked(init.initProject).mockResolvedValue(1);
  const { context } = await fixture({ email: "user@example.test", yes: true });
  await expect(createCloudflareRemote(context)).rejects.toThrow(
    "Could not initialize a Tubeless project."
  );
});

it("requires project scaffolding to succeed", async () => {
  vi.mocked(init.initDeployment).mockResolvedValue(1);
  const { context } = await fixture({
    email: "user@example.test",
    yes: true,
    project: "jobs.mjs",
  });
  await expect(createCloudflareRemote(context)).rejects.toThrow(
    "Could not scaffold the Cloudflare remote."
  );
});

it("rejects a Worker list entry without an ID", async () => {
  const { context } = await fixture({ fake: { workers: [{ name: "jobs" }] } });
  await expect(createCloudflareRemote(context)).rejects.toThrow(
    "Cloudflare returned a Worker without an ID."
  );
});

it("creates the Access application for a deployed Worker without one", async () => {
  const { context, execute, cwd } = await fixture({
    saved: { ...settings, audience: "stale-audience" },
    config: true,
    email: "user@example.test",
    yes: true,
    fake: { workers: [worker], applications: [] },
  });
  await expect(createCloudflareRemote(context)).resolves.toMatchObject({
    displayName: "jobs",
    studio: "https://jobs.test",
  });
  const create = vi
    .mocked(execute)
    .mock.calls.map(([call]) => call)
    .find((call) => call.args.includes("create"));
  const body = JSON.parse(create?.args[create.args.indexOf("--body") + 1] ?? "{}");
  expect(body).toMatchObject({
    name: "Tubeless jobs",
    destinations: [{ type: "worker", worker_id: "worker-id" }],
    policies: [{ include: [{ email: { email: "user@example.test" } }] }],
  });
  expect(JSON.parse(await readFile(join(cwd, CLOUDFLARE_REMOTE_SETTINGS), "utf8"))).toEqual(
    settings
  );
});

it("leaves an unchanged settings file untouched", async () => {
  const { context, cwd } = await fixture({
    saved: settings,
    config: true,
    yes: true,
    fake: { workers: [worker], applications: [application] },
  });
  const path = join(cwd, CLOUDFLARE_REMOTE_SETTINGS);
  const before = await readFile(path, "utf8");
  await expect(createCloudflareRemote(context)).resolves.toMatchObject({ displayName: "jobs" });
  expect(await readFile(path, "utf8")).toBe(before);
});

it("writes settings when the verified audience changes", async () => {
  const { context, cwd } = await fixture({
    saved: { ...settings, audience: "stale-audience" },
    config: true,
    yes: true,
    fake: { workers: [worker], applications: [application] },
  });
  await expect(createCloudflareRemote(context)).resolves.toMatchObject({
    displayName: "jobs",
    studio: "https://jobs.test",
  });
  expect(JSON.parse(await readFile(join(cwd, CLOUDFLARE_REMOTE_SETTINGS), "utf8"))).toEqual(
    settings
  );
});
