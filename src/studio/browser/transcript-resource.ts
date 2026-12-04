import { useEffect, useState } from "preact/hooks";
import type { StudioTranscriptPage } from "../shared/schema.js";
import type { StudioApi } from "./transport.js";

export const TRANSCRIPT_REFRESH_MS = 1_200;
type TranscriptApi = Pick<StudioApi, "loadTranscript" | "subscribeAccessDenied">;
interface TranscriptState {
  api: TranscriptApi;
  runId: string;
  result?: StudioTranscriptPage;
  loading: boolean;
  error?: string;
  more(): void;
}

/** One visible conversation owns its requests, pagination and mutable-source refresh timer. */
export function useTranscript(api: TranscriptApi, runId: string) {
  const [state, setState] = useState<TranscriptState>();
  useEffect(() => {
    let active = true;
    let result: StudioTranscriptPage | undefined;
    let request: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let afterSequence = 0;
    // Highest loaded sequence whose source page proved another record follows it.
    let moreAfter = 0;
    const hidden = () => typeof document !== "undefined" && document.hidden;
    const publish = (loading: boolean, error?: string) =>
      setState({ api, runId, result, loading, error, more: load });
    const refreshable = () =>
      result?.live &&
      (["partial", "unavailable"].includes(result.transcript.status) ||
        // A terminal recording can still have earlier records missing from this view.
        (result.transcript.records.at(-1)?.sequence ?? 0) > result.transcript.records.length);
    const retire = () => {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      request?.abort();
      request = undefined;
    };
    const load = () => {
      if (!active || request || hidden()) return;
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      const current = new AbortController();
      request = current;
      publish(true);
      void api.loadTranscript(runId, afterSequence, current.signal).then(
        (next) => {
          if (!active || request !== current) return;
          request = undefined;
          if (result && result.sourceId !== next.sourceId) {
            result = undefined;
            afterSequence = 0;
            moreAfter = 0;
            load();
            return;
          }
          const records = [
            ...new Map(
              [...(result?.transcript.records ?? []), ...next.transcript.records].map((record) => [
                record.sequence,
                record,
              ])
            ).values(),
          ].sort((left, right) => left.sequence - right.sequence);
          // Walk bounded pages to their end, then revisit the first gap on the next refresh.
          let contiguous = 0;
          for (const record of records) {
            if (record.sequence !== contiguous + 1) break;
            contiguous = record.sequence;
          }
          const tail = records.at(-1)?.sequence ?? 0;
          if (next.transcript.nextSequence !== undefined)
            moreAfter = Math.max(moreAfter, next.transcript.nextSequence);
          afterSequence = Math.max(contiguous, next.transcript.nextSequence ?? 0);
          result = {
            ...next,
            transcript: {
              ...next.transcript,
              records,
              // Only advertise another page when the source still proves records past this view.
              nextSequence: tail > 0 && moreAfter >= tail ? tail : undefined,
            },
            turnRuns: { ...result?.turnRuns, ...next.turnRuns },
          };
          publish(false);
          if (refreshable() && !hidden()) timer = setTimeout(load, TRANSCRIPT_REFRESH_MS);
        },
        (cause: unknown) => {
          if (!active || request !== current) return;
          request = undefined;
          publish(false, cause instanceof Error ? cause.message : "Could not load transcript.");
        }
      );
    };
    const visibility = () => {
      if (!active) return;
      if (hidden()) {
        retire();
        publish(false);
      } else if (!result || refreshable()) load();
    };
    publish(true);
    const unsubscribe = api.subscribeAccessDenied?.((status) => {
      active = false;
      retire();
      result = undefined;
      publish(false, status === 401 ? "Sign in to continue." : "Access denied.");
    });
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", visibility);
    load();
    return () => {
      active = false;
      retire();
      unsubscribe?.();
      if (typeof document !== "undefined")
        document.removeEventListener("visibilitychange", visibility);
    };
  }, [api, runId]);
  const current = state?.api === api && state.runId === runId ? state : undefined;
  return {
    page: current?.result?.transcript,
    turnRuns: current?.result?.turnRuns ?? {},
    loading: current?.loading ?? true,
    error: current?.error,
    more: current?.more ?? (() => {}),
  };
}
