const panels = '[data-slot="popover-content"], .font-panel';
const menus = "[data-radix-menu-content]";
const live = (selector: string, except?: Element) => [...document.querySelectorAll<HTMLElement>(selector)].some(node => node !== except && !node.inert);
let shownAt = 0;
let panelLeftAt = -Infinity;
let menuLeftAt = -Infinity;

function arrive(node: HTMLElement) {
  if (!node.matches(panels)) return;
  const now = performance.now();
  // Over a closing menu it's solid from the start, so the two are never read through each other.
  if (now - menuLeftAt < 50 || live(menus)) node.dataset.solid = "";
  // One that takes another's place, such as the next color's picker or the palettes that were
  // loading, carries on from how far the other had opened.
  if (now - panelLeftAt < 50 || live(panels, node)) node.style.setProperty("--shown", `${shownAt - now}ms`);
  else shownAt = now;
}

function leave(node: HTMLElement) {
  if (node.matches(panels)) panelLeftAt = performance.now();
  if (node.matches(menus)) menuLeftAt = performance.now();
  const placed = node.closest<HTMLElement>("[data-radix-popper-content-wrapper]") ?? node;
  const parent = placed.parentElement;
  const scrolled = [node, ...node.querySelectorAll("*")].filter(el => el.scrollTop).map(el => [el, el.scrollTop] as const);
  // By the microtask React has taken it out of the page, and nothing has been drawn yet.
  queueMicrotask(() => {
    if (placed.isConnected || !parent?.isConnected || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (node.matches(panels) && live(panels)) return;
    node.inert = true;
    node.setAttribute("aria-hidden", "true");
    node.style.animation = "none";
    parent.append(placed);
    for (const [el, top] of scrolled) el.scrollTop = top;
    const fade = node.animate({ opacity: [1, 0], scale: [1, 0.98] }, { duration: 110, easing: "ease-out", fill: "forwards" });
    fade.onfinish = fade.oncancel = () => placed.remove();
  });
}

/**
 * Ref for a panel, menu or notice. React and Radix remove it at once, so it stops working right
 * away. It's then put back for a moment, out of reach, to fade out.
 */
export function panelMotion(node: HTMLElement | null) {
  if (!node) return;
  arrive(node);
  return () => leave(node);
}
