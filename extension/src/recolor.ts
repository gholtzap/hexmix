// Content script: maps a page's existing colors onto a five-role Hexmix palette.
// Stylesheet rules are rewritten in place so hover, focus and variable-driven colors follow.
// Elements whose colors come from unreadable sheets get inline overrides as a fallback.

import { contrast, foregroundForSurface } from "../../browser/public/palette-contrast.ts";
import type { Palette, Role } from "../../src/lib/palette.ts";
import { setFonts } from "./page-fonts.ts";
import { format, fromOklab, fromOklch, hex, hslTriplet, hueDistance, mix, parseColor, toHslTriplet, toOklab, toOklch, type OKLCH, type RGBA } from "./color.ts";
import { createImages, imageAttributes, keepVisible, type Surface } from "./images.ts";

type Overrides = Record<string, Role>;
/** `panel` marks a color filling at least one box as large as a panel, like a floating banner. */
type Stat = { color: RGBA; area: number; text: number; panel?: boolean; line?: boolean; filled?: boolean };
/** `behind` is the ::before or ::after box that fills the element with a solid color, like a pill drawn behind a label. `glaze` tells that a see-through ::after lies over a ::before that fills it. `inDark` marks a large dark area, like a black bar across a light page, and everything in it. */
type Original = { colors: Record<string, string>; textContrast?: number; on?: string; tiny?: boolean; placeholder?: { color: string; contrast: number }; layers?: Partial<Record<Layer, Shade>>; fills?: Partial<Record<Layer, RGBA>>; shadows?: Partial<Record<Layer, string>>; behind?: Layer; glaze?: boolean; wash?: Layer; inDark?: boolean; pictures?: Partial<Record<Layer, string>> };
/** A ::before or ::after box, and the background it is drawn with. */
type Layer = "::before" | "::after";
type Field = HTMLInputElement | HTMLTextAreaElement;
type Shade = { color: string; image: string };
/** A hue family: its leading color, and in a family led by a pale tint, its strongest stronger color. */
type Cluster = { rep: OKLCH; members: number; role: Role; strong?: OKLCH; lead?: boolean };
type Root = Document | ShadowRoot;

/** Grays with less contrast than this with the page are outlines and panels, and keep what they have. */
const faint = 1.6;

// Computed properties holding one color, ones that only apply to SVG, and ones holding a list of colors.
const singleProps = ["background-color", "color", "border-top-color", "border-right-color", "border-bottom-color", "border-left-color", "outline-color", "text-decoration-color", "column-rule-color", "-webkit-text-stroke-color", "caret-color", "text-emphasis-color"];
const svgProps = ["fill", "stroke", "stop-color", "flood-color", "lighting-color"];
const inkProps = [...singleProps, ...svgProps];
const layeredProps = ["background-image", "box-shadow", "text-shadow", "list-style-image", "border-image-source"];
const boxProps = [...singleProps, ...layeredProps];
const elementProps = [...singleProps, ...svgProps, ...layeredProps];
const colorShorthands = ["background", "border", "border-top", "border-right", "border-bottom", "border-left", "border-block", "border-inline", "border-color", "border-image", "outline", "text-decoration", "column-rule", "list-style", "text-emphasis", "-webkit-text-stroke"];
const colorProperty = /color|background|border|shadow|fill|stroke|outline|caret|decoration|emphasis|column-rule|filter|list-style|^content$|^--/;
const functional = "(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\\((?:[^()]|\\([^()]*\\))*\\)";
const named = "\\b(?:white|black|gray|grey|silver|red|blue|green|navy|orange|purple|yellow|teal|maroon)\\b";
const urlToken = `url\\((?:"[^"]*"|'[^']*'|[^)]*)\\)`;
const variableAlpha = /rgba?\(\s*(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})\s*\/\s*(var\((?:[^()]|\([^()]*\))*\))\s*\)/g;
const tokens = new RegExp(`${urlToken}|#[0-9a-fA-F]{3,8}\\b|${functional}`, "g");
const tokensWithNames = new RegExp(`${urlToken}|#[0-9a-fA-F]{3,8}\\b|${functional}|${named}`, "gi");
const brandRoles: Role[] = ["primary", "accent", "secondary"];
// A hue family leads a palette role of its own when it carries at least this share of the color the
// page's strongest family does. Fainter families, like one muted link, follow the lead nearest in hue.
const leadShare = 0.1;
// Chroma relative to the most a color can carry at its lightness: keeps pale brand tints
// (alert backgrounds) in their hue family while blue-grays like Tailwind slate stay neutral.
const isNeutral = ({ l, c }: OKLCH) => c < 0.01 || (c < 0.06 && c / Math.max(0.02, Math.min(l, 1 - l)) < 0.25);
// Buttons and links carry a site's brand color; decorative gradients mostly don't.
const interactive = "a[href], button, [role=button], input[type=submit], input[type=button]";
const interactiveWeight = 4;
// Elements that draw a picture the extension can't recolor. CSS background images are left out: they are often
// textures. Only ones that fill their box, like a hero photo, count as pictures text can sit on.
const pictureSelector = "img, picture, video, canvas, object, embed, image";
const gradientWeight = 0.1;
const hueTolerance = 28;
const elementLimit = 12000;

let stats: Map<string, Stat> | null = null;
let originals = new WeakMap<Element, Original>();
let canvas: RGBA | null = null;
/** The color behind most of the page: the root's own, or that of a wrapper covering most of it. */
let surface: RGBA | null = null;
/** Pictures on the page, in page coordinates, to notice text drawn over them. */
type Box = { left: number; top: number; right: number; bottom: number };
type Placed = Box & { el: Element; shown?: Box; inner?: Box; blur?: number };
let pictures: Placed[] = [];
/** Solid boxes taken out of the flow that ignore the pointer, like the color behind a fixed header: a hit test doesn't find them. */
let slabs: Placed[] = [];
/** Empty boxes that draw a gradient and lie behind or over others, like a glow along a section's edge. */
let glows: Placed[] = [];
/** Boxes with a texture blended over what's under them. */
let grains: Placed[] = [];
/** Solid shapes blurred into a soft glow, with how far the blur reaches. */
let hazes: Placed[] = [];
let palette: Palette | null = null;
let overrides: Overrides = {};
let applied = false;
let picking: (() => void) | null = null;
let model: { bg: OKLCH; bgKey: string; text: OKLCH; clusters: Cluster[]; target: Record<Role, RGBA>; panels: Set<string>; large: Set<string> } | null = null;
const mapped = new Map<string, RGBA>();
/** How solid each see-through ink becomes. */
const inks = new Map<string, number>();
/** What mapColor makes of a computed color, by the color as the browser writes it. */
const mappedText = new Map<string, string>();
const produced = new Map<string, string>();
/** Colors moved off their palette color to stay visible where they're drawn, and the page color each came from. */
const nudged = new Map<string, string>();
/** The page color behind each color drawn in a dark area that stays dark. */
const kept = new Map<string, string>();
const ruleEdits: { style: CSSStyleDeclaration; prop: string; value: string; priority: string }[] = [];
const variableEdits: { selector: string; prop: string; value: string }[] = [];
const inlineEdits = new Map<Element, string | null>();
/** The inline declarations the extension wrote on each element, and the style attribute after its last write. */
const ownInline = new Map<Element, Map<string, string>>();
const written = new WeakMap<Element, string | null>();
/**
 * What the page's selectors ask of a style attribute, such as `[style]` or `[style*="display: none"]`,
 * and each one's number. The extension writes colors there, which would change the answer.
 */
const styleTests = new Map<string, { id: number; op: string; value: string }>();
const selectorEdits: { rule: CSSStyleRule; selector: string }[] = [];
const styleMark = "data-hexmix-style";
/**
 * What the page had under each declaration the extension wrote, by property and written value.
 * A page that copies a changed element, such as a carousel cloning its slides, copies these
 * declarations too; they are taken off the copy so it is recolored, and restored, like the page's own.
 */
const wroteOver = new Map<string, Set<string>>();
const replacements = new Map<CSSStyleSheet, HTMLStyleElement>();
const blocked = new Map<CSSStyleSheet, string>();
let processed = new WeakSet<CSSStyleDeclaration>();
let observer: MutationObserver | null = null;
let themeObserver: MutationObserver | null = null;
let observed = new WeakSet<Root>();
let defaults: HTMLStyleElement | null = null;
/** The page's @property rules that hold an initial value, as of the last apply. */
let registered: CSSPropertyRule[] = [];
const themeMetas = new Map<HTMLMetaElement, string | null>();
let originalDark = false;
let generation = 0;
let themeSignature = "";
/** Where relative URLs in the value being recolored point, and whether its picture is on the page. Null leaves pictures alone. */
let urlBase: string | null = null;
let urlWanted = true;
/** Set when a value names a picture still being recolored. */
let urlPending = false;
/** Declarations and elements to write again once their pictures are recolored. */
const cssPending: { style: CSSStyleDeclaration; prop: string; value: string; priority: string; base: string; selector: string | null }[] = [];
const cssPendingElements = new Set<Element>();
let wantedRules = new WeakMap<CSSRule, boolean>();
/**
 * Declarations with pictures whose rules matched nothing when they were read, such as a
 * ::before icon for a menu that isn't open yet. They are read again once the page changes.
 */
const skippedURLs: { style: CSSStyleDeclaration; prop: string; value: string; priority: string; base: string; rule: CSSStyleRule; sheet: CSSStyleSheet }[] = [];
/** Sites whose pictures the extension may not read. */
const imageBlocked = new Set<string>();
type Status = { applied: boolean; picks: number; otherSites: string[]; origin: string; photos: boolean; roles: Role[] };
const watchers = new Set<(status: Status) => void>();

// ---------- Reading the page ----------

/** Custom properties a page keeps as bare channels, like `88, 204, 2`, and draws with rgb(var(--name)). */
let rgbVariables = new Set<string>();

function visit(value: string, prop: string, fn: (color: RGBA) => RGBA | null): string {
  if (value.includes("light-dark(")) value = resolveLightDark(value);
  if (prop === "accent-color") {
    const map = fn;
    fn = (color) => { const next = map(color); return next && model ? accentFor(next) : next; };
  }
  const custom = prop.startsWith("--");
  if (custom && rgbVariables.has(prop)) {
    const channels = value.trim().match(/^(\d{1,3})(\s*,\s*|\s+)(\d{1,3})\2(\d{1,3})$/);
    if (channels && [channels[1], channels[3], channels[4]].every((c) => +c <= 255)) {
      const next = fn({ r: +channels[1], g: +channels[3], b: +channels[4], a: 1 });
      return next ? [next.r, next.g, next.b].map(Math.round).join(channels[2]) : value;
    }
  }
  if (prop === "box-shadow" || prop === "text-shadow") {
    const layers = splitLayers(value);
    // A solid edge with no blur, like the dark side of a raised button, is part of the box.
    const dropShadow = (layer: string) => darkens(layer, prop === "box-shadow");
    // A ring thinner than a pixel is drawn fainter than its color, so it needs more of it.
    const hairline = (layer: string) => prop === "box-shadow" && /(?:^|\s)0?\.\d+px(?:\s|$)/.test(layer);
    if (layers.some(dropShadow) || layers.some(hairline)) {
      // A black shadow doesn't show on a dark palette, so the ring drawn with it makes up for it.
      const shade = prop === "box-shadow" && model && (fn === mapColor || fn === mapInDark) ? shadeOf(layers.filter(dropShadow)) : 0, map = fn;
      const ring = (least: number) => shade || (least > 1.02 && model && (map === mapColor || map === mapInDark)) ? (color: RGBA) => { const next = map(color); return next && color.a < 0.3 ? { ...next, a: inkFor(color, next, shade, least) } : next; } : fn;
      const deeper = prop === "box-shadow" && model && (map === mapColor || map === mapInDark) ? shadowGain() : 1;
      const out = layers.map((layer) => (dropShadow(layer) ? (deeper > 1 ? visit(layer, "ring", (color) => (color.a < 0.3 ? { ...color, a: color.a * deeper } : null)) : layer) : visit(layer, "ring", ring(hairline(layer) ? 1.08 : 1.02))));
      // A card set off by its shadow alone gets a faint ring for it. A highlight drawn inside the card doesn't set it off.
      const edge = shade && layers.every((layer) => dropShadow(layer) || clear(layer) || /\binset\b/.test(layer)) ? edgeFor(shade) : null;
      return (edge ? [...out, `0 0 0 1px ${edge}`] : out).join(",");
    }
  }
  if (custom) {
    const triplet = hslTriplet(value);
    if (triplet) {
      const next = fn(triplet);
      return next ? toHslTriplet(next) : value;
    }
  }
  if (model && (fn === mapColor || fn === mapInDark) && value.includes("gradient(")) {
    const layers = splitLayers(value), map = fn;
    if (layers.length > 1) return layers.map((layer) => visit(layer, prop, fn)).join(",");
    if (fadesToPage(value)) fn = (color) => fadeColor(color) ?? map(color);
  }
  // A color whose opacity is a variable, as in Tailwind's `rgb(37 99 235 / var(--tw-bg-opacity, 1))`, keeps the variable.
  if (value.includes("/") && value.includes("var(")) value = value.replace(variableAlpha, (whole, r, g, b, alpha) => {
    const next = fn({ r: +r, g: +g, b: +b, a: 1 });
    return next ? `rgb(${[next.r, next.g, next.b].map(Math.round).join(" ")} / ${alpha})` : whole;
  });
  // A see-through outline or tint can need more ink. The steps of a gradient keep theirs, to stay in line with each other.
  const inked = prop === "ring" || ((fn === mapColor || fn === mapInDark) && !value.includes("gradient("));
  return value.replace(custom ? tokens : tokensWithNames, (token: string): string => {
    if (/^url\(/i.test(token)) return recolorURL(token, fn);
    const color = parseColor(token);
    if (!color || color.a === 0) return token;
    const next = fn(color);
    return next ? format({ ...next, a: inked ? next.a : color.a }) : token;
  });
}

/** A value's comma-separated layers, as written, so joining them with commas gives it back. */
function splitLayers(value: string) {
  const layers: string[] = [];
  let depth = 0, start = 0;
  for (let i = 0; i < value.length; i++) {
    if (value[i] === "(") depth++;
    else if (value[i] === ")") depth--;
    else if (value[i] === "," && depth === 0) { layers.push(value.slice(start, i)); start = i + 1; }
  }
  return [...layers, value.slice(start)];
}

/**
 * A shadow layer that darkens what's under it, like a card's soft black shadow. It stays dark
 * with any palette: mapped like other colors, black can turn into a light glow, or into the
 * page's own color and vanish. A ring with no offset or blur works as a border and is mapped. So
 * is a solid edge with no blur, when `edges` are told apart.
 */
function darkens(layer: string, edges = true) {
  let dark = false, solid = false;
  const lengths = layer.replace(tokensWithNames, (token) => {
    const color = /^url\(/i.test(token) ? null : parseColor(token);
    if (color) {
      const { l, c } = toOklch(color);
      dark = l < 0.3 && c < 0.05;
      solid = color.a >= 0.99;
    }
    return " ";
  }).match(/-?[\d.]+(?=[a-z%]*\b)/gi)?.map(Number) ?? [];
  return dark && lengths.slice(0, 3).some((n) => n !== 0) && !(edges && solid && !lengths[2]);
}

/**
 * The extension forces the page's color scheme, which would flip every light-dark() to its
 * other branch; this keeps the branch the page originally showed.
 */
function resolveLightDark(value: string) {
  let start;
  while ((start = value.indexOf("light-dark(")) !== -1) {
    let depth = 0, comma = -1, end = -1;
    for (let i = start + 10; i < value.length; i++) {
      const ch = value[i];
      if (ch === "(") depth++;
      else if (ch === ")" && --depth === 0) { end = i; break; }
      else if (ch === "," && depth === 1 && comma === -1) comma = i;
    }
    if (end === -1 || comma === -1) break;
    const branch = originalDark ? value.slice(comma + 1, end) : value.slice(start + 11, comma);
    value = value.slice(0, start) + branch.trim() + value.slice(end + 1);
  }
  return value;
}

/**
 * Recolors a picture named by url(). SVG embedded as a data URL, such as icons and select
 * arrows, changes at once; other pictures are recolored in the background.
 */
function recolorURL(token: string, fn: (color: RGBA) => RGBA | null): string {
  const svgData = token.match(/^url\(\s*(["']?)data:image\/svg\+xml(;[^,]*)?,([\s\S]*)\1\s*\)$/i);
  if (svgData) {
    let svg: string;
    try { svg = svgData[2]?.includes("base64") ? atob(svgData[3]) : decodeURIComponent(svgData[3]); } catch { return token; }
    const next: string = fn === mapColor ? images.recolorSVGNow(svg) ?? visit(svg, "x", fn) : visit(svg, "x", fn);
    if (next === svg) return token;
    const made = `data:image/svg+xml,${encodeURIComponent(next)}`;
    images.madeFrom(made, `data:image/svg+xml${svgData[2] ?? ""},${svgData[3]}`);
    return `url("${made}")`;
  }
  if ((fn !== mapColor && fn !== mapInDark) || urlBase === null) return token;
  const raw = token.match(/^url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)$/i);
  const value = raw && (raw[1] ?? raw[2] ?? raw[3]);
  if (!value || value.startsWith("#")) return token;
  let absolute: string;
  try { absolute = new URL(value, urlBase).href; } catch { return token; }
  const next = images.cssURL(absolute, urlWanted, fn === mapInDark);
  if (next === undefined) {
    urlPending = true;
    return token;
  }
  return next ? `url("${next}")` : token;
}

/** Runs a recoloring step with pictures resolved against `base`, or with pictures left alone when it is null. */
function withURLs<T>(base: string | null, wanted: boolean, task: () => T): T {
  const saved = [urlBase, urlWanted] as const;
  urlBase = base;
  urlWanted = wanted;
  try { return task(); } finally { [urlBase, urlWanted] = saved; }
}

/**
 * Whether a rule's pictures show on the page now, ignoring states like hover. Pictures of rules
 * for other pages aren't downloaded; an element that matches later is recolored on its own.
 */
function ruleWanted(rule: CSSRule, sheet: CSSStyleSheet) {
  if (!(rule instanceof CSSStyleRule)) return true;
  let wanted = wantedRules.get(rule);
  if (wanted === undefined) {
    const selector = rule.selectorText
      .replace(/::?(before|after|marker|placeholder|selection|first-line|first-letter|backdrop|file-selector-button|-webkit-[\w-]+|-moz-[\w-]+)(\([^)]*\))?/gi, "")
      .replace(/:(hover|focus|focus-visible|focus-within|active|visited|link|any-link|target|checked|indeterminate|disabled|enabled|placeholder-shown|autofill|open|popover-open)\b/gi, "");
    const root = (sheet.ownerNode?.getRootNode() as Root | undefined) ?? document;
    try { wanted = !selector.trim() || !!root.querySelector(selector); } catch { wanted = true; }
    wantedRules.set(rule, wanted);
  }
  return wanted;
}

/** The URLs in a value, to notice a picture change where no color changed. */
function urlsIn(value: string) {
  return (value.match(/url\((?:"[^"]*"|'[^']*'|[^)]*)\)/gi) ?? []).map((token) => token.replace(/^url\(\s*["']?|["']?\s*\)$/g, "")).join(" ");
}

/** The colors in a value, comparable across serializations. */
function colorsIn(value: string) {
  const list: string[] = [];
  visit(value, "x", (c) => (list.push(hex(c) + c.a.toFixed(2)), null));
  return list;
}

function record(color: RGBA | null, area: number, text = 0) {
  if (!color || color.a === 0) return;
  const key = hex(color);
  const stat = stats!.get(key) ?? { color: { ...color, a: 1 }, area: 0, text: 0 };
  stat.area += area * color.a;
  stat.text += text;
  stats!.set(key, stat);
}

function walkRules(list: CSSRuleList, fn: (style: CSSStyleDeclaration, rule: CSSRule) => void) {
  for (let i = 0; i < list.length; i++) {
    const rule = list[i];
    if ("style" in rule && rule.style instanceof CSSStyleDeclaration) fn(rule.style, rule);
    if (rule instanceof CSSImportRule) {
      try { if (rule.styleSheet) walkRules(rule.styleSheet.cssRules, fn); } catch { /* cross-origin import */ }
    } else if ("cssRules" in rule && rule.cssRules) walkRules(rule.cssRules as CSSRuleList, fn);
  }
}

const shorthands = new Map<string, string[]>();
/** The color shorthands a property is part of. */
function shorthandsOf(prop: string) {
  let found = shorthands.get(prop);
  if (!found) shorthands.set(prop, (found = colorShorthands.filter((shorthand) => prop.startsWith(`${shorthand}-`) || (shorthand.startsWith("border-") && prop.startsWith("border-") && prop.endsWith(shorthand.slice(6))))));
  return found;
}

const holdsColor = new Map<string, boolean>();
function eachDeclaration(style: CSSStyleDeclaration, fn: (prop: string, value: string) => void) {
  const unresolved: string[] = [];
  for (let i = 0; i < style.length; i++) {
    const prop = style[i];
    let colored = holdsColor.get(prop);
    if (colored === undefined) holdsColor.set(prop, (colored = colorProperty.test(prop)));
    if (!colored) continue;
    const value = style.getPropertyValue(prop);
    if (value) fn(prop, value);
    else unresolved.push(prop);
  }
  if (!unresolved.length) return;
  // A shorthand with a variable in it, like a background fading to white around a var() position,
  // leaves its parts empty until it's drawn. Its own text holds the colors.
  const parts = new Set(unresolved.flatMap(shorthandsOf));
  for (const shorthand of colorShorthands) {
    if (!parts.has(shorthand)) continue;
    const value = style.getPropertyValue(shorthand);
    if (value) fn(shorthand, value);
  }
}

/** An element's shadow root; extensions can also reach closed ones. Hexmix's own UI is never part of the page. */
function shadowOf(el: Element): ShadowRoot | null {
  if (el.hasAttribute("data-hexmix-ui")) return null;
  if (el.shadowRoot) return el.shadowRoot;
  // Chrome only finds closed roots on HTML elements and throws for others, such as SVG elements.
  if (!(el instanceof HTMLElement)) return null;
  try {
    return globalThis.chrome?.dom?.openOrClosedShadowRoot?.(el) ?? null;
  } catch {
    return null;
  }
}

/** The roots found at the start of a pass that runs without a break, so nothing can add one. */
let passRoots: Root[] | null = null;
/** The computed content of ::before and ::after layers read in that pass. Reading one makes the browser work out the whole layer. */
let passContent: Record<Layer, Map<Element, string>> | null = null;
function contentOf(el: Element, layer: Layer) {
  let content = passContent?.[layer].get(el);
  if (content === undefined) {
    content = getComputedStyle(el, layer).content;
    passContent?.[layer].set(el, content);
  }
  return content;
}

/** The document and every shadow root inside it. */
function roots(): Root[] {
  if (passRoots) return passRoots;
  const found: Root[] = [document];
  for (let i = 0; i < found.length; i++) {
    for (const el of Array.from(found[i].querySelectorAll("*"))) {
      const shadow = shadowOf(el);
      if (shadow) found.push(shadow);
    }
  }
  return found;
}

/** Readable sheets, replacing unreadable cross-origin sheets with fetched copies when possible. */
async function readableSheets() {
  const sheets: CSSStyleSheet[] = [];
  for (const root of roots()) {
    for (const sheet of [...Array.from(root.styleSheets), ...root.adoptedStyleSheets]) {
      if (replacements.has(sheet) || blocked.has(sheet) || (sheet.ownerNode as Element | null)?.hasAttribute?.("data-hexmix-ui")) continue;
      try {
        void sheet.cssRules;
        sheets.push(sheet);
      } catch {
        const replacement = sheet.href ? await replaceSheet(sheet) : null;
        if (replacement?.sheet) sheets.push(replacement.sheet);
        else if (sheet.href) blocked.set(sheet, new URL(sheet.href).origin);
      }
    }
  }
  return sheets;
}

/** Fetches a sheet directly when CORS allows, otherwise through the extension when the user allowed its site. */
async function fetchCSS(url: string): Promise<string | null> {
  try {
    const response = await fetch(url, { credentials: "omit" });
    if (response.ok) return await response.text();
  } catch { /* blocked by CORS */ }
  try {
    return (await globalThis.chrome?.runtime?.sendMessage({ type: "fetch-css", url })) ?? null;
  } catch {
    return null;
  }
}

async function replaceSheet(sheet: CSSStyleSheet) {
  const base = sheet.href!;
  const text = await fetchCSS(base);
  if (text === null) return null;
  const css = text.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (match, quote, url) =>
    /^(data:|#)/.test(url) ? match : `url(${quote}${new URL(url, base).href}${quote})`);
  const style = Object.assign(document.createElement("style"), { textContent: css });
  style.dataset.hexmixSheet = "";
  if (sheet.media.mediaText) style.media = sheet.media.mediaText;
  (sheet.ownerNode as Element | null)?.after(style);
  sheet.disabled = true;
  replacements.set(sheet, style);
  return style;
}

/** The element a node is drawn inside, crossing slots and shadow boundaries. */
function visualParent(node: Element): Element | null {
  return node.assignedSlot ?? node.parentElement ?? ((node.getRootNode() as ShadowRoot).host || null);
}

/** Whether one element draws another inside it, counting what web components draw from their shadow roots. */
function holds(outer: Element, inner: Element) {
  for (let node: Element | null = inner; node; node = visualParent(node)) if (node === outer) return true;
  return false;
}

/**
 * The color text is drawn on. A linear gradient counts as its color at the given point, such as
 * the middle of the text; other gradients count as the average of their colors. Both are over the
 * background color. A picture filling the box makes the surface unknown (null).
 */
/**
 * The picture a box's background fills it with, like a hero photo, if it has one. A picture fitted
 * inside the box with contain, like an error page's illustration, fills it too.
 */
function coverURL(style: CSSStyleDeclaration) {
  if (!/url\(|image-set\(|element\(/.test(style.backgroundImage) || !/cover|contain|100%/.test(style.backgroundSize)) return null;
  return style.backgroundImage.match(/url\("?([^")]+)"?\)/)?.[1] ?? "";
}

/** The one picture a box's background covers it with, repeated like a texture or drawn once as large as the box, if that's all it draws. */
function filledURL(style: CSSStyleDeclaration, node: Element) {
  const url = style.backgroundImage.match(/^url\("([^"]+)"\)(?:, none)*$/)?.[1] ?? null;
  return url && (style.backgroundRepeat.startsWith("repeat") && !/repeat-/.test(style.backgroundRepeat) || images.covers(url, style, node.getBoundingClientRect())) ? url : null;
}

/** Whether every background layer is sized to cover only a thin strip of its box. */
function strip(style: CSSStyleDeclaration, box: DOMRect) {
  // A size worked out from others, like max(84px, 100%), is a strip only when each of them is one.
  const thin = (part: string, length: number): boolean => (/^(max|min|clamp)\(/.test(part) ? splitLayers(part.replace(/^\w+\(|\)$/g, "")).every((inner) => thin(inner.trim(), length)) : part.endsWith("%") ? parseFloat(part) < 50 : part.endsWith("px") ? parseFloat(part) < length / 2 : false);
  return splitLayers(style.backgroundSize).every((layer) => {
    const [width, height = "auto"] = layer.trim().split(/\s+(?![^(]*\))/);
    return thin(width, box.width) || thin(height, box.height);
  });
}

/** What an element's text is drawn on: the nearest box with a color, seen through any see-through ones over it. With `listed`, those go there instead, from the top down. */
function effectiveBackground(el: Element | null, at?: { x: number; y: number }, own?: CSSStyleDeclaration, slope?: Slope, listed?: RGBA[]): RGBA | null {
  const tints = listed ?? [];
  let found = colorBelow(el, tints, at, own, slope);
  // On a picture, a panel that is more solid than not is what the text is on.
  const panel = found ? -1 : tints.findIndex((tint) => tint.a > 0.5);
  if (panel >= 0) { found = { ...tints[panel], a: 1 }; tints.length = panel; }
  return found && !listed ? tinted(found, tints) : found;
}

/** A surface's color under see-through ones, listed from the top down. */
const tinted = (surface: RGBA, tints: RGBA[]) => tints.reduceRight((below, tint) => over(tint, below), surface);

/** Whether a box's background only shows inside its letters, as in gradient text. It's part of the text then, not what the text is on. */
const lettered = (style: CSSStyleDeclaration) => /^text(, text)*$/.test(style.backgroundClip);

function colorBelow(el: Element | null, tints: RGBA[], at?: { x: number; y: number }, own?: CSSStyleDeclaration, slope?: Slope): RGBA | null {
  let fade = 1;
  const { bare } = remembered();
  const averaged = (url: string) => { const both = slope && images.surfaceIn(url); if (both) slope!.on = both.before; };
  for (let node = el; node; node = visualParent(node)) {
    // Text fades with the boxes between it and what it's on.
    if (slope) slope.fade = fade;
    const fill = layerFill(node, at);
    if (fill) {
      if (slope && at) for (const end of textEnds(el!)) { const color = layerFill(node, end); if (color) slope.ends.push(color); }
      return fill;
    }
    const wash = originals.get(node)?.wash, empty = wash ? undefined : bare.get(node);
    if (empty !== undefined) { fade *= empty; continue; }
    const style = node === el && own ? own : getComputedStyle(node);
    const base = parseColor(style.backgroundColor), opacity = parseFloat(style.opacity);
    fade *= opacity;
    if (!wash && style.backgroundImage === "none" && !base?.a) bare.set(node, opacity);
    if (lettered(style)) continue;
    if (wash && slope) slope.textured = true;
    if (wash) { const look = getComputedStyle(node, wash), color = parseColor(look.backgroundColor); if (color) tints.push({ ...color, a: color.a * parseFloat(look.opacity) }); }
    if (style.backgroundImage !== "none") {
      if (/url\(|image-set\(|element\(/.test(style.backgroundImage)) {
        // A picture filling the box, like a hero photo, is the surface. A smaller one, like an
        // icon or a texture, sits on the background color or on whatever is behind the box.
        const url = coverURL(style);
        if (url !== null && !(url && images.isBroken(url))) {
          const average = url ? images.averageOf(url) : null;
          // A recolored picture's own average color stands in for it, unless it barely covers the box, like a thin grid.
          if (slope && average) { slope.textured = true; averaged(url); }
          if (!average || average.a >= 0.5) return average && { ...average, a: 1 };
        }
        // So does that of a solid one that fills the box some other way.
        const filled = url === null ? filledURL(style, node) : null, color = filled && images.averageOf(filled);
        if (slope && color) { slope.textured = true; averaged(filled!); }
        if (color && color.a >= 0.98) return { ...color, a: 1 };
        if (base && base.a > 0.5) return base;
        continue;
      }
      // A gradient sized to a thin strip, like an underline drawn as a background, isn't what text is on.
      if (strip(style, node.getBoundingClientRect())) {
        if (base && base.a > 0.5) return base;
        continue;
      }
      const stops: RGBA[] = [];
      visit(style.backgroundImage, "x", (c) => (stops.push(c), null));
      const under = base && base.a > 0.5 ? base : stops.some((c) => c.a > 0.5) ? effectiveBackground(visualParent(node), at) : null;
      const box = at && under ? node.getBoundingClientRect() : null, there = box && gradientAt(style, box, at!);
      if (there) {
        if (slope) {
          slope.box = node;
          for (const end of textEnds(el!)) { const color = gradientAt(style, box, end); if (color) slope.ends.push(over(color, under!)); }
        }
        return over(there, under!);
      }
      if (stops.length && under) {
        // Each layer's average color covers the one below it; the first is on top.
        return splitLayers(style.backgroundImage).reduceRight((below: RGBA, layer) => {
          const own: RGBA[] = [];
          visit(layer, "x", (c) => (own.push(c), null));
          if (!own.length) return below;
          const average = (ch: "r" | "g" | "b") => own.reduce((sum, c) => sum + below[ch] + (c[ch] - below[ch]) * c.a, 0) / own.length;
          return { r: average("r"), g: average("g"), b: average("b"), a: 1 };
        }, { ...under, a: 1 });
      }
      if (base && base.a > 0.5) return base;
      continue;
    }
    if (base && base.a > 0.99) return base;
    if (base && base.a > 0) tints.push(base);
  }
  return canvasNow();
}

/** A gradient some text is on, or a glow under it: the box that draws it, and its colors at the ends of the text. And how much the text is faded on what it's on. */
type Slope = {
  /** Whether the text is on a picture's average color, which its details are lighter and darker than. */
  textured?: boolean;
  /** Whether a photo shows through what the text is on. */
  photo?: boolean;
  /** Whether its surfaces were worked out from a photo's own pixels. */
  glass?: boolean;
  /** The colors of a blurred picture along the text. */
  hues?: RGBA[];
  /** The box a see-through photo under the text fills. */
  back?: Element;
  /** Whether what the text is on covers only a part of it, so moving its colors wouldn't help the rest. */
  part?: boolean;
  box: Element | null; ends: RGBA[]; fade: number; on?: RGBA };

/** The middle of each side of an element's text. */
function textEnds(el: Element) {
  const range = document.createRange();
  range.selectNodeContents(el);
  const { left, top, right, bottom, width, height } = range.getBoundingClientRect(), x = left + width / 2, y = top + height / 2;
  // The letters stop short of the top and bottom of their line, where a gradient can draw an underline.
  const lead = Math.min(4, height * 0.12);
  return [{ x: left, y }, { x: right, y }, { x, y: top + lead }, { x, y: bottom - lead }];
}

/** The center and radii of a radial gradient in a box, from what comes before its colors, or null when it can't be worked out. */
function radialShape(value: string, w: number, h: number) {
  const size = (part: string, whole: number) => (part.endsWith("%") ? (parseFloat(part) / 100) * whole : /^-?[\d.]+px$/.test(part) ? parseFloat(part) : NaN);
  const [form, place = "50% 50%"] = value.split(/\s*\bat\s+/);
  const sides: Record<string, string> = { left: "0%", top: "0%", center: "50%", right: "100%", bottom: "100%" };
  const spot = place.split(/\s+/).map((part) => sides[part] ?? part);
  const x = size(spot[0], w), y = size(spot[1] ?? "50%", h);
  const sizes = form.split(/\s+/).filter((part) => /^-?[\d.]/.test(part)), circle = /circle/.test(form) || sizes.length === 1;
  const near = /closest/.test(form), pick = near ? Math.min : Math.max;
  const sx = pick(Math.abs(x), Math.abs(w - x)), sy = pick(Math.abs(y), Math.abs(h - y));
  let rx = sx, ry = sy;
  if (sizes.length) [rx, ry] = [size(sizes[0], w), size(sizes[1] ?? sizes[0], h)];
  // Out to a corner, an ellipse keeps the proportions it has out to the sides.
  else if (!/side/.test(form)) [rx, ry] = circle ? [Math.hypot(sx, sy), Math.hypot(sx, sy)] : [sx * Math.SQRT2, sy * Math.SQRT2];
  else if (circle) rx = ry = pick(sx, sy);
  return [x, y, rx, ry].every(Number.isFinite) && rx > 0 && ry > 0 ? { x, y, rx, ry } : null;
}

/**
 * The color of a box's linear and radial gradients at a point on the screen, or null when the background is
 * anything else: a sized or repeating gradient, or one the color can't be read from.
 */
function gradientAt(style: CSSStyleDeclaration, box: DOMRect, at: { x: number; y: number }): RGBA | null {
  const layers = splitLayers(style.backgroundImage), sizes = splitLayers(style.backgroundSize);
  let seen: RGBA | null = null;
  // The first layer is on top.
  for (const [i, layer] of layers.entries()) {
    if (layer.trim() === "none") continue;
    const below = gradientLayerAt(layer.trim(), sizes[i % sizes.length].trim(), style, box, at);
    if (!below) return null;
    if (!seen) { seen = below; continue; }
    const top: RGBA = seen, a = top.a + below.a * (1 - top.a), blend = (ch: "r" | "g" | "b") => (top[ch] * top.a + below[ch] * below.a * (1 - top.a)) / a;
    if (a) seen = { r: blend("r"), g: blend("g"), b: blend("b"), a };
  }
  return seen;
}

function gradientLayerAt(image: string, size: string, style: CSSStyleDeclaration, box: DOMRect, at: { x: number; y: number }): RGBA | null {
  const [, kind, inner] = image.match(/^(linear|radial|conic)-gradient\((.*)\)$/) ?? [];
  // A gradient has no size of its own, so covering or fitting the box fills it like the default.
  if (!inner || !/^(auto( auto)?|cover|contain|100%( 100%)?)$/.test(size) || style.backgroundAttachment === "fixed") return null;
  const args: string[] = [];
  let depth = 0, start = 0;
  for (let i = 0; i < inner.length; i++) {
    if (inner[i] === "(") depth++;
    else if (inner[i] === ")") depth--;
    else if (inner[i] === "," && depth === 0) { args.push(inner.slice(start, i).trim()); start = i + 1; }
  }
  args.push(inner.slice(start).trim());
  const w = box.width, h = box.height, first = args[0];
  // How far along the gradient the point is, and the gradient's length in pixels.
  let t = 0, length = 0;
  if (kind === "radial") {
    const shaped = /^(circle|ellipse|closest|farthest|at |-?[\d.]+(px|%))/.test(first), shape = radialShape(shaped ? first : "", w, h);
    if (!shape) return null;
    if (shaped) args.shift();
    length = shape.rx;
    t = Math.hypot((at.x - box.left - shape.x) / shape.rx, (at.y - box.top - shape.y) / shape.ry);
  } else if (kind === "conic") {
    const from = first.match(/^from (-?[\d.]+)deg/), place = first.match(/(?:^|\s)at (-?[\d.]+)% (-?[\d.]+)%$/);
    if (/^from |^at /.test(first)) { if (!from && !place) return null; args.shift(); }
    // Its colors go around a point, clockwise from the top.
    const cx = box.left + w * (place ? +place[1] / 100 : 0.5), cy = box.top + h * (place ? +place[2] / 100 : 0.5);
    const turn = Math.atan2(at.x - cx, cy - at.y) / (2 * Math.PI) - (from ? +from[1] / 360 : 0);
    length = 1;
    t = turn - Math.floor(turn);
  } else {
    // The direction, as a unit vector on the screen; the default runs top to bottom.
    let dx = 0, dy = 1;
    const angle = first.match(/^(-?[\d.]+)(deg|turn|rad|grad)$/);
    if (angle) {
      const turns = { deg: 1 / 360, turn: 1, rad: 1 / (2 * Math.PI), grad: 1 / 400 }[angle[2] as "deg"] * parseFloat(angle[1]);
      dx = Math.sin(turns * 2 * Math.PI); dy = -Math.cos(turns * 2 * Math.PI);
      args.shift();
    } else if (first.startsWith("to ")) {
      const sx = /right/.test(first) ? 1 : /left/.test(first) ? -1 : 0, sy = /bottom/.test(first) ? 1 : /top/.test(first) ? -1 : 0;
      // Toward a corner, the gradient runs at right angles to the other diagonal.
      [dx, dy] = sx && sy ? [sx * h, sy * w] : [sx, sy];
      const n = Math.hypot(dx, dy) || 1;
      dx /= n; dy /= n;
      args.shift();
    }
    length = Math.abs(w * dx) + Math.abs(h * dy);
    t = ((at.x - (box.left + w / 2)) * dx + (at.y - (box.top + h / 2)) * dy) / length + 0.5;
  }
  if (!length) return null;
  // Stops, each with a color and up to two positions along the line, as fractions.
  const stops: { color: RGBA; pos: number | null }[] = [];
  for (const arg of args) {
    const color = arg.match(/^([a-z-]+\([^)]*\)|#[\da-f]+|[a-z]+)\s*(.*)$/i);
    const parsed = color && parseColor(color[1]);
    if (!parsed) return null;
    // A position can be a percentage moved by pixels, like an underline's calc(100% - 2px).
    const positions = (color![2].match(/calc\([^)]*\)|\S+/g) ?? []).map((p) => {
      const calc = p.match(/^calc\(\s*(-?[\d.]+)%\s*([+-])\s*([\d.]+)px\s*\)$/);
      if (calc) return parseFloat(calc[1]) / 100 + (calc[2] === "-" ? -1 : 1) * parseFloat(calc[3]) / length;
      return p.endsWith("%") ? parseFloat(p) / 100 : kind === "conic" ? (p.endsWith("deg") ? parseFloat(p) / 360 : NaN) : p.endsWith("px") ? parseFloat(p) / length : NaN;
    });
    if (positions.some(Number.isNaN)) return null;
    if (!positions.length) stops.push({ color: parsed, pos: null });
    for (const pos of positions) stops.push({ color: parsed, pos });
  }
  if (stops.length < 2) return null;
  // Stops without a position spread out evenly between their neighbors, and none comes before one earlier.
  stops[0].pos ??= 0;
  stops[stops.length - 1].pos ??= 1;
  for (let i = 1; i < stops.length; i++) {
    if (stops[i].pos === null) {
      let j = i;
      while (stops[j].pos === null) j++;
      const from = stops[i - 1].pos!, to = stops[j].pos!;
      for (let k = i; k < j; k++) stops[k].pos = from + ((to - from) * (k - i + 1)) / (j - i + 1);
    }
    stops[i].pos = Math.max(stops[i].pos!, stops[i - 1].pos!);
  }
  const after = stops.findIndex((stop) => stop.pos! >= t);
  if (after <= 0) return stops[after === 0 ? 0 : stops.length - 1].color;
  const a = stops[after - 1], b = stops[after];
  const f = b.pos! === a.pos! ? 1 : (t - a.pos!) / (b.pos! - a.pos!);
  // As browsers blend them: in sRGB, and by how solid each color is, so one that can't be seen gives no tint.
  const from = a.color.a * (1 - f), to = b.color.a * f, alpha = from + to;
  const blend = (ch: "r" | "g" | "b") => (alpha ? (a.color[ch] * from + b.color[ch] * to) / alpha : a.color[ch]);
  return { r: blend("r"), g: blend("g"), b: blend("b"), a: alpha };
}

/** The color of the page behind everything when the page sets none. */
function canvasNow() {
  const scheme = getComputedStyle(document.documentElement).colorScheme;
  return parseColor(scheme.includes("dark") && !scheme.includes("light") ? "#121212" : "#ffffff");
}

/**
 * The text an element draws in its own color. Text put into a component's slot is drawn in the
 * slot's color, from inside the component, so it counts for the slot and not for the element.
 * So does text its ::before and ::after boxes draw, like an icon font's glyph, and a field's own, even before anything is typed in it.
 */
const textOf = (el: Element) => {
  if (writable(el)) return el.value.trim() || "x";
  const nodes = el instanceof HTMLSlotElement ? el.assignedNodes({ flatten: true }) : Array.from(el.childNodes).filter((node) => !(node as Text).assignedSlot);
  const own = nodes.filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent!.trim()).join(" ").trim();
  return own || generatedText(el);
};

const generatedText = (el: Element) => once(remembered().words, el, readGenerated);

function readGenerated(el: Element) {
  if (!(el instanceof HTMLElement)) return "";
  let text = "";
  for (const layer of ["::before", "::after"] as const) {
    const quoted = contentOf(el, layer).match(/^"((?:[^"\\]|\\.)*)"$/)?.[1].trim();
    if (!quoted) continue;
    const style = getComputedStyle(el, layer);
    if (style.display === "none" || style.visibility === "hidden") continue;
    text += " " + quoted;
  }
  return text.trim();
}
/** A field or button whose text is its value. */
const writable = (el: Element): el is HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement =>
  el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || (el instanceof HTMLInputElement && !/^(hidden|checkbox|radio|range|color|file|image)$/.test(el.type));
const hasText = (el: Element) => {
  if (writable(el)) return true;
  if (el instanceof HTMLSlotElement) return !!textOf(el);
  for (let node = el.firstChild; node; node = node.nextSibling) {
    if (node.nodeType === Node.TEXT_NODE && /\S/.test((node as Text).data) && !(node as Text).assignedSlot) return true;
  }
  return !!generatedText(el);
};

const shaping = (el: Element) => el instanceof SVGElement && !!el.closest("mask, clipPath");

function pageElements(): Element[] {
  const elements: Element[] = [];
  const walk = (root: Root) => {
    const outside = new Set(root.querySelectorAll("head, head *, [data-hexmix-ui], [data-hexmix-ui] *"));
    for (const el of Array.from(root.querySelectorAll("*"))) {
      if (outside.has(el)) continue;
      elements.push(el);
      const shadow = shadowOf(el);
      if (shadow) walk(shadow);
    }
  };
  walk(document);
  return elements;
}

/** Measures pictures again where they are now: a carousel slides its photos after the page is first read. */
function placePictures() {
  const place = ({ el, blur }: Placed): Placed => {
    const rect = el.getBoundingClientRect();
    return { el, blur, left: rect.left + scrollX, top: rect.top + scrollY, right: rect.right + scrollX, bottom: rect.bottom + scrollY };
  };
  [pictures, glows, slabs, grains, hazes] = [pictures, glows, slabs, grains, hazes].map((list) => list.filter((p) => p.el.isConnected).map(place));
}

async function scan() {
  stats = new Map();
  originals = new WeakMap();
  filters = new Map();
  dimmed.clear();
  frosted.clear();
  masked.clear();
  pictures = [];
  glows = [];
  fadeBoxes = [];
  grains = [];
  hazes = [];
  fadesFor = null;
  slabs = [];
  const sheets = await readableSheets();
  rgbVariables = new Set();
  const styles: CSSStyleDeclaration[] = [];
  for (const sheet of sheets) walkRules(sheet.cssRules, (style) => styles.push(style));
  for (const style of styles) for (const use of style.cssText.matchAll(/rgba?\(\s*var\(\s*(--[\w-]+)/g)) rgbVariables.add(use[1]);
  for (const style of styles) eachDeclaration(style, (prop, value) => { visit(value, prop, (color) => (record(color, 1), null)); });
  const html = getComputedStyle(document.documentElement), body = document.body && getComputedStyle(document.body);
  const scheme = html.colorScheme;
  originalDark = scheme.includes("dark") && (!scheme.includes("light") || matchMedia("(prefers-color-scheme: dark)").matches);
  canvas = !parseColor(html.backgroundColor)?.a && !parseColor(body?.backgroundColor ?? "")?.a ? canvasNow() : null;
  // A page a dialog holds in place fixes its body, so the document scrolls no further than the
  // window; the body's own content still shows how large the page is.
  const pageArea = document.documentElement.scrollWidth * Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0);
  if (canvas) record(canvas, pageArea);
  const opaque = (color: RGBA | null) => (color && color.a > 0.5 ? color : null);
  surface = canvas ?? opaque(parseColor(body?.backgroundColor ?? "")) ?? opaque(parseColor(html.backgroundColor));
  passContent = { "::before": new Map(), "::after": new Map() };
  try { for (const el of pageElements().slice(0, elementLimit)) {
    const style = getComputedStyle(el);
    const colors: Record<string, string> = {};
    for (const prop of el instanceof SVGElement ? elementProps : boxProps) colors[prop] = style.getPropertyValue(prop);
    const original: Original = { colors };
    for (const layer of ["::before", "::after"] as const) {
      if (contentOf(el, layer) === "none") continue;
      const look = getComputedStyle(el, layer), shade = tint(look), fill = look.display === "none" ? null : parseColor(look.backgroundColor);
      if (shade) (original.layers ??= {})[layer] = shade;
      if (shade && shade.image.includes("gradient(")) fadeBoxes.push({ el, layer, image: shade.image });
      if (look.display !== "none" && look.backgroundImage.includes("url(")) (original.pictures ??= {})[layer] = look.backgroundImage;
      if (look.display !== "none" && look.boxShadow !== "none" && splitLayers(look.boxShadow).some((layer) => darkens(layer))) (original.shadows ??= {})[layer] = look.boxShadow;
      const painted = !!fill && fill.a < 0.99 && look.display !== "none" && paintsSolid(look.backgroundImage);
      const fills = look.position === "absolute" && fillsBox(look, el as HTMLElement);
      if (fill && fill.a > 0 && parseFloat(look.opacity) < 0.5 && fills) original.wash = layer;
      if (layer === "::after" && original.behind && fills && fill && fill.a > 0 && parseInt(look.zIndex) < 0) original.glaze = true;
      if (!fill || (fill.a < 0.99 && !painted)) continue;
      if (!painted) (original.fills ??= {})[layer] = fill;
      if (parseFloat(look.opacity) >= 0.5 && fills) original.behind = layer;
    }
    const parent = visualParent(el);
    if (parent && originals.get(parent)?.inDark) original.inDark = true;
    originals.set(el, original);
    if (style.filter !== "none" && colorFilter.test(style.filter)) filters.set(el, style.filter);
    // Blended by lightness alone, a box shows as gray as with a filter.
    else if (style.mixBlendMode === "luminosity") filters.set(el, "grayscale(1)");
    if (+style.opacity < 0.95 && +style.opacity > 0.1) dimmed.add(el);
    if (/^linear-gradient\(/.test(style.maskImage)) masked.add(el);
    if (style.backdropFilter !== "none" && style.backdropFilter.includes("blur(")) frosted.add(el);
    // Hidden elements keep their originals for later but don't count toward the page's colors, and
    // neither do the shapes of masks and clip paths, which are never seen.
    if (style.display === "none" || style.visibility === "hidden" || shaping(el)) continue;
    const rect = el.getBoundingClientRect();
    const boost = el.matches(interactive) ? interactiveWeight : 1;
    const area = rect.width * rect.height;
    if (area && (el.matches(pictureSelector) || coverURL(style) !== null)) {
      pictures.push({ el, left: rect.left + scrollX, top: rect.top + scrollY, right: rect.right + scrollX, bottom: rect.bottom + scrollY });
    }
    if (area && style.mixBlendMode === "overlay" && style.backgroundImage.includes("url(")) grains.push({ el, left: rect.left + scrollX, top: rect.top + scrollY, right: rect.right + scrollX, bottom: rect.bottom + scrollY });
    const fill = parseColor(style.backgroundColor), blur = parseFloat(style.filter.match(/blur\(([\d.]+)px\)/)?.[1] ?? "0");
    if (area && fill && fill.a > 0.05 && blur >= 20 && !el.textContent?.trim()) hazes.push({ el, blur, left: rect.left + scrollX, top: rect.top + scrollY, right: rect.right + scrollX, bottom: rect.bottom + scrollY });
    if (area && fill && fill.a > 0.5 && style.pointerEvents === "none" && /^(absolute|fixed)$/.test(style.position)) {
      slabs.push({ el, left: rect.left + scrollX, top: rect.top + scrollY, right: rect.right + scrollX, bottom: rect.bottom + scrollY });
    }
    // The dark layer behind a dialog covers the page, but isn't what the page is drawn on.
    const dims = backdrop(el, fill);
    record(fill, dims ? 1 : area * boost);
    // A box fills like a panel when it's large, or wide and tall enough to hold a line of text with
    // room around it, like a pale callout across an article, or when it's a block as wide as a
    // sidebar row, like a selected item in a menu. Tags and highlights sit in a line of text.
    const panelSized = (Math.min(rect.width, rect.height) >= 100 && area >= 40000) || (rect.width >= 400 && rect.height >= 48) ||
      (!style.display.startsWith("inline") && rect.width >= 160 && rect.height >= 24);
    if (fill && fill.a > 0.5 && panelSized) stats.get(hex(fill))!.panel = true;
    // A bar, footer or code block with a dark fill of its own; a light one inside it is light again.
    if (fill && fill.a >= 0.99 && (area >= 40000 || (rect.width >= 400 && rect.height >= 40)) && !el.closest(interactive)) original.inDark = isDarkFill(fill) || (!!original.inDark && isDimFill(fill));
    if (fill && fill.a > 0 && stats.has(hex(fill))) stats.get(hex(fill))!.filled = true;
    // Elements come in document order, so the innermost wrapper covering most of the page wins.
    if (area >= pageArea * 0.6 && !dims && opaque(fill)) surface = fill;
    if (style.backgroundImage !== "none") {
      const stops: RGBA[] = [];
      visit(style.backgroundImage, "x", (color) => (stops.push(color), null));
      if (stops.length && !style.backgroundImage.includes("url(")) fadeBoxes.push({ el, layer: null, image: style.backgroundImage });
      if (area && /^(absolute|fixed)$/.test(style.position) && (!el.childElementCount || onlyCanvas(el)) && !textOf(el) && /^(linear|radial)-gradient/.test(style.backgroundImage)) {
        glows.push({ el, left: rect.left + scrollX, top: rect.top + scrollY, right: rect.right + scrollX, bottom: rect.bottom + scrollY });
      }
      for (const stop of stops) record(stop, (area * gradientWeight) / stops.length);
    }
    if (parseFloat(style.borderTopWidth) > 0) {
      const edge = parseColor(style.borderTopColor);
      record(edge, (rect.width + rect.height) * 2 * parseFloat(style.borderTopWidth));
      if (edge && stats.has(hex(edge))) stats.get(hex(edge))!.line = true;
    }
    if (el instanceof SVGElement) {
      record(parseColor(style.fill), area * 0.3);
      if (style.stroke !== "none") record(parseColor(style.stroke), area * 0.1);
    }
    const text = textOf(el);
    if (text) {
      const size = parseFloat(style.fontSize);
      const fg = parseColor(style.color), bg = effectiveBackground(el, { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }, style);
      // Text that takes no space, like a video player's popups inside a hidden panel, isn't seen. An
      // element shown only through its contents has no box of its own, but its text shows.
      if (area || style.display === "contents") record(fg, 0, text.length * size * size * (el.closest(interactive) ? interactiveWeight : 1));
      if (fg && bg) { original.textContrast = throughFilters(el, () => seenContrast(fg, bg)); original.on = hex(bg); }
      // Letters in a picture of an app, scaled down until their lines are thinner than a pixel, are drawn fainter than their color.
      if (el instanceof HTMLElement && el.offsetWidth && rect.width < el.offsetWidth * 0.9 && parseFloat(style.fontSize) * (rect.width / el.offsetWidth) < 9) original.tiny = true;
    }
    if (hasPlaceholder(el)) {
      const color = getComputedStyle(el, "::placeholder").color, fg = parseColor(color), bg = effectiveBackground(el);
      if (fg && bg) original.placeholder = { color, contrast: throughFilters(el, () => seenContrast(fg, bg)) };
    }
  } } finally { passContent = null; }
}

// ---------- Building the color model ----------

function buildModel() {
  const entries = [...stats!.values()];
  const neutral = (s: Stat) => isNeutral(toOklch(s.color));
  const heaviest = (list: Stat[], by: (s: Stat) => number) => list.reduce((best, s) => (by(s) > by(best) ? s : best), list[0]);
  const neutrals = entries.filter(neutral);
  const page = surface && stats!.get(hex(surface));
  // A page tinted a little, like a newspaper's salmon pink, is still the page's background, and so
  // is a very dark or very light one in any tint, like a deep purple page.
  const pageLike = (lch: OKLCH) => lch.c <= 0.07 || lch.l <= 0.3 || lch.l >= 0.9;
  const bg = (page && (neutral(page) || pageLike(toOklch(page.color))) ? page : null) ?? heaviest(neutrals.length ? neutrals : entries, (s) => s.area) ?? { color: parseColor("#ffffff")!, area: 0, text: 0 };
  // The page's text is what can be read on its background. White headlines on a light page's dark
  // sections can outweigh it, and the page's grays have no room between two colors that are alike.
  const texts = entries.filter((s) => s.text > 0 && s !== bg && Math.abs(toOklch(s.color).l - toOklch(bg.color).l) >= 0.3);
  const neutralTexts = texts.filter(neutral);
  const text = heaviest(neutralTexts.length ? neutralTexts : texts, (s) => s.text) ?? { color: parseColor(toOklch(bg.color).l > 0.5 ? "#000000" : "#ffffff")!, area: 0, text: 0 };

  const clusters: (Cluster & { weight: number })[] = [];
  // Vivid, heavily used colors lead their hue family; pale tints and dark shades follow them.
  const vividness = (s: Stat) => (s.area + s.text) * toOklch(s.color).c;
  // A tinted page's own color is the page, not a brand color.
  for (const stat of entries.filter((s) => !neutral(s) && s !== bg).sort((a, b) => vividness(b) - vividness(a))) {
    const lch = toOklch(stat.color);
    const cluster = clusters.find((c) => hueDistance(c.rep.h, lch.h) < hueTolerance);
    if (cluster) {
      cluster.members++;
      cluster.weight += vividness(stat);
      if (cluster.rep.l >= 0.85 && lch.l < 0.85) cluster.strong ??= lch;
    }
    else clusters.push({ rep: lch, members: 1, weight: vividness(stat), role: "primary" });
  }
  // The page's few strongest families each lead a role, so a page with one brand color uses one role
  // and the dock offers one swatch for it. The rest follow a lead instead of taking a role that would
  // change almost nothing on the page.
  clusters.sort((a, b) => b.weight - a.weight);
  const leads = clusters.filter((c, i) => i < brandRoles.length && c.weight >= clusters[0].weight * leadShare);
  leads.forEach((cluster, i) => { cluster.role = brandRoles[i]; cluster.lead = true; });
  for (const cluster of clusters) if (!cluster.lead) cluster.role = nearestCluster(leads, cluster.rep)!.role;

  // A picked brand color moves its hue family to the picked role. A lead takes its followers along and
  // trades places with the families that had the role; a follower leaves its lead for the role.
  for (const [key, role] of Object.entries(overrides)) {
    if (!brandRoles.includes(role)) continue;
    const lch = toOklch(parseColor(key)!);
    if (isNeutral(lch)) continue;
    const cluster = nearestCluster(clusters, lch);
    if (!cluster || cluster.role === role) continue;
    const from = cluster.role;
    const holders = clusters.filter((c) => c.role === role);
    if (cluster.lead) {
      const group = clusters.filter((c) => c.role === from);
      for (const c of holders) c.role = from;
      for (const c of group) c.role = role;
    } else {
      cluster.role = role;
      cluster.lead = !holders.length;
    }
  }

  const target = targetsOf(palette!);
  // Barely tinted colors covering a large part of the page, like a pale blue panel holding white cards,
  // or filling one large box, like a cookie banner floating over a long page.
  const total = entries.reduce((sum, s) => sum + s.area, 0);
  const large = new Set(entries.filter((s) => s.area >= total * 0.03 || s.panel).map((s) => hex(s.color)));
  // A pale tint drawn only as thin lines, like a pale blue border around an alert, is a line near the
  // page, as a gray border is, not a bright outline on a dark palette.
  const outline = (s: Stat) => s.line && !s.filled && !s.text;
  const panels = new Set(entries.filter((s) => { const lch = toOklch(s.color); return !neutral(s) && lch.l >= 0.85 && lch.c <= 0.07 && (large.has(hex(s.color)) || outline(s)); }).map((s) => hex(s.color)));
  model = { bg: toOklch(bg.color), bgKey: hex(bg.color), text: toOklch(text.color), clusters, target, panels, large };
  mapped.clear();
  inks.clear();
  mappedText.clear();
  produced.clear();
  nudged.clear();
  kept.clear();
}

/** The palette's colors, which are all of the model that depends on the palette. */
const targetsOf = (from: Palette) => Object.fromEntries(Object.entries(from).map(([role, value]) => [role, parseColor(value)!])) as Record<Role, RGBA>;

function nearestCluster(clusters: Cluster[], lch: OKLCH) {
  return clusters.reduce<Cluster | null>((best, c) => (!best || hueDistance(c.rep.h, lch.h) < hueDistance(best.rep.h, lch.h) ? c : best), null);
}

/** Keeps lighter and darker shades of a color lighter and darker after the remap. */
function shiftLightness(l: number, from: number, to: number) {
  return l >= from ? to + ((l - from) / (1 - from || 1)) * (1 - to) : (to * l) / (from || 1);
}

function mapColor(color: RGBA): RGBA {
  const key = hex(color);
  let next = mapped.get(key);
  if (!next) {
    const { bg, text, clusters, target } = model!;
    const lch = toOklch(color);
    const override = overrides[key];
    if (override) next = target[override];
    // The page's own background, even a tinted one, becomes the palette's.
    else if (key === model!.bgKey) next = target.background;
    // Shades of a tinted page, like a navy panel a little lighter than a navy page, are surfaces too.
    else if (shadeOfPage(lch)) next = grayFor(lch.l);
    else if (isNeutral(lch) || !clusters.length) {
      next = grayFor(lch.l);
    } else {
      next = toCluster(lch, nearestCluster(clusters, lch)!, model!.panels.has(key), model!.large.has(key));
    }
    mapped.set(key, next);
    produced.set(hex(next), key);
  }
  if (color.a <= 0 || color.a >= 0.3) return { ...next, a: color.a };
  const a = inkFor(color, next), { target } = model!;
  // A pale outline on a dark page can't be seen on a light palette however solid it gets; in the text's color it can.
  if (a >= 0.5 && !overrides[key] && contrast(hex(over({ ...next, a }, target.background)), hex(target.background)) < 1.2) return { ...target.text, a: inkFor(color, target.text) };
  return { ...next, a };
}

/** How dark a box's black shadows are right beside it, where a blurred one is at half strength. None on a palette light enough to show them. */
function shadeOf(shadows: string[]) {
  const { bg, target } = model!;
  if (bg.l < 0.5 || toOklch(target.background).l >= 0.5) return 0;
  let light = 1;
  for (const shadow of shadows) visit(shadow, "x", (color) => { light *= 1 - color.a / 2; return null; });
  return 1 - light;
}

/** The color of a ring that shows as well on a dark palette as shadows this dark did beside a box, or null when they barely did. */
function edgeFor(shade: number): string | null {
  const { bg, target } = model!, page = fromOklch(bg), goal = Math.min(faint, contrast(hex(over({ r: 0, g: 0, b: 0, a: shade }, page)), hex(page)) * 1.02);
  if (goal < 1.2) return null;
  let a = 0.02;
  while (a < 0.5 && contrast(hex(over({ ...target.text, a }, target.background)), hex(target.background)) < goal) a += 0.005;
  return format({ ...target.text, a });
}

/**
 * How much stronger a shadow must be to show on a light palette as it did on white. The same black at the
 * same strength darkens a tinted background less than white. A strong one shows anyway, and none shows on a dark palette.
 */
function shadowGain() {
  const { bg, target } = model!, page = hex(fromOklch(bg)), now = hex(target.background), shows = (a: number, on: string) => contrast(hex(over({ r: 0, g: 0, b: 0, a }, parseColor(on)!)), on);
  if (toOklch(target.background).l < 0.7 || toOklch(parseColor(page)!).l < 0.7) return 1;
  const goal = shows(0.1, page) * 1.04;
  let gain = 1;
  while (gain < 1.5 && shows(0.1 * gain, now) < goal) gain += 0.05;
  return gain;
}

/** Whether a shadow has no color to see. */
function clear(shadow: string) {
  let seen = false;
  visit(shadow, "x", (color) => { seen ||= color.a > 0; return null; });
  return !seen;
}

/**
 * How solid a see-through ink must be to show as well as it did. A card's outline in black at a tenth
 * is easy to see on white, but the palette's own text color at a tenth can be lost on its background.
 * `shade` is what a shadow added to it.
 */
function inkFor(before: RGBA, after: RGBA, shade = 0, least = 1.02) {
  const { bg, target } = model!, page = fromOklch(bg), key = `${hex(before)} ${before.a} ${hex(after)} ${shade} ${least}`;
  let a = inks.get(key);
  if (a === undefined) {
    a = before.a;
    const shows = (ink: RGBA, surface: RGBA) => contrast(hex(over(ink, surface)), hex(surface)), goal = Math.min(faint, contrast(hex(over(before, over({ r: 0, g: 0, b: 0, a: shade }, page))), hex(page)) * least);
    const { l, c } = toOklch(before);
    if (goal >= 1.03 && (l < 0.3 || c < 0.05) && !overrides[hex(before)]) while (a < 0.5 && shows({ ...after, a }, target.background) < goal) a += 0.005;
    inks.set(key, a);
  }
  return a;
}

/** A lighter card on a dark area is still part of it, with a faint tint or without. */
const isDimFill = (color: RGBA) => { const lch = toOklch(color); return lch.c < 0.05 && lch.l < 0.5; };
const isDarkFill = (color: RGBA) => { const lch = toOklch(color); return isNeutral(lch) && lch.l <= 0.4; };

/** An element the page added after it was read is where its nearest container from then is. */
function isInDark(el: Element) {
  for (let node: Element | null = el; node; node = visualParent(node)) {
    const original = originals.get(node);
    if (original) return !!original.inDark;
  }
  return false;
}

/**
 * How an element's colors are mapped. On a light page, dark is what stands out, so a dark palette
 * turns dark text light. A large dark area, like a black bar or footer, would become the brightest
 * thing on the page that way. It stays dark, and what's in it keeps its place between dark and light.
 */
function mapFor(el: Element): (color: RGBA) => RGBA {
  return isInDark(el) && staysDark() ? mapInDark : mapColor;
}

/** Whether large dark areas stay dark: on a light page with a dark palette. */
const staysDark = () => model!.bg.l > 0.5 && toOklch(model!.target.background).l < 0.5;

function mapInDark(color: RGBA): RGBA {
  const key = hex(color), lch = toOklch(color);
  // A dark shade with a faint tint, like an olive card on an olive section, is a shade of the area too.
  if (overrides[key] || !(isNeutral(lch) || (lch.c < 0.05 && lch.l < 0.5))) return mapColor(color);
  const { background, text } = model!.target;
  // Black goes a little deeper than the palette's background, far enough that the area still reads as its own.
  const deeper = (t: number) => mix(background, { r: 0, g: 0, b: 0, a: 1 }, t);
  let depth = 0.4 * (1 - lch.l / 0.3);
  if (lch.l <= 0.3) while (depth < 1 && contrast(hex(deeper(depth)), hex(background)) < 1.25) depth += 0.05;
  const next = lch.l <= 0.3 ? deeper(Math.min(1, depth)) : mix(background, text, (lch.l - 0.3) / 0.7);
  kept.set(hex(next), key);
  return { ...next, a: color.a };
}

/** Whether a color is a barely different shade of a tinted page's own color. */
function shadeOfPage(lch: OKLCH) {
  const { bg } = model!;
  return !isNeutral(bg) && lch.c <= Math.max(0.07, bg.c * 1.5) && Math.abs(lch.l - bg.l) <= 0.15 && hueDistance(lch.h, bg.h) < hueTolerance;
}

/**
 * Where a gray of this lightness goes: placed between the palette's background and text as it stood
 * between the page's. A gray near the page's background, like a card's thin outline, also keeps the
 * contrast it had with it, as the two palettes' steps in lightness aren't equally easy to see.
 */
function grayFor(l: number) {
  const { bg, text, target } = model!;
  const span = text.l - bg.l;
  // Past either end, a shade is that end's color with black or white in it, as far from the page's as
  // carrying on would take it. Carrying on would also make it more vivid, and mixing all the way leaves no color.
  const at = (t: number) => {
    const far = mix(target.background, target.text, t);
    if (t >= 0 && t <= 1) return far;
    const [end, other] = t > 1 ? [target.text, hex(target.background)] : [target.background, hex(target.text)], tip = toOklab(far).L < toOklab(end).L ? 0 : 255, goal = contrast(hex(far), other);
    let share = 0;
    while (share < 0.7 && contrast(hex(mix(end, { r: tip, g: tip, b: tip, a: 1 }, share)), other) < goal) share += 0.02;
    return mix(end, { r: tip, g: tip, b: tip, a: 1 }, share);
  };
  let t = Math.abs(span) < 0.05 ? 0 : Math.min(1.15, Math.max(-0.15, (l - bg.l) / span));
  if (t <= 0) return at(t);
  const gray = (l: number) => hex(fromOklch({ l, c: 0, h: 0 })), surface = hex(target.background);
  const goal = Math.min(faint, contrast(gray(l), gray(bg.l)) * 1.02);
  while (t < 1 && contrast(hex(at(t)), surface) < goal) t += 0.005;
  return at(t);
}

/** Whether a gradient on a light page runs from a color into the page's own, like a glow along a section's edge. */
function fadesToPage(value: string) {
  const { bg } = model!;
  let fades = false;
  if (bg.l >= 0.85 && !/url\(/i.test(value)) visit(value, "x", (color) => { const lch = toOklch(color); if (color.a === 1 && isNeutral(lch) && Math.abs(lch.l - bg.l) <= 0.05) fades = true; return null; });
  return fades;
}

/**
 * A tint in a gradient that fades into the page: as far from its family's color toward the palette's
 * background as it was toward the page's. Lighter tints alone would grow brighter on a dark palette,
 * and then turn dark all at once. Null for a color that isn't on the way to the page.
 */
function fadeColor(color: RGBA): RGBA | null {
  const { bg, clusters, target } = model!, lch = toOklch(color), key = hex(color);
  const cluster = overrides[key] || isNeutral(lch) ? null : nearestCluster(clusters, lch);
  if (!cluster || cluster.rep.l >= 0.85 || lch.l <= cluster.rep.l) return null;
  const next = mix(target[cluster.role], target.background, Math.min(1, (lch.l - cluster.rep.l) / (bg.l - cluster.rep.l)));
  if (!produced.has(hex(next))) produced.set(hex(next), key);
  return { ...next, a: color.a };
}

/** Moves a color into its hue family's palette role, keeping it as much lighter or darker and as much more or less vivid. */
function toCluster(lch: OKLCH, cluster: Cluster, panel = false, large = false) {
  const role = toOklch(model!.target[cluster.role]);
  // In a family led by a pale tint, like a large pale panel with only a thin stronger border, the pale
  // tints are tinted surfaces: they stay as close to the page as a gray would, with the role's hue,
  // instead of turning into the role's full color. The family's stronger colors, like a button's, still
  // take the role.
  // So is a large, barely tinted panel, like a pale blue one holding white cards on a page with a blue
  // brand color: led by the brand color it would come out a bright block on a dark palette.
  // But a family of only pale tints in small boxes, like a pale yellow tag or a search highlight, has
  // nothing stronger to stand behind: it stays a light tint behind its text on any palette, like its
  // sibling tags whose families are led by their text, instead of turning into a dark block.
  if (lch.l >= 0.85 && cluster.rep.l >= 0.85 && !cluster.strong && !large && !panel) return fromOklch({ l: lch.l, c: Math.min(lch.c, role.c), h: role.h });
  const pale = lch.l >= 0.85 && (cluster.rep.l >= 0.85 || panel);
  // Those stronger colors are measured against the strongest of them, so a button takes the role's
  // own color instead of one as much darker than it as the button is darker than the pale tint.
  const lead = !pale && cluster.rep.l >= 0.85 && cluster.strong ? cluster.strong : cluster.rep;
  return fromOklch({
    l: pale ? toOklch(grayFor(lch.l)).l : Math.min(1, Math.max(0, shiftLightness(lch.l, lead.l, role.l))),
    c: (pale ? Math.min(role.c, cluster.rep.c * 1.5) : role.c) * Math.min(1.5, Math.max(0.25, lch.c / (lead.c || 1))),
    h: role.h,
  });
}

/**
 * Palette colors for a picture's colors. On a page with no brand colors of its own, a picture's
 * vivid colors, like a logo's, still take the palette's brand colors instead of turning gray.
 */
function mapColors(colors: RGBA[], weights: number[], dark = false) {
  // In a dark area that stays dark, only the grays differ: a picture's black stays as dark as its box.
  const map = dark && staysDark() ? mapInDark : mapColor;
  if (model!.clusters.length) return colors.map(map);
  const local: Cluster[] = [];
  colors
    .map((color, i) => ({ lch: toOklch(color), weight: weights[i] * toOklch(color).c, key: hex(color) }))
    .filter((c) => !isNeutral(c.lch) && !overrides[c.key])
    .sort((a, b) => b.weight - a.weight)
    .forEach(({ lch }) => {
      const found = local.find((c) => hueDistance(c.rep.h, lch.h) < hueTolerance);
      if (found) found.members++;
      else local.push({ rep: lch, members: 1, role: brandRoles[local.length % brandRoles.length] });
    });
  const before = pictureRoles.size;
  for (const cluster of local) pictureRoles.add(cluster.role);
  if (pictureRoles.size > before) queueMicrotask(notify);
  return colors.map((color) => {
    const lch = toOklch(color);
    return isNeutral(lch) || !local.length || overrides[hex(color)] ? map(color) : { ...toCluster(lch, nearestCluster(local, lch)!, false, true), a: color.a };
  });
}

/** Brand roles that pictures took on a page with no brand colors of its own. */
const pictureRoles = new Set<Role>();

/**
 * The palette's brand roles that color something on this page. A role no family, pick or picture
 * uses changes nothing here, so the dock leaves its swatch out.
 */
function rolesInUse(): Role[] {
  if (!model) return [];
  const used = new Set<Role>(model.clusters.map((c) => c.role));
  for (const role of Object.values(overrides)) used.add(role);
  if (!model.clusters.length) for (const role of pictureRoles) used.add(role);
  // Toned photos take the palette's main brand color.
  if (images.photos()) used.add("primary");
  return brandRoles.filter((role) => used.has(role));
}

/** Identifies the current color mapping, so pictures recolored for it can be reused. */
function mappingKey() {
  if (!model || !palette) return "";
  const { bg, text, clusters } = model;
  const swatch = (c: OKLCH) => hex(fromOklch(c));
  return [Object.values(palette).join(","), swatch(bg), swatch(text), clusters.map((c) => `${c.role}:${swatch(c.rep)}`).join(","), Object.entries(overrides).sort().join(",")].join(";").replace(/\|/g, "");
}

/** The palette's darkest and lightest colors and its main brand color, for toning photos. */
function tones(): [RGBA, RGBA, RGBA] {
  const { target } = model!;
  const darkFirst = toOklab(target.background).L <= toOklab(target.text).L;
  return darkFirst ? [target.background, target.primary, target.text] : [target.text, target.primary, target.background];
}

const images = createImages({
  mapColors,
  surfaceOf: (el) => pictureSurface(el) ?? surfaceColors(el),
  pictureUnder(el, layer = false) {
    const picture = pictureUnder(el, layer);
    if (!picture) return coverUnder(el);
    // The pictures' places were read when the page was scanned; the page may have moved since.
    const box = el.getBoundingClientRect(), under = picture.getBoundingClientRect();
    const x = box.left + box.width / 2, y = box.top + box.height / 2;
    if (x < under.left || x > under.right || y < under.top || y > under.bottom) return null;
    if (picture instanceof HTMLVideoElement) return "video";
    const image = picture instanceof HTMLPictureElement ? picture.querySelector("img") : picture;
    if (image instanceof HTMLImageElement) return image.currentSrc || null;
    if (picture.matches(pictureSelector)) return null;
    const url = coverURL(getComputedStyle(picture));
    if (!url) return null;
    try { return new URL(images.originalOf(url), document.baseURI).href; } catch { return null; }
  },
  refresh: () => { if (applied) void rescan(); },
  value: (value, prop, map = mapColor) => withURLs(null, false, () => visit(value, prop, map)),
  style: (style, map = mapColor) => withURLs(null, false, () => eachDeclaration(style, (prop, value) => {
    const next = visit(value, prop, map);
    if (next !== value) style.setProperty(prop, next, style.getPropertyPriority(prop));
  })),
  key: mappingKey,
  tones,
  setInline,
  removeInline,
  layerRule,
  contentOf,
  blocked(origin) {
    if (imageBlocked.has(origin)) return;
    imageBlocked.add(origin);
    notify();
  },
  swapped(els) {
    void serial(async () => {
      if (!applied) return;
      const changed = new Set(els);
      withoutTransitions(() => {
        placePictures();
        // Only text on one of these pictures can need another color, and where it is tells most of it apart.
        const places = pictures.filter((p) => changed.has(p.el) || [...changed].some((c) => p.el.contains(c)));
        const onChanged = (el: Element) => { const box = el.getBoundingClientRect(), x = box.left + box.width / 2 + scrollX, y = box.top + box.height / 2 + scrollY; return places.some((p) => within(p, x, y)); };
        const calmed = [...changed].filter(calmBackdrop);
        // What was remembered about being on a picture was remembered before these were known.
        photos = new WeakMap();
        surfaces = new WeakMap();
        blends = new WeakMap();
        const clear = places.filter((p) => images.seeThrough(pictureIn(p.el)));
        for (const el of pageElements()) {
          // A layer kept for the picture under it, like a white fade over a drawing, follows a picture that is recolored after all.
          const original = originals.get(el);
          if (original && (ownInline.get(el)?.has("background-image") || ownInline.get(el)?.has("background-color")) && !lettered(getComputedStyle(el)) && scrim(el, original) && onRecolored(el)) {
            for (const prop of ["background-color", "background-image"]) setInline(el, prop, visit(original.colors[prop], prop, mapFor(el)));
          }
          if (!onChanged(el)) continue;
          // One that was recolored before its photo arrived gets its own colors back.
          if (original && (original.layers || original.colors["background-image"].includes("gradient(") || (parseColor(original.colors["background-color"])?.a ?? 0) % 1 > 0)) {
            keepScrim(el, original, getComputedStyle(el));
            keepLayerScrims(el, original, getComputedStyle(el));
          }
          // Anything on a photo's see-through part, an icon as well as text, isn't on the photo after all.
          if (clear.length && clear.some((p) => !holds(el, p.el) && !holds(p.el, el)) && !pictureUnder(el)) { fixElement(el); continue; }
          // What's on a backdrop that got fainter was fitted to it as it was.
          if (calmed.length && !calmed.includes(el)) {
            fixElement(el);
            if (el instanceof SVGSVGElement) el.querySelectorAll("*").forEach(fixElement);
            continue;
          }
          // Logos and icons on a recolored picture follow it, as text does.
          if (el instanceof HTMLImageElement && !changed.has(el) && onRecolored(el)) { images.replace(el); continue; }
          if (el instanceof SVGSVGElement && onRecolored(el)) { fixElement(el); el.querySelectorAll("*").forEach(fixElement); continue; }
          if (!hasText(el)) continue;
          const below = pictureUnder(el) ?? (dimmed.size ? throughFaded(el) : null);
          if (!below || !(changed.has(below) || [...changed].some((c) => below.contains(c)))) continue;
          // Text that kept its own color on what was taken for a photo starts again from the palette's.
          const own = original && images.drawable(pictureIn(below)) ? parseColor(original.colors.color) : null, now = own && parseColor(getComputedStyle(el).color);
          if (own && now && hex(now) === hex(own) && ownInline.get(el)?.has("color")) setInline(el, "color", format(mapFor(el)(own)));
          fixContrast(el, original?.textContrast);
        }
      });
    });
  },
  cssReady() {
    void serial(async () => {
      if (!applied) return;
      withoutTransitions(() => {
        for (const entry of cssPending.splice(0)) {
          urlPending = false;
          const next = withURLs(entry.base, true, () => visit(entry.value, entry.prop, mapColor));
          if (urlPending) cssPending.push(entry);
          if (next === entry.style.getPropertyValue(entry.prop)) continue;
          if (!ruleEdits.some((e) => e.style === entry.style && e.prop === entry.prop)) ruleEdits.push({ style: entry.style, prop: entry.prop, value: entry.value, priority: entry.priority });
          entry.style.setProperty(entry.prop, next, entry.priority);
          if (entry.prop.startsWith("--")) variableEdits.push({ selector: entry.selector ?? ":root", prop: entry.prop, value: next });
        }
        lately = null;
        const elements = [...cssPendingElements];
        cssPendingElements.clear();
        for (const el of elements) if (el.isConnected) fixElement(el);
        // Text drawn on a CSS picture is checked again on the recolored picture.
        const surfaces = new Map<Element, Element>(), made = new Map<Element, boolean>();
        const onMade = (surface: Element) => {
          if (!made.has(surface)) made.set(surface, urlsIn(getComputedStyle(surface).backgroundImage).split(" ").some((u) => images.isMade(u) || images.isBroken(u)));
          return made.get(surface)!;
        };
        const refilled = new Set<Element>(), faded = pageFades().length > 0;
        for (const el of pageElements()) {
          // A button or card on it was fitted before the picture's color was known.
          const around = visualParent(el);
          if (around && originals.has(el) && onMade(surfaceOf(around, surfaces))) {
            const was = getComputedStyle(el).backgroundColor;
            keepButton(el, originals.get(el), getComputedStyle(el));
            if (getComputedStyle(el).backgroundColor !== was) refilled.add(el);
          }
          if (!onMade(surfaceOf(el, surfaces)) && !refilled.has(surfaceOf(el, surfaces)) && !(faded && hasText(el) && fadesUnder(el).length)) continue;
          // So is a logo on it.
          images.refit(el);
          if (!hasText(el)) continue;
          // Text that kept its own color, as on a photo, takes the palette's now that the picture has.
          const original = originals.get(el), kept = parseColor(ownInline.get(el)?.get("color") ?? "");
          if (kept && original && hex(kept) === hex(parseColor(original.colors.color)!)) fixElement(el);
          else fixContrast(el, original?.textContrast);
        }
      });
    });
  },
});

function notify() {
  const now = status();
  for (const watcher of watchers) watcher(now);
}

/** Calls back whenever the page's status changes outside of an apply, such as when a picture turns out to be unreadable. */
function watch(fn: (status: Status) => void) {
  watchers.add(fn);
  return () => void watchers.delete(fn);
}

/** Whether photos, video and pictures that can't be recolored exactly are toned with the palette. Takes effect at the next apply. */
function setPhotos(on: boolean) {
  return serial(async () => {
    images.setPhotos(on);
    return status();
  });
}

// ---------- Writing the page ----------

const styleTest = /(?<!\\)\[style(?:\s*([~|^$*]?=)\s*("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\]\s]+)\s*([is])?\s*)?\]/g;

/**
 * Points a rule's questions about the style attribute at what the page itself wrote there. An element
 * that would answer differently because of the extension carries the numbers of those its own style meets.
 */
function rewriteSelector(rule: CSSStyleRule) {
  const selector = rule.selectorText;
  if (!selector?.includes("[style")) return;
  const next = selector.replace(styleTest, (test, op = "", quoted = "", flag = "") => {
    if (flag === "i") return test;
    if (!styleTests.has(test)) styleTests.set(test, { id: styleTests.size + 1, op, value: quoted.replace(/^(["'])(.*)\1$/s, "$2").replace(/\\(.)/gs, "$1") });
    return `:is(${test}:where(:not([${styleMark}])),[${styleMark}~="${styleTests.get(test)!.id}"])`;
  });
  if (next === selector) return;
  rule.selectorText = next;
  selectorEdits.push({ rule, selector });
}

/** The numbers of the page's questions about the style attribute that a text meets. */
function testsMet(text: string | null) {
  const met: number[] = [];
  if (text !== null) for (const { id, op, value } of styleTests.values()) {
    if (!op || (op === "=" ? text === value : value && (op === "*=" ? text.includes(value) : op === "^=" ? text.startsWith(value) : op === "$=" ? text.endsWith(value)
      : op === "~=" ? text.split(/\s+/).includes(value) : text === value || text.startsWith(`${value}-`)))) met.push(id);
  }
  return met.join(" ");
}

function unmark(el: Element) {
  if (el.hasAttribute(styleMark)) el.removeAttribute(styleMark);
}

/** Marks an element the extension wrote on, where the page's rules would otherwise see a different style. */
function markStyle(el: Element, page: string | null) {
  if (!styleTests.size) return;
  const met = testsMet(page);
  if (met !== testsMet(el.getAttribute("style"))) { if (el.getAttribute(styleMark) !== met) el.setAttribute(styleMark, met); }
  else unmark(el);
}

/** Rewrites every declaration not yet rewritten, including rules a page inserts later (CSS-in-JS). */
function rewriteSheet(sheet: CSSStyleSheet) {
  const base = sheet.href ?? document.baseURI, tests = styleTests.size;
  walkRules(sheet.cssRules, (style, rule) => {
    if (processed.has(style)) return;
    processed.add(style);
    rewriteSelector(rule as CSSStyleRule);
    eachDeclaration(style, (prop, value) => {
      urlPending = false;
      const priority = style.getPropertyPriority(prop);
      const wanted = !value.includes("url(") || ruleWanted(rule, sheet);
      if (!wanted) skippedURLs.push({ style, prop, value, priority, base, rule: rule as CSSStyleRule, sheet });
      const next = value.includes("url(") ? withURLs(base, wanted, () => visit(value, prop, mapColor)) : visit(value, prop, mapColor);
      if (urlPending) cssPending.push({ style, prop, value, priority, base, selector: (rule as CSSStyleRule).selectorText ?? null });
      if (next === value) return;
      ruleEdits.push({ style, prop, value, priority });
      style.setProperty(prop, next, priority);
      if (prop.startsWith("--")) variableEdits.push({ selector: (rule as CSSStyleRule).selectorText ?? ":root", prop, value: next });
    });
  });
  if (styleTests.size > tests) for (const [el, page] of inlineEdits) markStyle(el, page);
  const rules = sheet.cssRules;
  seenRules.set(sheet, { length: rules.length, first: rules[0], last: rules[rules.length - 1] });
}

/** Each sheet's rules when it was last rewritten: how many, and the first and last. */
let seenRules = new WeakMap<CSSStyleSheet, { length: number; first?: CSSRule; last?: CSSRule }>();

/**
 * Whether a sheet has rules that aren't rewritten yet. Scripts insert rules without changing any
 * element, so nothing announces them. The quick look notices rules added or removed; the thorough
 * one also finds rules swapped for as many others.
 */
function hasNewRules(sheet: CSSStyleSheet, thorough: boolean) {
  if (replacements.has(sheet) || blocked.has(sheet) || (sheet.ownerNode as Element | null)?.hasAttribute?.("data-hexmix-ui")) return false;
  const seen = seenRules.get(sheet);
  let rules: CSSRuleList;
  try { rules = sheet.cssRules; } catch {
    // Read once more, so it is fetched or listed as blocked.
    if (!seen) seenRules.set(sheet, { length: 0 });
    return !seen;
  }
  if (!seen || seen.length !== rules.length || seen.first !== rules[0] || seen.last !== rules[rules.length - 1]) return true;
  return thorough && anyUnread(rules);
}

/** Whether any rule in a list, or nested in it, isn't rewritten yet. */
function anyUnread(rules: CSSRuleList): boolean {
  for (let i = 0; i < rules.length; i++) {
    const rule = rules[i] as CSSStyleRule & { styleSheet?: CSSStyleSheet | null };
    if (rule.style instanceof CSSStyleDeclaration && !processed.has(rule.style)) return true;
    try {
      const inner = rule.styleSheet?.cssRules ?? rule.cssRules;
      if (inner?.length && anyUnread(inner)) return true;
    } catch { /* cross-origin import */ }
  }
  return false;
}

/** Takes the skipped rules that match the page now off the list. */
function takeWanted() {
  const wanted: typeof skippedURLs = [];
  for (let i = skippedURLs.length - 1; i >= 0; i--) {
    const entry = skippedURLs[i];
    wantedRules.delete(entry.rule);
    if (ruleWanted(entry.rule, entry.sheet)) wanted.push(...skippedURLs.splice(i, 1));
  }
  return wanted;
}

/** Reads the pictures of rules that were skipped and match now. */
function readWanted(entries: typeof skippedURLs) {
  for (const entry of entries) {
    urlPending = false;
    const next = withURLs(entry.base, true, () => visit(entry.value, entry.prop, mapColor));
    if (urlPending) cssPending.push({ ...entry, selector: entry.rule.selectorText });
    if (next === entry.style.getPropertyValue(entry.prop)) continue;
    if (!ruleEdits.some((e) => e.style === entry.style && e.prop === entry.prop)) ruleEdits.push({ style: entry.style, prop: entry.prop, value: entry.value, priority: entry.priority });
    entry.style.setProperty(entry.prop, next, entry.priority);
  }
}

/** Page-wide defaults the site leaves to the browser: native controls, selection and the canvas. */
/** Registered custom properties keep their initial colors in @property rules, which can't be edited. */
function propertyRules(sheets: CSSStyleSheet[]) {
  const rules: CSSPropertyRule[] = [];
  const collect = (list: CSSRuleList) => {
    for (const rule of Array.from(list)) {
      if (typeof CSSPropertyRule !== "undefined" && rule instanceof CSSPropertyRule && rule.initialValue) rules.push(rule);
      else if ("cssRules" in rule && rule.cssRules) collect(rule.cssRules as CSSRuleList);
    }
  };
  for (const sheet of sheets) collect(sheet.cssRules);
  return rules;
}

function propertyOverrides(rules: CSSPropertyRule[]) {
  return rules.flatMap((rule) => {
    const value = visit(rule.initialValue!, rule.name, mapColor);
    return value === rule.initialValue ? [] : `@property ${rule.name} { syntax: ${JSON.stringify(rule.syntax)}; inherits: ${rule.inherits}; initial-value: ${value}; }`;
  }).join("\n");
}

/** The browser bar color on phones and in installed web apps. */
function writeThemeColor() {
  const metas = Array.from(document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]'));
  if (!metas.length) {
    const meta = Object.assign(document.createElement("meta"), { name: "theme-color" });
    meta.dataset.hexmixUi = "";
    document.head.append(meta);
    themeMetas.set(meta, null);
    metas.push(meta);
  }
  for (const meta of metas) {
    if (!themeMetas.has(meta)) themeMetas.set(meta, meta.content);
    const original = parseColor(themeMetas.get(meta) ?? "");
    meta.content = hex(original ? mapColor(original) : model!.target.background);
  }
}

/**
 * A checkbox, slider or progress bar color that stands out from the page. Chrome draws an accent
 * that's light next to white with a dark track and dark empty boxes, so on a light palette a pale
 * brand color would turn those controls dark: it's darkened until it clearly isn't light.
 */
function accentFor(color: RGBA): RGBA {
  const page = model!.target.background;
  const dark = toOklch(page).l < 0.5;
  const against = dark ? hex(page) : "#ffffff";
  const goal = dark ? 3 : 4;
  let lch = toOklch(color);
  for (let i = 0; i < 50 && contrast(hex(fromOklch(lch)), against) < goal; i++) lch = { ...lch, l: Math.min(1, Math.max(0, lch.l + (dark ? 0.02 : -0.02))) };
  return fromOklch(lch, color.a);
}

function writeDefaults(registered: CSSPropertyRule[]) {
  const { target } = model!;
  const dark = toOklch(target.background).l < toOklch(target.text).l;
  // A page with no brand color of its own gets none from the browser's defaults either: they take the text color.
  const brand = rolesInUse().includes("primary") ? target.primary : mix(target.background, target.text, 0.6);
  const primary = hex(brand);
  const css = [
    `:root { color-scheme: ${dark ? "dark" : "light"} !important; }`,
    // Layered rules lose to the site's own, so they only fill gaps.
    `@layer hexmix-defaults {`,
    `  :root { accent-color: ${hex(accentFor(brand))}; }`,
    // The browser's own focus ring is blue whatever the page's colors are.
    `  :focus-visible { outline-color: ${hex(accentFor(brand))}; }`,
    `  ::selection { background-color: ${primary}; color: ${foregroundForSurface(palette!.text, primary)}; }`,
    canvas ? `  html { background-color: ${format(mapColor(canvas))}; }` : "",
    `}`,
    propertyOverrides(registered),
    stillRule,
  ].join("\n");
  defaults ??= Object.assign(document.createElement("style"), { textContent: "" });
  defaults.dataset.hexmixUi = "";
  defaults.textContent = css;
  if (!defaults.isConnected) document.head.append(defaults);
  writeThemeColor();
}

function setInline(el: Element, prop: string, value: string) {
  const style = (el as HTMLElement).style;
  if (!style) return;
  beforeWrite?.();
  forgetStyle(el, prop);
  if (!inlineEdits.has(el)) inlineEdits.set(el, el.getAttribute("style"));
  const page = pageDeclaration(el, prop);
  style.setProperty(prop, value, "important");
  const kept = style.getPropertyValue(prop), key = `${prop}:${kept}`;
  if (!wroteOver.has(key)) wroteOver.set(key, new Set());
  wroteOver.get(key)!.add(page);
  if (!ownInline.has(el)) ownInline.set(el, new Map());
  ownInline.get(el)!.set(prop, kept);
  written.set(el, el.getAttribute("style"));
  markStyle(el, inlineEdits.get(el) ?? null);
}

/** The page's own inline declaration of a property, as value and priority. */
function pageDeclaration(el: Element, prop: string) {
  if (!inlineEdits.get(el)) return "";
  const scratch = document.createElement("i");
  scratch.setAttribute("style", inlineEdits.get(el) ?? "");
  const value = scratch.style.getPropertyValue(prop);
  return value ? `${value}\n${scratch.style.getPropertyPriority(prop)}` : "";
}

/** Takes the extension's declarations off a copy of an element it changed, leaving the page's own. */
function unclone(el: Element) {
  const text = el.getAttribute("style");
  if (!inlineEdits.has(el)) unmark(el);
  // One that was there before the extension wrote anything isn't a copy: a declaration like one the extension wrote elsewhere is the page's own.
  if (inlineEdits.has(el) || originals.has(el) || !text?.includes("important")) return;
  const scratch = document.createElement("i");
  scratch.setAttribute("style", text);
  let found = false;
  for (const prop of Array.from(scratch.style)) {
    if (scratch.style.getPropertyPriority(prop) !== "important") continue;
    const under = wroteOver.get(`${prop}:${scratch.style.getPropertyValue(prop)}`);
    if (!under) continue;
    found = true;
    scratch.style.removeProperty(prop);
    // Two page values under one written value can't be told apart; the stylesheet's value then shows.
    const [only] = under.size === 1 ? under : [""];
    if (only) {
      const [value, priority] = only.split("\n");
      scratch.style.setProperty(prop, value, priority);
    }
  }
  if (!found) return;
  const page = scratch.style.length ? scratch.getAttribute("style") : null;
  lately = null;
  page === null ? el.removeAttribute("style") : el.setAttribute("style", page);
  written.set(el, page);
}

function removeInline(el: Element, prop: string) {
  const own = ownInline.get(el);
  const style = (el as HTMLElement).style;
  if (!own?.has(prop) || !style) return;
  forgetStyle(el, prop);
  own.delete(prop);
  style.removeProperty(prop);
  const scratch = document.createElement("i");
  scratch.setAttribute("style", inlineEdits.get(el) ?? "");
  const page = scratch.style.getPropertyValue(prop);
  if (page) style.setProperty(prop, page, scratch.style.getPropertyPriority(prop));
  written.set(el, el.getAttribute("style"));
  markStyle(el, inlineEdits.get(el) ?? null);
}

/** The color declarations of a style attribute, to tell a color change from, say, an animated transform. */
function colorDeclarations(styleText: string | null) {
  const scratch = document.createElement("i");
  scratch.setAttribute("style", styleText ?? "");
  return Array.from(scratch.style).filter((prop) => colorProperty.test(prop)).map((prop) => `${prop}:${scratch.style.getPropertyValue(prop)}`).sort().join(";");
}

/** Whether two style attributes set the same colors. Most pages that animate change only a transform or a size. */
function sameColors(a: string | null, b: string | null) {
  const quick = (text: string | null) => (text && /url\(|["'\\]|\/\*/.test(text) ? null : (text ?? "").split(";").map((part) => part.trim()).filter((part) => colorProperty.test(part)).join(";"));
  const first = quick(a);
  return (first !== null && first === quick(b)) || colorDeclarations(a) === colorDeclarations(b);
}

/** An element's style attribute without the extension's declarations. */
function withoutOwn(el: Element, own: Map<string, string>) {
  const scratch = document.createElement("i");
  scratch.setAttribute("style", el.getAttribute("style") ?? "");
  for (const [prop, value] of own) {
    if (scratch.style.getPropertyPriority(prop) === "important" && scratch.style.getPropertyValue(prop) === value) scratch.style.removeProperty(prop);
  }
  return scratch.style.length ? scratch.getAttribute("style") : null;
}

/**
 * The page changed an element's inline colors after they were recolored. Its new style becomes
 * the one to restore, and the element is recolored again from it.
 */
function restyle(el: Element) {
  const own = ownInline.get(el);
  // The color the box had: the one written over it, since the page may already have replaced it.
  const was = own?.get("background-color") ?? getComputedStyle(el).backgroundColor;
  if (own) {
    const pageStyle = withoutOwn(el, own);
    lately = null;
    pageStyle === null ? el.removeAttribute("style") : el.setAttribute("style", pageStyle);
    written.set(el, pageStyle);
    unmark(el);
    ownInline.delete(el);
    inlineEdits.delete(el);
  }
  originals.delete(el);
  fixElement(el);
  // Shapes and text inside were fitted to the box's old color; they're fitted again to its new one.
  const now = parseColor(getComputedStyle(el).backgroundColor), then = parseColor(was);
  if (now && then && hex(now) === hex(then)) return;
  surfaces = new WeakMap();
  photos = new WeakMap();
  blends = new WeakMap();
  for (const inner of Array.from(el.querySelectorAll("*")).slice(0, 400)) {
    if (inner instanceof SVGElement || hasText(inner)) fixElement(inner);
  }
}

/**
 * The page observer's attribute filter can't name xlink:href, so SVG pictures are watched one by
 * one for a page swapping the picture they show.
 */
let xlinkWatcher: MutationObserver | null = null;
let xlinkWatched = new WeakSet<Element>();
function watchXlink(el: Element) {
  if (!(el instanceof SVGElement) || !el.matches("image, use, feImage") || xlinkWatched.has(el)) return;
  xlinkWatcher ??= new MutationObserver((records) => {
    if (!applied) return;
    for (const r of records) if (r.attributeNamespace === "http://www.w3.org/1999/xlink" && r.attributeName === "href") images.changed(r.target as Element, "xlink:href");
  });
  xlinkWatched.add(el);
  xlinkWatcher.observe(el, { attributes: true });
}

function fixElement(el: Element) {
  watchXlink(el);
  unclone(el);
  urlPending = false;
  const filter = withURLs(document.baseURI, true, () => fixColors(el));
  if (urlPending) cssPendingElements.add(el);
  images.consider(el, filter, originals.get(el)?.colors["background-image"]);
}

/** Recolors an element, and gives back its filter, read before any write makes the browser work the style out again. */
function fixColors(el: Element): string | undefined {
  // Masks and clip paths shape other elements by their lightness, so they keep their colors.
  if (shaping(el)) return;
  const map = mapFor(el);
  const style = (el as HTMLElement).style;
  if (style?.length) eachDeclaration(style, (prop, value) => {
    // The extension's own declarations are already recolored.
    if (ownInline.get(el)?.get(prop) === value) return;
    const next = visit(value, prop, map);
    if (next !== value) setInline(el, prop, next);
  });
  const computed = getComputedStyle(el);
  const original = originals.get(el);
  const svg = el instanceof SVGElement, { filter } = computed;
  fixBlend(el, computed);
  // A write makes the browser work the element's style out again at the next read, so writes wait
  // until everything is read. Only the text color goes first: the other colors can be taken from it.
  const writes: [string, string][] = [];
  const borderless = computed.borderWidth === "0px";
  // Reading a computed value is most of the work here, so what the page had, which is known, rules properties out first.
  for (const prop of svg ? inkProps : singleProps) {
    const border = prop.startsWith("border");
    if (border && borderless) continue;
    const had = original && parseColor(original.colors[prop]);
    if (original && (!had || had.a === 0)) continue;
    if (border && parseFloat(computed.getPropertyValue(prop.replace("color", "width"))) === 0) continue;
    if (prop === "outline-color" && computed.outlineStyle === "none") continue;
    const now = parseColor(computed.getPropertyValue(prop));
    if (!now || now.a === 0) continue;
    let before = original ? had : produced.has(hex(now)) ? null : now;
    // A box added to a dark area later is drawn by rules rewritten for the rest of the page. Its text
    // color may be its container's, so the contrast check below looks after that.
    if (!original && !before && map !== mapColor && prop !== "color" && !ownInline.get(el)?.has(prop) && computed.getPropertyValue(prop) !== computed.color) before = parseColor(produced.get(hex(now))!);
    if (!before || before.a === 0) continue;
    const plain = original && map === mapColor && !svg && !/^(border|outline)/.test(prop);
    if (plain) {
      let to = mappedText.get(original.colors[prop]);
      if (to === undefined) mappedText.set(original.colors[prop], (to = hex(mapColor(before))));
      if (to === hex(now)) continue;
    }
    let expected = map(before);
    // A shape, like a logo drawn inline, stays visible on what it's drawn on. On a photo, it keeps
    // the color it was designed for, as text there does.
    if (svg && (prop === "fill" || prop === "stroke")) {
      const under = surfaceUnder(el);
      if (onPhoto(el)) expected = before;
      else if (under) {
        expected = keepVisible(before, expected, under);
        nudged.set(hex(expected), hex(before));
      }
    } else if (!svg && /^(border|outline)/.test(prop) && (parseColor(computed.backgroundColor)?.a ?? 0) < 0.5 && computed.backgroundImage === "none" && onPhoto(el)) {
      // So does the outline of a see-through box on a photo, like a button's.
      expected = before;
    } else if (border && before.a > 0.5 && toOklch(before).c > 0.05 && !((parseColor(computed.backgroundColor)?.a ?? 0) > 0.5)) {
      // A colored line, like one under a link, stays visible on what it's drawn on, as a shape does.
      const under = surfaceUnder(el);
      if (under) expected = keepVisible(before, expected, under);
      if (hex(expected) !== hex(map(before))) nudged.set(hex(expected), hex(before));
    }
    if (hex(expected) === hex(now)) continue;
    if (prop === "color") setInline(el, prop, format(expected));
    else writes.push([prop, format(expected)]);
  }
  for (const prop of layeredProps) {
    if (original && (!original.colors[prop] || original.colors[prop] === "none")) continue;
    const now = computed.getPropertyValue(prop);
    const nowColors = colorsIn(now);
    // A picture alone counts too: an element added later may use a rule whose picture wasn't downloaded yet.
    if (!nowColors.length && !original && !now.includes("url(")) continue;
    const before = original ? original.colors[prop] : nowColors.some((c) => produced.has(c.slice(0, 7))) ? null : now;
    if (!before || before === "none") continue;
    const expected = prop === "background-image" && overOwnPhoto(before) ? solidEnd(before) : visit(before, prop, map);
    if (colorsIn(expected).join() !== nowColors.join() || urlsIn(expected) !== urlsIn(now)) writes.push([prop, expected]);
  }
  for (const [prop, value] of writes) setInline(el, prop, value);
  keepScrim(el, original, computed);
  keepLayerScrims(el, original, computed);
  keepDimmed(el, original, computed);
  if (map !== mapColor) { mapLayers(el, original, map); mapLayerPictures(el, original, map); }
  mapFills(el, original, map);
  if (map === mapColor) mapTints(el, original, map);
  mapShadows(el, original, map);
  // A box a canvas fills keeps its color, like the canvas does.
  if (original && backsCanvas(el) && computed.backgroundColor !== original.colors["background-color"]) {
    setInline(el, "background-color", original.colors["background-color"]);
  }
  keepButton(el, original, computed);
  keepEdge(el, original, computed);
  if (hasText(el)) fixContrast(el, original?.textContrast, computed);
  if (hasPlaceholder(el)) fixPlaceholder(el, original?.placeholder);
  return filter;
}

/**
 * A filled button keeps standing out from what it's on. Its color family can map to a palette
 * color close to the page's, like a blue button that turns a brown almost as dark as a dark page:
 * the label stays readable, but the button itself disappears.
 */
function keepButton(el: Element, original: Original | undefined, computed: CSSStyleDeclaration) {
  if (!original) return;
  const button = el.matches(interactive);
  if (!button && !cardSized(el, computed)) return;
  const image = original.colors["background-image"], drawn = image !== "none";
  if (drawn && (!/gradient\(/.test(image) || image.includes("url("))) return;
  const before = drawn ? blendOf(image) : parseColor(original.colors["background-color"] ?? "");
  if (!before || before.a < (drawn ? 0.99 : 0.05)) return;
  if (!button && !drawn && before.a >= 0.5 && floats(el, computed)) return liftCard(el, before);
  if (!drawn && before.a >= 0.99 && softShadow(el, before)) liftCard(el, before);
  // On a picture, like a hero photo laid over its section's own background, the button was made for the picture.
  if (pictureUnder(el, true)) return;
  const now = drawn ? blendOf(computed.backgroundImage) : parseColor(computed.backgroundColor);
  // A see-through bar can lie over a hero that isn't around it.
  const surface = ((button || before.a < 0.99) && boxUnder(el, visualParent(el))) || surfaceColors(el);
  if (!now || !surface) return;
  if (!button && edged(computed, surface.after)) return;
  let next = before.a < 0.99 ? keepTint(before, now, surface) : keepSoftEdge(before, button ? keepVisible(before, now, surface) : now, surface, dimmed.size > 0 && [...dimmed].some((box) => holds(box, el)));
  // A tile with a gradient can stand out at one end only, so that end is checked too.
  if (drawn) next = throughFilters(el, () => keepFarEnd(image, computed.backgroundImage, now, next, surface));
  if (hex(next) === hex(now) && next.a === now.a) return;
  if (drawn) {
    const step = toOklab(next).L - toOklab(now).L;
    setInline(el, "background-image", visit(computed.backgroundImage, "scrim", (color) => { const lab = toOklab(color); return fromOklab({ ...lab, L: Math.min(1, Math.max(0, lab.L + step)) }, color.a); }));
    return;
  }
  nudged.set(hex(next), hex(before));
  setInline(el, "background-color", format(next));
}

/**
 * A button or card set apart only by its outline, like one with the page's own fill, keeps an outline
 * that shows, whether it's a border or a ring drawn as a shadow.
 */
function keepEdge(el: Element, original: Original | undefined, computed: CSSStyleDeclaration) {
  if (!original || el instanceof SVGElement) return;
  const width = Math.max(...sides.map((side) => parseFloat(computed.getPropertyValue(`border-${side}-width`))));
  const rings = computed.boxShadow === "none" ? [] : splitLayers(computed.boxShadow).filter(hardRing);
  if (!width && !rings.length) return;
  const box = el.getBoundingClientRect();
  if (!el.matches(interactive) && (box.width < 80 || box.height < 40 || box.width > innerWidth * 0.95)) return;
  const side = sides.find((side) => parseFloat(computed.getPropertyValue(`border-${side}-width`)) > 0);
  const had = side ? parseColor(original.colors[`border-${side}-color`]) : ringColor(splitLayers(original.colors["box-shadow"]).find(hardRing));
  const now = side ? parseColor(computed.getPropertyValue(`border-${side}-color`)) : ringColor(rings[0]);
  if (!had || !now || had.a < 0.05 || now.a < 0.05) return;
  const surface = surfaceUnder(el);
  if (!surface) return;
  const was = seenContrast(had, surface.before), fill = parseColor(computed.backgroundColor);
  if (was < 1.2 || seenContrast(now, surface.after) >= 1.25 || (fill && seenContrast(fill, surface.after) >= 1.2) || pictureUnder(el, true)) return;
  const goal = Math.min(1.5, was), lab = toOklab(now), on = toOklab(surface.after).L, way = on > 0.5 ? -1 : 1;
  for (let L = lab.L; L >= 0 && L <= 1; L += way * 0.01) {
    const next = fromOklab({ ...lab, L }, now.a);
    if (seenContrast(next, surface.after) < goal) continue;
    nudged.set(hex(next), hex(had));
    if (side) setInline(el, "border-color", format(next));
    else setInline(el, "box-shadow", splitLayers(computed.boxShadow).map((layer) => (hardRing(layer) ? visit(layer, "ring", () => next) : layer)).join(", "));
    return;
  }
}

const sides = ["top", "right", "bottom", "left"] as const;
/** Whether a layer of a shadow is a line with a sharp edge. */
const hardRing = (layer: string) => !layer.includes("inset") && /(?:^|\s)(-?[\d.]+px) (-?[\d.]+px) 0px (-?[\d.]+px)/.test(layer) && !/ 0px 0px 0px 0px/.test(" " + layer);
const ringColor = (layer: string | undefined) => { let color: RGBA | null = null; if (layer) visit(layer, "ring", (c) => (color ??= c, null)); return color as RGBA | null; };

/** Whether a box has a color and a card's size, narrower than the page. */
function cardSized(el: Element, computed: CSSStyleDeclaration) {
  if (computed.backgroundImage === "none" && !(parseColor(computed.backgroundColor)?.a ?? 0)) return false;
  const { width, height } = el.getBoundingClientRect();
  return width >= 80 && height >= 40 && width <= innerWidth * 0.95;
}

/** Whether a field or button stood out by a soft shadow, its own or that of the box it fills, that a dark palette hides and that is too faint for a ring. */
function softShadow(el: Element, fill: RGBA) {
  const rect = el.getBoundingClientRect();
  for (const box of [el, visualParent(el)]) {
    if (!box) continue;
    const around = box.getBoundingClientRect(), shadow = originals.get(box)?.colors["box-shadow"];
    if (!shadow || shadow === "none" || Math.abs(around.width - rect.width) > 2 || Math.abs(around.height - rect.height) > 2) continue;
    const shade = shadeOf(splitLayers(shadow).filter((layer) => darkens(layer) && !clear(layer)));
    const surface = shade > 0 && !edgeFor(shade) ? surfaceUnder(el) : null;
    if (surface && contrast(hex(fill), hex(over({ r: 0, g: 0, b: 0, a: shade }, surface.before))) >= 1.15) return true;
  }
  return false;
}

/** Makes a card a little lighter than what it's on, in place of the shadow that set it apart. */
function liftCard(el: Element, before: RGBA) {
  const now = parseColor(getComputedStyle(el).backgroundColor), surface = surfaceColors(el);
  if (!now || !surface) return;
  const shows = (color: RGBA) => contrast(hex(over(color, surface.after)), hex(surface.after)), lab = toOklab(now);
  if (shows(now) >= 1.2) return;
  for (let L = lab.L; L <= 1; L += 0.01) {
    const next = fromOklab({ ...lab, L }, now.a);
    if (shows(next) < 1.25) continue;
    nudged.set(hex(next), hex(before));
    setInline(el, "background-color", format(next));
    return;
  }
}

/**
 * Whether a card floats on a shadow that a dark palette hides and no ring makes up for: one drawn by a
 * filter, or on a card scaled down so far that the ring is thinner than a pixel.
 */
function floats(el: Element, computed: CSSStyleDeclaration) {
  const filter = computed.filter.match(/drop-shadow\((?:[^()]|\([^()]*\))*\)/g);
  if (filter) return edgeFor(shadeOf(filter)) !== null;
  const shadows = computed.boxShadow === "none" ? [] : splitLayers(computed.boxShadow).filter((layer) => darkens(layer) && !clear(layer));
  return !!shadows.length && el instanceof HTMLElement && el.getBoundingClientRect().width < el.offsetWidth * 0.9 && edgeFor(shadeOf(shadows)) !== null;
}

/** Whether a border or a shadow that can be seen on a surface sets a box apart from it. A shadow can't on a dark one. */
function edged(computed: CSSStyleDeclaration, surface: RGBA) {
  if (computed.boxShadow !== "none" && toOklch(surface).l >= 0.45) return true;
  return ["top", "right", "bottom", "left"].some((side) => {
    const line = parseColor(computed.getPropertyValue(`border-${side}-color`));
    return parseFloat(computed.getPropertyValue(`border-${side}-width`)) > 0 && !!line && contrast(hex(over(line, surface)), hex(surface)) >= 1.2;
  });
}

/** The average of a gradient's colors, which are solid only when it is. */
function blendOf(image: string): RGBA | null {
  const colors: RGBA[] = [];
  visit(image, "scrim", (color) => (colors.push(color), null));
  if (!colors.length) return null;
  const mean = (channel: "r" | "g" | "b") => colors.reduce((sum, color) => sum + color[channel], 0) / colors.length;
  return { r: mean("r"), g: mean("g"), b: mean("b"), a: Math.min(...colors.map((color) => color.a)) };
}

/** The blend of a gradient moved so its most visible end still shows, when it did and no end would. */
function keepFarEnd(image: string, drawnImage: string, now: RGBA, next: RGBA, surface: Surface): RGBA {
  const ends = (value: string) => { const colors: RGBA[] = []; visit(value, "scrim", (color) => (colors.push(color), null)); return colors; };
  const most = (colors: RGBA[], on: RGBA) => Math.max(...colors.map((color) => seenContrast(color, on)));
  const was = Math.min(1.6, most(ends(image), surface.before)), colors = ends(drawnImage), lab = toOklab(now), start = toOklab(next).L - lab.L;
  const moved = (by: number) => colors.map((color) => { const own = toOklab(color); return fromOklab({ ...own, L: Math.min(1, Math.max(0, own.L + by)) }, color.a); });
  const goal = Math.max(1.25, was);
  if (was < 1.2 || most(moved(start), surface.after) >= goal) return next;
  for (let by = 0.01; by <= 0.3; by += 0.01) for (const way of start < 0 || (!start && lab.L < toOklab(surface.after).L) ? [-by, by] : [by, -by])
    if (most(moved(start + way), surface.after) >= goal) return fromOklab({ ...lab, L: Math.min(1, Math.max(0, lab.L + start + way)) }, now.a);
  return next;
}

/** A button that stood out only a little, like a yellow one on white, keeps that little: lighter or darker than what it's on, as it was. */
function keepSoftEdge(before: RGBA, now: RGBA, surface: Surface, faded = false): RGBA {
  const was = Math.min(1.5, contrast(hex(before), hex(surface.before)));
  // The faintest steps, like those between the shades of a dark panel, have nothing to give away.
  // Nor has a box that is faded as a whole.
  const least = faded ? was : was < 1.2 ? 1 + (was - 1) * 0.8 : Math.max(1.2, 1 + (was - 1) * 0.6);
  if (was < 1.1 || contrast(hex(now), hex(surface.after)) >= least) return now;
  const lab = toOklab(now), side = toOklab(before).L >= toOklab(surface.before).L ? 1 : -1;
  for (const way of [side, -side]) for (let L = lab.L; L >= 0 && L <= 1; L += way * 0.01) {
    const next = fromOklab({ ...lab, L }, now.a);
    if (contrast(hex(next), hex(surface.after)) >= was) return next;
  }
  return now;
}

/** A see-through fill, like a pale tag's, made more solid where it would no longer stand out as it did. */
function keepTint(before: RGBA, now: RGBA, surface: Surface): RGBA {
  const shows = (color: RGBA, on: RGBA) => contrast(hex(over(color, on)), hex(on)), goal = Math.min(faint, shows(before, surface.before));
  if (goal < 1.15) return now;
  // Its own color first, then the palette's text and background colors, for one much like what it's on.
  for (const color of [now, model!.target.text, model!.target.background]) {
    for (let a = now.a; a < 0.95; a += 0.01) if (shows({ ...color, a }, surface.after) >= goal) return { ...color, a };
  }
  return now;
}

/**
 * Blending made for one kind of surface. A product photo multiplied into a light tile, so its white
 * background disappears, goes dark with the tile when the tile turns dark; a logo screened onto a
 * dark surface washes out when the surface turns light. Such an element is drawn plainly instead.
 */
function fixBlend(el: Element, computed: CSSStyleDeclaration) {
  const blend = computed.mixBlendMode;
  const darkening = /^(multiply|darken|color-burn)$/.test(blend), lightening = /^(screen|lighten|color-dodge)$/.test(blend);
  if (!darkening && !lightening) return;
  const under = effectiveBackground(visualParent(el));
  if (!under) return;
  const lightness = toOklab(under).L;
  if ((darkening && lightness < 0.5) || (lightening && lightness > 0.6)) setInline(el, "mix-blend-mode", "normal");
}

/**
 * The color an element is drawn on, as the page had it and with the palette. A linear gradient,
 * like a see-through bar over a hero, counts with its color where the element is. Null over a
 * picture, or a gradient whose color there can't be read.
 */
function surfaceColors(el: Element): Surface | null {
  const slab = slabs.length ? slabUnder(el) : null;
  for (let node = visualParent(el); node; node = visualParent(node)) {
    if (slab && holds(node, slab)) return boxColors(slab);
    const style = getComputedStyle(node);
    // The page's own colors, mapped: the surface may not be recolored yet when a picture is. A box
    // that keeps its background, like one a canvas fills, keeps it here too.
    const original = originals.get(node);
    const own = mapFor(node);
    const map = (c: RGBA) => (original && !keepsBackground(node) ? own(c) : c);
    const image = original?.colors["background-image"] ?? style.backgroundImage;
    const base = parseColor(original?.colors["background-color"] ?? style.backgroundColor);
    if (image !== "none") {
      // A linear gradient's color where the element is, over what's under it.
      const box = el.getBoundingClientRect();
      const there = gradientAt({ backgroundImage: image, backgroundSize: style.backgroundSize, backgroundAttachment: style.backgroundAttachment } as CSSStyleDeclaration, node.getBoundingClientRect(), { x: box.left + box.width / 2, y: box.top + box.height / 2 });
      if (!there) {
        const url = coverURL(style) ?? filledURL(style, node);
        return url ? images.surfaceIn(url) : null;
      }
      // Where the gradient is solid, what's under it doesn't show.
      if (there.a >= 0.99) return { before: { ...there, a: 1 }, after: { ...map(there), a: 1 } };
      const under = base && base.a > 0.5 ? { before: base, after: map(base) } : surfaceColors(node);
      if (!under) return null;
      const over = (c: RGBA, below: RGBA): RGBA => ({ r: below.r + (c.r - below.r) * c.a, g: below.g + (c.g - below.g) * c.a, b: below.b + (c.b - below.b) * c.a, a: 1 });
      return { before: over(there, under.before), after: over(map(there), under.after) };
    }
    if (!base || base.a <= 0.5) continue;
    // One that was given a color of its own, to stand out from what it's on, has that one.
    const given = original && ownInline.get(node)?.has("background-color") ? parseColor(style.backgroundColor) : null;
    return { before: base, after: given ?? map(base) };
  }
  return surface ? { before: surface, after: mapColor(surface) } : null;
}

let surfaces = new WeakMap<Element, Surface | null>();
let photos = new WeakMap<Element, boolean>();
/** Whether an element, or an SVG shape's drawing, lies on a picture that isn't recolored, like a photo or a video. */
function onPhoto(el: Element) {
  let root = el;
  while (root.parentElement instanceof SVGElement) root = root.parentElement;
  if (!photos.has(root)) {
    const picture = pictureUnder(root);
    const source = picture instanceof HTMLPictureElement ? picture.querySelector("img") : picture;
    // A spot that can't be read, like one in a picture from another site, counts as the photo. A
    // canvas is often unreadable and mostly see-through, like an animated backdrop, so it doesn't.
    const seen = picture?.matches(pictureSelector) ? pictureColor(picture, root) : undefined;
    const unread = !seen && !(picture instanceof HTMLCanvasElement);
    photos.set(root, !!picture?.matches(pictureSelector) && (unread || (!!seen && seen.a >= 0.5)) && !(source && images.drawable(source)));
  }
  return photos.get(root)!;
}

/** The color of a recolored picture a drawing lies on, as it was and as it is now, or null when it isn't on one. */
function pictureSurface(el: Element): Surface | null {
  const picture = pictures.length ? pictureUnder(el) : null, source = picture && pictureIn(picture);
  if (!source || !images.drawable(source)) return null;
  const before = pictureColor(picture, el, undefined, true), after = pictureColor(picture, el);
  return before && after && before.a >= 0.5 && after.a >= 0.5 ? { before: { ...before, a: 1 }, after: { ...after, a: 1 } } : null;
}

/** The surface under an SVG shape: the one under its outermost <svg>, worked out once per drawing. */
function surfaceUnder(el: Element) {
  let root = el;
  while (root.parentElement instanceof SVGElement) root = root.parentElement;
  if (!surfaces.has(root)) surfaces.set(root, pictureSurface(root) ?? surfaceColors(root));
  return surfaces.get(root)!;
}

/**
 * What was read about elements in the code running now. Many elements share the boxes around them, so each
 * is read once. The page can't change until that code ends, and then all of it is forgotten.
 */
type Lately = {
  solid: Map<Element, boolean>;
  fills: Map<Element, RGBA | null>;
  /** Boxes that paint nothing, with their opacity. */
  bare: Map<Element, number>;
  order: Map<Element, number | "placed" | null>;
  words: Map<Element, string>;
  mixed: Map<Element, { fade: number; mixed: boolean }>;
  clips: Map<Element, { position: string; clips: boolean }>;
  copies: Map<Element, ImageData | null>;
  photos: Map<Element, PhotoLook | null>;
};
let lately: Lately | null = null;
function remembered() {
  if (!lately) { lately = { solid: new Map(), fills: new Map(), bare: new Map(), order: new Map(), words: new Map(), mixed: new Map(), clips: new Map(), copies: new Map(), photos: new Map() }; queueMicrotask(() => { lately = null; }); }
  return lately;
}
function once<T>(known: Map<Element, T>, el: Element, read: (el: Element) => T): T {
  if (!known.has(el)) known.set(el, read(el));
  return known.get(el)!;
}
/** An element whose style has just been written is read again. */
function forgetStyle(el: Element, prop: string) {
  // All that's in a box fades with it.
  if (prop === "opacity") lately = null;
  lately?.solid.delete(el);
  lately?.fills.delete(el);
  lately?.bare.delete(el);
  lately?.order.delete(el);
}

/**
 * The nearest element whose own background hides what is behind it: a solid color or a picture. A
 * gradient that is see-through everywhere, like a tint on a button, doesn't. `known` keeps the answers
 * of a pass that changes no backgrounds.
 */
function surfaceOf(el: Element, known?: Map<Element, Element>): Element {
  const walked: Element[] = [];
  let found: Element | null = null;
  for (let node: Element | null = el; node && !found; node = visualParent(node)) {
    found = known?.get(node) ?? (once(remembered().solid, node, hides) ? node : null);
    walked.push(node);
  }
  found ??= document.documentElement;
  if (known) for (const node of walked) known.set(node, found);
  return found;
}

function hides(el: Element) {
  const style = getComputedStyle(el), image = style.backgroundImage;
  // What is cut to the shape of the letters hides nothing around them.
  if (lettered(style)) return false;
  if ((parseColor(style.backgroundColor)?.a ?? 0) > 0.5) return true;
  if (image === "none") return false;
  // An icon drawn in a corner of its box leaves the rest of it clear.
  if (/^url\("[^"]*"\)$/.test(image) && style.backgroundRepeat === "no-repeat" && coverURL(style) === null) return !!filledURL(style, el);
  const stops = /url\(/i.test(image) ? null : image.match(/rgba?\([^)]*\)/gi);
  if (stops?.length && !stops.some((stop) => (parseColor(stop)?.a ?? 1) >= 0.5)) return false;
  // So does a gradient that only draws a line under a link, or a dot.
  if (stops?.length && /, 0\)/.test(image)) {
    const box = el.getBoundingClientRect(), at = [[0.5, 0.5], [0.25, 0.3], [0.75, 0.3], [0.25, 0.7], [0.75, 0.7]];
    const seen = at.map(([x, y]) => gradientAt(style, box, { x: box.left + box.width * x, y: box.top + box.height * y }));
    return seen.some((color) => !color) || seen.filter((color) => color!.a >= 0.5).length >= 3;
  }
  return true;
}

/** Whether a picture shows at a point, and isn't cut off before it. Measuring boxes is cheap, so their styles are only read when one of them could cut it off. */
function shownAt(picture: Placed, x: number, y: number, el?: Element) {
  if (!picture.inner) {
    const inner = picture.inner = { left: picture.left, top: picture.top, right: picture.right, bottom: picture.bottom };
    for (let box = visualParent(picture.el); box && box !== document.body && box !== document.documentElement; box = visualParent(box)) narrow(inner, box);
  }
  // Inside every box around the picture, nothing can cut it off there.
  if (within(picture.inner, x, y) || within(visiblePart(picture), x, y)) return true;
  // A box that holds both cuts both off together: a slide that waits outside a carousel is still on its photo.
  return !!el && within(visiblePart(picture, el), x, y);
}

const within = (box: Box, x: number, y: number) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;

/** Keeps only the part of a box that is also in an element's. */
function narrow(box: Box, el: Element) {
  const edge = el.getBoundingClientRect();
  box.left = Math.max(box.left, edge.left + scrollX); box.right = Math.min(box.right, edge.right + scrollX);
  box.top = Math.max(box.top, edge.top + scrollY); box.bottom = Math.min(box.bottom, edge.bottom + scrollY);
}

/**
 * The part of a picture that shows: a tall screenshot can end with its section, and what comes after
 * the section isn't on the picture. Worked out once for where the picture is now.
 */
function visiblePart(picture: Placed, on?: Element): Box {
  if (picture.shown && !on) return picture.shown;
  const shown = { left: picture.left, top: picture.top, right: picture.right, bottom: picture.bottom };
  const clipsOf = (el: Element) => once(remembered().clips, el, () => { const style = getComputedStyle(el); return { position: style.position, clips: style.overflowX !== "visible" || style.overflowY !== "visible" }; });
  let { position } = clipsOf(picture.el);
  for (let box = visualParent(picture.el); box && box !== document.body && box !== document.documentElement && position !== "fixed"; box = visualParent(box)) {
    const style = clipsOf(box);
    // A box taken out of the flow is only cut by one it's placed in.
    if (position === "absolute" && style.position === "static") continue;
    position = style.position;
    if (on && holds(box, on)) break;
    if (style.clips) narrow(shown, box);
  }
  return on ? shown : (picture.shown = shown);
}

/**
 * The picture drawn above the text's surface and under the text, such as a hero photo behind a
 * headline. With `layer`, it looks under the element's own background instead, for a see-through
 * layer drawn over a picture.
 */
function pictureUnder(el: Element, layer = false): Element | null {
  const share = layer ? 0.5 : 1;
  const rect = el.getBoundingClientRect();
  const x = rect.left + rect.width / 2 + scrollX, y = rect.top + rect.height / 2 + scrollY;
  const area = rect.width * rect.height;
  let below: Element | null = null, backed: Element | null | undefined;
  for (const p of pictures) {
    if (x < p.left || x > p.right || y < p.top || y > p.bottom || (p.right - p.left) * (p.bottom - p.top) < area * share) continue;
    if (holds(p.el, el) || holds(el, p.el) || !drawn(p.el)) continue;
    below ??= layer ? surfaceOf(visualParent(el) ?? document.documentElement) : surfaceOf(el);
    if (backed === undefined) backed = filledAround(layer ? visualParent(el) : el, below);
    if (backed && !holds(backed, p.el)) continue;
    if (holds(below, p.el) && !(layer ? drawnOver(p.el, el) : layerOver(p.el, el, rect)) && shownAt(p, x, y, el) && !clearUnder(p.el, el) && !veiled(p.el, x - scrollX, y - scrollY) && !slabOver(p.el, el, below, x, y)) return p.el;
  }
  return null;
}

/** Whether a solid box that clicks pass through is drawn between a picture and what's on it, like a page-colored glow over the end of a hero photo. */
function slabOver(picture: Element, el: Element, below: Element, x: number, y: number) {
  return slabs.some((s) => within(s, x, y) && !holds(s.el, el) && !holds(el, s.el) && !holds(s.el, picture) && holds(below, s.el) && solidAt(s, x, y) && drawnOver(s.el, picture) && !drawnOver(s.el, el));
}

/**
 * A surface with the blurred shapes between it and the text over it, as the page had them and with the
 * palette, or null when there are none. A blur leaves half of a shape's color at its edge, and less further out.
 */
function hazeAt(el: Element, picture: Element | null, at: { x: number; y: number }, on: RGBA): Surface | null {
  const x = at.x + scrollX, y = at.y + scrollY, below = surfaceOf(el);
  let out = null as Surface | null;
  for (const haze of hazes) {
    const reach = haze.blur! * 2.5;
    if (x < haze.left - reach || x > haze.right + reach || y < haze.top - reach || y > haze.bottom + reach) continue;
    if (holds(haze.el, el) || !holds(below, haze.el) || drawnOver(haze.el, el) || (picture && !drawnOver(haze.el, picture))) continue;
    const style = getComputedStyle(haze.el), now = parseColor(style.backgroundColor), had = parseColor(originals.get(haze.el)?.colors["background-color"] ?? "") ?? now;
    if (!now || !had) continue;
    const w = (haze.right - haze.left) / 2, h = (haze.bottom - haze.top) / 2, dx = Math.abs(x - haze.left - w), dy = Math.abs(y - haze.top - h);
    // How far inside the shape's edge the point is, in blurs; outside, it's less than nothing.
    const inside = (/^(?:[5-9]\d|100)(?:\.\d+)?%/.test(style.borderTopLeftRadius) ? (1 - Math.hypot(dx / w, dy / h)) * Math.min(w, h) : Math.min(w - dx, h - dy)) / haze.blur!;
    const shows = parseFloat(style.opacity) / (1 + Math.exp(-1.7 * inside));
    if (shows < 0.03) continue;
    out = { before: over({ ...had, a: had.a * shows }, out?.before ?? on), after: over({ ...now, a: now.a * shows }, out?.after ?? on) };
  }
  return out;
}

/** Whether a box is solid at a point: not in a corner its rounding cuts off, nor past the middle of the soft edge a blur gives it. */
function solidAt(slab: Placed, x: number, y: number) {
  const style = getComputedStyle(slab.el), fill = parseColor(originals.get(slab.el)?.colors["background-color"] ?? style.backgroundColor);
  if (!fill || fill.a * parseFloat(style.opacity) < 0.9 || !slab.el.checkVisibility({ opacityProperty: true })) return false;
  const w = (slab.right - slab.left) / 2, h = (slab.bottom - slab.top) / 2;
  const dx = Math.abs(x - (slab.left + slab.right) / 2), dy = Math.abs(y - (slab.top + slab.bottom) / 2);
  if (dx > w || dy > h) return false;
  return !/^(?:[5-9]\d|100)(?:\.\d+)?%/.test(style.borderTopLeftRadius) || (dx / w) ** 2 + (dy / h) ** 2 <= 1;
}

/** The nearest box around an element, up to its surface, that a ::before or ::after box fills with a solid color. */
function filledAround(el: Element | null, below: Element): Element | null {
  for (let node = el; node && node !== below; node = visualParent(node)) if (originals.get(node)?.behind) return node;
  return null;
}

const pictureIn = (el: Element) => (el instanceof HTMLPictureElement ? el.querySelector("img") ?? el : el);

/** Whether a photo is see-through where an element is, like one that fades out before the caption laid over its end. */
function clearUnder(picture: Element, el: Element) {
  if (!copyOf(pictureIn(picture))) return false;
  const seen = pictureColor(picture, el);
  return !!seen && seen.a < 0.05;
}

/** Whether a picture is hidden at a point by a fade drawn over it in SVG: rectangles beside the picture, in a color or a gradient that ends solid. */
function veiled(picture: Element, x: number, y: number) {
  let through = 1;
  for (let node = picture.nextElementSibling; node; node = node.nextElementSibling) {
    if (!(node instanceof SVGSVGElement)) continue;
    for (const rect of node.querySelectorAll("rect")) {
      const box = rect.getBoundingClientRect();
      if (rect.closest("defs, mask, clipPath, pattern") || !within(box, x, y)) continue;
      const style = getComputedStyle(rect), id = /^url\("?#([^")]+)"?\)/.exec(style.fill)?.[1];
      const color = id ? null : parseColor(style.fill), gradient = id ? (rect.getRootNode() as Document | ShadowRoot).getElementById(id) : null;
      const alpha = color ? color.a : gradient instanceof SVGLinearGradientElement ? alphaAlong(gradient, (x - box.left) / box.width, (y - box.top) / box.height) : 0;
      through *= 1 - alpha * parseFloat(style.fillOpacity) * parseFloat(style.opacity);
    }
  }
  return through < 0.1;
}

/** How solid an SVG gradient that follows its shape's box is at a point, in shares of the box. */
function alphaAlong(gradient: SVGLinearGradientElement, x: number, y: number) {
  if (gradient.gradientUnits.baseVal !== SVGUnitTypes.SVG_UNIT_TYPE_OBJECTBOUNDINGBOX || gradient.gradientTransform.baseVal.length) return 0;
  const share = (length: SVGAnimatedLength) => (length.baseVal.unitType === SVGLength.SVG_LENGTHTYPE_PERCENTAGE ? length.baseVal.valueInSpecifiedUnits / 100 : length.baseVal.value);
  const x1 = share(gradient.x1), y1 = share(gradient.y1), dx = share(gradient.x2) - x1, dy = share(gradient.y2) - y1;
  const t = ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy || 1);
  let before = { at: -Infinity, a: 0 };
  for (const stop of gradient.querySelectorAll("stop")) {
    const style = getComputedStyle(stop), at = stop.offset.baseVal, a = (parseColor(style.stopColor)?.a ?? 1) * parseFloat(style.stopOpacity);
    if (t <= at) return before.at === -Infinity ? a : before.a + (a - before.a) * ((t - before.at) / (at - before.at || 1));
    before = { at, a };
  }
  return before.a;
}

/** A glow's background down to the first picture in it, like the faint grain under a gradient. */
function gradientsOf(image: string, { backgroundSize, backgroundAttachment }: CSSStyleDeclaration) {
  const layers = splitLayers(image), picture = layers.findIndex((layer) => layer.includes("url("));
  return { backgroundImage: picture > 0 ? layers.slice(0, picture).join(", ") : image, backgroundSize, backgroundAttachment } as CSSStyleDeclaration;
}

/** The glows that show between some text and the box it's on, from the lowest up. */
function glowsUnder(el: Element, rect: DOMRect): Element[] {
  const x = rect.left + rect.width / 2 + scrollX, y = rect.top + rect.height / 2 + scrollY;
  const near = glows.filter((g) => x >= g.left && x <= g.right && y >= g.top && y <= g.bottom && g.el.checkVisibility({ opacityProperty: true }));
  if (!near.length) return [];
  const below = surfaceOf(el);
  return near.map((g) => g.el).filter((glow) => holds(below, glow) && !drawnOver(glow, el));
}

/**
 * The color of a box drawn under the text that isn't one of its ancestors, like a form field under
 * its floating label, as the page had it and with the palette. It's read from what the browser shows
 * at the text's center, which only works on screen, or is a slab.
 */
function boxBetween(el: Element): Surface | null {
  // Nothing can be between an element's own solid color and its text.
  return (parseColor(getComputedStyle(el).backgroundColor)?.a ?? 0) > 0.5 ? null : boxUnder(el);
}

/** The same for an element, seen through the boxes around `from`. */
function boxUnder(el: Element, from: Element | null = el): Surface | null {
  const rect = el.getBoundingClientRect();
  const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
  if (!rect.width || !rect.height) return null;
  const own = getComputedStyle(el);
  // Boxes listed before the text are drawn over it, like a cookie banner, unless the text can't be hit.
  let under = own.pointerEvents === "none";
  if (x >= 0 && y >= 0 && x < innerWidth && y < innerHeight) for (const node of document.elementsFromPoint(x, y)) {
    if (holds(el, node)) { under = true; continue; }
    if (!under || node.closest("[data-hexmix-ui]")) continue;
    // Below this, the text's own surface is what shows.
    if (node.matches(pictureSelector)) { if (drawn(node)) break; continue; }
    if (holds(node, el)) {
      // A see-through box around it, like a bar floating over a hero, shows what's under the bar.
      if (once(remembered().solid, node, hides) || originals.get(node)?.behind) break;
      continue;
    }
    // A blurred shape is soft, and is added to what's under the text by itself.
    if (hazes.some((haze) => haze.el === node)) continue;
    // A box with glows painted on it is more than its color.
    if (glows.some((glow) => glow.el === node)) continue;
    const colors = boxColors(node, { x, y });
    if (colors) return from && underTints(from, node, colors);
  }
  const slab = slabUnder(el, rect);
  return slab && from && !glows.some((glow) => glow.el === slab) ? underTints(from, slab, boxColors(slab)!) : null;
}

/** A box's own background, as the page had it and with the palette, when it's solid and shows. It may not be recolored yet, so its color is worked out from the page's own. */
function boxColors(box: Element, at?: { x: number; y: number }): Surface | null {
  const original = originals.get(box), before = parseColor(original?.colors["background-color"] ?? getComputedStyle(box).backgroundColor);
  if (!before || before.a <= 0.5 || !box.checkVisibility({ opacityProperty: true })) return null;
  const map = !original || keepsBackground(box) ? (color: RGBA) => color : mapFor(box);
  // One that was given a color of its own, to stand out from what it's on, has that one.
  const given = original && ownInline.get(box)?.has("background-color") ? parseColor(getComputedStyle(box).backgroundColor) : null, after = given ?? map(before);
  // A faint glow painted on the box adds to its color.
  const style = getComputedStyle(box), image = original?.colors["background-image"] ?? style.backgroundImage;
  const tint = at && image !== "none" ? gradientAt({ backgroundImage: image, backgroundSize: style.backgroundSize, backgroundAttachment: style.backgroundAttachment } as CSSStyleDeclaration, box.getBoundingClientRect(), at) : null;
  return tint && tint.a > 0 ? { before: over(tint, before), after: over({ ...map(tint), a: tint.a }, after) } : { before, after };
}

/** Whether a box's fill fades out before its edges. */
const softened = (el: Element) => getComputedStyle(el).filter.includes("blur(");

/** The topmost slab an element lies on. */
function slabUnder(el: Element, rect = el.getBoundingClientRect()): Element | null {
  const x = rect.left + rect.width / 2 + scrollX, y = rect.top + rect.height / 2 + scrollY;
  const near = slabs.filter((s) => within(s, x, y) && !holds(s.el, el) && !holds(el, s.el));
  if (!near.length) return null;
  const below = surfaceOf(el);
  return near.reverse().find(({ el: slab }) => holds(below, slab) && !drawnOver(slab, el) && boxColors(slab) && (!softened(slab) || solidAt(near.find((s) => s.el === slab)!, x, y)))?.el ?? null;
}

/** A box's colors with the see-through backgrounds of an element's own boxes over them, like a pale button's on a dark bar. */
function underTints(el: Element, box: Element, { before, after }: Surface): Surface {
  const own: Element[] = [];
  for (let node: Element | null = el; node && !holds(node, box); node = visualParent(node)) own.push(node);
  for (const node of own.reverse()) {
    const now = parseColor(getComputedStyle(node).backgroundColor), had = parseColor(originals.get(node)?.colors["background-color"] ?? "") ?? now;
    if (now && now.a > 0) after = { ...over(now, after), a: after.a };
    if (had && had.a > 0) before = { ...over(had, before), a: before.a };
  }
  return { before, after };
}

/**
 * The picture filling a box drawn under the element, like a hero's background photo under a logo in
 * a fixed header: read from what the browser shows at the element's center, or from its containers
 * when it is off screen. A solid color under it first means it isn't on a picture.
 */
function coverUnder(el: Element): string | null {
  const box = el.getBoundingClientRect();
  const x = box.left + box.width / 2, y = box.top + box.height / 2;
  const onScreen = x >= 0 && y >= 0 && x < innerWidth && y < innerHeight;
  const nodes: Element[] = [];
  if (onScreen) nodes.push(...document.elementsFromPoint(x, y));
  else for (let node = visualParent(el); node; node = visualParent(node)) nodes.push(node);
  // Only what is drawn below the element counts.
  let below = !nodes.includes(el);
  for (const node of nodes) {
    if (node === el) { below = true; continue; }
    if (!below || holds(el, node) || node.closest("[data-hexmix-ui]")) continue;
    if (!holds(node, el) && node.matches(pictureSelector)) return null;
    if (!node.checkVisibility({ opacityProperty: true })) continue;
    const style = getComputedStyle(node);
    if (/url\(/.test(style.backgroundImage)) {
      const url = coverURL(style);
      if (!url) continue;
      try { return new URL(images.originalOf(url), document.baseURI).href; } catch { return null; }
    }
    if ((parseColor(style.backgroundColor)?.a ?? 0) > 0.5) return null;
  }
  return null;
}

/** Whether a picture shows anything: an image with no source, or one that failed to load, draws nothing. */
function drawn(picture: Element) {
  const image = picture instanceof HTMLPictureElement ? picture.querySelector("img") : picture;
  if (image instanceof HTMLImageElement && (!image.currentSrc || (image.complete && !image.naturalWidth))) return false;
  return picture.checkVisibility({ opacityProperty: true }) && !blended(picture);
}

let blends = new WeakMap<Element, boolean>();
/** Whether a texture blended by overlay lies over an element, like a grain over a hero. It makes everything but black and white lighter and darker. */
function grained(el: Element) {
  if (!grains.length) return false;
  const box = el.getBoundingClientRect(), x = box.left + box.width / 2 + scrollX, y = box.top + box.height / 2 + scrollY;
  return grains.some((grain) => within(grain, x, y) && !holds(grain.el, el) && drawnOver(grain.el, el));
}

/**
 * A large blurred picture is a backdrop: text and logos lie on it as they do on the page around it.
 * Recolored, it can be nearer to their color than to the page's, so it's made fainter until the
 * palette's text can be read on all of it.
 */
function calmBackdrop(el: Element) {
  const source = images.drawable(el), box = el.getBoundingClientRect();
  if (!source || !softened(el) || box.width * box.height < innerWidth * innerHeight * 0.25) return false;
  const under = effectiveBackground(visualParent(el)), size = 24;
  const context = under && new OffscreenCanvas(size, size).getContext("2d", { willReadFrequently: true });
  if (!under || !context) return false;
  let data: Uint8ClampedArray;
  try { context.drawImage(source as CanvasImageSource, 0, 0, size, size); data = context.getImageData(0, 0, size, size).data; } catch { return false; }
  const ink = [palette!.text, palette!.background].map((color) => parseColor(color)!).sort((a, b) => seenContrast(b, under) - seenContrast(a, under))[0];
  const had = parseFloat(originals.get(el)?.colors.opacity ?? "") || parseFloat(getComputedStyle(el).opacity);
  const reads = (fade: number) => { for (let i = 0; i < data.length; i += 4) if (seenContrast(ink, over({ r: data[i], g: data[i + 1], b: data[i + 2], a: (data[i + 3] / 255) * fade }, under)) < 5) return false; return true; };
  for (let fade = had; fade > 0.2; fade -= 0.05) if (reads(fade)) { if (fade < had) setInline(el, "opacity", fade.toFixed(2)); return fade < had; }
  return false;
}

/** Whether all a box holds is canvases and what wraps them. */
const onlyCanvas = (el: Element) => !el.textContent?.trim() && !!el.querySelector("canvas") && Array.from(el.querySelectorAll("*")).every((inner) => inner instanceof HTMLCanvasElement || !!inner.querySelector("canvas") || !inner.checkVisibility());

/** Whether a picture only tints the page, as one blended by overlay and faded does: what's under it is what text is on. */
function blended(picture: Element) {
  if (!blends.has(picture)) { const { fade, mixed } = mixOf(picture); blends.set(picture, mixed && fade <= 0.5); }
  return blends.get(picture)!;
}

/** How faded a box is together with the boxes around it, and whether one of them is mixed into what's under it. */
function mixOf(el: Element): { fade: number; mixed: boolean } {
  return once(remembered().mixed, el, () => {
    const style = getComputedStyle(el), parent = visualParent(el), around = parent && parent !== document.body ? mixOf(parent) : { fade: 1, mixed: false };
    return { fade: around.fade * parseFloat(style.opacity), mixed: around.mixed || /overlay|soft-light/.test(style.mixBlendMode) };
  });
}

/** Where an element is drawn among others in `root`: below, with or above the plain content, by the outermost box that sets it. */
function drawLevel(el: Element, root: Element) {
  const { order } = remembered();
  let level = 0;
  for (let node: Element | null = el; node && node !== root; node = visualParent(node)) {
    const own = once(order, node, orderOf);
    if (own === "placed") level ||= 0.5;
    else if (own !== null) level = own;
  }
  return level;
}

/** Where a box puts itself and all that's in it: at an index, or just after the plain content. "placed" does so only when nothing in it has done so already. */
function orderOf(el: Element): number | "placed" | null {
  const style = getComputedStyle(el), placed = style.position !== "static", index = parseInt(style.zIndex);
  // Plain content is at 0 and positioned boxes come just after it, before those with an index of 1.
  if (!isNaN(index)) {
    const parent = placed ? null : visualParent(el);
    if (placed || (parent && /flex|grid/.test(getComputedStyle(parent).display))) return index || 0.5;
  }
  if (style.opacity !== "1" || style.transform !== "none" || style.filter !== "none" || style.isolation === "isolate" || /^(fixed|sticky)$/.test(style.position)) return 0.5;
  return placed ? "placed" : null;
}

/** Whether a picture is drawn over an element, like a chart on a canvas in front of the section's gradient. */
function drawnOver(picture: Element, el: Element) {
  let root = visualParent(el);
  while (root && !holds(root, picture)) root = visualParent(root);
  if (!root) return false;
  const over = drawLevel(picture, root), under = drawLevel(el, root);
  return over === under ? !!(el.compareDocumentPosition(picture) & Node.DOCUMENT_POSITION_FOLLOWING) : over > under;
}

/**
 * Whether a solid box is drawn between a picture and the text over it, like a page-colored panel
 * laid over a hero video with a round window cut into it: the text is on the panel, not on the video.
 */
function layerOver(picture: Element, el: Element, rect: DOMRect, least = 0.5) {
  const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
  if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return false;
  for (const node of document.elementsFromPoint(x, y)) {
    if (holds(node, picture)) return false;
    if (holds(node, el) || holds(el, node) || node.closest("[data-hexmix-ui]") || hazes.some((haze) => haze.el === node)) continue;
    const color = parseColor(originals.get(node)?.colors["background-color"] ?? getComputedStyle(node).backgroundColor);
    if (color && color.a >= least) return true;
  }
  return false;
}

/** Whether the picture under a see-through layer is a graphic that took the palette's colors, so the layer should too. */
function onRecolored(el: Element) {
  const picture = pictureUnder(el, true), source = picture instanceof HTMLPictureElement ? picture.querySelector("img") : picture;
  return !!source && !!images.drawable(source);
}

/**
 * A see-through layer over a picture, such as a dark gradient that keeps a headline readable on
 * a photo, keeps its original colors: the picture under it doesn't change either. So does a
 * see-through dark layer over the whole window, the backdrop that dims a page behind a dialog: it
 * dims whatever colors the page has, and turned light it would wash the page out instead.
 */
function keepScrim(el: Element, original: Original | undefined, computed: CSSStyleDeclaration) {
  if (!original || !scrim(el, original) || onRecolored(el)) return;
  const image = solidEnd(original.colors["background-image"]);
  if (computed.backgroundColor !== original.colors["background-color"]) setInline(el, "background-color", original.colors["background-color"]);
  if (computed.backgroundImage !== image) setInline(el, "background-image", image);
}

/**
 * A dark fade over a picture that ends in a solid color hides the picture there, so what shows is the
 * page's own black. It takes the palette's darkest shade, and stays as dark as the text on it needs.
 */
function solidEnd(image: string) {
  const colors: RGBA[] = [];
  visit(image, "scrim", (color) => (colors.push(color), null));
  if (!colors.some((color) => color.a >= 0.99) || !colors.every((color) => color.a === 0 || toOklch(color).l <= 0.3)) return image;
  return splitLayers(image).map((layer) => {
    const [, kind, inner] = layer.trim().match(/^((?:repeating-)?(?:linear|radial)-gradient)\((.*)\)$/) ?? [];
    const shade = (color: RGBA) => [mapColor(color), mapInDark(color)].find((next) => next && toOklch(next).l <= 0.3) ?? null;
    if (!kind) return visit(layer, "scrim", shade);
    const args = splitLayers(inner).map((arg) => arg.trim()), stops = args.map((arg) => parseColor(arg.replace(/(\s+-?[\d.]+(%|px))+$/, ""))), first = stops.findIndex(Boolean);
    const place = (i: number) => { const at = args[i].match(/(-?[\d.]+)%$/); return at ? +at[1] : i === first ? 0 : i === args.length - 1 ? 100 : NaN; };
    // Next to its solid end, the fade goes back to the page's own black, which the photo and the text on it were made for.
    return `${kind}(${args.flatMap((arg, i) => {
      const color = stops[i], next = color && color.a >= 0.99 && shade(color);
      if (!next) return [arg];
      const beside = (j: number) => {
        const other = stops[j], from = place(i), to = other ? place(j) : NaN;
        return other && other.a < 0.99 && from !== to && !isNaN(from + to) ? [`${format({ ...color, a: 1 - 0.1 * (1 - other.a) })} ${+(from + (to - from) * 0.1).toFixed(2)}%`] : [];
      };
      return [...beside(i - 1), visit(arg, "scrim", () => next), ...beside(i + 1)];
    }).join(", ")})`;
  }).join(", ");
}

/** Whether a background is a gradient laid over photos of its own. It was made for them, as a layer drawn over a photo is, unless it fades into the page. */
function overOwnPhoto(image: string) {
  if (!image.includes("url(") || !image.includes("gradient(")) return false;
  const urls = [...image.matchAll(/url\("([^"]+)"\)/g)].map((match) => match[1]);
  if (!urls.length || !urls.every((url) => images.isPhoto(url))) return false;
  const page = hex(fromOklch(model!.bg));
  let fades = false;
  visit(image, "scrim", (color) => { if (color.a >= 0.99 && contrast(hex(color), page) <= 1.05) fades = true; return null; });
  return !fades;
}

/** A see-through background drawn by a ::before or ::after box: a gradient or a partly see-through color. */
function tint(style: CSSStyleDeclaration): Shade | null {
  if (style.display === "none") return null;
  const color = parseColor(style.backgroundColor), image = style.backgroundImage;
  const tinted = (color && color.a > 0 && color.a < 1) || (/gradient\(/.test(image) && !/url\(/.test(image));
  return tinted ? { color: style.backgroundColor, image } : null;
}

/**
 * Whether a picture inside the box fills most of it, like a hero's background video: an ::after
 * box is drawn over the box's children, so a scrim there lies on the video.
 */
function filled(el: Element) {
  const box = el.getBoundingClientRect(), area = box.width * box.height;
  if (!area) return false;
  return pictures.some((p) => p.el !== el && holds(el, p.el) && drawn(p.el) && (p.right - p.left) * (p.bottom - p.top) >= area * 0.6);
}

/** Rules for elements' ::before and ::after layers, like scrims put back, one sheet for each document or shadow root. */
const layerSheets = new Map<Root, HTMLStyleElement>();
const layerIds = new Map<Element, string>();
const layerKept = new Set<Element>();
let layerCount = 0;

/** Adds a rule for one of an element's ::before or ::after layers. */
function layerRule(el: Element, layer: Layer | "::placeholder", body: string) {
  let id = layerIds.get(el);
  if (!id) {
    id = String(++layerCount);
    layerIds.set(el, id);
    el.setAttribute("data-hexmix-layer", id);
  }
  const root = el.getRootNode() as Root;
  let sheet = layerSheets.get(root);
  if (!sheet) {
    sheet = Object.assign(document.createElement("style"), { textContent: "" });
    sheet.setAttribute("data-hexmix-ui", "");
    (root instanceof Document ? root.head ?? root.documentElement : root).append(sheet);
    layerSheets.set(root, sheet);
  }
  const rule = `[data-hexmix-layer="${id}"]${layer}{${body}}`;
  // Rewriting the text would make the browser read every earlier rule again.
  if (sheet.sheet) sheet.sheet.insertRule(rule, sheet.sheet.cssRules.length);
  else sheet.textContent += rule;
}

/**
 * A ::before or ::after scrim drawn over a picture, like the dark gradient a photo card lays over
 * its own photo under the headline, keeps its original colors as a box's own scrim does.
 */
function keepLayerScrims(el: Element, original: Original | undefined, style: CSSStyleDeclaration) {
  if (!original?.layers || layerKept.has(el)) return;
  // The box's own picture is under its layers wherever they're stacked; another picture is only under those drawn in front.
  const own = el.matches(pictureSelector) || !!coverURL(style);
  if (!own && !filled(el) && !pictureUnder(el, true)) return;
  for (const [layer, shade] of Object.entries(original.layers) as [Layer, Shade][]) {
    const now = getComputedStyle(el, layer);
    if (now.backgroundColor === shade.color && now.backgroundImage === shade.image) continue;
    // A layer put behind the page's contents, like a backdrop fading into a grid, isn't over another picture.
    if (!own && parseInt(now.zIndex) < 0 && !stacks(style)) continue;
    // Nor is one that lets nothing through, like a hero's backdrop painted under its artwork.
    if (!own && paintsSolid(shade.image)) continue;
    // Nor does one that ends in the page's own color, like a photo's soft edges: it's the page that shows there.
    if (!parseColor(shade.color)?.a && shade.image.includes("gradient(") && fadesIntoPage(shade.image)) continue;
    layerRule(el, layer, `background-color:${shade.color}!important;background-image:${shade.image}!important`);
    layerKept.add(el);
  }
}

/** Whether a box is drawn as one with everything in it, so a layer put behind its contents is still in front of what's under the box. */
const stacks = (style: CSSStyleDeclaration) => (style.zIndex !== "auto" && style.position !== "static") || /^(fixed|sticky)$/.test(style.position) || style.opacity !== "1" || style.transform !== "none" || style.filter !== "none" || style.isolation === "isolate";

/** Whether one of a background's gradients is solid all over, so nothing under it shows. */
function paintsSolid(image: string) {
  return splitLayers(image).some((layer) => {
    const stops: RGBA[] = [];
    // Read one by one, as `visit` passes over a color that is fully clear.
    if (/^\s*(linear|radial|conic)-gradient\(/.test(layer)) for (const [token] of layer.matchAll(tokensWithNames)) { const color = parseColor(token); if (color) stops.push(color); }
    return stops.length > 0 && stops.every((color) => color.a >= 0.99) && !/\btransparent\b/.test(layer);
  });
}

/** A fade or tint a ::before or ::after box draws in a dark area, like the end of a scrolling list, blends into that area. */
function mapLayers(el: Element, original: Original | undefined, map: (color: RGBA) => RGBA) {
  if (!original?.layers || layerKept.has(el)) return;
  for (const [layer, shade] of Object.entries(original.layers) as [Layer, Shade][]) {
    layerRule(el, layer, `background-color:${visit(shade.color, "background-color", map)}!important;background-image:${visit(shade.image, "background-image", map)}!important`);
    layerKept.add(el);
  }
}

/** A picture one of them draws in a dark area, like a grain over a section, stays as dark as the area. */
function mapLayerPictures(el: Element, original: Original | undefined, map: (color: RGBA) => RGBA) {
  for (const [layer, image] of Object.entries(original?.pictures ?? {}) as [Layer, string][]) {
    const next = visit(image, "background-image", map);
    if (next !== image && urlsIn(next) !== urlsIn(getComputedStyle(el, layer).backgroundImage)) layerRule(el, layer, `background-image:${next}!important`);
  }
}

/**
 * Recolors the solid background of a ::before or ::after box that still has the page's own color. CSS
 * can work one out from another, like `oklch(from var(--blue) .94 c h)`, which no rewritten rule changes.
 */
function mapFills(el: Element, original: Original | undefined, map: (color: RGBA) => RGBA) {
  if (!original?.fills) return;
  for (const [layer, fill] of Object.entries(original.fills) as [Layer, RGBA][]) {
    const now = parseColor(getComputedStyle(el, layer).backgroundColor), next = map(fill);
    if (now && hex(now) === hex(fill) && hex(next) !== hex(fill)) layerRule(el, layer, `background-color:${format(next)}!important`);
  }
}

/** Does the same for a line or tint one draws with a gradient. */
function mapTints(el: Element, original: Original | undefined, map: (color: RGBA) => RGBA) {
  if (!original?.layers || layerKept.has(el)) return;
  for (const [layer, { image }] of Object.entries(original.layers) as [Layer, Shade][]) {
    if (!image.includes("gradient(") || colorsIn(getComputedStyle(el, layer).backgroundImage).join() !== colorsIn(image).join()) continue;
    const next = visit(image, "background-image", map);
    if (next !== image) layerRule(el, layer, `background-image:${next}!important`);
  }
}

/**
 * A ::before or ::after box's dark shadow stays dark, as a box's own does. Its color can come from a
 * variable, which turns light with the palette's text color, and the shadow would glow over what's under it.
 */
function mapShadows(el: Element, original: Original | undefined, map: (color: RGBA) => RGBA) {
  if (!original?.shadows) return;
  for (const [layer, shadow] of Object.entries(original.shadows) as [Layer, string][]) {
    const next = visit(shadow, "box-shadow", map);
    if (colorsIn(getComputedStyle(el, layer).boxShadow).join() !== colorsIn(next).join()) layerRule(el, layer, `box-shadow:${next}!important`);
  }
}

/** Whether a ::before or ::after box is nearly as large as the inside of its element, borders and all. */
function fillsBox(look: CSSStyleDeclaration, el: HTMLElement) {
  const own = (sides: string[]) => (look.boxSizing === "border-box" ? 0 : sides.reduce((sum, side) => sum + (parseFloat(look.getPropertyValue(`border-${side}-width`)) || 0) + (parseFloat(look.getPropertyValue(`padding-${side}`)) || 0), 0));
  // An icon cut out of a color by a mask fills nothing. Text in a line has no inside of its own to measure.
  if (look.maskImage !== "none") return false;
  const width = el.clientWidth || el.offsetWidth, height = el.clientHeight || el.offsetHeight;
  return parseFloat(look.width) + own(["left", "right"]) >= width * 0.9 && parseFloat(look.height) + own(["top", "bottom"]) >= height * 0.9;
}

/** The color of the ::before or ::after box that fills an element behind its contents, if it has one. */
function layerFill(el: Element, at?: { x: number; y: number }): RGBA | null {
  const { behind: layer, glaze } = originals.get(el) ?? {};
  if (!layer) return null;
  if (glaze) {
    const sheet = getComputedStyle(el, "::after"), top = parseColor(sheet.backgroundColor), base = backFill(el, layer, at);
    return top && base && over({ ...top, a: top.a * parseFloat(sheet.opacity) }, base);
  }
  return backFill(el, layer, at);
}

function backFill(el: Element, layer: Layer, at?: { x: number; y: number }): RGBA | null {
  const style = getComputedStyle(el, layer), color = parseColor(style.backgroundColor);
  if (!paintsSolid(style.backgroundImage)) return color && color.a >= 0.99 ? color : null;
  // A gradient has its color at the point asked for, in the box it's placed in.
  const box = el.getBoundingClientRect(), edges = getComputedStyle(el);
  const frame = new DOMRect(box.left + parseFloat(edges.borderLeftWidth) + (parseFloat(style.left) || 0), box.top + parseFloat(edges.borderTopWidth) + (parseFloat(style.top) || 0), parseFloat(style.width), parseFloat(style.height));
  const there = gradientAt(style, frame, at ?? { x: box.left + box.width / 2, y: box.top + box.height / 2 });
  return there && there.a >= 0.99 ? { ...there, a: 1 } : null;
}

/** A box or a layer of one that fades the picture under it into the page's own color, like the soft edges of a hero photo. */
type PageFade = { el: Element; layer: Layer | null; image: string };
let fadeBoxes: PageFade[] = [], fadesFor: { model: unknown; list: PageFade[] } | null = null;

function pageFades() {
  if (!model) return [];
  if (fadesFor?.model !== model) fadesFor = { model, list: fadeBoxes.filter((fade) => fadesIntoPage(fade.image)) };
  return fadesFor.list;
}

/** Whether each of a background's gradients goes from the page's own color, solid, to fully clear. */
function fadesIntoPage(image: string) {
  const page = toOklab(fromOklch(model!.bg));
  return splitLayers(image).every((layer) => {
    if (!/^\s*(linear|radial)-gradient\(/.test(layer)) return false;
    const colors: RGBA[] = [];
    for (const [token] of layer.matchAll(tokensWithNames)) { const color = parseColor(token); if (color) colors.push(color); }
    const near = (color: RGBA) => { const lab = toOklab(color); return Math.hypot(lab.L - page.L, lab.a - page.a, lab.b - page.b) < 0.03; };
    return colors.some((color) => color.a >= 0.99) && colors.some((color) => color.a <= 0.02) && colors.every((color) => color.a <= 0.02 || near(color));
  });
}

/** The frame a fade is drawn in. */
function fadeFrame({ el, layer }: PageFade) {
  const box = el.getBoundingClientRect();
  if (!layer) return box;
  const style = getComputedStyle(el, layer), edges = getComputedStyle(el), size = (value: string) => parseFloat(value) || 0;
  return new DOMRect(box.left + size(edges.borderLeftWidth) + size(style.left), box.top + size(edges.borderTopWidth) + size(style.top), size(style.width), size(style.height));
}

/** The page's fades some text is on, from the bottom up. */
function fadesUnder(el: Element) {
  const rect = el.getBoundingClientRect(), x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
  return pageFades().filter((fade) => {
    const frame = fadeFrame(fade);
    if (x < frame.left || x > frame.right || y < frame.top || y > frame.bottom || holds(el, fade.el) || !fade.el.checkVisibility({ opacityProperty: true })) return false;
    return holds(fade.el, el) || !drawnOver(fade.el, el);
  });
}

/** What text is on where the page fades a photo into its own color: the photo's pixels there under the fade in its new color. */
function fadedPhoto(el: Element, picture: Element, slope?: Slope): RGBA | null {
  const fades = fadesUnder(el).filter((fade) => holds(fade.el, picture) || fade.el === picture || drawnOver(fade.el, picture));
  if (!fades.length) return null;
  const rect = el.getBoundingClientRect(), covers: number[] = [];
  const seen = (at: { x: number; y: number }) => {
    let solid = 0, top: RGBA = { r: 0, g: 0, b: 0, a: 0 };
    for (const fade of fades) {
      const style = getComputedStyle(fade.el, fade.layer), image = visit(fade.image, "background-image", mapColor);
      const color = gradientAt({ backgroundImage: image, backgroundSize: style.backgroundSize, backgroundAttachment: style.backgroundAttachment } as CSSStyleDeclaration, fadeFrame(fade), at);
      if (!color) return null;
      const a = color.a * parseFloat(style.opacity) * (fade.layer ? parseFloat(getComputedStyle(fade.el).opacity) : 1);
      solid = a + solid * (1 - a);
      if (solid) top = { ...over({ ...color, a: a / solid }, top), a: solid };
    }
    covers.push(solid);
    const under = photoAt(picture, at);
    return under ? [over(top, under)] : solid >= 0.6 ? [over(top, { r: 0, g: 0, b: 0, a: 1 }), over(top, { r: 255, g: 255, b: 255, a: 1 })] : null;
  };
  const middle = seen({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }), ends = textEnds(el).map(seen);
  // Where the fade hardly shows, the text is on the photo, as it was designed.
  if (!middle || Math.max(...covers) < 0.1) return null;
  if (slope) { slope.photo = true; slope.ends.push(...middle.slice(1), ...ends.flatMap((end) => end ?? [])); }
  return middle[0];
}

/** The solid box a photo fills, if it's see-through and fills one. */
function filledByPhoto(picture: Element) {
  const parent = visualParent(picture), box = parent && surfaceOf(parent);
  if (!box || box === document.body || box === document.documentElement || !images.seeThrough(pictureIn(picture))) return undefined;
  const [outer, inner] = [box, picture].map((el) => el.getBoundingClientRect());
  return inner.width * inner.height >= outer.width * outer.height * 0.95 ? box : undefined;
}

/**
 * What some text is on where it lies on a photo, at a few points of it, as the page had it and now.
 * The photo stays as it is, but a box that shows through it, or a see-through one drawn on it, may
 * have another color. Null when the photo's pixels aren't known.
 */
function photoSurfaces(el: Element, picture: Element) {
  const source = pictureIn(picture), parent = visualParent(picture);
  if (!images.copyOf(source) || !parent) return null;
  const now = effectiveBackground(parent), base = surfaceColors(source)?.before ?? (now && parseColor(originals.get(surfaceOf(parent))?.colors["background-color"] ?? ""));
  if (!now || !base) return null;
  const boxes: { before: RGBA; after: RGBA; frame: DOMRect; frosted: boolean; blur: number }[] = [];
  for (let node: Element | null = el; node && !holds(node, picture); node = visualParent(node)) {
    const style = getComputedStyle(node), after = parseColor(style.backgroundColor), before = parseColor(originals.get(node)?.colors["background-color"] ?? style.backgroundColor);
    if (after && before && (after.a || before.a) && !lettered(style)) boxes.push({ before, after, frame: node.getBoundingClientRect(), frosted: frosted.has(node), blur: parseFloat(style.backdropFilter.match(/blur\(([\d.]+)px/)?.[1] ?? "0") });
  }
  const fade = parseFloat(getComputedStyle(source).opacity), ends = textEnds(el), [left, right, top, bottom] = ends;
  const middle = { x: (left.x + right.x) / 2, y: (top.y + bottom.y) / 2 }, half = (right.x - left.x) / 4;
  const seen = (at: { x: number; y: number }) => {
    const color = photoAt(picture, at, true);
    const through = (below: RGBA) => (color ? over({ ...color, a: color.a * fade }, below) : below);
    const on = (below: RGBA, side: "before" | "after") => boxes.reduceRight((sum, box) => over(box[side], sum), through(below));
    return { before: on(base, "before"), after: on(now, "after") };
  };
  const surfaces = [middle, ...ends, { x: middle.x - half, y: middle.y }, { x: middle.x + half, y: middle.y }].map(seen);
  // Frosted glass shows a blend of all that lies behind it and as far beyond as its blur reaches.
  const pane = boxes.find((box) => box.frosted);
  if (pane) {
    const spread = pane.blur * 1.5, grid = [0.1, 0.3, 0.5, 0.7, 0.9], { left: x, top: y, width, height } = pane.frame;
    const spots = grid.flatMap((fx) => grid.map((fy) => seen({ x: x - spread + (width + spread * 2) * fx, y: y - spread + (height + spread * 2) * fy })));
    for (const side of ["before", "after"] as const) {
      const mean = (channel: "r" | "g" | "b") => spots.reduce((sum, spot) => sum + spot[side][channel], 0) / spots.length, blend = { r: mean("r"), g: mean("g"), b: mean("b"), a: 1 };
      for (const surface of surfaces) surface[side] = mix(surface[side], blend, 0.8, 1);
    }
  }
  return surfaces;
}

type PhotoLook = { copy: ImageData; box: DOMRect; fit: string; place: string };

/** A photo's small copy and how it's laid out, when it was downloaded. */
function photoLook(source: Element): PhotoLook | null {
  const style = getComputedStyle(source), image = source instanceof HTMLImageElement, url = image ? null : coverURL(style);
  const copy = image ? copyOf(source) : url ? images.sampleOf(url) : null;
  return copy && { copy, box: source.getBoundingClientRect(), fit: image ? style.objectFit : style.backgroundSize, place: image ? style.objectPosition : style.backgroundPosition };
}

const copyOf = (source: Element) => once(remembered().copies, source, images.copyOf);

/** A photo's own color at a point on the screen, when it was downloaded and it's known how it's laid out. */
function photoAt(picture: Element, at: { x: number; y: number }, clear = false): RGBA | null {
  const source = picture instanceof HTMLPictureElement ? picture.querySelector("img") : picture, look = source && once(remembered().photos, source, photoLook);
  if (!look) return null;
  const { copy, box, fit } = look;
  let fx = (at.x - box.left) / box.width, fy = (at.y - box.top) / box.height;
  if (fit === "cover") {
    const scale = Math.max(box.width / copy.width, box.height / copy.height), place = look.place.split(/\s+/).map((part) => (part.endsWith("%") ? parseFloat(part) / 100 : 0.5));
    const w = copy.width * scale, h = copy.height * scale;
    fx = (at.x - box.left - (box.width - w) * place[0]) / w;
    fy = (at.y - box.top - (box.height - h) * (place[1] ?? 0.5)) / h;
  } else if (!/^(fill|100% 100%|100%)$/.test(fit)) return null;
  const cx = Math.floor(fx * copy.width), cy = Math.floor(fy * copy.height);
  if (!(cx >= 0 && cy >= 0 && cx < copy.width && cy < copy.height)) return null;
  const [r, g, b, a] = copy.data.subarray((cy * copy.width + cx) * 4);
  return a >= 250 ? { r, g, b, a: 1 } : clear ? { r, g, b, a: a / 255 } : null;
}

/** Whether a box is a narrow fade into the page's own color, like the end of a scrolling row. It belongs to the page even where it crosses a photo. */
function edgeFade(el: Element, image: string) {
  if (!/^linear-gradient\(/.test(image) || image.includes("url(")) return false;
  const colors: RGBA[] = [], page = hex(fromOklch(model!.bg));
  visit(image, "scrim", (color) => (colors.push(color), null));
  // A stop that is fully clear isn't among the colors.
  if (!colors.some((color) => color.a >= 0.99) || colors.every((color) => color.a >= 0.99) || colors.some((color) => color.a > 0.05 && contrast(hex(color), page) > 1.05)) return false;
  const { width, height } = el.getBoundingClientRect();
  return Math.min(width, height) <= 120;
}

function scrim(el: Element, original: Original) {
  const color = parseColor(original.colors["background-color"]), image = original.colors["background-image"];
  // A gradient over a solid color of the box's own doesn't let the picture through.
  const solid = color ? color.a * (dimmed.has(el) ? parseFloat(getComputedStyle(el).opacity) : 1) : 0;
  const tinted = color && color.a > 0 ? solid < 1 : /gradient\(/.test(image) && !/url\(/.test(image);
  if (edgeFade(el, image) || (!color?.a && image.includes("gradient(") && fadesIntoPage(image))) return false;
  // Nor does a see-through layer over a solid gradient of the box's own.
  if (splitLayers(image).length > 1 && paintsSolid(image)) return false;
  // Nor does a gradient that is solid where the box's middle is, like a banner's that only clears beside its words.
  if (!color?.a && tinted && !/^rgba?\(/.test(image)) {
    const box = el.getBoundingClientRect(), style = getComputedStyle(el), middle = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    const there = gradientAt({ backgroundImage: image, backgroundSize: style.backgroundSize, backgroundAttachment: style.backgroundAttachment } as CSSStyleDeclaration, box, middle);
    if (there && there.a >= 0.99 && !(pictureUnder(el, true) instanceof HTMLCanvasElement)) return false;
  }
  if (tinted && color?.a && dimsCard(el, color)) return false;
  // Nor does a color that is nearly solid.
  const picture = solid < 0.9 ? pictureUnder(el, true) : null;
  // Nor does one over a solid box that hides the picture, like the black one over a video that can't play.
  return !!tinted && !!((picture && !layerOver(picture, el, el.getBoundingClientRect(), 0.99)) || backdrop(el, color));
}

/** Whether a see-through layer dims a whole card, with a photo only in a part of it, into the color of the section the card lies on. */
const dimsCard = (el: Element, color: RGBA) => !!dimmedCard(el, color);

/** A layer that dims a card into its section dims it less where the two are closer than they were, so the card can still be seen. */
function keepDimmed(el: Element, original: Original | undefined, computed: CSSStyleDeclaration) {
  const color = original && parseColor(original.colors["background-color"]), opacity = parseFloat(computed.opacity);
  if (!color?.a || color.a * opacity >= 0.99 || color.a * opacity < 0.05) return;
  const card = dimmedCard(el, color), fill = card && parseColor(getComputedStyle(card).backgroundColor), section = card && effectiveBackground(visualParent(card)), now = parseColor(computed.backgroundColor);
  if (!fill || !section || !now) return;
  const shows = (fade: number) => contrast(hex(over({ ...now, a: now.a * fade }, over(fill, section))), hex(section)) >= 1.25;
  let fade = opacity;
  while (fade > 0.05 && !shows(fade)) fade -= 0.05;
  if (fade < opacity) setInline(el, "opacity", Math.max(0, fade).toFixed(2));
}

/** The card such a layer dims, or null. */
function dimmedCard(el: Element, color: RGBA) {
  if (el.childElementCount || el.textContent?.trim()) return null;
  const around = visualParent(el), card = around && surfaceOf(around), fill = card && parseColor(originals.get(card)?.colors["background-color"] ?? "");
  const below = card && visualParent(card), section = below && originals.get(surfaceOf(below))?.colors["background-color"], solid = { ...color, a: 1 };
  const ground = parseColor(section ?? "");
  if (!fill || !ground || ground.a < 0.99 || hex(ground) !== hex(solid) || contrast(hex(fill), hex(solid)) < 1.5) return null;
  const box = el.getBoundingClientRect(), picture = pictureUnder(el, true)?.getBoundingClientRect();
  return !picture || picture.width * picture.height < box.width * box.height * 0.8 ? card : null;
}

/** Whether a box keeps its own background: a box a canvas fills, or a see-through layer that keepScrim keeps. */
function keepsBackground(el: Element) {
  const original = originals.get(el);
  if (!original) return false;
  return backsCanvas(el) || scrim(el, original);
}

/** Whether a canvas or a video fills the box, from inside it or, when the box is empty, laid over it. */
function backsCanvas(el: Element) {
  if ((parseColor(originals.get(el)?.colors["background-color"] ?? "")?.a ?? 0) <= 0.5) return false;
  if (el instanceof HTMLVideoElement) return barsBlack(parseColor(originals.get(el)!.colors["background-color"])!);
  const canvases = (el.hasChildNodes() ? el : el.parentElement)?.querySelectorAll<HTMLCanvasElement | HTMLVideoElement>("canvas, video") ?? [];
  return Array.from(canvases).some((canvas) => canvasBox(canvas) === el);
}

/** A see-through dark layer covering the window, like the backdrop behind a dialog. */
function backdrop(el: Element, color: RGBA | null) {
  if (!color || color.a <= 0 || color.a >= 1 || toOklch(color).l > 0.3) return false;
  const box = el.getBoundingClientRect();
  const covered = Math.max(0, Math.min(box.right, innerWidth) - Math.max(box.left, 0)) * Math.max(0, Math.min(box.bottom, innerHeight) - Math.max(box.top, 0));
  return covered >= innerWidth * innerHeight * 0.9;
}

function solidPicture(picture: Element, text: Element) {
  if (picture instanceof HTMLVideoElement) return true;
  if (picture instanceof HTMLCanvasElement) return !!canvasBox(picture);
  const image = picture instanceof HTMLPictureElement ? picture.querySelector("img") : picture;
  if (!(image instanceof HTMLImageElement)) return false;
  // A JPEG has no see-through parts; a picture cropped to fill its box, like a hero, is a photo.
  if (/\.jpe?g(\?|#|$)/i.test(image.currentSrc) || getComputedStyle(image).objectFit === "cover") return true;
  const box = picture.getBoundingClientRect(), surface = surfaceOf(text).getBoundingClientRect();
  return box.width * box.height >= surface.width * surface.height * 0.8;
}

/**
 * The box a canvas fills, when the box has its own solid background, like a hero drawn in 3D with a
 * dark color behind it while it loads. The canvas is the hero's artwork, and the box is its backdrop.
 * So is an empty box of the same size laid under the canvas, like the fill of a card drawn by a shader,
 * and the black box around a video.
 */
function canvasBox(canvas: HTMLCanvasElement | HTMLVideoElement): Element | null {
  // One that isn't shown, like an effect that never started, leaves the box as it is.
  if (!canvas.checkVisibility({ opacityProperty: true })) return null;
  const inner = canvas.getBoundingClientRect();
  // A video hides the color under it, which is the site's own, unless it's the black of its bars.
  const solid = (el: Element) => {
    const fill = parseColor(originals.get(el)?.colors["background-color"] ?? "");
    return !!fill && fill.a > 0.5 && (canvas instanceof HTMLCanvasElement || barsBlack(fill));
  };
  let layer: Element = canvas;
  // Wrappers the canvas fills lead to the box.
  for (let box = visualParent(canvas); box && box !== document.body && box !== document.documentElement; layer = box, box = visualParent(box)) {
    for (let under = layer.previousElementSibling; under; under = under.previousElementSibling) {
      if (under.hasChildNodes() || !solid(under)) continue;
      const outer = under.getBoundingClientRect();
      if (covers(inner, outer) && covers(outer, inner) && laidUnder(under, layer)) return under;
    }
    // The canvas covers nearly all of the box, not just a corner of it, like a wave off to one side. A wrapper with no size of its own says nothing.
    const frame = box.getBoundingClientRect();
    if (!frame.width || !frame.height) continue;
    if (!covers(inner, frame)) return null;
    if (solid(box)) return box;
    // Behind this one is a gradient, not a box further out.
    if ((originals.get(box)?.colors["background-image"] ?? getComputedStyle(box).backgroundImage).includes("gradient(")) return null;
  }
  return null;
}

/** Whether a color is the black that shows beside a video, or before it plays. */
const barsBlack = (fill: RGBA) => toOklch(fill).l < 0.2 && toOklch(fill).c < 0.03;

/** Whether one box covers nearly all of another. */
function covers(over: DOMRect, box: DOMRect) {
  const width = Math.min(over.right, box.right) - Math.max(over.left, box.left);
  const height = Math.min(over.bottom, box.bottom) - Math.max(over.top, box.top);
  return width > 0 && height > 0 && width * height >= box.width * box.height * 0.9;
}

/** Whether a box taken out of the flow is stacked under a later one beside it. */
function laidUnder(under: Element, over: Element) {
  const style = getComputedStyle(under);
  return /^(absolute|fixed)$/.test(style.position) && (parseInt(style.zIndex) || 0) <= (parseInt(getComputedStyle(over).zIndex) || 0);
}

let sampler: CanvasRenderingContext2D | null = null;

/** What text in an element is drawn on, or null on a picture that keeps its colors, or one that can't be read. */
function textSurface(el: Element, originalContrast: number, style = getComputedStyle(el), slope?: Slope): RGBA | null {
  const box = el.getBoundingClientRect();
  const tints: RGBA[] = [];
  if (slope) slope.hues = undefined;
  let bg = effectiveBackground(el, { x: box.left + box.width / 2, y: box.top + box.height / 2 }, style, slope, tints);
  let picture = bg && pictureUnder(el);
  // Text laid over a box filled by a background picture, like a menu over a hero, is on the picture,
  // as text inside the box is.
  const url = picture && !picture.matches(pictureSelector) ? coverURL(getComputedStyle(picture)) : null;
  // A picture that isn't one, like an error page in its place, shows only its box's color.
  const broken = !!url && images.isBroken(url);
  const average = url ? images.averageOf(url) : null;
  if (url !== null) {
    // A picture that barely covers its box, like a thin grid, leaves the text on the box's color.
    if (!broken && !(average && average.a < 0.5)) { bg = average && { ...average, a: 1 }; if (slope) slope.textured = true; }
  } else if (picture && !broken) {
    const source = picture instanceof HTMLPictureElement ? picture.querySelector("img") : picture;
    const soft = source && softened(source) ? parseFloat(getComputedStyle(source).opacity) : 1;
    const look = (spot?: DOMRect) => { const color = pictureColor(picture!, el, spot); return color && { ...color, a: color.a * soft }; }, seen = look();
    // A picture that isn't recolored, like a photo, keeps its colors, and text on it was designed for them.
    if (seen && seen.a >= 0.5 * soft && !(source && images.drawable(source))) bg = null;
    // Where a recolored picture can be read, its own color is the surface; transparent spots show
    // what's under the picture, which isn't always what's under the text.
    else if (seen) {
      // A canvas's box keeps its own color, though it may not have been given it back yet.
      const back = picture instanceof HTMLCanvasElement ? canvasBox(picture) : null;
      const under = (back && parseColor(originals.get(back)!.colors["background-color"])) || effectiveBackground(visualParent(picture)) || bg!;
      bg = over(seen, under);
      // How well the text could be read was worked out without the picture.
      const had = slope && source && images.drawable(source) ? pictureColor(picture, el, undefined, true) : null;
      if (slope && had && had.a >= 0.5) slope.on = had;
      // A blurred picture is a backdrop, whose colors change along the text.
      if (slope && source && softened(source)) for (let i = 0; i < 10; i++) {
        const spot = new DOMRect(box.left + (box.width * (i % 5)) / 5, box.top + box.height * (i < 5 ? 0.2 : 0.8), box.width / 5, 1), color = look(spot);
        if (color) (slope.hues ??= []).push(over(color, under));
      }
    }
    // A picture the page can't read is taken to be solid when it's a video, or an image that is a
    // JPEG or fills the text's surface, or when the text was hard to read on its background alone.
    // Otherwise it may be transparent, like a canvas effect, and the text sits on the background.
    // A canvas is more often an effect: text that could be read without it is on the background.
    else if (solidPicture(picture, el) || originalContrast < (picture instanceof HTMLCanvasElement ? 2 : 3)) bg = null;
    // Through one that shows nothing there, the text is on whatever is under it.
    if (bg && picture instanceof HTMLCanvasElement && !(seen && seen.a >= 0.05)) picture = null;
  }
  // Text laid over a box that isn't one of its own, like a form field's label over the field, is on that box.
  const between = bg && !picture ? boxBetween(el) : null;
  if (slope && between) slope.on = between.before;
  if (between && bg) bg = over(between.after, bg);
  // A glow under the text shows over its box.
  if (bg && !picture && !between) for (const glow of glowsUnder(el, box)) {
    const look = getComputedStyle(glow), frame = glow.getBoundingClientRect(), faded = parseFloat(look.opacity);
    const painted = gradientsOf(look.backgroundImage, look);
    const shine = (at: { x: number; y: number }, below: RGBA) => { const color = gradientAt(painted, frame, at); return color ? over({ ...color, a: color.a * faded }, below) : below; };
    // One with a color of its own is all that shows there, now and before, when everything painted on it can be read.
    const base = boxColors(glow), had = originals.get(glow)?.colors["background-image"], at = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    if (base && base.after.a * faded >= 0.99 && gradientAt(painted, frame, at)) {
      bg = { ...base.after, a: 1 };
      const lit = had && slope ? gradientAt(gradientsOf(had, look), frame, at) : null;
      if (slope) { slope.ends.length = 0; slope.on = lit ? over(lit, base.before) : base.before; }
    }
    // A stripe behind the middle of large letters leaves what's under it showing above and below.
    if (slope && frame.height < box.height * 0.7) {
      const below = bg, half = Math.max(0, Math.min(box.width, frame.width) / 2 - 4);
      for (const dx of [-half, -half / 2, 0, half / 2, half]) slope.ends.push(shine({ x: at.x + dx, y: frame.top + frame.height / 2 }, below));
      slope.part = true;
      slope.box = glow;
      continue;
    }
    if (slope) { const below = bg; slope.ends = textEnds(el).map((end, i) => shine(end, slope.ends[i] ?? below)); slope.box ??= glow; }
    bg = shine(at, bg);
  }
  // See-through boxes of the text's own are over all of that, but not over a box that isn't one of its own.
  if (bg && tints.length && !between) { bg = tinted(bg, tints); if (slope) slope.ends = slope.ends.map((end) => tinted(end, tints)); }
  // The gradient's ends only count while it's what the text is on.
  if (slope && (picture || between)) { slope.box = null; slope.ends.length = 0; if (picture) slope.fade = 1; if (slope.hues) slope.ends.push(...slope.hues); }
  if (bg && hazes.length && !between) {
    const hit = { x: box.left + box.width / 2, y: box.top + box.height / 2 }, clear = bg;
    const soft = (at: { x: number; y: number }) => hazeAt(el, picture, at, clear);
    const middle = soft(hit);
    if (middle) {
      if (slope) for (const dx of [-0.45, 0.45]) { const end = soft({ x: hit.x + box.width * dx, y: hit.y }); if (end) slope.ends.push(end.after); }
      if (slope?.on) slope.on = hazeAt(el, picture, hit, slope.on)!.before;
      bg = middle.after;
    }
  }
  if (!bg && pageFades().length) { const photo = picture ?? surfaceOf(el); bg = fadedPhoto(el, photo, slope); }
  return bg;
}

/** The color a see-through color makes on a surface, blended as browsers do. */
function over(color: RGBA, surface: RGBA): RGBA {
  const blend = (channel: "r" | "g" | "b") => surface[channel] + (color[channel] - surface[channel]) * color.a;
  return { r: blend("r"), g: blend("g"), b: blend("b"), a: 1 };
}

/** Boxes whose filter changes the colors of everything in them, like a muted app window drawn in a hero. */
let filters = new Map<Element, string>();
/** Boxes that are partly see-through as a whole. */
const dimmed = new Set<Element>();
/** Boxes a gradient mask fades out, like a picture of an app that ends softly. */
const masked = new Set<Element>();
/** Boxes that blur what's behind them, which can be a pattern or a drawing whose color isn't known. */
const frosted = new Set<Element>();
const colorFilter = /\b(?:brightness|contrast|saturate|grayscale|invert)\(/;
/** What those filters do to a color, where the text being checked is. */
let lens: ((color: RGBA) => RGBA) | null = null;

/** Runs a check of an element's contrast with its colors seen through the filters over it. */
function throughFilters<T>(el: Element, check: () => T): T {
  const over: string[] = [];
  if (filters.size) for (let box: Element | null = el; box; box = visualParent(box)) { const filter = filters.get(box); if (filter) over.push(filter); }
  if (!over.length) return check();
  const outer = lens;
  lens = (color) => over.reduce(filtered, color);
  try { return check(); } finally { lens = outer; }
}

/** A solid color after a CSS filter's brightness, contrast and saturation, which browsers clamp after each step. */
function filtered(color: RGBA, filter: string): RGBA {
  let { r, g, b } = color;
  const clamp = (v: number) => Math.min(255, Math.max(0, v));
  for (const [, name, value] of filter.matchAll(/\b(brightness|contrast|saturate|grayscale|invert)\(([\d.]+)\)/g)) {
    const k = +value, gray = 0.213 * r + 0.715 * g + 0.072 * b, kept = name === "grayscale" ? 1 - Math.min(1, k) : k;
    const change = (v: number) => clamp(name === "brightness" ? v * k : name === "contrast" ? (v - 127.5) * k + 127.5 : name === "invert" ? v * (1 - 2 * k) + 255 * k : gray + (v - gray) * kept);
    [r, g, b] = [change(r), change(g), change(b)];
  }
  return { r, g, b, a: color.a };
}

/** The contrast of a color on a surface as it's seen, with the surface showing through a see-through color. */
function seenContrast(color: RGBA, surface: RGBA, fade = 1) {
  const ink = over(fade < 1 ? { ...color, a: color.a * fade } : color, surface);
  return lens ? contrast(hex(lens(ink)), hex(lens(surface))) : contrast(hex(ink), hex(surface));
}

/** A color that reaches a contrast on every surface its text is on: the same one made less see-through if that's enough, or else the palette's text or background color, or black or white. Null if it's fine as it is. */
function readableColor(fg: RGBA, surfaces: RGBA[], goal: number, fade = 1, faded = 0, veil?: Veil | null): string | null {
  // Faded text has a goal as it's seen now too. It may be on its way in, so the goal at full strength stays.
  const least = (color: RGBA) => Math.min(...surfaces.map((surface) => Math.min(seenContrast(color, surface), faded ? seenContrast(color, surface, fade) * (goal / faded) : Infinity, veil ? throughVeil(color, surface, veil.after, veil.fade) * (goal / veil.goal) : Infinity)));
  // A rounding step short of the goal isn't.
  if (least(fg) >= goal - 0.05) return null;
  for (let a = Math.ceil(fg.a * 20 + 0.01) / 20; fg.a < 1 && a <= 1; a = Math.round(a * 20 + 1) / 20) if (least({ ...fg, a }) >= goal) return format({ ...fg, a });
  const candidates = [palette!.text, palette!.background, "#000000", "#ffffff"].map((color) => ({ color, contrast: least(parseColor(color)!) }));
  return (candidates.find((c) => c.contrast >= goal) ?? candidates.reduce((a, b) => (a.contrast > b.contrast ? a : b))).color;
}

/**
 * The picture's color where the text is drawn: transparent where the picture leaves the spot
 * empty, or undefined when the browser doesn't let the page read the picture.
 */
function pictureColor(picture: Element, text: Element, spot?: DOMRect, before = false): RGBA | undefined {
  const source = picture instanceof HTMLPictureElement ? picture.querySelector("img") : picture;
  // A recolored image is drawn from its copy; its own pixels are the original ones.
  const drawn: CanvasImageSource | null = (source && images.drawable(source)) ?? (source as CanvasImageSource | null);
  let width = 0, height = 0;
  if (drawn instanceof HTMLImageElement && drawn.complete) [width, height] = [drawn.naturalWidth, drawn.naturalHeight];
  else if (source instanceof HTMLCanvasElement) [width, height] = [source.width, source.height];
  else if (source instanceof HTMLVideoElement && source.readyState >= 2) [width, height] = [source.videoWidth, source.videoHeight];
  if (!width || !height) return undefined;
  const box = source!.getBoundingClientRect(), at = spot ?? text.getBoundingClientRect();
  if (!box.width || !box.height) return undefined;
  // Where the text's middle falls in the picture's own pixels, following object-fit.
  const fit = getComputedStyle(source!).objectFit;
  const kx = width / box.width, ky = height / box.height;
  const scale = fit === "cover" ? Math.min(kx, ky) : fit === "contain" ? Math.max(kx, ky) : fit === "none" ? 1 : 0;
  const point = (fx: number) => {
    const x = at.left + at.width * fx, y = at.top + at.height / 2;
    return scale ? [width / 2 + (x - box.left - box.width / 2) * scale, height / 2 + (y - box.top - box.height / 2) * scale] : [(x - box.left) * kx, (y - box.top) * ky];
  };
  const copy = source && (before ? images.copyBefore(source) : copyOf(source));
  if (before && !copy) return undefined;
  if (copy) {
    const sum = { r: 0, g: 0, b: 0, a: 0 };
    for (const fx of [0.2, 0.5, 0.8]) {
      const [px, py] = point(fx), cx = Math.floor(px / width * copy.width), cy = Math.floor(py / height * copy.height);
      if (cx < 0 || cy < 0 || cx >= copy.width || cy >= copy.height) continue;
      const [r, g, b, a] = copy.data.subarray((cy * copy.width + cx) * 4);
      sum.r += r * a; sum.g += g * a; sum.b += b * a; sum.a += a;
    }
    return sum.a ? { r: sum.r / sum.a, g: sum.g / sum.a, b: sum.b / sum.a, a: sum.a / 255 / 3 } : { r: 0, g: 0, b: 0, a: 0 };
  }
  sampler ??= Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
  if (!sampler) return undefined;
  const sum = { r: 0, g: 0, b: 0, a: 0 };
  try {
    for (const fx of [0.2, 0.5, 0.8]) {
      const [px, py] = point(fx);
      if (px < 0 || py < 0 || px >= width || py >= height) continue;
      sampler.clearRect(0, 0, 1, 1);
      // Drawn whole and shifted rather than cropped: Chrome draws nothing for a cropped SVG image.
      sampler.drawImage(drawn!, -Math.floor(px), -Math.floor(py), width, height);
      const [r, g, b, a] = sampler.getImageData(0, 0, 1, 1).data;
      sum.r += r * a; sum.g += g * a; sum.b += b * a; sum.a += a;
    }
  } catch {
    // A picture from another site the page can't read leaves the sampler unreadable for good; the
    // next picture gets a fresh one.
    sampler = null;
    return undefined;
  }
  // A 3D canvas reads back empty between frames, so an empty canvas can't be told apart from one
  // that draws there.
  if (!sum.a) return source instanceof HTMLCanvasElement ? undefined : { r: 0, g: 0, b: 0, a: 0 };
  return { r: sum.r / sum.a, g: sum.g / sum.a, b: sum.b / sum.a, a: Math.min(1, sum.a / 255 / 3) };
}

/** How much a box is faded together with the text on it, what shows through both, and the contrast to keep as it's seen. */
type Veil = { fade: number; after: RGBA; goal: number };

/** The contrast of text on its box when both are faded onto what's behind them. */
const throughVeil = (color: RGBA, surface: RGBA, behind: RGBA, fade: number) =>
  seenContrast(over({ ...over(color, surface), a: fade }, behind), over({ ...surface, a: fade }, behind));

/** The picture that shows through a faded box some text is in. */
function throughFaded(el: Element) {
  const box = [...dimmed].find((box) => holds(box, el));
  return box ? pictureUnder(box, true) : null;
}

/** The veil over an element's text, when the box it's on is see-through as a whole, like a faded button. */
function veilOver(el: Element, ink: RGBA, on: RGBA): Veil | null {
  if (![...dimmed].some((box) => holds(box, el))) return null;
  let fade = 1;
  for (let node: Element | null = surfaceOf(el); node; node = visualParent(node)) {
    fade *= parseFloat(getComputedStyle(node).opacity);
    const parent = visualParent(node);
    if (!parent || (fade < 0.95 && surfaceOf(parent) === parent)) {
      const photo = parent && fade < 0.95 && fade > 0.1 ? pictureUnder(el) ?? throughFaded(el) : null, at = el.getBoundingClientRect();
      const pixel = photo && photoAt(photo, { x: at.left + at.width / 2, y: at.top + at.height / 2 });
      const behind = pixel ? { before: pixel, after: pixel } : parent && fade < 0.95 && fade > 0.1 ? surfaceColors(node) : null;
      return behind && { fade, after: behind.after, goal: Math.min(4.5, throughVeil(ink, on, behind.before, fade) * 1.05) };
    }
  }
  return null;
}

/** A light edge under dark letters blurs them once they're light, so a shadow stays on the side of the text it was on. */
function turnShadow(el: Element, ink: RGBA, color: RGBA, shadow: string | undefined) {
  if (!shadow || shadow === "none") return;
  const light = (c: RGBA) => toOklch(c).l, [text, page] = [palette!.text, palette!.background].map((c) => parseColor(c)!), now = getComputedStyle(el).textShadow;
  const next = visit(shadow, "ring", (c) => {
    const side = Math.sign(light(c) - light(ink));
    if (Math.abs(light(c) - light(ink)) < 0.25) return null;
    const away = side > 0 === light(text) > light(page) ? text : page;
    return (light(away) - light(color)) * side > 0.25 ? { ...away, a: c.a } : { ...(away === text ? page : text), a: c.a };
  });
  if (next !== now) setInline(el, "text-shadow", next);
}

function fixContrast(el: Element, originalContrast = 4.5, style = getComputedStyle(el)) {
  throughFilters(el, () => fixText(el, originalContrast, style));
}

function fixText(el: Element, originalContrast: number, style: CSSStyleDeclaration) {
  const fg = parseColor(style.color);
  if (!fg) return;
  // Along a gradient, the text may be harder to read at its ends than in its middle.
  const slope: Slope = { box: null, ends: [], fade: 1 };
  let bg = textSurface(el, originalContrast, style, slope);
  const own = parseColor(originals.get(el)?.colors.color ?? ""), letters = parseColor(style.webkitTextFillColor)?.a !== 0;
  if (own && letters) {
    const box = surfaceOf(el), fill = bg && once(remembered().fills, box, (box) => parseColor(getComputedStyle(box).backgroundColor)), glassy = !!fill && fill.a > 0.5 && fill.a < 0.99;
    const photo = bg ? (glassy ? pictureUnder(box, true) : null) : pictureUnder(el), on = photo && photoSurfaces(el, photo);
    if (on) {
      const had = Math.min(...on.map((s) => seenContrast(own, s.before))), has = Math.min(...on.map((s) => seenContrast(bg ? fg : own, s.after)));
      // Text designed for a photo keeps its color while that can be read as well as before.
      // What's beyond frosted glass shows through it more than can be worked out, so any loss counts.
      const glass = [...frosted].some((box) => holds(box, el));
      if (has < (glass ? Math.min(4.7, had * 0.999) : Math.min(4.5, had * 0.99))) {
        if (!bg) originalContrast = had;
        bg = on[0].after;
        slope.ends = on.slice(1).map((s) => s.after);
        slope.box = null;
        slope.glass = true;
        slope.back = filledByPhoto(photo);
      }
    }
  }
  // Where a mask fades a box out, what's behind the box comes through to the text.
  if (bg) for (const box of masked) if (holds(box, el)) {
    const left = maskAt(box, el), behind = left < 0.98 && left > 0.1 ? effectiveBackground(visualParent(box)) : null;
    if (behind) slope.ends.push(over({ ...bg, a: left }, behind));
  }
  // Pictures keep their colors, so text drawn on one keeps the color and the shadow it was designed with.
  if (!bg) {
    const before = originals.get(el)?.colors, shadow = before?.["text-shadow"];
    if (before && hex(fg) !== hex(parseColor(before.color)!)) setInline(el, "color", before.color);
    if (!letters) for (let box: Element | null = el; box && box !== document.body; box = visualParent(box)) {
      const look = getComputedStyle(box), was = originals.get(box)?.colors["background-image"];
      if (!lettered(look)) continue;
      if (was && look.backgroundImage !== was) setInline(box, "background-image", was);
      break;
    }
    // So does the outline of a see-through button there, when it's drawn in the text's color.
    const side = before?.["border-top-color"];
    if (side && side === before.color && (parseColor(before["background-color"])?.a ?? 0) < 0.5 && style.borderTopWidth !== "0px" && style.borderTopColor !== side) setInline(el, "border-color", side);
    if (shadow && shadow !== "none" && getComputedStyle(el).textShadow !== shadow) setInline(el, "text-shadow", shadow);
    return;
  }
  const before = originals.get(el), ink = before && parseColor(before.colors.color), on = before?.on && parseColor(before.on);
  // The contrast it had was worked out from its own boxes, without one stacked between them and the text.
  if (slope.on && ink) originalContrast = seenContrast(ink, over(slope.on, on || slope.on));
  if (parseColor(style.webkitTextFillColor)?.a === 0) return fixLetters(el, bg, on);
  const faded = slope.fade < 0.95 && slope.fade > 0.2 && ink && on ? Math.min(4.5, seenContrast(ink, on, slope.fade) * 1.05) : 0;
  const veil = ink && on ? veilOver(el, ink, on) : null;
  // On frosted glass, more of the contrast it had is kept, as what shows through can take some away.
  const glass = frosted.size > 0 && [...frosted].some((box) => holds(box, el) && (parseColor(getComputedStyle(box).backgroundColor)?.a ?? 0) < 0.9);
  // See-through letters are drawn a little fainter than their color, so those that were hard to read get a little more.
  const thin = ink && ink.a < 0.99 ? 1.06 : 1;
  const kept = originalContrast < 4.5 ? Math.min(4.5, originalContrast * thin) : originalContrast;
  const goal = slope.glass ? Math.min(glass ? 5.2 : 4.7, kept * (glass ? 1.15 : 1.05)) : Math.min(before?.tiny ? 6.5 : glass ? 5.6 : slope.photo ? 6 : slope.textured ? 5 : 4.5, kept), surfaces = [bg, ...slope.ends];
  let next = readableColor(fg, surfaces, goal, slope.fade, faded, veil);
  // A texture over the text and its box brings the two closer, which only a deeper box makes up for.
  if (kept >= 4.5 && !slope.ends.length && grained(el)) {
    const color = next ? parseColor(next)! : fg;
    deepen(surfaceOf(el), color, (fill) => seenContrast(color, fill) >= 8);
  }
  // So are dark letters where the page had light ones.
  const turned = goal < 4.5 && ink && on && toOklch(ink).l > toOklch(on).l && toOklch(next ? parseColor(next)! : fg).l < toOklch(bg).l;
  if (turned) next = readableColor(next ? parseColor(next)! : fg, surfaces, Math.min(4.5, goal * 1.12), slope.fade, faded, veil) ?? next;
  // Already as dark or as light as it gets, text on a faded box still needs another color of the box.
  if (!next && veil && throughVeil(fg, bg, veil.after, veil.fade) < veil.goal) next = format(fg);
  if (!next) {
    // Its color can have been right as the page's rules were rewritten, and its shadow still drawn for the one it had.
    if (ink && Math.sign(toOklch(ink).l - toOklch(on || slope.on || ink).l) !== Math.sign(toOklch(fg).l - toOklch(bg).l)) turnShadow(el, ink, fg, before!.colors["text-shadow"]);
    return;
  }
  setInline(el, "color", next);
  const color = parseColor(next)!;
  // Where no color can be read on a see-through photo, the box it fills gets its own color back: the photo was made for it.
  if (slope.glass && slope.back && surfaces.some((surface) => seenContrast(color, surface) < goal)) {
    const box = slope.back, had = originals.get(box)?.colors["background-color"];
    slope.back = undefined;
    if (had && getComputedStyle(box).backgroundColor !== had) { setInline(box, "background-color", had); return fixText(el, 4.5, style); }
  }
  if (faded && slope.ends.length) {
    if (surfaces.some((surface) => seenContrast(color, surface, slope.fade) < faded)) unfade(el, surfaceOf(el), slope.fade, (fade) => surfaces.every((surface) => seenContrast(color, surface, fade) >= faded));
  } else if (!slope.ends.length) {
    if (veil) {
      const box = surfaceOf(el);
      if (!deepen(box, color, (fill) => throughVeil(color, fill, veil.after, veil.fade) >= veil.goal)) unfade(el, null, veil.fade, (fade) => throughVeil(color, parseColor(getComputedStyle(box).backgroundColor) ?? bg, veil.after, fade) >= veil.goal);
    }
    else if (faded) {
      const box = surfaceOf(el), reads = (fill: RGBA) => seenContrast(color, fill, slope.fade) >= faded;
      if (!reads(bg) && !deepen(box, color, reads)) unfade(el, box, slope.fade, (fade) => seenContrast(color, bg, fade) >= faded);
    }
  }
  if (ink) turnShadow(el, ink, color, before!.colors["text-shadow"]);
  // A glow is see-through, so what's under it holds back how far one step moves the color.
  for (let tries = 0; slope.box && tries < 4 && !(slope.part && seenContrast(color, surfaces[0]) < goal) && surfaces.some((surface) => seenContrast(color, surface) < goal); tries++) {
    steepen(slope.box, color, surfaces, goal);
    slope.ends.length = 0;
    const now = textSurface(el, originalContrast, style, slope);
    if (!now) break;
    surfaces.splice(0, surfaces.length, now, ...slope.ends);
  }
}

/** How much a box's mask leaves of some text in it. */
function maskAt(box: Element, el: Element) {
  const style = getComputedStyle(box), at = el.getBoundingClientRect();
  const seen = gradientAt({ backgroundImage: style.maskImage, backgroundSize: style.maskSize, backgroundAttachment: "scroll" } as CSSStyleDeclaration, box.getBoundingClientRect(), { x: at.left + at.width / 2, y: at.top + at.height * 0.75 });
  return seen ? seen.a : 1;
}

/** Moves the color of a box away from the text on it, as little as it takes, where no color of text can be read through the fading. */
function deepen(box: Element, text: RGBA, reads: (fill: RGBA) => boolean): boolean {
  const style = getComputedStyle(box), fill = parseColor(style.backgroundColor), had = originals.get(box)?.colors["background-color"];
  if (!fill || fill.a < 0.99 || !had || style.backgroundImage !== "none" || box === document.body || box === document.documentElement) return false;
  if (reads(fill)) return true;
  const away = toOklch(text).l > 0.5 ? { r: 0, g: 0, b: 0, a: 1 } : { r: 255, g: 255, b: 255, a: 1 };
  for (let t = 0.05; t < 1; t += 0.05) {
    const next = mix(fill, away, t);
    if (!reads(next)) continue;
    nudged.set(hex(next), hex(parseColor(had)!));
    setInline(box, "background-color", format(next));
    return true;
  }
  return false;
}

/** Makes the box that fades some text on its surface less see-through, as little as it takes, where no color can be read through it. One that is fading in or out is left to it. */
function unfade(el: Element, surface: Element | null, fade: number, reads: (fade: number) => boolean) {
  const box = [...dimmed].find((box) => holds(box, el) && (!surface || (holds(surface, box) && box !== surface)));
  const own = box ? parseFloat(getComputedStyle(box).opacity) : 1;
  if (!box || box.getAnimations().length || Math.abs(own - fade) > 0.01) return;
  for (let a = own; a <= 1; a += 0.02) if (reads(a) || a >= 0.96) return setInline(box, "opacity", String(Math.min(1, +a.toFixed(2))));
}

/** Letters with no color of their own, drawn by a gradient cut to their shape: each of its colors stays as readable as it was, up to the same goal as text. */
function fixLetters(el: Element, surface: RGBA, on?: RGBA | null | "") {
  let box: Element | null = el;
  while (box && !lettered(getComputedStyle(box))) box = visualParent(box);
  const before = box && originals.get(box)?.colors["background-image"];
  if (!box || !on || !before || !before.includes("gradient(") || before.includes("url(")) return;
  const goals: number[] = [];
  visit(before, "x", (color) => (goals.push(Math.min(6, seenContrast(color, on))), null));
  const now = getComputedStyle(box).backgroundImage;
  let at = 0;
  const next = visit(now, "ring", (color) => {
    // Drawn letters are a little fainter than their color, the thinner the more.
    const goal = (goals[at++] ?? 1) * 1.05;
    if (seenContrast(color, surface) >= goal) return null;
    for (let t = 0.05; t <= 1; t += 0.05) for (const value of [0, 255]) {
      const moved = mix(color, { r: value, g: value, b: value, a: 1 }, t, color.a);
      if (seenContrast(moved, surface) >= goal) return moved;
    }
    // A see-through color can be too thin to reach it in any shade.
    for (let a = color.a + 0.02; color.a > 0.05 && a < 1; a += 0.02) if (seenContrast({ ...color, a }, surface) >= goal) return { ...color, a };
    // Nor a light one on a light surface, however solid: it needs another shade and to be more solid.
    const shade = contrast("#000000", hex(surface)) > contrast("#ffffff", hex(surface)) ? 0 : 255;
    for (let a = color.a + 0.02; color.a > 0.05 && a <= 1; a += 0.02) { const moved = mix(color, { r: shade, g: shade, b: shade, a: 1 }, 1, a); if (seenContrast(moved, surface) >= goal) return moved; }
    return null;
  });
  if (next !== now) setInline(box, "background-image", next);
}

/** Moves a gradient's colors away from the text on it, as little as it takes, where no one color of text can be read all along it. */
function steepen(box: Element, text: RGBA, surfaces: RGBA[], goal: number) {
  const away = toOklch(text).l > 0.5 ? { r: 0, g: 0, b: 0, a: 1 } : { r: 255, g: 255, b: 255, a: 1 };
  for (let t = 0.05; t < 1; t += 0.05) {
    // A little further than needed, as a page can have a texture over it that isn't counted.
    if (surfaces.some((surface) => seenContrast(text, mix(surface, away, t)) < goal * 1.05)) continue;
    setInline(box, "background-image", visit(getComputedStyle(box).backgroundImage, "background-image", (color) => mix(color, away, t, color.a)));
    return;
  }
}

const hasPlaceholder = (el: Element): el is Field => (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && !!el.placeholder;

/** A field's placeholder is text too: it stays as readable as it was, up to the same goal. */
function fixPlaceholder(el: Field, original: Original["placeholder"]) {
  const color = getComputedStyle(el, "::placeholder").color, fg = parseColor(color);
  if (!fg) return;
  const goal = Math.min(4.5, original?.contrast ?? 4.5), bg = textSurface(el, goal);
  const next = bg ? throughFilters(el, () => readableColor(fg, [bg], goal)) : original && original.color !== color ? original.color : null;
  if (next) layerRule(el, "::placeholder", `color:${next}!important`);
}

/**
 * Sites animate color changes; reading mid-transition colors would mislead the contrast check. The
 * rule outweighs a page's own important transitions, like a cookie banner's `#banner button`.
 */
const freezeSelector = ":not(#hexmix-a#hexmix-b#hexmix-c#hexmix-d#hexmix-e)";
const freezeRoots = () => roots().map((root) => {
  const freeze = Object.assign(document.createElement("style"), { textContent: `${freezeSelector},${freezeSelector}::before,${freezeSelector}::after{transition:none!important}` });
  freeze.dataset.hexmixUi = "";
  (root instanceof Document ? root.head : root).append(freeze);
  return freeze;
});
function withoutTransitions(task: () => void) {
  const freezes = freezeRoots();
  try { task(); } finally { void document.body?.offsetHeight; freezes.forEach((f) => f.remove()); }
}

/** Called before the next inline write. */
let beforeWrite: (() => void) | null = null;
/** Elements with a transition under way. */
const inTransition = () => document.getAnimations().flatMap((a) => (a instanceof CSSTransition && a.effect instanceof KeyframeEffect && a.effect.target ? [a.effect.target] : []));
const stillAttribute = "data-hexmix-still";
const stillRule = `${["", " "].flatMap((gap) => ["", "::before", "::after"].map((layer) => `[${stillAttribute}]${gap}${freezeSelector}${layer}`)).join(",")}{transition:none!important}`;

/**
 * withoutTransitions for a check that rarely changes anything and only writes inline styles.
 * Freezing makes the browser work out every element's style twice, so with no transition under way it
 * waits for the first write, and with transitions only inside `within`, just that part is frozen.
 */
function checkWithoutTransitions(within: Element[], task: () => void) {
  const moving = inTransition();
  if (!moving.length) {
    let freezes: HTMLStyleElement[] = [];
    beforeWrite = () => { beforeWrite = null; freezes = freezeRoots(); };
    try { task(); } finally {
      beforeWrite = null;
      if (freezes.length) { void document.body?.offsetHeight; freezes.forEach((f) => f.remove()); }
    }
    return;
  }
  const alone = defaults?.isConnected && moving.every((el) => within.some((box) => box.contains(el))) &&
    within.every((box) => box.getRootNode() === document && ![box, ...Array.from(box.querySelectorAll("*"))].some(shadowOf));
  if (!alone) return withoutTransitions(task);
  for (const box of within) box.setAttribute(stillAttribute, "");
  try { task(); } finally { void document.body?.offsetHeight; for (const box of within) box.removeAttribute(stillAttribute); }
}

function undo(keepReplacements: boolean) {
  endFollow();
  for (const edit of ruleEdits.splice(0).reverse()) edit.style.setProperty(edit.prop, edit.value, edit.priority);
  for (const { rule, selector } of selectorEdits.splice(0)) rule.selectorText = selector;
  if (styleTests.size) for (const root of roots()) root.querySelectorAll(`[${styleMark}]`).forEach((el) => el.removeAttribute(styleMark));
  styleTests.clear();
  for (const el of layerIds.keys()) el.removeAttribute("data-hexmix-layer");
  layerIds.clear();
  layerKept.clear();
  for (const sheet of layerSheets.values()) sheet.remove();
  layerSheets.clear();
  variableEdits.length = 0;
  // Copies the page made since the last change still carry the extension's declarations.
  for (const root of roots()) root.querySelectorAll('[style*="important"]').forEach(unclone);
  wroteOver.clear();
  for (const [el, value] of inlineEdits) {
    value === null ? el.removeAttribute("style") : el.setAttribute("style", value);
    written.set(el, value);
  }
  inlineEdits.clear();
  ownInline.clear();
  lately = null;
  processed = new WeakSet();
  surfaces = new WeakMap();
  photos = new WeakMap();
  blends = new WeakMap();
  cssPending.length = 0;
  skippedURLs.length = 0;
  cssPendingElements.clear();
  wantedRules = new WeakMap();
  if (!keepReplacements) {
    for (const [sheet, style] of replacements) { style.remove(); sheet.disabled = false; }
    replacements.clear();
    blocked.clear();
    defaults?.remove();
    defaults = null;
    for (const [meta, content] of themeMetas) content === null ? meta.remove() : (meta.content = content);
    themeMetas.clear();
    images.reset();
    imageBlocked.clear();
  }
}

async function storedOverrides(): Promise<Overrides> {
  if (!globalThis.chrome?.storage) return overrides;
  return (await chrome.storage.local.get(overridesKey()))[overridesKey()] ?? {};
}

async function clearPicks() {
  await globalThis.chrome?.storage?.local.remove(overridesKey());
  return palette ? apply(palette, {}) : status();
}

// Applying and handling page changes both await sheet fetches; running them one at a time
// keeps a sheet from being rewritten twice or with a stale palette.
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

function apply(nextPalette: Palette, nextOverrides?: Overrides) {
  return serial(() => applyNow(nextPalette, nextOverrides));
}

async function applyNow(nextPalette: Palette, nextOverrides?: Overrides) {
  palette = nextPalette;
  overrides = nextOverrides ?? (await storedOverrides());
  if (!stats) await scan();
  buildModel();
  const sheets = await readableSheets();
  const elements = pageElements();
  // With nothing moving, pictures are where they'll be; measured before anything is written, they cost no layout.
  const settled = !inTransition().length;
  if (settled) placePictures();
  passRoots = roots();
  passContent = { "::before": new Map(), "::after": new Map() };
  try { withoutTransitions(() => {
    undo(true);
    if (!settled) placePictures();
    images.begin();
    registered = propertyRules(sheets);
    writeDefaults(registered);
    for (const sheet of sheets) rewriteSheet(sheet);
    lately = null;
    // Glows come first, as text under or over one is fitted to the color it has.
    const lit = new Set(glows.map((glow) => glow.el));
    for (const el of lit) fixElement(el);
    for (const el of elements.slice(0, elementLimit)) if (!lit.has(el)) fixElement(el);
    images.considerIcons();
    themeSignature = signature();
  }); } finally { passRoots = passContent = null; }
  fixLater(elements.slice(elementLimit));
  applied = true;
  observe();
  return status();
}

// ---------- Following a drag ----------

/** Everything written with one value, and the page colors that value is made of. */
type Written<T> = { prop: string; value: string; keys: string[]; last: string; at: T[] };
/** What the last apply wrote, grouped so each step of a drag works each value out once. */
type Follow = {
  rules: Written<{ style: CSSStyleDeclaration; priority: string }>[];
  inline: Written<Element>[];
  /** The page color behind each color the last apply wrote. */
  from: Map<string, string>;
  /** What each page color is drawn as now. */
  now: Map<string, string>;
  freezes: HTMLStyleElement[];
};
let following: Follow | null = null;
/** Marks a page color that was drawn in a dark area. */
const inDarkMark = "dark ";
const mapKey = (key: string) => (key.startsWith(inDarkMark) ? mapInDark(parseColor(key.slice(inDarkMark.length))!) : mapColor(parseColor(key)!));

function startFollow(): Follow {
  const from = new Map([...nudged, ...produced]);
  for (const [color, key] of kept) if (!from.has(color)) from.set(color, `${inDarkMark}${key}`);
  const now = new Map<string, string>();
  const group = <T,>() => {
    const groups = new Map<string, Written<T>>();
    return {
      add(prop: string, value: string, at: T, keysOf: () => (string | undefined)[], last: () => string) {
        // Pictures are remade by the apply that ends the drag, or by the image engine.
        if (value.includes("url(")) return;
        const id = `${prop}\n${value}`;
        let found = groups.get(id);
        if (!found) {
          const keys = [...new Set(keysOf().filter((key): key is string => !!key))];
          groups.set(id, (found = { prop, value, keys, last: last(), at: [] }));
          for (const key of keys) now.set(key, hex(mapKey(key)));
        }
        if (found.keys.length) found.at.push(at);
      },
      list: () => [...groups.values()].filter((entry) => entry.at.length),
    };
  };
  const colors = (value: string, prop: string) => {
    const found: string[] = [];
    visit(value, prop, (color) => (found.push(hex(color)), null));
    return found;
  };
  const rules = group<{ style: CSSStyleDeclaration; priority: string }>(), inline = group<Element>();
  for (const { style, prop, value, priority } of ruleEdits) rules.add(prop, value, { style, priority }, () => colors(value, prop), () => visit(value, prop, mapColor));
  for (const [el, own] of ownInline) {
    for (const [prop, value] of own) inline.add(prop, value, el, () => colors(value, prop).map((color) => from.get(color)), () => value);
  }
  return { rules: rules.list(), inline: inline.list(), from, now, freezes: freezeRoots() };
}

function endFollow() {
  following?.freezes.forEach((freeze) => freeze.remove());
  following = null;
}

/**
 * Shows a palette quickly while the user drags a color. It redraws the colors the last apply wrote,
 * and doesn't measure the page again, so text and shapes keep the choices made for them until the
 * apply that ends the drag. The page's colors were already read, so only the palette's change.
 */
function follow(next: Palette) {
  return serial(async () => {
    if (!applied || !model) return;
    following ??= startFollow();
    const { rules, inline, from, now } = following;
    palette = next;
    model.target = targetsOf(next);
    mapped.clear();
    inks.clear();
    mappedText.clear();
    const changed = new Set<string>();
    for (const [key, last] of now) {
      const color = hex(mapKey(key));
      if (color === last) continue;
      now.set(key, color);
      changed.add(key);
    }
    lately = null;
    const moves = (entry: { keys: string[] }) => entry.keys.some((key) => changed.has(key));
    for (const entry of rules) {
      if (!moves(entry)) continue;
      const value = visit(entry.value, entry.prop, mapColor);
      if (value === entry.last) continue;
      entry.last = value;
      for (const { style, priority } of entry.at) style.setProperty(entry.prop, value, priority);
    }
    for (const entry of inline) {
      if (!moves(entry)) continue;
      const value = visit(entry.value, entry.prop, (color) => {
        const key = from.get(hex(color));
        return key ? { ...mapKey(key), a: color.a } : null;
      });
      if (value === entry.last) continue;
      entry.last = value;
      const page = wroteOver.get(`${entry.prop}:${entry.value}`);
      for (const el of entry.at) {
        const own = ownInline.get(el);
        // The page changed this element since, or removed it.
        if (!own?.has(entry.prop)) continue;
        const style = (el as HTMLElement).style;
        style.setProperty(entry.prop, value, "important");
        const kept = style.getPropertyValue(entry.prop);
        own.set(entry.prop, kept);
        written.set(el, el.getAttribute("style"));
        // A copy the page makes mid-drag carries this value.
        if (page) wroteOver.set(`${entry.prop}:${kept}`, page);
      }
    }
    writeDefaults(registered);
    images.follow();
  });
}

/**
 * A button's hover and focus colors come from the page's rewritten rules, and can be much darker or
 * lighter than its resting color its label was checked against. The label is checked again when
 * the button's state changes.
 */
function recheckState(event: Event) {
  if (!applied) return;
  const target = event.composedPath().find((node): node is Element => node instanceof Element && node.matches(interactive));
  if (!target) return;
  stateChanged.add(target);
  // Moving from one button to the next changes both; they are checked together.
  stateFrame ||= requestAnimationFrame(() => {
    stateFrame = 0;
    const targets = [...stateChanged].filter((el) => el.isConnected);
    stateChanged.clear();
    if (!applied || !targets.length) return;
    checkWithoutTransitions(targets, () => {
      for (const target of targets) for (const el of [target, ...target.querySelectorAll("*")]) if (hasText(el)) fixContrast(el, originals.get(el)?.textContrast);
    });
  });
}
const stateChanged = new Set<Element>();
let stateFrame = 0;
for (const type of ["pointerover", "pointerout", "focusin", "focusout"]) addEventListener(type, recheckState, true);

/** Starts over from the original page: after the user allows more sites, or when the page switches theme. */
function rescan(nextPalette?: Palette) {
  return serial(async () => {
    const current = nextPalette ?? palette;
    const kept = overrides;
    resetNow();
    return current ? applyNow(current, kept) : status();
  });
}

/** Elements past the first batch on very large pages are fixed in the background. */
function fixLater(elements: Element[]) {
  const run = ++generation;
  const step = (from: number) => {
    if (run !== generation || !applied || from >= elements.length) return;
    withoutTransitions(() => elements.slice(from, from + 2000).forEach((el) => el.isConnected && fixElement(el)));
    setTimeout(() => step(from + 2000), 0);
  };
  setTimeout(() => step(0), 0);
}

/** What the page's main surface looks like, to notice when the site switches its own theme. */
function signature() {
  return [document.documentElement, document.body].map((el) => el && `${getComputedStyle(el).backgroundColor} ${getComputedStyle(el).color}`).join("|");
}

function reset() {
  return serial(async () => resetNow());
}

function resetNow() {
  mark(null);
  generation++;
  observer?.disconnect();
  observer = null;
  clearInterval(ruleTimer);
  xlinkWatcher?.disconnect();
  xlinkWatched = new WeakSet();
  themeObserver?.disconnect();
  themeObserver = null;
  observed = new WeakSet();
  watchedRoots = [];
  withoutTransitions(() => undo(false));
  stats = null;
  applied = false;
  return status();
}

let forgetTimer = 0;
/**
 * Pages that swap content, like endless feeds, remove elements the extension changed. They are
 * restored and forgotten every few seconds, so a long visit doesn't keep them all; one the page
 * adds back is recolored as new.
 */
function forgetLater() {
  forgetTimer ||= window.setTimeout(() => {
    forgetTimer = 0;
    for (const [el, value] of inlineEdits) {
      if (el.isConnected) continue;
      value === null ? el.removeAttribute("style") : el.setAttribute("style", value);
      written.set(el, value);
      unmark(el);
      inlineEdits.delete(el);
      ownInline.delete(el);
    }
    for (const el of cssPendingElements) if (!el.isConnected) cssPendingElements.delete(el);
    images.forget();
  }, 5000);
}

let ruleTimer = 0;
/** The document and shadow roots being watched. */
let watchedRoots: Root[] = [];
/** Whether the extension made this change itself, by adding or removing its own elements. */
function ownChange(r: MutationRecord) {
  const own = (node: Node) => node instanceof Element && node.matches("[data-hexmix-ui], [data-hexmix-sheet]");
  return [...r.addedNodes, ...r.removedNodes].every(own) || !!(r.target as Element).closest?.("[data-hexmix-ui]");
}

// New content from single-page apps: rewrite new rules and fix new elements, including inside new shadow roots.
function observe() {
  if (!observer) {
    let pending = new Set<Element>();
    let restyled = new Set<Element>();
    /** Shapes whose colors aren't yet fitted to what they're drawn on. */
    let roughly = new Set<Element>();
    let reclassed = false;
    /** Set when a class changed: scripts often insert the rules for it at the same time. */
    let styled = false;
    /** Set when anything changed. */
    let stirred = false;
    let timer = 0;
    const flush = async () => {
      timer = 0;
      const elements = pending, changed = restyled, recheck = reclassed || elements.size > 0 || changed.size > 0;
      pending = new Set();
      restyled = new Set();
      const rough = roughly;
      roughly = new Set();
      reclassed = false;
      if (!applied) return;
      const sheets = await readableSheets();
      const wanted = recheck && skippedURLs.length ? takeWanted() : [];
      // Most changes, like a ticking clock's text or a class for a menu, leave nothing to recolor.
      const work = elements.size || changed.size || rough.size || wanted.length || (recheck && images.drawsFromCSS()) || sheets.some((sheet) => hasNewRules(sheet, true));
      if (work) withoutTransitions(() => {
        for (const sheet of sheets) rewriteSheet(sheet);
        lately = null;
        for (const el of rough) for (const prop of svgProps) removeInline(el, prop);
        for (const root of elements) {
          if (!root.isConnected) continue;
          for (const el of [root, ...Array.from(root.querySelectorAll("*"))]) {
            fixElement(el);
            shadowOf(el)?.querySelectorAll("*").forEach(fixElement);
          }
        }
        for (const el of changed) if (el.isConnected) restyle(el);
        // Rules skipped just now, for elements that weren't fixed yet, are looked at too.
        readWanted(wanted.concat(recheck && skippedURLs.length ? takeWanted() : []));
        if (recheck) images.recheckContent();
      });
      endFollow();
      observeRoots();
    };
    // A page that animates a drawing adds shapes in its own colors many times a second. They're
    // recolored before they're drawn. Fitting a color to what's under it takes longer, so when a whole
    // drawing arrives at once, only the first shapes get that here and the rest get it in the flush.
    const recolorShapes = (nodes: Element[], repainted: Element[]) => {
      if (!applied || !model) return;
      const shapes = nodes.filter((node) => node instanceof SVGElement && node.isConnected)
        .flatMap((node) => [node, ...Array.from(node.querySelectorAll("*"))])
        .concat(repainted.filter((el) => el.isConnected))
        .filter((el) => el.hasAttribute("style") || svgProps.some((name) => el.hasAttribute(name)));
      if (!shapes.length) return;
      const until = performance.now() + 8;
      withURLs(document.baseURI, true, () => {
        for (const el of shapes) {
          unclone(el);
          if (performance.now() < until) fixColors(el);
          else recolorRoughly(el);
        }
      });
      // The next step of a drag counts them in.
      endFollow();
    };
    /** Maps a shape's own colors without looking at what it's drawn on. */
    const recolorRoughly = (el: Element) => {
      if (shaping(el)) return;
      for (const prop of svgProps) {
        if (ownInline.get(el)?.has(prop)) continue;
        const color = parseColor((el as SVGElement).style.getPropertyValue(prop) || (el.getAttribute(prop) ?? ""));
        if (!color || color.a === 0) continue;
        setInline(el, prop, format({ ...mapColor(color), a: color.a }));
        roughly.add(el);
      }
    };
    // Waits for a burst of changes to settle, but never longer than a moment, so constant animation can't hold changes back.
    const schedule = (delay: number) => { if (!timer) timer = window.setTimeout(() => serial(flush), delay); };
    // A class or data attribute change on <html> or <body> that changes the page surface is a theme switch.
    themeObserver = new MutationObserver((records) => {
      if (!records.some((r) => r.attributeName !== "style") || signature() === themeSignature) return;
      themeSignature = signature();
      clearTimeout(timer);
      timer = window.setTimeout(() => rescan(), 50);
    });
    for (const el of [document.documentElement, document.body]) if (el) themeObserver.observe(el, { attributes: true });
    // Rules inserted by script, and shadow roots attached to elements already on the page, change
    // no element. A quick look finds nearly all of them; a full one finds the rest, every two seconds
    // while the page is changing and every ten while it's still.
    let looks = 0, undefinedCount = 0;
    ruleTimer = window.setInterval(() => {
      if (!applied || timer || document.hidden) return;
      const thorough = ++looks % (stirred ? 8 : 40) === 0;
      if (thorough) stirred = false;
      const count = document.querySelectorAll(":not(:defined)").length, upgraded = count < undefinedCount;
      undefinedCount = count;
      const classed = styled;
      styled = false;
      if ((thorough || upgraded) && roots().some((root) => !observed.has(root))) return schedule(0);
      watchedRoots = watchedRoots.filter((root) => root instanceof Document || root.host.isConnected);
      if (watchedRoots.some((root) => [...root.styleSheets, ...root.adoptedStyleSheets].some((sheet) => hasNewRules(sheet, thorough || classed)))) schedule(0);
    }, 250);
    observer = new MutationObserver((all) => {
      const records = all.filter((r) => r.type === "attributes" || !ownChange(r));
      if (!records.length) return;
      stirred = true;
      for (const r of records) {
        if (r.type !== "attributes") continue;
        const el = r.target as Element;
        if (el.closest("[data-hexmix-ui]")) continue;
        // A new class can make a skipped rule match, or give an image another CSS picture.
        if (r.attributeName === "class") {
          styled = true;
          reclassed ||= skippedURLs.length > 0 || images.drawsFromCSS();
          continue;
        }
        if (r.attributeName !== "style" && imageAttributes.includes(r.attributeName!)) {
          images.changed(el, r.attributeNamespace === "http://www.w3.org/1999/xlink" ? "xlink:href" : r.attributeName!);
          continue;
        }
        if (r.attributeName === "style") {
          const now = el.getAttribute("style");
          if (now === written.get(el)) continue;
          if (sameColors(now, r.oldValue)) {
            // A page that hides or moves an element may have rules that look for that.
            const own = styleTests.size ? ownInline.get(el) : null;
            if (own) markStyle(el, withoutOwn(el, own));
            continue;
          }
        }
        restyled.add(el);
      }
      const added = records.flatMap((r) => Array.from(r.addedNodes)).filter((node): node is Element => node instanceof SVGElement && !node.closest("[data-hexmix-ui]"));
      recolorShapes(added, records.flatMap((r) => (r.type === "attributes" && svgProps.includes(r.attributeName!) && r.target instanceof SVGElement && !ownInline.get(r.target)?.has(r.attributeName!) ? [r.target] : [])));
      if (records.every((r) => r.type === "attributes") && !restyled.size) {
        if (reclassed) schedule(250);
        return;
      }
      if (records.some((r) => r.removedNodes.length)) forgetLater();
      for (const r of records) for (const node of Array.from(r.addedNodes)) {
        if (!(node instanceof Element) || node.closest("[data-hexmix-ui]") || node.hasAttribute("data-hexmix-sheet")) continue;
        if (node instanceof HTMLLinkElement) node.addEventListener("load", () => schedule(100), { once: true });
        (node instanceof HTMLIFrameElement ? [node] : Array.from(node.querySelectorAll("iframe"))).forEach(watchFrame);
        pending.add(node);
      }
      schedule(250);
    });
  }
  document.querySelectorAll("iframe").forEach(watchFrame);
  observeRoots();
}

/** Frames load their own pages, so each one that loads after the palette is applied asks the extension to recolor it too. */
const watchedFrames = new WeakSet<HTMLIFrameElement>();
function watchFrame(frame: HTMLIFrameElement) {
  if (watchedFrames.has(frame)) return;
  watchedFrames.add(frame);
  frame.addEventListener("load", () => {
    if (applied) globalThis.chrome?.runtime?.sendMessage({ type: "recolor-frames" })?.catch(() => {});
  });
}

function observeRoots() {
  for (const root of roots()) {
    if (observed.has(root)) continue;
    observed.add(root);
    watchedRoots.push(root);
    observer!.observe(root instanceof Document ? root.documentElement : root, { childList: true, subtree: true, attributes: true, attributeOldValue: true, attributeFilter: ["style", "class", "fill", "stroke", "color", "bgcolor", ...imageAttributes.filter((a) => !a.includes(":"))] });
  }
}

// ---------- Picking an element ----------

function originalColorOf(el: Element) {
  const original = originals.get(el);
  const computed = getComputedStyle(el);
  const bgNow = computed.backgroundColor, bgBefore = original?.colors["background-color"] ?? bgNow;
  const useBackground = (parseColor(bgBefore)?.a ?? 0) > 0.5;
  const value = useBackground ? bgBefore : original?.colors.color ?? computed.color;
  const color = parseColor(value);
  if (!color) return null;
  return original ? hex(color) : produced.get(hex(color)) ?? hex(color);
}

/** The original color of a recolored picture under the pointer, such as a logo's brand color. */
async function pictureColorAt(el: Element, x: number, y: number) {
  try {
    if (el.matches("img, input[type=image], image")) {
      const color = await images.colorAt(el, x, y);
      return color ? hex(color) : null;
    }
    // A CSS picture: the element's own, or one showing through from behind it, such as a hero banner.
    for (let node: Element | null = el; node; node = visualParent(node)) {
      const style = getComputedStyle(node);
      if (style.backgroundImage.includes("url(")) {
        const color = await images.colorAt(node, x, y);
        if (color) return hex(color);
      }
      // Text and solid backgrounds are picked by their own color.
      if ((node === el && hasText(el)) || (parseColor(style.backgroundColor)?.a ?? 0) > 0.5) return null;
    }
    return null;
  } catch {
    return null;
  }
}

/** Ends a pick from outside the page, as Hexmix's own window does. */
const cancelPick = () => picking?.();

/** Lets the user click an element to give its color family a role. Resolves true once picked, false if cancelled. */
function pick(role: Role, label: string): Promise<boolean> {
  picking?.();
  let done: (picked: boolean) => void = () => {};
  const result = new Promise<boolean>((resolve) => { done = resolve; });
  const box = document.createElement("div");
  const hint = document.createElement("div");
  for (const node of [box, hint]) node.dataset.hexmixUi = "";
  box.style.cssText = "position:fixed;z-index:2147483647;pointer-events:none;outline:2px solid #0a84ff;outline-offset:1px;border-radius:2px;transition:all 60ms";
  hint.style.cssText = "position:fixed;z-index:2147483647;pointer-events:none;left:50%;top:12px;transform:translateX(-50%);padding:6px 10px;border-radius:6px;background:#1c1c1e;color:#fff;font:13px/18px -apple-system,BlinkMacSystemFont,'SF Pro Text',sans-serif;box-shadow:0 2px 8px rgb(0 0 0/.25)";
  hint.textContent = `Click an element to use ${label}. Press Esc to cancel.`;
  document.documentElement.append(box, hint);
  // composedPath reaches elements inside shadow roots, where event.target is only the host.
  const targetOf = (event: Event) => event.composedPath()[0] as Element;
  const move = (event: MouseEvent) => {
    const rect = targetOf(event).getBoundingClientRect();
    Object.assign(box.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
  };
  const click = async (event: MouseEvent) => {
    event.preventDefault();
    event.stopImmediatePropagation();
    const target = targetOf(event);
    stop();
    const key = (await pictureColorAt(target, event.clientX, event.clientY)) ?? originalColorOf(target);
    if (!key || !palette) return done(false);
    overrides = { ...overrides, [key]: role };
    await globalThis.chrome?.storage?.local.set({ [overridesKey()]: overrides });
    await apply(palette, overrides);
    done(true);
  };
  const keydown = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopImmediatePropagation();
    stop();
    done(false);
  };
  const block = (event: Event) => { event.preventDefault(); event.stopImmediatePropagation(); };
  const stop = () => {
    box.remove(); hint.remove();
    removeEventListener("mousemove", move, true);
    removeEventListener("click", click, true);
    removeEventListener("mousedown", block, true);
    removeEventListener("keydown", keydown, true);
    picking = null;
  };
  addEventListener("mousemove", move, true);
  addEventListener("click", click, true);
  addEventListener("mousedown", block, true);
  addEventListener("keydown", keydown, true);
  picking = () => { stop(); done(false); };
  return result;
}

// ---------- Showing what a role colors ----------

let marks: { el: Element; box: HTMLElement }[] = [];
const markLimit = 40;

/** The brand role a color of the page is drawn in, or null for the page's grays and its background. */
function roleOf(value: string | undefined): Role | null {
  const color = value ? parseColor(value) : null;
  if (!model || !color || color.a < 0.1) return null;
  const key = hex(color);
  if (overrides[key]) return brandRoles.includes(overrides[key]) ? overrides[key] : null;
  const lch = toOklch(color);
  if (key === model.bgKey || shadeOfPage(lch) || isNeutral(lch) || !model.clusters.length) return null;
  return nearestCluster(model.clusters, lch)!.role;
}

function placeMarks() {
  for (const { el, box } of marks) {
    const rect = el.getBoundingClientRect();
    Object.assign(box.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
  }
}

/**
 * Outlines what a brand role colors in the part of the page on screen, while the dock points at
 * its swatch. Null removes the outlines. Returns how many were drawn.
 */
function mark(role: Role | null) {
  for (const { box } of marks) box.remove();
  marks = [];
  removeEventListener("scroll", placeMarks, true);
  removeEventListener("resize", placeMarks);
  if (!role || !applied || !model || !palette) return 0;
  let found = new Set<Element>();
  for (const el of pageElements().slice(0, elementLimit)) {
    const colors = originals.get(el)?.colors;
    if (!colors) continue;
    const svg = el instanceof SVGElement;
    const drawn = roleOf(colors["background-color"]) === role || (svg && (roleOf(colors.fill) === role || roleOf(colors.stroke) === role)) ||
      (roleOf(colors.color) === role && hasText(el)) || (roleOf(colors["border-top-color"]) === role && parseFloat(getComputedStyle(el).borderTopWidth) > 0);
    if (!drawn || shaping(el)) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2 || rect.bottom < 0 || rect.top > innerHeight || rect.right < 0 || rect.left > innerWidth) continue;
    if (getComputedStyle(el).visibility === "hidden") continue;
    found.add(el);
  }
  // Many small pieces side by side, like the squares of a chart, are outlined once, around the box that holds them.
  for (let pass = 0; pass < 4; pass++) {
    const siblings = new Map<Element, Element[]>();
    for (const el of found) if (el.parentElement) siblings.set(el.parentElement, [...(siblings.get(el.parentElement) ?? []), el]);
    let grouped = false;
    for (const [parent, children] of siblings) {
      const rect = parent.getBoundingClientRect();
      if (children.length < 4 || rect.width * rect.height > innerWidth * innerHeight * 0.6) continue;
      for (const child of children) found.delete(child);
      found.add(parent);
      grouped = true;
    }
    if (!grouped) break;
  }
  const outer = [...found].filter((el) => { for (let n = el.parentElement; n; n = n.parentElement) if (found.has(n)) return false; return true; });
  for (const el of outer.slice(0, markLimit)) {
    const box = document.createElement("div");
    box.dataset.hexmixUi = "";
    box.style.cssText = `position:fixed;z-index:2147483647;pointer-events:none;box-sizing:border-box;border-radius:6px;outline:1.5px solid ${palette[role]};outline-offset:3px`;
    document.documentElement.append(box);
    marks.push({ el, box });
  }
  placeMarks();
  if (marks.length) {
    addEventListener("scroll", placeMarks, { capture: true, passive: true });
    addEventListener("resize", placeMarks);
  }
  return marks.length;
}

// ---------- Export ----------

function exportCSS() {
  const blocks = new Map<string, Map<string, string>>();
  for (const { selector, prop, value } of variableEdits) {
    if (!blocks.has(selector)) blocks.set(selector, new Map());
    blocks.get(selector)!.set(prop, value);
  }
  const variables = [...blocks].map(([selector, props]) => `${selector} {\n${[...props].map(([p, v]) => `  ${p}: ${v};`).join("\n")}\n}`).join("\n\n");
  const colors = [...stats?.values() ?? []]
    .sort((a, b) => b.area + b.text - (a.area + a.text))
    .slice(0, 24)
    .map((s) => `  ${hex(s.color)} → ${hex(mapColor(s.color))}`)
    .filter((line, i, all) => all.indexOf(line) === i);
  const palettePart = `/* Hexmix palette */\n:root {\n${Object.entries(palette ?? {}).map(([role, value]) => `  --color-${role}: ${value};`).join("\n")}\n}`;
  return [palettePart, variables && `/* Changed variables */\n${variables}`, colors.length && `/* Color changes, most used first\n${colors.join("\n")}\n*/`].filter(Boolean).join("\n\n") + "\n";
}

/** How the page's colors were grouped, for the evaluation script and debugging. */
function describe() {
  if (!model) return null;
  const { bg, text, clusters } = model;
  const swatch = (c: OKLCH) => hex(fromOklch(c));
  return { background: swatch(bg), text: swatch(text), clusters: clusters.map((c) => ({ role: c.role, lead: !!c.lead, color: swatch(c.rep), members: c.members, weight: Math.round((c as Cluster & { weight: number }).weight) })) };
}

const overridesKey = () => `overrides:${location.origin}`;
/** Other sites the page's colors come from that the extension can't reach without permission. */
function otherSites() {
  const origins = new Set([...blocked.values(), ...imageBlocked]);
  for (const frame of Array.from(document.querySelectorAll("iframe"))) {
    const rect = frame.getBoundingClientRect();
    if (rect.width < 40 || rect.height < 40) continue;
    try {
      const url = new URL(frame.src, location.href);
      if (/^https?:$/.test(url.protocol) && url.origin !== location.origin) origins.add(url.origin);
    } catch { /* invalid src */ }
  }
  return [...origins];
}

const status = (): Status => ({ applied, picks: Object.keys(overrides).length, otherSites: otherSites(), origin: location.origin, photos: images.photos(), roles: rolesInUse() });

declare global {
  interface Window { __hexmix?: Record<string, (...args: any[]) => unknown> }
}

window.__hexmix ??= { apply, follow, reset, rescan, pick, cancelPick, mark, status, exportCSS, clearPicks, describe, setFonts, setPhotos, watch };
