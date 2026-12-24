"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { foregroundForSurface } from "../../browser/public/palette-contrast";
import { copyText } from "@/lib/clipboard";
import { sheetRoles } from "@/lib/layer-scene";
import { paletteCode, paletteExportFormats, paletteLine, type Palette, type PaletteExportFormat, type Role } from "@/lib/palette";
import styles from "./CodePanel.module.css";

const formats = Object.keys(paletteExportFormats) as PaletteExportFormat[];
/** From the top sheet of the stack to the bottom one, so each line sits level with its sheet. */
const order = [...sheetRoles].reverse();

/** The code for the colors on the page. On a wide screen the scene brings it in and joins each line to its sheet. */
export default function CodePanel({ section, palette, onSettle, children }: { section: RefObject<HTMLElement | null>; palette: Palette; /** Called when the lines may have changed their width. */ onSettle: () => void; children: ReactNode }) {
  const [format, setFormat] = useState<PaletteExportFormat>("css");
  const [copied, setCopied] = useState<{ what: Role | "all"; done: boolean } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(onSettle, [format, copied, onSettle]);
  const copy = async (what: Role | "all", text: string) => {
    setCopied({ what, done: await copyText(text) });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(null), 1300);
  };
  const result = copied && (copied.done ? "Copied" : "Couldn’t copy");

  // The keyboard can reach the code before the scroll does, so the page follows it to the end.
  const follow = () => {
    if (section.current!.hasAttribute("data-shown")) return;
    const page = section.current!.closest("[data-app-ready]");
    if (getComputedStyle(section.current!).position === "sticky") page?.scrollTo({ top: page.scrollHeight });
  };

  return <section className={styles.end} ref={section} aria-labelledby="code-title" onFocus={follow}>
    <h2 id="code-title">Then copy the code.</h2>
    <div className={styles.tools}>
      <div className={styles.formats} role="group" aria-label="Format">{formats.map(key => <button key={key} type="button" aria-pressed={key === format} onClick={() => setFormat(key)}>{paletteExportFormats[key].label}</button>)}</div>
      <button className={styles.all} type="button" onClick={() => copy("all", paletteCode(format, palette))}>{copied?.what === "all" ? result : "Copy all"}</button>
    </div>
    <div className={styles.lines}>{order.map(role => {
      const [name, value] = paletteLine(format, role, palette[role]), shown = copied?.what === role ? result! : value;
      return <button key={role} type="button" data-code={role} aria-label={copied?.what === role ? `${name} ${shown}` : `Copy ${name} ${value}`} onClick={() => copy(role, `${name} ${value}`)}>
        <span>{name}</span><b style={{ "--chip": palette[role], "--ink": foregroundForSurface("#ffffff", palette[role]) } as CSSProperties}>{shown}</b>
      </button>;
    })}</div>
    <div className={styles.foot}>{children}</div>
    <span className={styles.said} role="status">{result}</span>
  </section>;
}
