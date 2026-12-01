import { STUDIO_API_PATH } from "../../studio/shared/api-paths.js";
import { parseStudioPayload, studioCommandsSchema } from "../../studio/shared/schema.js";
import { cancelBody, readBoundedBody } from "../../utilities/read-body.js";
import { terminalSafeText } from "../workbench-shared.js";
import { workerHeaders } from "./access.js";
import type { RemoteProcessContext } from "./process.js";
import type { RailwayRemote, WorkerRemote } from "./profiles.js";

const MAX_CATALOG_BYTES = 4 * 1024 * 1024;
type CatalogContext = RemoteProcessContext & { fetch?: typeof fetch };

function railwayHeaders(host: string, context: CatalogContext): Headers {
  if (!host.startsWith("https:")) throw new Error("Railway Studio requires an HTTPS origin.");
  const password = context.env.TUBELESS_STUDIO_PASSWORD;
  if (!password || !/^[0-9a-f]{64}$/.test(password))
    throw new Error("Set TUBELESS_STUDIO_PASSWORD to the Railway Studio admin password.");
  return new Headers({
    accept: "application/json",
    authorization: `Basic ${Buffer.from(`admin:${password}`).toString("base64")}`,
  });
}

async function readCatalog(destination: RailwayRemote | WorkerRemote, context: CatalogContext) {
  const { host, provider } = destination;
  const headers =
    provider === "railway"
      ? railwayHeaders(host, context)
      : await workerHeaders(host, context, destination.access);
  const signal = AbortSignal.any([context.signal, AbortSignal.timeout(15_000)]);
  const response = await (context.fetch ?? fetch)(host + STUDIO_API_PATH.commands, {
    headers,
    signal,
    credentials: "omit",
    redirect: "manual",
  });
  const { status } = response;
  if (status === 401 || status === 403 || (status >= 300 && status < 400)) {
    cancelBody(response.body);
    const auth = provider === "railway" ? "TUBELESS_STUDIO_PASSWORD" : "Cloudflare Access";
    throw new Error(
      `Could not access the pipeline catalog (HTTP ${status}). Check the host and ${auth}.`
    );
  }
  const isJson =
    response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() ===
    "application/json";
  if (status === 404 || status === 405 || (response.ok && !isJson)) {
    cancelBody(response.body);
    throw new Error(
      "The host does not serve a Tubeless pipeline catalog. Use the Studio origin or update the deployment."
    );
  }
  if (!response.ok) {
    cancelBody(response.body);
    throw new Error(`Could not read the pipeline catalog (HTTP ${status}).`);
  }
  const bytes = await readBoundedBody(response.body, MAX_CATALOG_BYTES, signal);
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new Error("The host returned invalid pipeline catalog JSON.");
  }
  const catalog = parseStudioPayload(studioCommandsSchema, raw);
  if (!catalog) throw new Error("The host returned an invalid pipeline catalog.");
  return catalog;
}

export async function connectRailway(host: string, context: CatalogContext) {
  const destination = { provider: "railway", host } as const;
  const catalog = await readCatalog(destination, context);
  return {
    destination,
    displayName: catalog.projectId ?? new URL(host).hostname.split(".")[0],
    studio: host,
  };
}

export async function listRemotePipelines(
  destination: RailwayRemote | WorkerRemote,
  json: boolean | undefined,
  context: CatalogContext
): Promise<void> {
  const catalog = await readCatalog(destination, context);
  const { stdout } = context.io;
  if (json) {
    stdout.write(JSON.stringify(catalog) + "\n");
    return;
  }
  if (catalog.commands.length === 0) stdout.write("No launchable pipelines on this deployment.\n");
  for (const { id, name, description } of catalog.commands) {
    const row = description ? [id, name, description] : [id, name];
    stdout.write(row.map(terminalSafeText).join("  ") + "\n");
  }
}
