import { isAbsolute, relative, sep } from "node:path";
import { RAILWAY_TARGET } from "../workbench-command-specs.js";
import type { DeployTargetScaffold } from "../workbench-init.js";

const dockerfile = "railway/Dockerfile";

/**
 * Exact tooling the scaffold is verified against; a test keeps both equal to
 * this repository's devDependencies and its pinned Bun. The Dockerfile runs the
 * supported Bun floor, which the runtime lanes in CI exercise.
 */
export const RAILWAY_IAC_VERSION = "3.20.3";
export const RAILWAY_BUN_VERSION = "1.3.14";

export const railwayScaffold: DeployTargetScaffold = {
  ...RAILWAY_TARGET,
  loadsProject: true,
  conflictsWith: [{ path: "railway", hint: "Move the existing directory before scaffolding." }],
  files({ cwd, projectFile }) {
    const projectPath = relative(cwd, projectFile);
    if (isAbsolute(projectPath) || projectPath.split(sep)[0] === "..") {
      throw new Error("The Railway project's file must be inside the Docker build context.");
    }
    const command = [
      "bun",
      "./node_modules/.bin/tubeless",
      "ui",
      "--railway",
      `./${projectPath.split(sep).join("/")}`,
    ];
    return [
      {
        path: dockerfile,
        contents: `FROM oven/bun:${RAILWAY_BUN_VERSION}
WORKDIR /app
COPY . .
RUN bun install --frozen-lockfile --production
CMD ${JSON.stringify(command)}
`,
      },
      {
        path: dockerfile + ".dockerignore",
        contents: `**/.git
**/node_modules
**/.env
**/.env.*
**/.npmrc
**/*.pem
**/*.key
**/.tubeless
`,
      },
      {
        path: "railway/railway.ts",
        contents: `import { bucket, defineRailway, preserve, project, ref, service, volume } from "railway/iac";

export default defineRailway(() => {
  const artifacts = bucket("studio-artifacts", { region: "iad" });
  const history = volume("studio-history", { sizeMB: 512, region: "us-east4-eqdc4a" });
  const studio = service("tubeless-studio", {
    replicas: { "us-east4-eqdc4a": 1 },
    healthcheck: "/healthz",
    deploy: { drainingSeconds: 30, sleepApplication: false },
    volumeMounts: { "/data": history },
    env: {
      PORT: "8080",
      RAILWAY_DOCKERFILE_PATH: "${dockerfile}",
      TUBELESS_STUDIO_PASSWORD: preserve(),
      TUBELESS_BUCKET: ref(artifacts, "BUCKET"),
      TUBELESS_S3_ENDPOINT: ref(artifacts, "ENDPOINT"),
      TUBELESS_S3_REGION: ref(artifacts, "REGION"),
      TUBELESS_S3_ACCESS_KEY_ID: ref(artifacts, "ACCESS_KEY_ID"),
      TUBELESS_S3_SECRET_ACCESS_KEY: ref(artifacts, "SECRET_ACCESS_KEY"),
    },
  });
  return project("tubeless-studio", { resources: [studio, history, artifacts] });
});
`,
      },
    ];
  },
  nextSteps: [
    `Install the Railway IaC SDK with bun add -d --exact railway@${RAILWAY_IAC_VERSION}.`,
    "Use the setup guide to create an empty Railway project, provision Studio, and deploy.",
    "Guide: https://tubeless.io/docs/deploy-railway",
  ],
};
