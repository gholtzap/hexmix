// Service worker: opens the dock when the toolbar icon is clicked, runs engine commands in the
// page's other frames, and answers questions only extension contexts can answer.

const blockedPopup = "blocked.html";
const keepId = (origin: string) => `keep:${origin}`;
const sitePattern = (origin: string) => `${origin}/*`;

/** Adds the engine and the dock to the tab's top frame, or shows or hides the dock if it is already there. */
async function toggleDock(tabId: number) {
  try {
    const [probe] = await chrome.scripting.executeScript({ target: { tabId }, func: () => ({ engine: !!(window as any).__hexmix, dock: !!(window as any).__hexmixDock }) });
    if (probe?.result?.dock) {
      await chrome.scripting.executeScript({ target: { tabId }, func: () => (window as any).__hexmixDock.toggle() });
      return;
    }
    if (!probe?.result?.engine) await chrome.scripting.executeScript({ target: { tabId }, files: ["dist/recolor.js"] });
    await chrome.scripting.executeScript({ target: { tabId }, files: ["dist/dock.js"] });
  } catch {
    // Chrome doesn't let extensions run on its own pages, the Web Store or some file URLs.
    await chrome.action.setPopup({ tabId, popup: blockedPopup });
    await chrome.action.openPopup?.().catch(() => {});
  }
}

chrome.action.onClicked.addListener((tab: { id: number }) => { void toggleDock(tab.id); });

// Shortcuts for an open dock; Chrome lets the user change them.
chrome.commands.onCommand.addListener(async (name: string) => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id !== undefined) chrome.tabs.sendMessage(tab.id, { type: "command", name }, { frameId: 0 }).catch(() => {});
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

function run(tabId: number, frameIds: number[], commands: Command[]) {
  return chrome.scripting.executeScript({
    target: { tabId, frameIds },
    func: async (commands: Command[]) => { for (const [name, args] of commands) await (window as any).__hexmix[name](...args); },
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
  | { type: "frames"; commands: Command[] }
  | { type: "site"; origin: string; otherSites: string[] }
  | { type: "site-changed" };

chrome.runtime.onMessage.addListener((message: Message, sender: { tab?: { id: number; url?: string }; frameId?: number; url?: string }, respond: (value: unknown) => void) => {
  const tabId = sender.tab?.id;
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
      inOtherFrames(tabId, sender.frameId ?? 0, message.commands).then(() => respond(true), () => respond(false));
      return true;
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
