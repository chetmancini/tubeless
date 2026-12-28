import {
  checkReportCompleteness,
  type CheckReportResult,
} from "../../dist/utilities/check-report.js";

export const variants = ["pass", "assertion-failure"] as const;
export type Variant = (typeof variants)[number];
const revisions = {
  pass: {
    commit: "8c889d61991772b2942353a266197e11a79ec5b8",
    treeSha: "5a3cdc705eb48116d6dff2788373c06e76989842",
  },
  "assertion-failure": {
    commit: "a5b9b094c99476be6c19e8b8d34c0022370a1b5a",
    treeSha: "11064a27dc0618ce4ee90af4e826b8a07c014655",
  },
};

export const controlId = "portable-node-check-v1";
const repository = "chetmancini/tubeless";

export function workload(variant: Variant) {
  return {
    id: controlId as typeof controlId,
    variant,
    repository,
    ...revisions[variant],
    lockfileDigest: "o6aigou_MMjFfEGoQYWUPbCeo0pHl3K73p-sP5qJkvo",
    planDigest: "_EqTgmOsifwfbNwGxCbj7PK-iXNVK9eXXbTsRRggRrg",
  };
}

const representativeWorkloads = [
  {
    id: "vitepress-docs-v1",
    commit: "9b4a4a751e712b013035523d8e93ab207b49a79a",
    treeSha: "008e598bf36acad7358af3eae0c15112704aeb0e",
    lockfileDigest: "l5pRMLCS7CMSdYAolyEwaeUaRDXMv8isFaHVI2h-49M",
    planDigest: "8JGSzlVogpqdjDu9b_0JE9jRMjueqRnSNWEdTOE1Hog",
    test: { file: "docs-build.test.js", title: "renders the upstream VitePress guide" },
  },
  {
    id: "esbuild-source-map-v1",
    commit: "ed2ae81046c20d2ddd0723f425d6291cd70cd93f",
    treeSha: "aabb5df08501427dd848dad6222aff411be20e7c",
    lockfileDigest: "kW8NqiSb2vsgadMEZkGbUoLyqPXHwUXMVwtYrgpoYfw",
    planDigest: "JjDSmeNsxrxXpRfdKWdGIdPyfKf2FMiL-V1nJoNCNuY",
    test: { file: "source-map.test.mjs", title: "passes upstream esbuild source-map verification" },
  },
] as const;

export const workloadIds = [controlId, ...representativeWorkloads.map(({ id }) => id)] as const;
type WorkloadId = (typeof workloadIds)[number];
export type Workload = Omit<ReturnType<typeof workload>, "id"> & { id: WorkloadId };

export function selectWorkload(id: string, variant: string): Workload | undefined {
  const selected = variants.find((option) => option === variant);
  if (!selected) return;
  if (id === controlId) return workload(selected);
  if (selected !== "pass") return;
  const representative = representativeWorkloads.find((definition) => definition.id === id);
  if (!representative) return;
  const { test: _test, ...identity } = representative;
  return { ...identity, repository, variant: selected };
}

export function expectedOutcome(variant: Variant) {
  return variant === "pass" ? "passed" : "assertion-failure";
}

export function checkOutcome(
  identity: Workload,
  status: "completed" | "failed" | "cancelled",
  result: CheckReportResult | undefined
) {
  const representative = representativeWorkloads.find(({ id }) => id === identity.id);
  if (status === "completed" && !representative) return "passed";
  if (status === "cancelled") return "cancelled";
  if (result?.state !== "available") return "failed";
  const { report } = result;
  if (report.process?.status === "timed-out") return "timed-out";
  if (representative) {
    const [test] = report.tests;
    return status === "completed" &&
      checkReportCompleteness(report) === "complete" &&
      report.process.exitCode === 0 &&
      report.context.stepId === "test" &&
      report.failures.length === 0 &&
      report.tests.length === 1 &&
      test?.file === representative.test.file &&
      test.title === representative.test.title &&
      !test.ambiguous &&
      test.outcome === "passed" &&
      test.failures.length === 0
      ? "passed"
      : "failed";
  }
  if (
    report.completeness === "complete" &&
    report.process?.exitCode === 1 &&
    report.tests.some(
      (test) =>
        test.file === "app.test.js" &&
        test.title === "returns the expected answer" &&
        test.outcome === "failed" &&
        test.failures.some(({ message }) =>
          message.startsWith("AssertionError: expected 41 to be 42")
        )
    )
  )
    return "assertion-failure";
  return "failed";
}
