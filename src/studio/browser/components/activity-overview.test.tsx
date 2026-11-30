import { renderToString } from "preact-render-to-string";
import { expect, it } from "vitest";
import { studioSnapshot } from "../../server/listener.test-support.js";
import { run, step } from "../graph/graph.test-support.js";
import { ActivityPage } from "./activity-overview.js";
import { railPipelines } from "./rail.js";

const records = [
  run({ runId: "healthy-old", pipelineId: "a-healthy", startedAtMs: 1, status: "failed" }),
  run({ runId: "healthy-new", pipelineId: "a-healthy", startedAtMs: 2, status: "completed" }),
  run({ runId: "failing", pipelineId: "z-failing", startedAtMs: 3, status: "failed" }),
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
];
const snapshot = studioSnapshot(records);
const { pipelines } = railPipelines([], snapshot.pipelines);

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
    />
  );
}

it("shows global live work and the most recent finished failure despite a filtered history", () => {
  const markup = activity(false);
  expect(markup).toContain("Fetch records");
  expect(markup).toContain("East region");
  expect(markup).toContain("5.0 s");
  expect(markup).toContain('href="https://example.test/admin/studio/?keep=1&amp;tab=history"');
  expect(markup).toContain(
    'href="https://example.test/admin/studio/?keep=1&amp;pipeline=z-failing&amp;run=failing"'
  );
  expect(markup).toContain('aria-label="Open latest failed run for z-failing"');
  expect(markup).not.toContain('aria-label="Open latest failed run for a-healthy"');
  expect(markup.indexOf("Open latest failed run")).toBeLessThan(
    markup.indexOf("Open latest completed run")
  );
});

it("keeps a separate searchable history even when the current filter matches no runs", () => {
  const markup = activity(true);
  expect(markup).toContain("No matching runs");
  expect(markup).not.toContain("Fetch records");
  expect(markup).not.toContain('id="studio-board-heading"');
});
