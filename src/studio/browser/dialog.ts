import { useLayoutEffect, useState } from "preact/hooks";
import type { StudioLaunchMetadata } from "../shared/launch-metadata.js";

type StudioDialog =
  | { kind: "search" }
  | { kind: "clear" }
  | { kind: "launch"; commandId: string; previous?: StudioLaunchMetadata | null };

export function useStudioDialog(accessDenied: boolean) {
  const [dialog, setDialog] = useState<StudioDialog | null>(null);
  // Search uses showModal(). The two form overlays need the shell made inert explicitly.
  const formOpen = dialog?.kind === "launch" || dialog?.kind === "clear";
  useLayoutEffect(() => {
    if (accessDenied || formOpen) return;
    const shortcut = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        event.shiftKey ||
        !(event.metaKey || event.ctrlKey) ||
        event.key.toLowerCase() !== "k"
      )
        return;
      event.preventDefault();
      if (!event.repeat) setDialog((current) => (current ? null : { kind: "search" }));
    };
    document.addEventListener("keydown", shortcut);
    return () => document.removeEventListener("keydown", shortcut);
  }, [accessDenied, formOpen]);

  return {
    dialog,
    formOpen,
    closeDialog: () => setDialog(null),
    openSearch: () => setDialog({ kind: "search" }),
    openClearHistory: () => setDialog({ kind: "clear" }),
    openLaunch: (commandId: string, previous?: StudioLaunchMetadata | null) =>
      setDialog({ kind: "launch", commandId, previous }),
  };
}
