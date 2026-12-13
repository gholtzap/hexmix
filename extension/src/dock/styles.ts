// Styles for the dock's shadow root. The page's CSS can't reach in, and these can't leak out.
export const styles = `
:host { all: initial; }
* { box-sizing: border-box; }
.root {
  --fg: #f5f5f7; --muted: #a1a1a6; --faint: #6e6e73; --focus: #0a84ff; --ok: #30d158; --warn: #ff9f0a;
  --surface: rgb(30 30 32 / 0.86); --solid: rgb(30 30 32 / 0.96); --well: rgb(255 255 255 / 0.07);
  --hover: rgb(255 255 255 / 0.09); --line: rgb(255 255 255 / 0.08);
  position: fixed; left: 0; right: 0; bottom: 0; pointer-events: none;
  font: 13px/18px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui, sans-serif;
  color: var(--fg); -webkit-font-smoothing: antialiased; text-align: left; letter-spacing: normal;
  color-scheme: dark;
}
.root[hidden] { display: none; }
.stack { position: absolute; left: 50%; bottom: 20px; transform: translateX(-50%); display: grid; justify-items: center; gap: 12px; width: max-content; max-width: calc(100vw - 16px); }
.glass {
  pointer-events: auto; background: var(--surface);
  backdrop-filter: blur(28px) saturate(1.8); -webkit-backdrop-filter: blur(28px) saturate(1.8);
  box-shadow: inset 0 0 0 0.5px rgb(255 255 255 / 0.16), 0 0 0 0.5px rgb(0 0 0 / 0.6), 0 16px 48px -8px rgb(0 0 0 / 0.45), 0 2px 6px rgb(0 0 0 / 0.2);
}
.panel { background: var(--solid); border-radius: 16px; max-width: calc(100vw - 16px); }

/* Dock */
.dock { display: flex; align-items: center; gap: 2px; height: 52px; padding: 0 8px; border-radius: 16px; }
.sep { flex: none; width: 1px; height: 20px; margin: 0 6px; background: rgb(255 255 255 / 0.1); }
button { font: inherit; color: inherit; background: none; border: 0; margin: 0; padding: 0; cursor: pointer; -webkit-tap-highlight-color: transparent; }
button:disabled { cursor: default; color: var(--faint); }
:focus { outline: none; }
:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
.name { display: flex; align-items: center; gap: 8px; height: 36px; padding: 0 10px; border-radius: 10px; font-weight: 500; white-space: nowrap; max-width: 220px; }
.name span:first-child { overflow: hidden; text-overflow: ellipsis; }
.name .count { color: var(--muted); font-weight: 400; font-variant-numeric: tabular-nums; }
.name:hover, .name[aria-expanded="true"] { background: var(--hover); }
.swatches { display: flex; gap: 6px; padding: 0 4px; }
.swatch { position: relative; width: 28px; height: 28px; border-radius: 8px; box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.16); }
.swatch:hover, .swatch:focus-visible { box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.16), 0 0 0 2px rgb(30 30 32), 0 0 0 3px rgb(255 255 255 / 0.55); }
.swatch.slot, .swatch.slot:hover, .swatch.slot:focus-visible { display: grid; place-items: center; color: var(--muted); box-shadow: none; border: 1px dashed rgb(255 255 255 / 0.28); }
.swatch.slot:hover, .swatch.slot:focus-visible { border-color: rgb(255 255 255 / 0.55); color: var(--fg); }
.swatch.slot svg { width: 14px; height: 14px; stroke-width: 1.25; }
.swatch[aria-expanded="true"] { box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.16), 0 0 0 2px rgb(30 30 32), 0 0 0 3.5px var(--fg); }
.swatch[data-locked]::after { content: ""; position: absolute; left: 9px; right: 9px; bottom: -7px; height: 2px; border-radius: 1px; background: var(--fg); }
.icon { position: relative; display: grid; place-items: center; flex: none; width: 36px; height: 36px; border-radius: 10px; }
.icon:hover:not(:disabled), .icon[aria-expanded="true"], .icon[aria-pressed="true"] { background: var(--hover); }
.icon.solid { background: var(--fg); color: #1c1c1e; }
.icon.solid:hover { background: #fff; }
.icon.small { width: 32px; height: 32px; border-radius: 8px; }
.icon svg { width: 16px; height: 16px; stroke-width: 1.25; }

/* Tooltips */
.tip-anchor { position: relative; display: inline-flex; }
.tip {
  position: absolute; bottom: calc(100% + 10px); left: 50%; transform: translateX(-50%); z-index: 3;
  display: flex; align-items: center; gap: 8px; height: 28px; padding: 0 8px; border-radius: 8px;
  background: #2c2c2e; box-shadow: 0 0 0 0.5px rgb(255 255 255 / 0.14), 0 6px 16px rgb(0 0 0 / 0.35);
  color: var(--fg); font-size: 12px; line-height: 16px; white-space: nowrap; pointer-events: none;
  opacity: 0; transition: opacity 120ms;
}
.tip[data-side="below"] { bottom: auto; top: calc(100% + 8px); }
.tip-anchor:hover > .tip, .tip-anchor:focus-within > .tip:not([data-hover-only]) { opacity: 1; transition-delay: 400ms; }
.tip-anchor:has(:focus-visible) > .tip { opacity: 1; transition-delay: 0ms; }
.tip-anchor:has([aria-expanded="true"]) > .tip { display: none; }
kbd { font: inherit; font-size: 12px; height: 18px; min-width: 18px; padding: 0 5px; border-radius: 4px; background: rgb(255 255 255 / 0.12); color: #c7c7cc; display: inline-flex; align-items: center; justify-content: center; }

/* Notices */
.notice { display: flex; align-items: center; gap: 8px; min-height: 40px; padding: 4px 4px 4px 12px; border-radius: 12px; color: #d1d1d6; }
.notice p { margin: 0; }
.notice:not(:has(iframe)) { padding-right: 12px; }

/* Shared panel parts */
.panel-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 12px; }
.panel-title { font-weight: 500; }
.label { color: var(--muted); font-size: 12px; line-height: 16px; }
.seg { display: inline-flex; padding: 2px; border-radius: 8px; background: var(--well); }
.seg button { height: 24px; padding: 0 10px; border-radius: 6px; color: var(--muted); font-size: 12px; white-space: nowrap; }
.seg button[aria-pressed="true"], .seg button[aria-selected="true"] { background: rgb(255 255 255 / 0.14); color: var(--fg); }
.field { height: 32px; width: 100%; padding: 0 10px; border-radius: 8px; border: 0; background: var(--well); box-shadow: inset 0 0 0 0.5px rgb(255 255 255 / 0.1); color: var(--fg); font: inherit; }
.field:focus { box-shadow: inset 0 0 0 1px var(--focus), 0 0 0 3px rgb(10 132 255 / 0.25); }
.field::placeholder { color: var(--faint); }
.mono { font-variant-numeric: tabular-nums; }
.switch { position: relative; flex: none; width: 28px; height: 16px; border-radius: 8px; background: rgb(255 255 255 / 0.16); }
.switch::after { content: ""; position: absolute; top: 2px; left: 2px; width: 12px; height: 12px; border-radius: 50%; background: #fff; transition: left 120ms; }
[aria-checked="true"] > .switch { background: var(--ok); }
[aria-checked="true"] > .switch::after { left: 14px; }
.toggle { display: inline-flex; align-items: center; gap: 8px; height: 28px; padding: 0 4px; border-radius: 6px; color: #d1d1d6; }

/* Browse */
.browse { width: 760px; padding: 12px; }
.browse-bar { display: flex; align-items: center; gap: 8px; }
.tabs { display: flex; gap: 2px; }
.tab { height: 30px; padding: 0 10px; border-radius: 8px; display: inline-flex; align-items: center; gap: 6px; color: var(--muted); }
.tab[aria-selected="true"] { background: rgb(255 255 255 / 0.1); color: var(--fg); }
.tab .n { color: var(--faint); }
.search { margin-left: auto; width: 280px; height: 30px; }
.filters { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; margin: 12px 2px; }
.dots { display: flex; gap: 4px; }
.dot { width: 22px; height: 22px; border-radius: 50%; display: grid; place-items: center; }
.dot i { width: 16px; height: 16px; border-radius: 50%; box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.18); }
.dot[aria-pressed="true"] { box-shadow: 0 0 0 1.5px var(--fg); }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 8px; max-height: min(392px, calc(100vh - 260px)); overflow-y: auto; margin: 0 -4px; padding: 4px; overscroll-behavior: contain; scrollbar-width: thin; }
.card { position: relative; display: grid; gap: 8px; width: 100%; padding: 6px; border-radius: 12px; text-align: left; }
.card:hover, .card:focus-visible { background: var(--hover); }
.card:focus-visible { outline-offset: 0; }
.card:hover .thumb, .card:focus-visible .thumb { box-shadow: 0 0 0 2px var(--fg); }
.card .nm { display: flex; align-items: center; gap: 6px; padding: 0 2px 2px; min-width: 0; color: var(--muted); font-size: 12px; line-height: 16px; }
.card .nm span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.card:hover .nm, .card[aria-current="true"] .nm { color: var(--fg); }
.card[aria-current="true"] .nm::before { content: ""; flex: none; width: 6px; height: 6px; border-radius: 50%; background: var(--ok); }
.card .remove { position: absolute; top: 10px; right: 10px; opacity: 0; background: rgb(30 30 32 / 0.9); }
.card-wrap { position: relative; }
.card-wrap:hover .remove, .remove:focus-visible { opacity: 1; }
.thumb { position: relative; height: 96px; border-radius: 8px; overflow: hidden; padding: 12px; box-shadow: inset 0 0 0 1px rgb(127 127 127 / 0.2); }
.thumb .l { height: 7px; border-radius: 4px; }
.thumb .l + .l { margin-top: 5px; }
.thumb .p { height: 4px; border-radius: 2px; margin-top: 10px; }
.thumb .b { display: flex; gap: 4px; margin-top: 12px; }
.thumb .b i { width: 30px; height: 11px; border-radius: 3px; }
.thumb .b i + i { width: 24px; }
.thumb .side { position: absolute; right: 10px; top: 12px; bottom: 12px; width: 34%; border-radius: 5px; padding: 7px; }
.thumb .side b { display: block; height: 3px; border-radius: 2px; margin-bottom: 5px; }
.empty { display: grid; justify-items: center; gap: 8px; padding: 40px 0; color: var(--muted); }
.more { height: 1px; }

/* Color editor */
.edit { position: absolute; bottom: calc(100% + 12px); width: 296px; padding: 12px; }
.sv { position: relative; height: 156px; border-radius: 10px; touch-action: none; cursor: crosshair; }
.knob { position: absolute; width: 18px; height: 18px; margin: -9px 0 0 -9px; border-radius: 50%; box-shadow: 0 0 0 2.5px #fff, 0 1px 4px rgb(0 0 0 / 0.4); pointer-events: none; }
.hue { position: relative; height: 12px; margin: 14px 0 12px; border-radius: 6px; touch-action: none; cursor: pointer; background: linear-gradient(90deg, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00); }
.hue .knob { top: 50%; width: 16px; height: 16px; margin: -8px 0 0 -8px; }
.erow { display: flex; align-items: center; gap: 4px; }
.erow .field { flex: 1; margin-right: 4px; }
.near { display: grid; grid-template-columns: repeat(7, 1fr); gap: 4px; margin: 12px 0; }
.near button { height: 24px; border-radius: 6px; box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.12); }
.near button[aria-pressed="true"] { box-shadow: 0 0 0 1.5px rgb(30 30 32), 0 0 0 3px var(--fg); }
.facts { display: grid; gap: 6px; padding-top: 12px; border-top: 1px solid var(--line); }
.fact { display: flex; align-items: center; gap: 8px; color: #d1d1d6; }
.fact .chip { width: 24px; height: 16px; border-radius: 4px; font-size: 12px; line-height: 16px; font-weight: 500; text-align: center; box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.12); }
.fact .v { margin-left: auto; font-variant-numeric: tabular-nums; color: var(--fg); }
.fact .ok { color: var(--ok); }
.fact .low { color: var(--warn); }

/* Fonts */
.fonts { width: 320px; padding: 6px; }
.font-row { display: flex; align-items: center; gap: 12px; width: 100%; height: 48px; padding: 0 10px; border-radius: 10px; text-align: left; }
.font-row:hover, .font-row:focus-visible { background: var(--hover); }
.font-row .aa { width: 32px; font-size: 24px; line-height: 24px; text-align: center; }
.font-row .names { display: grid; min-width: 0; }
.font-row .names span:last-child { color: var(--muted); font-size: 12px; line-height: 16px; }
.font-row .check { margin-left: auto; color: var(--fg); }
.font-row .check svg { width: 16px; height: 16px; stroke-width: 1.25; }

/* Save */
.save { width: 380px; padding: 6px; }
.sec { padding: 10px; }
.sec + .sec { border-top: 1px solid var(--line); }
.row { display: flex; align-items: center; gap: 8px; }
.row.between { justify-content: space-between; }
.access { display: block; width: 100%; height: 32px; border: 0; color-scheme: dark; background: transparent; }
.notice .access { width: 32px; height: 32px; }
.code { margin: 10px 0; max-height: 176px; overflow: auto; padding: 10px 12px; border-radius: 8px; background: rgb(0 0 0 / 0.35); font: 12px/18px ui-monospace, "SF Mono", Menlo, Consolas, monospace; color: #c7c7cc; white-space: pre; scrollbar-width: thin; }
.visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }

/* Narrow windows */
@media (max-width: 640px) {
  .history { display: none; }
  .name .count { display: none; }
  .name { max-width: 120px; }
}
@media (max-width: 460px) {
  .stack { bottom: 8px; width: calc(100vw - 16px); }
  .dock-wrap { width: 100%; }
  .dock { width: 100%; }
  .dock > .tip-anchor:first-child { flex: 0 1 auto; min-width: 0; }
  .swatches > .tip-anchor { flex: 0 1 24px; min-width: 18px; }
  .dock { padding: 0 4px; gap: 0; }
  .sep { margin: 0 2px; }
  .swatches { flex: 1 1 auto; min-width: 0; justify-content: space-between; gap: 2px; padding: 0 2px; }
  .swatch { width: 100%; height: 24px; border-radius: 6px; }
  .swatch[data-locked]::after { left: 6px; right: 6px; bottom: -6px; }
  .icon { width: 30px; height: 36px; }
  .name { min-width: 0; max-width: 76px; padding: 0 6px; }
  .search { width: auto; flex: 1; }
  .browse-bar { flex-wrap: wrap; }
  .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (prefers-reduced-motion: reduce) { .tip, .switch::after { transition: none; } }
`;
