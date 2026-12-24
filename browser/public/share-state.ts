import { deflateSync, gunzipSync, inflateSync } from 'fflate';

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type ViewState = { v: 1; views: Record<string, Record<string, Json>> };
export const maxStateBytes = 4_000_000;
export const emptyState = (): ViewState => ({ v: 1, views: {} });
export const oneOf = (...values: readonly unknown[]) => (value: unknown) => values.includes(value);
export const nullable = (validate: (value: unknown) => boolean) => (value: unknown) => value === null || validate(value);
export const stringRecord = (value: unknown): value is Record<string, string> => !!value && typeof value === 'object' && !Array.isArray(value) && Object.values(value).every(item => typeof item === 'string');
export function redactFields(value: unknown, fields: readonly string[]): Json {
  if (Array.isArray(value)) return value.map(item => redactFields(item, fields));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, fields.includes(key) ? '' : redactFields(item, fields)]));
  return isJson(value) ? value : null;
}

export function isJson(value: unknown, depth = 0): value is Json {
  if (depth > 16) return false;
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.length <= 10_000 && value.every(item => isJson(item, depth + 1));
  return typeof value === 'object' && Object.getPrototypeOf(value) !== null && Object.getPrototypeOf(Object.getPrototypeOf(value)) === null && Object.entries(value).every(([key, item]) =>
    !['__proto__', 'prototype', 'constructor'].includes(key) && key.length <= 1000 && isJson(item, depth + 1));
}

// Names and values that links often hold, so a link points at them instead of spelling them out.
// Links that are already out there need this exact text. Never change it: a new list needs a new mark.
const known = new TextEncoder().encode([
  '"document.fields":{"document.content":{"details":["dialogs":["tabs":["html":["scroll":{',
  '/dashboards/ai-chatbot/dashboards/infra-dashboard/editor/tervix/orvian|Page preview":{"/nuvexa|Page preview":{"/avenlo|Page preview":{"/compare|Palette B preview":{"/compare|Palette A preview":{',
  'body > main:nth-child(2) > section:nth-child(1) > div:nth-child(1) > button:nth-child(1)',
  '"PalettePanel.PalettePanel.limit":48,"PalettePanel.PalettePanel.browse":true,"PalettePanel.PalettePanel.tab":"saved","presets","PalettePanel.PalettePanel.filters":{"query":"","color":"","mode":"dark","light","style":""}',
  '"InfrastructureDashboard.InfrastructureDashboard.","ResourcePages.ResourceView.filter":"All"',
  '"ComparisonPage.ComparisonPage.panels":{"a":true,"b":false}',
  '"Studio.elements":[{"path":"/","selector":"","property":"background","role":"primary"}]',
  '"Studio.Studio.locked":["text","background","primary","secondary","accent"]',
  '"Studio.Studio.exportFormat":"tailwind","json","Studio.Studio.exportOpen":true,"Studio.Studio.collapsed":true,"Studio.inspecting":true,"Studio.previewsOpen":true,"Studio.toolsOpen":true,"siteMenu":true',
  '|Page preview":{"document.view":{"expanded":[],"collapsed":[],"tabs":[],"details":[],"dialogs":[],"current":[],"classes":{"body":[],"html":[]},"hidden":{},"scroll":{"document":{"top":0.,"left":0}}}}}',
  '"Studio.Studio.panel":"fonts","saved","Studio.Studio.activeColor":"primary"}}}',
  '{"/compare":{"/orvian":{"/tervix":{"/nuvexa":{"/avenlo":{',
].join(''));
const mark = '.';
const fromBase64 = (text: string) => Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));

export function parseState(raw: string | null): ViewState {
  if (!raw || raw.length > maxStateBytes * 2) return emptyState();
  try {
    let json = raw;
    if (raw.startsWith(mark)) {
      const bytes = fromBase64(raw.slice(mark.length));
      // Deflate can't grow data more than 1,032 times, so a short link never asks for much memory.
      const room = Math.min(maxStateBytes, bytes.length * 1032) + 1;
      const views = inflateSync(bytes, { dictionary: known, out: new Uint8Array(room) });
      if (views.length === room) return emptyState();
      json = `{"v":1,"views":${new TextDecoder().decode(views)}}`;
    } else if (!raw.startsWith('{')) {
      const compressed = raw.startsWith('gz1.');
      let bytes: Uint8Array = fromBase64(compressed ? raw.slice(4) : raw);
      if (compressed) {
        if (bytes.length < 18) return emptyState();
        const size = new DataView(bytes.buffer).getUint32(bytes.length - 4, true);
        if (size > maxStateBytes) return emptyState();
        // Bound output allocation even when the gzip size is forged.
        bytes = gunzipSync(bytes, { out: new Uint8Array(size + 1) });
        if (bytes.length !== size) return emptyState();
      }
      json = new TextDecoder().decode(bytes);
    }
    if (new TextEncoder().encode(json).length > maxStateBytes) return emptyState();
    const value: unknown = JSON.parse(json);
    if (!isJson(value) || !value || Array.isArray(value) || typeof value !== 'object' || value.v !== 1 || !value.views || Array.isArray(value.views) || typeof value.views !== 'object') return emptyState();
    if (Object.values(value.views).some(item => !item || Array.isArray(item) || typeof item !== 'object')) return emptyState();
    return value as ViewState;
  } catch { return emptyState(); }
}

export function encodeState(state: ViewState): string {
  const bytes = new TextEncoder().encode(JSON.stringify(state.views));
  if (bytes.length + 16 > maxStateBytes) throw new Error('This view is too large to share.');
  let binary = '';
  for (const byte of deflateSync(bytes, { dictionary: known, level: 9 })) binary += String.fromCharCode(byte);
  return mark + btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

/** Where a link keeps its state: `s`, or `state` in links made before December 2026. */
export const stateKeys = ['s', 'state'] as const;
export function stateParameter(url: URL): string | null {
  for (const key of stateKeys) if (url.hash.startsWith(`#${key}=`)) return url.hash.slice(key.length + 2);
  return url.searchParams.get('s') ?? url.searchParams.get('state');
}
/** Puts a state in a link, in place of the one it has. Long ones go after the #, which isn't sent to the server. */
export function setStateParameter(url: URL, encoded: string | null) {
  const hashed = stateKeys.some(key => url.hash.startsWith(`#${key}=`));
  for (const key of stateKeys) url.searchParams.delete(key);
  if (hashed) url.hash = '';
  if (!encoded) return;
  if (encoded.length <= 1500) url.searchParams.set('s', encoded);
  else url.hash = `s=${encoded}`;
}
const onPage = (scope: string, path: string) => scope === path || scope.startsWith(path + '|') || scope.startsWith(path + ':');
const pagesKey = 'hexmix-pages';
/**
 * The state for a link from this page to `path`. A link holds one page's state, so the tab remembers
 * how the other pages were left.
 */
export function stateForPage(url: URL, path: string): string | null {
  const here = parseState(stateParameter(url)).views;
  let views = here;
  try {
    const saved = parseState(sessionStorage.getItem(pagesKey)).views;
    const others = Object.entries(saved).filter(([scope]) => scope !== 'shared' && !onPage(scope, url.pathname));
    views = { ...Object.fromEntries(others), ...here };
    if (JSON.stringify(views) !== JSON.stringify(saved)) sessionStorage.setItem(pagesKey, encodeState({ v: 1, views }));
  } catch { /* Without storage, the other pages open as new. */ }
  const kept = Object.entries(views).filter(([scope]) => scope === 'shared' || onPage(scope, path));
  return kept.length ? encodeState({ v: 1, views: Object.fromEntries(kept) }) : null;
}

export function matchesShape(value: unknown, sample: unknown): boolean {
  if (sample === null) return value === null;
  if (Array.isArray(sample)) return Array.isArray(value) && value.every(item => sample.length ? sample.some(shape => matchesShape(item, shape)) : typeof item === 'string');
  if (sample && typeof sample === 'object') return !!value && !Array.isArray(value) && typeof value === 'object' &&
    Object.entries(sample).every(([key, shape]) => shape === undefined || matchesShape((value as Record<string, unknown>)[key], shape));
  return typeof value === typeof sample && (typeof value !== 'number' || Number.isFinite(value));
}

let baseline = emptyState();
let baselineId = '';
let cachedParameter: string | null | undefined;
let cachedPatch = emptyState();

export function stateWindow(): Window {
  let host: Window = window;
  try { while (host.parent !== host && host.parent.location.origin === window.location.origin) host = host.parent; } catch { /* Separate origins use the preview message channel. */ }
  return host;
}
export function stateScope() {
  let child: Window = window;
  const parts: string[] = [];
  try { while (child !== stateWindow()) { parts.unshift(child.frameElement?.getAttribute('title') ?? 'Preview'); child = child.parent; } } catch { /* Use the local page scope. */ }
  return [stateWindow().location.pathname, ...parts].join('|');
}
export function installSnapshot(id: string, state: ViewState) { if (id !== baselineId) window.hexmixPrivateViews = {}; baselineId = id; baseline = state; }
function mergedViewState(): ViewState {
  const host = stateWindow();
  // Each iframe has its own module instance. The host supplies the snapshot base.
  const base = host.hexmixSharedBase ?? baseline;
  const parameter = stateParameter(new URL(host.location.href));
  // Every state hook reads the same URL after an update. Decode it once.
  if (parameter !== cachedParameter) { cachedPatch = parseState(parameter); cachedParameter = parameter; }
  const patch = cachedPatch;
  const views = { ...base.views };
  for (const [scope, fields] of Object.entries(patch.views)) views[scope] = { ...views[scope], ...fields };
  return { v: 1, views };
}
export function readViewState(): ViewState { return structuredClone(mergedViewState()); }
export function publishSnapshotBase() { window.hexmixSharedBase = baseline; }
export function readField(scope: string, key: string): Json | undefined {
  const fields = stateWindow().hexmixPrivateViews?.[scope];
  if (fields && Object.hasOwn(fields, key)) return fields[key];
  const own = tabFields(scope);
  const value = own && Object.hasOwn(own, key) ? own[key] : mergedViewState().views[scope]?.[key];
  // A caller can edit its value without changing the cached URL state.
  return value && typeof value === 'object' ? structuredClone(value) : value;
}
export function privateField(scope: string, key: string) { return Object.hasOwn(stateWindow().hexmixPrivateViews?.[scope] ?? {}, key); }
export function registerRedactor(scope: string, key: string, redact: (value: unknown) => unknown) {
  const rules = stateWindow().hexmixShareRedactors ??= new Map();
  const id = JSON.stringify([scope, key]);
  // Private drafts outlive their controls, so keep their redaction rules for this session.
  rules.set(id, { scope, key, redact });
}
// Some state belongs to a browser tab and not to a link, such as the steps that Undo goes back through.
// It stays in the tab's history entry, so a reload and Back keep it.
function tabFields(scope: string): Record<string, Json> | undefined {
  const views: unknown = stateWindow().history?.state?.hexmixTab;
  const fields = views && typeof views === 'object' && Object.hasOwn(views, scope) ? (views as ViewState['views'])[scope] : undefined;
  return fields && typeof fields === 'object' ? fields : undefined;
}

/** History state for another address in this tab. Next.js follows the address only when its own fields are left out. */
export function tabState() {
  const hexmixTab: unknown = stateWindow().history?.state?.hexmixTab;
  return hexmixTab ? { hexmixTab } : null;
}

type Write = { keep?: 'link' | 'page' | 'tab'; initial?: Json };
/**
 * Keeps a value in the link. `page` keeps it only until the page closes, and `tab` in this browser tab.
 * A value equal to `initial` is what a page without it shows, so it's left out of the link.
 */
export function writeField(scope: string, key: string, value: Json, { keep = 'link', initial }: Write = {}) {
  if (!isJson(value)) return;
  if (JSON.stringify(readField(scope, key)) === JSON.stringify(value)) return;
  const host = stateWindow();
  if (keep === 'page') { const views = host.hexmixPrivateViews ??= {}; (views[scope] ??= {})[key] = value; host.dispatchEvent(new Event('hexmix:state')); return; }
  const url = new URL(host.location.href);
  const patch = parseState(stateParameter(url));
  let state = host.history.state;
  const shared = (host.hexmixSharedBase ?? baseline).views[scope]?.[key] !== undefined;
  if (keep === 'tab' || !shared && initial !== undefined && JSON.stringify(initial) === JSON.stringify(value)) {
    if (keep === 'tab') state = { ...state, hexmixTab: { ...state?.hexmixTab, [scope]: { ...tabFields(scope), [key]: value } } };
    if (patch.views[scope]) delete patch.views[scope][key];
    if (patch.views[scope] && !Object.keys(patch.views[scope]).length) delete patch.views[scope];
  } else (patch.views[scope] ??= {})[key] = value;
  setStateParameter(url, Object.keys(patch.views).length ? encodeState(patch) : null);
  host.history.replaceState(state, '', url);
  host.dispatchEvent(new Event('hexmix:state'));
}
export function sharedState(): ViewState {
  const state = readViewState();
  const path = stateWindow().location.pathname;
  const current = (scope: string) => onPage(scope, path);
  state.views = Object.fromEntries(Object.entries(state.views).filter(([scope]) => current(scope)));
  for (const [scope, fields] of Object.entries(stateWindow().hexmixPrivateViews ?? {})) if (current(scope)) state.views[scope] = { ...state.views[scope], ...fields };
  for (const { scope, key, redact } of stateWindow().hexmixShareRedactors?.values() ?? []) {
    if (state.views[scope]?.[key] !== undefined) {
      const value = redact(state.views[scope][key]);
      if (isJson(value)) state.views[scope] = { ...state.views[scope], [key]: value };
    }
  }
  return state;
}
export function snapshotId() { return baselineId; }

export type Fields = Record<string, Json>;
const isFields = (value: unknown): value is Fields => !!value && typeof value === 'object' && !Array.isArray(value);
/**
 * What's different in a view made of lists and records since `first`, with what the link had already
 * said. Lists keep the entries they gained, records the ones that changed.
 */
export function viewChanges(now: Fields, first: Fields, linked: Fields = {}): Fields {
  const changes: Fields = {};
  for (const [key, value] of Object.entries(now)) {
    const before = first[key], said = linked[key];
    if (Array.isArray(value)) {
      const list = value.filter(item => !(Array.isArray(before) && before.includes(item)) || Array.isArray(said) && said.includes(item));
      if (list.length) changes[key] = list;
    } else if (isFields(value)) {
      const entries = Object.entries(value).filter(([name, item]) => !isFields(before) || JSON.stringify(before[name]) !== JSON.stringify(item) || isFields(said) && Object.hasOwn(said, name));
      if (entries.length) changes[key] = Object.fromEntries(entries);
    }
  }
  return changes;
}
/** The whole view again: `first` with its changes. `opposites` are lists where an entry can be in only one. */
export function applyChanges(changes: Fields, first: Fields, opposites: Record<string, string> = {}): Fields {
  return Object.fromEntries(Object.entries(first).map(([key, before]) => {
    const change = changes[key];
    if (Array.isArray(before)) {
      const other = changes[opposites[key]], list = Array.isArray(change) ? change : [];
      // Changes come last: choosing a tab closes the one before it.
      return [key, [...new Set([...before.filter(item => !list.includes(item) && !(Array.isArray(other) && other.includes(item))), ...list])]];
    }
    return [key, isFields(before) && isFields(change) ? { ...before, ...change } : change ?? before];
  }));
}

type PreviewView = {
  read: () => unknown; restore: (value: unknown) => void; validate: (value: unknown) => boolean; private?: boolean; active?: () => boolean;
  /**
   * Link only what changed. `restore` then gets the changes.
   * - `first` is the view to compare with, from how the page looks at the first touch.
   * - `moved` updates what the link says for a page that changed before anyone touched it.
   * - `restoring` says whether the view is being put back right now.
   */
  changes?: { first: (view: Fields) => Fields; moved: (linked: Fields, view: Fields) => Fields; restoring: () => boolean };
};
const previewViews = new Map<string, PreviewView>();
// What each page's views show before anyone touches it. Opening the page shows that again, so links leave it out.
const untouched = new Map<string, Json>();
const onThisPage = (name: string) => `${stateScope()} ${name}`;
let captureInstalled = false;
/** How a view looked before anyone touched the page, once someone has. */
export function untouchedView(name: string): Fields | undefined { const value = untouched.get(onThisPage(name)); return isFields(value) ? value : undefined; }
export function registerSharedView(name: string, view: PreviewView) {
  untouched.delete(onThisPage(name));
  const value = readField(stateScope(), name);
  if (value !== undefined && view.validate(value)) view.restore(value);
  previewViews.set(name, view);
  // The page's script sets its own starting values as it runs, so they're ready once it finishes.
  if (value === undefined && !view.private && !view.changes) queueMicrotask(() => {
    if (previewViews.get(name) !== view || untouched.has(onThisPage(name))) return;
    const state: unknown = JSON.parse(JSON.stringify(view.read()));
    if (isJson(state)) untouched.set(onThisPage(name), state);
  });
  if (captureInstalled) return;
  captureInstalled = true;
  const linked = new Map<string, Fields>();
  const capture = () => {
    for (const [key, item] of previewViews) {
      if (item.active && !item.active()) continue;
      let state: unknown = JSON.parse(JSON.stringify(item.read()));
      let initial = untouched.get(onThisPage(key));
      if (item.changes && isFields(state)) {
        const said = readField(stateScope(), key);
        state = isFields(initial) ? viewChanges(state, initial, linked.get(onThisPage(key))) : item.changes.moved(isFields(said) ? said : {}, state);
        initial = {};
      }
      if (item.private && isFields(state) && !Object.keys(state).length && readField(stateScope(), key) === undefined) continue;
      if (isJson(state) && JSON.stringify(state) !== JSON.stringify(readField(stateScope(), key) ?? initial)) writeField(stateScope(), key, state, { keep: item.private ? 'page' : 'link', initial });
    }
  };
  const look = () => {
    for (const [key, item] of previewViews) {
      const value = readField(stateScope(), key);
      if (untouched.has(onThisPage(key)) || item.private || item.changes?.restoring() || item.active && !item.active() || value !== undefined && !item.changes) continue;
      const state: unknown = JSON.parse(JSON.stringify(item.read()));
      if (!isJson(state)) continue;
      untouched.set(onThisPage(key), item.changes && isFields(state) ? item.changes.first(state) : state);
      if (isFields(value)) linked.set(onThisPage(key), value);
    }
  };
  // The page may still be filling in after it loads, so this waits for the first touch.
  for (const type of ['pointerdown', 'keydown', 'wheel', 'touchstart', 'click']) document.addEventListener(type, look, { capture: true, passive: true });
  document.addEventListener('input', () => queueMicrotask(capture));
  document.addEventListener('change', () => queueMicrotask(capture));
  document.addEventListener('click', () => queueMicrotask(capture));
  window.addEventListener('hexmix:capture', capture);
  stateWindow().addEventListener('popstate', () => {
    for (const [key, item] of previewViews) { const state = readField(stateScope(), key) ?? (item.changes ? {} : untouched.get(onThisPage(key))); if (state !== undefined && item.validate(state)) item.restore(state); }
  });
}

declare global { interface Window { hexmixSharedBase?: ViewState; hexmixPrivateViews?: ViewState['views']; hexmixSharedPalettes?: Json[]; hexmixShareRedactors?: Map<string, { scope: string; key: string; redact: (value: unknown) => unknown }> } }
