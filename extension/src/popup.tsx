import { Check, Copy, Eraser, KeyRound, Paintbrush, Pin, PinOff, Pipette, RotateCcw } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { initialPalette, isPalette, quickPickPresets, roles, samePalette, type Palette, type Role } from "../../src/lib/palette.ts";

const labels: Record<Role, string> = { text: "Text", background: "Background", primary: "Primary", secondary: "Secondary", accent: "Accent" };
type Status = { applied: boolean; picks: number; otherSites: string[]; origin: string };
type State = { kind: "loading" } | { kind: "ready"; status: Status; denied: string[]; kept: boolean } | { kind: "blocked" } | { kind: "failed" };
const keepId = (origin: string) => `keep:${origin}`;
const sitePattern = (origin: string) => `${origin}/*`;

/** The engine failed on the page, as opposed to Chrome refusing to run the extension there. */
class EngineError extends Error {}

/** Adds what the popup needs beyond the page's own report: which sites still need permission, and whether this one is kept. */
async function describe(status: Status | null): Promise<State> {
  // A command that throws in the page reports no result.
  if (!status) throw new EngineError();
  const denied = [];
  for (const origin of status.otherSites) if (!(await chrome.permissions.contains({ origins: [sitePattern(origin)] }))) denied.push(origin);
  const kept = (await chrome.scripting.getRegisteredContentScripts({ ids: [keepId(status.origin)] })).length > 0;
  return { kind: "ready", status, denied, kept };
}

async function targetTab(): Promise<number> {
  const param = new URLSearchParams(location.search).get("tab");
  if (param) return Number(param);
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab.id;
}

/**
 * Runs an engine command in the tab. Commands that change colors run in every frame the
 * extension may access (the page and its same-site frames); the page's own result is returned.
 */
async function call<T>(tabId: number, name: string, args: unknown[] = [], allFrames = true): Promise<T> {
  const target = { tabId, allFrames };
  const probes: { frameId: number; result: boolean }[] = await chrome.scripting.executeScript({ target, func: () => !!(window as any).__hexmix });
  const missing = probes.filter((p) => !p.result).map((p) => p.frameId);
  if (missing.length) await chrome.scripting.executeScript({ target: { tabId, frameIds: missing }, files: ["dist/recolor.js"] });
  const results: { frameId: number; result: unknown }[] = await chrome.scripting.executeScript({
    target,
    func: (name: string, args: unknown[]) => (window as any).__hexmix[name](...args),
    args: [name, args],
  });
  return results.find((r) => r.frameId === 0)?.result as T;
}

function Popup() {
  const [palette, setPalette] = useState<Palette | null>(null);
  const [state, setState] = useState<State>({ kind: "loading" });
  const [copied, setCopied] = useState(false);
  const tab = useRef<number>(0);
  const timer = useRef(0);

  useEffect(() => {
    (async () => {
      const stored = (await chrome.storage.local.get("palette")).palette;
      const start = isPalette(stored) ? stored : initialPalette;
      setPalette(start);
      try {
        tab.current = await targetTab();
        setState(await describe(await call<Status>(tab.current, "apply", [start])));
      } catch (error) {
        setState({ kind: error instanceof EngineError ? "failed" : "blocked" });
      }
    })();
  }, []);

  const run = async (name: string, ...args: unknown[]) => {
    try {
      setState(await describe(await call<Status>(tab.current, name, args)));
    } catch (error) {
      setState({ kind: error instanceof EngineError ? "failed" : "blocked" });
    }
  };

  const change = (next: Palette) => {
    setPalette(next);
    chrome.storage.local.set({ palette: next });
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => run("apply", next), 60);
  };

  const pick = async (role: Role) => {
    await call(tab.current, "pick", [role, labels[role]], false);
    window.close();
  };

  const copy = async () => {
    await navigator.clipboard.writeText(await call<string>(tab.current, "exportCSS", [], false));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  // Permission requests must come straight from the click, so this asks before running anything else.
  const allowSites = async (origins: string[]) => {
    if (await chrome.permissions.request({ origins: origins.map(sitePattern) })) await run("rescan", palette);
  };

  const toggleKeep = async (origin: string, kept: boolean) => {
    if (kept) await chrome.scripting.unregisterContentScripts({ ids: [keepId(origin)] });
    else {
      if (!(await chrome.permissions.request({ origins: [sitePattern(origin)] }))) return;
      await chrome.scripting.registerContentScripts([{ id: keepId(origin), matches: [sitePattern(origin)], js: ["dist/recolor.js", "dist/keep.js"], runAt: "document_idle", allFrames: true }]);
    }
    await run("status");
  };

  if (!palette) return null;
  const blocked = state.kind === "blocked" || state.kind === "failed";
  const status = state.kind === "ready" ? state.status : null;
  const ready = state.kind === "ready" ? state : null;
  const host = status ? new URL(status.origin).host : "";

  return (
    <main data-ready={state.kind !== "loading" || undefined}>
      <section className="roles" aria-label="Palette">
        {roles.map((role) => (
          <div className="role" key={role}>
            <input
              type="color"
              className="swatch"
              aria-label={`${labels[role]} color`}
              value={palette[role]}
              onChange={(e) => change({ ...palette, [role]: e.target.value })}
            />
            <label htmlFor={`hex-${role}`}>{labels[role]}</label>
            <HexInput id={`hex-${role}`} value={palette[role]} onCommit={(value) => change({ ...palette, [role]: value })} />
            <IconButton label={`Pick an element for ${labels[role]}`} align="side" disabled={blocked || !status?.applied} onClick={() => pick(role)}>
              <Pipette />
            </IconButton>
          </div>
        ))}
      </section>

      <section className="presets" aria-label="Presets">
        {quickPickPresets.map((preset, i) => (
          <IconButton
            key={preset.id}
            className="preset"
            label={preset.name}
            align={i < 3 ? "start" : "end"}
            aria-pressed={samePalette(preset.colors, palette)}
            onClick={() => change(preset.colors)}
          >
            {roles.map((role) => <span key={role} aria-hidden="true" style={{ background: preset.colors[role] }} />)}
          </IconButton>
        ))}
      </section>

      {!!status?.applied && !!ready?.denied.length && (
        <div className="notice">
          <p>Some colors come from {ready.denied.length === 1 ? "another site" : `${ready.denied.length} other sites`} and may not change.</p>
          <IconButton label={ready.denied.length === 1 ? `Allow changing colors from ${new URL(ready.denied[0]).host}` : "Allow changing colors from these sites"} align="end" onClick={() => allowSites(ready.denied)}><KeyRound /></IconButton>
        </div>
      )}

      {blocked ? (
        <p className="note">{state.kind === "failed" ? "Hexmix couldn’t recolor this page." : "Chrome doesn’t allow extensions on this page."}</p>
      ) : (
        <footer>
          {status?.applied ? (
            <IconButton label="Restore original colors" onClick={() => run("reset")}><RotateCcw /></IconButton>
          ) : (
            <IconButton label="Apply palette" disabled={!status} onClick={() => run("apply", palette)}><Paintbrush /></IconButton>
          )}
          {ready && /^https?:/.test(status!.origin) && (
            <IconButton label={ready.kept ? `Stop keeping this palette on ${host}` : `Keep this palette on ${host}`} aria-pressed={ready.kept} onClick={() => toggleKeep(status!.origin, ready.kept)}>
              {ready.kept ? <PinOff /> : <Pin />}
            </IconButton>
          )}
          {!!status?.picks && status.applied && (
            <IconButton label="Clear picked elements" onClick={() => run("clearPicks")}><Eraser /></IconButton>
          )}
          <IconButton label={copied ? "Copied" : "Copy CSS"} disabled={!status?.applied} onClick={copy}>
            {copied ? <Check /> : <Copy />}
          </IconButton>
        </footer>
      )}
    </main>
  );
}

function HexInput({ id, value, onCommit }: { id: string; value: string; onCommit: (value: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    const match = draft.trim().replace(/^#?/, "#").toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(match)) onCommit(match);
    else if (/^#[0-9a-f]{3}$/.test(match)) onCommit("#" + [...match.slice(1)].map((c) => c + c).join(""));
    else setDraft(value);
  };
  return (
    <input
      id={id}
      className="hex"
      spellCheck={false}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && commit()}
    />
  );
}

type IconButtonProps = { label: string; align?: "start" | "end" | "side"; children: React.ReactNode } & React.ButtonHTMLAttributes<HTMLButtonElement>;

function IconButton({ label, align = "start", className = "icon", children, ...props }: IconButtonProps) {
  const tip = useId();
  return (
    <button className={className} aria-label={label} aria-describedby={tip} {...props}>
      {children}
      <span className="tip" role="tooltip" id={tip} data-align={align}>{label}</span>
    </button>
  );
}

createRoot(document.getElementById("root")!).render(<Popup />);
