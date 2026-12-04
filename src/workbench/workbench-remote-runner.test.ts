import { expect, it, vi } from "vitest";
import { runnerTransport } from "./workbench-remote-runner.js";

it("refuses runner redirects without following or draining their body", async () => {
  const cancel = vi.fn(() => new Promise<void>(() => {}));
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(
    new Response(new ReadableStream({ cancel }), {
      status: 302,
      headers: { location: "https://other.example" },
    })
  );
  const send = runnerTransport(fetch, "https://runner.example", new Headers());

  await expect(send("claim", "{}")).rejects.toThrow("HTTP 302");

  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch.mock.calls[0][1]).toMatchObject({ credentials: "omit", redirect: "manual" });
  expect(cancel).toHaveBeenCalledOnce();
});
