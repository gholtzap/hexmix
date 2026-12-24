"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { foregroundForSurface } from "../../browser/public/palette-contrast";
import { copyText } from "@/lib/clipboard";
import { paletteCode, paletteExportFormats, paletteLine, roles, type PaletteExportFormat, type Role, type SavedPalette } from "@/lib/palette";
import styles from "./CodeBands.module.css";

const formats = Object.keys(paletteExportFormats) as PaletteExportFormat[];
const pause = 3200;

/**
 * The code to copy, one band per line, each in its own color.
 * Until someone touches it, the bands go once through the other palettes and return to the first.
 */
export default function CodeBands({ palette, picks, children }: { palette: SavedPalette; picks: SavedPalette[]; children: ReactNode }) {
  const [format, setFormat] = useState<PaletteExportFormat>("css");
  const [view, setView] = useState({ palette, now: palette.colors, before: palette.colors, touring: true });
  const [copied, setCopied] = useState<{ what: Role | "all"; done: boolean } | null>(null);
  const [visible, setVisible] = useState(false);
  const bands = useRef<HTMLDivElement>(null), timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // A palette chosen higher on the page replaces the tour.
  if (view.palette !== palette) setView({ palette, now: palette.colors, before: palette.colors, touring: false });
  const stop = () => setView(view => view.touring ? { ...view, touring: false } : view);

  useEffect(() => {
    const watch = new IntersectionObserver(([entry]) => setVisible(entry!.isIntersecting), { threshold: 0.6 });
    watch.observe(bands.current!);
    return () => { watch.disconnect(); clearTimeout(timer.current); };
  }, []);
  useEffect(() => {
    if (!visible || !view.touring || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const wait = setTimeout(() => setView(view => {
      const at = (picks.findIndex(pick => pick.colors === view.now) + 1) % picks.length;
      return { ...view, before: view.now, now: picks[at]!.colors, touring: picks[at]!.colors !== view.palette.colors };
    }), pause);
    return () => clearTimeout(wait);
  }, [visible, view, picks]);

  const copy = async (what: Role | "all", text: string) => {
    stop();
    setCopied({ what, done: await copyText(text) });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(null), 1300);
  };
  const result = copied && (copied.done ? "Copied" : "Couldn’t copy");
  const paint = (color: string) => ({ "--band": color, "--ink": foregroundForSurface("#ffffff", color) }) as CSSProperties;
  const face = (role: Role, color: string, value: string) => ({
    "aria-hidden": true,
    style: paint(color),
    children: <><span>{paletteLine(format, role, color)[0]}</span><b>{value}</b></>,
  });

  return <section className={styles.end} aria-labelledby="code-title">
    <div className={styles.top}>
      <h2 id="code-title">Then copy the code.</h2>
      <div className={styles.tools}>
        <div className={styles.formats} role="group" aria-label="Format">{formats.map(key => <button key={key} type="button" aria-pressed={key === format} onClick={() => { stop(); setFormat(key); }}>{paletteExportFormats[key].label}</button>)}</div>
        <button className={styles.all} type="button" onClick={() => copy("all", paletteCode(format, view.now))}>{copied?.what === "all" ? result : "Copy all"}</button>
      </div>
    </div>
    <div className={styles.bands} ref={bands} onPointerEnter={stop} onFocus={stop}>{roles.map(role => {
      const color = view.now[role], old = view.before[role], [name, value] = paletteLine(format, role, color);
      return <div key={role} style={paint(color)}><button type="button" data-code={role} aria-label={copied?.what === role ? `${name} ${result}` : `Copy ${name} ${value}`} onClick={() => copy(role, `${name} ${value}`)}>
        {old !== color && <span className={styles.face} {...face(role, old, paletteLine(format, role, old)[1])} />}
        <span key={color} className={styles.face} data-new={old !== color || undefined} {...face(role, color, copied?.what === role ? result! : value)} />
      </button></div>;
    })}</div>
    <div className={styles.foot}>{children}</div>
    <span className={styles.said} role="status">{result}</span>
  </section>;
}
