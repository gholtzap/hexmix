import { AppWindow, BookmarkPlus, Check, ChevronDown, ChevronLeft, ChevronRight, Copy, Crosshair, GripHorizontal, List, PanelBottom, PanelRight, Plus, SlidersHorizontal, Download, Eraser, ExternalLink, Eye, FilterX, Image as ImageIcon, LockKeyhole, Pipette, Redo2, Share, Shuffle, Trash2, Type, UnlockKeyhole, Undo2, X } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type ReactNode, type RefObject } from "react";
import { contrast, foregroundForSurface, isDarkPalette, matchesPalette, paletteExport, paletteExportFormats, paletteQuery, randomPalette, restorePalettes, roles, samePalette, type Palette, type Role, type SavedPalette } from "../../../src/lib/palette.ts";
import { presets, presetForTheme } from "../../../src/lib/palette-presets.ts";
import { fontPairs, fonts, type FontName } from "../../../src/lib/fonts.ts";
import { themePrompt } from "../../../src/lib/theme-transfer.ts";
import { loadFont, type PageFonts } from "../page-fonts.ts";
import { sameFonts, siteKey, type SiteLook } from "../look.ts";
import { layoutLabels, layouts, readLayout, readRail, type Layout, type RailPlace, type Start } from "../layout.ts";
import { createApplier, type FrameCommands, type PageStatus } from "./applier.ts";
import { hexToHsv, hsvToHex, mixHex, nearbyShades, readHex, type HSV } from "./color-math.ts";
import { DockMotion } from "./motion.ts";
import { current, initialState, shown, transition, type Panel, type State } from "./model.ts";

const labels: Record<Role, string> = { text: "Text", background: "Background", primary: "Primary", secondary: "Secondary", accent: "Accent" };
const mac = /Mac|iPhone|iPad/.test(navigator.platform);
const shortcut = (key: string) => (mac ? `⌥⇧${key}` : `Alt+Shift+${key}`);

/** The recoloring engine. It runs in the page; Hexmix's own window reaches it through messages. */
export type Engine = {
  apply(palette: Palette): Promise<PageStatus>;
  /** Shows a palette quickly while its colors are dragged. */
  follow(palette: Palette): Promise<void>;
  reset(): Promise<PageStatus>;
  rescan(palette?: Palette): Promise<PageStatus>;
  status(): PageStatus | Promise<PageStatus>;
  pick(role: Role, label: string): Promise<boolean>;
  cancelPick(): void | Promise<void>;
  mark(role: Role | null): number | Promise<number>;
  clearPicks(): Promise<PageStatus>;
  exportCSS(): string | Promise<string>;
  setFonts(fonts: PageFonts | null): Promise<void>;
  setPhotos(on: boolean): Promise<PageStatus>;
  watch(fn: (status: PageStatus) => void): () => void;
};

/** Where the controls run: on the page itself, or in Hexmix's own window for a tab. */
export type Env = {
  engine: Engine;
  /** The site being recolored. */
  origin: string;
  /** The element holding the controls on the page; null in Hexmix's own window. */
  surface: HTMLElement | null;
  /** The recolored tab, in Hexmix's own window. */
  tabId?: number;
  /** Runs engine commands in the page's other frames. */
  frames(commands: FrameCommands): void;
};

/** The layout being drawn, for controls that adapt to it. */
const View = createContext<Layout>("strip");
const railMinHeight = 660, railMinWidth = 640;

/** Brand roles in the order the engine hands them to a page's color families. */
const brandRoles: Role[] = ["primary", "accent", "secondary"];

type Library = "presets" | "saved";
type Filters = { query: string; color: string; mode: string; style: string };
const noFilters: Filters = { query: "", color: "", mode: "", style: "" };

/** Presets as the library shows them: Sanzo Wada combinations follow the theme being browsed. */
function presetList(mode: string, dark: boolean): SavedPalette[] {
  return presets.map((item) => presetForTheme(item, mode ? mode === "dark" : dark));
}

export function Dock({ env, start, onClose }: { env: Env; start: Start; onClose: () => void }) {
  const [state, dispatch] = useReducer(transition, start.look, initialState);
  const [status, setStatus] = useState<PageStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const [denied, setDenied] = useState<string[]>([]);
  const [saved, setSaved] = useState(start.saved);
  const [layout, setLayout] = useState(start.layout);
  const [rail, setRail] = useState(start.rail);
  const [collapsed, setCollapsed] = useState(false);
  const [roomy, setRoomy] = useState(() => innerHeight >= railMinHeight && innerWidth >= railMinWidth);
  const host = env.surface;
  const root = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(true);
  const look = current(state);
  const dark = isDarkPalette(look.palette);
  const origin = env.origin;
  const triggers = useRef<Partial<Record<Panel["kind"] | Role | "slot", HTMLButtonElement | null>>>({});
  // Hexmix offers a swatch for each color the page has: text, background, and the brand roles its
  // color families use. The first brand role nothing uses is free for an element the user picks.
  const used = status?.roles ?? [];
  const shownRoles = roles.filter((role) => role === "text" || role === "background" || used.includes(role));
  const freeRole = status ? brandRoles.find((role) => !used.includes(role)) : undefined;

  const applier = useMemo(() => createApplier(env.engine, (next) => { setStatus(next); setFailed(false); }, () => setFailed(true), env.frames), [env]);
  const target = shown(state);
  const dragging = state.preview !== null && state.dragging;
  useEffect(() => { applier.request(target, dragging); }, [applier, target, dragging]);

  // The committed look is remembered for this site and as the last one used anywhere.
  useEffect(() => {
    void chrome.storage.local.set({ palette: look.palette, fonts: look.fonts, photos: look.photos, [siteKey(origin)]: look });
  }, [look, origin]);

  // Pictures finish recoloring after the palette is applied; ones the extension can't read show up then.
  useEffect(() => env.engine.watch((next) => setStatus(next)), [env]);

  // Other sites the page's colors come from, and whether the extension may read them.
  const otherSites = status?.otherSites.join(",") ?? "";
  const refreshAccess = useCallback(() => {
    chrome.runtime.sendMessage({ type: "site", origin, otherSites: otherSites ? otherSites.split(",") : [] })
      .then((access: { denied: string[] } | null) => setDenied(access?.denied ?? []), () => {});
  }, [origin, otherSites]);
  useEffect(refreshAccess, [refreshAccess]);

  // Messages from the service worker: keyboard shortcuts and access changes made in the access frame.
  const stateRef = useRef(state);
  stateRef.current = state;
  useEffect(() => {
    const listener = (message: { type?: string; name?: string; forTab?: number }) => {
      if (message?.forTab !== undefined && message.forTab !== env.tabId) return;
      if (message?.type === "site-changed") {
        void env.engine.rescan(current(stateRef.current).palette).then(setStatus).finally(refreshAccess);
      } else if (message?.type === "command") {
        if (message.name === "toggle" && host) setVisible((v) => !v);
        if (message.name === "shuffle") shuffle();
        if (message.name === "next") step(1);
        if (message.name === "previous") step(-1);
      }
    };
    chrome.runtime.onMessage.addListener(listener);
    return () => chrome.runtime.onMessage.removeListener(listener);
  });

  // Saved palettes and the layout are shared with every other tab.
  useEffect(() => {
    const listener = (changes: Record<string, { newValue?: unknown }>, area: string) => {
      if (area !== "local") return;
      if ("layout" in changes) setLayout(readLayout(changes.layout.newValue));
      if ("rail" in changes) setRail(readRail(changes.rail.newValue));
      if (!("saved" in changes)) return;
      try { setSaved(restorePalettes(changes.saved.newValue ?? [])); } catch { setSaved([]); }
    };
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  }, []);

  // A click on the page closes the open panel; full-screen video hides the dock.
  useEffect(() => {
    if (!host) return;
    const down = (event: PointerEvent) => { if (!event.composedPath().includes(host)) dispatch({ type: "close" }); };
    const fullscreen = () => host.toggleAttribute("data-fullscreen", !!document.fullscreenElement);
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("fullscreenchange", fullscreen);
    return () => { document.removeEventListener("pointerdown", down, true); document.removeEventListener("fullscreenchange", fullscreen); };
  }, [host]);

  // The toolbar icon shows and hides the dock without changing the page.
  useEffect(() => {
    if (host) (window as unknown as { __hexmixDock: unknown }).__hexmixDock = { toggle: () => setVisible((v) => !v), close, detach: onClose };
  });
  // The edge rail needs a tall window; a short or narrow one gets the filmstrip.
  useEffect(() => {
    const measure = () => setRoomy(innerHeight >= railMinHeight && innerWidth >= railMinWidth);
    addEventListener("resize", measure);
    return () => removeEventListener("resize", measure);
  }, []);
  // Coming back from the dots, focus lands in the controls, so Escape can tuck them away again.
  const wasCollapsed = useRef(false);
  useEffect(() => {
    if (wasCollapsed.current && !collapsed) triggers.current.browse?.focus();
    wasCollapsed.current = collapsed;
  }, [collapsed]);
  // In its own window, keys work without clicking a control first.
  useEffect(() => { if (!host) root.current?.focus(); }, [host]);
  useEffect(() => { if (!visible) dispatch({ type: "close" }); }, [visible]);

  const commit = (next: SiteLook) => dispatch({ type: "commit", look: next });
  const preview = (next: SiteLook | null) => dispatch({ type: "preview", look: next });
  const setPalette = (palette: Palette) => commit({ ...look, palette });

  function shuffle() {
    const now = current(stateRef.current);
    const next = randomPalette(isDarkPalette(now.palette));
    for (const role of stateRef.current.locked) next[role] = now.palette[role];
    dispatch({ type: "commit", look: { ...now, palette: next } });
  }

  function step(direction: 1 | -1) {
    const now = current(stateRef.current);
    const list = presetList("", isDarkPalette(now.palette));
    const index = list.findIndex((item) => samePalette(item.colors, now.palette));
    const next = index < 0 ? (direction > 0 ? 0 : list.length - 1) : (index + direction + list.length) % list.length;
    dispatch({ type: "commit", look: { ...now, palette: list[next].colors } });
  }

  // Pointing at a brand swatch outlines what it colors on the page, after a pause so sweeping across stays quiet.
  const markTimer = useRef(0);
  const mark = (role: Role | null) => {
    clearTimeout(markTimer.current);
    if (role && !brandRoles.includes(role)) role = null;
    markTimer.current = window.setTimeout(() => void env.engine.mark(role), role ? 150 : 0);
  };
  useEffect(() => () => { clearTimeout(markTimer.current); void env.engine.mark(null); }, []);

  async function close() {
    void env.engine.mark(null);
    await applier.close();
    onClose();
  }

  /** Stores the layout. Moving between the page and Hexmix's own window is the service worker's job. */
  function chooseLayout(next: Layout) {
    dispatch({ type: "close" });
    void chrome.storage.local.set({ layout: next });
    if ((next === "window") !== !host) chrome.runtime.sendMessage({ type: "move", layout: next, tabId: env.tabId }).catch(() => {});
  }

  function placeRail(next: RailPlace, done: boolean) {
    setRail(next);
    if (done) void chrome.storage.local.set({ rail: next });
  }

  async function pick(role: Role) {
    mark(null);
    dispatch({ type: "pickStart" });
    try {
      await env.engine.pick(role, labels[role]);
      setStatus(await env.engine.status());
    } catch {
      // The page went away while the user was picking, as when it reloads: nothing was picked.
    } finally {
      dispatch({ type: "pickEnd" });
      // A role picked for the first time gets its swatch once the controls have drawn again.
      setTimeout(() => (triggers.current[role] ?? triggers.current.slot)?.focus());
    }
  }

  // The editor closes when its color leaves the page, as when its picked elements are cleared.
  const editing = state.panel.kind === "edit" ? state.panel.role : null;
  const gone = !!status && !!editing && !shownRoles.includes(editing);
  useEffect(() => { if (gone) dispatch({ type: "close" }); }, [gone]);

  const cancelPick = () => void Promise.resolve(env.engine.cancelPick()).catch(() => {});

  async function clearPicks() { setStatus(await env.engine.clearPicks()); }

  function closePanel() {
    const kind = state.panel.kind === "edit" ? state.panel.role : state.panel.kind;
    dispatch({ type: "close" });
    triggers.current[kind]?.focus();
  }

  const onKeyDown = (event: React.KeyboardEvent) => {
    const el = event.target as HTMLElement;
    const typing = el.matches("input, textarea, select, [contenteditable]");
    if (event.key === "Escape") {
      event.preventDefault();
      // Escape ends a pick, closes the open panel, then tucks the controls away on the page.
      if (state.mode === "picking") cancelPick();
      else if (state.panel.kind !== "none") closePanel();
      else if (host && !typing) setCollapsed((c) => !c);
      else (el as HTMLElement).blur();
      event.stopPropagation();
      return;
    }
    if (typing) return;
    const meta = mac ? event.metaKey : event.ctrlKey;
    if (meta && event.key.toLowerCase() === "z") {
      event.preventDefault();
      dispatch({ type: event.shiftKey ? "redo" : "undo" });
    } else if (event.key === " " && !el.matches("button, [role=switch], [role=slider]")) {
      event.preventDefault();
      shuffle();
    } else if ((event.key === "ArrowRight" || event.key === "ArrowLeft") && !el.matches("[role=slider], [role=tab], .seg button, .grip") && !el.closest(".grid")) {
      event.preventDefault();
      step(event.key === "ArrowRight" ? 1 : -1);
    }
    // Keys used by the dock stay out of the page's own shortcuts.
    event.stopPropagation();
  };

  // The dock names and shows what is on the page, including a palette being previewed.
  const onPage = state.preview ?? look;
  const name = useMemo(() => nameOf(onPage.palette, saved), [onPage.palette, saved]);
  const panel = state.panel;
  const ref = (key: Panel["kind"] | Role | "slot") => (el: HTMLButtonElement | null) => { triggers.current[key] = el; };
  // On the page the last in-page layout stays until the service worker moves Hexmix to its window.
  const pageLayout = useRef<Layout>(start.layout === "window" ? "strip" : start.layout);
  if (layout !== "window") pageLayout.current = layout;
  const view: Layout = !host ? "window" : pageLayout.current === "rail" && roomy ? "rail" : "strip";
  const picking = state.mode === "picking";
  const hidden = !!host && (!visible || picking);
  const open = (next: Panel) => dispatch({ type: "open", panel: next });

  const notices = (
    <>
      {failed && <div className="notice glass" role="status"><p>Hexmix couldn’t recolor this page.</p></div>}
      {!failed && denied.length > 0 && (panel.kind === "none" || view === "window") && (
        <div className="notice glass" role="status">
          <p>Some colors come from {denied.length === 1 ? "another site" : `${denied.length} other sites`} and may not change.</p>
          <Tip label={denied.length === 1 ? `Allow changing colors from ${new URL(denied[0]).host}` : "Allow changing colors from these sites"}>
            <AccessFrame kind="allow" origins={denied} title="Allow other sites" />
          </Tip>
        </div>
      )}
    </>
  );
  const browsePanel = <BrowsePanel look={look} saved={saved} dark={dark} variant={view === "strip" ? "grid" : "list"} focusSearch={view !== "window"} onPreview={preview} onCommit={commit} />;
  const fontsPanel = <FontsPanel look={look} onPreview={preview} onCommit={commit} />;
  const savePanel = <SavePanel env={env} look={look} name={name.custom ? "" : name.label} saved={saved} />;
  const settingsPanel = <SettingsMenu layout={layout} onChoose={chooseLayout} />;
  const editPanel = panel.kind === "edit" && (
    <EditPanel
      key={panel.role}
      role={panel.role}
      look={look}
      locked={state.locked.includes(panel.role)}
      picks={status?.picks ?? 0}
      anchor={view === "strip" ? triggers.current[panel.role] ?? null : null}
      floating={view === "strip"}
      onLock={() => dispatch({ type: "lock", role: panel.role })}
      onPreview={(value) => dispatch({ type: "preview", look: { ...look, palette: { ...look.palette, [panel.role]: value } }, dragging: true })}
      onCommit={(value) => setPalette({ ...look.palette, [panel.role]: value })}
      onPick={() => pick(panel.role)}
      onClearPicks={clearPicks}
    />
  );
  /** Pointing at a color outlines what it colors on the page. */
  const marks = (role: Role) => ({
    onPointerEnter: () => mark(role),
    onPointerLeave: () => mark(null),
    onFocus: (e: React.FocusEvent<HTMLButtonElement>) => { if (e.currentTarget.matches(":focus-visible")) mark(role); },
    onBlur: () => mark(null),
    onClick: () => { mark(null); open({ kind: "edit", role }); },
  });
  const tools = (
    <>
      <IconButton label={state.locked.length ? "Shuffle unlocked colors" : "Shuffle colors"} shortcut={shortcut("S")} onClick={shuffle}><Shuffle /></IconButton>
      <IconButton className="icon history" label="Undo" shortcut={mac ? "⌘Z" : "Ctrl+Z"} disabled={state.index === 0} onClick={() => dispatch({ type: "undo" })}><Undo2 /></IconButton>
      <IconButton className="icon history" label="Redo" shortcut={mac ? "⇧⌘Z" : "Ctrl+Shift+Z"} disabled={state.index === state.history.length - 1} onClick={() => dispatch({ type: "redo" })}><Redo2 /></IconButton>
      <IconButton buttonRef={ref("fonts")} label="Fonts" expanded={panel.kind === "fonts"} onClick={() => open({ kind: "fonts" })}><Type /></IconButton>
      <IconButton label="Recolor photos and video" pressed={look.photos} onClick={() => commit({ ...look, photos: !look.photos })}><ImageIcon /></IconButton>
      <CompareButton comparing={state.mode === "comparing"} onStart={() => dispatch({ type: "compareStart" })} onEnd={() => dispatch({ type: "compareEnd" })} />
      <IconButton buttonRef={ref("save")} label="Save and export" expanded={panel.kind === "save"} onClick={() => open({ kind: "save" })}><Share /></IconButton>
    </>
  );
  const settingsButton = <IconButton className="icon roomy" buttonRef={ref("settings")} label="Layout" expanded={panel.kind === "settings"} onClick={() => open({ kind: "settings" })}><SlidersHorizontal /></IconButton>;

  if (view === "window") {
    return (
      <View.Provider value="window">
        <div ref={root} tabIndex={-1} className="root in-window" onKeyDown={onKeyDown}>
          <div className="win-tools" role="toolbar" aria-label="Hexmix" inert={picking}>
            {tools}
            <span className="grow" />
            {settingsButton}
            {panel.kind === "settings" && settingsPanel}
          </div>
          {picking ? (
            <div className="notice picking" role="status">
              <p>Click an element on the page.</p>
              <button className="toggle" ref={focusOnMount} onClick={cancelPick}>Cancel</button>
            </div>
          ) : notices}
          <div className="win-head" inert={picking}>
            <div className="win-name"><span>{name.label}</span>{name.count && <span className="count">{name.count}</span>}</div>
            <IconButton label="Previous palette" shortcut="←" onClick={() => step(-1)}><ChevronLeft /></IconButton>
            <IconButton label="Next palette" shortcut="→" onClick={() => step(1)}><ChevronRight /></IconButton>
          </div>
          <div className="win-roles" inert={picking}>
            {shownRoles.map((role) => (
              <button
                key={role}
                ref={ref(role)}
                className="role-row"
                aria-label={`${labels[role]} color, ${onPage.palette[role]}${state.locked.includes(role) ? ", locked" : ""}`}
                aria-expanded={panel.kind === "edit" && panel.role === role}
                {...marks(role)}
              >
                <span className="swatch" style={{ background: onPage.palette[role] }} data-locked={state.locked.includes(role) || undefined} />
                <span className="role-name">{labels[role]}{state.locked.includes(role) && <LockKeyhole aria-hidden="true" />}</span>
                <span className="hex" aria-hidden="true">{onPage.palette[role]}</span>
              </button>
            ))}
            {freeRole && (
              <button ref={ref("slot")} className="role-row" onClick={() => pick(freeRole)}>
                <span className="swatch slot"><Plus /></span>
                <span className="role-name">Give an element its own color</span>
              </button>
            )}
          </div>
          <div className="win-view" inert={picking}>
            {panel.kind === "edit" ? editPanel : panel.kind === "fonts" ? fontsPanel : panel.kind === "save" ? savePanel : browsePanel}
          </div>
        </div>
      </View.Provider>
    );
  }

  const stackStyle = view === "rail" ? ({ "--rail-y": rail.y } as React.CSSProperties) : undefined;
  return (
    <View.Provider value={view}>
      <div ref={root} className={`root ${view}`} data-side={view === "rail" ? rail.side : undefined} hidden={hidden} onKeyDown={onKeyDown} onKeyUp={(e) => e.stopPropagation()}>
        <DockMotion
          root={() => root.current}
          panel={panel.kind === "none" ? "" : panel.kind === "edit" ? panel.role : panel.kind}
          trigger={() => triggers.current[panel.kind === "edit" ? panel.role : panel.kind]}
          collapsed={collapsed}
          hidden={hidden}
          layout={view}
        >
        <div className="stack" style={stackStyle}>
          {collapsed ? (
            <div className="pip glass" role="toolbar" aria-label="Hexmix">
              {view === "strip" && <IconButton className="icon small" label="Previous palette" onClick={() => step(-1)}><ChevronLeft /></IconButton>}
              <Tip label="Show Hexmix" shortcut="Esc">
                <button className="pip-dots" aria-label="Show Hexmix" ref={focusOnMount} onClick={() => setCollapsed(false)}>
                  {shownRoles.map((role) => <i key={role} style={{ background: onPage.palette[role] }} />)}
                </button>
              </Tip>
              {view === "strip" && <IconButton className="icon small" label="Next palette" onClick={() => step(1)}><ChevronRight /></IconButton>}
            </div>
          ) : (
            <>
              {notices}
              {panel.kind === "browse" && browsePanel}
              {panel.kind === "fonts" && fontsPanel}
              {panel.kind === "save" && savePanel}
              {panel.kind === "settings" && settingsPanel}
              <div className="dock-wrap" style={{ position: "relative" }}>
                {editPanel}
                <div className="dock glass" role="toolbar" aria-label="Hexmix">
                  {view === "rail" && <Grip place={rail} onPlace={placeRail} />}
                  <Tip label="Browse palettes" shortcut={`← →`}>
                    <button ref={ref("browse")} className="name" aria-label={`Browse palettes, current: ${name.label}`} aria-expanded={panel.kind === "browse"} aria-haspopup="dialog" onClick={() => open({ kind: "browse" })}>
                      {view === "rail" ? <List /> : <><List /><span className="text">{name.label}</span>{name.count && <span className="count">{name.count}</span>}</>}
                    </button>
                  </Tip>
                  <span className="sep" />
                  <div className="swatches">
                    {shownRoles.map((role) => (
                      <Tip key={role} label={`${labels[role]} ${onPage.palette[role]}${state.locked.includes(role) ? ", locked" : ""}`}>
                        <button
                          ref={ref(role)}
                          className="swatch"
                          style={{ background: onPage.palette[role] }}
                          aria-label={`${labels[role]} color`}
                          aria-expanded={panel.kind === "edit" && panel.role === role}
                          aria-haspopup="dialog"
                          data-locked={state.locked.includes(role) || undefined}
                          {...marks(role)}
                        />
                      </Tip>
                    ))}
                    {freeRole && (
                      <Tip label="Give an element its own color">
                        <button ref={ref("slot")} className="swatch slot" aria-label="Give an element its own color" onClick={() => pick(freeRole)}><Plus /></button>
                      </Tip>
                    )}
                  </div>
                  <span className="sep" />
                  {view === "strip" && <Filmstrip look={look} dark={dark} onPreview={preview} onCommit={commit} onStep={step} />}
                  {tools}
                  <span className="sep roomy" />
                  {settingsButton}
                  <IconButton className="icon tuck" label="Hide" shortcut="Esc" onClick={() => { dispatch({ type: "close" }); setCollapsed(true); }}>{view === "rail" ? <ChevronRight /> : <ChevronDown />}</IconButton>
                  <IconButton label="Restore original colors and close" onClick={close}><X /></IconButton>
                </div>
              </div>
            </>
          )}
        </div>
        </DockMotion>
      </div>
    </View.Provider>
  );
}

/** The palette's name, and its place among the presets when it is one. */
function nameOf(palette: Palette, saved: SavedPalette[]) {
  for (const dark of [false, true]) {
    const list = presetList("", dark);
    const index = list.findIndex((item) => samePalette(item.colors, palette));
    if (index >= 0) return { label: list[index].name, count: `${index + 1} of ${list.length}`, custom: false };
  }
  const own = saved.find((item) => samePalette(item.colors, palette));
  return own ? { label: own.name, count: "", custom: false } : { label: "Custom palette", count: "", custom: true };
}

// ---------- Controls ----------

function Tip({ label, shortcut, side, children }: { label: string; shortcut?: string; side?: "below"; children: ReactNode }) {
  // Hexmix's own window is too narrow for drawn tooltips: they'd be cut off at its edges.
  if (useContext(View) === "window") return <span className="tip-anchor" title={shortcut ? `${label} (${shortcut})` : label}>{children}</span>;
  return (
    <span className="tip-anchor">
      {children}
      <span className="tip" role="tooltip" data-side={side}>{label}{shortcut && <kbd>{shortcut}</kbd>}</span>
    </span>
  );
}

type IconButtonProps = {
  label: string; shortcut?: string; className?: string; disabled?: boolean; expanded?: boolean; pressed?: boolean;
  buttonRef?: (el: HTMLButtonElement | null) => void; onClick: () => void; children: ReactNode;
};
function IconButton({ label, shortcut, className = "icon", disabled, expanded, pressed, buttonRef, onClick, children }: IconButtonProps) {
  // Hexmix's own window is too narrow for drawn tooltips, so its buttons carry the browser's.
  const title = useContext(View) === "window" ? (shortcut ? `${label} (${shortcut})` : label) : undefined;
  if (title) return <button ref={buttonRef} className={className} title={title} aria-label={label} disabled={disabled} aria-expanded={expanded} aria-haspopup={expanded === undefined ? undefined : "dialog"} aria-pressed={pressed} onClick={onClick}>{children}</button>;
  return (
    <Tip label={label} shortcut={shortcut}>
      <button ref={buttonRef} className={className} aria-label={label} disabled={disabled} aria-expanded={expanded} aria-haspopup={expanded === undefined ? undefined : "dialog"} aria-pressed={pressed} onClick={onClick}>
        {children}
      </button>
    </Tip>
  );
}

/** Shows the site's original colors while pressed, by pointer or by keyboard. */
function CompareButton({ comparing, onStart, onEnd }: { comparing: boolean; onStart: () => void; onEnd: () => void }) {
  return (
    <Tip label="Hold to see original colors">
      <button
        className="icon"
        aria-label="Hold to see original colors"
        aria-pressed={comparing}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); onStart(); }}
        onPointerUp={onEnd}
        onPointerCancel={onEnd}
        onLostPointerCapture={onEnd}
        onKeyDown={(e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); onStart(); } }}
        onKeyUp={(e) => { if (e.key === " " || e.key === "Enter") onEnd(); }}
        onBlur={onEnd}
      >
        <Eye />
      </button>
    </Tip>
  );
}

/** Moves the edge rail: drag it to either side and up or down, or use the arrow keys. */
function Grip({ place, onPlace }: { place: RailPlace; onPlace: (place: RailPlace, done: boolean) => void }) {
  const grab = useRef<{ offset: number; height: number } | null>(null);
  const last = useRef(place);
  const at = (e: React.PointerEvent): RailPlace => {
    const room = innerHeight - 24 - grab.current!.height;
    const y = room > 0 ? Math.min(1, Math.max(0, (e.clientY - grab.current!.offset - 12) / room)) : 0.5;
    return { side: e.clientX < innerWidth / 2 ? "left" : "right", y };
  };
  const key = (e: React.KeyboardEvent) => {
    const next: RailPlace | undefined = {
      ArrowLeft: { ...place, side: "left" as const }, ArrowRight: { ...place, side: "right" as const },
      ArrowUp: { ...place, y: Math.max(0, place.y - 0.1) }, ArrowDown: { ...place, y: Math.min(1, place.y + 0.1) },
    }[e.key];
    if (!next) return;
    e.preventDefault();
    e.stopPropagation();
    onPlace(next, true);
  };
  return (
    <Tip label="Drag to move">
      <button
        className="grip"
        aria-label="Move Hexmix, arrow keys move it"
        onKeyDown={key}
        onPointerDown={(e) => {
          const stack = e.currentTarget.closest(".stack")!.getBoundingClientRect();
          grab.current = { offset: e.clientY - stack.top, height: stack.height };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => { if (grab.current) { last.current = at(e); onPlace(last.current, false); } }}
        onPointerUp={(e) => { if (grab.current) { onPlace(at(e), true); grab.current = null; } }}
        onPointerCancel={() => { if (grab.current) { onPlace(last.current, true); grab.current = null; } }}
      >
        <GripHorizontal />
      </button>
    </Tip>
  );
}

/** Moves the keyboard to a control when it appears. Preact sets the autofocus attribute, which browsers follow only while a page loads. */
const focusOnMount = (control: HTMLElement | null) => control?.focus();

const layoutIcons: Record<Layout, ReactNode> = { window: <AppWindow />, rail: <PanelRight />, strip: <PanelBottom /> };

function SettingsMenu({ layout, onChoose }: { layout: Layout; onChoose: (layout: Layout) => void }) {
  const [current] = useState(layout);
  return (
    <div className="panel glass menu" role="menu" aria-label="Layout">
      {layouts.map((item) => (
        <button key={item} className="menu-row" role="menuitemradio" aria-checked={item === layout} ref={item === current ? focusOnMount : undefined} onClick={() => onChoose(item)}>
          {layoutIcons[item]}<span>{layoutLabels[item]}</span>{item === layout && <span className="check"><Check /></span>}
        </button>
      ))}
    </div>
  );
}

const filmSize = 6;

/** The palettes next to the current one, a click away on a wide page. */
function Filmstrip({ look, dark, onPreview, onCommit, onStep }: { look: SiteLook; dark: boolean; onPreview: (look: SiteLook | null) => void; onCommit: (look: SiteLook) => void; onStep: (direction: 1 | -1) => void }) {
  const list = useMemo(() => presetList("", dark), [dark]);
  const index = Math.max(0, list.findIndex((item) => samePalette(item.colors, look.palette)));
  const first = Math.floor(index / filmSize) * filmSize;
  const timer = useRef(0);
  const hover = (palette: Palette | null) => {
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => onPreview(palette && { ...look, palette }), palette ? 90 : 0);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <div className="film" role="group" aria-label="Nearby palettes">
      <IconButton className="icon small" label="Previous palette" onClick={() => onStep(-1)}><ChevronLeft /></IconButton>
      <div className="tiles" onPointerLeave={() => hover(null)}>
        {list.slice(first, first + filmSize).map((item) => (
          <Tip key={item.id} label={item.name}>
            <button
              className="tile"
              style={{ background: item.colors.background, color: item.colors.text }}
              aria-label={`Use ${item.name}`}
              aria-current={samePalette(item.colors, look.palette) || undefined}
              onPointerEnter={() => hover(item.colors)}
              onClick={() => { clearTimeout(timer.current); onCommit({ ...look, palette: item.colors }); }}
            >
              <span aria-hidden="true">Aa</span>
              <span className="bars" aria-hidden="true"><i style={{ background: item.colors.primary }} /><i style={{ background: item.colors.secondary }} /><i style={{ background: item.colors.accent }} /></span>
            </button>
          </Tip>
        ))}
      </div>
      <IconButton className="icon small" label="Next palette" onClick={() => onStep(1)}><ChevronRight /></IconButton>
      <span className="sep" />
    </div>
  );
}

/** Controls that need an extension page: Chrome only asks for site access from one. */
function AccessFrame({ kind, origins, site, title }: { kind: "keep" | "allow"; origins?: string[]; site?: string; title: string }) {
  const query = new URLSearchParams({ kind, ...(origins ? { origins: origins.join(",") } : {}), ...(site ? { site } : {}) });
  return <iframe className="access" title={title} src={chrome.runtime.getURL(`access.html?${query}`)} allow="clipboard-write" />;
}

// ---------- Browse ----------

const colorFilters: [string, string][] = [["red", "#ff453a"], ["orange", "#ff9f0a"], ["yellow", "#ffd60a"], ["green", "#30d158"], ["blue", "#0a84ff"], ["purple", "#bf5af2"], ["pink", "#ff6fae"], ["neutral", "#8e8e93"]];
const pageSize = 24;

function BrowsePanel({ look, saved, dark, variant, focusSearch, onPreview, onCommit }: { look: SiteLook; saved: SavedPalette[]; dark: boolean; variant: "grid" | "list"; focusSearch: boolean; onPreview: (look: SiteLook | null) => void; onCommit: (look: SiteLook) => void }) {
  const [library, setLibrary] = useState<Library>("presets");
  const [filters, setFilters] = useState<Filters>(noFilters);
  const [limit, setLimit] = useState(pageSize);
  const timer = useRef(0);
  const more = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const items = library === "presets" ? presetList(filters.mode, dark) : saved;
  const results = items.filter((item) => matchesPalette(item, filters));
  const change = (key: keyof Filters, value: string) => { setFilters((f) => ({ ...f, [key]: f[key] === value && key !== "query" ? "" : value })); setLimit(pageSize); grid.current?.scrollTo({ top: 0 }); };

  // More cards load as the list scrolls.
  useEffect(() => {
    const node = more.current;
    if (!node) return;
    const observer = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) setLimit((l) => l + pageSize); }, { root: grid.current, rootMargin: "200px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, [results.length, library]);

  // Hovering a card shows it on the page after a short pause, so sweeping across cards stays smooth.
  const hover = (palette: Palette | null) => {
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => onPreview(palette && { ...look, palette }), palette ? 90 : 0);
  };
  useEffect(() => () => clearTimeout(timer.current), []);

  const remove = (id: string) => chrome.storage.local.set({ saved: saved.filter((item) => item.id !== id) });

  return (
    <div className={`panel glass browse${variant === "list" ? " list" : ""}`} role="dialog" aria-label="Palettes">
      <div className="browse-bar">
        <div className="tabs" role="tablist" aria-label="Palette collections">
          <button className="tab" role="tab" aria-selected={library === "presets"} onClick={() => { setLibrary("presets"); setLimit(pageSize); }}>All<span className="n">{presets.length}</span></button>
          <button className="tab" role="tab" aria-selected={library === "saved"} onClick={() => { setLibrary("saved"); setLimit(pageSize); }}>Saved<span className="n">{saved.length}</span></button>
        </div>
        <input className="field search" type="search" aria-label="Search palettes" placeholder={`Search ${items.length} palettes`} value={filters.query} ref={focusSearch ? focusOnMount : undefined} onChange={(e) => change("query", e.target.value)} />
      </div>
      <div className="filters">
        <div className="seg" role="group" aria-label="Theme">
          {[["", "Any"], ["light", "Light"], ["dark", "Dark"]].map(([value, text]) => <button key={value} aria-pressed={filters.mode === value} onClick={() => setFilters((f) => ({ ...f, mode: value }))}>{text}</button>)}
        </div>
        <div className="dots" role="group" aria-label="Color">
          {colorFilters.map(([value, swatch]) => (
            <Tip key={value} label={value[0].toUpperCase() + value.slice(1)}>
              <button className="dot" aria-label={value[0].toUpperCase() + value.slice(1)} aria-pressed={filters.color === value} onClick={() => change("color", value)}><i style={{ background: swatch }} /></button>
            </Tip>
          ))}
        </div>
        <div className="seg" role="group" aria-label="Style">
          {[["", "Any"], ["muted", "Muted"], ["pastel", "Pastel"], ["bold", "Bold"]].map(([value, text]) => <button key={value} aria-pressed={filters.style === value} onClick={() => setFilters((f) => ({ ...f, style: value }))}>{text}</button>)}
        </div>
      </div>
      {results.length ? (
        <div className="grid" ref={grid} onPointerLeave={() => hover(null)} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) hover(null); }}>
          {results.slice(0, limit).map((item) => {
            const currentItem = samePalette(item.colors, look.palette);
            return (
              <div className="card-wrap" key={item.id}>
                <button
                  className="card"
                  aria-current={currentItem || undefined}
                  aria-label={`Apply ${item.name}`}
                  onPointerEnter={() => hover(item.colors)}
                  onFocus={(e) => { if (e.currentTarget.matches(":focus-visible")) hover(item.colors); }}
                  onClick={() => { clearTimeout(timer.current); onCommit({ ...look, palette: item.colors }); }}
                >
                  {variant === "grid" ? <Thumb palette={item.colors} /> : <Stripe palette={item.colors} />}
                  <span className="nm"><span>{item.name}</span></span>
                </button>
                {library === "saved" && <span className="remove-wrap"><IconButton className="icon small remove" label={`Remove ${item.name}`} onClick={() => remove(item.id)}><Trash2 /></IconButton></span>}
              </div>
            );
          })}
          {results.length > limit && <div className="more" ref={more} />}
        </div>
      ) : (
        <div className="empty">
          <p>{library === "saved" && !saved.length ? "No saved palettes yet." : "No palettes match."}</p>
          {(library === "presets" || saved.length > 0) && <IconButton label="Clear filters" onClick={() => setFilters(noFilters)}><FilterX /></IconButton>}
        </div>
      )}
    </div>
  );
}

/** A palette's five colors in a row, for the narrow list. */
function Stripe({ palette: p }: { palette: Palette }) {
  return (
    <span className="stripe" aria-hidden="true">
      <i style={{ flex: 2, background: p.background }} /><i style={{ background: p.text }} /><i style={{ background: p.primary }} /><i style={{ background: p.secondary }} /><i style={{ background: p.accent }} />
    </span>
  );
}

function Thumb({ palette: p }: { palette: Palette }) {
  const muted = mixHex(p.background, p.text, 0.35);
  return (
    <span className="thumb" style={{ display: "block", background: p.background }} aria-hidden="true">
      <span className="l" style={{ display: "block", width: "56%", background: p.text }} />
      <span className="l" style={{ display: "block", width: "40%", background: p.text }} />
      <span className="p" style={{ display: "block", width: "48%", background: muted }} />
      <span className="p" style={{ display: "block", width: "36%", marginTop: 4, background: muted }} />
      <span className="b"><i style={{ background: p.primary }} /><i style={{ background: p.secondary }} /></span>
      <span className="side" style={{ background: mixHex(p.background, p.text, 0.06), boxShadow: `0 0 0 1px ${mixHex(p.background, p.text, 0.12)}` }}>
        <b style={{ background: muted }} /><b style={{ width: "60%", background: p.accent }} /><b style={{ background: muted }} /><b style={{ width: "70%", background: muted }} />
      </span>
    </span>
  );
}

// ---------- Color editor ----------

type EditProps = {
  role: Role; look: SiteLook; locked: boolean; picks: number; anchor: HTMLElement | null; floating: boolean;
  onLock: () => void; onPreview: (value: string) => void; onCommit: (value: string) => void; onPick: () => void; onClearPicks: () => void;
};

function EditPanel({ role, look, locked, picks, anchor, floating, onLock, onPreview, onCommit, onPick, onClearPicks }: EditProps) {
  const value = look.palette[role];
  const [hsv, setHsv] = useState<HSV>(() => hexToHsv(value));
  const [draft, setDraft] = useState(value);
  const [left, setLeft] = useState<number | null>(null);
  const live = hsvToHex(hsv);
  const panel = useRef<HTMLDivElement>(null);

  // Follows changes made elsewhere (undo, shuffle) unless they are this editor's own.
  useEffect(() => { if (value !== hsvToHex(hsv)) setHsv(hexToHsv(value)); setDraft(value); }, [value]); // eslint-disable-line react-hooks/exhaustive-deps

  // Sits above its swatch, kept inside the window. Placed before it is painted, so it can open from there.
  useLayoutEffect(() => {
    const place = () => {
      const wrap = panel.current?.parentElement;
      if (!anchor || !wrap || !panel.current) return;
      const a = anchor.getBoundingClientRect(), w = wrap.getBoundingClientRect(), width = panel.current.offsetWidth;
      const center = a.left + a.width / 2;
      const x = Math.min(innerWidth - 8 - width, Math.max(8, center - width / 2));
      setLeft(x - w.left);
    };
    place();
    addEventListener("resize", place);
    return () => removeEventListener("resize", place);
  }, [anchor]);

  // While a color is dragged, the hex value, the shades and the contrast below follow it.
  const drag = (next: HSV) => { setHsv(next); setDraft(hsvToHex(next)); onPreview(hsvToHex(next)); };
  const shades = nearbyShades(live);
  const eyeDropper = (window as unknown as { EyeDropper?: new () => { open(): Promise<{ sRGBHex: string }> } }).EyeDropper;

  return (
    <div ref={panel} className="panel glass edit" role="dialog" aria-label={`${labels[role]} color`} style={floating ? { left: left ?? 0, visibility: left === null ? "hidden" : undefined } : undefined}>
      <div className="panel-head">
        <span className="panel-title">{labels[role]}</span>
        <button className="toggle" role="switch" aria-checked={locked} onClick={onLock}>
          {locked ? <LockKeyhole size={14} strokeWidth={1.25} /> : <UnlockKeyhole size={14} strokeWidth={1.25} />}Lock<span className="switch" />
        </button>
      </div>
      <Area hsv={hsv} onChange={drag} onDone={(next) => onCommit(hsvToHex(next))} />
      <HueSlider hsv={hsv} onChange={drag} onDone={(next) => onCommit(hsvToHex(next))} />
      <div className="erow">
        <input
          className="field mono"
          aria-label={`${labels[role]} hex value`}
          spellCheck={false}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => { const next = readHex(draft); if (next) onCommit(next); else setDraft(live); }}
          onKeyDown={(e) => { if (e.key === "Enter") { const next = readHex(draft); if (next) onCommit(next); else setDraft(live); } }}
        />
        {eyeDropper && (
          <IconButton className="icon small" label="Sample a color from the screen" onClick={() => { new eyeDropper().open().then((r) => onCommit(r.sRGBHex.toLowerCase()), () => {}); }}><Pipette /></IconButton>
        )}
        <IconButton className="icon small" label={`Click an element to use ${labels[role]}`} onClick={onPick}><Crosshair /></IconButton>
        {picks > 0 && <IconButton className="icon small" label="Clear picked elements" onClick={onClearPicks}><Eraser /></IconButton>}
      </div>
      <div className="near" role="group" aria-label="Nearby shades">
        {shades.map((shade, i) => (
          <button key={i} style={{ background: shade }} aria-label={i === 3 ? `Current ${labels[role].toLowerCase()} ${shade}` : `Use ${shade}`} aria-pressed={i === 3} onClick={() => onCommit(shade)} />
        ))}
      </div>
      <Facts role={role} palette={{ ...look.palette, [role]: live }} />
    </div>
  );
}

/** Contrast the color creates where it is used: text on it, and it on the page. */
function Facts({ role, palette }: { role: Role; palette: Palette }) {
  const rows: { label: string; fg: string; bg: string; large?: boolean }[] =
    role === "text" || role === "background"
      ? [{ label: "Text on background", fg: palette.text, bg: palette.background }]
      : [
          { label: `Text on ${labels[role].toLowerCase()}`, fg: foregroundForSurface(palette.text, palette[role]), bg: palette[role] },
          { label: "On the background", fg: palette[role], bg: palette.background, large: true },
        ];
  return (
    <div className="facts">
      {rows.map((row) => {
        const ratio = contrast(row.fg, row.bg);
        const pass = ratio >= (row.large ? 3 : 4.5);
        return (
          <div className="fact" key={row.label}>
            <span className="chip" style={{ background: row.bg, color: row.fg }} aria-hidden="true">Aa</span>
            {row.label}
            <span className="v">{ratio.toFixed(1)}:1 <span className={pass ? "ok" : "low"}>{pass ? (row.large ? "AA large" : "AA") : "Low"}</span></span>
          </div>
        );
      })}
    </div>
  );
}

function useDrag(ref: RefObject<HTMLDivElement | null>, read: (x: number, y: number) => HSV, onChange: (hsv: HSV) => void, onDone: (hsv: HSV) => void) {
  const last = useRef<HSV | null>(null);
  return {
    onPointerDown: (e: React.PointerEvent) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      const r = ref.current!.getBoundingClientRect();
      last.current = read((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
      onChange(last.current);
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
      const r = ref.current!.getBoundingClientRect();
      last.current = read((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
      onChange(last.current);
    },
    onPointerUp: () => { if (last.current) onDone(last.current); last.current = null; },
  };
}
const clamp = (v: number) => Math.min(1, Math.max(0, v));

function Area({ hsv, onChange, onDone }: { hsv: HSV; onChange: (hsv: HSV) => void; onDone: (hsv: HSV) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useDrag(ref, (x, y) => ({ ...hsv, s: clamp(x), v: 1 - clamp(y) }), onChange, onDone);
  const key = (e: React.KeyboardEvent) => {
    const d = e.shiftKey ? 0.1 : 0.01;
    const next = { ArrowLeft: { ...hsv, s: clamp(hsv.s - d) }, ArrowRight: { ...hsv, s: clamp(hsv.s + d) }, ArrowUp: { ...hsv, v: clamp(hsv.v + d) }, ArrowDown: { ...hsv, v: clamp(hsv.v - d) } }[e.key];
    if (!next) return;
    e.preventDefault();
    e.stopPropagation();
    onChange(next);
    onDone(next);
  };
  return (
    <div
      ref={ref}
      className="sv"
      role="slider"
      tabIndex={0}
      aria-label="Saturation and brightness"
      aria-valuetext={`Saturation ${Math.round(hsv.s * 100)}%, brightness ${Math.round(hsv.v * 100)}%`}
      style={{ background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, hsl(${hsv.h} 100% 50%))` }}
      onKeyDown={key}
      {...drag}
    >
      <span className="knob" style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, background: hsvToHex(hsv) }} />
    </div>
  );
}

function HueSlider({ hsv, onChange, onDone }: { hsv: HSV; onChange: (hsv: HSV) => void; onDone: (hsv: HSV) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useDrag(ref, (x) => ({ ...hsv, h: clamp(x) * 359.9 }), onChange, onDone);
  const key = (e: React.KeyboardEvent) => {
    const d = (e.key === "ArrowRight" || e.key === "ArrowUp" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -1 : 0) * (e.shiftKey ? 10 : 1);
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    const next = { ...hsv, h: (hsv.h + d + 360) % 360 };
    onChange(next);
    onDone(next);
  };
  return (
    <div ref={ref} className="hue" role="slider" tabIndex={0} aria-label="Hue" aria-valuemin={0} aria-valuemax={360} aria-valuenow={Math.round(hsv.h)} onKeyDown={key} {...drag}>
      <span className="knob" style={{ left: `${(hsv.h / 360) * 100}%`, background: `hsl(${hsv.h} 100% 50%)` }} />
    </div>
  );
}

// ---------- Fonts ----------

function FontsPanel({ look, onPreview, onCommit }: { look: SiteLook; onPreview: (look: SiteLook | null) => void; onCommit: (look: SiteLook) => void }) {
  const options: (PageFonts | null)[] = [null, ...fontPairs];
  useEffect(() => { for (const pair of fontPairs) { void loadFont(pair.heading); void loadFont(pair.body); } }, []);
  return (
    <div className="panel glass fonts" role="dialog" aria-label="Fonts" onPointerLeave={() => onPreview(null)}>
      {options.map((pair) => {
        const selected = sameFonts(pair, look.fonts);
        const label = pair ? (pair.heading === pair.body ? pair.heading : `${pair.heading} and ${pair.body}`) : "Site fonts";
        return (
          <button
            key={label}
            className="font-row"
            aria-pressed={selected}
            onPointerEnter={() => onPreview({ ...look, fonts: pair })}
            onFocus={(e) => { if (e.currentTarget.matches(":focus-visible")) onPreview({ ...look, fonts: pair }); }}
            onClick={() => onCommit({ ...look, fonts: pair })}
          >
            <span className="aa" style={{ fontFamily: pair ? fonts[pair.heading] : "inherit" }} aria-hidden="true">Aa</span>
            <span className="names">
              <span style={{ fontFamily: pair ? fonts[pair.heading] : "inherit" }}>{pair ? pair.heading : "Site fonts"}</span>
              <span style={{ fontFamily: pair ? fonts[pair.body] : "inherit" }}>{pair ? (pair.heading === pair.body ? "Headings and text" : `Text in ${pair.body}`) : "Keep this site’s fonts"}</span>
            </span>
            {selected && <span className="check"><Check /></span>}
          </button>
        );
      })}
    </div>
  );
}

// ---------- Save and export ----------

type Format = "css" | "tailwind" | "json" | "prompt" | "page";
const formats: { id: Format; label: string; file: string; mime: string }[] = [
  { id: "css", label: "CSS", file: paletteExportFormats.css.filename.replace("hue-", "hexmix-"), mime: "text/css" },
  { id: "tailwind", label: "Tailwind", file: paletteExportFormats.tailwind.filename.replace("hue-", "hexmix-"), mime: "text/css" },
  { id: "json", label: "JSON", file: paletteExportFormats.json.filename.replace("hue-", "hexmix-"), mime: "application/json" },
  { id: "prompt", label: "AI prompt", file: "hexmix-prompt.txt", mime: "text/plain" },
  { id: "page", label: "This page", file: "hexmix-page.css", mime: "text/css" },
];

function exportText(format: Format, look: SiteLook, pageCSS: string) {
  const { heading, body } = look.fonts ?? {};
  if (format === "page") return pageCSS;
  if (format === "prompt") return themePrompt({ colors: look.palette, fonts: { heading, body }, elements: [] });
  return paletteExport(format, look.palette, heading && fonts[heading], body && fonts[body]);
}

async function copyText(text: string) {
  try { await navigator.clipboard.writeText(text); return; } catch { /* Not allowed on this page: fall back below. */ }
  const area = Object.assign(document.createElement("textarea"), { value: text });
  area.dataset.hexmixUi = "";
  area.style.cssText = "position:fixed;opacity:0;pointer-events:none";
  document.documentElement.append(area);
  area.select();
  document.execCommand("copy");
  area.remove();
}

function SavePanel({ env, look, name, saved }: { env: Env; look: SiteLook; name: string; saved: SavedPalette[] }) {
  const [draft, setDraft] = useState(() => name || `My palette ${saved.length + 1}`);
  const [done, setDone] = useState<"" | "saved" | "copied">("");
  const [format, setFormat] = useState<Format>("css");
  const [pageCSS, setPageCSS] = useState("");
  useEffect(() => {
    if (format !== "page") return;
    let live = true;
    void Promise.resolve(env.engine.exportCSS()).then((css) => { if (live) setPageCSS(css); }, () => {});
    return () => { live = false; };
  }, [env, format, look]);
  const text = exportText(format, look, pageCSS);
  const site = URL.canParse(env.origin) ? new URL(env.origin) : null;
  const alreadySaved = saved.some((item) => samePalette(item.colors, look.palette));
  const flash = (what: "saved" | "copied") => { setDone(what); setTimeout(() => setDone(""), 1500); };

  const save = async () => {
    const value = draft.trim() || `My palette ${saved.length + 1}`;
    const item: SavedPalette = { id: crypto.randomUUID(), name: value.slice(0, 80), colors: look.palette };
    await chrome.storage.local.set({ saved: [item, ...saved] });
    flash("saved");
  };
  const download = () => {
    const meta = formats.find((f) => f.id === format)!;
    const url = URL.createObjectURL(new Blob([text], { type: meta.mime }));
    const a = Object.assign(document.createElement("a"), { href: url, download: meta.file });
    a.dataset.hexmixUi = "";
    document.documentElement.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const appURL = `https://hexmix.dev/editor?${paletteQuery(look.palette)}${look.fonts ? `&heading=${encodeURIComponent(look.fonts.heading)}&body=${encodeURIComponent(look.fonts.body)}` : ""}`;

  return (
    <div className="panel glass save" role="dialog" aria-label="Save and export">
      <form className="sec row" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <input className="field" aria-label="Palette name" maxLength={80} value={draft} onChange={(e) => setDraft(e.target.value)} onFocus={(e) => e.currentTarget.select()} />
        <Tip label={done === "saved" ? "Saved" : alreadySaved ? "Save again with this name" : "Save palette"}>
          <button className="icon small" type="submit" aria-label={done === "saved" ? "Saved" : "Save palette"}>{done === "saved" ? <Check /> : <BookmarkPlus />}</button>
        </Tip>
      </form>
      {site && /^https?:$/.test(site.protocol) && <div className="sec"><AccessFrame kind="keep" site={env.surface ? undefined : env.origin} title={`Keep on ${site.host}`} /></div>}
      <div className="sec">
        <div className="seg" role="tablist" aria-label="Format">
          {formats.map((f) => <button key={f.id} role="tab" aria-selected={format === f.id} onClick={() => setFormat(f.id)}>{f.label}</button>)}
        </div>
        <pre className="code" tabIndex={0} aria-label={`${formats.find((f) => f.id === format)!.label} export`}>{text}</pre>
        <div className="row between">
          <IconButton className="icon small" label="Open in Hexmix" onClick={() => window.open(appURL, "_blank", "noopener")}><ExternalLink /></IconButton>
          <div className="row">
            <IconButton className="icon small" label="Download" onClick={download}><Download /></IconButton>
            <IconButton className="icon small solid" label={done === "copied" ? "Copied" : "Copy"} onClick={() => { void copyText(text).then(() => flash("copied")); }}>{done === "copied" ? <Check /> : <Copy />}</IconButton>
          </div>
        </div>
      </div>
    </div>
  );
}
