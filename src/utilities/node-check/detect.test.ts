import { describe, expect, it } from "vitest";
import { decodeNodeCheckPlan, detectNodeCheckPlan } from "../node-check-plan.js";

describe("zero-config Node check detection", () => {
  it.each([
    ["bun.lock", "bun", ["bun", "install", "--frozen-lockfile"], ["bun", "x", "--no-install"]],
    ["bun.lockb", "bun", ["bun", "install", "--frozen-lockfile"], ["bun", "x", "--no-install"]],
    ["package-lock.json", "npm", ["npm", "ci"], ["npm", "exec", "--no", "--"]],
    ["npm-shrinkwrap.json", "npm", ["npm", "ci"], ["npm", "exec", "--no", "--"]],
    ["pnpm-lock.yaml", "pnpm", ["pnpm", "install", "--frozen-lockfile"], ["pnpm", "exec"]],
    ["yarn.lock", "yarn", ["yarn", "install", "--frozen-lockfile"], ["yarn", "exec", "--"]],
  ] as const)("detects %s and plans dependency-aware checks", (lock, name, install, exec) => {
    const plan = detectNodeCheckPlan({
      packageJson: { devDependencies: { typescript: "^5.0.0", vitest: "^3.0.0" } },
      files: ["tsconfig.json", lock],
    });
    expect(plan).toMatchObject({
      version: 1,
      recipe: "detected-node-check-v1",
      packageManager: { name, version: null },
      lockfile: lock,
      commands: [
        { id: "install", argv: install, dependsOn: [] },
        { id: "typecheck", argv: [...exec, "tsc", "--noEmit"], dependsOn: ["install"] },
        { id: "test", argv: [...exec, "vitest", "run"], dependsOn: ["install"] },
      ],
    });
    expect(JSON.parse(JSON.stringify(plan))).toEqual(plan);
    expect(decodeNodeCheckPlan(plan)).toBeUndefined();
  });

  it.each([
    ["bun@1.4.4", ["bun", "x", "--no-install"]],
    ["yarn@1.22.22", ["yarn", "exec", "--"]],
  ])("dispatches inferred %s tools past same-named scripts", (packageManager, prefix) => {
    const plan = detectNodeCheckPlan({
      packageJson: {
        packageManager,
        devDependencies: { typescript: "*", jest: "*" },
        scripts: { tsc: "exit 0", jest: "exit 0" },
      },
      files: ["tsconfig.json"],
    });
    expect(plan.commands.slice(1).map((command) => command.argv)).toEqual([
      [...prefix, "tsc", "--noEmit"],
      [...prefix, "jest", "--ci"],
    ]);
  });

  it.each(["node --test", "bun test"])("preserves a native test script using %s", (body) => {
    const plan = detectNodeCheckPlan({
      packageJson: { scripts: { test: body } },
    });
    expect(plan.commands).toMatchObject([
      { id: "test", argv: ["npm", "run", "test"], script: { name: "test", body }, dependsOn: [] },
    ]);
  });

  it("prefers existing CI scripts and retains their arguments and lifecycle", () => {
    const plan = detectNodeCheckPlan({
      packageJson: {
        packageManager: "pnpm@10.1.0+sha224.example",
        scripts: {
          typecheck: "tsc --noEmit -p configs/tsconfig.json",
          test: "vitest --watch",
          "test:ci": "node --test tests/*.spec.mjs",
        },
        devDependencies: { vitest: "^3.0.0", jest: "^30.0.0" },
      },
    });
    expect(plan).toMatchObject({
      packageManager: { name: "pnpm", version: "10.1.0+sha224.example" },
      lockfile: null,
      commands: [
        { argv: ["pnpm", "install"] },
        {
          argv: ["pnpm", "run", "typecheck"],
          script: { body: "tsc --noEmit -p configs/tsconfig.json" },
        },
        { argv: ["pnpm", "run", "test:ci"], script: { body: "node --test tests/*.spec.mjs" } },
      ],
    });
  });

  it("uses modern Yarn commands and prefers an explicit Jest config over a Vitest dependency", () => {
    const plan = detectNodeCheckPlan({
      packageJson: {
        packageManager: "yarn@4.7.0",
        scripts: { test: 'echo "Error: no test specified" && exit 1' },
        devDependencies: { vitest: "^3.0.0", jest: "^30.0.0" },
      },
      files: ["yarn.lock", "jest.config.cjs"],
    });
    expect(plan.commands).toMatchObject([
      { argv: ["yarn", "install", "--immutable"] },
      { argv: ["yarn", "run", "-B", "jest", "--ci"], reason: "Detected jest.config.cjs." },
    ]);
  });

  it.each([
    ["yarn@4.14.1", ["yarn", "install", "--no-immutable"]],
    ["yarn@1.22.22", ["yarn", "install"]],
  ])("plans an unlocked install for %s", (packageManager, argv) => {
    const plan = detectNodeCheckPlan({
      packageJson: { packageManager, devDependencies: { vitest: "*" } },
    });
    expect(plan.lockfile).toBeNull();
    expect(plan.commands[0]).toMatchObject({ id: "install", argv });
  });

  it("uses native lockfile precedence and keeps plans independent of input order", () => {
    const packageJson = { devDependencies: { vitest: "*" } };
    const files = [
      "vitest.config.ts",
      "package-lock.json",
      "npm-shrinkwrap.json",
      "vitest.config.mjs",
    ];
    const plan = detectNodeCheckPlan({ packageJson, files });
    expect(plan.lockfile).toBe("npm-shrinkwrap.json");
    expect(detectNodeCheckPlan({ packageJson, files: [...files].reverse() })).toEqual(plan);
  });

  it("rejects conflicting package managers and ambiguous runners", () => {
    expect(() =>
      detectNodeCheckPlan({ packageJson: {}, files: ["bun.lock", "yarn.lock"] })
    ).toThrow("Conflicting package manager");
    expect(() =>
      detectNodeCheckPlan({
        packageJson: { packageManager: "pnpm@10.0.0" },
        files: ["package-lock.json"],
      })
    ).toThrow("Conflicting package manager");
    expect(() =>
      detectNodeCheckPlan({ packageJson: { dependencies: { vitest: "*", jest: "*" } } })
    ).toThrow("Both Vitest and Jest");
  });

  it("leaves the plan empty when nothing indicates a check", () => {
    const plan = detectNodeCheckPlan({
      packageJson: {
        devDependencies: { typescript: "*" },
        scripts: { test: 'echo "Error: no test specified" && exit 1' },
      },
      files: ["bun.lock", "test.js"],
    });
    expect(plan.commands).toEqual([]);
  });
});
