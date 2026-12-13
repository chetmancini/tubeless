import { useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { StudioRoute } from "../../shared/route.js";
import type { StudioSnapshot } from "../../shared/schema.js";
import { useEscapeDismiss } from "../escape-dismiss.js";
import { shortId } from "../format.js";
import type { PipelineCatalog } from "../pipeline-catalog.js";
import { searchGroups, searchIndex, type SearchItem } from "../search.js";
import { STUDIO_HISTORY_QUERY_LIMIT } from "../../shared/limits.js";
import { relativeTime } from "./runs.js";

export function QuickSearch({
  catalog,
  live,
  nowMs,
  onClose,
  onSelect,
}: {
  catalog: PipelineCatalog;
  live: StudioSnapshot["activeRootRuns"];
  nowMs: number;
  onClose(): void;
  onSelect(route: StudioRoute, query?: string): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const listId = useId();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState<string>();
  const candidates = useMemo(() => searchIndex(catalog, live), [catalog, live]);
  const groups = useMemo(() => searchGroups(candidates, query), [candidates, query]);
  const items = groups.flatMap((group) => group.items);
  const current = Math.max(
    0,
    items.findIndex((item) => item.key === active)
  );
  const optionId = (index: number) => listId + "-option-" + index;
  useEscapeDismiss(onClose, { modal: true });
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  useLayoutEffect(() => {
    document.getElementById(optionId(current))?.scrollIntoView({ block: "nearest" });
  }, [current, query]);
  const select = (item: SearchItem) => {
    onClose();
    onSelect(item.route, item.query);
  };
  let position = 0;
  return (
    <dialog
      class="quick-search"
      ref={dialog}
      aria-label="Search Studio"
      onCancel={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div class="quick-search-field">
        <input
          autoFocus
          role="combobox"
          aria-label="Search Studio"
          aria-controls={listId}
          aria-expanded="true"
          aria-autocomplete="list"
          aria-activedescendant={optionId(current)}
          placeholder="Find a pipeline or run…"
          autocomplete="off"
          spellcheck={false}
          maxLength={STUDIO_HISTORY_QUERY_LIMIT}
          value={query}
          onInput={(event) => {
            setQuery(event.currentTarget.value);
            setActive(undefined);
          }}
          onKeyDown={(event) => {
            if (event.isComposing) return;
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              const step = event.key === "ArrowDown" ? 1 : -1;
              setActive(items[(current + step + items.length) % items.length].key);
            } else if (event.key === "Enter") {
              event.preventDefault();
              select(items[current]);
            }
          }}
        />
        <button type="button" aria-label="Close search" onClick={onClose}>
          ×
        </button>
      </div>
      <div class="quick-results" id={listId} role="listbox" aria-label="Search results">
        {groups.map((group) => (
          <div key={group.label} role="group" aria-label={group.label}>
            <div class="quick-heading" aria-hidden="true">
              {group.label}
            </div>
            {group.items.map((item) => {
              const index = position++;
              const { detail } = item;
              return (
                <div
                  role="option"
                  key={item.key}
                  id={optionId(index)}
                  aria-selected={index === current}
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseMove={() => setActive(item.key)}
                  onClick={() => select(item)}
                >
                  <span class="quick-label">{item.label}</span>
                  {detail && (
                    <span class="quick-detail">
                      {typeof detail === "string"
                        ? detail
                        : shortId(detail.runId) + " · " + relativeTime(detail.startedAtMs, nowMs)}
                    </span>
                  )}
                  {item.status && item.status !== "idle" && (
                    <span class={`quick-status ${item.status}`}>{item.status}</span>
                  )}
                  <span class="quick-enter" aria-hidden="true">
                    ↵
                  </span>
                </div>
              );
            })}
          </div>
        ))}
      </div>
      <div class="quick-help">
        <kbd>↑</kbd>
        <kbd>↓</kbd> Move <kbd>Enter</kbd> Open <kbd>Esc</kbd> Close
      </div>
    </dialog>
  );
}
