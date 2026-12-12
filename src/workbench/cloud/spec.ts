const JSON_COMMANDS = ["list", "run", "inspect", "cancel", "follow", "logs", "artifacts"] as const;
const DOWNLOAD_COMMANDS = ["download", "manifest"] as const;
const SERVICE_COMMANDS = [...JSON_COMMANDS, ...DOWNLOAD_COMMANDS] as const;

export const CLOUD_HOST_OPTION = {
  type: "string",
  description: "Cloud origin (default https://cloud.tubeless.io)",
  valueName: "origin",
  completion: "text",
} as const;

const LOG_FILTER_OPTIONS = {
  query: {
    type: "string",
    description: "Search retained log messages for a case-sensitive substring",
    valueName: "text",
    commands: ["logs"],
  },
  regex: {
    type: "boolean",
    description: "Interpret --query as a RE2 regular expression",
    commands: ["logs"],
  },
  command: {
    type: "string",
    description: "Match the exact repository command ID",
    valueName: "id",
    commands: ["logs"],
  },
  step: {
    type: "string",
    description:
      "Match a pipeline step ID, check script name, or command ID for lines without a script",
    valueName: "id",
    commands: ["logs"],
  },
  channel: {
    type: "string",
    description: "Match stdout or stderr",
    valueName: "channel",
    commands: ["logs"],
  },
  level: {
    type: "string",
    description: "Match info, warn or error",
    valueName: "level",
    commands: ["logs"],
  },
  context: {
    type: "string",
    description: "Show 0 to 10 lines before and after each match",
    valueName: "lines",
    commands: ["logs"],
  },
} as const;

export const LOG_FILTER_KEYS = Object.keys(
  LOG_FILTER_OPTIONS
) as (keyof typeof LOG_FILTER_OPTIONS)[];

export const CLOUD_SPEC = {
  name: "cloud",
  description: "Run and inspect Cloud pipelines, download retained files, or reproduce a check",
  usage: `Usage: tubeless cloud <command> [options]

  list [--json]
  run <pipeline-name-or-slug> [--ref <branch|tag|sha>] [--input-file <path|->] [--detach|--poll] [--json]
  run --id <cloud-pipeline-id> [--ref <branch|tag|sha>] [--input-file <path|->] [--detach|--poll] [--json]
  inspect <run-id> [--json]
  cancel <run-id> [--json]
  follow <run-id> [--cursor <cursor>|--poll] [--json]
  logs <run-id> [--follow [--cursor <cursor>|--poll]] [--json]
  logs <run-id> [--query <text> [--regex]] [--command <id>] [--step <id>] [--channel <stdout|stderr>] [--level <level>] [--context <lines>] [--after <position>] [--json]
  artifacts <run-id> [--json]
  download <run-id> <artifact-name> --output <path>
  manifest <run-id> --output <path>
  reproduce --execute <manifest.json> [--docker [--image <repository>]]

Cloud service commands accept --workspace <id> and --host <origin>.
Run streams progress and output by default; --detach returns the admission.
Inspect reads the retained run. Cancel requests cancellation and reports status.
Ctrl-C stops observation and leaves the run active. Use --poll on older services.
Automation uses TUBELESS_TOKEN and --workspace. Run --id with --detach needs run scope.
Inspection and observation need read scope. Cancellation needs cancel and read.
Use --ref or --source to select GitHub source. The default is the branch HEAD.
Reuse --idempotency-key with the same pipeline/input/source after uncertain admission.
Set up pipelines in the Cloud dashboard. Cloud runs use the admitted GitHub source.

Artifact metadata and manifests need read scope. Artifact bytes also need artifacts:read.
Downloads require a new output path. Manifest download only validates and saves the file.
Reproduce emits JSON and requires Git. Host execution also needs Node 24 and Bun 1.4.4.
--docker uses Docker or Podman with the pinned image and emits resource samples on stderr.
Use --image to name a registry repository when the digest is absent from the local cache.
`,
  subcommands: [...SERVICE_COMMANDS, "reproduce"],
  subcommandPositionals: { reproduce: "file" },
  options: {
    host: { ...CLOUD_HOST_OPTION, commands: SERVICE_COMMANDS },
    workspace: {
      type: "string",
      description: "Select a Cloud workspace",
      valueName: "id",
      completion: "text",
      commands: SERVICE_COMMANDS,
    },
    json: {
      type: "boolean",
      description: "Emit machine-readable JSON",
      commands: JSON_COMMANDS,
    },
    output: {
      type: "string",
      description: "Save the retained file to a new local path",
      valueName: "path",
      completion: "file",
      commands: DOWNLOAD_COMMANDS,
    },
    execute: {
      type: "boolean",
      description: "Authorize running the pinned repository source locally",
      commands: ["reproduce"],
    },
    docker: {
      type: "boolean",
      description: "Run the check in the pinned Linux image using Docker or Podman",
      commands: ["reproduce"],
    },
    image: {
      type: "string",
      description: "OCI repository or exact digest reference for --docker",
      valueName: "repository",
      completion: "text",
      commands: ["reproduce"],
    },
    id: {
      type: "string",
      description: "Select a pipeline by its exact ID",
      valueName: "cloud-pipeline-id",
      completion: "text",
      commands: ["run"],
    },
    "input-file": {
      type: "string",
      description: "Read pipeline input JSON from a file, or - for stdin",
      valueName: "path|-",
      completion: "file",
      commands: ["run"],
    },
    detach: {
      type: "boolean",
      description: "Return after printing the admitted run ID",
      commands: ["run"],
    },
    source: {
      type: "string",
      description: "Advanced source selector as inline JSON, @file, or - for stdin; excludes --ref",
      valueName: "json|@path|-",
      completion: "text",
      commands: ["run"],
    },
    ref: {
      type: "string",
      description: "GitHub branch, tag, full or short SHA; excludes --source",
      valueName: "branch|tag|sha",
      completion: "text",
      commands: ["run"],
    },
    "idempotency-key": {
      type: "string",
      description: "Reuse an admission key with identical pipeline, input and source",
      valueName: "key",
      completion: "text",
      commands: ["run"],
    },
    follow: {
      type: "boolean",
      description: "Watch the run until it finishes",
      commands: ["logs"],
    },
    ...LOG_FILTER_OPTIONS,
    after: {
      type: "string",
      description: "Begin a log query after this source position",
      valueName: "position",
      commands: ["logs"],
    },
    cursor: {
      type: "string",
      description: "Resume streaming from the last acknowledged cursor",
      valueName: "cursor",
      completion: "text",
      commands: ["follow", "logs"],
    },
    poll: {
      type: "boolean",
      description: "Explicitly poll retained status and logs instead of streaming",
      commands: ["run", "follow", "logs"],
    },
  },
} as const;
