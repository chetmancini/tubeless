import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  defaultRemoteName,
  readRemote,
  remoteDirectory,
  remoteName,
  remoteNames,
  saveRemote,
  selectRemote,
} from "./profiles.js";

const roots: string[] = [];
async function tempDirectory(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "tubeless-remote-profiles-"));
  roots.push(root);
  return root;
}
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("remote names", () => {
  it("derives a stable slug and falls back for empty or unnamed values", () => {
    expect(defaultRemoteName("  My Project! ")).toBe("my-project");
    expect(defaultRemoteName("---")).toBe("remote");
    expect(defaultRemoteName("é")).toBe("remote");
    expect(defaultRemoteName("x".repeat(100))).toBe("x".repeat(63));
    expect(defaultRemoteName(`${"a".repeat(62)}!`)).toBe("a".repeat(62));
  });

  it.each(["jobs", "jobs-2", "a", "a_b", "0", "a".repeat(63)])("accepts the name %s", (value) => {
    expect(remoteName(value)).toBe(value);
  });

  it.each(["", "Jobs", "-jobs", "_jobs", "jobs.", "jobs/other", "a".repeat(64)])(
    "rejects the name %s",
    (value) => {
      expect(() => remoteName(value)).toThrow(
        "Use 1–63 lowercase letters, digits, hyphens or underscores for a remote name."
      );
    }
  );

  it("keeps an absolute XDG config home and otherwise falls back to the home directory", () => {
    expect(remoteDirectory({ XDG_CONFIG_HOME: "/custom/config" })).toBe(
      join("/custom/config", "tubeless", "remotes")
    );
    expect(remoteDirectory({ XDG_CONFIG_HOME: "relative/config" })).toBe(
      join(homedir(), ".config", "tubeless", "remotes")
    );
    expect(remoteDirectory({})).toBe(join(homedir(), ".config", "tubeless", "remotes"));
  });
});

describe("readRemote", () => {
  it("reports an unconfigured remote", async () => {
    await expect(readRemote(await tempDirectory(), "missing")).rejects.toThrow(
      'Remote "missing" is not configured. Run tubeless remote connect.'
    );
  });

  it("wraps unreadable or malformed files", async () => {
    const root = await tempDirectory();
    await writeFile(join(root, "jobs.json"), "{");
    await expect(readRemote(root, "jobs")).rejects.toThrow(`Could not read remote "jobs" from`);
  });

  it("rejects unknown versions and invalid shapes", async () => {
    const root = await tempDirectory();
    await writeFile(join(root, "jobs.json"), JSON.stringify({ version: 2, provider: "railway" }));
    await expect(readRemote(root, "jobs")).rejects.toThrow(
      `Invalid remote configuration in ${join(root, "jobs.json")}.`
    );
    await writeFile(
      join(root, "jobs.json"),
      JSON.stringify({ version: 1, provider: "cloudflare", host: "https://jobs.test" })
    );
    await expect(readRemote(root, "jobs")).rejects.toThrow("Invalid remote configuration");
    await writeFile(
      join(root, "jobs.json"),
      JSON.stringify({ version: 1, provider: "tubeless-cloud", host: "https://jobs.test" })
    );
    await expect(readRemote(root, "jobs")).rejects.toThrow("Invalid remote configuration");
  });

  it("rejects hosts that would smuggle credentials, paths, or plaintext", async () => {
    const root = await tempDirectory();
    for (const host of [
      "https://user:secret@jobs.test",
      "https://jobs.test/path",
      "http://jobs.test",
      "not a url",
    ]) {
      await writeFile(
        join(root, "jobs.json"),
        JSON.stringify({ version: 1, provider: "railway", host })
      );
      await expect(readRemote(root, "jobs")).rejects.toThrow("Saved remote host");
    }
  });

  it("returns the saved destination for every provider", async () => {
    const root = await tempDirectory();
    const saved = async (value: Record<string, unknown>) => {
      await writeFile(join(root, "jobs.json"), JSON.stringify({ version: 1, ...value }));
      return readRemote(root, "jobs");
    };
    expect(
      await saved({ provider: "railway", host: "https://railway.test", extra: { ignored: true } })
    ).toEqual({ provider: "railway", host: "https://railway.test" });
    expect(
      await saved({
        provider: "tubeless-cloud",
        host: "https://cloud.test",
        workspaceId: "workspace",
      })
    ).toEqual({ provider: "tubeless-cloud", host: "https://cloud.test", workspaceId: "workspace" });
    expect(
      await saved({
        provider: "cloudflare",
        host: "http://localhost:8787/",
        projectId: "jobs",
        access: "service",
      })
    ).toEqual({
      provider: "cloudflare",
      host: "http://localhost:8787",
      projectId: "jobs",
      access: "service",
    });
    expect(
      await saved({ provider: "cloudflare", host: "https://jobs.test", access: "user" })
    ).toEqual({ provider: "cloudflare", host: "https://jobs.test", access: "user" });
  });
});

describe("remoteNames", () => {
  it("returns an empty list for a missing directory", async () => {
    expect(await remoteNames(join(await tempDirectory(), "missing"))).toEqual([]);
  });

  it("lists only valid names in sorted order", async () => {
    const root = await tempDirectory();
    for (const file of ["b.json", "a.json", "Bad.json", ".hidden.json", "notes.txt"])
      await writeFile(join(root, file), "{}");
    await mkdir(join(root, "directory.json"));
    expect(await remoteNames(root)).toEqual(["a", "b"]);
  });

  it("reports a directory it cannot read instead of treating it as empty", async () => {
    const path = join(await tempDirectory(), "remotes");
    await writeFile(path, "");
    await expect(remoteNames(path)).rejects.toMatchObject({ code: "ENOTDIR" });
  });
});

describe("saveRemote", () => {
  it("writes a private, versioned file atomically", async () => {
    const root = await tempDirectory();
    const directory = join(root, "remotes");
    await saveRemote(directory, "jobs", {
      provider: "cloudflare",
      host: "https://jobs.test",
      projectId: "jobs",
      access: "service",
    });
    expect(await readdir(directory)).toEqual(["jobs.json"]);
    expect((await stat(directory)).mode & 0o777).toBe(0o700);
    expect((await stat(join(directory, "jobs.json"))).mode & 0o777).toBe(0o600);
    expect(JSON.parse(await readFile(join(directory, "jobs.json"), "utf8"))).toEqual({
      version: 1,
      provider: "cloudflare",
      host: "https://jobs.test",
      projectId: "jobs",
      access: "service",
    });
  });

  it.each([
    { provider: "railway", host: "https://railway.test" },
    { provider: "cloudflare", host: "https://jobs.test", access: "user" },
    { provider: "cloudflare", host: "https://jobs.test", access: "user", projectId: "jobs" },
  ] as const)("treats an identical save as idempotent: %j", async (remote) => {
    const directory = join(await tempDirectory(), "remotes");
    await saveRemote(directory, "jobs", remote);
    const before = await readFile(join(directory, "jobs.json"), "utf8");
    await expect(saveRemote(directory, "jobs", remote)).resolves.toBeUndefined();
    expect(await readFile(join(directory, "jobs.json"), "utf8")).toBe(before);
    expect(await readdir(directory)).toEqual(["jobs.json"]);
  });

  it("refuses to replace a different destination and removes its temporary file", async () => {
    const directory = join(await tempDirectory(), "remotes");
    await saveRemote(directory, "jobs", {
      provider: "cloudflare",
      host: "https://jobs.test",
      access: "user",
    });
    await expect(
      saveRemote(directory, "jobs", {
        provider: "cloudflare",
        host: "https://jobs.test",
        access: "service",
      })
    ).rejects.toThrow(
      'Remote "jobs" already exists. Choose another --name or run tubeless remote remove jobs'
    );
    expect(await readdir(directory)).toEqual(["jobs.json"]);
  });

  it("reports a corrupt existing remote instead of replacing it", async () => {
    const directory = join(await tempDirectory(), "remotes");
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, "jobs.json"), "{");
    await expect(
      saveRemote(directory, "jobs", { provider: "railway", host: "https://railway.test" })
    ).rejects.toThrow('Could not read remote "jobs"');
    expect(await readdir(directory)).toEqual(["jobs.json"]);
  });

  it("validates the name before creating the directory", async () => {
    const root = await tempDirectory();
    const directory = join(root, "remotes");
    await expect(
      saveRemote(directory, "Jobs", { provider: "railway", host: "https://railway.test" })
    ).rejects.toThrow("Use 1–63 lowercase letters");
    expect(await readdir(root)).toEqual([]);
  });
});

describe("selectRemote", () => {
  it("selects the only saved remote without a name", async () => {
    const root = await tempDirectory();
    await saveRemote(root, "jobs", { provider: "railway", host: "https://railway.test" });
    expect(await selectRemote(root)).toEqual({
      provider: "railway",
      host: "https://railway.test",
    });
  });

  it("selects a named remote", async () => {
    const root = await tempDirectory();
    await saveRemote(root, "jobs", { provider: "railway", host: "https://railway.test" });
    expect(await selectRemote(root, "jobs")).toEqual({
      provider: "railway",
      host: "https://railway.test",
    });
  });

  it("requires a choice when several remotes are saved", async () => {
    const root = await tempDirectory();
    await saveRemote(root, "jobs", { provider: "railway", host: "https://railway.test" });
    await saveRemote(root, "other", { provider: "railway", host: "https://other.test" });
    await expect(selectRemote(root)).rejects.toThrow(
      "Choose a saved remote with --remote <name>: jobs, other."
    );
  });

  it("explains how to configure the first remote", async () => {
    await expect(selectRemote(await tempDirectory())).rejects.toThrow(
      "Pass --host <origin> or set up a named remote with tubeless remote connect."
    );
  });
});
