export const STUDIO_ACTIVITY_STYLE = String.raw`
    .activity-nav { display: flex; flex-wrap: wrap; gap: 4px; border-bottom: 1px solid var(--line); }
    .activity-nav a { display: inline-flex; align-items: center; min-height: var(--control-height); padding: 4px 12px; border-bottom: 2px solid transparent; color: var(--muted); font-size: 13px; font-weight: 600; text-decoration: none; }
    .activity-nav a:hover { background: var(--surface-subtle); }
    .activity-nav a[aria-current="page"] { border-bottom-color: var(--accent); color: var(--ink); }
    .activity-page { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; }
    .activity-live-head { display: flex; align-items: center; flex-wrap: wrap; gap: 10px 16px; padding: 12px var(--panel-inset); }
    .activity-live-head h2 { display: flex; align-items: center; gap: 9px; }
    .activity-live-head h2::before { content: ""; width: 8px; height: 8px; border-radius: 50%; background: var(--line-strong); }
    .activity-live:has(ul) h2::before { background: var(--gold); box-shadow: 0 0 0 4px var(--amber-soft); }
    .activity-live-head a { color: var(--accent); font-size: 12px; }
    .activity-overview { margin: 0 0 0 auto; display: flex; gap: 16px; }
    .activity-overview > div { display: flex; flex-direction: column-reverse; align-items: flex-end; }
    .activity-overview > div + div { border-left: 1px solid var(--line); padding-left: 16px; }
    .activity-overview dt { color: var(--muted); font-size: 12px; }
    .activity-overview dd { margin: 0; font: 500 17px/1.3 var(--mono); overflow-wrap: anywhere; }
    .activity-overview dd.active { color: var(--amber); }
    .activity-live-list { display: flex; gap: 8px; overflow-x: auto; margin: 0; padding: 4px var(--panel-inset) 14px; list-style: none; }
    .activity-live-list li { flex: 1 0 min(220px, 100%); max-width: 320px; min-width: 0; }
    .activity-live-run { display: grid; gap: 4px; height: 100%; padding: 8px 12px; border: 1px solid var(--amber-line); border-radius: var(--radius-control); background: var(--amber-soft); color: var(--ink); text-decoration: none; }
    .activity-live-run:hover { background: var(--selected); border-color: var(--gold); }
    .activity-live-run-head { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 4px 8px; overflow-wrap: anywhere; }
    .activity-live-run-head strong { font-weight: 600; }
    .activity-live-run-head > span { font: 12px/1.5 var(--mono); white-space: nowrap; }
    .activity-live-step, .activity-live-message { color: var(--muted); font-size: 12px; overflow-wrap: anywhere; }
    .activity-live-step { color: var(--amber); }
    @media (min-width: 1100px) {
      .activity-live:has(li:only-child) { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 16px; align-items: center; padding: 8px var(--panel-inset); }
      .activity-live:has(li:only-child) .activity-live-head { display: contents; }
      .activity-live:has(li:only-child) .activity-overview { grid-area: 1 / 3; }
      .activity-live-list:has(li:only-child) { padding: 4px; }
      .activity-live-list li:only-child { max-width: 460px; }
    }
    .activity-board { container-type: inline-size; }
    .activity-board-head { align-items: center; gap: 8px 16px; }
    .activity-board-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .activity-board-controls .search { width: 168px; }
    .board-count { margin-left: 4px; color: var(--muted); font: 11px var(--mono); }
    .activity-board-grid { display: grid; grid-template-columns: minmax(0, 1fr) 250px 132px 80px; grid-template-areas: "name ticks outcome duration"; gap: 16px; align-items: center; padding: 9px var(--panel-inset); }
    .launchable .activity-board-grid { grid-template-columns: minmax(0, 1fr) 250px 132px 80px 72px; grid-template-areas: "name ticks outcome duration launch"; }
    .activity-board-columns { background: var(--surface-subtle); color: var(--muted); font-size: 12px; font-weight: 600; }
    .activity-board-list { margin: 0; padding: 0; list-style: none; }
    .activity-board-list li { min-height: 60px; border-top: 1px solid var(--line); position: relative; }
    .activity-board-list li.needs-attention { box-shadow: inset 3px 0 var(--red); }
    .activity-board-list li:hover { background: #fbf8ee; }
    .activity-board-name { grid-area: name; min-width: 0; display: grid; gap: 2px; }
    .activity-board-name a { width: fit-content; max-width: 100%; color: var(--ink); font-weight: 600; overflow-wrap: anywhere; text-decoration: none; }
    .activity-board-name a::after { content: ""; position: absolute; inset: 0; }
    .activity-board-name a:hover { text-decoration: underline; text-underline-offset: 3px; }
    .activity-board-name span, .activity-board-outcome > span, .activity-board-outcome time { color: var(--muted); font-size: 12px; }
    .activity-board-name span { display: flex; flex-wrap: wrap; gap: 2px 8px; overflow-wrap: anywhere; }
    .activity-board-name span:empty { display: none; }
    .activity-board-name code { font: 11px var(--mono); }
    .activity-board-name strong { color: var(--amber); font-weight: 500; }
    .activity-board-outcome { grid-area: outcome; }
    .activity-board-outcome a { position: relative; display: inline-grid; gap: 2px; min-height: 28px; color: var(--ink); text-decoration: none; }
    .activity-board-outcome a:hover .status { text-decoration: underline; text-underline-offset: 2px; }
    .activity-board-outcome time { padding-left: 4px; }
    .board-duration { grid-area: duration; text-align: right; }
    .activity-board-list .board-duration { color: var(--muted); font: 12px var(--mono); }
    .board-run { position: relative; grid-area: launch; display: inline-flex; align-items: center; justify-content: center; gap: 5px; justify-self: end; min-height: 32px; padding: 4px 10px; border: 1px solid var(--line-strong); border-radius: var(--radius-control); background: var(--paper); cursor: pointer; font-size: 12px; font-weight: 600; }
    .board-run:hover { background: var(--selected); border-color: var(--gold); }
    .activity-ticks { grid-area: ticks; display: flex; width: min(100%, 250px); }
    .activity-tick { flex: 1; height: 32px; display: grid; place-items: center; border-radius: 4px; }
    a.activity-tick { position: relative; }
    a.activity-tick:hover { background: var(--selected); }
    .activity-tick i { width: 10px; height: 18px; border-radius: 2px; background: var(--line); }
    .activity-tick.completed i { background: #699b7b; }
    .activity-tick.failed i { background: var(--red); height: 24px; }
    .activity-tick.running i { background: var(--gold); }
    .activity-tick.cancelled i { background: var(--faint); height: 10px; }
    .activity-board-more { display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: 8px 12px; padding: 12px var(--panel-inset); border-top: 1px solid var(--line); color: var(--muted); font: 12px var(--mono); }
    .activity-board-more button { font-family: var(--sans); }
    @container (max-width: 780px) {
      .activity-board-grid, .launchable .activity-board-grid { grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "name outcome" "ticks duration"; gap: 2px 8px; }
      .launchable .activity-board-grid { grid-template-columns: minmax(0, 1fr) auto auto; grid-template-areas: "name outcome launch" "ticks ticks duration"; }
      .activity-board-columns { display: none; }
      .activity-board-list li:first-child { border-top: 0; }
      .activity-board-outcome { justify-self: end; }
      .activity-board-outcome time { text-align: right; }
      .activity-board-outcome .status { justify-self: end; }
    }
    @container (max-width: 500px) {
      .activity-board-controls { width: 100%; }
      .activity-board-controls .search { flex: 1 0 100%; width: 100%; }
      .activity-board-list li { padding: 12px; }
    }
    @media (max-width: 860px) {
      .activity-overview { width: 100%; justify-content: space-between; gap: 6px; }
      .activity-overview > div { align-items: flex-start; min-width: 0; }
      .activity-overview > div + div { padding-left: 8px; }
    }
`;
