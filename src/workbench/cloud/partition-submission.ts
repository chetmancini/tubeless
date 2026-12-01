import {
  canonicalJsonValue,
  digestCanonicalJson,
  isJsonObject,
} from "../../utilities/canonical-json.js";
import {
  decodeNodeCheckPartitionPlan,
  type NodeCheckPartitionPlan,
} from "../../utilities/node-check-plan.js";
import { readCliFile, parseCliJson, type CliInputContext } from "../workbench-json-input.js";
import { versionAtLeast } from "../workbench-runtime.js";
import { CloudClientError } from "./protocol.js";

const PLAN_FILE_BYTES = 64 * 1024;

export interface PartitionSubmission {
  version: 1;
  plan: NodeCheckPartitionPlan;
  digest: string;
}

export async function readPartitionSubmission(
  path: string,
  context: CliInputContext
): Promise<PartitionSubmission> {
  const bytes = await readCliFile(
    path,
    context.cwd,
    PLAN_FILE_BYTES,
    "Partition plan",
    context.signal
  );
  if (bytes.length > PLAN_FILE_BYTES)
    throw new CloudClientError("Partition plan file exceeds 64 KiB.", "invalid_request");
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new CloudClientError("Partition plan must be valid UTF-8.", "invalid_request");
  }
  const input = parseCliJson(text, "Partition plan");
  let plan: NodeCheckPartitionPlan;
  try {
    plan = await decodeNodeCheckPartitionPlan(input);
  } catch {
    throw new CloudClientError(
      "Invalid partition plan. Pass a v1 plan from planNodeCheckPartitions.",
      "invalid_request"
    );
  }
  // The published partition digest uses this canonical hash after the same decoder.
  return { version: 1, plan, digest: await digestCanonicalJson(plan) };
}

export function unsupportedPartitions(): CloudClientError {
  return new CloudClientError(
    "This Cloud service does not advertise supported hosted partition v1.",
    "unsupported_capability"
  );
}

export function assertPartitionCapability(value: unknown, plan: NodeCheckPartitionPlan): void {
  const capability = isJsonObject(value) ? value.nodeCheckPartitions : undefined;
  if (
    !isJsonObject(capability) ||
    capability.version !== 1 ||
    capability.fileRequestVersion !== 1 ||
    capability.partitionPlanVersion !== plan.version
  )
    throw unsupportedPartitions();
  const { runtime, files, partitions, planBytes, evidenceBytes } = capability;
  const positive = (value: unknown): value is number =>
    typeof value === "number" && Number.isSafeInteger(value) && value > 0;
  if (
    !isJsonObject(runtime) ||
    !positive(files) ||
    !positive(partitions) ||
    !positive(planBytes) ||
    !positive(evidenceBytes) ||
    typeof runtime.tubeless !== "string" ||
    !/^\d+\.\d+\.\d+(?:\+[\w.-]+)?$/.test(runtime.tubeless)
  )
    throw new CloudClientError(
      "Cloud returned invalid hosted partition capability limits or runtime.",
      "invalid_response"
    );

  const { toolchain, source } = plan.inventory;
  if (
    runtime.platform !== toolchain.platform ||
    runtime.arch !== toolchain.arch ||
    runtime.node !== toolchain.node ||
    runtime.bun !== toolchain.bun ||
    !versionAtLeast(runtime.tubeless.split("+")[0], "0.4.10")
  )
    throw new CloudClientError(
      "Partition plan inventory does not match the advertised hosted runtime.",
      "invalid_request"
    );
  if (plan.timingContext !== null || source.commit !== null || source.treeSha !== null)
    throw new CloudClientError(
      "Hosted partition v1 requires unknown timing context and the original inventory with null commit and tree.",
      "invalid_request"
    );
  if (
    plan.inventory.files.length > files ||
    plan.partitions.length > partitions ||
    new TextEncoder().encode(JSON.stringify(canonicalJsonValue(plan))).length > planBytes
  )
    throw new CloudClientError(
      `Partition plan exceeds hosted limits of ${files} inventory files, ${partitions} partitions, or ${planBytes} canonical bytes.`,
      "invalid_request"
    );
}
