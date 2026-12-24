"use client";

import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { foregroundForSurface } from "../../browser/public/palette-contrast";
import { sheetRoles } from "@/lib/layer-scene";
import { paletteExportFormats, paletteLine, type Palette, type PaletteExportFormat } from "@/lib/palette";
import styles from "./CodePanel.module.css";

const formats = Object.keys(paletteExportFormats) as PaletteExportFormat[];
/** From the top sheet of the stack to the bottom one, so each line sits level with its sheet. */
const order = [...sheetRoles].reverse();

/** The code for the colors on the page. On a wide screen the scene brings it in and joins each line to its sheet. */
export default function CodePanel({ section, palette, onSettle, children }: { section: RefObject<HTMLElement | null>; palette: Palette; /** Called while the lines change their width. */ onSettle: () => void; children: ReactNode }) {
  const [format, setFormat] = useState<PaletteExportFormat>("css");
  const group = useRef<HTMLDivElement>(null), lines = useRef<HTMLDivElement>(null), before = useRef<number[]>([]), sliding = useRef<ReturnType<typeof setTimeout>>(undefined);

  // The pill under the chosen format takes the size and place of its label. The style sheet slides it there.
  useLayoutEffect(() => {
    const row = group.current!;
    const place = () => {
      const label = row.querySelector<HTMLElement>('[aria-pressed="true"]')!;
      row.style.setProperty("--left", `${label.offsetLeft}px`);
      row.style.setProperty("--width", `${label.offsetWidth}px`);
    };
    place();
    const resized = new ResizeObserver(place);
    resized.observe(row);
    return () => resized.disconnect();
  }, [format]);

  // The values slide from where they were to where the new format puts them, and the lines to the sheets go along.
  useLayoutEffect(() => {
    const values = [...lines.current!.querySelectorAll("b")], from = before.current;
    before.current = [];
    if (!from.length || matchMedia("(prefers-reduced-motion: reduce)").matches) return onSettle();
    const moves = values.map((value, i) => value.animate({ transform: [`translateX(${from[i]! - value.getBoundingClientRect().left}px)`, "none"] }, { duration: 380, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" }));
    let frame = 0;
    const follow = () => { onSettle(); if (moves.some(move => move.playState === "running")) frame = requestAnimationFrame(follow); };
    follow();
    return () => { cancelAnimationFrame(frame); moves.forEach(move => move.cancel()); };
  }, [format, onSettle]);
  const choose = (next: PaletteExportFormat) => {
    before.current = [...lines.current!.querySelectorAll("b")].map(value => value.getBoundingClientRect().left);
    // While the pill slides, a dark copy of the labels shows through it, so each letter changes as the pill crosses it.
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
      group.current!.dataset.moving = "";
      clearTimeout(sliding.current);
      sliding.current = setTimeout(() => { delete group.current?.dataset.moving; }, 400);
    }
    setFormat(next);
  };

  // The keyboard can reach the code before the scroll does, so the page follows it to the end.
  const follow = () => {
    if (section.current!.hasAttribute("data-shown")) return;
    const page = section.current!.closest("[data-app-ready]");
    if (getComputedStyle(section.current!).position === "sticky") page?.scrollTo({ top: page.scrollHeight });
  };

  return <section className={styles.end} ref={section} aria-labelledby="code-title" onFocus={follow}>
    <h2 id="code-title">Then copy the code.</h2>
    <div className={styles.formats} ref={group} role="group" aria-label="Format"><i className={styles.pill} />{formats.map(key => <button key={key} type="button" aria-pressed={key === format} onClick={() => { if (key !== format) choose(key); }}>{paletteExportFormats[key].label}</button>)}<div className={styles.crossed} aria-hidden="true">{formats.map(key => <span key={key}>{paletteExportFormats[key].label}</span>)}</div></div>
    <div className={styles.lines} ref={lines}>{order.map(role => {
      const [name, value] = paletteLine(format, role, palette[role]);
      return <div key={role} data-code={role}><span>{name}</span> <b style={{ "--chip": palette[role], "--ink": foregroundForSurface("#ffffff", palette[role]) } as CSSProperties}>{value}</b></div>;
    })}</div>
    <div className={styles.foot}>{children}</div>
  </section>;
}
