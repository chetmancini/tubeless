export const STUDIO_GRAPH_STYLE = String.raw`
    .graph-panel { border: 1px solid var(--line); border-radius: 9px; overflow: hidden; background: var(--paper); }
    .graph-canvas { max-height: 640px; padding: 8px; overflow: auto; background-image: radial-gradient(circle, var(--line-strong) 1px, transparent 1.2px); background-size: 16px 16px; }
    .graph-canvas svg { display: block; margin: 0 auto; overflow: visible; }
    .graph-hit, .graph-edge-group, .graph-badge, .graph-run-header { cursor: pointer; outline: none; }
    .graph-node { animation: graph-enter .35s ease-out both; }
    .graph-disc { fill: var(--surface-subtle); stroke: var(--line-strong); stroke-width: 1.5; transform-box: fill-box; transform-origin: center; transition: fill .3s ease, stroke .3s ease; }
    .graph-ring { fill: none; stroke: currentColor; stroke-width: 1.2; opacity: .45; }
    .graph-halo { fill: currentColor; opacity: 0; transform-box: fill-box; transform-origin: center; }
    .graph-focus { fill: none; stroke: transparent; stroke-width: 2; }
    .graph-hit:hover .graph-disc { stroke-width: 2.4; }
    .graph-hit:focus-visible .graph-focus { stroke: var(--accent); stroke-dasharray: 3 3; }
    .graph-node.selected .graph-focus { stroke: var(--accent); }
    .graph-spinner { display: none; fill: none; stroke: var(--accent); stroke-width: 3; stroke-linecap: round; transform-box: fill-box; transform-origin: center; }
    .graph-icon { fill: none; stroke: currentColor; stroke-width: 2.2; stroke-linecap: round; stroke-linejoin: round; }
    .graph-label { fill: var(--ink); font: 600 11px var(--sans); text-anchor: middle; pointer-events: none; }
    .graph-node { color: var(--faint); }
    .graph-node.planned .graph-disc { stroke-dasharray: 3 3; }
    .graph-node.planned .graph-label { fill: var(--muted); font-weight: 500; }
    .graph-node.running { color: var(--accent); }
    .graph-node.running .graph-disc { fill: var(--amber-soft); stroke: var(--amber-line); }
    .graph-node.running .graph-spinner { display: inline; animation: graph-spin 1.4s linear infinite, graph-arc 1.4s ease-in-out infinite; }
    .graph-node.completed { color: var(--green); }
    .graph-node.completed .graph-disc { fill: var(--green-soft); stroke: var(--green); }
    .graph-node.failed { color: var(--red); }
    .graph-node.failed .graph-disc { fill: var(--red-soft); stroke: var(--red); }
    .graph-node.cancelled { color: var(--muted); }
    .graph-node.cancelled .graph-disc { fill: var(--surface-subtle); stroke: var(--muted); }
    .graph-node.cancelled .graph-icon { fill: currentColor; stroke-width: 1; }
    .graph-node.skipped { color: var(--faint); }
    .graph-node.skipped .graph-disc { fill: var(--surface-subtle); stroke: var(--line-strong); stroke-dasharray: 2 2; }
    .graph-node.skipped .graph-label { fill: var(--muted); }
    .graph-node.pulse .graph-icon { stroke-dasharray: 20; animation: graph-draw .45s .1s ease-out both; }
    .graph-node.pulse .graph-halo { animation: graph-ripple .9s ease-out; }
    .graph-badge circle { fill: var(--ink); stroke: var(--paper); stroke-width: 1.5; transition: fill .2s ease; }
    .graph-badge.expanded circle, .graph-badge:hover circle { fill: var(--accent); }
    .graph-badge:focus-visible circle { stroke: var(--accent); stroke-width: 2.5; }
    .graph-badge text { fill: var(--paper); font: 600 7px var(--sans); text-anchor: middle; pointer-events: none; }
    .graph-edge-group { color: var(--line-strong); transition: color .4s ease; animation: graph-enter .35s ease-out both; }
    .graph-edge { fill: none; stroke: currentColor; stroke-width: 1.6; transition: stroke-width .2s ease; }
    .graph-edge-head { fill: currentColor; }
    .graph-edge-hit { fill: none; stroke: transparent; stroke-width: 12; }
    .graph-edge-flow { fill: none; stroke: var(--accent); stroke-width: 2.6; stroke-linecap: round; stroke-dasharray: 1 11; animation: graph-flow .7s linear infinite; }
    .graph-edge-group:hover .graph-edge, .graph-edge-group:focus-visible .graph-edge, .graph-edge-group.selected .graph-edge { stroke-width: 3; }
    .graph-edge-group.selected { color: var(--accent); }
    .graph-edge-group.candidate .graph-edge { stroke-dasharray: 5 4; }
    .graph-edge-group.candidate { color: var(--line-strong); }
    .graph-edge-group.active { color: var(--gold); }
    .graph-edge-group.active .graph-edge-head { fill: var(--accent); }
    .graph-edge-group.used { color: var(--green); }
    .graph-edge-group.blocked { color: var(--red); }
    .graph-edge-group.blocked .graph-edge { stroke-dasharray: 2 3; }
    .graph-edge-group.unused { color: var(--line); }
    .graph-edge-group.optional .graph-edge { stroke-width: 1.2; }
    .graph-edge-group.gate .graph-edge { stroke-dasharray: 1 4; stroke-linecap: round; stroke-width: 1.8; }
    .graph-edge-group.gate.settled, .graph-edge-group.gate.candidate { color: var(--amber-line); }
    .graph-edge-group.gate.tripped { color: var(--red); }
    .graph-frame { fill: var(--paper); stroke: var(--line-strong); stroke-dasharray: 3 3; animation: graph-enter .3s ease-out both; }
    .graph-run-frame { fill: var(--paper); stroke: var(--line-strong); }
    .graph-run-frame.running { stroke: var(--gold); }
    .graph-run-frame.completed { stroke: var(--green); }
    .graph-run-frame.failed { stroke: var(--red); }
    .graph-run-frame.cancelled { stroke: var(--line-strong); }
    .graph-run-frame.selected { stroke: var(--accent); stroke-width: 2; }
    .graph-run-header rect { fill: var(--surface-subtle); }
    .graph-run-header:focus-visible rect, .graph-run-header:hover rect { fill: var(--amber-soft); }
    .graph-run-label { padding-block: 3px; overflow: hidden; color: var(--muted); font: 600 11px/16px var(--mono); text-overflow: ellipsis; white-space: nowrap; }
    .graph-sequence { fill: none; stroke: var(--line-strong); stroke-dasharray: 2 3; }
    .graph-more { fill: var(--muted); font: 11px var(--mono); text-anchor: middle; }
    .graph-inspector h3 { margin: 0; overflow-wrap: anywhere; font: 600 13px var(--mono); }
    .graph-inspector .status { justify-self: start; }
    .graph-kicker { color: var(--muted); font-size: 11px; font-weight: 600; }
    .graph-hint { margin: 0; color: var(--muted); font-size: 11px; line-height: 1.5; }
    .graph-facts { margin: 0; display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 5px 14px; font-size: 11px; }
    .graph-facts dt { color: var(--muted); }
    .graph-facts dd { margin: 0; min-width: 0; overflow-wrap: anywhere; font-family: var(--mono); }
    .graph-io h4 { margin: 4px 0 6px; color: var(--muted); font-size: 11px; font-weight: 600; }
    .graph-io > button { width: 100%; margin-bottom: 4px; padding: 6px 8px; border: 1px solid var(--line); border-radius: 7px; background: var(--paper); cursor: pointer; display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 4px 8px; text-align: left; }
    .graph-io > button:hover { border-color: var(--line-strong); }
    .graph-io > button .status { grid-row: span 2; }
    .graph-io > button code { font: 11px var(--mono); overflow-wrap: anywhere; }
    .graph-io > button small { grid-column: 2; color: var(--faint); font-size: 11px; }
    .graph-edge-state { margin: 0; padding: 7px 9px; border-radius: 7px; background: var(--surface-subtle); font-size: 11px; }
    .graph-edge-state.active { background: var(--amber-soft); color: var(--accent); }
    .graph-edge-state.used, .graph-edge-state.settled { background: var(--green-soft); color: var(--green); }
    .graph-edge-state.blocked, .graph-edge-state.tripped { background: var(--red-soft); color: var(--red); }
    .graph-edge-state.candidate { background: var(--amber-soft); color: var(--amber); }
    .graph-actions { display: flex; flex-wrap: wrap; gap: 6px; }
    .graph-legend { padding: 8px 12px; border-top: 1px solid var(--line); display: flex; flex-wrap: wrap; gap: 4px 12px; color: var(--muted); font-size: 11px; }
    .graph-legend span { display: inline-flex; align-items: center; gap: 5px; }
    .graph-legend i { width: 9px; height: 9px; border: 1.5px solid var(--line-strong); border-radius: 50%; background: var(--surface-subtle); }
    .graph-legend i.running { border-color: var(--accent); border-top-color: var(--amber-line); background: var(--amber-soft); }
    .graph-legend i.completed { border-color: var(--green); background: var(--green-soft); }
    .graph-legend i.failed { border-color: var(--red); background: var(--red-soft); }
    .graph-legend i.cancelled { border-color: var(--muted); background: var(--surface-subtle); }
    .graph-legend i.skipped { border-style: dotted; background: var(--surface-subtle); }
    .graph-legend i.planned { border-style: dashed; }
    .graph-legend i.run { box-shadow: inset 0 0 0 2px var(--paper), inset 0 0 0 3px var(--line-strong); }
    .graph-legend b { width: 16px; height: 0; border-top: 2px solid var(--green); }
    .graph-legend b.candidate { border-top: 2px dashed var(--line-strong); }
    .graph-legend b.gate { border-top: 2px dotted var(--red-line); }
    @keyframes graph-enter { from { opacity: 0; } }
    @keyframes graph-spin { to { transform: rotate(360deg); } }
    @keyframes graph-arc { 0% { stroke-dasharray: 8 92; stroke-dashoffset: 0; } 50% { stroke-dasharray: 55 45; stroke-dashoffset: -15; } 100% { stroke-dasharray: 8 92; stroke-dashoffset: -100; } }
    @keyframes graph-ripple { 0% { opacity: .45; transform: scale(.7); } 100% { opacity: 0; transform: scale(1.7); } }
    @keyframes graph-draw { from { stroke-dashoffset: 20; } to { stroke-dashoffset: 0; } }
    @keyframes graph-flow { from { stroke-dashoffset: 24; } to { stroke-dashoffset: 0; } }
  `;
