import { railwayHeaders, workerHeaders } from "./access.js";
import type { RemoteProcessContext } from "./process.js";
import type { RailwayRemote, WorkerRemote } from "./profiles.js";

export type StudioRemote = RailwayRemote | WorkerRemote;
export type StudioRemoteContext = RemoteProcessContext & { fetch?: typeof fetch };

export async function connectStudioTransport(
  destination: StudioRemote,
  context: StudioRemoteContext
) {
  const { host } = destination;
  const headers =
    destination.provider === "railway"
      ? railwayHeaders(host, context)
      : await workerHeaders(host, context, destination.access);
  const fetcher = context.fetch ?? fetch;

  return {
    headers,
    async request(path: string, init?: RequestInit, timeoutMs = 15_000) {
      const signal = AbortSignal.any([context.signal, AbortSignal.timeout(timeoutMs)]);
      const requestHeaders = new Headers(headers);
      new Headers(init?.headers).forEach((value, name) => requestHeaders.set(name, value));
      const response = await fetcher(host + path, {
        ...init,
        headers: requestHeaders,
        credentials: "omit",
        redirect: "manual",
        signal,
      });
      return { response, signal };
    },
  };
}

export type StudioRemoteTransport = Awaited<ReturnType<typeof connectStudioTransport>>;
