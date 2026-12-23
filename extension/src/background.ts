// Service worker: opens the dock when the toolbar icon is clicked, runs engine commands in the
// page's other frames, and answers questions only extension contexts can answer.

const blockedPopup = "blocked.html";
const keepId = (origin: string) => `keep:${origin}`;
const sitePattern = (origin: string) => `${origin}/*`;

type Layout = "window" | "rail" | "strip";
const readLayout = async (): Promise<Layout> => {
  const { layout } = await chrome.storage.local.get("layout");
  return layout === "rail" || layout === "strip" ? layout : "window";
};

const turns = new Map<string, Promise<unknown>>();
/**
 * Runs work that shares a key one at a time, in the order it was asked for. Each tab's opening and
 * moving has its own key, so a second click on the icon finds what the first one opened. Placing
 * windows ("windows") and the record of them ("panels") are shared by every tab.
 */
function inTurn<T>(key: string, work: () => Promise<T>): Promise<T> {
  const turn = (turns.get(key) ?? Promise.resolve()).then(work, work);
  const settled = turn.catch(() => {}).then(() => { if (turns.get(key) === settled) turns.delete(key); });
  turns.set(key, settled);
  return turn;
}

type Bounds = { left: number; top: number; width: number; height: number };
/**
 * Hexmix's own window for a tab. `browser` is the browser window it sits beside; `restore` is that
 * window's place before it was narrowed to make room, and `narrowed` its place after. `keep` means
 * the window is closing because the controls are moving onto the page, so the colors stay.
 *
 * Tabs of one browser window share the room made beside it: the first Hexmix window narrows the
 * browser, later ones open in the same place, and the last one to close gives the width back.
 */
type PanelWindow = { windowId: number; browser: number; restore: (Bounds & { maximized: boolean }) | null; narrowed: Bounds | null; keep?: boolean };
const panelWidth = 336, panelGap = 8, minBrowserWidth = 560;
const panelURL = (tabId: number, origin: string) => chrome.runtime.getURL(`panel.html?${new URLSearchParams({ tab: String(tabId), origin })}`);

// The windows are remembered for the browser session: the service worker stops between events.
async function panelWindows(): Promise<Record<string, PanelWindow>> {
  return (await chrome.storage.session.get("panels")).panels ?? {};
}
const setPanelWindow = (tabId: number, value: PanelWindow | null) => inTurn("panels", async () => {
  const all = await panelWindows();
  if (value) all[tabId] = value; else delete all[tabId];
  await chrome.storage.session.set({ panels: all });
});
async function panelByWindow(windowId: number): Promise<[tabId: number, panel: PanelWindow] | null> {
  const entry = Object.entries(await panelWindows()).find(([, panel]) => panel.windowId === windowId);
  return entry ? [Number(entry[0]), entry[1]] : null;
}

const probe = async (tabId: number) => {
  const [result] = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => ({ engine: !!(window as any).__hexmix, dock: !!(window as any).__hexmixDock, relay: !!(window as any).__hexmixRelay, html: document.documentElement instanceof HTMLElement, origin: location.origin }),
  });
  return result.result as { engine: boolean; dock: boolean; relay: boolean; html: boolean; origin: string };
};

/** Opens Hexmix's own window beside the tab's browser window, narrowing that window to make room. */
async function openPanel(tabId: number, origin: string) {
  await chrome.scripting.executeScript({ target: { tabId }, files: ["dist/relay.js"] });
  await inTurn("windows", () => placePanel(tabId, origin));
}

/** Whether the browser window is still where Hexmix put it. One the user has since moved or resized is left as they put it. */
const stillNarrowed = (browser: { state: string } & Bounds, panel: PanelWindow) =>
  !!panel.restore && !!panel.narrowed && browser.state === "normal" && browser.left === panel.narrowed.left && browser.width === panel.narrowed.width;

async function placePanel(tabId: number, origin: string) {
  const tab = await chrome.tabs.get(tabId);
  const browser = await chrome.windows.get(tab.windowId);
  const url = panelURL(tabId, origin);
  let restore: PanelWindow["restore"] = null, narrowed: Bounds | null = null;
  let created: { id: number } | null = null;
  const neighbor = Object.values(await panelWindows()).find((panel) => panel.browser === browser.id && stillNarrowed(browser, panel));
  if (neighbor?.narrowed) {
    const { left, top, width, height } = neighbor.narrowed;
    created = await chrome.windows.create({ url, type: "popup", focused: true, left: left + width + panelGap, top, width: panelWidth, height }).catch(() => null);
    ({ restore, narrowed } = neighbor);
  } else if ((browser.state === "normal" || browser.state === "maximized") && browser.width - panelWidth - panelGap >= minBrowserWidth) {
    const before = { left: browser.left, top: browser.top, width: browser.width, height: browser.height, maximized: browser.state === "maximized" };
    const beside = { left: before.left, top: before.top, width: before.width - panelWidth - panelGap, height: before.height };
    try {
      // A maximized window can't be resized until it is a normal one.
      if (before.maximized) await chrome.windows.update(browser.id, { state: "normal" });
      await chrome.windows.update(browser.id, beside);
      created = await chrome.windows.create({ url, type: "popup", focused: true, left: beside.left + beside.width + panelGap, top: beside.top, width: panelWidth, height: beside.height });
      restore = before;
      narrowed = beside;
    } catch {
      // Chrome refuses a place that is mostly off the screen: the browser window goes back, and the window opens where Chrome puts it.
      const { maximized, ...bounds } = before;
      await chrome.windows.update(browser.id, maximized ? { state: "maximized" } : bounds).catch(() => {});
    }
  }
  const opened: { id: number } = created ?? await chrome.windows.create({ url, type: "popup", focused: true, width: panelWidth, height: Math.max(480, Math.min(900, browser.height ?? 720)) });
  await setPanelWindow(tabId, { windowId: opened.id, browser: browser.id, restore, narrowed });
}

/** Closes Hexmix's own window for a tab. With `keep`, the page stays recolored for the dock that replaces it. */
async function closePanel(tabId: number, keep: boolean) {
  const panel = (await panelWindows())[tabId];
  if (!panel) return;
  if (keep) await setPanelWindow(tabId, { ...panel, keep: true });
  await chrome.windows.remove(panel.windowId).catch(() => {});
}

// When the window closes, the page gets its own colors back and the browser window its width.
chrome.windows.onRemoved.addListener((windowId: number) => { void inTurn("windows", () => panelClosed(windowId)); });

async function panelClosed(windowId: number) {
  const found = await panelByWindow(windowId);
  if (!found) return;
  const [tabId, panel] = found;
  await setPanelWindow(tabId, null);
  if (!panel.keep) await run(tabId, undefined, [["setFonts", [null]], ["reset", []]]).catch(() => {});
  const browser = await chrome.windows.get(panel.browser).catch(() => null);
  if (!browser || !panel.restore || !stillNarrowed(browser, panel)) return;
  if (Object.values(await panelWindows()).some((other) => other.browser === panel.browser && stillNarrowed(browser, other))) return;
  const { maximized, ...bounds } = panel.restore;
  await chrome.windows.update(panel.browser, maximized ? { state: "maximized" } : bounds).catch(() => {});
}

chrome.tabs.onRemoved.addListener((tabId: number) => { void closePanel(tabId, false); });

/**
 * Opens Hexmix on the tab in the chosen layout: its own window, or the dock on the page. If Hexmix
 * is already open there, shows or hides the dock, or brings the window forward.
 */
const toggleDock = (tabId: number) => inTurn(`tab:${tabId}`, async () => {
  try {
    if (await panelByTab(tabId)) return;
    const page = await probe(tabId);
    if (!page.html) throw new Error("Not a web page");
    if (page.dock) {
      await chrome.scripting.executeScript({ target: { tabId }, func: () => (window as any).__hexmixDock.toggle() });
      return;
    }
    const open = (await panelWindows())[tabId];
    if (open && (await chrome.windows.update(open.windowId, { focused: true }).then(() => true, () => false))) return;
    if (!page.engine) await chrome.scripting.executeScript({ target: { tabId }, files: ["dist/recolor.js"] });
    await show(tabId, page.origin, await readLayout());
  } catch {
    // Chrome doesn't let extensions run on its own pages, the Web Store or some file URLs, and a
    // picture opened by itself has no page to recolor.
    await chrome.action.setPopup({ tabId, popup: blockedPopup });
    await chrome.action.openPopup?.().catch(() => {});
  }
});

/** Shows the controls for a tab that has the engine. A full-screen browser has no room beside it, so the dock goes on the page. */
async function show(tabId: number, origin: string, layout: Layout) {
  const tab = await chrome.tabs.get(tabId);
  const browser = await chrome.windows.get(tab.windowId);
  if (layout === "window" && browser.state !== "fullscreen" && browser.type === "normal") await openPanel(tabId, origin);
  else await chrome.scripting.executeScript({ target: { tabId }, files: ["dist/dock.js"] });
}

/** The tab a Hexmix window recolors, when the given tab is that window's own. */
async function panelByTab(tabId: number) {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  return tab ? panelByWindow(tab.windowId) : null;
}

/** Moves the controls between the page and Hexmix's own window after the layout changes, keeping the page's colors. */
const move = (tabId: number, layout: Layout) => inTurn(`tab:${tabId}`, async () => {
  const page = await probe(tabId);
  if (layout === "window") {
    if (page.dock) await chrome.scripting.executeScript({ target: { tabId }, func: () => (window as any).__hexmixDock.detach() });
    if (!(await panelWindows())[tabId]) await show(tabId, page.origin, layout);
  } else {
    await closePanel(tabId, true);
    if (!page.dock) await chrome.scripting.executeScript({ target: { tabId }, files: ["dist/dock.js"] });
  }
});

// A page that loads in a tab with a Hexmix window gets the engine again, and the window starts over
// for the new page. Without permission for the new page, the window closes.
chrome.tabs.onUpdated.addListener(async (tabId: number, change: { status?: string }) => {
  if (change.status !== "complete") return;
  const panel = (await panelWindows())[tabId];
  if (!panel) return;
  try {
    const page = await probe(tabId);
    if (page.relay) return;
    if (!page.engine) await chrome.scripting.executeScript({ target: { tabId }, files: ["dist/recolor.js"] });
    await chrome.scripting.executeScript({ target: { tabId }, files: ["dist/relay.js"] });
    const [own] = await chrome.tabs.query({ windowId: panel.windowId });
    await chrome.tabs.update(own.id, { url: panelURL(tabId, page.origin) });
  } catch {
    await closePanel(tabId, false);
  }
});

chrome.action.onClicked.addListener((tab: { id: number }) => { void toggleDock(tab.id); });

// Shortcuts for an open dock; Chrome lets the user change them.
chrome.commands.onCommand.addListener(async (name: string) => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id === undefined) return;
  // A tab with a Hexmix window, or that window itself: the window handles the shortcut.
  const forTab = (await panelByWindow(tab.windowId))?.[0] ?? ((await panelWindows())[tab.id] ? tab.id : undefined);
  if (forTab !== undefined) chrome.runtime.sendMessage({ type: "command", name, forTab }).catch(() => {});
  else chrome.tabs.sendMessage(tab.id, { type: "command", name }, { frameId: 0 }).catch(() => {});
});

// A blocked page keeps its popup only until the tab loads another page.
chrome.tabs.onUpdated.addListener((tabId: number, change: { status?: string }) => {
  if (change.status === "loading") chrome.action.setPopup({ tabId, popup: "" }).catch(() => {});
});

/**
 * Runs engine commands, in order, in every frame of the tab except the sender's. The engine is
 * added where it is missing, except when the commands only restore: those frames have nothing to undo.
 */
async function inOtherFrames(tabId: number, senderFrame: number, commands: Command[]) {
  const probes: { frameId: number; result: boolean }[] = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: () => !!(window as any).__hexmix });
  const frames = probes.filter((p) => p.frameId !== senderFrame);
  const restoring = commands.every(([name, args]) => name === "reset" || (name === "setFonts" && args[0] === null));
  const missing = frames.filter((p) => !p.result).map((p) => p.frameId);
  if (missing.length && !restoring) await chrome.scripting.executeScript({ target: { tabId, frameIds: missing }, files: ["dist/recolor.js"] });
  const frameIds = frames.filter((p) => p.result || !restoring).map((p) => p.frameId);
  if (frameIds.length) await run(tabId, frameIds, commands);
}

type Command = [name: string, args: unknown[]];

/** Runs engine commands in the given frames, or in every frame that has the engine. */
function run(tabId: number, frameIds: number[] | undefined, commands: Command[]) {
  return chrome.scripting.executeScript({
    target: frameIds ? { tabId, frameIds } : { tabId, allFrames: true },
    func: async (commands: Command[]) => { for (const [name, args] of commands) await (window as any).__hexmix?.[name](...args); },
    args: [commands],
  });
}

/** Applies the stored palette to frames that loaded after it was applied: they don't have the engine yet. */
async function recolorFrames(tabId: number) {
  const probes: { frameId: number; result: boolean }[] = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: () => !!(window as any).__hexmix });
  const frameIds = probes.filter((p) => !p.result).map((p) => p.frameId);
  if (!frameIds.length) return;
  const { palette, fonts, photos } = await chrome.storage.local.get(["palette", "fonts", "photos"]);
  if (!palette) return;
  await chrome.scripting.executeScript({ target: { tabId, frameIds }, files: ["dist/recolor.js"] });
  await run(tabId, frameIds, [["setPhotos", [photos === true]], ["apply", [palette]], ["setFonts", [fonts ?? null]]]);
}

type Message =
  | { type: "fetch-css"; url: string }
  | { type: "fetch-image"; url: string }
  | { type: "recolor-frames" }
  | { type: "frames"; commands: Command[]; tabId?: number }
  | { type: "move"; layout: Layout; tabId?: number }
  | { type: "site"; origin: string; otherSites: string[] }
  | { type: "site-changed" };

chrome.runtime.onMessage.addListener((message: Message, sender: { tab?: { id: number; url?: string }; frameId?: number; url?: string }, respond: (value: unknown) => void) => {
  // Hexmix's own window names the tab it recolors; anything on a page speaks for its own tab.
  const fromPanel = !!sender.url?.startsWith(chrome.runtime.getURL("panel.html"));
  const named = (message as { tabId?: number })?.tabId;
  const tabId = fromPanel && typeof named === "number" ? named : sender.tab?.id;
  switch (message?.type) {
    case "fetch-css":
      // Stylesheets the page itself can't read because their server doesn't allow cross-origin reads.
      // Works only for sites the user allowed.
      fetch(message.url, { credentials: "omit" })
        .then((response) => (response.ok ? response.text() : null))
        .then(respond, () => respond(null));
      return true;
    case "fetch-image":
      // Pictures the page can't read for the same reason, sent back as base64. Works only for sites the user allowed.
      fetchImage(message.url, sender.url ?? sender.tab?.url).then(respond, () => respond(null));
      return true;
    case "recolor-frames":
      if (tabId !== undefined) recolorFrames(tabId).catch(() => {});
      return false;
    case "frames":
      if (tabId === undefined) return false;
      inOtherFrames(tabId, fromPanel ? 0 : sender.frameId ?? 0, message.commands).then(() => respond(true), () => respond(false));
      return true;
    case "move":
      if (tabId !== undefined && !(fromPanel && named === undefined)) move(tabId, message.layout === "window" ? "window" : "strip").catch(() => {});
      return false;
    case "site":
      siteAccess(message.origin, message.otherSites).then(respond, () => respond(null));
      return true;
    case "site-changed":
      // The access frame changed what the extension may do on this site; the dock re-reads it.
      if (tabId !== undefined) chrome.tabs.sendMessage(tabId, { type: "site-changed" }, { frameId: 0 }).catch(() => {});
      return false;
  }
  return false;
});

const maxImageBytes = 20 * 1024 * 1024;

/**
 * A host's site: its last two labels, or three under short country domains like co.uk. Good
 * enough to tell a site's own picture servers from other companies'.
 */
function siteOf(host: string) {
  if (/^[\d.]+$|:/.test(host)) return host;
  const labels = host.split(".");
  const take = labels.length > 2 && labels.at(-1)!.length === 2 && labels.at(-2)!.length <= 3 ? 3 : 2;
  return labels.slice(-take).join(".");
}

function sameSite(a: string, b: string) {
  try {
    const [x, y] = [new URL(a), new URL(b)];
    return x.protocol === y.protocol && siteOf(x.hostname) === siteOf(y.hostname);
  } catch {
    return false;
  }
}

/**
 * Downloads a picture the page can't read. A picture from the page's own site, like a signed-in
 * user's avatar on the site's picture server, is downloaded with the site's cookies, as the page
 * downloads it; pictures from other sites never get them.
 */
async function fetchImage(url: string, page?: string) {
  const response = await fromPage(url, page, () => fetch(url, { credentials: page && sameSite(url, page) ? "include" : "omit" }));
  if (!response.ok) return null;
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length > maxImageBytes) return null;
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { type: response.headers.get("content-type") ?? "", data: btoa(binary) };
}

let nextRule = 1;
/**
 * Runs a download that says it comes from the page, as the page's own request for the picture did:
 * many image servers refuse pictures to requests from other sites. Like the browser, it names only
 * the page's site, never its address.
 */
async function fromPage<T>(url: string, page: string | undefined, download: () => Promise<T>): Promise<T> {
  const rules = globalThis.chrome?.declarativeNetRequest;
  let origin: string | null = null;
  try { origin = page ? new URL(page).origin : null; } catch { /* no page */ }
  // A filter can't name an address with its wildcard characters exactly.
  if (!rules || !origin || origin === "null" || /[*^|]/.test(url)) return download();
  const id = nextRule++;
  await rules.updateSessionRules({
    addRules: [{
      id,
      action: { type: "modifyHeaders", requestHeaders: [{ header: "referer", operation: "set", value: `${origin}/` }] },
      condition: { urlFilter: `|${url}|`, initiatorDomains: [chrome.runtime.id], resourceTypes: ["xmlhttprequest"] },
    }],
  }).catch(() => {});
  try {
    return await download();
  } finally {
    await rules.updateSessionRules({ removeRuleIds: [id] }).catch(() => {});
  }
}

/** Whether the palette is kept on the site, and which other sites still need permission. */
async function siteAccess(origin: string, otherSites: string[]) {
  const denied: string[] = [];
  for (const site of otherSites) if (!(await chrome.permissions.contains({ origins: [sitePattern(site)] }))) denied.push(site);
  const kept = (await chrome.scripting.getRegisteredContentScripts({ ids: [keepId(origin)] })).length > 0;
  return { kept, denied };
}

// Lets the end-to-end check open the dock without clicking the toolbar.
(globalThis as any).hexmixToggleDock = toggleDock;
