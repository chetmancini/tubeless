import { STUDIO_API_PATH } from "../../studio/shared/api-paths.js";
import { parseStudioPayload, studioCommandsSchema } from "../../studio/shared/schema.js";
import { BodyLimitError, cancelBody, readBoundedJson } from "../../utilities/read-body.js";
import { terminalSafeText } from "../workbench-shared.js";
import {
  connectStudioTransport,
  type StudioRemote,
  type StudioRemoteContext,
} from "./transport.js";

const MAX_CATALOG_BYTES = 4 * 1024 * 1024;

async function readCatalog(destination: StudioRemote, context: StudioRemoteContext) {
  const { provider } = destination;
  const transport = await connectStudioTransport(destination, context);
  const { response, signal } = await transport.request(STUDIO_API_PATH.commands);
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
  let raw: unknown;
  try {
    raw = await readBoundedJson(response.body, MAX_CATALOG_BYTES, signal);
  } catch (error) {
    if (error instanceof BodyLimitError) throw error;
    throw new Error("The host returned invalid pipeline catalog JSON.");
  }
  const catalog = parseStudioPayload(studioCommandsSchema, raw);
  if (!catalog) throw new Error("The host returned an invalid pipeline catalog.");
  return catalog;
}

export async function connectRailway(host: string, context: StudioRemoteContext) {
  const destination = { provider: "railway", host } as const;
  const catalog = await readCatalog(destination, context);
  return {
    destination,
    displayName: catalog.projectId ?? new URL(host).hostname.split(".")[0],
    studio: host,
  };
}

export async function listRemotePipelines(
  destination: StudioRemote,
  json: boolean | undefined,
  context: StudioRemoteContext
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
