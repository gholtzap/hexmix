// Hexmix's own window: the same controls as the dock, beside the browser instead of over the page.
// The engine stays in the page; each call to it is a message to the page's relay.
//   ?tab=     The tab being recolored.
//   &origin=  That tab's site.
import { createRoot } from "react-dom/client";
import { readStart } from "./layout.ts";
import { Dock, type Engine, type Env } from "./dock/Dock.tsx";
import type { PageStatus } from "./dock/applier.ts";
import { styles } from "./dock/styles.ts";

const params = new URLSearchParams(location.search);
const tabId = Number(params.get("tab"));
const origin = params.get("origin") ?? "";

async function call<T>(method: string, ...args: unknown[]): Promise<T> {
  const answer: { value?: T; error?: string } | undefined = await chrome.tabs.sendMessage(tabId, { type: "engine", method, args }, { frameId: 0 });
  if (!answer || answer.error) throw new Error(answer?.error ?? "The page didn't answer");
  return answer.value as T;
}

const watchers = new Set<(status: PageStatus) => void>();
chrome.runtime.onMessage.addListener((message: { type?: string; status?: PageStatus }, sender: { tab?: { id: number }; frameId?: number }) => {
  if (message?.type === "engine-status" && sender.tab?.id === tabId && sender.frameId === 0 && message.status) for (const fn of watchers) fn(message.status);
});

const engine: Engine = {
  apply: (palette) => call("apply", palette),
  follow: (palette) => call("follow", palette),
  reset: () => call("reset"),
  rescan: (palette) => call("rescan", palette),
  status: () => call("status"),
  // The click happens in the page, so its window comes forward for it and this one comes back after.
  async pick(role, label) {
    const tab = await chrome.tabs.update(tabId, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
    try { return await call<boolean>("pick", role, label); } finally {
      const own = await chrome.windows.getCurrent();
      await chrome.windows.update(own.id, { focused: true });
    }
  },
  cancelPick: () => call("cancelPick"),
  mark: (role) => call<number>("mark", role).catch(() => 0),
  clearPicks: () => call("clearPicks"),
  exportCSS: () => call("exportCSS"),
  setFonts: (fonts) => call("setFonts", fonts),
  setPhotos: (on) => call("setPhotos", on),
  watch(fn) { watchers.add(fn); return () => { watchers.delete(fn); }; },
};

async function mount() {
  if (!Number.isInteger(tabId) || !origin) return;
  document.head.append(Object.assign(document.createElement("style"), { textContent: styles }));
  const env: Env = {
    engine,
    origin,
    surface: null,
    tabId,
    frames: (commands) => { chrome.runtime.sendMessage({ type: "frames", tabId, commands }).catch(() => {}); },
  };
  const start = await readStart(origin);
  // Closing the window restores the page: the service worker does it when the window goes.
  createRoot(document.getElementById("root")!).render(<Dock env={env} start={start} onClose={() => window.close()} />);
}

void mount();
