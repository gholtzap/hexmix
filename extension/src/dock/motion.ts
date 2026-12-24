// Movement between the controls' states. The five swatches turn into the dots that stand in for them, panels open out of
// the button that asked for them, and the bar arrives from the edge it lives on. Everything starts from where it is on
// screen, so changing your mind midway carries on from there. With reduced motion, states change at once.
import { Component, type ReactNode } from "react";

type Props = {
  /** The controls' root element. */
  root: () => HTMLElement | null;
  /** Names the open panel, or empty; a new name is a new panel. */
  panel: string;
  /** The button the open panel belongs to. */
  trigger: () => HTMLElement | null | undefined;
  collapsed: boolean;
  hidden: boolean;
  /** Which edge the bar sits on. */
  layout: string;
  children: ReactNode;
};
type Box = { left: number; top: number; width: number; height: number };
type Snapshot = { bar?: Box; radius?: string; dots?: { box: Box; radius: string }[]; panel?: { el: HTMLElement; box: Box; origin: string; scrolled: [Element, number][] } } | null;

const settle = "cubic-bezier(0.2, 0.8, 0.2, 1)";
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const dotsIn = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>(".swatches .swatch:not(.slot), .pip-dots i")];
const barIn = (root: HTMLElement) => root.querySelector<HTMLElement>(".dock, .pip");

/** Where the bar's glass is drawn, which is less than its box while it is still opening. */
function drawn(el: HTMLElement): Box {
  const box = el.getBoundingClientRect();
  const inset = /^inset\(([^r)]+)/.exec(getComputedStyle(el).clipPath)?.[1].trim().split(/\s+/).map((n) => Math.max(0, parseFloat(n)));
  if (!inset) return box;
  const [top, right = top, bottom = top, left = right] = inset;
  return { left: box.left + left, top: box.top + top, width: box.width - left - right, height: box.height - top - bottom };
}

/** The point of a panel nearest the middle of its button, for it to grow from. */
function originOf(panel: Box, trigger: Box | undefined) {
  if (!trigger) return "50% 100%";
  const x = trigger.left + trigger.width / 2 - panel.left, y = trigger.top + trigger.height / 2 - panel.top;
  return `${Math.min(panel.width, Math.max(0, x))}px ${Math.min(panel.height, Math.max(0, y))}px`;
}

export class DockMotion extends Component<Props> {
  /** Where the open panel grew from, so it leaves the same way. */
  origin = "50% 100%";

  componentDidMount() { this.arrive(); }

  getSnapshotBeforeUpdate(before: Props): Snapshot {
    const root = before.root();
    if (!root || before.hidden || still()) return null;
    const now: NonNullable<Snapshot> = {};
    if (before.collapsed !== this.props.collapsed) {
      const bar = barIn(root);
      if (bar) { now.bar = drawn(bar); now.radius = getComputedStyle(bar).borderRadius; }
      now.dots = dotsIn(root).map((el) => ({ box: el.getBoundingClientRect(), radius: getComputedStyle(el).borderRadius }));
    }
    const panel = before.panel && before.panel !== this.props.panel ? root.querySelector<HTMLElement>(".panel") : null;
    if (panel) {
      // Its box without the scaling it may still be opening with.
      const { left, top } = panel.getBoundingClientRect();
      now.panel = { el: panel, box: { left, top, width: panel.offsetWidth, height: panel.offsetHeight }, origin: this.origin, scrolled: [panel, ...panel.querySelectorAll(".grid, .code")].filter((el) => el.scrollTop).map((el) => [el, el.scrollTop]) };
    }
    return now;
  }

  componentDidUpdate(before: Props, _state: unknown, was: Snapshot) {
    const { root, panel, collapsed, hidden } = this.props;
    if ((before.hidden && !hidden) || before.layout !== this.props.layout) return this.arrive();
    const el = root();
    if (!el || !was || hidden) return;
    if (was.panel) this.leave(el, was.panel);
    if (panel && panel !== before.panel) this.open(el, !!was.panel);
    if (was.bar && was.dots) this.reshape(el, was.bar, was.radius!, was.dots, collapsed);
  }

  render() { return this.props.children; }

  /** The bar comes in from the edge of the window it sits on. */
  arrive() {
    const root = this.props.root(), stack = root?.querySelector<HTMLElement>(".stack");
    if (!root || !stack || this.props.hidden || still()) return;
    const from = root.dataset.side === "left" ? "-20px 0" : root.dataset.side === "right" ? "20px 0" : "0 20px";
    stack.animate({ translate: [from, "0 0"] }, { duration: 320, easing: settle });
    // Fading the glass itself keeps its blur; fading something around it would turn the blur off.
    for (const glass of stack.querySelectorAll(".glass")) glass.animate({ opacity: [0, 1] }, { duration: 160, easing: "ease-out" });
  }

  /** A panel grows out of its button. Taking another's place, it covers that one at once, so their text never mixes. */
  open(root: HTMLElement, replaces: boolean) {
    // The color editor finds its place in the same frame, before anything is painted.
    requestAnimationFrame(() => {
      const panel = [...root.querySelectorAll<HTMLElement>(".stack .panel")].at(-1);
      if (!panel) return;
      this.origin = originOf(panel.getBoundingClientRect(), this.props.trigger()?.getBoundingClientRect());
      panel.style.transformOrigin = this.origin;
      panel.animate({ scale: [0.96, 1] }, { duration: 200, easing: settle });
      if (!replaces) panel.animate({ opacity: [0, 1] }, { duration: 120, easing: "ease-out" });
    });
  }

  /** A closed panel goes back toward its button, faster than it came. What is drawn is the old element, which no longer does anything. */
  leave(root: HTMLElement, { el, box, origin, scrolled }: NonNullable<NonNullable<Snapshot>["panel"]>) {
    if (el.isConnected) return;
    el.inert = true;
    el.setAttribute("aria-hidden", "true");
    el.removeAttribute("role");
    // Frames would load again.
    for (const frame of el.querySelectorAll("iframe")) frame.style.visibility = "hidden", frame.removeAttribute("src");
    Object.assign(el.style, { position: "fixed", left: `${box.left}px`, top: `${box.top}px`, right: "auto", bottom: "auto", width: `${box.width}px`, height: `${box.height}px`, margin: "0", pointerEvents: "none", transformOrigin: origin });
    root.prepend(el);
    for (const [part, top] of scrolled) part.scrollTop = top;
    const out = el.animate({ opacity: [1, 0], scale: [1, 0.97] }, { duration: 110, easing: "ease-in", fill: "forwards" });
    out.onfinish = out.oncancel = () => el.remove();
  }

  /** The bar and its small stand-in become each other: the glass changes size and every color travels to its new place. */
  reshape(root: HTMLElement, from: Box, radius: string, dots: { box: Box; radius: string }[], collapsed: boolean) {
    const bar = barIn(root);
    if (!bar) return;
    const time = { duration: collapsed ? 260 : 320, easing: settle };
    const to = bar.getBoundingClientRect(), end = getComputedStyle(bar).borderRadius;
    if (collapsed) bar.animate({ width: [`${from.width}px`, `${to.width}px`], height: [`${from.height}px`, `${to.height}px`], borderRadius: [radius, end] }, time);
    else {
      // The bar's contents stay put while the glass is uncovered around them. Uncovering cuts off the shadow, so a stand-in draws it.
      const inset = [from.top - to.top, to.right - from.left - from.width, to.bottom - from.top - from.height, from.left - to.left].map((n) => `${Math.max(0, n)}px`).join(" ");
      bar.animate({ clipPath: [`inset(${inset} round ${radius})`, `inset(0px round ${end})`] }, time);
      const shade = Object.assign(document.createElement("div"), { className: "shade" });
      bar.after(shade);
      const grow = shade.animate({ inset: [inset, "0px"], borderRadius: [radius, end] }, time);
      grow.onfinish = grow.oncancel = () => shade.remove();
    }
    for (const part of bar.children) if (!part.matches(".swatches") && !part.querySelector(".pip-dots")) part.animate({ opacity: [0, 1] }, { duration: 160, delay: collapsed ? 80 : 110, easing: "ease-out", fill: "backwards" });
    // The keyboard's ring and tooltip wait for what they point at.
    const focused = bar.querySelector<HTMLElement>(":focus-visible");
    focused?.animate([{ outlineColor: "transparent" }, {}], { duration: 120, delay: time.duration - 120, fill: "backwards" });
    focused?.parentElement?.querySelector(".tip")?.animate([{ opacity: 0 }, {}], { duration: 120, delay: time.duration, fill: "backwards" });
    dotsIn(root).forEach((dot, i) => {
      const old = dots[i];
      if (!old) return;
      const box = dot.getBoundingClientRect();
      const x = old.box.left + old.box.width / 2 - box.left - box.width / 2, y = old.box.top + old.box.height / 2 - box.top - box.height / 2;
      const grown = old.box.width / box.width;
      // Corners scale with the color, so a size in pixels is set smaller to start out looking the same.
      const corner = old.radius.endsWith("px") ? `${parseFloat(old.radius) / grown}px` : old.radius;
      dot.animate({ transform: [`translate(${x}px, ${y}px) scale(${grown}, ${old.box.height / box.height})`, "none"], borderRadius: [corner, getComputedStyle(dot).borderRadius] }, time);
    });
  }
}
