import * as fs from "fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { writeAtomicText } from "./atomic-text.js";

vi.mock("fs", { spy: true });

it("keeps overlapping writes in the same process on independent temporary files", async () => {
  const actualFs = await vi.importActual<typeof import("fs")>("fs");
  const dir = fs.mkdtempSync(join(tmpdir(), "atomic-text-test-"));
  const file = join(dir, "artifact.json");
  const first = '{"writer":"first"}\n';
  const second = '{"writer":"second"}\n';

  // Reproduce two same-PID writers: finish the second after the first writes its
  // temporary file, but before it renames. No worker scheduling race is needed.
  vi.mocked(fs.renameSync).mockImplementationOnce((source, destination) => {
    writeAtomicText(file, second);
    expect(fs.readFileSync(file, "utf8")).toBe(second);
    actualFs.renameSync(source, destination);
  });

  try {
    writeAtomicText(file, first);
    expect(fs.readFileSync(file, "utf8")).toBe(first);
    expect(fs.readdirSync(dir)).toEqual(["artifact.json"]);
  } finally {
    vi.mocked(fs.renameSync).mockRestore();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

it("rejects a competing temporary file without overwriting it or the destination", async () => {
  const actualFs = await vi.importActual<typeof import("fs")>("fs");
  const dir = fs.mkdtempSync(join(tmpdir(), "atomic-text-test-"));
  const file = join(dir, "artifact.json");
  actualFs.writeFileSync(file, "original");
  vi.mocked(fs.writeFileSync).mockImplementationOnce((temporary, contents, options) => {
    actualFs.writeFileSync(temporary, "competing writer");
    try {
      actualFs.writeFileSync(temporary, contents, options);
    } finally {
      expect(actualFs.readFileSync(temporary, "utf8")).toBe("competing writer");
    }
  });

  try {
    expect(() => writeAtomicText(file, "replacement")).toThrowError(
      expect.objectContaining({ code: "EEXIST" })
    );
    expect(actualFs.readFileSync(file, "utf8")).toBe("original");
  } finally {
    vi.mocked(fs.writeFileSync).mockRestore();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

it.each(["write", "rename"] as const)(
  "preserves the previous complete artifact and removes its temp file after a failed %s",
  async (operation) => {
    const actualFs = await vi.importActual<typeof import("fs")>("fs");
    const dir = fs.mkdtempSync(join(tmpdir(), "atomic-text-test-"));
    const file = join(dir, "artifact.json");
    actualFs.writeFileSync(file, "original");
    if (operation === "write") {
      vi.mocked(fs.writeFileSync).mockImplementationOnce((temporary, contents, options) => {
        actualFs.writeFileSync(temporary, contents, options);
        throw new Error("write failed");
      });
    } else {
      vi.mocked(fs.renameSync).mockImplementationOnce(() => {
        throw new Error("rename failed");
      });
    }
    try {
      expect(() => writeAtomicText(file, "replacement")).toThrow(`${operation} failed`);
      expect(actualFs.readdirSync(dir)).toEqual(["artifact.json"]);
      expect(actualFs.readFileSync(file, "utf8")).toBe("original");
    } finally {
      vi.restoreAllMocks();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
);
