import { describe, expect, it } from "vitest";
import { runHumanApprovalExample } from "../../examples/approvals/human-approvals.js";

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
});
