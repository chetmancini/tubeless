// node --test --test-reporter=./node-test-reporter.mjs > node-test.jsonl
const reportEvents = ["test:start", "test:pass", "test:fail", "test:stderr", "test:summary"];

export default async function* report(source) {
  for await (const event of source) {
    if (!reportEvents.includes(event.type)) continue;
    const json = JSON.stringify(event, (key, value) => {
      if (event.type !== "test:fail" || key !== "error") return value;
      const { message, stack, failureType, exitCode, signal, cause } = value;
      return {
        message,
        stack,
        failureType,
        exitCode,
        signal,
        cause: cause instanceof Error ? { message: cause.message, stack: cause.stack } : undefined,
      };
    });
    yield json + "\n";
  }
}
