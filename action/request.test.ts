import { describe, expect, it } from "vitest";
import { readRequest } from "./request.js";

describe("workflow inputs", () => {
  it("defaults to planning with comments and summaries enabled", () => {
    expect(readRequest({ INPUT_PIPELINE: " orders ", PR_NUMBER: "" })).toEqual({
      pipeline: "orders",
      mode: "plan",
      comment: true,
      summary: true,
      hasCloudToken: false,
      pullRequest: undefined,
    });
  });

  it("normalizes flags and identifies the pull request", () => {
    expect(
      readRequest({
        INPUT_MODE: " dry-run ",
        INPUT_COMMENT: " FALSE ",
        INPUT_SUMMARY: "",
        PR_NUMBER: "17",
      })
    ).toMatchObject({
      mode: "dry-run",
      comment: false,
      summary: true,
      pullRequest: 17,
    });
  });

  it.each([
    [{ INPUT_MODE: "preview" }, /plan, dry-run, or run/],
    [{ INPUT_SUMMARY: "yes" }, /true or false/],
    [{ PR_NUMBER: "0" }, /pull request/],
    [{ PR_NUMBER: "9007199254740992" }, /pull request/],
  ] as const)("rejects invalid input %j", (env, error) => {
    expect(() => readRequest(env)).toThrow(error);
  });
});
