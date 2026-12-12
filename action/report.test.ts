import { describe, expect, it } from "vitest";
import { renderReport, stickyMarker, type CommandResult } from "./report.js";

const ok = (stdout: string): CommandResult => ({ stdout, stderr: "", exitCode: 0 });

describe("action report", () => {
  it("renders the plan, Mermaid graph, and footer", () => {
    const report = renderReport({
      pipeline: "examples/typed-import.ts",
      mode: "plan",
      plan: ok("import: plan\n  load-rows"),
      graph: ok('flowchart TD\n  load-rows["Load"]'),
    });
    expect(report).toContain(stickyMarker("examples/typed-import.ts"));
    expect(report).toContain("```text\nimport: plan\n  load-rows\n```");
    expect(report).toContain('```mermaid\nflowchart TD\n  load-rows["Load"]\n```');
    expect(report).toContain("https://tubeless.io");
    expect(report.trimEnd()).toMatch(/\(https:\/\/cloud\.tubeless\.io\)$/u);
  });

  it("includes dry-run execution output and a stable sticky marker", () => {
    const report = renderReport({
      pipeline: "a-->b",
      mode: "dry-run",
      plan: ok("dry plan"),
      graph: ok("flowchart LR"),
      execution: { stdout: "preview", stderr: "warn", exitCode: 0 },
    });
    expect(stickyMarker("a-->b")).toBe('<!-- tubeless-action pipeline="a->b" -->');
    expect(stickyMarker('foo----"bar"')).toBe('<!-- tubeless-action pipeline="foo-_bar_" -->');
    expect(report).toContain('<!-- tubeless-action pipeline="a->b" -->');
    expect(report).toContain("### Dry run");
    expect(report).toContain("preview\nwarn");
  });
});
