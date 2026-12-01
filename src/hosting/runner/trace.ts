import type { PipelineRun } from "../../core/pipeline-types.js";
import type { PipelineTraceEvent } from "../../tracing/tracing.js";
import { encodeAttemptBatches, encodeRunnerCompletion } from "../attempt/batch.js";
import { BatchingTraceExporter, boundHostedEvent } from "../trace-batching.js";

/** Serialize progress and terminal delivery against the same acknowledged sequence. */
export function createRunnerAttempt(options: {
  id: string;
  send(body: Uint8Array): Promise<void>;
  onFailure(error: unknown): void;
}) {
  let sequence = 0;
  let sealed = false;
  const batches = new BatchingTraceExporter(async (events) => {
    for (const body of encodeAttemptBatches(options.id, sequence, events)) {
      await options.send(body);
      sequence++;
    }
  }, options.onFailure);
  const assertOpen = () => {
    if (sealed) throw new Error("Runner trace attempt is sealed.");
  };
  return {
    exporter: {
      export(event: PipelineTraceEvent) {
        assertOpen();
        return batches.export(event);
      },
      flush: () => batches.flush(),
    },
    async prepareCompletion(completion: PipelineTraceEvent, report: PipelineRun<unknown>) {
      assertOpen();
      sealed = true;
      await batches.flush();
      const body = encodeRunnerCompletion(
        options.id,
        sequence,
        boundHostedEvent(completion),
        report
      );
      return () => options.send(body);
    },
  };
}
