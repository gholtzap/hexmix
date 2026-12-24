// Styles for the dock's shadow root. The page's CSS can't reach in, and these can't leak out.
export const styles = `
:host { all: initial; }
* { box-sizing: border-box; }
.root {
  --fg: #f5f5f7; --muted: #a1a1a6; --faint: #6e6e73; --focus: #0a84ff; --ok: #30d158; --warn: #ff9f0a;
  --surface: rgb(30 30 32 / 0.86); --solid: rgb(30 30 32 / 0.96); --well: rgb(255 255 255 / 0.07);
  --edge: inset 0 0 0 0.5px rgb(255 255 255 / 0.16), 0 0 0 0.5px rgb(0 0 0 / 0.6), 0 16px 48px -8px rgb(0 0 0 / 0.45), 0 2px 6px rgb(0 0 0 / 0.2);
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
  box-shadow: var(--edge);
}
/* The bar's shadow while the bar is being uncovered. */
.shade { position: absolute; inset: 0; pointer-events: none; box-shadow: var(--edge); }
.panel { background: var(--solid); border-radius: 16px; max-width: calc(100vw - 16px); }

/* Dock */
.dock { display: flex; align-items: center; gap: 2px; height: 52px; padding: 0 8px; border-radius: 16px; }
.sep { flex: none; width: 1px; height: 20px; margin: 0 6px; background: rgb(255 255 255 / 0.1); }
button { font: inherit; color: inherit; background: none; border: 0; margin: 0; padding: 0; cursor: pointer; -webkit-tap-highlight-color: transparent; }
button:disabled { cursor: default; color: var(--faint); }
:focus { outline: none; }
:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
.name { display: flex; align-items: center; gap: 8px; height: 36px; padding: 0 10px; border-radius: 10px; font-weight: 500; white-space: nowrap; }
/* One width for every name, so the buttons beside it stay put as palettes change. */
.strip .name { width: 220px; }
.strip .name svg { display: none; }
.name span { min-width: 0; }
.name .text { overflow: hidden; text-overflow: ellipsis; }
.name .count { margin-left: auto; color: var(--muted); font-weight: 400; font-variant-numeric: tabular-nums; }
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

/* Layout menu */
.menu { width: 208px; padding: 6px; }
.menu-row { display: flex; align-items: center; gap: 10px; width: 100%; height: 36px; padding: 0 10px; border-radius: 8px; text-align: left; }
.menu-row:hover, .menu-row:focus-visible { background: var(--hover); }
.menu-row svg { flex: none; width: 16px; height: 16px; stroke-width: 1.25; }
.menu-row .check { display: grid; margin-left: auto; }
.strip .menu { justify-self: end; }

/* Tucked away: five dots that bring the controls back */
.pip { display: flex; align-items: center; justify-content: center; gap: 2px; height: 40px; padding: 0 4px; border-radius: 20px; }
.pip-dots { display: flex; align-items: center; gap: 5px; height: 32px; padding: 0 8px; border-radius: 16px; }
.pip-dots:hover { background: var(--hover); }
.pip-dots i { width: 14px; height: 14px; border-radius: 50%; box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.2); }

/* Filmstrip: nearby palettes in the bottom bar, on wide pages */
.film { display: none; align-items: center; gap: 2px; }
.tiles { display: flex; gap: 6px; padding: 0 4px; }
.tile { display: flex; align-items: center; justify-content: space-between; width: 44px; height: 32px; padding: 0 6px; border-radius: 8px; font-size: 12px; line-height: 16px; font-weight: 600; box-shadow: inset 0 0 0 1px rgb(127 127 127 / 0.35); }
.tile .bars { display: grid; gap: 2px; }
.tile .bars i { display: block; width: 10px; height: 5px; border-radius: 1.5px; }
.tile:hover { box-shadow: inset 0 0 0 1px rgb(127 127 127 / 0.35), 0 0 0 2px var(--muted); }
.tile[aria-current="true"] { box-shadow: inset 0 0 0 1px rgb(127 127 127 / 0.35), 0 0 0 2px rgb(30 30 32), 0 0 0 3.5px var(--fg); }
@media (min-width: 1280px) { .strip .film { display: flex; } }

/* Palettes as a narrow list, beside the rail and in Hexmix's own window */
.stripe { display: flex; flex: none; width: 72px; height: 16px; border-radius: 5px; overflow: hidden; box-shadow: inset 0 0 0 1px rgb(127 127 127 / 0.3); }
.stripe i { flex: 1; }
.browse.list { width: 272px; padding: 10px; }
.browse.list .browse-bar { flex-direction: column-reverse; align-items: stretch; }
.browse.list .search { flex: none; width: 100%; margin: 0; }
.browse.list .filters { gap: 8px; margin: 8px 0; }
.browse.list .grid { grid-template-columns: minmax(0, 1fr); gap: 1px; max-height: min(330px, calc(100vh - 300px)); margin: 0 -2px; padding: 2px; }
.browse.list .card { display: flex; align-items: center; gap: 10px; height: 30px; padding: 0 8px; border-radius: 8px; }
.browse.list .card .nm { padding: 0; }
.browse.list .card:hover .stripe, .browse.list .card:focus-visible .stripe { box-shadow: inset 0 0 0 1px rgb(127 127 127 / 0.3); }
.browse.list .card[aria-current="true"] { background: rgb(255 255 255 / 0.1); }
.browse.list .remove { top: 1px; right: 2px; width: 28px; height: 28px; }
.browse.list .empty { padding: 24px 0; }

/* Edge rail */
.rail .stack {
  position: fixed; left: auto; right: 12px; bottom: auto; top: calc(12px + var(--rail-y, 0.5) * (100vh - 24px)); transform: translateY(calc(var(--rail-y, 0.5) * -100%));
  display: flex; flex-direction: row; align-items: flex-start; gap: 8px;
}
.rail[data-side="left"] .stack { right: auto; left: 12px; flex-direction: row-reverse; }
.rail .dock { flex-direction: column; width: 48px; height: auto; padding: 6px 0 8px; gap: 2px; }
.rail .dock .sep { width: 20px; height: 1px; margin: 5px 0; }
.rail .swatches { flex-direction: column; gap: 6px; padding: 4px 0; }
.rail .swatch { width: 24px; height: 24px; border-radius: 7px; }
.rail .swatch[data-locked]::after { left: auto; right: -7px; top: 7px; bottom: 7px; width: 2px; height: auto; }
.rail .dock .icon { width: 32px; height: 32px; border-radius: 9px; }
.rail .name { justify-content: center; width: 32px; height: 32px; padding: 0; border-radius: 9px; }
.name svg, .grip svg { width: 16px; height: 16px; stroke-width: 1.25; }
.grip { display: grid; place-items: center; width: 32px; height: 16px; border-radius: 6px; color: var(--faint); cursor: grab; touch-action: none; }
.grip:hover { color: var(--muted); }
.grip:active { cursor: grabbing; }
.rail .dock .tip, .rail .pip .tip { bottom: auto; top: 50%; left: auto; right: calc(100% + 12px); transform: translateY(-50%); }
.rail[data-side="left"] .dock .tip, .rail[data-side="left"] .pip .tip { right: auto; left: calc(100% + 12px); }
.rail .edit { bottom: auto; top: 0; right: calc(100% + 8px); }
.rail[data-side="left"] .edit { right: auto; left: calc(100% + 8px); }
.rail .notice { max-width: 240px; }
.rail .panel { max-height: calc(100vh - 24px); overflow-y: auto; scrollbar-width: thin; }
.rail .pip { flex-direction: column; width: 28px; height: auto; padding: 4px 0; border-radius: 14px; }
.rail .pip-dots { flex-direction: column; width: 24px; height: auto; padding: 8px 0; border-radius: 12px; }
.rail .pip-dots i { width: 10px; height: 10px; }

/* Hexmix's own window */
.in-window { position: static; display: flex; flex-direction: column; height: 100vh; pointer-events: auto; background: rgb(30 30 32); outline: none; }
.in-window .glass { background: none; backdrop-filter: none; -webkit-backdrop-filter: none; box-shadow: none; }
.win-tools { position: relative; z-index: 4; flex: none; display: flex; align-items: center; height: 44px; padding: 0 6px; border-bottom: 1px solid var(--line); }
.win-tools .icon { width: 34px; height: 34px; }
.in-window .history { display: grid; }
.grow { flex: 1; }
.in-window .menu { position: absolute; top: calc(100% + 4px); right: 6px; width: 208px; border-radius: 12px; background: #2c2c2e; box-shadow: 0 0 0 0.5px rgb(255 255 255 / 0.14), 0 12px 32px rgb(0 0 0 / 0.5); }
.win-head { flex: none; display: flex; align-items: center; gap: 2px; padding: 10px 6px 4px 14px; }
.win-name { flex: 1; min-width: 0; display: grid; }
.win-name span:first-child { font-size: 16px; line-height: 20px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.win-name .count { color: var(--muted); font-size: 12px; line-height: 16px; font-variant-numeric: tabular-nums; }
.win-roles { flex: none; display: grid; padding: 4px 6px 8px; }
.role-row { display: flex; align-items: center; gap: 10px; height: 34px; padding: 0 8px; border-radius: 8px; text-align: left; }
.role-row:hover, .role-row[aria-expanded="true"] { background: var(--hover); }
.role-row .swatch { flex: none; width: 22px; height: 22px; border-radius: 6px; }
.role-row .swatch[data-locked]::after { display: none; }
.role-name { flex: 1; display: flex; align-items: center; gap: 6px; }
.role-name svg { width: 12px; height: 12px; stroke-width: 1.5; color: var(--muted); }
.role-row .hex { font: 12px/16px ui-monospace, "SF Mono", Menlo, Consolas, monospace; color: var(--muted); text-transform: uppercase; }
.win-view { flex: 1; min-height: 0; display: flex; flex-direction: column; border-top: 1px solid var(--line); overflow-y: auto; scrollbar-width: thin; }
.in-window .win-view .panel { width: 100%; max-width: none; border-radius: 0; }
.in-window .edit { position: static; }
.in-window .browse { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.in-window .browse .grid { flex: 1; max-height: none; }
.in-window .browse > :not(.grid) { flex: none; }
.in-window .notice { flex: none; margin: 8px 8px 0; background: var(--well); }

.in-window [inert] { opacity: 0.4; }
.in-window .picking { justify-content: space-between; padding: 4px 8px 4px 12px; }

/* Short windows, as at a high page zoom: the editor scrolls instead of running off the top. */
@media (max-height: 520px) {
  .strip .edit { max-height: calc(100vh - 92px); overflow-y: auto; scrollbar-width: thin; }
}

/* Narrow windows. The bar holds up to five colors; the palette's name gives way first. */
@media (max-width: 860px) {
  .name .count { display: none; }
  .strip .name { width: calc(100vw - 640px); min-width: 120px; }
}
@media (max-width: 760px) {
  .strip .history, .strip .tuck { display: none; }
  .strip .name { width: clamp(96px, calc(100vw - 532px), 220px); min-width: 0; }
}
@media (max-width: 640px) {
  .strip .roomy { display: none; }
  .strip .dock { padding: 0 4px; gap: 0; }
  .strip .sep { margin: 0 4px; }
  .strip .name { width: clamp(76px, calc(100vw - 440px), 160px); padding: 0 8px; }
}
@media (max-width: 520px) {
  .stack { bottom: 8px; width: calc(100vw - 16px); }
  .strip .stack { grid-template-columns: minmax(0, 1fr); }
  .dock-wrap { width: 100%; }
  .dock { width: 100%; }
  .dock > .tip-anchor:first-child { flex: 1 1 76px; min-width: 0; }
  .swatches > .tip-anchor { flex: 0 1 24px; min-width: 18px; }
  .strip .sep { margin: 0 2px; }
  .swatches { flex: 1 1 auto; min-width: 0; justify-content: space-between; gap: 2px; padding: 0 2px; }
  .swatch { width: 100%; height: 24px; border-radius: 6px; }
  .swatch[data-locked]::after { left: 6px; right: 6px; bottom: -6px; }
  .icon { width: 30px; height: 36px; }
  .strip .name { width: 100%; min-width: 0; padding: 0 6px; }
  .search { width: auto; flex: 1; }
  .browse-bar { flex-wrap: wrap; }
  .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
/* As at a high page zoom: an icon stands in for the palette's name, and every button stays. */
@media (max-width: 420px) {
  .strip .name { justify-content: center; padding: 0; }
  .strip .name span { display: none; }
  .strip .name svg { display: block; }
  .strip .dock > .tip-anchor:first-child { flex: 0 0 30px; }
}
@media (max-width: 360px) {
  .strip .dock .icon { width: 26px; }
  .strip .dock > .tip-anchor:first-child { flex-basis: 26px; }
}
@media (prefers-reduced-motion: reduce) { .tip, .switch::after { transition: none; } }
`;
