import { readFileSync } from "node:fs";
import { posix } from "node:path";

type ReadText = (path: string) => string | undefined;
type StepIdentity = { runId: string; stepId: string; attemptId: string };

function readText(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

function procPath(value: string): string {
  return value.replace(/\\([0-7]{3})/g, (_, octal: string) =>
    String.fromCharCode(Number.parseInt(octal, 8))
  );
}

function absolutePath(path: string): boolean {
  return path.startsWith("/") && posix.normalize(path) === path;
}

/** Resolve the process's own unified cgroup in a private or shared cgroup namespace. */
function cgroupDirectory(read: ReadText): string | undefined {
  const member = read("/proc/self/cgroup")
    ?.split("\n")
    .find((line) => line.startsWith("0::"))
    ?.slice(3);
  if (!member || !absolutePath(member)) return undefined;

  const mounts = (read("/proc/self/mountinfo") ?? "").split("\n").flatMap((line) => {
    const [mount, fs] = line.split(" - ");
    if (!fs?.startsWith("cgroup2 ")) return [];
    const [, , , rawRoot, rawMount] = mount.split(" ");
    if (!rawRoot || !rawMount) return [];
    const root = procPath(rawRoot);
    const target = procPath(rawMount);
    if (!absolutePath(root) || !absolutePath(target)) return [];
    const relative = posix.relative(root, member);
    if (relative === ".." || relative.startsWith("../")) return [];
    return [{ root, directory: posix.join(target, relative) }];
  });
  return mounts.sort((a, b) => b.root.length - a.root.length)[0]?.directory;
}

function counter(value: string | undefined): number | null {
  const parsed = value && /^[0-9]+$/.test(value) ? Number(value) : NaN;
  return Number.isSafeInteger(parsed) ? parsed : null;
}

/** Sample container-wide counters around a step. Observability cannot change the step's outcome. */
export function createCgroupSampler(
  write: (line: string) => void,
  read: ReadText = readText,
  platform = process.platform
) {
  const directory = platform === "linux" ? cgroupDirectory(read) : undefined;
  if (!directory) return undefined;
  return (identity: StepIdentity): Disposable => {
    const started = performance.now();
    const sample = (phase: "start" | "interval" | "end") => {
      try {
        const cpu = read(posix.join(directory, "cpu.stat"));
        const cpuUsageUsec = counter(cpu?.match(/^usage_usec[ \t]+([0-9]+)$/m)?.[1]);
        const memoryCurrentBytes = counter(read(posix.join(directory, "memory.current"))?.trim());
        if (cpuUsageUsec === null && memoryCurrentBytes === null) return;
        const line =
          JSON.stringify({
            version: 1,
            type: "step.resource",
            ...identity,
            scope: "cgroup-v2",
            phase,
            timestamp: new Date().toISOString(),
            elapsedMs: Math.round(performance.now() - started),
            cpuUsageUsec,
            memoryCurrentBytes,
          }) + "\n";
        // oxlint-disable-next-line landmines/no-silent-catch -- Optional telemetry must survive a rejected sink.
        void Promise.resolve(write(line)).catch(() => {});
      } catch {
        // Sampling is best effort, including when the destination stops accepting events.
      }
    };

    sample("start");
    const timer = setInterval(sample, 1_000, "interval");
    timer.unref();
    return {
      [Symbol.dispose]() {
        clearInterval(timer);
        sample("end");
      },
    };
  };
}
