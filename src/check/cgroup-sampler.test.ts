import { afterEach, expect, it, vi } from "vitest";
import { createCgroupSampler } from "./cgroup-sampler.js";

const identity = { runId: "run", stepId: "test", attemptId: "a" };
afterEach(() => vi.useRealTimers());

it("samples the process's unified cgroup through the most specific mount and stops after the step", () => {
  vi.useFakeTimers();
  const files = new Map([
    ["/proc/self/cgroup", "0::/system/runner/job\n"],
    [
      "/proc/self/mountinfo",
      [
        "1 0 0:1 / /sys/fs/cgroup ro - cgroup2 none rw",
        "2 1 0:1 /system/runner /run/my\\040cgroup ro - cgroup2 none rw",
      ].join("\n"),
    ],
    ["/run/my cgroup/job/cpu.stat", "usage_usec 212\nuser_usec 100\n"],
    ["/run/my cgroup/job/memory.current", "4096\n"],
  ]);
  const write = vi.fn<(line: string) => void>();
  const finish = createCgroupSampler(write, (path) => files.get(path), "linux")?.(identity);
  expect(finish).toBeDefined();
  files.set("/run/my cgroup/job/cpu.stat", "usage_usec 252\n");
  vi.advanceTimersByTime(1_000);
  files.delete("/run/my cgroup/job/memory.current");
  finish?.[Symbol.dispose]();
  vi.advanceTimersByTime(2_000);
  expect(write.mock.calls.map(([line]) => JSON.parse(line))).toEqual(
    [
      { phase: "start", cpuUsageUsec: 212, memoryCurrentBytes: 4096 },
      { phase: "interval", cpuUsageUsec: 252, memoryCurrentBytes: 4096 },
      { phase: "end", cpuUsageUsec: 252, memoryCurrentBytes: null },
    ].map((sample) =>
      expect.objectContaining({ ...identity, ...sample, type: "step.resource", version: 1 })
    )
  );
});

it("ignores unsupported or unreadable cgroups and isolates sink failures", () => {
  const read = vi.fn(() => undefined);
  expect(createCgroupSampler(vi.fn(), read, "darwin")).toBeUndefined();
  expect(read).not.toHaveBeenCalled();
  expect(createCgroupSampler(vi.fn(), read, "linux")).toBeUndefined();

  const files = new Map([
    ["/proc/self/cgroup", "0::/\n"],
    ["/proc/self/mountinfo", "1 0 0:1 / /sys/fs/cgroup ro - cgroup2 none rw"],
  ]);
  const write = vi.fn(() => {
    throw new Error("sink failed");
  });
  const sample = createCgroupSampler(write, (path) => files.get(path), "linux");
  sample?.(identity)[Symbol.dispose]();
  expect(write).not.toHaveBeenCalled();
  files.set("/sys/fs/cgroup/cpu.stat", "usage_usec 0\n");
  expect(() => sample?.(identity)[Symbol.dispose]()).not.toThrow();
  expect(write).toHaveBeenCalledTimes(2);
});

it("isolates rejections from asynchronous destinations", async () => {
  const files = new Map([
    ["/proc/self/cgroup", "0::/\n"],
    ["/proc/self/mountinfo", "1 0 0:1 / /sys/fs/cgroup ro - cgroup2 none rw"],
    ["/sys/fs/cgroup/memory.current", "4096\n"],
  ]);
  const write = vi.fn().mockRejectedValue(new Error("sink failed"));
  const sample = createCgroupSampler(write, (path) => files.get(path), "linux");
  {
    using _resources = sample?.(identity);
  }
  await Promise.resolve();
  expect(write).toHaveBeenCalledTimes(2);
});
