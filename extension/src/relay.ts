// Content script for the separate-window layout: runs the engine in the page for Hexmix's window.
// The window sends each engine call as a message and gets the result back.
import type { PageStatus } from "./dock/applier.ts";

type Engine = Record<string, (...args: any[]) => unknown> & { watch(fn: (status: PageStatus) => void): () => void };
const scope = window as unknown as { __hexmix?: Engine; __hexmixRelay?: boolean };

if (!scope.__hexmixRelay && scope.__hexmix) {
  scope.__hexmixRelay = true;
  const engine = scope.__hexmix;
  const callable = new Set(["apply", "follow", "reset", "rescan", "pick", "cancelPick", "mark", "status", "exportCSS", "clearPicks", "setFonts", "setPhotos"]);
  chrome.runtime.onMessage.addListener((message: { type?: string; method?: string; args?: unknown[] }, _sender: unknown, respond: (value: unknown) => void) => {
    if (message?.type !== "engine" || !message.method || !callable.has(message.method)) return false;
    Promise.resolve()
      .then(() => engine[message.method!](...(message.args ?? [])))
      .then((value) => respond({ value }), (error) => respond({ error: String(error) }));
    return true;
  });
  // Pictures finish recoloring after a palette is applied; the window hears about it.
  engine.watch((status) => { chrome.runtime.sendMessage({ type: "engine-status", status }).catch(() => {}); });
}
