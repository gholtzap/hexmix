// Fetches stylesheets the page itself can't read because their server doesn't allow
// cross-origin reads. Works only for sites the user allowed from the popup.
chrome.runtime.onMessage.addListener((message: { type?: string; url?: string }, sender: { tab?: { id: number } }, respond: (text: string | null) => void) => {
  if (message?.type === "recolor-frames" && sender.tab) {
    recolorFrames(sender.tab.id).catch(() => {});
    return false;
  }
  if (message?.type !== "fetch-css" || !message.url) return false;
  fetch(message.url, { credentials: "omit" })
    .then((response) => (response.ok ? response.text() : null))
    .then(respond, () => respond(null));
  return true;
});

/** Applies the palette to frames that loaded after it was applied: they don't have the engine yet. */
async function recolorFrames(tabId: number) {
  const probes: { frameId: number; result: boolean }[] = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: () => !!(window as any).__hexmix });
  const frameIds = probes.filter((p) => !p.result).map((p) => p.frameId);
  if (!frameIds.length) return;
  const { palette } = await chrome.storage.local.get("palette");
  if (!palette) return;
  await chrome.scripting.executeScript({ target: { tabId, frameIds }, files: ["dist/recolor.js"] });
  await chrome.scripting.executeScript({ target: { tabId, frameIds }, func: (p: unknown) => (window as any).__hexmix.apply(p), args: [palette] });
}
