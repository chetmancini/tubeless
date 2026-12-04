import { cancelBody, readBodyChunks } from "../utilities/read-body.js";
import { EventStreamError, readEventStream } from "./event-stream.js";
import {
  isRecord,
  MAX_MESSAGE_BYTES,
  McpSessionExpiredError,
  parseMessage,
  type McpTransport,
  type McpTransportEvents,
} from "./mcp-protocol.js";

/** A remote server reached over Streamable HTTP. */
export interface McpHttpOptions {
  readonly url: string | URL;
  /** Sent with every request, for example an Authorization header. */
  readonly headers?: Readonly<Record<string, string>>;
}

/** Yield the JSON-RPC messages carried by a JSON body or by `data` fields of an event stream. */
async function* messages(response: Response, signal: AbortSignal) {
  if (!response.body) return;
  if (!(response.headers.get("content-type") ?? "").includes("text/event-stream")) {
    const decoder = new TextDecoder();
    let body = "";
    let bytes = 0;
    for await (const chunk of readBodyChunks(response.body, signal)) {
      bytes += chunk.byteLength;
      if (bytes > MAX_MESSAGE_BYTES) throw new Error("MCP response exceeds 16 MiB");
      body += decoder.decode(chunk, { stream: true });
    }
    body += decoder.decode();
    if (body.trim()) yield parseMessage(body);
    return;
  }
  try {
    for await (const data of readEventStream(response.body, signal, {
      maxStreamBytes: MAX_MESSAGE_BYTES,
    })) {
      if (data) yield parseMessage(data);
    }
  } catch (error) {
    if (error instanceof EventStreamError) throw new Error("MCP response exceeds 16 MiB");
    throw error;
  }
}

/** Streamable HTTP: each message is a POST whose JSON or event-stream body carries replies. */
export function httpTransport(
  label: string,
  options: McpHttpOptions,
  events: Pick<McpTransportEvents, "receive">
): McpTransport {
  const url = new URL(options.url);
  if (!["https:", "http:"].includes(url.protocol))
    throw new Error(`MCP server ${label} requires an HTTP or HTTPS URL`);
  const lifetime = new AbortController();
  let closing: Promise<void> | undefined;
  let session: string | undefined;
  let version: string | undefined;
  const headers = () => ({
    ...options.headers,
    Accept: "application/json, text/event-stream",
    "Content-Type": "application/json",
    ...(session === undefined ? {} : { "Mcp-Session-Id": session }),
    ...(version === undefined ? {} : { "MCP-Protocol-Version": version }),
  });
  return {
    async send(message, signal) {
      if (lifetime.signal.aborted) throw new Error(`MCP server ${label} is closed`);
      const sent = session;
      const requestSignal = AbortSignal.any([signal, lifetime.signal]);
      const response = await fetch(url, {
        method: "POST",
        redirect: "manual",
        headers: headers(),
        body: JSON.stringify(message),
        signal: requestSignal,
      });
      if (!response.ok) {
        cancelBody(response.body);
        if (response.status === 404 && sent !== undefined) {
          // A 404 for an id a concurrent renewal already replaced leaves the
          // fresh session intact; only the request failed, so it must be replayed.
          const superseded = session !== undefined && session !== sent;
          if (!superseded) {
            session = undefined;
            version = undefined;
          }
          throw new McpSessionExpiredError(label, superseded);
        }
        throw new Error(`MCP server ${label} failed (HTTP ${response.status})`);
      }
      session = response.headers.get("mcp-session-id") ?? session;
      let answered = message.id === undefined;
      for await (const reply of messages(response, requestSignal)) {
        if (reply.id === message.id && reply.method === undefined) {
          answered = true;
          if (message.method === "initialize" && isRecord(reply.result))
            version = String(reply.result.protocolVersion);
        }
        events.receive(reply);
        if (answered && message.id !== undefined) break;
      }
      if (!answered) throw new Error(`MCP server ${label} closed the stream without a response`);
    },
    close() {
      closing ??= (async () => {
        lifetime.abort();
        if (session === undefined) return;
        // Servers may refuse explicit termination with 405; the session then expires on its own.
        await fetch(url, {
          method: "DELETE",
          redirect: "manual",
          headers: headers(),
          signal: AbortSignal.timeout(5_000),
        })
          .then((response) => cancelBody(response.body))
          .catch(() => {});
        session = undefined;
      })();
      return closing;
    },
  };
}
