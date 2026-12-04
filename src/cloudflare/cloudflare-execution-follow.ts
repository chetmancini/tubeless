import { executionFollowResponse } from "../hosting/execution/follow-response.js";
import type { ReadExecutionFollowPage } from "../hosting/execution/follow-store.js";
import { errorResponse } from "../studio/server/http.js";
import { serveHostedExecutionRequest, type HostedExecutionApi } from "../hosting/execution/http.js";

/** Connect the authenticated execution routes to Cloudflare's event stream. */
export async function serveExecutionRequest(
  request: Request,
  url: URL,
  {
    readFollowPage,
    ...api
  }: Omit<HostedExecutionApi, "origin" | "events"> & {
    readFollowPage: ReadExecutionFollowPage;
  }
): Promise<Response> {
  if (api.deployment.deploymentId === undefined)
    return errorResponse(
      503,
      "execution_api_not_configured",
      "The execution API requires a deploymentId.",
      "Set deploymentId on createCloudflareApp and redeploy."
    );
  return serveHostedExecutionRequest(request, url, {
    ...api,
    origin: url.origin,
    async events(id, cursor) {
      const page = await readFollowPage(id, cursor);
      return page ? executionFollowResponse(id, cursor, page, readFollowPage) : undefined;
    },
  });
}
