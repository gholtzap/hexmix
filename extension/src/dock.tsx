// Content script: adds the Hexmix dock to the page. It lives in the browser's top layer inside a
// shadow root, so page styles and stacking can't reach it, and the engine skips it.
import { createRoot } from "react-dom/client";
import { readStart } from "./layout.ts";
import { Dock, type Engine, type Env } from "./dock/Dock.tsx";
import { pageFrames } from "./dock/applier.ts";
import { styles } from "./dock/styles.ts";

const hostStyle = [
  "all:initial", "position:fixed", "inset:auto 0 0 0", "width:100%", "height:0", "margin:0", "padding:0", "border:0",
  "background:transparent", "overflow:visible", "display:block", "z-index:2147483647", "pointer-events:none", "color-scheme:dark",
].map((rule) => `${rule} !important`).join(";");

async function mount() {
  const host = document.createElement("hexmix-dock");
  host.dataset.hexmixUi = "";
  host.setAttribute("style", hostStyle);
  host.setAttribute("popover", "manual");
  const shadow = host.attachShadow({ mode: "open" });
  shadow.append(Object.assign(document.createElement("style"), { textContent: `${styles}\n:host([data-fullscreen]) .root { display: none; }` }));
  const container = document.createElement("div");
  shadow.append(container);

  const start = await readStart(location.origin);
  const env: Env = { engine: (window as unknown as { __hexmix: Engine }).__hexmix, origin: location.origin, surface: host, frames: pageFrames };

  document.documentElement.append(host);
  host.showPopover?.();
  const root = createRoot(container);
  const close = () => {
    root.unmount();
    host.remove();
    delete (window as unknown as { __hexmixDock?: unknown }).__hexmixDock;
  };
  root.render(<Dock env={env} start={start} onClose={close} />);
}

if (!(window as unknown as { __hexmixDock?: unknown }).__hexmixDock) {
  (window as unknown as { __hexmixDock: unknown }).__hexmixDock = { toggle() {}, close() {} };
  void mount();
}
