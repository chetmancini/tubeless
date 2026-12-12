export interface StickyComment {
  readonly id: number;
  readonly body: string;
  readonly author: string;
}

/** Login GitHub assigns to comments created with the workflow's `github.token`. */
const ACTION_COMMENT_AUTHOR = "github-actions[bot]";

export interface CommentStore {
  findSticky(marker: string): Promise<StickyComment | undefined>;
  create(body: string): Promise<void>;
  update(id: number, body: string): Promise<void>;
}

function isActionStickyComment(comment: StickyComment, marker: string): boolean {
  return comment.author === ACTION_COMMENT_AUTHOR && comment.body.includes(marker);
}

export async function publishStickyComment(
  store: CommentStore,
  body: string,
  marker: string
): Promise<"created" | "updated"> {
  const existing = await store.findSticky(marker);
  if (existing) {
    await store.update(existing.id, body);
    return "updated";
  }
  await store.create(body);
  return "created";
}

export const COMMENT_PAGE_SIZE = 100;
export const COMMENT_PAGE_LIMIT = 50;
const COMMENT_REQUEST_TIMEOUT_MS = 30_000;
export const COMMENT_RESPONSE_LIMIT_BYTES = 8 * 1024 * 1024;

export interface GitHubClientOptions {
  readonly fetch: typeof globalThis.fetch;
  readonly apiUrl: string;
  readonly repository: string;
  readonly token: string;
  readonly pullRequest: number;
}

function readAuthor(entry: object): string {
  if (!("user" in entry) || typeof entry.user !== "object" || entry.user === null) return "";
  if (!("login" in entry.user) || typeof entry.user.login !== "string") return "";
  return entry.user.login;
}

function redact(text: string, secret: string): string {
  if (secret === "") return text;
  return text.split(secret).join("[redacted]");
}

function apiUrl(base: string, path: string): URL {
  const root = base.endsWith("/") ? base : `${base}/`;
  const url = new URL(path.replace(/^\//u, ""), root);
  if (url.protocol !== "https:")
    throw new Error(
      "GITHUB_API_URL must use https: so the GitHub token never travels in cleartext."
    );
  return url;
}

/** Decode at most `limit` bytes, so an enormous reply cannot exhaust action memory. */
async function readText(response: Response, limit: number): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
  let text = "";
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new Error(`GitHub API response exceeded ${limit} bytes.`);
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    // oxlint-disable-next-line landmines/no-silent-catch -- An errored stream also rejects cancellation.
    void reader.cancel().catch(() => {});
  }
  return text + decoder.decode();
}

function requestFailure(error: unknown, token: string): Error {
  const detail =
    error instanceof Error && error.name === "TimeoutError"
      ? `no reply within ${COMMENT_REQUEST_TIMEOUT_MS} ms`
      : error instanceof Error
        ? error.message
        : "unknown error";
  return new Error(`GitHub API request failed for pull request comments: ${redact(detail, token)}`);
}

function repositoryParts(repository: string): { owner: string; repo: string } {
  const match = /^([^/\s]+)\/([^/\s]+)$/u.exec(repository);
  if (!match || match[1] === undefined || match[2] === undefined)
    throw new Error("GITHUB_REPOSITORY must be owner/name.");
  return { owner: match[1], repo: match[2] };
}

function readComments(value: unknown): StickyComment[] {
  if (!Array.isArray(value)) throw new Error("GitHub comment list was not an array.");
  return value.map((entry) => {
    if (typeof entry !== "object" || entry === null || !("id" in entry))
      throw new Error("GitHub comment list included an invalid entry.");
    const id = entry.id;
    if (typeof id !== "number" || !Number.isSafeInteger(id))
      throw new Error("GitHub comment list included an invalid entry.");
    const body = "body" in entry && typeof entry.body === "string" ? entry.body : "";
    return { id, body, author: readAuthor(entry) };
  });
}

export function createGitHubCommentStore(options: GitHubClientOptions): CommentStore {
  const { owner, repo } = repositoryParts(options.repository);
  const prefix = `repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

  const exchange = async (
    url: URL,
    init: RequestInit
  ): Promise<{ response: Response; text: string }> => {
    try {
      const response = await options.fetch(url, init);
      return { response, text: await readText(response, COMMENT_RESPONSE_LIMIT_BYTES) };
    } catch (error) {
      throw requestFailure(error, options.token);
    }
  };

  const request = async (path: string, init: RequestInit = {}): Promise<unknown> => {
    const headers = new Headers(init.headers);
    headers.set("Accept", "application/vnd.github+json");
    headers.set("Authorization", `Bearer ${options.token}`);
    headers.set("User-Agent", "tubeless-github-action");
    headers.set("X-GitHub-Api-Version", "2022-11-28");
    const { response, text } = await exchange(apiUrl(options.apiUrl, path), {
      ...init,
      headers,
      redirect: "manual",
      signal: AbortSignal.timeout(COMMENT_REQUEST_TIMEOUT_MS),
    });
    if (response.status >= 300 && response.status < 400) {
      throw new Error(
        `GitHub API redirected (${response.status}); refusing to follow with the GitHub token.`
      );
    }
    if (!response.ok) {
      throw new Error(
        `GitHub API ${response.status} for pull request comments: ${redact(text, options.token).slice(0, 500)}`
      );
    }
    if (text.trim() === "") return undefined;
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new Error("GitHub API returned invalid JSON.");
    }
  };

  return {
    async findSticky(marker) {
      for (let page = 1; page <= COMMENT_PAGE_LIMIT; page += 1) {
        const value = await request(
          `${prefix}/issues/${options.pullRequest}/comments?per_page=${COMMENT_PAGE_SIZE}&page=${page}`
        );
        const batch = readComments(value);
        const match = batch.find((comment) => isActionStickyComment(comment, marker));
        if (match) return match;
        if (batch.length < COMMENT_PAGE_SIZE) return undefined;
      }
      throw new Error(
        `Stopped after ${COMMENT_PAGE_LIMIT * COMMENT_PAGE_SIZE} pull request comments without finding the Tubeless comment. Refusing to post a duplicate.`
      );
    },
    async create(body) {
      await request(`${prefix}/issues/${options.pullRequest}/comments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body }),
      });
    },
    async update(id, body) {
      await request(`${prefix}/issues/comments/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body }),
      });
    },
  };
}
