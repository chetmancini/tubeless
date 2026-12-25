import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { ProjectDefinition } from "railway/iac";
import { afterEach, describe, expect, it } from "vitest";
import { runInit } from "./workbench-init.js";
import {
  CLOUDFLARE_DEV_DEPENDENCIES,
  CLOUDFLARE_NODE_REQUIREMENT,
  cloudflareScaffold,
  supportsCloudflareNode,
} from "./workbench-init-cloudflare.js";
import { projectScaffold } from "./workbench-init-project.js";
import { RAILWAY_BUN_VERSION, RAILWAY_IAC_VERSION, railwayScaffold } from "./railway/scaffold.js";
import { execFileAsync } from "./workbench.test-support.js";

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));

const coreUrl = pathToFileURL(resolve("dist/core/pipeline.js")).href;
const projectUrl = pathToFileURL(resolve("dist/project/project.js")).href;

function projectSource(withSchema: boolean, exportClause = "export default"): string {
  return `
    import { createSteps, definePipeline } from ${JSON.stringify(coreUrl)};
    import { defineProject } from ${JSON.stringify(projectUrl)};
    const schema = { "~standard": { vendor: "t", version: 1, validate: (value) => ({ value }),
      jsonSchema: { input: () => ({ type: "object", properties: {} }) } } };
    const { step } = ${withSchema ? "createSteps(schema)" : "createSteps()"};
    const only = step("only", { run: () => 1 });
    ${exportClause} defineProject("init-test", [definePipeline({ id: "only", steps: [only], finalize: only })]);
  `;
}

function workspace(source: string | null = projectSource(true)) {
  const cwd = mkdtempSync(join(tmpdir(), "My App_"));
  roots.push(cwd);
  if (source !== null) writeFileSync(join(cwd, "tubeless.project.mjs"), source);
  const out: string[] = [];
  const err: string[] = [];
  const io = {
    cwd,
    stdout: { write: (chunk: string) => void out.push(chunk) },
    stderr: { write: (chunk: string) => void err.push(chunk) },
  };
  return { cwd, out, err, io };
}
const init = (io: ReturnType<typeof workspace>["io"], target = "cloudflare") =>
  runInit([target, "--project", "tubeless.project.mjs"], io);

describe("tubeless init", () => {
  it("scaffolds a Railway project that the prescribed SDK can evaluate", async () => {
    const { cwd, io, out } = workspace();
    writeFileSync(join(cwd, "Dockerfile"), "# application Dockerfile");
    mkdirSync(join(cwd, "config"));
    writeFileSync(join(cwd, "config/railway catalog.mjs"), projectSource(true));
    expect(await runInit(["railway", "-p", "config/railway catalog.mjs"], io)).toBe(0);
    expect(readFileSync(join(cwd, "Dockerfile"), "utf8")).toBe("# application Dockerfile");
    expect(readFileSync(join(cwd, "railway/Dockerfile"), "utf8")).toContain(
      'CMD ["bun","./node_modules/.bin/tubeless","ui","--railway","./config/railway catalog.mjs"]'
    );
    expect(existsSync(join(cwd, "railway/Dockerfile.dockerignore"))).toBe(true);
    symlinkSync(resolve("node_modules"), join(cwd, "node_modules"), "junction");
    const { stdout } = await execFileAsync(
      process.execPath,
      [
        "--input-type=module",
        "--eval",
        `import { createRailwayContext, project } from "railway/iac";
         import configure from "./railway/railway.ts";
         console.log(JSON.stringify(await configure(createRailwayContext(), project)));`,
      ],
      { cwd }
    );
    const definition = JSON.parse(stdout) as ProjectDefinition;
    const bucketReference = (output: string) => ({
      type: "reference",
      resource: "bucket.studio-artifacts",
      output,
    });
    expect(definition).toMatchObject({
      name: "tubeless-studio",
      resources: [
        {
          type: "service",
          name: "tubeless-studio",
          deploy: { healthcheckPath: "/healthz" },
          volumeAttachments: {
            "studio-history": { volume: "volume.studio-history", mountPath: "/data" },
          },
          variables: {
            PORT: { type: "literal", value: "8080" },
            RAILWAY_DOCKERFILE_PATH: { type: "literal", value: "railway/Dockerfile" },
            TUBELESS_STUDIO_PASSWORD: { type: "preserve" },
            TUBELESS_BUCKET: bucketReference("BUCKET"),
            TUBELESS_S3_ENDPOINT: bucketReference("ENDPOINT"),
            TUBELESS_S3_REGION: bucketReference("REGION"),
            TUBELESS_S3_ACCESS_KEY_ID: bucketReference("ACCESS_KEY_ID"),
            TUBELESS_S3_SECRET_ACCESS_KEY: bucketReference("SECRET_ACCESS_KEY"),
          },
        },
        { type: "volume", name: "studio-history" },
        { type: "bucket", name: "studio-artifacts" },
      ],
    });
    expect(out.join("")).toContain("/docs/deploy-railway");
    expect(await init(io, "railway")).toBe(1);
  });

  it("writes the Cloudflare files and next steps", async () => {
    const { cwd, io, out } = workspace();
    expect(await init(io)).toBe(0);
    const worker = readFileSync(join(cwd, "cloudflare/worker.ts"), "utf8");
    expect(worker).toContain('import project from "../tubeless.project.mjs";');
    expect(worker).toContain('import { createCloudflareApp } from "tubeless/cloudflare";');
    const config = readFileSync(join(cwd, "cloudflare.config.ts"), "utf8");
    expect(config).toMatch(/name: "my-app-[a-z0-9-]+"/);
    expect(config).toContain('storage: "sqlite"');
    // cf build and cf deploy delegate to Vite and refuse a project without the Cloudflare plugin.
    const vite = readFileSync(join(cwd, "vite.config.ts"), "utf8");
    expect(vite).toContain('import { cloudflare } from "@cloudflare/vite-plugin";');
    expect(vite).toContain("plugins: [cloudflare()]");
    const steps = out.join("");
    const installCommand = `bun add tubeless && bun add -d --exact ${Object.entries(
      CLOUDFLARE_DEV_DEPENDENCIES
    )
      .map(([name, version]) => `${name}@${version}`)
      .join(" ")}`;
    expect(steps).toContain(installCommand);
    expect(readFileSync("docs/deploy-cloudflare.md", "utf8")).toContain(installCommand);
    // Package managers save ^ranges by default; the verified beta toolchain must stay exact.
    expect(steps).toContain("bun add -d --exact ");
    // cf dev and cf build write generated types and Build Output there.
    expect(steps).toContain(
      "grep -qxF '.cloudflare/' .gitignore 2>/dev/null || printf '\\n.cloudflare/\\n' >> .gitignore"
    );
    expect(steps).toContain(CLOUDFLARE_NODE_REQUIREMENT);
    expect(readFileSync("docs/deploy-cloudflare.md", "utf8")).toContain(
      CLOUDFLARE_NODE_REQUIREMENT
    );
    expect(steps).toContain("npx cf deploy");
  });

  it("imports a project selected from a named export", async () => {
    const { cwd, io } = workspace(projectSource(true, "export const initProject ="));
    expect(await init(io)).toBe(0);
    const worker = readFileSync(join(cwd, "cloudflare/worker.ts"), "utf8");
    expect(worker).toContain('import { initProject as project } from "../tubeless.project.mjs";');
    expect(worker).toContain("deploymentId: TUBELESS_VERSION.id");
  });

  it("imports a named export called project without an alias", async () => {
    const { cwd, io } = workspace(projectSource(true, "export const project ="));
    expect(await init(io)).toBe(0);
    expect(readFileSync(join(cwd, "cloudflare/worker.ts"), "utf8")).toContain(
      'import { project } from "../tubeless.project.mjs";'
    );
  });

  it("refuses a project export that is not an identifier before writing", async () => {
    const { cwd, io, err } = workspace(
      projectSource(true, "const named =") + '\nexport { named as "init-project" };\n'
    );
    expect(await init(io)).not.toBe(0);
    expect(err.join("")).toContain('"init-project"');
    expect(existsSync(join(cwd, "cloudflare/worker.ts"))).toBe(false);
    expect(existsSync(join(cwd, "cloudflare.config.ts"))).toBe(false);
  });

  it("never overwrites existing files", async () => {
    const { cwd, io, err } = workspace();
    writeFileSync(join(cwd, "cloudflare.config.ts"), "keep");
    expect(await init(io)).not.toBe(0);
    expect(readFileSync(join(cwd, "cloudflare.config.ts"), "utf8")).toBe("keep");
    expect(existsSync(join(cwd, "cloudflare/worker.ts"))).toBe(false);
    expect(existsSync(join(cwd, "vite.config.ts"))).toBe(false);
    expect(err.join("")).toContain("cloudflare.config.ts");
  });

  it("treats an existing vite.config.ts as a conflict", async () => {
    const { cwd, io, err } = workspace();
    writeFileSync(join(cwd, "vite.config.ts"), "keep");
    expect(await init(io)).not.toBe(0);
    expect(readFileSync(join(cwd, "vite.config.ts"), "utf8")).toBe("keep");
    expect(existsSync(join(cwd, "cloudflare/worker.ts"))).toBe(false);
    expect(existsSync(join(cwd, "cloudflare.config.ts"))).toBe(false);
    expect(err.join("")).toContain("Refusing to overwrite existing files: vite.config.ts");
  });

  it.each([
    "vite.config.js",
    "vite.config.mjs",
    "vite.config.cjs",
    "vite.config.mts",
    "vite.config.cts",
  ])("refuses to add a competing Vite config next to %s", async (name) => {
    const { cwd, io, err } = workspace();
    writeFileSync(join(cwd, name), "keep");
    expect(await init(io)).not.toBe(0);
    expect(readFileSync(join(cwd, name), "utf8")).toBe("keep");
    expect(existsSync(join(cwd, "vite.config.ts"))).toBe(false);
    expect(existsSync(join(cwd, "cloudflare.config.ts"))).toBe(false);
    expect(err.join("")).toContain(`${name} already exists. Vite loads only one config file`);
  });

  it("validates the project before writing anything", async () => {
    const schemaless = workspace(projectSource(false));
    expect(await init(schemaless.io)).not.toBe(0);
    expect(schemaless.err.join("")).toMatch(/Standard JSON Schema/);
    expect(existsSync(join(schemaless.cwd, "cloudflare.config.ts"))).toBe(false);
    const missing = workspace(null);
    expect(await init(missing.io)).not.toBe(0);
  });

  it("rejects unknown targets", async () => {
    const { io, err } = workspace();
    expect(await init(io, "aws")).not.toBe(0);
    expect(err.join("")).toContain("Available: project, cloudflare");
  });

  it("keeps the checked-in example identical to the scaffold output", () => {
    const root = resolve("examples/cloudflare");
    const files = cloudflareScaffold.files({
      cwd: root,
      projectFile: join(root, "tubeless.project.ts"),
      projectExport: "default",
    });
    expect(files.map((file) => file.path)).toEqual([
      "cloudflare/worker.ts",
      "cloudflare.config.ts",
      "vite.config.ts",
    ]);
    for (const file of files) {
      expect(readFileSync(join(root, file.path), "utf8"), file.path).toBe(file.contents);
    }
  });

  it("reports write failures without a stack trace and lists what was created", async () => {
    const { cwd, io, err } = workspace();
    // A file where the cloudflare/ directory belongs makes the worker.ts target unwritable (ENOTDIR).
    writeFileSync(join(cwd, "cloudflare"), "not a directory");
    expect(await init(io)).not.toBe(0);
    expect(err.join("")).toContain("cloudflare/worker.ts");
    expect(err.join("")).not.toMatch(/\n\s+at /);
    expect(existsSync(join(cwd, "cloudflare.config.ts"))).toBe(false);
  });

  it("rejects a dangling symlink before writing any scaffold files", async () => {
    const { cwd, io, err } = workspace();
    symlinkSync(join(cwd, "nowhere"), join(cwd, "cloudflare.config.ts"));
    expect(await init(io)).not.toBe(0);
    expect(err.join("")).toContain("Refusing to overwrite existing files: cloudflare.config.ts");
    expect(existsSync(join(cwd, "cloudflare/worker.ts"))).toBe(false);
  });

  it("pins the Cloudflare scaffold to the toolchain this repository tests", () => {
    const { devDependencies } = JSON.parse(readFileSync("package.json", "utf8")) as {
      devDependencies: Record<string, string>;
    };
    for (const [name, version] of Object.entries(CLOUDFLARE_DEV_DEPENDENCIES))
      expect({ name, version }).toEqual({ name, version: devDependencies[name] });
  });

  it("pins the Railway scaffold to the toolchain this repository tests", () => {
    const { devDependencies, engines, packageManager } = JSON.parse(
      readFileSync("package.json", "utf8")
    ) as {
      devDependencies: Record<string, string>;
      engines: Record<string, string>;
      packageManager: string;
    };
    expect(RAILWAY_IAC_VERSION).toBe(devDependencies.railway);
    expect(RAILWAY_BUN_VERSION).toBe(engines.bun.replace(/^>=/, ""));
    expect(packageManager).toBe(`bun@${RAILWAY_BUN_VERSION}`);

    const dockerfile = railwayScaffold
      .files({ cwd: "/app", projectFile: "/app/tubeless.project.mjs", projectExport: "default" })
      .find((file) => file.path === "railway/Dockerfile");
    expect(dockerfile?.contents ?? "").toContain(`FROM oven/bun:${RAILWAY_BUN_VERSION}`);
    expect(railwayScaffold.nextSteps.join("\n")).toContain(`railway@${RAILWAY_IAC_VERSION}`);
  });

  it("checks the Node versions supported by the pinned cf release", () => {
    const { engines } = JSON.parse(readFileSync("node_modules/cf/package.json", "utf8")) as {
      engines: { node: string };
    };
    expect(engines.node).toBe(">=22.19.0");
    expect(supportsCloudflareNode("v22.18.99")).toBe(false);
    expect(supportsCloudflareNode("v21.99.99")).toBe(false);
    expect(supportsCloudflareNode("v22.19.0")).toBe(true);
    expect(supportsCloudflareNode("v23.0.0")).toBe(true);
    expect(supportsCloudflareNode("v24.0.0")).toBe(true);
    expect(supportsCloudflareNode("v26.0.0")).toBe(true);
    expect(supportsCloudflareNode("v22.19")).toBe(false);
    expect(supportsCloudflareNode("")).toBe(false);
  });

  it("tests the Cloudflare target on the Miniflare the pinned cf uses", () => {
    const { devDependencies } = JSON.parse(readFileSync("package.json", "utf8")) as {
      devDependencies: Record<string, string>;
    };
    const { dependencies } = JSON.parse(readFileSync("node_modules/cf/package.json", "utf8")) as {
      dependencies: Record<string, string>;
    };
    const { version } = JSON.parse(readFileSync("node_modules/miniflare/package.json", "utf8")) as {
      version: string;
    };
    expect(dependencies.miniflare).toEqual(expect.any(String));
    expect(devDependencies.miniflare).toMatch(/^\d+\.\d+\.\d+/);
    expect(version).toBe(devDependencies.miniflare);
    expect(existsSync("node_modules/cf/node_modules/miniflare")).toBe(false);
  });
});

describe("tubeless init project", () => {
  const cli = (cwd: string, ...args: string[]) =>
    execFileAsync("bun", [resolve("dist/workbench/workbench-bin.js"), ...args], { cwd });

  it("defaults to a project that lists, runs and deploys without a hand-written file", async () => {
    const { cwd, io, out } = workspace(null);
    expect(await runInit([], io)).toBe(0);
    expect(out.join("")).toContain("Created tubeless.project.ts\nCreated pipelines/import.ts\n");
    for (const step of projectScaffold.nextSteps) expect(out.join("")).toContain(step);

    // Resolve the scaffold's package imports to this build, as an installed package would.
    mkdirSync(join(cwd, "node_modules"));
    symlinkSync(resolve("."), join(cwd, "node_modules", "tubeless"), "dir");
    const { stdout } = await cli(
      cwd,
      "run",
      "--json",
      "import",
      "--",
      "--lines",
      " Alpha ",
      "--lines",
      "",
      "--lines",
      "Beta"
    );
    expect(JSON.parse(stdout)).toMatchObject({ status: "completed", value: ["alpha", "beta"] });
    await cli(cwd, "init", "cloudflare");
    expect(readFileSync(join(cwd, "cloudflare/worker.ts"), "utf8")).toContain(
      'import project from "../tubeless.project.ts";'
    );
  });

  it("accepts the explicit target and never overwrites", async () => {
    const { cwd, io, err } = workspace(null);
    writeFileSync(join(cwd, "tubeless.project.ts"), "keep");
    expect(await runInit(["project"], io)).toBe(1);
    expect(err.join("")).toContain("Refusing to overwrite existing files: tubeless.project.ts");
    expect(readFileSync(join(cwd, "tubeless.project.ts"), "utf8")).toBe("keep");
    expect(existsSync(join(cwd, "pipelines/import.ts"))).toBe(false);
  });

  it.each([
    [["--project", "jobs.ts"], "--project is not supported by init project."],
    [["project", "--project", "jobs.ts"], "--project is not supported by init project."],
    [["project", "cloudflare"], "Pass at most one target."],
  ])("rejects %j before writing", async (argv, message) => {
    const { cwd, io, err } = workspace(null);
    expect(await runInit(argv, io)).toBe(1);
    expect(err.join("")).toContain(message);
    expect(existsSync(join(cwd, "tubeless.project.ts"))).toBe(false);
  });

  it("keeps the checked-in starter identical to the scaffold output", () => {
    const root = resolve("examples/starter");
    const files = projectScaffold.files();
    expect(files.map((file) => file.path)).toEqual(["tubeless.project.ts", "pipelines/import.ts"]);
    for (const file of files) {
      expect(readFileSync(join(root, file.path), "utf8"), file.path).toBe(file.contents);
    }
  });
});

describe("cloudflare scaffold naming and imports", () => {
  const generate = (base: string, projectFile?: string) => {
    const cwd = join(tmpdir(), base);
    const files = cloudflareScaffold.files({
      cwd,
      projectFile: projectFile ?? join(cwd, "tubeless.project.ts"),
      projectExport: "default",
    });
    const config = files.find((file) => file.path === "cloudflare.config.ts")!.contents;
    return {
      worker: /name: "([^"]*)"/.exec(config)![1],
      bucket: /bindings\.r2\(\{ name: "([^"]*)" \}\)/.exec(config)![1],
    };
  };

  it("keeps worker and bucket names within Cloudflare limits for long names", () => {
    const { worker, bucket } = generate("a".repeat(100));
    expect(worker.length).toBeLessThanOrEqual(53);
    expect(bucket.length).toBeLessThanOrEqual(63);
    expect(bucket).toMatch(/^[a-z0-9][a-z0-9-]*[a-z0-9]$/);
    expect(bucket).not.toContain("--");
  });

  it("does not leave a trailing dash when the cut lands on a separator", () => {
    const { worker, bucket } = generate(`${"a".repeat(52)} tail`);
    expect(worker).toBe("a".repeat(52));
    expect(bucket).toBe(`${"a".repeat(52)}-artifacts`);
    expect(bucket.length).toBeLessThanOrEqual(63);
  });

  it("falls back to tubeless for names without letters or digits", () => {
    expect(generate("!!!").worker).toBe("tubeless");
    expect(generate("!!!").bucket).toBe("tubeless-artifacts");
  });

  it("allows digit-leading names", () => {
    expect(generate("2024 Reports").worker).toBe("2024-reports");
    expect(generate("2024 Reports").bucket).toBe("2024-reports-artifacts");
  });

  const workerImportFor = (projectFile: string) => {
    const cwd = join(tmpdir(), "app");
    const files = cloudflareScaffold.files({
      cwd,
      projectFile: join(cwd, projectFile),
      projectExport: "default",
    });
    return files[0].contents;
  };

  it("imports a project file from a subdirectory", () => {
    expect(workerImportFor("src/tubeless.project.ts")).toContain(
      'import project from "../src/tubeless.project.ts";'
    );
  });

  it("imports a project file from a parent directory", () => {
    expect(workerImportFor("../tubeless.project.ts")).toContain(
      'import project from "../../tubeless.project.ts";'
    );
  });

  it("prefixes dot-directories beside the worker with ./", () => {
    expect(workerImportFor("cloudflare/.hidden/tubeless.project.ts")).toContain(
      'import project from "./.hidden/tubeless.project.ts";'
    );
  });

  it("escapes the project specifier", () => {
    expect(workerImportFor('we"ird/tubeless.project.ts')).toContain(
      'import project from "../we\\"ird/tubeless.project.ts";'
    );
  });
});
