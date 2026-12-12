import { useEffect, useRef, useState } from "preact/hooks";
import type { StudioApi, StudioSnapshot } from "../transport.js";
import { useEscapeDismiss } from "../escape-dismiss.js";
import { errorMessage } from "./common.js";

export function ClearHistoryButton({
  snapshot,
  onOpen,
}: {
  snapshot: Pick<StudioSnapshot, "runCount" | "activeRunCount"> | null;
  onOpen(): void;
}) {
  return (
    <button
      class="rail-action"
      id="clearHistoryButton"
      type="button"
      aria-label="Clear history"
      disabled={!snapshot?.runCount}
      title={
        snapshot?.activeRunCount
          ? "Clear history, including runs left active by an interrupted process"
          : "Clear history"
      }
      onClick={onOpen}
    >
      <svg
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        aria-hidden="true"
      >
        <path d="M3 4.5h10M6 2.5h4M5 4.5l.5 9h5l.5-9M7 7v4M9 7v4" />
      </svg>
      <span>Clear history…</span>
    </button>
  );
}

interface ClearHistoryModalProps {
  api: Pick<StudioApi, "clearHistory">;
  onCleared(eventCount: number): void;
  onClose(): void;
  snapshot: Pick<StudioSnapshot, "runCount" | "eventCount" | "activeRunCount">;
}

export function ClearHistoryModal({ api, onCleared, onClose, snapshot }: ClearHistoryModalProps) {
  const [clearing, setClearing] = useState(false);
  const [error, setError] = useState("");
  const confirmButton = useRef<HTMLButtonElement>(null);
  useEffect(() => confirmButton.current?.focus(), []);
  useEscapeDismiss(onClose, { blocked: clearing, modal: true });
  const runCount = snapshot.runCount;
  const eventCount = snapshot.eventCount;
  const close = () => {
    if (!clearing) onClose();
  };
  const clear = async () => {
    if (clearing) return;
    setClearing(true);
    setError("");
    try {
      onCleared((await api.clearHistory()).eventCount);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setClearing(false);
    }
  };
  return (
    <div
      class="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="clearHistoryTitle"
      onClick={(event) => event.target === event.currentTarget && close()}
    >
      <div class="modal confirm-modal">
        <div class="modal-head">
          <div>
            <div class="detail-kicker">Studio maintenance</div>
            <h2 id="clearHistoryTitle">Clear run history?</h2>
          </div>
          <button class="close-button" type="button" aria-label="Close" onClick={close}>
            ×
          </button>
        </div>
        <div class="confirm-body">
          <p class="confirm-copy">
            Permanently delete {runCount} recorded run{runCount === 1 ? "" : "s"}, {eventCount}{" "}
            event
            {eventCount === 1 ? "" : "s"}, and all stored agent transcripts, including imported
            transcripts, from this store.
            {snapshot.activeRunCount
              ? ` ${snapshot.activeRunCount} recorded run${
                  snapshot.activeRunCount === 1 ? " is" : "s are"
                } still marked active; continue only if no external process is writing to this store.`
              : ""}
          </p>
          <div class="confirm-warning">
            This cannot be undone. Pipeline definitions and execution remain unchanged.
          </div>
          {error && <div class="launch-error">{error}</div>}
          <div class="confirm-actions">
            <button class="secondary-button" type="button" onClick={close}>
              Cancel
            </button>
            <button
              ref={confirmButton}
              class="danger-button"
              type="button"
              disabled={clearing}
              onClick={() => void clear()}
            >
              {clearing ? "Clearing…" : "Clear history"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
