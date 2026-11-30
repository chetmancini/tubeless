import type { PipelineRunStudioCommand } from "../../shared/protocol.js";

export function EmptyView({ copy, title }: { copy: string; title: string }) {
  return (
    <div class="empty">
      <div>
        <div class="empty-icon">
          <svg
            width="20"
            height="20"
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
          >
            <path d="M4 5.5h12M4 10h12M4 14.5h8" />
          </svg>
        </div>
        <strong>{title}</strong>
        <p>{copy}</p>
      </div>
    </div>
  );
}

export function commandDescription(command: PipelineRunStudioCommand): string {
  return command.description || "Run this typed pipeline command.";
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message || String(error) : String(error);
}

/** Smooth scrolling unless the user asked for reduced motion; CSS cannot override an explicit behavior. */
export function preferredScrollBehavior(
  matchMedia: ((query: string) => { matches: boolean }) | undefined = globalThis.matchMedia
): ScrollBehavior {
  return matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
}

/** Reveal an offscreen item within its panel, without moving the surrounding page. */
export function revealWithin(scrollport: HTMLElement, item: Element): void {
  const viewport = scrollport.getBoundingClientRect();
  const bounds = item.getBoundingClientRect();
  const left = viewport.left + scrollport.clientLeft;
  const top = viewport.top + scrollport.clientTop;
  const width = scrollport.clientWidth;
  const height = scrollport.clientHeight;
  const x =
    bounds.left < left || bounds.right > left + width
      ? bounds.left - left - Math.max(0, (width - bounds.width) / 2)
      : 0;
  const y =
    bounds.top < top || bounds.bottom > top + height
      ? bounds.top - top - Math.max(0, (height - bounds.height) / 2)
      : 0;
  if (x || y) scrollport.scrollBy(x, y);
}
