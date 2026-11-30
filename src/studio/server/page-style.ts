import { progressWidthClass, STUDIO_PROGRESS_MAX_PERCENT } from "../shared/progress.js";
import { STUDIO_ACTIVITY_STYLE } from "./activity-style.js";
import { STUDIO_GRAPH_STYLE } from "./graph-style.js";

const progressWidths = Array.from(
  { length: STUDIO_PROGRESS_MAX_PERCENT + 1 },
  (_, percent) => `.progress > i.${progressWidthClass(percent)}{width:${percent}%}`
).join("");

export const PIPELINE_RUN_STUDIO_STYLE = String.raw`
    :root {
      color-scheme: light;
      --ink: #22231f;
      --muted: #635e53;
      --faint: #726d62;
      --line: #e3dfd4;
      --line-strong: #ccc6b7;
      --paper: #fffdf8;
      --ground: #f7f5ef;
      --surface-subtle: #f4f1e8;
      --selected: #f5edd9;
      --accent: #795c22;
      --gold: #c4a046;
      --gold-light: #d9be74;
      --green: #327351;
      --green-soft: #edf4ed;
      --green-line: #bed7c5;
      --red: #a13932;
      --red-soft: #fbefeb;
      --red-line: #ead0ca;
      --amber: #805d23;
      --amber-soft: #faf1dc;
      --amber-line: #e5d2a6;
      --rail: #22231f;
      --rail-line: #46473c;
      --rail-hover: #2e3128;
      --rail-active: #393a2d;
      --rail-ink: #f4f1e6;
      --rail-muted: #b7b9ad;
      --rail-green: #87bd9a;
      --rail-red: #ef9a90;
      --control-height: 36px;
      --radius-control: 6px;
      --radius-panel: 10px;
      --panel-inset: 16px;
      --shadow: 0 12px 32px rgb(34 35 31 / 14%);
      --sans: "IBM Plex Sans", system-ui, -apple-system, sans-serif;
      --mono: "IBM Plex Mono", ui-monospace, "SFMono-Regular", Consolas, monospace;
    }
    * { box-sizing: border-box; }
    html, body { margin: 0; min-height: 100%; background: var(--ground); color: var(--ink); font: 14px/1.5 var(--sans); font-variant-numeric: tabular-nums; }
    button, input, select, textarea { font: inherit; }
    button { color: inherit; }
    :is(a, button, input, select, textarea, summary):focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    .shell { min-height: 100vh; display: grid; grid-template-columns: 232px minmax(0, 1fr); }
    .rail { position: sticky; top: 0; height: 100dvh; padding: 16px 12px; background: var(--rail); color: var(--rail-ink); display: flex; flex-direction: column; }
    .rail :focus-visible { outline-color: var(--gold-light); outline-offset: -2px; }
    .brand { display: flex; gap: 12px; align-items: center; align-self: flex-start; min-height: 40px; margin-bottom: 16px; padding: 4px 8px; }
    .brand svg { flex: none; }
    .brand-copy { display: flex; align-items: baseline; gap: 8px; white-space: nowrap; }
    .brand strong { font-size: 16px; font-weight: 600; }
    .brand small { color: var(--gold-light); font-size: 12px; }
    .nav button, .rail-pipeline { width: 100%; min-width: 0; min-height: 36px; padding: 4px 8px; border: 1px solid transparent; border-radius: var(--radius-control); background: transparent; color: var(--rail-muted); cursor: pointer; display: flex; align-items: center; gap: 8px; text-align: left; font-size: 13px; }
    .nav button:hover, .rail-pipeline:hover { color: var(--rail-ink); background: var(--rail-hover); }
    .nav button.active, .rail-pipeline.active { color: var(--rail-ink); border-color: var(--rail-line); background: var(--rail-active); }
    .nav button.active .rail-icon { color: var(--gold-light); }
    .rail-icon { flex: none; width: 16px; height: 16px; display: grid; place-items: center; }
    .nav-count { margin-left: auto; color: var(--gold-light); font: 12px var(--mono); }
    .rail-foot { margin-top: auto; padding: 12px 8px 0; border-top: 1px solid var(--rail-line); display: grid; gap: 8px; }
    .connection { display: flex; gap: 8px; align-items: center; color: var(--rail-muted); font-size: 12px; }
    .connection-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--rail-green); }
    .connection-dot.lost { background: var(--rail-red); }
    .rail-action { min-height: 32px; margin-left: -4px; padding: 4px; border: 0; border-radius: var(--radius-control); background: transparent; color: var(--rail-muted); cursor: pointer; display: flex; align-items: center; gap: 8px; font-size: 12px; }
    .rail-action:hover:not(:disabled) { color: var(--rail-red); background: var(--rail-hover); }
    .rail-action:disabled { opacity: .55; cursor: not-allowed; }
    .rail-action svg { width: 16px; height: 16px; }
    .workspace { width: 100%; max-width: 1600px; min-width: 0; margin: 0 auto; padding: 24px 24px 48px; }
    .topbar { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 16px; margin-bottom: 20px; }
    h1 { margin: 0; font-size: clamp(24px, 2.5vw, 30px); line-height: 1.2; font-weight: 600; letter-spacing: -.025em; }
    .lede { margin: 4px 0 0; color: var(--muted); font-size: 13px; }
    .toolbar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; max-width: 100%; }
    .search { width: min(260px, 30vw); min-width: 0; min-height: var(--control-height); padding: 0 12px 0 36px; border: 1px solid var(--line-strong); border-radius: var(--radius-control); background: var(--paper) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' fill='none' stroke='%23726d62' stroke-width='1.5'%3E%3Ccircle cx='7' cy='7' r='4.5'/%3E%3Cpath d='m10.5 10.5 4 4'/%3E%3C/svg%3E") no-repeat 12px center; font-size: 13px; }
    .icon-button, .close-button { width: var(--control-height); height: var(--control-height); flex: none; padding: 0; border: 1px solid var(--line-strong); border-radius: var(--radius-control); background: var(--paper); cursor: pointer; display: grid; place-items: center; }
    .icon-button:hover, .close-button:hover, .secondary-button:hover:not(:disabled) { background: var(--surface-subtle); }
    .icon-button.spinning svg { animation: spin .65s linear infinite; }
    .primary-button, .secondary-button, .danger-button { min-height: var(--control-height); padding: 4px 12px; border: 1px solid var(--line-strong); border-radius: var(--radius-control); background: var(--paper); cursor: pointer; font-size: 13px; font-weight: 600; white-space: nowrap; }
    .primary-button { background: var(--gold-light); border-color: #b3944c; color: var(--ink); }
    .primary-button:hover:not(:disabled) { background: #e3cc91; }
    .primary-button:disabled, .secondary-button:disabled, .danger-button:disabled { opacity: .55; cursor: not-allowed; }
    .danger-button { border-color: var(--red-line); color: var(--red); }
    .danger-button:hover:not(:disabled) { background: var(--red-soft); }
    .danger-button svg { width: 16px; height: 16px; margin-right: 4px; vertical-align: -3px; }
    @keyframes spin { to { transform: rotate(360deg); } }
    .activity-overview { margin: 0; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); border: 1px solid var(--line); border-radius: var(--radius-panel); background: var(--paper); }
    .activity-overview > div { min-width: 0; padding: 12px var(--panel-inset); }
    .activity-overview > div + div { border-left: 1px solid var(--line); }
    .activity-overview dt { color: var(--muted); font-size: 12px; }
    .activity-overview dd { margin: 4px 0 0; font: 24px/1.2 var(--mono); overflow-wrap: anywhere; }
    .sheet { border: 1px solid var(--line); border-radius: var(--radius-panel); background: var(--paper); overflow: hidden; }
    .sheet-head { min-height: 56px; padding: 12px var(--panel-inset); border-bottom: 1px solid var(--line); display: flex; align-items: baseline; justify-content: space-between; flex-wrap: wrap; gap: 4px 12px; }
    .sheet-title { margin: 0; font-size: 15px; font-weight: 600; overflow-wrap: anywhere; }
    .sheet-subtitle, .sheet-count { color: var(--muted); font-size: 12px; }
    .sheet-count { font-family: var(--mono); }
    .run-list-search { padding: 8px var(--panel-inset); border-bottom: 1px solid var(--line); }
    .run-list-search .search { width: 100%; }
    .run-list { min-height: 0; flex: 1; overflow: auto; scroll-padding-top: 36px; container-type: inline-size; }
    .run-group { position: sticky; top: 0; z-index: 2; padding: 8px var(--panel-inset); border-bottom: 1px solid var(--line); background: var(--surface-subtle); color: var(--muted); font-size: 12px; font-weight: 600; }
    .run-row { width: 100%; padding: 12px var(--panel-inset); border: 0; border-bottom: 1px solid var(--line); background: var(--paper); cursor: pointer; text-align: left; display: grid; grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "name status" "timing timing" "meta meta"; align-items: baseline; gap: 4px 12px; }
    .run-row:last-child { border-bottom: 0; }
    .run-row:focus-visible { outline-offset: -2px; }
    .run-row:hover { background: var(--surface-subtle); }
    .run-row.selected { background: var(--selected); box-shadow: inset 3px 0 var(--gold); }
    .run-name { grid-area: name; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 14px; font-weight: 600; }
    .run-row > .status { grid-area: status; justify-self: end; }
    .run-timing { grid-area: timing; display: flex; gap: 12px; }
    .run-time, .run-duration { color: var(--muted); font: 12px var(--mono); white-space: nowrap; }
    .run-secondary { grid-area: meta; display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px; color: var(--faint); font-size: 12px; }
    .run-secondary code { font-family: var(--mono); overflow-wrap: anywhere; }
    .run-correlation { min-width: 0; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .run-activity { grid-column: 1 / -1; min-width: 0; margin-top: 4px; padding: 8px 12px; border-radius: var(--radius-control); background: var(--amber-soft); color: var(--amber); display: flex; flex-wrap: wrap; gap: 4px 8px; font-size: 12px; overflow-wrap: anywhere; }
    .run-column-labels { display: none; }
    .run-pagination { padding: 12px var(--panel-inset); border-top: 1px solid var(--line); display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 8px; color: var(--muted); font: 12px var(--mono); }
    .run-pagination button { font-family: var(--sans); }
    @container (min-width: 540px) {
      .run-row, .run-group { display: grid; grid-template-columns: minmax(0, 1fr) 104px 84px 76px; column-gap: 12px; }
      .run-row { grid-template-areas: "name status duration started" "meta status duration started"; align-items: center; }
      .run-row > .status { justify-self: start; }
      .run-timing, .run-column-labels { display: contents; }
      .run-time { grid-area: started; text-align: right; }
      .run-duration { grid-area: duration; text-align: right; }
      .run-column-labels > :not(:first-child) { text-align: right; }
    }
    .nested-runs { container-type: inline-size; margin-bottom: 16px; border: 1px solid var(--line); border-radius: var(--radius-panel); overflow: hidden; }
    .nested-run { width: 100%; padding: 8px 12px; border: 0; border-bottom: 1px solid var(--line); background: var(--paper); cursor: pointer; display: grid; grid-template-columns: 100px minmax(0, 1fr) auto; align-items: center; gap: 8px; text-align: left; }
    .nested-run:last-child { border-bottom: 0; }
    .nested-run:hover { background: var(--selected); }
    .nested-run strong { min-width: 0; overflow: hidden; text-overflow: ellipsis; font-size: 13px; font-weight: 600; white-space: nowrap; }
    .nested-run small { color: var(--faint); font: 11px var(--mono); }
    .status { display: inline-flex; align-items: center; justify-self: start; width: fit-content; max-width: 100%; gap: 4px; padding: 2px 6px; border-radius: 4px; color: var(--muted); background: var(--surface-subtle); font-size: 12px; font-weight: 600; line-height: 1.4; text-transform: capitalize; }
    .status-mark { width: 12px; height: 12px; flex: none; display: inline-grid; place-items: center; font: normal 600 12px/1 var(--sans); }
    .status.completed { color: var(--green); background: var(--green-soft); }
    .status.failed, .status.cancelled { color: var(--red); background: var(--red-soft); }
    .status.running { color: var(--accent); background: var(--amber-soft); }
    .status.running .status-mark { border: 1.5px solid var(--amber-line); border-top-color: currentColor; border-radius: 50%; animation: spin .8s linear infinite; }
    .detail { min-width: 0; min-height: 360px; }
    .detail-body { padding: var(--panel-inset); container-type: inline-size; }
    .detail-heading { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: start; gap: 12px; }
    .detail-heading-actions { display: flex; align-items: center; gap: 8px; }
    @container (max-width: 460px) { .detail-heading:has(.danger-button) { grid-template-columns: minmax(0, 1fr); } }
    .unavailable-run { min-height: 330px; padding: 38px 24px; display: flex; flex-direction: column; align-items: flex-start; justify-content: center; gap: 10px; }
    .unavailable-run strong { font-size: 13px; }
    .unavailable-run p { max-width: 380px; margin: 0; color: var(--muted); font-size: 11px; line-height: 1.55; }
    .unavailable-run code { max-width: 100%; color: var(--faint); font: 11px var(--mono); overflow-wrap: anywhere; }
    .detail-kicker { margin-bottom: 5px; color: var(--faint); font-size: 11px; font-weight: 600; }
    .run-id { margin-top: 6px; color: var(--faint); font: 11px var(--mono); overflow-wrap: anywhere; }
    .section-title { margin: 16px 0 8px; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; color: var(--ink); font-size: 13px; font-weight: 600; }
    .step-list { min-width: 0; border: 1px solid var(--line); border-radius: var(--radius-panel); overflow: hidden; }
    .step { position: relative; padding: 12px 12px 12px 44px; border-bottom: 1px solid var(--line); }
    .step:last-child { border-bottom: 0; }
    .step:not(:last-child)::after { content: ""; position: absolute; top: 32px; bottom: -8px; left: 22px; width: 1px; background: var(--line-strong); }
    .step-status-icon { position: absolute; top: 12px; left: 12px; z-index: 1; width: 21px; height: 21px; border: 1px solid var(--line); border-radius: 5px; background: var(--surface-subtle); color: var(--muted); display: grid; place-items: center; }
    .step-status-icon svg { width: 11px; height: 11px; fill: none; stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; stroke-width: 2; }
    .step-status-icon.completed { border-color: var(--green-line); background: var(--green-soft); color: var(--green); }
    .step-status-icon.running { border-color: var(--amber-line); background: var(--amber-soft); color: var(--accent); }
    .step-status-icon.running i { width: 10px; height: 10px; border: 2px solid var(--amber-line); border-top-color: currentColor; border-radius: 50%; animation: spin .8s linear infinite; }
    .step-status-icon.skipped { border-color: var(--amber-line); background: var(--amber-soft); color: var(--amber); }
    .step-status-icon.cancelled { border-color: var(--line); background: var(--surface-subtle); color: var(--muted); }
    .step-status-icon.failed { border-color: var(--red-line); background: var(--red-soft); color: var(--red); font-size: 11px; font-weight: 600; }
    .step-status-icon.planned { font-size: 12px; line-height: 1; }
    .step-head { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: baseline; gap: 8px; }
    .step-label { min-width: 0; display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 8px; }
    .step-head strong { min-width: 0; font-size: 13px; font-weight: 600; overflow-wrap: anywhere; }
    .step-head code { min-width: 0; color: var(--faint); font: 11px var(--mono); overflow-wrap: anywhere; }
    .step-duration { text-align: right; color: var(--muted); font: 11px var(--mono); white-space: nowrap; }
    .step-description { margin-top: 4px; color: var(--muted); font-size: 12px; line-height: 1.45; }
    .step-skip-reason { margin-top: 4px; color: var(--amber); font-size: 12px; line-height: 1.45; }
    .step-retries { padding: 1px 6px; border-radius: 999px; background: var(--amber-soft); color: var(--amber); font: 11px var(--mono); }
    .artifact-filter { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 10px; font-size: 11px; color: var(--muted); }
    .artifact-filter select { max-width: 100%; padding: 4px 6px; border: 1px solid var(--line); border-radius: 5px; background: var(--paper); }
    .artifact-detail { margin-top: 8px; padding: 8px 10px; border: 1px solid var(--line); border-radius: 6px; font-size: 12px; overflow-wrap: anywhere; }
    .artifact-detail summary { cursor: pointer; }
    .artifact-info { margin-top: 8px; font-size: 11px; line-height: 1.7; color: var(--muted); }
    .artifact-note { color: var(--faint); margin: 6px 0; }
    .artifact-receipt { margin-top: 8px; font-size: 11px; color: var(--muted); }
    .artifact-detail pre { white-space: pre-wrap; overflow-wrap: anywhere; font: 11px/1.6 var(--mono); }
    .progress { height: 3px; margin-top: 10px; overflow: hidden; border-radius: 2px; background: var(--line); }
    .progress > i { display: block; height: 100%; width: 0; background: var(--accent); }
    ${progressWidths}
    .progress-copy { margin-top: 5px; color: var(--faint); font-size: 11px; }
    .progress-details { margin-top: 8px; display: grid; gap: 3px; }
    .progress-detail { min-width: 0; display: flex; align-items: baseline; gap: 6px; color: var(--muted); font: 11px/1.4 var(--mono); }
    .progress-detail b { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
    .progress-detail span { color: var(--faint); }
    .progress-detail.completed { color: var(--green); }
    .progress-detail.failed { color: var(--red); }
    .progress-detail.running { color: var(--accent); }
    .progress-detail.pending, .progress-detail.skipped { color: var(--amber); }
    .progress-detail-truncated { color: var(--faint); font: 11px/1.4 var(--mono); }
    .error-card { padding: 12px; border: 1px solid var(--red-line); border-radius: 8px; background: var(--red-soft); }
    .error-code { color: var(--red); font: 11px var(--mono); }
    .error-message { margin-top: 6px; font-size: 11px; line-height: 1.5; overflow-wrap: anywhere; }
    .error-steps { margin-bottom: 8px; display: flex; flex-wrap: wrap; align-items: center; gap: 6px; color: var(--muted); font-size: 12px; font-weight: 600; }
    .error-steps button, .error-steps code { padding: 2px 7px; border: 1px solid var(--red-line); border-radius: 5px; background: var(--paper); color: var(--red); font: 11px var(--mono); }
    .error-steps button { cursor: pointer; }
    .error-steps button:hover { background: var(--red-soft); }
    .debug-group { margin-top: 12px; padding-top: 11px; border-top: 1px solid var(--red-line); font-size: 11px; }
    .debug-group > strong { display: block; margin-bottom: 7px; font-size: 12px; }
    .debug-issues { margin: 0; padding: 0; list-style: none; display: grid; gap: 6px; }
    .debug-issues li { display: flex; flex-wrap: wrap; gap: 4px 9px; line-height: 1.45; overflow-wrap: anywhere; }
    .debug-issues code { color: var(--red); font: 11px var(--mono); overflow-wrap: anywhere; }
    .debug-cause { padding: 7px 0; border-top: 1px solid var(--red-line); overflow-wrap: anywhere; }
    .debug-cause:first-child { border-top: 0; }
    .debug-cause summary { cursor: pointer; font-size: 12px; line-height: 1.5; }
    .debug-cause-body { margin: 7px 0 0 15px; color: var(--muted); font: 11px/1.5 var(--mono); }
    .debug-note { margin-top: 7px; color: var(--muted); font-size: 12px; }
    .log-filters { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr); gap: 8px; margin: 16px 0 8px; }
    .log-filters label { min-width: 0; display: grid; gap: 4px; color: var(--muted); font-size: 11px; }
    .log-filters input, .log-filters select { min-width: 0; width: 100%; min-height: var(--control-height); padding: 4px 8px; border: 1px solid var(--line-strong); border-radius: var(--radius-control); background: var(--paper); color: var(--ink); font-size: 12px; }
    .log-empty { padding: 12px; border: 1px solid var(--line); border-radius: 8px; color: var(--muted); font-size: 12px; }
    .logs { border: 1px solid var(--rail-line); border-radius: var(--radius-control); background: var(--rail); color: var(--rail-ink); overflow: auto; max-height: 320px; container-type: inline-size; }
    .log-line { display: grid; grid-template-columns: 12ch 5ch minmax(0, 1fr); gap: 8px; padding: 8px 12px; border-bottom: 1px solid var(--rail-line); font: 11px/1.45 var(--mono); }
    .log-line:last-child { border-bottom: 0; }
    .log-time { color: var(--rail-muted); white-space: nowrap; }
    .log-level { color: var(--rail-muted); }
    .log-level.error { color: var(--rail-red); }
    .log-level.warn { color: var(--gold-light); }
    .log-message { overflow-wrap: anywhere; }
    @container (max-width: 320px) {
      .log-line { grid-template-columns: 12ch minmax(0, 1fr); row-gap: 4px; }
      .log-message { grid-column: 1 / -1; }
      .nested-run { grid-template-columns: auto minmax(0, 1fr); }
      .nested-run small { grid-column: 1 / -1; }
    }
    .transcript-record { padding: 12px 0; border-bottom: 1px solid var(--line); font-size: 12px; }
    .transcript-record pre { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 360px; overflow: auto; font: 11px/1.6 var(--mono); }
    .transcript-record summary { cursor: pointer; font-weight: 600; }
    @container (max-width: 460px) { .log-filters { grid-template-columns: 1fr 1fr; } .log-filters label:first-child { grid-column: 1 / -1; } }
    .empty { min-height: 216px; padding: 32px 16px; display: grid; place-items: center; text-align: center; color: var(--muted); }
    .empty-icon { width: 36px; height: 36px; margin: 0 auto 8px; display: grid; place-items: center; border: 1px solid var(--line); border-radius: var(--radius-control); background: var(--surface-subtle); }
    .empty strong { display: block; color: var(--ink); font-size: 13px; }
    .empty p { max-width: 300px; margin: 7px auto 0; font-size: 11px; line-height: 1.55; }
    .modal-backdrop { position: fixed; inset: 0; z-index: 50; padding: 16px; display: grid; place-items: center; background: rgb(34 35 31 / 45%); }
    .modal { width: min(720px, 100%); max-height: calc(100dvh - 32px); overflow: auto; border: 1px solid var(--line-strong); border-radius: var(--radius-panel); background: var(--paper); box-shadow: var(--shadow); }
    .confirm-modal { width: min(460px, 100%); }
    .confirm-body { padding: 18px 20px 20px; }
    .confirm-copy { margin: 0; color: var(--muted); font-size: 12px; line-height: 1.6; }
    .confirm-warning { margin: 14px 0 0; padding: 10px 11px; border: 1px solid var(--red-line); border-radius: 8px; background: var(--red-soft); color: var(--red); font-size: 12px; line-height: 1.5; }
    .confirm-actions { margin-top: 18px; display: flex; justify-content: flex-end; gap: 8px; }
    .modal-head { position: sticky; top: 0; z-index: 3; padding: 16px 20px; border-bottom: 1px solid var(--line); background: var(--paper); display: flex; justify-content: space-between; gap: 16px; }
    .modal-head h2 { margin: 0; font-size: 20px; font-weight: 600; line-height: 1.3; overflow-wrap: anywhere; }
    .modal-head p { margin: 6px 0 0; color: var(--muted); font-size: 11px; line-height: 1.5; }
    .close-button { font-size: 20px; line-height: 1; }
    .launch-form { padding: 18px 20px 20px; }
    .parameter-fields { margin: 4px 0 18px; display: grid; gap: 18px; }
    .form-section { min-width: 0; }
    .form-section + .form-section { padding-top: 16px; border-top: 1px solid var(--line); }
    .form-section-head { margin-bottom: 10px; display: flex; align-items: baseline; justify-content: space-between; gap: 12px; }
    .form-section-head strong { font-size: 11px; }
    .form-section-head span { color: var(--faint); font-size: 11px; }
    .execution-controls > summary { margin-bottom: 0; cursor: pointer; list-style: none; }
    .execution-controls > summary::-webkit-details-marker { display: none; }
    .execution-controls > summary strong::before { content: ""; display: inline-block; width: 5px; height: 5px; margin: 0 9px 2px 1px; border-right: 1.5px solid var(--muted); border-bottom: 1.5px solid var(--muted); transform: rotate(-45deg); transition: transform .15s ease; }
    .execution-controls[open] > summary strong::before { transform: rotate(45deg); }
    .execution-controls[open] > summary { margin-bottom: 10px; }
    .form-empty { margin: 0 0 16px; color: var(--muted); font-size: 11px; }
    .parameter-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
    .field { display: grid; gap: 4px; margin-bottom: 16px; }
    .field label { color: var(--muted); font-size: 12px; font-weight: 600; }
    .parameter-grid .field { min-width: 0; margin: 0; }
    .field select, .field textarea, .field input:not([type="checkbox"]) { width: 100%; border: 1px solid var(--line-strong); border-radius: var(--radius-control); background: var(--paper); }
    .field select, .field input:not([type="checkbox"]) { min-height: var(--control-height); padding: 0 8px; font-size: 13px; }
    .field select[multiple] { height: 104px; padding: 6px; }
    .field textarea { min-height: 82px; padding: 10px 11px; resize: vertical; font: 11px/1.55 var(--mono); }
    .field-hint { color: var(--faint); font-size: 11px; line-height: 1.5; }
    .boolean-field { min-height: 72px; padding: 11px 12px; border: 1px solid var(--line); border-radius: 8px; background: var(--paper); display: flex; align-items: flex-start; gap: 9px; cursor: pointer; transition: border-color .15s ease, background .15s ease; }
    .boolean-field:hover { border-color: var(--line-strong); background: var(--surface-subtle); }
    .boolean-field input { width: 15px; height: 15px; margin: 1px 0 0 auto; accent-color: var(--accent); }
    .boolean-field strong { display: block; font: 600 11px var(--mono); color: var(--ink); }
    .boolean-field small { display: block; margin-top: 5px; color: var(--muted); font-size: 11px; line-height: 1.4; }
    .required-mark { margin-left: 5px; color: var(--red); font-size: 11px; }
    .advanced { margin: 0 0 14px; border-top: 1px solid var(--line); padding-top: 11px; }
    .advanced summary { color: var(--muted); cursor: pointer; font-size: 12px; font-weight: 600; }
    .advanced .field { margin: 11px 0 0; }
    .command-help { max-height: 190px; margin: 10px 0 0; padding: 11px 12px; overflow: auto; border: 1px solid var(--line); border-radius: 8px; background: var(--surface-subtle); color: var(--muted); white-space: pre-wrap; font: 11px/1.5 var(--mono); }
    .plan-result { min-height: 110px; max-height: 340px; margin: 2px 0 15px; border: 1px solid var(--line); border-radius: 9px; overflow: auto; }
    .plan-placeholder { padding: 28px; color: var(--faint); font-size: 12px; text-align: center; }
    .plan-summary { padding: 10px 12px; border-bottom: 1px solid var(--line); background: var(--surface-subtle); display: flex; align-items: center; justify-content: space-between; gap: 12px; font-size: 12px; }
    .plan-selection-mode { padding: 10px 12px; border-bottom: 1px solid var(--amber-line); background: var(--selected); display: grid; gap: 3px; font-size: 11px; line-height: 1.45; }
    .plan-selection-mode strong { color: var(--accent); font-size: 12px; }
    .plan-selection-mode span { color: var(--muted); }
    .plan-steps { display: grid; }
    .plan-step { padding: 10px 12px; border-bottom: 1px solid var(--line); display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 5px 12px; }
    .plan-step:last-child { border-bottom: 0; }
    .plan-step-title { min-width: 0; display: flex; align-items: center; gap: 7px; }
    .plan-step-title strong { min-width: 0; overflow: hidden; text-overflow: ellipsis; font-size: 12px; white-space: nowrap; }
    .plan-step-id { color: var(--faint); font: 11px var(--mono); overflow-wrap: anywhere; }
    .plan-kind { padding: 2px 5px; border: 1px solid var(--line); border-radius: 999px; color: var(--faint); background: var(--paper); font-size: 11px; font-weight: 600; white-space: nowrap; }
    .plan-kind.pipeline { border-color: var(--amber-line); color: var(--accent); background: var(--amber-soft); }
    .plan-step > small { color: var(--faint); font-size: 11px; line-height: 1.4; }
    .plan-explanation { grid-column: 1 / -1; margin: 2px 0 0; padding: 0; list-style: none; display: grid; gap: 5px; }
    .plan-explanation li { display: grid; grid-template-columns: 90px minmax(0, 1fr); gap: 8px; color: var(--muted); font-size: 11px; line-height: 1.45; }
    .plan-explanation li strong { color: var(--ink); font-weight: 600; }
    .plan-references { display: inline-flex; flex-wrap: wrap; gap: 4px 7px; }
    .plan-references > span { min-width: 0; overflow-wrap: anywhere; }
    .plan-references code { font: 11px var(--mono); color: var(--accent); overflow-wrap: anywhere; }
    .plan-nested { grid-column: 1 / -1; padding: 8px 9px; border-radius: 6px; background: var(--selected); color: var(--accent); display: flex; align-items: center; flex-wrap: wrap; gap: 5px; font-size: 11px; }
    .plan-nested strong { margin-right: 3px; font: 600 11px var(--mono); }
    .plan-nested code { padding: 2px 4px; border: 1px solid var(--amber-line); border-radius: 4px; background: var(--paper); font: 11px var(--mono); }
    .plan-disposition { grid-row: 1 / span 2; grid-column: 2; align-self: center; padding: 3px 6px; border-radius: 999px; color: var(--green); background: var(--green-soft); font-size: 11px; font-weight: 600; }
    .plan-disposition.skipped { color: var(--amber); background: var(--amber-soft); }
    .launch-error { margin-bottom: 15px; padding: 10px 11px; border: 1px solid var(--red-line); border-radius: 8px; background: var(--red-soft); color: var(--red); font-size: 12px; line-height: 1.5; white-space: pre-wrap; }
    .modal-actions { position: sticky; bottom: 0; z-index: 2; margin: 0 -20px -20px; padding: 12px 20px; border-top: 1px solid var(--line); background: var(--paper); display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
    .toast { position: fixed; right: 22px; bottom: 22px; z-index: 60; max-width: min(420px, calc(100vw - 44px)); padding: 11px 13px; border: 1px solid var(--green-line); border-radius: 9px; background: var(--green-soft); color: var(--green); box-shadow: var(--shadow); font-size: 11px; }
    .hidden { display: none !important; }
    /* Pipeline navigation and recent outcomes */
    .rail-section { min-width: 0; min-height: 0; flex: 1; display: flex; flex-direction: column; margin-bottom: 12px; }
    .rail-label { margin: 20px 8px 4px; color: var(--rail-muted); font-size: 12px; font-weight: 600; }
    .rail-filter, .rail-select { width: 100%; min-width: 0; min-height: var(--control-height); padding: 4px 8px; border: 1px solid var(--rail-line); border-radius: var(--radius-control); background: var(--rail-hover); color: var(--rail-ink); font-size: 13px; }
    .rail-filter { margin-bottom: 8px; }
    .rail-filter::placeholder { color: var(--rail-muted); }
    .rail-pipelines { min-height: 0; overflow: auto; display: grid; align-content: start; gap: 4px; }
    .rail-name { min-width: 0; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .rail-dot { flex: none; width: 8px; height: 8px; border-radius: 50%; background: var(--faint); display: inline-block; }
    .rail-dot.completed { background: var(--rail-green); }
    .rail-dot.failed { background: var(--rail-red); }
    .rail-dot.cancelled { background: var(--rail-muted); }
    .rail-dot.running { background: transparent; border: 1.5px solid var(--gold); border-top-color: transparent; animation: spin .8s linear infinite; }
    .rail-strip { flex: none; display: inline-flex; gap: 2px; }
    .rail-strip i { width: 3px; height: 12px; border-radius: 1px; background: var(--rail-line); }
    .rail-strip i.completed { background: var(--rail-green); }
    .rail-strip i.failed { background: var(--rail-red); }
    .rail-strip i.cancelled { background: var(--rail-muted); }
    .rail-strip i.running { background: var(--gold-light); }
    .rail-group { min-height: 36px; margin-top: 4px; padding: 4px 8px; border: 0; border-radius: var(--radius-control); background: transparent; color: var(--rail-muted); cursor: pointer; text-align: left; font-size: 12px; }
    .rail-group:hover { color: var(--rail-ink); background: var(--rail-hover); }
    .rail-group::before { content: ""; display: inline-block; width: 5px; height: 5px; margin: 0 8px 2px 4px; border-right: 1.5px solid currentColor; border-bottom: 1.5px solid currentColor; transform: rotate(-45deg); }
    .rail-group[aria-expanded="true"]::before { transform: rotate(45deg); }
    .rail-empty { margin: 4px 8px; color: var(--rail-muted); font-size: 12px; }
    .rail-select { display: none; color-scheme: dark; }

    /* Page header and breadcrumb */
    .topbar-copy { flex: 1 1 280px; min-width: 0; }
    .topbar h1 { display: flex; align-items: center; gap: 12px; overflow-wrap: anywhere; }
    .topbar h1 .rail-dot { width: 10px; height: 10px; }
    .topbar h1 .rail-dot.completed { background: var(--green); }
    .topbar h1 .rail-dot.failed { background: var(--red); }
    .topbar h1 .rail-dot.cancelled { background: var(--muted); }
    .topbar h1 .rail-dot.idle { background: var(--line-strong); }
    .crumbs { margin-bottom: 6px; display: flex; flex-wrap: wrap; align-items: center; gap: 2px 6px; color: var(--faint); font-size: 11px; }
    .crumbs span { min-width: 0; display: inline-flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; overflow-wrap: anywhere; }
    .crumbs i { font-style: normal; color: var(--faint); }
    .crumbs button { max-width: 100%; padding: 0; border: 0; background: none; color: var(--accent); cursor: pointer; text-align: left; overflow-wrap: anywhere; }
    .crumbs button:hover { text-decoration: underline; }
    .crumbs [aria-current] { color: var(--muted); font-weight: 600; }

    /* Run lists and the run page */
    .run-page { display: grid; grid-template-columns: minmax(240px, 288px) minmax(0, 1fr); gap: 16px; align-items: start; }
    .history-toggle { display: none; }
    .run-page > .run-list-sheet { position: sticky; top: 16px; max-height: calc(100dvh - 32px); display: flex; flex-direction: column; }
    .detail-heading h2 { min-width: 0; margin: 0; font-size: 19px; font-weight: 600; line-height: 1.3; overflow-wrap: anywhere; }
    .run-outcome { color: var(--ink); }
    .run-outcome.failed { color: var(--red); }
    .run-outcome.cancelled { color: var(--muted); }
    .run-outcome.running { color: var(--accent); }
    .run-meta { margin: 4px 0 0; display: flex; flex-wrap: wrap; gap: 4px 12px; color: var(--muted); font-size: 12px; overflow-wrap: anywhere; }
    .run-diagnostics { margin-top: 12px; }
    .run-diagnostics > summary { width: fit-content; padding: 4px 0; color: var(--red); cursor: pointer; font-size: 13px; font-weight: 600; }
    .run-diagnostics > .error-card { margin-top: 4px; }
    .run-tabs { margin: 20px 0 4px; display: flex; flex-wrap: wrap; gap: 4px; border-bottom: 1px solid var(--line); }
    .run-tabs button { min-height: var(--control-height); margin-bottom: -1px; padding: 4px 12px; border: 0; border-bottom: 2px solid transparent; border-radius: var(--radius-control) var(--radius-control) 0 0; background: none; color: var(--muted); cursor: pointer; font-size: 13px; font-weight: 600; }
    .run-tabs button:hover { color: var(--ink); background: var(--surface-subtle); }
    .run-tabs button[aria-selected="true"] { border-bottom-color: var(--accent); color: var(--ink); }
    .pipeline-page > .run-tabs { margin-top: 0; margin-bottom: 16px; }
    .run-definition-facts { margin: 14px 0 0; display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 8px 16px; overflow-wrap: anywhere; font-size: 12px; }
    .run-definition-facts dt { color: var(--faint); font-size: 11px; font-weight: 600; padding-top: 2px; }
    .run-definition-facts dd { margin: 0; }
    .run-definition-facts code { font: 11px var(--mono); }
    .graph-source { margin: 0 0 12px; color: var(--muted); font-size: 11px; }

    /* Steps with the inspector drawer */
    .steps-layout { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; align-items: start; }
    .steps-layout.has-drawer { grid-template-columns: minmax(0, 1fr) minmax(272px, 36%); }
    .drawer-slot { position: sticky; top: 16px; min-width: 0; }
    .step-drawer { position: relative; max-height: calc(100dvh - 32px); overflow: auto; border: 1px solid var(--line); border-radius: var(--radius-panel); background: var(--paper); }
    .step-drawer .drawer-close { position: absolute; top: 8px; right: 8px; z-index: 1; }
    .graph-inspector { min-width: 0; padding: var(--panel-inset); display: grid; gap: 12px; overflow-wrap: anywhere; }
    .graph-inspector > .graph-kicker { padding-right: 36px; }
    .graph-inspector .logs { max-height: 240px; }
    .step-telemetry:empty { display: none; }
    .step.selectable { cursor: pointer; }
    .step.selectable:hover { background: var(--surface-subtle); }
    .step.selected { background: var(--selected); box-shadow: inset 3px 0 var(--gold); }
    .step-title { min-width: 0; padding: 0; border: 0; background: none; color: inherit; cursor: pointer; text-align: left; font-size: 13px; font-weight: 600; overflow-wrap: anywhere; }
    .step-title:hover { color: var(--accent); text-decoration: underline; }
    .graph-legend-hint { margin-left: auto; color: var(--faint); }

    @media (max-width: 1360px) {
      .steps-layout.has-drawer { grid-template-columns: minmax(0, 1fr); }
      .drawer-slot { position: fixed; top: 12px; right: 12px; bottom: 12px; z-index: 40; width: min(380px, calc(100vw - 24px)); }
      .step-drawer { height: 100%; max-height: 100%; box-shadow: var(--shadow); }
    }
    .run-investigation .steps-layout.has-drawer { grid-template-columns: minmax(0, 1fr); }
    .run-investigation .drawer-slot { position: static; width: auto; z-index: auto; }
    .run-investigation .step-drawer { height: auto; max-height: none; overflow: visible; box-shadow: none; }
    .run-investigation :is(.steps-layout > .step-list, .graph-canvas) { max-height: min(36dvh, 400px); overflow: auto; }
    @container (width < 640px) {
      .run-investigation .has-drawer :is(.steps-layout > .step-list, .graph-canvas) { max-height: clamp(128px, 24dvh, 230px); }
    }
    @container (max-width: 440px) {
      .detail .run-tabs { flex-wrap: nowrap; gap: 0; overflow-x: auto; }
      .detail .run-tabs button { flex: none; margin-bottom: 0; padding-inline: 8px; white-space: nowrap; }
      .detail .run-tabs button:focus-visible { outline-offset: -2px; }
      .run-investigation .step-counts { display: none; }
    }
    @container (min-width: 640px) {
      .run-investigation .steps-layout.has-drawer { grid-template-columns: minmax(0, 1fr) minmax(272px, 42%); }
      .run-investigation :is(.steps-layout > .step-list, .graph-canvas, .step-drawer) { max-height: min(62dvh, 640px); overflow: auto; }
    }
    @media (max-width: 1020px) {
      .shell { grid-template-columns: 196px minmax(0, 1fr); }
      .run-page { grid-template-columns: minmax(0, 1fr); gap: 12px; }
      .history-toggle { display: inline-flex; align-items: center; justify-self: start; gap: 8px; }
      .history-toggle::after { content: ''; width: 5px; height: 5px; border: solid currentColor; border-width: 0 1.5px 1.5px 0; transform: rotate(45deg) translateY(-2px); }
      .history-toggle[aria-expanded="true"]::after { transform: rotate(225deg) translateY(-1px); }
      .run-page > .run-list-sheet { position: static; max-height: none; }
      .run-page:not(.history-open) > .run-list-sheet { display: none; }
      .run-page .run-list { max-height: 252px; }
    }
    @media (max-width: 680px) {
      .shell { display: block; }
      .rail { z-index: 10; height: 56px; padding: 8px 12px; flex-direction: row; align-items: center; gap: 8px; }
      .brand { align-self: center; min-height: var(--control-height); margin: 0; padding: 4px; }
      .brand-copy, .rail-label, .rail-filter, .rail-pipelines, .connection, .rail-action span, .nav button span, .nav-count { display: none; }
      .rail-section { margin: 0; }
      .rail-select { display: block; }
      .nav button { width: 36px; justify-content: center; }
      .rail-foot { margin: 0; padding: 0; border: 0; }
      .rail-action { width: 36px; min-height: 36px; margin: 0; justify-content: center; }
      .workspace { padding: 16px 12px 32px; }
      .topbar { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; margin-bottom: 16px; }
      .topbar:not(:has(.search)) { grid-template-columns: minmax(0, 1fr) auto; }
      .toolbar { justify-content: flex-end; }
      .search { flex: 1; width: auto; }
      .activity-overview > div { padding: 8px; }
      .activity-overview dd { font-size: 20px; }
      .log-line { padding-inline: 8px; }
      .parameter-grid { grid-template-columns: minmax(0, 1fr); }
    }
    .definition-history { margin-bottom: 20px; }
    .definition-body { padding: 18px; display: grid; gap: 12px; }
    .definition-body select { max-width: 100%; }
    .definition-body > label.field { color: var(--muted); font-size: 12px; font-weight: 600; }
    .definition-body > label.field select { min-height: var(--control-height); padding: 0 8px; border: 1px solid var(--line-strong); border-radius: var(--radius-control); background: var(--paper); color: var(--ink); font-size: 13px; font-weight: 400; }
    .definition-body details > summary { cursor: pointer; font-size: 12px; font-weight: 600; }
    .definition-identity,    .definition-changes { overflow-wrap: anywhere; font-size: 12px; }
    .definition-changes li { margin-bottom: 10px; }
    .section-title-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; color: var(--muted); font-size: 12px; font-weight: 400; }
    .view-toggle { display: inline-flex; padding: 2px; border: 1px solid var(--line); border-radius: var(--radius-control); background: var(--ground); }
    .view-toggle button { min-height: 28px; padding: 4px 8px; border: 1px solid transparent; border-radius: 4px; background: none; color: var(--muted); cursor: pointer; font-size: 12px; font-weight: 600; }
    .view-toggle button[aria-pressed="true"] { border-color: var(--line); background: var(--paper); color: var(--ink); }
    ${STUDIO_GRAPH_STYLE}
    ${STUDIO_ACTIVITY_STYLE}
    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after { scroll-behavior: auto !important; transition-duration: .01ms !important; animation-duration: .01ms !important; animation-iteration-count: 1 !important; }
    }
  `;
