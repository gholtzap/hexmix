"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Check, Copy, Shuffle } from "lucide-react";
import { copyText } from "@/lib/clipboard";
import { between, clamp, createLayerScene, mix, settle, sheetRoles, smooth, toHex, toRGB } from "@/lib/layer-scene";
import { paletteCSS, roles, type Palette, type Role, type SavedPalette } from "@/lib/palette";
import IconButton from "./IconButton";
import styles from "./ExtensionPage.module.css";

const names: Record<Role, string> = { text: "Text", background: "Background", primary: "Primary", secondary: "Secondary", accent: "Accent" };
const rgb = (palette: Palette) => roles.map(role => toRGB(palette[role]));

/** Fades and lifts a caption into place. A caption that can't be seen can't be reached either. */
function show(node: HTMLElement | null, amount: number, shift = 0) {
  if (!node) return;
  node.style.opacity = String(amount);
  node.style.transform = `translateY(${shift}px)`;
  node.style.visibility = amount < 0.01 ? "hidden" : "visible";
}

/** A sample site that comes apart into its colors as you scroll, takes a new palette and lands back together. */
export default function ColorLayers({ picks, header, children, end }: { picks: SavedPalette[]; header: ReactNode; children: ReactNode; end: ReactNode }) {
  const [palette, setPalette] = useState(picks[1]!);
  const [copied, setCopied] = useState<"" | "Copied" | "Couldn’t copy">("");
  const [still, setStill] = useState(false);
  const track = useRef<HTMLElement>(null), canvas = useRef<HTMLCanvasElement>(null);
  const hero = useRef<HTMLDivElement>(null), finds = useRef<HTMLHeadingElement>(null), swap = useRef<HTMLHeadingElement>(null), same = useRef<HTMLHeadingElement>(null);
  const tags = useRef<(HTMLLabelElement | null)[]>([]), dock = useRef<HTMLDivElement>(null);
  // Read by the drawing loop, which runs outside React.
  const live = useRef({ palette: palette.colors, chosen: false, raised: -1 });

  const choose = (next: SavedPalette) => {
    live.current.palette = next.colors;
    live.current.chosen = true;
    setPalette(next);
  };
  const edit = (role: Role, color: string) => choose({ id: "custom", name: "Your palette", colors: { ...live.current.palette, [role]: color } });
  const shuffle = async () => {
    const { presetsForTheme } = await import("@/lib/palette-presets");
    const all = presetsForTheme("dark", true).filter(item => item.id.startsWith("sanzo-wada-") && item.id !== palette.id);
    choose(all[Math.floor(Math.random() * all.length)]!);
  };
  // Copies exactly the code shown at the end of the page.
  const code = [...paletteCSS(palette.colors).split("\n").slice(0, roles.length + 1), "}"];
  const copy = async () => {
    setCopied(await copyText(`${code.join("\n")}\n`) ? "Copied" : "Couldn’t copy");
    setTimeout(() => setCopied(""), 1600);
  };

  useEffect(() => {
    const node = canvas.current!, section = track.current!;
    const calm = matchMedia("(prefers-reduced-motion: reduce)"), phone = matchMedia("(max-width: 760px)");
    const from = rgb(picks[0]!.colors);
    let colors = from.map(color => [...color] as typeof color);
    const lifts = [0, 0, 0, 0, 0], pointer: [number, number] = [0, 0], eased: [number, number] = [0, 0];
    let frame = 0, started = 0, active = true, visible = true, draw: Awaited<ReturnType<typeof createLayerScene>> | undefined;
    const point = (event: PointerEvent) => { pointer[0] = event.clientX / innerWidth - 0.5; pointer[1] = event.clientY / innerHeight - 0.5; };
    const giveUp = () => { active = false; cancelAnimationFrame(frame); setStill(true); };

    const step = (now: number) => {
      frame = requestAnimationFrame(step);
      started ||= now;
      const box = section.getBoundingClientRect(), view = node.clientHeight, narrow = phone.matches;
      const scroll = clamp(-box.top / (box.height - view)), age = calm.matches ? 9 : (now - started) / 1000;
      const opened = smooth(between(age, 0.35, 2)), landed = smooth(between(scroll, 0.56, 0.8)), apart = opened * (1 - landed);
      const { palette: goal, chosen, raised } = live.current;
      eased[0] += ((calm.matches ? 0 : pointer[0]) - eased[0]) * 0.06;
      eased[1] += ((calm.matches ? 0 : pointer[1]) - eased[1]) * 0.06;
      // Each color changes in turn as you scroll, unless you already chose one yourself.
      const target = rgb(goal), slides = [0, 0, 0, 0, 0];
      colors = colors.map((color, role) => {
        const k = sheetRoles.indexOf(roles[role]!), turn = between(scroll, 0.3 + k * 0.045, 0.4 + k * 0.045);
        if (!chosen) slides[k] = calm.matches ? 0 : Math.sin(turn * Math.PI) ** 2 * 0.16;
        const change = smooth(between(turn, 0.3, 0.7));
        return color.map((value, i) => chosen ? mix(value, target[role]![i]!, 0.14) : mix(from[role]![i]!, target[role]![i]!, change)) as typeof color;
      });
      lifts.forEach((lift, k) => { lifts[k] = lift + ((raised === k ? 1 : 0) - lift) * 0.14; });
      // On a phone the stack sits in the space under the headline, then in the space between the caption and the row of colors.
      const under = hero.current!.offsetTop + hero.current!.offsetHeight, passed = smooth(between(scroll, 0.05, 0.16));
      const middle = mix(Math.max((under + view) / 2 - 8, under + node.clientWidth * 0.39 + 16), (170 + view - 110) / 2, passed) / view;
      const labels = draw!({ colors, apart, landed, spread: mix(1, 1.12, smooth(between(scroll, 0.1, 0.3))), pointer: eased, slides, lifts, time: calm.matches ? null : now, narrow, middle });

      labels.forEach((spot, k) => {
        const tag = tags.current[k];
        if (!tag) return;
        // On a phone the labels wait for the headline to leave, then stand in a row under the sheets.
        const arrived = narrow ? between(scroll, 0.14 + k * 0.008, 0.18 + k * 0.008) : between(age, 1.4 + k * 0.08, 1.9 + k * 0.08);
        const amount = arrived * (1 - between(scroll, 0.54, 0.6)), width = tag.offsetWidth;
        const x = narrow ? 10 + (labels.length - 1 - k) * width : clamp(spot.x - width / 2, 12, node.clientWidth - width - 12);
        const y = narrow ? view - 104 : spot.y - 20;
        tag.style.opacity = String(amount);
        tag.style.visibility = amount < 0.02 ? "hidden" : "visible";
        tag.style.transform = `translate(${x}px, ${y + (1 - amount) * 14}px)`;
        const hex = toHex(colors[roles.indexOf(sheetRoles[k]!)]!), input = tag.querySelector("input")!;
        tag.style.setProperty("--ink", hex);
        tag.querySelector("span")!.textContent = hex;
        if (document.activeElement !== input) input.value = hex;
      });
      show(hero.current, 1 - between(scroll, 0.06, 0.13), -60 * between(scroll, 0.04, 0.14));
      show(finds.current, between(scroll, 0.13, 0.18) * (1 - between(scroll, 0.29, 0.33)), 30 * (1 - settle(between(scroll, 0.13, 0.2))));
      show(swap.current, between(scroll, 0.33, 0.38) * (1 - between(scroll, 0.55, 0.6)), 30 * (1 - settle(between(scroll, 0.33, 0.4))));
      show(same.current, narrow ? between(scroll, 0.78, 0.86) : 0);
      const risen = settle(between(scroll, 0.8, 0.9));
      dock.current!.style.transform = `translate(-50%, ${140 * (1 - risen)}px)`;
      dock.current!.style.visibility = risen > 0 ? "visible" : "hidden";
    };
    const run = () => { cancelAnimationFrame(frame); if (active && visible && draw) frame = requestAnimationFrame(step); };
    // Nothing is drawn while the section is off the screen.
    const watch = new IntersectionObserver(([entry]) => { visible = entry!.isIntersecting; run(); });
    watch.observe(section);
    addEventListener("pointermove", point, { passive: true });
    node.addEventListener("webglcontextlost", giveUp);
    createLayerScene(node, `/layers/avenlo-${phone.matches ? "narrow" : "wide"}.webp`).then(ready => {
      if (!active) return;
      draw = ready;
      node.dataset.ready = "";
      run();
    }, () => { if (active) giveUp(); });
    return () => {
      active = false;
      cancelAnimationFrame(frame);
      watch.disconnect();
      removeEventListener("pointermove", point);
      node.removeEventListener("webglcontextlost", giveUp);
    };
  }, [picks]);

  const raise = (k: number) => () => { live.current.raised = k; };
  return <>
    <section className={styles.track} ref={track} aria-labelledby="extension-title" data-still={still || undefined}>
      <div className={styles.stage}>
        {header}
        <canvas ref={canvas} role="img" aria-label="A website pulled apart into its text, accent, primary, secondary and background colors" />
        {still && <img className={styles.still} src="/layers/still.webp" alt="A website pulled apart into its text, accent, primary, secondary and background colors" />}
        <div className={styles.hero} ref={hero}>{children}</div>
        <h2 className={styles.caption} ref={finds}>It finds the colors a site uses.</h2>
        <h2 className={styles.caption} ref={swap}>You swap them.</h2>
        <h2 className={styles.caption} ref={same}>Same site.<br />New colors.</h2>
        {sheetRoles.map((role, k) => <label className={styles.tag} key={role} ref={node => { tags.current[k] = node; }} onPointerEnter={raise(k)} onPointerLeave={raise(-1)} data-role={role}>
          <i />{names[role]}<span />
          <input type="color" aria-label={`${names[role]} color`} onFocus={raise(k)} onBlur={raise(-1)} onChange={event => edit(role, event.target.value)} />
        </label>)}
        <div className={styles.dock} ref={dock} role="toolbar" aria-label="Site colors">
          <b>{palette.name}</b>
          <div className={styles.swatches}>{roles.map(role => <label key={role} style={{ background: palette.colors[role] }}>
            <input type="color" aria-label={`${names[role]} color`} value={palette.colors[role]} onChange={event => edit(role, event.target.value)} />
          </label>)}</div>
          <div className={styles.picks}>{picks.map(pick => <IconButton key={pick.id} className="icon-button" aria-label={`Use ${pick.name}`} aria-pressed={pick.id === palette.id} onClick={() => choose(pick)}>
            {(["primary", "secondary", "accent"] as const).map(role => <i key={role} style={{ background: pick.colors[role] }} />)}
          </IconButton>)}</div>
          <IconButton className={`icon-button ${styles.tool}`} aria-label="Shuffle colors" onClick={shuffle}><Shuffle size={18} strokeWidth={1.5} /></IconButton>
          <IconButton className={`icon-button ${styles.tool}`} aria-label={copied || "Copy CSS"} onClick={copy}>{copied === "Copied" ? <Check size={18} strokeWidth={1.5} /> : <Copy size={18} strokeWidth={1.5} />}</IconButton>
        </div>
      </div>
    </section>
    <section className={styles.end} aria-labelledby="code-title">
      <h2 id="code-title">Then copy the code.</h2>
      <div className={styles.code}>
        <pre>{code.map((line, i) => { const role = roles[i - 1]; return <span key={i} data-color={role} style={role && { "--ink": palette.colors[role] } as CSSProperties}>{line}{"\n"}</span>; })}</pre>
        <div>{end}</div>
      </div>
    </section>
    <span className="sr-only" role="status">{copied}</span>
  </>;
}
