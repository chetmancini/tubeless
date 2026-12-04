import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

interface Manifest {
  devDependencies: Record<string, string>;
}

const root = JSON.parse(readFileSync("package.json", "utf8")) as Manifest;
const website = JSON.parse(readFileSync("website/package.json", "utf8")) as Manifest;

describe("workspace dependency pins", () => {
  it("type-checks the package and the docs site with one tsrs compiler", () => {
    expect(website.devDependencies.tsrs).toBe(root.devDependencies.tsrs);
  });

  it("keeps the docs site on the repository's Node type line", () => {
    expect(website.devDependencies["@types/node"]).toBe(root.devDependencies["@types/node"]);
  });
});
