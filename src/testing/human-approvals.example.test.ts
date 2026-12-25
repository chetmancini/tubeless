import { describe, expect, it } from "vitest";
import {
  createMemoryHumanApprovalStore,
  type HumanApprovalRecord,
  type HumanApprovalStore,
} from "tubeless";
import {
  createApprovedDeployPipeline,
  runHumanApprovalExample,
} from "../../examples/approvals/human-approvals.js";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("human approvals example", () => {
  it("runs request-bound approvals, grouped reviews, standing permissions, and human wait timing", async () => {
    const { run, group, groupDecisions, standingAuth } = await runHumanApprovalExample();

    expect(run.status).toBe("completed");
    expect(run.finalized && run.value).toMatchObject({
      releaseId: "api@v2.4.0",
      account: "acct:prod-us",
    });
    expect(run.humanWaitMs).toBe(3_000);
    expect(run.activeDurationMs).toBe(25);

    expect(group.items.map(({ account, action }) => ({ account, action }))).toEqual([
      { account: "acct:prod-us", action: { kind: "scale", replicas: 4 } },
      { account: "acct:prod-eu", action: { kind: "scale", replicas: 4 } },
    ]);
    expect(groupDecisions.map(({ requestId, decision }) => [requestId, decision])).toEqual([
      ["scale-us", "approved"],
      ["scale-eu", "denied"],
    ]);
    expect(standingAuth.kind).toBe("standing");
  });

  it("allows a second intentional deployment on the same retained approval store", async () => {
    const baseStore = createMemoryHumanApprovalStore<{ readonly note?: string }>();
    let onOpen: (record: HumanApprovalRecord<{ readonly note?: string }>) => void = () => {};
    const store: HumanApprovalStore<{ readonly note?: string }> = {
      ...baseStore,
      open: async (request) => {
        const record = await baseStore.open(request);
        onOpen(record);
        return record;
      },
    };
    const pipeline = createApprovedDeployPipeline(
      store,
      async (change) => `${change.service}@${change.tag}`
    );
    const change = { account: "acct:prod-us", service: "api", tag: "v2.4.0" };

    for (const tag of ["v2.4.0", "v2.4.0", "v2.4.1"]) {
      const opened = deferred<HumanApprovalRecord<{ readonly note?: string }>>();
      onOpen = opened.resolve;
      const running = pipeline.run({ ...change, tag });
      const pending = await opened.promise;
      await baseStore.respond({
        requestId: pending.request.requestId,
        revision: pending.request.revision,
        binding: pending.request.binding,
        decision: "approved",
      });
      const result = await running;
      expect(result.status).toBe("completed");
      expect(result.value?.releaseId).toBe(`api@${tag}`);
    }
  });
});
