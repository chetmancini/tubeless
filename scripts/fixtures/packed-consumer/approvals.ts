// Type-checked only: never executed.
import {
  consumeHumanApproval,
  createMemoryHumanApprovalStore,
  HumanApprovalError,
  waitForHumanApproval,
  waitForHumanApprovalGroup,
  type HumanApprovalReceipt,
  type HumanApprovalRecord,
  type HumanApprovalRequest,
  type HumanApprovalRequestInput,
  type HumanApprovalStore,
} from "tubeless/approvals";

const store: HumanApprovalStore<{ readonly note?: string }> = createMemoryHumanApprovalStore();
const input: HumanApprovalRequestInput = {
  requestId: "deploy-1",
  account: "acct:prod",
  action: { kind: "deploy", service: "api" },
  preview: { summary: "Deploy api" },
};
const receiptPromise: Promise<HumanApprovalReceipt<{ readonly note?: string }>> =
  waitForHumanApproval(store, input, { runId: "run-1" });
const groupPromise: Promise<readonly HumanApprovalReceipt<{ readonly note?: string }>[]> =
  waitForHumanApprovalGroup(store, "batch-1", [input], { runId: "run-1" });
const consumedPromise: Promise<HumanApprovalReceipt<{ readonly note?: string }>> =
  consumeHumanApproval(store, { receiptId: "rcpt-1" }, input, "deploy-1", { runId: "run-1" });
const recordPromise: Promise<HumanApprovalRecord<{ readonly note?: string }> | undefined> =
  store.get("deploy-1");
const checkRequest = (request: HumanApprovalRequest): string => request.binding;
const err = new HumanApprovalError("TUBELESS_APPROVAL_DENIED", "Denied");
void [receiptPromise, groupPromise, consumedPromise, recordPromise, checkRequest, err.code];
