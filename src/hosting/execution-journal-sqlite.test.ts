import { describe, expect, it } from "vitest";
import { createFakeDurableStorage } from "../cloudflare/cloudflare-storage.test-support.js";
import { SqliteExecutionJournal, SqliteJournalRecords } from "./execution-journal-sqlite.js";

it("persists lossless bindings and void completions while fencing the previous owner", async () => {
  const storage = createFakeDurableStorage();
  const journal = new SqliteExecutionJournal(storage);
  expect(journal.advance(1000)).toEqual({ generation: 1, deadlineAtMs: 1000 });
  const first = journal.open("launch", 1);
  const input = { optional: undefined, zero: -0 };
  await first.bind(["root"], input);
  expect(await first.begin(["root", "effect"], input, "effect")).toEqual({ status: "new" });
  await first.complete(["root", "effect"], undefined);

  const restarted = new SqliteExecutionJournal(storage);
  expect(restarted.advance(2000)).toEqual({ generation: 2, deadlineAtMs: 1000 });
  await expect(first.complete(["root", "effect"], undefined)).rejects.toThrow("stale");
  const current = restarted.open("launch", 2);
  await expect(current.bind(["root"], { zero: -0 })).rejects.toThrow("binding differs");
  await expect(current.bind(["root"], { optional: undefined, zero: 0 })).rejects.toThrow(
    "binding differs"
  );
  await current.bind(["root"], input);
  expect(await current.begin(["root", "effect"], input, "effect")).toStrictEqual({
    status: "completed",
    value: undefined,
  });
  await expect(current.complete(["root", "effect"], 1)).rejects.toThrow(
    "matching intent and result"
  );
});

describe("SQLite journal records", () => {
  it("recovers a lost begin acknowledgement only for the same intent", () => {
    const records = new SqliteJournalRecords(createFakeDurableStorage());
    const path = ["root", "effect"];
    const input = { count: 1 };

    expect(records.begin("launch", path, input, "effect", "intent-1")).toEqual({ status: "new" });
    expect(records.begin("launch", path, input, "effect", "intent-1")).toEqual({ status: "new" });
    expect(records.begin("launch", path, input, "effect", "intent-2")).toEqual({
      status: "incomplete",
    });
    expect(records.begin("launch", path, input, "effect")).toEqual({ status: "incomplete" });

    records.complete(path, "value");
    expect(records.begin("launch", path, input, "effect", "intent-2")).toEqual({
      status: "completed",
      value: "value",
    });

    expect(records.begin("launch", ["no-intent"], input, "effect")).toEqual({ status: "new" });
    expect(records.begin("launch", ["no-intent"], input, "effect")).toEqual({
      status: "incomplete",
    });
  });

  it("rejects a binding that differs from the admitted attempt", () => {
    const records = new SqliteJournalRecords(createFakeDurableStorage());
    records.bind("launch", ["root"], { name: "Ada" });
    records.bind("launch", ["root"], { name: "Ada" });
    expect(() => records.bind("launch", ["root"], { name: "Grace" })).toThrow(
      "binding differs from the admitted attempt"
    );
  });

  it("requires an intent before completion and allows an identical replay", () => {
    const records = new SqliteJournalRecords(createFakeDurableStorage());
    const path = ["root", "effect"];
    expect(() => records.complete(path, { done: true })).toThrow(
      "requires a matching intent and result"
    );

    expect(records.begin("launch", path, "input", "effect", "intent-1")).toEqual({
      status: "new",
    });
    records.complete(path, { done: true });
    records.complete(path, { done: true });
    expect(() => records.complete(path, { done: false })).toThrow(
      "requires a matching intent and result"
    );
  });

  it("clears only the requested launch records unless no launch is given", () => {
    const records = new SqliteJournalRecords(createFakeDurableStorage());
    expect(records.begin("a", ["one"], "input", "effect", "intent-1")).toEqual({ status: "new" });
    expect(records.begin("b", ["two"], "input", "effect", "intent-1")).toEqual({ status: "new" });

    records.clear("a");
    expect(records.begin("a", ["one"], "input", "effect", "intent-1")).toEqual({ status: "new" });
    expect(records.begin("b", ["two"], "input", "effect", "intent-2")).toEqual({
      status: "incomplete",
    });

    records.clear();
    expect(records.begin("b", ["two"], "input", "effect", "intent-2")).toEqual({ status: "new" });
  });
});
