import { afterEach, describe, expect, it, vi } from "vitest";
import { httpTransport } from "./mcp-http.js";
import { openMcpSession, type McpSession } from "./mcp-session.js";
import type { McpTransportEvents } from "./mcp-protocol.js";

afterEach(() => vi.unstubAllGlobals());

interface DeferredCall {
  init: RequestInit;
  resolve: (response: Response) => void;
  reject: (reason: unknown) => void;
}

interface DeferredFetch {
  calls: DeferredCall[];
  /** Resolves once at least `count` fetch calls have landed, so interleavings need no timers. */
  waitForCalls: (count: number) => Promise<void>;
}

/** Stub `fetch` with deferred responses so the test controls when each call settles. */
function deferredFetch(options: { abortOnSignal?: boolean } = {}): DeferredFetch {
  const calls: DeferredCall[] = [];
  const listeners = new Set<() => void>();
  // Executor form: the project's ES2022 lib cannot type Promise.withResolvers.
  vi.stubGlobal(
    "fetch",
    vi.fn(
      (_url: URL, init: RequestInit): Promise<Response> =>
        new Promise<Response>((resolve, reject) => {
          if (options.abortOnSignal)
            init.signal?.addEventListener("abort", () => reject(init.signal?.reason), {
              once: true,
            });
          calls.push({ init, resolve, reject });
          for (const listener of listeners) listener();
        })
    )
  );
  const waitForCalls = (count: number): Promise<void> => {
    if (calls.length >= count) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const listener = () => {
        if (calls.length >= count) {
          listeners.delete(listener);
          resolve();
        }
      };
      listeners.add(listener);
    });
  };
  return { calls, waitForCalls };
}

const methodOf = (index: number, calls: DeferredCall[]) =>
  String(JSON.parse(String(calls[index].init.body)).method);

const sessionId = (index: number, calls: DeferredCall[]) =>
  new Headers(calls[index].init.headers).get("Mcp-Session-Id");

const respondOk = (
  index: number,
  calls: DeferredCall[],
  result: unknown,
  headers?: Record<string, string>
) => {
  const request = JSON.parse(String(calls[index].init.body));
  calls[index].resolve(
    Response.json({ jsonrpc: "2.0", id: request.id, result }, { headers })
  );
};

const respondNotFound = (index: number, calls: DeferredCall[]) =>
  calls[index].resolve(new Response("gone", { status: 404 }));

const respondAccepted = (index: number, calls: DeferredCall[]) =>
  calls[index].resolve(new Response(null, { status: 202 }));

/** Open a session served by the deferred fetch mock, answering its initialize handshake. */
async function openSession(fetch: DeferredFetch): Promise<McpSession> {
  const sessionPromise = openMcpSession(
    (events: McpTransportEvents) =>
      Promise.resolve(httpTransport("fake", { url: "https://mcp.example.test" }, events)),
    "fake",
    1_000
  );
  await fetch.waitForCalls(1);
  respondOk(0, fetch.calls, { protocolVersion: "2025-06-18" }, { "Mcp-Session-Id": "s1" });
  await fetch.waitForCalls(2);
  respondAccepted(1, fetch.calls);
  return sessionPromise;
}

describe("MCP session renewal", () => {
  it("replays a request whose 404 arrived for a session a concurrent renewal already replaced, without re-initializing", async () => {
    const fetch = deferredFetch();
    const session = await openSession(fetch);

    const first = session.request("tools/call", { name: "first" });
    const second = session.request("tools/call", { name: "second" });
    await fetch.waitForCalls(4);
    // Both requests went out under the original session.
    expect(sessionId(2, fetch.calls)).toBe("s1");
    expect(sessionId(3, fetch.calls)).toBe("s1");

    // First request 404s; its renewal re-establishes the session.
    respondNotFound(2, fetch.calls);
    await fetch.waitForCalls(5);
    expect(methodOf(4, fetch.calls)).toBe("initialize");
    expect(sessionId(4, fetch.calls)).toBeNull();
    respondOk(4, fetch.calls, { protocolVersion: "2025-06-18" }, { "Mcp-Session-Id": "s2" });
    await fetch.waitForCalls(6);
    expect(methodOf(5, fetch.calls)).toBe("notifications/initialized");
    respondAccepted(5, fetch.calls);
    await fetch.waitForCalls(7);
    // The renewed request rides the fresh session.
    expect(methodOf(6, fetch.calls)).toBe("tools/call");
    expect(sessionId(6, fetch.calls)).toBe("s2");
    respondOk(6, fetch.calls, { ok: true });
    await expect(first).resolves.toEqual({ ok: true });

    // Second 404 lands only now, against the superseded id: no new initialize, just a replay.
    respondNotFound(3, fetch.calls);
    await fetch.waitForCalls(8);
    expect(methodOf(7, fetch.calls)).toBe("tools/call");
    expect(sessionId(7, fetch.calls)).toBe("s2");
    respondOk(7, fetch.calls, { ok: true });
    await expect(second).resolves.toEqual({ ok: true });

    // Exactly one handshake (open plus one renewal); no initialize carried a session id.
    expect(fetch.calls.map((_, index) => methodOf(index, fetch.calls))).toEqual([
      "initialize",
      "notifications/initialized",
      "tools/call",
      "tools/call",
      "initialize",
      "notifications/initialized",
      "tools/call",
      "tools/call",
    ]);
  });

  it("aborts a session renewal when the caller's signal aborts", async () => {
    const fetch = deferredFetch({ abortOnSignal: true });
    const session = await openSession(fetch);

    const caller = new AbortController();
    const pending = session.request("tools/call", {}, caller.signal);
    await fetch.waitForCalls(3);
    respondNotFound(2, fetch.calls);
    await fetch.waitForCalls(4);
    // The renewal is in flight, carrying the caller's signal.
    expect(methodOf(3, fetch.calls)).toBe("initialize");
    expect(sessionId(3, fetch.calls)).toBeNull();

    caller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(fetch.calls[3].init.signal?.aborted).toBe(true);
  });
});
