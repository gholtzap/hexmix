// Extension page shown in a small frame inside the dock. Chrome only asks the user for site
// access from extension pages, so the controls that need it live here.
//   ?kind=keep            Keep the palette on the site that contains the frame.
//   ?kind=allow&origins=  Allow reading styles from other sites the page uses.
//   &site=                The site, when the frame is inside Hexmix's own window.
import { KeyRound } from "lucide-react";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

const params = new URLSearchParams(location.search);
// The page containing the frame, as Chrome reports it: the page can't choose it. Inside Hexmix's
// own window the frame's parent is the extension itself, which names the site it is recoloring.
const parent = location.ancestorOrigins?.[0] ?? "";
const site = parent === location.origin ? params.get("site") ?? "" : parent;
const pattern = (origin: string) => `${origin}/*`;
const keepId = `keep:${site}`;
const notify = () => chrome.runtime.sendMessage({ type: "site-changed" }).catch(() => {});
const isKept = async () => (await chrome.scripting.getRegisteredContentScripts({ ids: [keepId] })).length > 0;

function Keep() {
  const [kept, setKept] = useState<boolean | null>(null);
  useEffect(() => { void isKept().then(setKept); }, []);
  const toggle = async () => {
    if (await isKept()) {
      await chrome.scripting.unregisterContentScripts({ ids: [keepId] });
    } else {
      // Asked straight from the click: Chrome requires the request to come from the user's action.
      if (!(await chrome.permissions.request({ origins: [pattern(site)] }))) return;
      await chrome.scripting.registerContentScripts([{ id: keepId, matches: [pattern(site)], js: ["dist/recolor.js", "dist/keep.js"], runAt: "document_idle", allFrames: true }]);
    }
    setKept(await isKept());
    notify();
  };
  return (
    <button className="keep" role="switch" aria-checked={!!kept} disabled={kept === null} onClick={toggle}>
      <span>Keep on {new URL(site).host}</span><span className="switch" />
    </button>
  );
}

function Allow({ origins }: { origins: string[] }) {
  const label = origins.length === 1 ? `Allow changing colors from ${new URL(origins[0]).host}` : "Allow changing colors from these sites";
  return (
    <button className="allow" aria-label={label} onClick={async () => { if (await chrome.permissions.request({ origins: origins.map(pattern) })) notify(); }}>
      <KeyRound aria-hidden="true" />
    </button>
  );
}

const origins = (params.get("origins") ?? "").split(",").filter((o) => /^https?:\/\//.test(o));
const kind = params.get("kind");
const content = kind === "keep" && /^https?:\/\//.test(site) ? <Keep /> : kind === "allow" && origins.length ? <Allow origins={origins} /> : null;
createRoot(document.getElementById("root")!).render(content);
