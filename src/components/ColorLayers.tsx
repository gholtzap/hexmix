"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Check, Copy, Shuffle } from "lucide-react";
import { copyText } from "@/lib/clipboard";
import { between, clamp, createLayerScene, mix, settle, sheetRoles, smooth, toHex, toRGB, type Box } from "@/lib/layer-scene";
import { layerTour } from "@/lib/layer-tour";
import { paletteCode, roles, type Palette, type Role, type SavedPalette } from "@/lib/palette";
import CodePanel from "./CodePanel";
import IconButton from "./IconButton";
import styles from "./ExtensionPage.module.css";

const names: Record<Role, string> = { text: "Text", background: "Background", primary: "Primary", secondary: "Secondary", accent: "Accent" };
const rgb = (palette: Palette) => roles.map(role => toRGB(palette[role]));
type Colors = ReturnType<typeof rgb>;
/** The sheets that change, in the order they do. The text and the background stay, so the site keeps its place. */
const changing: readonly Role[] = ["accent", "primary", "secondary"];
/** The part of a palette change that one sheet takes, and how much later the next sheet starts. */
const length = 0.66, stagger = 0.15;

/** Where the lines of a text are on the stage, however far the text has moved up or down, with some air around them. */
function linesOf(node: HTMLElement, air = 16): Box[] {
  const range = document.createRange(), box = node.getBoundingClientRect(), x = node.offsetLeft - box.left, y = node.offsetTop - box.top;
  // Only the words count. A block of text is often wider than its lines.
  const words = document.createTreeWalker(node, NodeFilter.SHOW_TEXT), lines: DOMRect[] = [];
  while (words.nextNode()) { range.selectNodeContents(words.currentNode); lines.push(...range.getClientRects()); }
  return lines.filter(line => line.width > 1).map(line => ({ left: line.left + x - air, top: line.top + y - air, right: line.right + x + air, bottom: line.bottom + y + air }));
}

/** Fades and lifts a caption into place. A caption that can't be seen can't be reached either. */
function show(node: HTMLElement | null, amount: number, shift = 0) {
  if (!node) return;
  node.style.opacity = String(amount);
  node.style.transform = `translateY(${shift}px)`;
  node.style.visibility = amount < 0.01 ? "hidden" : "visible";
}

/** A sample site that comes apart into its colors as you scroll, takes a new palette and lands back together. */
export default function ColorLayers({ picks, header, children, end }: { /** The page opens with the first, goes through them all as you scroll, and ends with the last. */ picks: SavedPalette[]; header: ReactNode; children: ReactNode; end: ReactNode }) {
  const [palette, setPalette] = useState(picks.at(-1)!);
  const [copied, setCopied] = useState<"" | "Copied" | "Couldn’t copy">("");
  const [still, setStill] = useState(false);
  const track = useRef<HTMLElement>(null), canvas = useRef<HTMLCanvasElement>(null);
  const hero = useRef<HTMLDivElement>(null), finds = useRef<HTMLHeadingElement>(null), swap = useRef<HTMLHeadingElement>(null), same = useRef<HTMLHeadingElement>(null), bars = useRef<HTMLDivElement>(null);
  const tags = useRef<(HTMLLabelElement | null)[]>([]), dock = useRef<HTMLDivElement>(null), lines = useRef<SVGSVGElement>(null);
  // Read by the drawing loop, which runs outside React.
  const live = useRef({ palette: palette.colors, chosen: false, fly: false, wake: () => {} });

  const tour = layerTour(picks.length), panel = useRef<HTMLElement>(null);
  const settled = useCallback(() => live.current.wake(), []);

  const choose = (next: SavedPalette, fly = true) => {
    Object.assign(live.current, { palette: next.colors, chosen: true, fly });
    live.current.wake();
    setPalette(next);
  };
  const edit = (role: Role, color: string) => choose({ id: "custom", name: "Your palette", colors: { ...live.current.palette, [role]: color } }, false);
  const shuffle = async () => {
    const { presetsForTheme } = await import("@/lib/palette-presets");
    const all = presetsForTheme("dark", true).filter(item => item.id.startsWith("sanzo-wada-") && item.id !== palette.id);
    choose(all[Math.floor(Math.random() * all.length)]!);
  };
  // Copies the same code as the end of the page.
  const copy = async () => {
    setCopied(await copyText(paletteCode("css", palette.colors)) ? "Copied" : "Couldn’t copy");
    setTimeout(() => setCopied(""), 1600);
  };

  useEffect(() => {
    const node = canvas.current!, section = track.current!;
    const calm = matchMedia("(prefers-reduced-motion: reduce)"), phone = matchMedia("(max-width: 760px)"), wide = matchMedia("(min-width: 900px) and (min-height: 640px)");
    const { changes, travel, ending, change, step: each, storyAt } = layerTour(picks.length), palettes = picks.map(pick => rgb(pick.colors));
    let colors: Colors = palettes[0]!, flight: { from: Colors; to: Colors; at: number } | undefined;
    const pointer: [number, number] = [0, 0], eased: [number, number] = [0, 0];
    let frame = 0, started = 0, frames = 0, slow = false, active = true, visible = true, scene: Awaited<ReturnType<typeof createLayerScene>> | undefined;
    // Measured again only when the window or the fonts change.
    let texts: Box[] = [], codeTexts: Box[] = [], measured = "";
    const code = panel.current!, rows = [...code.querySelectorAll<HTMLElement>("[data-code]")], leads = [...lines.current!.children] as SVGPathElement[];
    const measure = () => {
      const width = node.clientWidth, height = node.clientHeight;
      texts = [hero.current!, finds.current!, swap.current!].flatMap(text => linesOf(text));
      codeTexts = [...linesOf(code.querySelector("h2")!), ...rows.map(row => ({ left: row.offsetLeft, top: row.offsetTop, right: row.offsetLeft + row.offsetWidth + 40, bottom: row.offsetTop + row.offsetHeight }))];
      measured = `${width} ${height}`;
    };
    const giveUp = () => { active = false; cancelAnimationFrame(frame); delete code.dataset.shown; setStill(true); };
    // A frame is drawn only when something has changed, so a page at rest uses no power.
    const wake = () => { if (!frame && active && visible && scene) frame = requestAnimationFrame(step); };
    const point = (event: PointerEvent) => { pointer[0] = event.clientX / innerWidth - 0.5; pointer[1] = event.clientY / innerHeight - 0.5; if (!calm.matches) wake(); };

    const step = (now: number) => {
      frame = 0;
      started ||= now;
      const began = performance.now(), trial = frames < 2;
      const box = section.getBoundingClientRect(), view = node.clientHeight, narrow = phone.matches;
      const beside = wide.matches, travelled = clamp(-box.top / (box.height - view)) * (travel + (beside ? ending : 0)), scroll = storyAt(travelled);
      // After a rest, the finished site comes apart once more, this time into its code.
      const last = beside ? (travelled - travel) / ending : 0, parting = smooth(between(last, 0.1, 0.6)), age = calm.matches ? 9 : (now - started) / 1000;
      const opened = smooth(between(age, 0.35, 2)), landed = smooth(between(scroll, 0.66, 0.84)) * (1 - parting), apart = 1 - landed;
      const { palette: goal, chosen, fly } = live.current;
      let busy = age < 2.6;
      const ease = (value: number, to: number, speed: number) => { const next = value + (to - value) * speed; if (Math.abs(to - next) < 0.0008) return to; busy = true; return next; };
      if (apart > 0) for (const i of [0, 1] as const) eased[i] = ease(eased[i], calm.matches ? 0 : pointer[i], 0.09);
      if (measured !== `${node.clientWidth} ${view}`) measure();

      // Scrolling takes the sheets through the palettes. After you choose one yourself, the sheets go straight to it.
      let turns = changing.map(() => 0), next = colors;
      if (chosen) {
        const target = rgb(goal);
        if (fly && apart > 0.3 && !calm.matches) { flight = { from: colors, to: target, at: now }; live.current.fly = false; }
        if (flight) {
          const passed = (now - flight.at) / 1000;
          turns = changing.map((_, i) => between(passed, i * 0.09, i * 0.09 + 0.85));
          if (passed < 1.1) { busy = true; colors = flight.from; next = flight.to; } else { colors = next = flight.to; turns = changing.map(() => 0); flight = undefined; }
        } else colors = next = colors.map((color, role) => color.map((value, i) => ease(value, target[role]![i]!, 0.2)) as typeof color);
      } else {
        const round = clamp(Math.floor((scroll - change(0)) / each), 0, changes - 1), part = (scroll - change(round)) / each;
        turns = changing.map((_, i) => between(part, i * stagger, i * stagger + length));
        colors = palettes[round]!; next = palettes[round + 1]!;
      }
      const done = (role: number) => { const i = changing.indexOf(roles[role]!); return i < 0 ? 0 : turns[i]!; };
      const shown = colors.map((color, role) => done(role) > 0.5 ? next[role]! : color);
      const swaps = sheetRoles.map(role => { const i = roles.indexOf(role), turn = done(i); return { next: next[i]!, turn: calm.matches ? 0 : turn }; });

      // On a phone the stack sits in the space under the headline, then in the space between the caption and the row of colors.
      const under = hero.current!.offsetTop + hero.current!.offsetHeight, passed = smooth(between(scroll, 0.05, 0.14));
      const middle = mix(Math.max((under + view) / 2 - 8, under + node.clientWidth * 0.39 + 16), (250 + view - 110) / 2, passed) / view;
      const labels = scene!.draw({ colors: calm.matches || (chosen && !flight) ? shown : colors, swaps, apart, landed, spread: opened * mix(1, 1.12, smooth(between(scroll, 0.1, 0.26))), pointer: eased, texts: parting > 0 ? codeTexts : texts, narrow, middle }, slow || trial ? 1 : 2);
      // The second frame shows how fast this device draws. One without a graphics card skips the opening and draws fewer pixels.
      if (trial) {
        scene!.finish();
        if (++frames === 2 && performance.now() - began > 20) { slow = true; started = now - 9000; }
      }

      // The labels keep a gap between them, also when the stack is small.
      const high = labels.reduce((sum, spot) => sum + spot.y, 0) / labels.length, apartBy = Math.max(1, Math.min(...labels.slice(1).map((spot, k) => labels[k]!.y - spot.y)));
      const loosen = Math.max(1, 48 / apartBy);
      labels.forEach((spot, k) => {
        const tag = tags.current[k];
        if (!tag) return;
        // On a phone the labels wait for the headline to leave, then stand in a row under the sheets.
        const arrived = narrow ? between(scroll, 0.12 + k * 0.006, 0.15 + k * 0.006) : between(age, 1.4 + k * 0.08, 1.9 + k * 0.08);
        const amount = arrived * (1 - between(scroll, 0.65, 0.69)), width = tag.offsetWidth;
        const x = narrow ? 10 + (labels.length - 1 - k) * width : clamp(spot.x - width / 2, 12, node.clientWidth - width - 12);
        const y = narrow ? view - 104 : high + (spot.y - high) * loosen - 20;
        tag.style.opacity = String(amount);
        tag.style.visibility = amount < 0.02 ? "hidden" : "visible";
        tag.style.transform = `translate(${x}px, ${y + (1 - amount) * 14}px)`;
        const hex = toHex(shown[roles.indexOf(sheetRoles[k]!)]!), input = tag.querySelector("input")!;
        tag.style.setProperty("--ink", hex);
        tag.querySelector("span")!.textContent = hex;
        if (document.activeElement !== input) input.value = hex;
      });
      show(hero.current, 1 - between(scroll, 0.05, 0.11), -60 * between(scroll, 0.03, 0.12));
      show(finds.current, between(scroll, 0.11, 0.15) * (1 - between(scroll, 0.23, 0.26)), 30 * (1 - settle(between(scroll, 0.11, 0.17))));
      const swapping = between(scroll, 0.26, 0.29) * (1 - between(scroll, 0.63, 0.66));
      show(swap.current, swapping, 30 * (1 - settle(between(scroll, 0.26, 0.32))));
      show(bars.current, swapping, 60 * (1 - settle(between(scroll, 0.26, 0.34))));
      const most = turns.filter(turn => turn > 0.5).length > 1 ? next : colors, on = picks.findIndex(pick => rgb(pick.colors).every((color, i) => toHex(color) === toHex(most[i]!)));
      [...bars.current!.children].forEach((bar, i) => { bar.setAttribute("aria-pressed", String(i === on)); });
      show(same.current, narrow ? between(scroll, 0.84, 0.9) : 0);
      const risen = settle(between(scroll, 0.85, 0.93)) * (1 - between(last, 0.08, 0.2));
      dock.current!.style.transform = `translate(-50%, ${140 * (1 - risen)}px)`;
      dock.current!.style.visibility = risen > 0 ? "visible" : "hidden";
      // On a narrow screen the code comes after the scene, like any other part of the page.
      const entered = between(last, 0.42, 0.56);
      code.style.setProperty("--entered", String(entered));
      code.toggleAttribute("data-shown", entered > 0);
      lines.current!.style.opacity = String(entered);
      if (beside && entered > 0) {
        const from = code.getBoundingClientRect();
        rows.forEach((row, i) => {
          const spot = labels[labels.length - 1 - i]!, box = row.getBoundingClientRect(), x = box.right - from.left + 12, y = (box.top + box.bottom) / 2 - from.top, reach = spot.cornerX - x;
          leads[i]!.setAttribute("d", `M${x} ${y}H${x + reach * 0.35}L${spot.cornerX} ${spot.cornerY}`);
          leads[i]!.style.strokeDashoffset = String(1 - settle(between(last, 0.5 + i * 0.03, 0.72 + i * 0.03)));
        });
      }
      if (busy) wake();
    };
    live.current.wake = wake;
    // Nothing is drawn while the section is off the screen.
    const watch = new IntersectionObserver(([entry]) => { visible = entry!.isIntersecting; wake(); });
    watch.observe(section);
    const resized = new ResizeObserver(wake);
    resized.observe(node);
    document.fonts.ready.then(() => { measured = ""; wake(); });
    addEventListener("pointermove", point, { passive: true });
    // The page scrolls inside its own box, and scroll events don't bubble.
    addEventListener("scroll", wake, { passive: true, capture: true });
    node.addEventListener("webglcontextlost", giveUp);
    // The words come first. The drawing starts once the page has loaded and has a free moment.
    const begin = () => createLayerScene(node, `/layers/avenlo-${phone.matches ? "narrow" : "wide"}.webp`).then(ready => {
      if (!active) return;
      scene = ready;
      if (ready.software) { slow = true; frames = 2; started = performance.now() - 9000; }
      node.dataset.ready = "";
      wake();
    }, () => { if (active) giveUp(); });
    const soon = () => { if (!active) return; if ("requestIdleCallback" in window) requestIdleCallback(begin, { timeout: 1200 }); else setTimeout(begin, 200); };
    if (document.readyState === "complete") soon(); else addEventListener("load", soon, { once: true });
    return () => {
      active = false;
      cancelAnimationFrame(frame);
      removeEventListener("load", soon);
      watch.disconnect();
      resized.disconnect();
      removeEventListener("scroll", wake, { capture: true });
      removeEventListener("pointermove", point);
      node.removeEventListener("webglcontextlost", giveUp);
    };
  }, [picks]);

  return <div className={styles.tour} style={{ "--travel": `${tour.travel}dvh`, "--ending": `${tour.ending}dvh` } as CSSProperties}>
    <section className={styles.track} ref={track} data-tour aria-labelledby="extension-title" data-still={still || undefined}>
      <div className={styles.stage}>
        {header}
        <svg className={styles.leads} ref={lines} aria-hidden="true">{[...sheetRoles].reverse().map(role => <path key={role} pathLength={1} style={{ stroke: role === "background" ? "#5a5a60" : palette.colors[role] }} />)}</svg>
        <canvas ref={canvas} role="img" aria-label="A website pulled apart into its text, accent, primary, secondary and background colors" />
        {still && <picture>
          <source media="(max-width: 760px)" srcSet="/layers/still-narrow.webp" />
          <img className={styles.still} src="/layers/still.webp" alt="A website pulled apart into its text, accent, primary, secondary and background colors" />
        </picture>}
        <div className={styles.hero} ref={hero}>{children}</div>
        <h2 className={styles.caption} ref={finds}>It finds the colors a site uses.</h2>
        <h2 className={styles.caption} ref={swap}>You swap them.</h2>
        <div className={styles.bars} ref={bars} role="group" aria-label="Palettes">{picks.map(pick => <button key={pick.id} type="button" aria-label={`Use ${pick.name}`} onClick={() => choose(pick)}>
          {(["primary", "secondary", "accent"] as const).map(role => <i key={role} style={{ background: pick.colors[role] }} />)}
        </button>)}</div>
        <h2 className={styles.caption} ref={same}>Same site.<br />New colors.</h2>
        {sheetRoles.map((role, k) => <label className={styles.tag} key={role} ref={node => { tags.current[k] = node; }} data-role={role}>
          <i />{names[role]}<span />
          <input type="color" aria-label={`${names[role]} color`} onChange={event => edit(role, event.target.value)} />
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
    <CodePanel section={panel} palette={palette.colors} onSettle={settled}>{end}</CodePanel>
    <span className={styles.said} role="status">{copied}</span>
  </div>;
}
