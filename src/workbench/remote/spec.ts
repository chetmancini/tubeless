export const REMOTE_SPEC = {
  name: "remote",
  description: "Connect to remotes, discover pipelines, and run them",
  usage: `Usage: tubeless remote connect [studio-url] [--provider <provider>] [--name <name>]
       tubeless remote create [--provider <provider>] [--name <name>]
       tubeless remote list [--json]
       tubeless remote remove <name>
       tubeless remote pipelines list [--remote <name> | --host <origin> [--provider <provider>]] [--json]
       tubeless remote <run|status> <command-id|execution-id> [--remote <name> | --host <origin> [--provider <provider>]]
       tubeless remote cancel <execution-id> [--remote <name> | --host <origin> [--provider <provider>]]
       tubeless remote runner --deployment-id <id> [--remote <name> | --host <origin>] [--project <file>]

Use remote list to list saved connections and remote remove to delete a local profile.
Use remote pipelines list to inspect Tubeless Cloud, Cloudflare, or Railway.
For direct Cloudflare Access service authentication set CF_ACCESS_CLIENT_ID and
CF_ACCESS_CLIENT_SECRET. For Railway use --provider railway with a URL and set
TUBELESS_STUDIO_PASSWORD in the calling environment.
For a saved Cloud remote, status inspects a run and cancel requests cancellation.
`,
  subcommands: [
    "connect",
    "create",
    "list",
    "remove",
    "pipelines",
    "run",
    "status",
    "cancel",
    "runner",
  ],
  subcommandPositionals: { pipelines: ["list"] },
  options: {
    host: {
      type: "string",
      description: "Explicit remote origin",
      valueName: "origin",
      completion: "text",
      commands: ["connect", "create", "pipelines", "run", "status", "cancel", "runner"],
    },
    remote: {
      type: "string",
      description: "Use a saved remote",
      valueName: "name",
      completion: "remote",
      commands: ["pipelines", "run", "status", "cancel", "runner"],
    },
    name: {
      type: "string",
      description: "Save as this remote name",
      valueName: "name",
      commands: ["connect", "create"],
    },
    provider: {
      type: "string",
      description: "Choose the hosting provider",
      valueName: "provider",
      completion: ["tubeless-cloud", "cloudflare", "railway"],
      commands: ["connect", "create", "pipelines", "run", "status", "cancel"],
    },
    account: {
      type: "string",
      description: "Cloudflare account ID",
      valueName: "id",
      commands: ["connect", "create"],
    },
    workspace: {
      type: "string",
      description: "Tubeless Cloud workspace ID",
      valueName: "id",
      commands: ["connect", "create"],
    },
    email: {
      type: "string",
      description: "Email allowed by new Cloudflare Access policy",
      valueName: "email",
      commands: ["create"],
    },
    yes: {
      type: "boolean",
      description: "Confirm the Cloudflare deployment",
      commands: ["create"],
    },
    project: {
      type: "string",
      description: "Project file (defaults to tubeless.project.ts)",
      valueName: "file",
      completion: "file",
      commands: ["create", "runner"],
    },
    "deployment-id": {
      type: "string",
      description: "Exact revision deployed on the Worker",
      valueName: "id",
      commands: ["runner"],
    },
    json: {
      type: "boolean",
      description: "Emit machine-readable JSON",
      commands: ["run", "status", "cancel", "connect", "create", "list", "pipelines"],
    },
    "input-file": {
      type: "string",
      description: "Read command parameter JSON from a file, or - for stdin",
      valueName: "path|-",
      completion: "file",
      commands: ["run"],
    },
    "idempotency-key": {
      type: "string",
      description: "Reuse the key from an uncertain admission",
      valueName: "key",
      completion: "text",
      commands: ["run"],
    },
    detach: { type: "boolean", description: "Return after durable admission", commands: ["run"] },
    follow: { type: "boolean", description: "Wait for a terminal status", commands: ["status"] },
    poll: {
      type: "boolean",
      description: "Poll status on a Tubeless Cloud remote",
      commands: ["run", "status"],
    },
  },
} as const;
