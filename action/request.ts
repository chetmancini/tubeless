const MODES = ["plan", "dry-run", "run"] as const;
export type Mode = (typeof MODES)[number];

export interface ActionRequest {
  readonly pipeline: string;
  readonly mode: Mode;
  readonly comment: boolean;
  readonly summary: boolean;
  readonly hasCloudToken: boolean;
  readonly pullRequest: number | undefined;
}

function parseMode(value: string | undefined): Mode {
  const input = value?.trim() || "plan";
  const mode = MODES.find((candidate) => candidate === input);
  if (mode) return mode;
  throw new Error(`mode must be plan, dry-run, or run. Received ${JSON.stringify(value)}.`);
}

function parseFlag(value: string | undefined): boolean {
  if (value === undefined || value.trim() === "") return true;
  const normalized = value.trim().toLowerCase();
  if (normalized === "true") return true;
  if (normalized === "false") return false;
  throw new Error(`Expected true or false. Received ${JSON.stringify(value)}.`);
}

function parsePullRequest(value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === "") return undefined;
  const text = value.trim();
  const number = Number(text);
  if (!/^[1-9]\d*$/u.test(text) || !Number.isSafeInteger(number))
    throw new Error(`Invalid pull request number ${JSON.stringify(value)}.`);
  return number;
}

export function readRequest(env: NodeJS.ProcessEnv): ActionRequest {
  return {
    pipeline: (env.INPUT_PIPELINE ?? "").trim(),
    mode: parseMode(env.INPUT_MODE),
    comment: parseFlag(env.INPUT_COMMENT),
    summary: parseFlag(env.INPUT_SUMMARY),
    hasCloudToken: Boolean(env.INPUT_CLOUD_TOKEN?.trim()),
    pullRequest: parsePullRequest(env.PR_NUMBER),
  };
}
