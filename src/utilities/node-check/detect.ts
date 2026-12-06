import { isJsonObject } from "../canonical-json.js";

type PackageManager = "bun" | "npm" | "pnpm" | "yarn";
type Lockfile =
  | "bun.lock"
  | "bun.lockb"
  | "npm-shrinkwrap.json"
  | "package-lock.json"
  | "pnpm-lock.yaml"
  | "yarn.lock";

interface ManagerPolicy {
  name: PackageManager;
  lockfiles: readonly Lockfile[];
  lockedInstall: readonly string[];
  exec: readonly string[];
}

const FROZEN_INSTALL = ["install", "--frozen-lockfile"] as const;
const DEFAULT_MANAGER: ManagerPolicy = {
  name: "npm",
  lockfiles: ["npm-shrinkwrap.json", "package-lock.json"],
  lockedInstall: ["ci"],
  exec: ["exec", "--no", "--"],
};
const PACKAGE_MANAGERS: readonly ManagerPolicy[] = [
  DEFAULT_MANAGER,
  {
    name: "bun",
    lockfiles: ["bun.lock", "bun.lockb"],
    lockedInstall: FROZEN_INSTALL,
    exec: ["x", "--no-install"],
  },
  {
    name: "pnpm",
    lockfiles: ["pnpm-lock.yaml"],
    lockedInstall: FROZEN_INSTALL,
    exec: ["exec"],
  },
  {
    name: "yarn",
    lockfiles: ["yarn.lock"],
    lockedInstall: FROZEN_INSTALL,
    exec: ["exec", "--"],
  },
];
const YARN_MODERN = { lockedInstall: ["install", "--immutable"], exec: ["run", "-B"] } as const;

/** Decoded package metadata and repository-relative names of regular root files. */
export interface NodeCheckDetectionInput {
  packageJson: unknown;
  files?: readonly string[];
}

/** A suggested command and the project evidence used to select it. */
export interface DetectedNodeCheckCommand {
  id: "install" | "typecheck" | "test";
  argv: string[];
  dependsOn: "install"[];
  reason: string;
  script?: { name: string; body: string };
}

/** A portable JavaScript check suggestion derived from package metadata. */
export interface DetectedNodeCheckPlan {
  version: 1;
  recipe: "detected-node-check-v1";
  packageManager: { name: PackageManager; version: string | null };
  lockfile: Lockfile | null;
  commands: DetectedNodeCheckCommand[];
}

function detectPackageManager(value: unknown, files: readonly string[]) {
  const declared =
    typeof value === "string"
      ? /^([^@]+)@(\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?)$/.exec(value)
      : null;
  const explicit = PACKAGE_MANAGERS.find(({ name }) => name === declared?.[1]);
  if (value !== undefined && !explicit)
    throw new TypeError("Expected packageManager to name Bun, npm, pnpm, or Yarn with a version.");

  const locks = PACKAGE_MANAGERS.flatMap((manager) => {
    const lockfile = manager.lockfiles.find((file) => files.includes(file));
    return lockfile ? [{ manager, lockfile }] : [];
  });
  const manager = explicit ?? locks[0]?.manager ?? DEFAULT_MANAGER;
  if (locks.some((lock) => lock.manager !== manager))
    throw new TypeError("Conflicting package manager evidence in package.json or root lockfiles.");
  const { name } = manager;
  const version = declared?.[2] ?? null;
  const lockfile = locks[0]?.lockfile ?? null;
  const modernYarn =
    name === "yarn" && (version ? !version.startsWith("1.") : files.includes(".yarnrc.yml"));
  const cli = modernYarn ? YARN_MODERN : manager;
  return {
    packageManager: { name, version },
    lockfile,
    exec: [name, ...cli.exec],
    installer: [name, ...(lockfile ? cli.lockedInstall : ["install"])],
  };
}

const SCRIPT_NAMES = {
  typecheck: ["typecheck:ci", "typecheck", "type-check", "check:types", "types:check"],
  test: ["test:ci", "test:run", "test", "test:node", "test:bun"],
};
const NPM_TEST_PLACEHOLDER = /^echo\s+(["'])Error: no test specified\1\s*&&\s*exit 1$/;
type Check = Omit<DetectedNodeCheckCommand, "dependsOn" | "id"> & {
  id: keyof typeof SCRIPT_NAMES;
};

function scriptCheck(
  id: Check["id"],
  scripts: unknown,
  manager: PackageManager
): Check | undefined {
  if (!isJsonObject(scripts)) return undefined;
  for (const name of SCRIPT_NAMES[id]) {
    const body = scripts[name];
    if (!Object.hasOwn(scripts, name) || typeof body !== "string" || !body.trim()) continue;
    if (name === "test" && NPM_TEST_PLACEHOLDER.test(body.trim())) continue;
    return {
      id,
      argv: [manager, "run", name],
      script: { name, body },
      reason: `Uses package.json script ${name}.`,
    };
  }
  return undefined;
}

function inferredTestCheck(
  exec: readonly string[],
  manifest: Record<string, unknown>,
  files: readonly string[],
  dependencies: ReadonlySet<string>
): Check | undefined {
  const runners = [
    {
      args: ["vitest", "run"],
      config: files.find((file) => /^vitest\.config\.[cm]?[jt]s$/.test(file)),
      dependency: dependencies.has("vitest") ? "vitest dependency" : undefined,
    },
    {
      args: ["jest", "--ci"],
      config:
        files.find((file) => /^jest\.config\.(?:[cm]?[jt]s|json)$/.test(file)) ??
        (isJsonObject(manifest.jest) ? "package.json#jest" : undefined),
      dependency: ["jest", "jest-cli"].find((name) => dependencies.has(name)),
    },
  ];
  const evidence = runners.some((runner) => runner.config) ? "config" : "dependency";
  const [runner, conflict] = runners.filter((candidate) => candidate[evidence]);
  if (conflict)
    throw new TypeError(
      "Both Vitest and Jest were detected. Define a test script to select the test command."
    );
  if (!runner) return undefined;
  return { id: "test", argv: [...exec, ...runner.args], reason: `Detected ${runner[evidence]}.` };
}

/** Infer a plan without I/O, module evaluation, or a tubeless.check.json file. */
export function detectNodeCheckPlan({
  packageJson,
  files = [],
}: NodeCheckDetectionInput): DetectedNodeCheckPlan {
  if (!isJsonObject(packageJson)) throw new TypeError("Invalid package.json.");
  const rootFiles = [...files].sort();
  const { packageManager, lockfile, exec, installer } = detectPackageManager(
    packageJson.packageManager,
    rootFiles
  );
  const { name } = packageManager;
  const dependencies = new Set(
    [packageJson.dependencies, packageJson.devDependencies, packageJson.optionalDependencies]
      .filter(isJsonObject)
      .flatMap(Object.keys)
  );
  const typecheck: Check | undefined =
    scriptCheck("typecheck", packageJson.scripts, name) ??
    (dependencies.has("typescript") && rootFiles.includes("tsconfig.json")
      ? {
          id: "typecheck",
          argv: [...exec, "tsc", "--noEmit"],
          reason: "Detected TypeScript and tsconfig.json.",
        }
      : undefined);
  const test =
    scriptCheck("test", packageJson.scripts, name) ??
    inferredTestCheck(exec, packageJson, rootFiles, dependencies);
  const checks = [typecheck, test].filter((check) => check !== undefined);
  const install: DetectedNodeCheckCommand | undefined =
    checks.length &&
    (lockfile ||
      dependencies.size ||
      packageJson.workspaces ||
      rootFiles.includes("pnpm-workspace.yaml"))
      ? {
          id: "install",
          argv: installer,
          dependsOn: [],
          reason: lockfile
            ? `Install dependencies using ${lockfile}.`
            : "Install dependencies without a lockfile.",
        }
      : undefined;
  const commands: DetectedNodeCheckCommand[] = checks.map(({ reason, ...check }) => ({
    ...check,
    dependsOn: install ? ["install"] : [],
    reason,
  }));
  return {
    version: 1,
    recipe: "detected-node-check-v1",
    packageManager,
    lockfile,
    commands: install ? [install, ...commands] : commands,
  };
}
