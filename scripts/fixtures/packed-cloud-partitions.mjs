import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const fixture = JSON.parse(
  await readFile(
    new URL("../../fixtures/cloud-hosted-partitions/v1/node-check.json", import.meta.url),
    "utf8"
  )
);

const profile = {
  version: 1,
  fileRequestVersion: 1,
  partitionPlanVersion: 1,
  runtime: { platform: "linux", arch: "x64", node: "24.22.1", bun: "1.4.4", tubeless: "0.4.10" },
  files: 8,
  partitions: 4,
  planBytes: 4096,
  evidenceBytes: 16384,
};
const capabilities = {
  method: "GET",
  path: "/api/v1/capabilities",
  responseBody: { nodeCheckPartitions: profile },
};

function summary({ admission: { plan, digest }, evidence }, outcome = "pending") {
  const coverageComplete = outcome === "subset-passed" || outcome === "full-passed";
  return {
    version: 1,
    mode: plan.request.mode,
    outcome,
    coverageComplete,
    stepId: plan.request.stepId,
    planDigest: plan.inventory.planDigest,
    partitionPlanDigest: digest,
    inventoryDigest: plan.inventoryDigest,
    requestDigest: plan.requestDigest,
    ...(outcome === "pending"
      ? {}
      : {
          evidenceDigest: "A".repeat(43),
          attempt: "fixture-attempt",
          generation: "fixture-generation",
        }),
    partitions: plan.partitions.map(({ id, files }, index) => {
      const record = evidence[index];
      return {
        id,
        requestDigest: (record ?? fixture["full-pass"].evidence[index]).requestDigest,
        files: files.map(({ path }) => path),
        ...(outcome === "pending" || !record
          ? {}
          : {
              inventoryDigest: record.inventoryDigest,
              nativeOutcome: record.process.status,
              exitCode: record.process.exitCode,
              completion: record.execution,
            }),
      };
    }),
  };
}

export async function verifyPackedCloudPartitions({
  execute,
  command,
  origin,
  automationToken,
  root,
  base,
  run,
}) {
  const source = { kind: "main", commit: "a".repeat(40) };
  const flags = ["--workspace", "workspace", "--host", origin];
  const planPath = join(root, "partition.json");
  const save = (name) =>
    writeFile(planPath, JSON.stringify(fixture[name].admission.plan, null, 2) + "\n".repeat(4096));
  const runArgs = ["cloud", "run", "--id", run.pipelineId, ...flags, "--partition-plan", planPath];
  const key = "packed.partition";
  const intentArgs = [...runArgs, "--idempotency-key", key, "--source", JSON.stringify(source)];
  const args = [...intentArgs, "--detach", "--json"];
  const selected = fixture.selected;
  await save("selected");
  assert.ok(
    (await readFile(planPath)).length > profile.planBytes,
    "Pretty plan should exceed the canonical cap"
  );

  const { finishedAt: _finishedAt, result: _result, ...runFields } = run;
  const pending = {
    ...runFields,
    status: "queued",
    commit: source.commit,
    partitionCheck: summary(selected),
  };
  const admission = {
    method: "POST",
    path: `${base}/runs`,
    key,
    requestBody: {
      pipelineId: run.pipelineId,
      input: {},
      source,
      nodeCheckPartitions: selected.admission,
    },
    status: 202,
    responseBody: pending,
  };
  // A run-only grant never needs session, pipeline inventory, or automation read discovery.
  assert.deepEqual(
    await command(
      args,
      [
        capabilities,
        { ...admission, disconnect: true, beforeDisconnect: () => save("full-pass") },
        admission,
      ],
      automationToken
    ),
    pending
  );

  const conflict = (requestBody) => ({
    ...admission,
    requestBody,
    status: 409,
    responseBody: { error: { code: "conflict", message: "Run intent conflicts." } },
  });
  const changedPlan = await execute(
    args,
    [
      capabilities,
      conflict({
        ...admission.requestBody,
        nodeCheckPartitions: fixture["full-pass"].admission,
      }),
    ],
    automationToken,
    { exit: 6 }
  );
  assert.match(changedPlan.stderr, /Run intent conflicts/);
  await save("selected");
  const pr = {
    kind: "pull_request",
    number: 19,
    headSha: "1".repeat(40),
    baseSha: "2".repeat(40),
    mergeSha: "3".repeat(40),
  };
  const changedSource = args.map((arg) =>
    arg === JSON.stringify(source) ? JSON.stringify(pr) : arg
  );
  await execute(
    changedSource,
    [
      capabilities,
      conflict({
        ...admission.requestBody,
        source: pr,
      }),
    ],
    automationToken,
    { exit: 6 }
  );
  await writeFile(join(root, "pipeline-empty.json"), "{}");
  assert.deepEqual(
    await command(
      [...args, "--input-file", "pipeline-empty.json"],
      [capabilities, admission],
      automationToken
    ),
    pending
  );

  for (const [responseBody, status, exit, error] of [
    [{}, 200, 2, /does not advertise/],
    [{ nodeCheckPartitions: null }, 200, 2, /does not advertise/],
    [{}, 404, 2, /does not advertise/],
    [{ error: { code: "forbidden", message: "Credential denied." } }, 403, 2, /Credential denied/],
    [{ nodeCheckPartitions: { ...profile, fileRequestVersion: 2 } }, 200, 2, /does not advertise/],
    [
      { nodeCheckPartitions: { ...profile, partitions: 0 } },
      200,
      2,
      /invalid hosted partition capability/,
    ],
    [{ nodeCheckPartitions: { ...profile, planBytes: 1024 } }, 200, 4, /1024 canonical bytes/],
    [{ nodeCheckPartitions: { ...profile, files: 2 } }, 200, 4, /2 inventory files/],
    [{ nodeCheckPartitions: { ...profile, partitions: 1 } }, 200, 4, /1 partitions/],
    [
      { nodeCheckPartitions: { ...profile, runtime: { ...profile.runtime, node: "24.22.0" } } },
      200,
      4,
      /advertised hosted runtime/,
    ],
  ]) {
    const rejected = await execute(
      args,
      [{ ...capabilities, responseBody, status }],
      automationToken,
      { exit }
    );
    assert.match(rejected.stderr, error);
    assert.equal(rejected.stdout, "");
    assert.doesNotMatch(rejected.stderr, /Admission could not be confirmed/);
  }
  for (const [localArgs, exit, error] of [
    [[...runArgs, "--ref", source.commit], 1, /immutable main or pull_request/],
    [
      [...runArgs, "--source", JSON.stringify({ kind: "ref", ref: source.commit })],
      4,
      /immutable main or pull_request/,
    ],
  ]) {
    assert.match((await execute(localArgs, [], automationToken, { exit })).stderr, error);
  }
  await writeFile(join(root, "pipeline-input.json"), '{"enabled":true}');
  assert.match(
    (
      await execute([...args, "--input-file", "pipeline-input.json"], [], automationToken, {
        exit: 4,
      })
    ).stderr,
    /require empty pipeline input/
  );
  for (const [contents, error] of [
    ["{", /must be valid JSON/],
    [JSON.stringify(selected.admission), /Invalid partition plan/],
    [" ".repeat(65537), /file exceeds 64 KiB/],
    [Buffer.from([255]), /valid UTF-8/],
  ]) {
    await writeFile(planPath, contents);
    assert.match((await execute(args, [], automationToken, { exit: 4 })).stderr, error);
  }
  await save("selected");
  for (const responseBody of [
    { ...pending, partitionCheck: undefined },
    {
      ...pending,
      partitionCheck: {
        ...pending.partitionCheck,
        partitionPlanDigest: fixture["full-pass"].admission.digest,
      },
    },
  ]) {
    const unconfirmed = await execute(
      args,
      [capabilities, { ...admission, responseBody }],
      automationToken,
      { exit: 2 }
    );
    assert.match(unconfirmed.stderr, /did not confirm the requested hosted partition plan/);
    assert.match(
      unconfirmed.stderr,
      /identical input and source selection .* and --partition-plan contents/
    );
    assert.equal(unconfirmed.stdout, "");
  }

  const path = `${base}/runs/${run.id}`;
  const read = (responseBody) => ({ method: "GET", path, responseBody });
  const inspect = ["cloud", "inspect", run.id, ...flags];
  const follow = ["cloud", "follow", run.id, ...flags, "--poll"];
  for (const [name, status, outcome, scope, exit] of [
    ["selected", "completed", "subset-passed", "selected subset", 0],
    ["full-pass", "completed", "full-passed", "full suite", 0],
    ["full-fail", "failed", "failed", "full suite", 6],
  ]) {
    const terminal = { ...pending, status, partitionCheck: summary(fixture[name], outcome) };
    assert.deepEqual(
      await command([...inspect, "--json"], [read(terminal)], automationToken),
      terminal
    );
    const label = `Partition check (${scope}): ${outcome}`;
    assert.ok((await execute(inspect, [read(terminal)], automationToken)).stdout.includes(label));
    assert.ok(
      (await execute(follow, [read(terminal)], automationToken, { exit })).stdout.includes(label)
    );
    if (name !== "selected") continue;
    assert.deepEqual(
      await command(
        [...intentArgs, "--poll", "--json"],
        [capabilities, admission, read(terminal)],
        automationToken
      ),
      terminal
    );
    const retainedLogs = await command(
      ["cloud", "logs", run.id, "--follow", "--poll", "--json", ...flags],
      [read(terminal)],
      automationToken
    );
    assert.deepEqual(retainedLogs.partitionCheck, terminal.partitionCheck);
    const followAccess = {
      method: "GET",
      path: `${base}/automation`,
      responseBody: {
        workspaceId: "workspace",
        principalId: "fixture",
        scopes: ["read", "run"],
        runFollowing: { version: 1, transport: "ndjson" },
      },
    };
    const runEvent = (type, status, cursor) =>
      JSON.stringify({
        version: 1,
        workspaceId: "workspace",
        runId: run.id,
        cursor,
        type,
        payload: {
          run: {
            id: run.id,
            pipelineId: run.pipelineId,
            pipelineName: run.pipelineName,
            status,
            createdAt: run.createdAt,
            durationMs: run.durationMs,
          },
          ...(type === "terminal" ? { outcome: status } : {}),
        },
      }) + "\n";
    const stream = {
      method: "GET",
      path: `${path}/events`,
      contentType: "application/x-ndjson",
      accept: "application/x-ndjson",
      raw: runEvent("snapshot", "queued", "partition-0"),
    };
    assert.deepEqual(
      await command(
        [...intentArgs, "--json"],
        [
          capabilities,
          admission,
          followAccess,
          stream,
          {
            ...stream,
            path: `${stream.path}?cursor=partition-0`,
            raw: stream.raw + runEvent("terminal", "completed", "partition-1"),
          },
          read(terminal),
        ],
        automationToken
      ),
      terminal
    );
    const inconsistent = {
      ...terminal,
      partitionCheck: { ...terminal.partitionCheck, outcome: "full-passed" },
    };
    await execute(follow, [read(inconsistent)], automationToken, { exit: 2 });
    const stripped = { ...terminal, partitionCheck: undefined };
    const lost = await execute(
      [...intentArgs, "--poll"],
      [capabilities, admission, read(stripped)],
      automationToken,
      { exit: 2 }
    );
    assert.match(lost.stderr, /did not retain the admitted partition check/);
  }
  const manifest = await execute(
    ["cloud", "manifest", run.id, "--output", "partition-manifest.json", ...flags],
    [
      {
        method: "GET",
        path: `${path}/reproduction`,
        status: 422,
        responseBody: {
          error: {
            code: "invalid_request",
            message: "Reproduction manifest v1 does not support file-aware checks.",
          },
        },
      },
    ],
    automationToken,
    { exit: 4 }
  );
  assert.match(manifest.stderr, /Reproduction manifest v1 does not support file-aware checks/);
  await assert.rejects(readFile(join(root, "partition-manifest.json")), { code: "ENOENT" });
}
