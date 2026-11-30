import type { StudioSnapshot } from "../transport.js";

export function activitySuccessRate(
  snapshot: Pick<StudioSnapshot, "completedRunCount" | "failedRunCount">
): number | undefined {
  const terminal = snapshot.completedRunCount + snapshot.failedRunCount;
  return terminal ? Math.round((snapshot.completedRunCount / terminal) * 100) : undefined;
}

const countFormat = new Intl.NumberFormat();

export function ActivityOverview({ snapshot }: { snapshot: StudioSnapshot }) {
  const successRate = activitySuccessRate(snapshot);
  return (
    <dl class="activity-overview" aria-label="Run totals">
      <div>
        <dt>Running</dt>
        <dd>{countFormat.format(snapshot.activeRunCount)}</dd>
      </div>
      <div>
        <dt>Recorded runs</dt>
        <dd>{countFormat.format(snapshot.runCount)}</dd>
      </div>
      <div>
        <dt>Success rate</dt>
        <dd>
          {successRate === undefined ? (
            <span title="No completed or failed runs">—</span>
          ) : (
            `${successRate}%`
          )}
        </dd>
      </div>
    </dl>
  );
}
