import { randomUUID } from "node:crypto";
import { chmod, cp, mkdir, readdir, rename, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { PipelineRunStatus } from "../../core/pipeline.js";
import { isJsonObject } from "../../utilities/canonical-json.js";
import type { CheckProcessOutcome } from "../../utilities/check-report.js";
import type { ReproductionManifest } from "../../utilities/reproduction-manifest.js";
import { captureCheckProcess, runCheckProcess } from "../process.js";
import { prepareReproductionPlan, withReproductionWorkspace } from "./source.js";

const PLATFORM = "linux/amd64";
const ENGINE_TIMEOUT_MS = 30_000;
const CONTAINER_INPUT = "/tubeless-input";
const IMAGE_REPOSITORY = /^[a-z0-9][a-z0-9._-]*(?::[0-9]+)?(?:\/[a-z0-9][a-z0-9._-]*)*$/;
const PROXY_ENV = ["http_proxy", "https_proxy", "ftp_proxy", "all_proxy", "no_proxy"].flatMap(
  (key) => ["--env", `${key}=`, "--env", `${key.toUpperCase()}=`]
);

type Engine = "docker" | "podman";
type Report = Record<string, unknown> & { execution: { run: { status: PipelineRunStatus } } };
type EngineCallOptions = Pick<
  Parameters<typeof captureCheckProcess>[2],
  "signal" | "stderr" | "maxStdoutBytes" | "maxStderrBytes"
> & {
  timeoutMs?: number;
};
type EngineCall = (
  args: string[],
  options?: EngineCallOptions
) => ReturnType<typeof captureCheckProcess>;

function pinnedReference(image: string, digest: string): string {
  const [repository, suppliedDigest, extra] = image.split("@");
  if (!IMAGE_REPOSITORY.test(repository) || extra !== undefined)
    throw new Error("Pass an OCI image repository or a repository@sha256 reference to --image.");
  if (suppliedDigest !== undefined && suppliedDigest !== digest)
    throw new Error("--image digest does not match the reproduction manifest.");
  return `${repository}@${digest}`;
}

function succeeded(outcome: CheckProcessOutcome): boolean {
  return outcome.status === "exited" && outcome.exitCode === 0;
}

async function findEngine(location: {
  cwd: string;
  env: NodeJS.ProcessEnv;
  signal: AbortSignal;
}): Promise<Engine> {
  for (const engine of ["docker", "podman"] as const) {
    const result = await runCheckProcess([engine, "info"], 5_000, location);
    location.signal.throwIfAborted();
    if (succeeded(result)) return engine;
  }
  throw new Error("Reproduction with --docker requires a running Docker or Podman engine.");
}

async function cachedImage(engine: Engine, call: EngineCall, imageDigest: string): Promise<string> {
  const cached = await call([
    "image",
    "ls",
    "--digests",
    "--format",
    "{{.Repository}}@{{.Digest}}",
  ]);
  if (!succeeded(cached) || !cached.outputComplete)
    throw new Error(`Cannot read cached images from ${engine}. Pass --image <repository>.`);
  const image = cached.stdout
    .trim()
    .split("\n")
    .sort()
    .find((reference) => {
      const [repository, digest, extra] = reference.split("@");
      return extra === undefined && digest === imageDigest && IMAGE_REPOSITORY.test(repository);
    });
  if (!image)
    throw new Error(`No local image matches ${imageDigest}. Pass --image <repository> to pull it.`);
  return image;
}

/** Make the private staging directory readable by the container's unprivileged user. */
async function makeReadable(path: string): Promise<void> {
  await chmod(path, 0o755);
  for (const entry of await readdir(path, { withFileTypes: true })) {
    const child = join(path, entry.name);
    if (entry.isDirectory()) {
      await makeReadable(child);
    } else if (entry.isFile()) {
      const { mode } = await stat(child);
      const targetMode = mode & 0o111 ? 0o755 : 0o644;
      if ((mode & 0o7777) !== targetMode) await chmod(child, targetMode);
    }
  }
}

async function stageInput(
  root: string,
  cwd: string,
  manifest: ReproductionManifest
): Promise<string> {
  const input = join(root, "input");
  await mkdir(input);
  // Finish every writer before the workspace can be removed, including on a partial failure.
  const staged = await Promise.allSettled([
    rename(cwd, join(input, "source")),
    cp(new URL("../../../dist/", import.meta.url), join(input, "dist"), {
      recursive: true,
      filter: (path) => !path.endsWith(".map") && !path.endsWith(".d.ts"),
    }),
    cp(new URL("../../../package.json", import.meta.url), join(input, "package.json")),
    writeFile(join(input, "manifest.json"), JSON.stringify(manifest)),
  ]);
  const failure = staged.find((result) => result.status === "rejected");
  if (failure) throw failure.reason;
  await makeReadable(input);
  return input;
}

function isReport(value: unknown): value is Report {
  if (
    !isJsonObject(value) ||
    value.version !== 1 ||
    !isJsonObject(value.execution) ||
    !isJsonObject(value.execution.run)
  )
    return false;
  const { status } = value.execution.run;
  return status === "completed" || status === "failed" || status === "cancelled";
}

function readReport(stdout: string): Report {
  let value: unknown;
  try {
    value = JSON.parse(stdout);
  } catch {
    throw new Error("Invalid JSON result from the pinned container.");
  }
  if (!isReport(value)) throw new Error("Invalid reproduction result from the pinned container.");
  return value;
}

export async function reproduceInContainer(
  manifest: ReproductionManifest,
  signal: AbortSignal,
  imageOption: string | undefined,
  stderr: (text: string) => void
) {
  const { imageDigest } = manifest.runtime;
  const requested =
    imageOption === undefined ? undefined : pinnedReference(imageOption, imageDigest);
  return withReproductionWorkspace(signal, async (location) => {
    const { root, cwd } = location;
    const engineLocation = {
      cwd: root,
      // Preserve engine configuration without searching the staged checkout for host commands.
      env: { ...process.env, PATH: location.env.PATH },
      signal,
    };
    const engine = await findEngine(engineLocation);
    const call: EngineCall = async (args, { timeoutMs = ENGINE_TIMEOUT_MS, ...options } = {}) => {
      const execution = { ...engineLocation, ...options };
      const result = await captureCheckProcess([engine, ...args], timeoutMs, execution);
      execution.signal?.throwIfAborted();
      return result;
    };

    const image = requested ?? (await cachedImage(engine, call, imageDigest));
    await prepareReproductionPlan(manifest, location, manifest.nodeCheck.digest);
    if (requested && !succeeded(await call(["image", "inspect", image]))) {
      const pulled = await call(["pull", "--platform", PLATFORM, image], { timeoutMs: 300_000 });
      if (!succeeded(pulled))
        throw new Error(
          `Cannot pull the pinned image ${image}. Check registry access and image availability.`
        );
    }
    const input = await stageInput(root, cwd, manifest);
    signal.throwIfAborted();

    const name = `tubeless-reproduce-${randomUUID()}`;
    // Container ownership changes must finish before acting on cancellation.
    const created = await call(
      [
        "create",
        "--name",
        name,
        "--pull=never",
        "--platform",
        PLATFORM,
        "--user=1000:1000",
        "--cap-drop=ALL",
        "--security-opt=no-new-privileges",
        "--cgroupns=private",
        "--init",
        "--workdir=/",
        ...PROXY_ENV,
        ...(engine === "podman" ? ["--http-proxy=false"] : []),
        "--entrypoint",
        "node",
        image,
        `${CONTAINER_INPUT}/dist/check/reproduction/guest.js`,
      ],
      { signal: undefined }
    );
    try {
      signal.throwIfAborted();
      if (!succeeded(created))
        throw new Error(`Cannot create the pinned Linux container with ${engine}.`);
      const copied = await call(["cp", input, `${name}:${CONTAINER_INPUT}`], {
        timeoutMs: 120_000,
      });
      if (!succeeded(copied))
        throw new Error("Cannot copy the verified source and runner into the container.");

      const timeoutMs = manifest.nodeCheck.plan.commands.reduce(
        (sum, command) => sum + command.timeoutMs,
        60_000
      );
      const outcome = await call(["start", "--attach", name], {
        timeoutMs,
        maxStdoutBytes: 4 * 1024 * 1024,
        maxStderrBytes: 2 * 1024 * 1024,
        stderr,
      });
      if (!succeeded(outcome) || !outcome.outputComplete)
        throw new Error(
          `The pinned container did not return a complete reproduction result (${outcome.status}, ${outcome.exitCode ?? outcome.signal ?? "unknown"}).`
        );
      return { ...readReport(outcome.stdout), container: { engine, image } };
    } finally {
      const removed = await call(["rm", "--force", "--volumes", name], { signal: undefined });
      if (succeeded(created) && !succeeded(removed))
        stderr(`Cannot remove reproduction container ${name}.\n`);
    }
  });
}
