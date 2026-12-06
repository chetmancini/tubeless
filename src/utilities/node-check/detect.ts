import { isJsonObject } from "../canonical-json.js";

const LOCKFILES = {
  bun: ["bun.lock", "bun.lockb"],
  npm: ["npm-shrinkwrap.json", "package-lock.json"],
  pnpm: ["pnpm-lock.yaml"],
  yarn: ["yarn.lock"],
} as const;
type PackageManager = keyof typeof LOCKFILES;
type Lockfile = (typeof LOCKFILES)[PackageManager][number];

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

function detectPackageManager(value: unknown, files: ReadonlySet<string>) {
  const declared =
    typeof value === "string"
      ? /^(bun|npm|pnpm|yarn)@(\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?)$/.exec(value)
      : null;
  if (value !== undefined && !declared)
    throw new TypeError("Expected packageManager to name Bun, npm, pnpm, or Yarn with a version.");

  // A lockfile per manager, in native precedence order (e.g. npm shrinkwrap).
  const locks = (Object.keys(LOCKFILES) as PackageManager[]).flatMap((name) => {
    const file = LOCKFILES[name].find((candidate) => files.has(candidate));
    return file ? [{ name, file }] : [];
  });
  const name = (declared?.[1] as PackageManager | undefined) ?? locks[0]?.name ?? "npm";
  if (locks.some((lock) => lock.name !== name))
    throw new TypeError("Conflicting package manager evidence in package.json or root lockfiles.");
  return {
    packageManager: { name, version: declared?.[2] ?? null },
    lockfile: locks[0]?.file ?? null,
  };
}

const TYPE_SCRIPTS = ["typecheck:ci", "typecheck", "type-check", "check:types", "types:check"];
const TEST_SCRIPTS = ["test:ci", "test:run", "test", "test:node", "test:bun"];
const NPM_TEST_PLACEHOLDER = /^echo\s+(["'])Error: no test specified\1\s*&&\s*exit 1$/;

function findScript(scripts: unknown, names: readonly string[]) {
  if (!isJsonObject(scripts)) return undefined;
  for (const name of names) {
    const body = scripts[name];
    if (
      Object.hasOwn(scripts, name) &&
      typeof body === "string" &&
      body.trim() &&
      !(name === "test" && NPM_TEST_PLACEHOLDER.test(body.trim()))
    )
      return { name, body };
  }
  return undefined;
}

function detectTestRunner(
  manifest: Record<string, unknown>,
  files: ReadonlySet<string>,
  dependencies: ReadonlySet<string>
) {
  const configured = [
    [...files].find((file) => /^vitest\.config\.(?:[cm]?[jt]s)$/.test(file)),
    [...files].find((file) => /^jest\.config\.(?:[cm]?[jt]s|json)$/.test(file)) ??
      (isJsonObject(manifest.jest) ? "package.json#jest" : undefined),
  ];
  const inferred = [
    dependencies.has("vitest") ? "vitest dependency" : undefined,
    ["jest", "jest-cli"].find((name) => dependencies.has(name)),
  ];
  const [vitest, jest] = configured.some(Boolean) ? configured : inferred;
  if (vitest && jest)
    throw new TypeError(
      "Both Vitest and Jest were detected. Define a test script to select the test command."
    );
  if (vitest) return { args: ["vitest", "run"], reason: `Detected ${vitest}.` };
  if (jest) return { args: ["jest", "--ci"], reason: `Detected ${jest}.` };
  return undefined;
}

/** Infer a plan without I/O, module evaluation, or a tubeless.check.json file. */
export function detectNodeCheckPlan({
  packageJson,
  files = [],
}: NodeCheckDetectionInput): DetectedNodeCheckPlan {
  if (!isJsonObject(packageJson)) throw new TypeError("Invalid package.json.");
  const rootFiles = new Set([...files].sort());
  const { packageManager, lockfile } = detectPackageManager(packageJson.packageManager, rootFiles);
  const { name, version } = packageManager;
  const modernYarn =
    name === "yarn" && (version ? !version.startsWith("1.") : rootFiles.has(".yarnrc.yml"));
  const dependencies = new Set(
    [packageJson.dependencies, packageJson.devDependencies, packageJson.optionalDependencies]
      .filter(isJsonObject)
      .flatMap(Object.keys)
  );
  const binPrefix = {
    bun: ["bun", "run"],
    npm: ["npm", "exec", "--no", "--"],
    pnpm: ["pnpm", "exec"],
    yarn: modernYarn ? ["yarn", "run", "-B"] : ["yarn", "run"],
  }[name];

  const checks: DetectedNodeCheckCommand[] = [];
  const addCheck = (
    id: "typecheck" | "test",
    script: DetectedNodeCheckCommand["script"],
    fallback: () => { args: string[]; reason: string } | undefined
  ) => {
    if (script) {
      checks.push({
        id,
        argv: [name, "run", script.name],
        script,
        dependsOn: [],
        reason: `Uses package.json script ${script.name}.`,
      });
      return;
    }
    const inferred = fallback();
    if (inferred)
      checks.push({
        id,
        argv: [...binPrefix, ...inferred.args],
        dependsOn: [],
        reason: inferred.reason,
      });
  };
  addCheck("typecheck", findScript(packageJson.scripts, TYPE_SCRIPTS), () =>
    dependencies.has("typescript") && rootFiles.has("tsconfig.json")
      ? { args: ["tsc", "--noEmit"], reason: "Detected TypeScript and tsconfig.json." }
      : undefined
  );
  addCheck("test", findScript(packageJson.scripts, TEST_SCRIPTS), () =>
    detectTestRunner(packageJson, rootFiles, dependencies)
  );

  if (
    checks.length &&
    (lockfile ||
      dependencies.size ||
      packageJson.workspaces ||
      rootFiles.has("pnpm-workspace.yaml"))
  ) {
    const argv = lockfile
      ? name === "npm"
        ? [name, "ci"]
        : [name, "install", modernYarn ? "--immutable" : "--frozen-lockfile"]
      : [name, "install"];
    for (const check of checks) check.dependsOn.push("install");
    checks.unshift({
      id: "install",
      argv,
      dependsOn: [],
      reason: lockfile
        ? `Install dependencies using ${lockfile}.`
        : "Install dependencies without a lockfile.",
    });
  }
  return {
    version: 1,
    recipe: "detected-node-check-v1",
    packageManager,
    lockfile,
    commands: checks,
  };
}
