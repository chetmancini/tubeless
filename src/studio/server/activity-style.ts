export const STUDIO_ACTIVITY_STYLE = String.raw`
    .activity-nav { display: flex; flex-wrap: wrap; gap: 4px; border-bottom: 1px solid var(--line); }
    .activity-nav a { display: inline-flex; align-items: center; min-height: var(--control-height); padding: 4px 12px; border-bottom: 2px solid transparent; color: var(--muted); font-size: 13px; font-weight: 600; text-decoration: none; }
    .activity-nav a:hover { background: var(--surface-subtle); }
    .activity-nav a[aria-current="page"] { border-bottom-color: var(--accent); color: var(--ink); }
    .activity-page { display: grid; gap: 16px; }
    .activity-live .sheet-head { min-height: 0; }
    .activity-live .sheet-head a { color: var(--accent); font-size: 12px; }
    .activity-quiet { margin: 0; padding: 12px var(--panel-inset); color: var(--muted); font-size: 13px; }
    .activity-live-list { display: flex; gap: 8px; overflow-x: auto; margin: 0; padding: 12px var(--panel-inset); list-style: none; }
    .activity-live-list li { flex: 1 0 min(220px, 100%); max-width: 320px; min-width: 0; }
    .activity-live-run { display: grid; gap: 4px; height: 100%; padding: 8px 12px; border: 1px solid var(--amber-line); border-radius: var(--radius-control); background: var(--amber-soft); color: var(--ink); text-decoration: none; }
    .activity-live-run:hover { background: var(--selected); border-color: var(--gold); }
    .activity-live-run-head { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 4px 8px; overflow-wrap: anywhere; }
    .activity-live-run-head strong { font-weight: 600; }
    .activity-live-run-head > span { font: 12px/1.5 var(--mono); white-space: nowrap; }
    .activity-live-step, .activity-live-message { color: var(--muted); font-size: 12px; overflow-wrap: anywhere; }
    .activity-live-step { color: var(--amber); }
    .activity-board { container-type: inline-size; }
    .activity-board-head { align-items: center; gap: 8px 16px; }
    .activity-board-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .activity-board-controls .search { width: 168px; }
    .board-count { margin-left: 4px; color: var(--muted); font: 11px var(--mono); }
    .activity-board-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 280px) minmax(0, 128px); grid-template-areas: "name ticks outcome"; gap: 12px; align-items: center; padding: 8px var(--panel-inset); }
    .activity-board-columns { background: var(--surface-subtle); color: var(--muted); font-size: 12px; font-weight: 600; }
    .activity-board-list { margin: 0; padding: 0; list-style: none; }
    .activity-board-list li { min-height: 48px; border-top: 1px solid var(--line); }
    .activity-board-name { grid-area: name; min-width: 0; display: grid; gap: 2px; }
    .activity-board-name a { width: fit-content; max-width: 100%; color: var(--ink); font-weight: 600; overflow-wrap: anywhere; }
    .activity-board-name span, .activity-board-outcome > span { color: var(--muted); font-size: 12px; }
    .activity-board-outcome { grid-area: outcome; }
    .activity-board-outcome a { display: inline-flex; align-items: center; min-height: 28px; color: var(--ink); text-underline-offset: 3px; }
    .activity-board-outcome a:hover .status { text-decoration: underline; }
    .activity-ticks { grid-area: ticks; display: flex; flex-wrap: wrap; gap: 2px; }
    .activity-ticks:empty { display: none; }
    .activity-tick { width: 24px; height: 28px; display: grid; place-items: center; border-radius: 4px; }
    .activity-tick:hover { background: var(--surface-subtle); }
    .activity-tick i { width: 8px; height: 16px; border-radius: 2px; background: var(--faint); }
    .activity-tick.completed i { background: var(--green); }
    .activity-tick.failed i { background: var(--red); }
    .activity-tick.running i { background: var(--gold); }
    .activity-board-more { display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: 8px 12px; padding: 12px var(--panel-inset); border-top: 1px solid var(--line); color: var(--muted); font: 12px var(--mono); }
    .activity-board-more button { font-family: var(--sans); }
    @container (max-width: 620px) {
      .activity-board-grid { grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "name outcome" "ticks ticks"; gap: 4px 8px; }
      .activity-board-columns { display: none; }
      .activity-board-list li:first-child { border-top: 0; }
      .activity-board-outcome { justify-self: end; }
    }
    @container (max-width: 380px) {
      .activity-board-controls { width: 100%; }
      .activity-board-controls .search { flex: 1 0 100%; width: 100%; }
    }
`;
