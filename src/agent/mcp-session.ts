import { createAbortError, throwIfAborted } from "../utilities/abort.js";

import {
  isRecord,
  McpSessionExpiredError,
  type McpMessage,
  type OpenMcpTransport,
} from "./mcp-protocol.js";

/** A JSON-RPC error returned by the server; the connection remains usable. */
export class McpRpcError extends Error {
  constructor(
    readonly code: number,
    message: string
  ) {
    super(message);
    this.name = "McpRpcError";
  }
}

const PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];

/** This client declares no capabilities: answer pings and refuse every other server request. */
function reply(request: McpMessage & { id: number | string }): McpMessage {
  return request.method === "ping"
    ? { jsonrpc: "2.0", id: request.id, result: {} }
    : {
        jsonrpc: "2.0",
        id: request.id,
        error: { code: -32601, message: `Unsupported method ${request.method}` },
      };
}

export interface McpSession {
  request(method: string, params: object, signal?: AbortSignal): Promise<unknown>;
  close(): Promise<void>;
}

/** Initialize a session: version negotiation, the initialized notification, then requests. */
export async function openMcpSession(
  open: OpenMcpTransport,
  label: string,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<McpSession> {
  const pending = new Map<number | string, (response: McpMessage | Error) => void>();
  let failure: Error | undefined;
  let nextId = 1;
  const fail = (error: Error) => {
    failure ??= error;
    for (const settle of pending.values()) settle(failure);
    pending.clear();
  };
  const transport = await open({
    receive(message) {
      if (message.id === undefined) return;
      if (message.method !== undefined) {
        // oxlint-disable-next-line landmines/no-silent-catch -- The server owns its request timeout, independently of our pending requests.
        void transport
          .send(reply({ ...message, id: message.id }), AbortSignal.timeout(timeoutMs))
          .catch(() => {});
      } else pending.get(message.id)?.(message);
    },
    fail,
  });
  const notify = (method: string, params?: object) =>
    transport.send({ jsonrpc: "2.0", method, params }, AbortSignal.timeout(timeoutMs));

  const attempt = async (method: string, params: object, caller?: AbortSignal) => {
    if (failure) throw failure;
    throwIfAborted(caller, `MCP ${method}`);
    const id = nextId++;
    const timeout = AbortSignal.timeout(timeoutMs);
    const deadline = caller ? AbortSignal.any([caller, timeout]) : timeout;
    const response = new Promise<McpMessage>((resolve, reject) => {
      const settle = (outcome: McpMessage | Error) => {
        pending.delete(id);
        deadline.removeEventListener("abort", abort);
        if (outcome instanceof Error) reject(outcome);
        else resolve(outcome);
      };
      const abort = () => {
        // oxlint-disable-next-line landmines/no-silent-catch -- Remote cancellation is best effort, and the local request settles below.
        notify("notifications/cancelled", { requestId: id }).catch(() => {});
        settle(
          caller?.aborted
            ? createAbortError(caller, `MCP ${method}`)
            : new Error(`MCP server ${label} timed out after ${timeoutMs} ms during ${method}`)
        );
      };
      if (deadline.aborted) return abort();
      deadline.addEventListener("abort", abort, { once: true });
      pending.set(id, settle);
    });
    transport
      .send({ jsonrpc: "2.0", id, method, params }, deadline)
      .catch((error: unknown) =>
        pending.get(id)?.(error instanceof Error ? error : new Error(String(error)))
      );
    const { result, error } = await response;
    if (error)
      throw new McpRpcError(
        typeof error.code === "number" ? error.code : -32603,
        String(error.message ?? "Unknown error").slice(0, 4096)
      );
    return result;
  };
  const close = async () => {
    fail(new Error(`MCP server ${label} is closed`));
    await transport.close();
  };

  const handshake = async (caller?: AbortSignal) => {
    const result = await attempt(
      "initialize",
      {
        protocolVersion: PROTOCOL_VERSIONS[0],
        capabilities: {},
        clientInfo: { name: "tubeless", version: "unversioned" },
      },
      caller
    );
    if (
      !isRecord(result) ||
      typeof result.protocolVersion !== "string" ||
      !PROTOCOL_VERSIONS.includes(result.protocolVersion)
    )
      throw new Error(`MCP server ${label} requires an unsupported protocol version`);
    await notify("notifications/initialized");
  };
  let stale = false;
  let renewal: Promise<void> | undefined;
  const renew = (caller?: AbortSignal) =>
    (renewal ??= handshake(caller)
      .then(() => {
        stale = false;
      })
      .finally(() => {
        renewal = undefined;
      }));
  const request = async (method: string, params: object, caller?: AbortSignal) => {
    if (stale) await renew(caller);
    try {
      return await attempt(method, params, caller);
    } catch (error) {
      if (!(error instanceof McpSessionExpiredError)) throw error;
      // A 404 means the server never ran this request, so sending it again is safe. A
      // superseded one arrived for a session a concurrent renewal already replaced,
      // so the current session is valid and only this request must be replayed.
      if (!error.superseded) {
        stale = true;
        await renew(caller);
      }
      return attempt(method, params, caller);
    }
  };

  try {
    await handshake(signal);
  } catch (error) {
    await close().catch(() => {});
    throw error;
  }
  return { request, close };
}
