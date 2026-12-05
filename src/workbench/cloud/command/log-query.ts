import { writeCloudLog } from "../follow.js";
import type { RunLogQueryPage } from "../log-query.js";
import { CloudClientError } from "../protocol.js";
import type { CloudContext } from "../shared.js";

export interface QueryLogsAction {
  kind: "query-logs";
  runId: string;
  filters: URLSearchParams;
  after: number;
}

export async function queryLogs(
  { client, workspace, io, json, output, signal }: CloudContext,
  { runId, filters, after: start }: QueryLogsAction
): Promise<number> {
  const logs: RunLogQueryPage["logs"] = [];
  let after = start;
  let truncated = false;
  let bytes = 0;
  let page: RunLogQueryPage;
  do {
    page = await client.queryLogs(workspace, runId, filters, after);
    after = page.nextCursor;
    truncated ||= page.truncated;
    if (json) {
      bytes += Buffer.byteLength(JSON.stringify(page.logs));
      if (bytes > 4 * 1024 * 1024)
        throw new CloudClientError(
          "Cloud log query exceeds the JSON output limit. Narrow the filters or use text output.",
          "invalid_response"
        );
      logs.push(...page.logs);
    } else {
      for (const log of page.logs) await writeCloudLog(io.stdout, log, output.text, signal);
    }
  } while (page.hasMore);
  if (json) io.stdout.write(`${output.json({ ...page, logs, truncated })}\n`);
  else {
    if (truncated) io.stderr.write("Some source logs were omitted or truncated.\n");
    if (!page.complete) io.stderr.write(`More output may arrive. Resume with --after ${after}.\n`);
  }
  return 0;
}
