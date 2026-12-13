import { renderToString } from "preact-render-to-string";
import { expect, it } from "vitest";
import { studioSnapshot } from "../../server/listener.test-support.js";
import { STUDIO_PIPELINE_RECENT_RUNS } from "../../shared/limits.js";
import { run, step } from "../graph/graph.test-support.js";
import { ActivityPage, activitySuccessRate } from "./activity-overview.js";
import { pipelineCatalog } from "../pipeline-catalog.js";

const records = [
  run({ runId: "healthy-old", pipelineId: "a-healthy", startedAtMs: 1, status: "failed" }),
  run({ runId: "healthy-new", pipelineId: "a-healthy", startedAtMs: 2, status: "completed" }),
  run({
    runId: "failing",
    pipelineId: "z-failing",
    startedAtMs: 3,
    durationMs: 852,
    status: "failed",
  }),
  run({
    runId: "active",
    pipelineId: "z-failing",
    startedAtMs: 4,
    steps: [
      step("fetch", "running", {
        name: "Fetch records",
        progress: { completed: 1, message: "East region" },
      }),
    ],
  }),
  ...Array.from({ length: STUDIO_PIPELINE_RECENT_RUNS - 1 }, (_, index) =>
    run({ runId: `active-${index}`, pipelineId: "z-failing", startedAtMs: index + 5 })
  ),
];
const snapshot = studioSnapshot(records);
const { pipelines } = pipelineCatalog(
  [{ id: "a-healthy", name: "Healthy", canPlan: false, parameters: [] }],
  snapshot.pipelines
);

function activity(history: boolean) {
  return renderToString(
    <ActivityPage
      snapshot={{ ...snapshot, runs: [], matchingRootCount: 0 }}
      pipelines={pipelines}
      history={history}
      listCurrent
      filtering
      nowMs={5_004}
      pipelineName={(id) => id}
      href="https://example.test/admin/studio/?keep=1"
      onNavigate={() => {}}
      onPage={() => {}}
      onLaunch={() => {}}
    />
  );
}

it("shows global live work and links to a failure older than the visible runs", () => {
  const markup = activity(false);
  expect(markup).toContain("Fetch records");
  expect(markup).toContain("East region");
  expect(markup).toContain("5.0 s");
  expect(markup).toContain('href="https://example.test/admin/studio/?keep=1&amp;tab=history"');
  expect(markup).toContain(
    'href="https://example.test/admin/studio/?keep=1&amp;pipeline=z-failing&amp;run=failing"'
  );
  expect(markup).toContain('aria-label="Open latest failed run for z-failing"');
  expect(markup).not.toContain('aria-label="Open z-failing run failing: failed"');
  expect(markup).not.toContain('aria-label="Open latest failed run for Healthy"');
  expect(markup.indexOf("Open latest failed run")).toBeLessThan(
    markup.indexOf("Open latest completed run")
  );
});

it("shows the actual finished run timing and only offers registered commands", () => {
  const markup = activity(false);
  expect(markup).toContain('datetime="1970-01-01T00:00:00.003Z"');
  expect(markup).toContain("852 ms");
  expect(markup).toContain('aria-label="Run Healthy"');
  expect(markup).not.toContain('aria-label="Run z-failing"');
});

it("keeps a separate searchable history even when the current filter matches no runs", () => {
  const markup = activity(true);
  expect(markup).toContain("No matching runs");
  expect(markup).not.toContain("Fetch records");
  expect(markup).not.toContain('id="studio-board-heading"');
});

it("reports a success rate only when runs have completed or failed", () => {
  expect(activitySuccessRate({ completedRunCount: 0, failedRunCount: 0 })).toBeUndefined();
  expect(activitySuccessRate({ completedRunCount: 0, failedRunCount: 4 })).toBe(0);
  expect(activitySuccessRate({ completedRunCount: 9, failedRunCount: 4 })).toBe(69);
});
