export const STUDIO_SEARCH_STYLE = String.raw`
    .rail-search { display: flex; align-items: center; gap: 8px; min-height: var(--control-height); padding: 4px 8px; margin-bottom: 12px; background: var(--rail-hover); border: 1px solid var(--rail-line); border-radius: var(--radius-control); color: var(--rail-muted); font-size: 13px; cursor: pointer; }
    .rail-search:hover { color: var(--rail-ink); border-color: var(--rail-muted); }
    .rail-search kbd, .quick-help kbd { padding: 1px 4px; border: 1px solid var(--rail-line); border-radius: 4px; font: 11px/1.4 var(--mono); }
    .rail-search kbd { margin-left: auto; }
    body:has(.quick-search[open]) { overflow: hidden; }
    .quick-search { width: min(560px, calc(100% - 24px)); max-width: none; max-height: 76dvh; margin: 12dvh auto auto; padding: 0; border: 1px solid var(--line-strong); border-radius: 12px; background: var(--paper); box-shadow: var(--shadow); color: var(--ink); }
    .quick-search[open] { display: flex; flex-direction: column; }
    .quick-search::backdrop { background: rgb(34 35 31 / 45%); }
    .quick-search-field { display: flex; align-items: center; padding: 8px 12px 8px 18px; gap: 8px; border-bottom: 1px solid var(--line); }
    .quick-search-field input { min-width: 0; flex: 1; padding: 0; border: 0; background: transparent; color: inherit; font-size: 16px; }
    .quick-search-field input:focus-visible { outline: none; }
    .quick-search-field:focus-within { border-color: var(--gold); }
    .quick-search-field button { width: 34px; height: 34px; border: 0; border-radius: 6px; background: transparent; color: var(--muted); cursor: pointer; font-size: 22px; }
    .quick-search-field button:hover { background: var(--surface-subtle); }
    .quick-results { overflow-y: auto; overscroll-behavior: contain; padding: 4px 8px 8px; scroll-padding-block: 8px; }
    .quick-heading { padding: 10px 10px 4px; color: var(--muted); font-size: 12px; font-weight: 600; }
    .quick-results [role=option] { display: flex; align-items: center; min-height: 38px; padding: 6px 10px; gap: 10px; cursor: pointer; border-radius: var(--radius-control); }
    .quick-results [aria-selected=true] { background: var(--selected); }
    .quick-label, .quick-detail { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .quick-label { flex: 1; font-weight: 500; }
    .quick-detail { max-width: 50%; font: 11px var(--mono); color: var(--muted); }
    .quick-status { color: var(--muted); font-size: 12px; text-transform: capitalize; }
    .quick-status.failed { color: var(--red); }
    .quick-status.completed { color: var(--green); }
    .quick-status.running { color: var(--amber); }
    .quick-enter { color: var(--accent); visibility: hidden; }
    [aria-selected=true] .quick-enter { visibility: visible; }
    .quick-help { display: flex; gap: 5px; align-items: center; padding: 10px 18px; border-top: 1px solid var(--line); background: var(--ground); color: var(--muted); font-size: 12px; }
    .quick-help kbd { border-color: var(--line-strong); background: var(--paper); }
    .quick-help kbd:nth-of-type(n+3) { margin-left: 10px; }
    @media (max-width: 680px) {
      .rail-search { margin: 0; width: 36px; justify-content: center; }
      .rail-search span, .rail-search kbd, .quick-help, .quick-enter { display: none; }
      .quick-search { margin-top: 12px; max-height: min(70dvh, 520px); }
      .quick-results [role=option] { min-height: 44px; display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 2px 8px; }
      .quick-status { grid-area: 1 / 2; }
      .quick-detail { grid-column: 1 / -1; max-width: 100%; }
    }
`;
