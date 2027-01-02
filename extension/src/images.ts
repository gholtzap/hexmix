// Recolors pictures. SVG files and flat-color images (logos, icons, illustrations) get the
// palette exactly: every color in them moves the way the page's own colors move. Photos,
// video, animations and pictures the extension can't read get a tone filter instead, only
// when the user turns photos on, because toning a photo changes what it shows.

import { contrast } from "../../browser/public/palette-contrast.ts";
import { fromOklab, hex, toOklab, type RGBA } from "./color.ts";

export type ImageHost = {
  /** Palette colors for a picture's own colors, most used first. */
  /** With `dark`, for a picture on a large dark area that stays dark. */
  mapColors(colors: RGBA[], weights: number[], dark?: boolean): RGBA[];
  /** Recolors one CSS value, such as an SVG fill. */
  value(value: string, prop: string, map?: ColorMap): string;
  /** Recolors the color declarations of a style, such as a rule in an SVG's own stylesheet. */
  style(style: CSSStyleDeclaration, map?: ColorMap): void;
  /** Changes whenever the color mapping does. */
  key(): string;
  /** Dark, brand and light colors of the palette, for toning photos. */
  tones(): [RGBA, RGBA, RGBA];
  setInline(el: Element, prop: string, value: string): void;
  /** Takes back an inline declaration the extension wrote, putting back the page's own. */
  removeInline(el: Element, prop: string): void;
  /** A site whose pictures the extension may not read. */
  blocked(origin: string): void;
  /** Pictures that now show recolored pixels; text drawn over them is checked again. */
  swapped(els: Element[]): void;
  /** Recolored CSS images are ready; declarations waiting for them are written again. */
  cssReady(): void;
  /** Applies the palette again from the start. */
  refresh(): void;
  /** The color an element is drawn on, as the page had it and as it is now. */
  surfaceOf(el: Element): Surface | null;
  /**
   * The picture drawn under an element, like a hero photo under a logo: "video" for a video, or its
   * address. With `layer`, it looks under the element's own background.
   */
  pictureUnder(el: Element, layer?: boolean): string | null;
  /** The computed content of an element's ::before or ::after layer. */
  contentOf(el: Element, layer: "::before" | "::after"): string;
  /** Adds a rule for one of an element's ::before or ::after layers. */
  layerRule(el: Element, layer: "::before" | "::after", body: string): void;
};

/** The color under something drawn, before the palette and after. */
export type Surface = { before: RGBA; after: RGBA };

/**
 * A color drawn on a surface, kept visible there: a dark logo on a light header that turns dark
 * would vanish into it. When the palette's color all but disappears on the surface where the
 * original plainly showed, like an orange logo on a white tile, it takes the original's distance in
 * lightness from the surface instead, on the side away from the new one, until it stands out as
 * much as it did, up to 3:1. A softer color, like a light brand color on a light page, stays.
 */
export function keepVisible(before: RGBA, after: RGBA, surface: Surface): RGBA {
  // A strong contrast that collapses, like a white logo on a dark bar turned dark green, counts too.
  const was = contrast(hex(before), hex(surface.before)), goal = Math.min(3, was);
  if (was < 2 || contrast(hex(after), hex(surface.after)) >= Math.min(goal, Math.max(1.5, was / 3))) return after;
  const from = toOklab(after), under = toOklab(surface.after).L;
  const up = under < 0.5;
  let gap = Math.abs(toOklab(before).L - toOklab(surface.before).L), out = after;
  for (; gap <= 1; gap += 0.05) {
    out = fromOklab({ L: Math.min(1, Math.max(0, under + (up ? gap : -gap))), a: from.a, b: from.b }, after.a);
    if (contrast(hex(out), hex(surface.after)) >= goal) break;
  }
  return out;
}

/**
 * A picture's colors, kept apart from one another: a logo's yellow lettering on a blue field
 * would vanish if the palette moved both toward one color. Where two colors that stood apart lose
 * more than half their contrast and end under 3:1, the less used one moves away from the more used
 * one, on the side it stood on, or on the other side when there's no room. On a see-through picture
 * it never moves to where it would vanish into the surface under it, like a logo's dark lettering
 * made light for a header that turned dark.
 */
const svgShapes = "path, rect, circle, ellipse, polygon, polyline, text, use";

export function keepApart(colors: RGBA[], targets: RGBA[], weights: number[], surface?: Surface | null): RGBA[] {
  const out = [...targets];
  const shows = (i: number, color: RGBA) => !surface || keepVisible(colors[i], color, surface) === color;
  const order = weights.map((w, i) => [w, i]).filter(([w]) => w >= 0.02).sort((a, b) => b[0] - a[0]).map(([, i]) => i);
  for (let k = 1; k < order.length; k++) {
    const i = order[k];
    for (const j of order.slice(0, k)) {
      const was = contrast(hex(colors[i]), hex(colors[j]));
      // A pale pattern on white, like an avatar's, has little contrast to lose: half of it is as much as it can spare.
      const now = contrast(hex(out[i]), hex(out[j]));
      if (was < 3 ? was < 1.3 || now >= 1 + (was - 1) / 2 : now >= Math.min(3, was / 2)) continue;
      const from = toOklab(out[i]), under = toOklab(out[j]).L;
      const side = toOklab(colors[i]).L >= toOklab(colors[j]).L ? 1 : -1;
      const gap = Math.abs(toOklab(colors[i]).L - toOklab(colors[j]).L);
      const at = (dir: number, step: number) => fromOklab({ L: Math.min(1, Math.max(0, under + dir * step)), a: from.a, b: from.b }, out[i].a);
      let best = out[i];
      for (const dir of [side, -side]) {
        let step = gap, found: RGBA | null = null;
        for (; step <= 1; step += 0.05) {
          const next = at(dir, step);
          if (contrast(hex(next), hex(out[j])) >= Math.min(3, was) && shows(i, next)) { found = next; break; }
        }
        if (found) { best = found; break; }
        const end = at(dir, 1);
        if (shows(i, end) && contrast(hex(end), hex(out[j])) > contrast(hex(best), hex(out[j]))) best = end;
      }
      out[i] = best;
    }
  }
  return out;
}

/** What a picture became for one color mapping. */
type Result =
  | { kind: "recolored"; url: string; average: RGBA | null; before?: RGBA | null; size?: [number, number] }
  | { kind: "photo" }
  | { kind: "unreadable"; origin: string | null }
  | { kind: "skip" };

/** A color's replacement, or null to keep it. */
export type ColorMap = (color: RGBA) => RGBA | null;

type Source =
  | { kind: "svg"; text: string; url: string }
  | { kind: "raster"; blob: Blob; animated: boolean; graphic: Graphic | null; large?: boolean }
  | { kind: "unreadable"; origin: string | null }
  | { kind: "skip" };

/** A flat-color picture's own colors and how many pixels use each. */
/** A flat picture's main colors, and whether it lets what's under it show through. */
/** `glow` marks one that is nothing but shades between a plain color and a strong one, with no edges in it or drawn with some, like words. `soft` marks a large one with no see-through parts that is mostly a barely changing gradient. `wash` marks one that is nothing but shades of one strong color. `quiet` marks one whose colors are all close together, like a faint pattern. */
type Graphic = { centers: RGBA[]; weights: number[]; open?: boolean; soft?: boolean; wash?: boolean; glow?: "smooth" | "drawn"; quiet?: boolean };

type Tracked = {
  /** The page's own attribute values, restored on reset. */
  attrs: Map<string, string | null>;
  /** The values the extension last wrote, to tell its own writes from the page's. */
  mine: Map<string, string | null>;
  /** How often the page put its own picture back after a swap. */
  fights: number;
};

const maxBytes = 20 * 1024 * 1024;
const maxSide = 4096;
const maxFrames = 400;
const maxAnimationPixels = 80_000_000;
const svgColorAttrs = ["fill", "stroke", "stop-color", "flood-color", "lighting-color", "color", "solid-color"];
const xlink = "http://www.w3.org/1999/xlink";
const svgNS = "http://www.w3.org/2000/svg";
const filterId = "hexmix-photo";
/** Attributes the page may change to show another picture. */
export const imageAttributes = ["src", "srcset", "href", "xlink:href", "poster", "data"];
const parallel = 4;
const fightLimit = 5;
const keptKeys = 3;
const maxSources = 300;

export function createImages(host: ImageHost) {
  let photos = false;
  let active = false;
  let generation = 0;
  const sources = new Map<string, Promise<Source>>();
  /** Results by picture URL and color mapping. */
  const results = new Map<string, Promise<Result>>();
  const settled = new Map<string, Result>();
  const keysSeen: string[] = [];
  /** Every URL the extension made, with the picture it came from and the mapping it belongs to. */
  const made = new Map<string, { from: string; key: string; average: RGBA | null; before?: RGBA | null; size?: [number, number] }>();
  const tracked = new Map<Element, Tracked>();
  const filtered = new Set<Element>();
  const sprites = new Map<Document | ShadowRoot, { holder: SVGSVGElement; prefixes: Map<string, string> }>();
  const filters = new Map<Document | ShadowRoot, SVGSVGElement>();
  /** What each root's filters were last written as; writing them again makes the browser redraw everything using them. */
  const filterText = new WeakMap<SVGSVGElement, string>();
  /** Flat colors that silhouette filters draw, per root. */
  const fills = new Map<Document | ShadowRoot, Set<string>>();
  /** Elements being handled, with the pass that handles them; a pass from before a reset doesn't hold up the next one. */
  const waiting = new Map<Element, number>();
  /**
   * Images drawn from a recolored copy through CSS content, which leaves src and srcset alone:
   * page scripts still read the real address, and the browser still picks responsive sizes.
   */
  /** Images the page itself draws from CSS content, with the screen density of the picture it shows. */
  const pageContent = new WeakMap<HTMLImageElement, number>();
  /** The same images, checked again when the page's styles or the screen's density change. */
  const contentImages = new Set<HTMLImageElement>();
  const shown = new Map<HTMLImageElement, { url: string; from: string; image: HTMLImageElement; density: number }>();
  const listening = new WeakSet<Element>();
  /**
   * Kinds of address the page's security policy refused, such as "object-src blob". An embedded
   * SVG document can be refused even where images are allowed, so each element is checked by its own rule.
   */
  const refused = new Set<string>();
  /** Recolored copies as data: URLs, for elements that refuse blob: URLs. */
  const inlined = new Map<string, Promise<string>>();
  let cssWaiting = false;
  let cssTimer = 0;
  let swappedNow: Element[] = [];
  let swapTimer = 0;

  // ---------- Reading pictures ----------

  let mode: Promise<"blob" | "data" | "none"> | null = null;
  /** Pages can forbid blob: or data: pictures; the extension uses the first kind the page allows. */
  function urlMode() {
    mode ??= (async () => {
      const png = await fetch("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=").then((r) => r.blob());
      const loads = (url: string) => new Promise<boolean>((resolve) => {
        const image = new Image();
        image.onload = () => resolve(true);
        image.onerror = () => resolve(false);
        image.src = url;
      });
      const blob = URL.createObjectURL(png);
      const ok = await loads(blob);
      URL.revokeObjectURL(blob);
      if (ok) return "blob";
      return (await loads(await dataURL(png))) ? "data" : "none";
    })();
    return mode;
  }

  const directiveOf = (el: Element) => el instanceof HTMLObjectElement || el instanceof HTMLEmbedElement ? "object-src" : "img-src";
  const schemeOf = (url: string) => url.startsWith("blob:") ? "blob" : url.startsWith("data:") ? "data" : "";

  /** The recolored copy in a form the page allows for this element, or null when it allows none. */
  async function allowed(el: Element, url: string) {
    const directive = directiveOf(el);
    if (!refused.has(`${directive} ${schemeOf(url)}`)) return url;
    if (!url.startsWith("blob:") || refused.has(`${directive} data`)) return null;
    let inline = inlined.get(url);
    if (!inline) {
      inline = fetch(url).then((r) => r.blob()).then(dataURL).then((data) => {
        const entry = made.get(url);
        if (entry) made.set(data, entry);
        return data;
      });
      inlined.set(url, inline);
    }
    return inline.catch(() => null);
  }

  // A recolored copy the page's policy blocks is shown in another form, or the page's own picture comes back.
  // Chrome reports some of these on the document rather than the element, so every element under the refused rule is redone.
  document.addEventListener("securitypolicyviolation", (event) => {
    if (event.disposition !== "enforce") return;
    const scheme = event.blockedURI.startsWith("blob") ? "blob" : event.blockedURI.startsWith("data") ? "data" : "";
    const directive = event.effectiveDirective === "object-src" ? "object-src" : "img-src";
    if (!scheme || refused.has(`${directive} ${scheme}`)) return;
    refused.add(`${directive} ${scheme}`);
    // The probe runs where the page's policy doesn't reach, so the page's own refusal decides. Pictures
    // and CSS backgrounds all follow it: the page is redone with the next kind of URL it allows, or none.
    if (directive === "img-src") {
      mode = Promise.resolve(!refused.has("img-src blob") ? "blob" : !refused.has("img-src data") ? "data" : "none");
      for (const [id, value] of settled) {
        if (value.kind === "recolored" && schemeOf(value.url) === scheme) { settled.delete(id); results.delete(id); }
      }
      if (active) host.refresh();
      return;
    }
    const affected = [
      ...[...shown.entries()].filter(([, entry]) => schemeOf(entry.url) === scheme).map(([el]) => el),
      ...[...tracked.entries()].filter(([, record]) => [...record.mine.values()].some((value) => value !== null && schemeOf(value) === scheme)).map(([el]) => el),
    ].filter((el) => directiveOf(el) === directive);
    for (const el of affected) {
      hide(el);
      if (active) void handle(el);
    }
  }, true);

  async function publish(blob: Blob) {
    const kind = await urlMode();
    return kind === "blob" ? URL.createObjectURL(blob) : kind === "data" ? await dataURL(blob) : null;
  }

  /** Pictures whose download isn't a picture the browser can draw. */
  const broken = new Set<string>();

  function source(url: string) {
    let found = sources.get(url);
    if (!found) {
      found = read(url).catch((): Source => ({ kind: "skip" }));
      sources.set(url, found);
      // Long sessions on one page see many pictures; the oldest downloads go first.
      if (sources.size > maxSources) sources.delete(sources.keys().next().value!);
    }
    return found;
  }

  async function read(url: string): Promise<Source> {
    let blob = await bytesOf(url);
    if (!blob) {
      let origin: string | null = null;
      try { origin = /^https?:$/.test(new URL(url).protocol) ? new URL(url).origin : null; } catch { /* invalid URL */ }
      return { kind: "unreadable", origin };
    }
    if (!blob.size) return { kind: "skip" };
    // Too big to redraw on the page; it is toned like a photo instead.
    if (blob.size > maxBytes) return { kind: "raster", blob, animated: false, graphic: null, large: true };
    let head = new Uint8Array(await blob.slice(0, 1024).arrayBuffer());
    // Compressed SVG (.svgz).
    if (head[0] === 0x1f && head[1] === 0x8b) {
      try {
        blob = await new Response(blob.stream().pipeThrough(new DecompressionStream("gzip"))).blob();
        head = new Uint8Array(await blob.slice(0, 1024).arrayBuffer());
      } catch {
        return { kind: "skip" };
      }
    }
    if (isSVG(blob.type, head)) return { kind: "svg", text: await blob.text(), url };
    let bitmap: ImageBitmap;
    // A download that isn't a picture, like an error page served in place of a missing one, draws nothing.
    try { bitmap = await createImageBitmap(blob); } catch { broken.add(url); return { kind: "skip" }; }
    try {
      // Even a 1-pixel picture can show: a gradient strip repeated across a header, or a color used as a background.
      if (!bitmap.width || !bitmap.height) return { kind: "skip" };
      const animated = isAnimated(head, blob.size > head.length ? new Uint8Array(await blob.slice(0, Math.min(blob.size, 256 * 1024)).arrayBuffer()) : head);
      // An animation is judged by its first frame.
      const graphic = analyze(bitmap, isLossy(head), head[0] === 0xff || /\.jpe?g\b/i.test(url));
      if (!animated) keepCopy(url, bitmap);
      return { kind: "raster", blob, animated, graphic };
    } finally {
      bitmap.close();
    }
  }

  /** Small copies of pictures, by URL: what's under their see-through parts shows, and the page can't read a picture from another site. */
  const samples = new Map<string, ImageData>();
  const sampleOf = (url: string) => (isPhoto(url) ? samples.get(bare(fromOf(url) ?? url)) ?? null : null);
  const recheckedFor = new WeakMap<Element, string>();

  function keepCopy(url: string, bitmap: ImageBitmap) {
    const scale = Math.min(1, 64 / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale)), height = Math.max(1, Math.round(bitmap.height * scale));
    const context = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true })!;
    context.drawImage(bitmap, 0, 0, width, height);
    const copy = context.getImageData(0, 0, width, height);
    samples.set(url, copy);
    if (samples.size > maxSources) samples.delete(samples.keys().next().value!);
  }

  /** The small copy of an image that keeps its colors, like a photo or a drawing laid on one, once it's downloaded. */
  const copyOf = (el: Element) => (el instanceof HTMLImageElement && samples.size && !shown.has(el) ? samples.get(bare(urlsOf(el)[0] ?? "")) ?? null : null);

  /** The small copy of an image as the page had it, when it's now drawn from a recolored one. */
  const copyBefore = (el: Element) => (el instanceof HTMLImageElement && shown.has(el) ? samples.get(bare(urlsOf(el)[0] ?? "")) ?? null : null);

  /** Recolors an image again for what's under it now, like a logo on a picture that has just been recolored. */
  const replace = (el: HTMLImageElement) => { if (!pageContent.has(el)) void handle(el); };

  const clears = new WeakMap<ImageData, boolean>();
  /** Whether an image that keeps its colors has see-through parts. */
  function seeThrough(el: Element) {
    const copy = copyOf(el);
    if (!copy) return false;
    if (!clears.has(copy)) clears.set(copy, copy.data.some((value, i) => i % 4 === 3 && value < 250));
    return clears.get(copy)!;
  }

  /** The picture's bytes: directly when the browser allows it, otherwise through the extension on sites the user allowed. */
  async function bytesOf(url: string): Promise<Blob | null> {
    let parsed: URL;
    try { parsed = new URL(url, location.href); } catch { return null; }
    const web = /^https?:$/.test(parsed.protocol);
    const own = !web || parsed.origin === location.origin;
    try {
      const response = await fetch(parsed.href, own ? { credentials: "include" } : { credentials: "omit", mode: "cors" });
      if (response.ok || !web) return await response.blob();
    } catch { /* blocked by CORS or offline */ }
    if (parsed.protocol === "blob:") return fromImage(parsed.href);
    if (!web) return null;
    try {
      const reply: { type: string; data: string } | null = await globalThis.chrome?.runtime?.sendMessage({ type: "fetch-image", url: parsed.href });
      if (!reply) return null;
      const binary = atob(reply.data);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      return new Blob([bytes], { type: reply.type });
    } catch {
      return null;
    }
  }

  /** Images showing a page's blob: URL; pages often let go of the URL once the picture has loaded. */
  const blobImages = new Map<string, WeakRef<HTMLImageElement>>();

  /** A picture's pixels, read from an image already showing it. */
  async function fromImage(url: string): Promise<Blob | null> {
    const img = blobImages.get(url)?.deref();
    if (!img?.isConnected || !img.complete || !img.naturalWidth) return null;
    try {
      const bitmap = await createImageBitmap(img);
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
      bitmap.close();
      return await canvas.convertToBlob();
    } catch {
      return null;
    }
  }

  // ---------- Recoloring one picture ----------

  /**
   * An SVG file can hold many icons and show one picked by the address's fragment, like
   * icons.svg#home. The file is recolored once, and each copy keeps the fragment it was asked for.
   */
  const fragmentOf = (url: string) => {
    if (url.startsWith("data:")) return "";
    const at = url.indexOf("#");
    return at === -1 ? "" : url.slice(at);
  };
  const bare = (url: string) => url.slice(0, url.length - fragmentOf(url).length);
  const entryOf = (url: string) => made.get(url) ?? made.get(bare(url));
  /** SVG data URLs recolored where the page names them, each with the one it was made from. */
  const inlineFrom = new Map<string, string>();
  function madeFrom(url: string, from: string) {
    inlineFrom.set(url, from);
    if (inlineFrom.size > maxSources) inlineFrom.delete(inlineFrom.keys().next().value!);
  }
  /** The picture a URL the extension made was made from, with its fragment; null for any other URL. */
  const fromOf = (url: string) => {
    const entry = entryOf(url);
    return entry ? entry.from + fragmentOf(url) : inlineFrom.get(url) ?? null;
  };

  /** What a picture looks like under the current mapping, computed once per picture and mapping. */
  function result(address: string, purpose: "element" | "css", surface?: Surface | null, gray = false, dark = false): Promise<Result> {
    const url = bare(address);
    const key = `${host.key()}|${photos && purpose === "css" ? "toned" : "plain"}`;
    // A picture shown on different surfaces, or only in grays, can need different copies.
    const id = `${url}\n${key}${surface ? `\n${hex(surface.before)}>${hex(surface.after)}` : ""}${gray ? "\ngray" : ""}${dark ? "\ndark" : ""}`;
    let found = results.get(id);
    if (!found) {
      remember(key);
      found = limit(() => render(url, key, purpose, surface, gray, false, dark)).catch((): Result => ({ kind: "skip" }));
      found.then((value) => {
        settled.set(id, value);
        // Only a recolored copy depends on the surface.
        if ((surface || gray || dark) && value.kind !== "recolored") settled.set(`${url}\n${key}`, value);
        if (value.kind === "recolored") made.set(value.url, { from: url, key, average: value.average, before: value.before, size: value.size });
      });
      results.set(id, found);
    }
    return found;
  }

  async function render(url: string, key: string, purpose: "element" | "css", surface?: Surface | null, gray = false, brief = false, dark = false): Promise<Result> {
    const found = await source(url);
    if (found.kind === "skip") return found;
    if (found.kind === "unreadable") return found;
    // A page that allows neither blob: nor data: pictures can't show a recolored copy; the picture is toned like a photo.
    if (await urlMode() === "none") return { kind: "photo" };
    if (found.kind === "svg") {
      const text = await recolorSVG(found.text, { standalone: true, base: url, surface, gray, dark });
      if (text === null) return { kind: "skip" };
      const out = await publish(new Blob([text], { type: "image/svg+xml" }));
      return out ? { kind: "recolored", url: out, average: brief ? null : await svgAverage(out) } : { kind: "skip" };
    }
    if (found.graphic && found.animated) {
      // Recolored frame by frame where the browser can decode them; otherwise toned like a photo.
      const out = await recolorAnimation(found.blob, found.graphic, surface, gray, dark).catch(() => null);
      return out ? { kind: "recolored", ...out } : { kind: "photo" };
    }
    if (found.graphic) {
      // A faint pattern behind a page's text moves as a whole, so it stays as faint.
      const graphic = purpose === "css" && found.graphic.quiet ? { ...found.graphic, wash: true } : found.graphic;
      const out = await recolorRaster(found.blob, graphic, surface, gray, dark);
      const { centers, weights } = found.graphic, sum = weights.reduce((n, w) => n + w, 0);
      const mean = (c: "r" | "g" | "b") => centers.reduce((n, color, i) => n + color[c] * weights[i], 0) / sum;
      return out ? { kind: "recolored", ...out, before: sum ? { r: mean("r"), g: mean("g"), b: mean("b"), a: 1 } : null } : { kind: "skip" };
    }
    // Photos in CSS can't take a filter without toning the text on top, so they are toned pixel by pixel.
    if (purpose === "css" && key.endsWith("|toned") && !found.animated && !found.large) {
      const out = await tonePhoto(found.blob);
      return out ? { kind: "recolored", ...out } : { kind: "skip" };
    }
    return { kind: "photo" };
  }

  /**
   * The palette's colors for a graphic's colors. The page's grays follow one ramp from its background
   * to its text, which can squeeze the grays of line art together; a gray that loses most of its
   * contrast with the graphic's main color keeps its distance in lightness from it instead.
   */
  function targetsFor(shapes: Graphic, surface?: Surface | null, grays = false, dark = false) {
    // A picture shown only in grays, like a logo row a page grays out, shows its colors' grays, and
    // those are what follow the palette.
    const graphic = grays ? { ...shapes, centers: shapes.centers.map(grayOf) } : shapes;
    const most = graphic.centers[graphic.weights.indexOf(Math.max(...graphic.weights))], shade = most && toOklab(most);
    // A large dark picture, like a card with words drawn in it, stays dark as a dark box does.
    const mapped = host.mapColors(graphic.centers, graphic.weights, dark || (!!graphic.soft && shade.L <= 0.4 && Math.hypot(shade.a, shade.b) < 0.04));
    // Where the picture is see-through, its colors are drawn on the surface under it.
    const under = graphic.open ? surface : null;
    const targets = under ? mapped.map((target, i) => keepVisible(graphic.centers[i], target, under)) : mapped;
    const main = graphic.weights.indexOf(Math.max(...graphic.weights));
    // A glow runs from the color that replaces its plain one to the color that replaces its strongest.
    if (graphic.glow && main !== -1) {
      const labs = graphic.centers.map(toOklab), strength = labs.map((lab) => Math.hypot(lab.a, lab.b));
      const common = (i: number) => graphic.weights[i] >= 0.02;
      const plain = strength.indexOf(Math.min(...strength.filter((_, i) => common(i)))), away = labs.map((lab, i) => (common(i) ? Math.hypot(lab.L - labs[plain].L, lab.a - labs[plain].a, lab.b - labs[plain].b) : -1)), strong = away.indexOf(Math.max(...away));
      const from = labs[plain], far = labs[strong], start = toOklab(targets[plain]), end = toOklab(targets[strong]);
      // Words on it must read as well as before, so on the same side of gray it gets no brighter than it was on dark, nor darker on light.
      const against = from.L < 0.5 && start.L < 0.5 ? "#ffffff" : from.L >= 0.5 && start.L >= 0.5 ? "#000000" : null, reads = against && contrast(hex(graphic.centers[strong]), against);
      if (reads) while (end.L !== start.L && contrast(hex(fromOklab(end)), against) < reads) end.L = Math.abs(end.L - start.L) < 0.01 ? start.L : end.L + Math.sign(start.L - end.L) * 0.01;
      const way = { L: far.L - from.L, a: far.a - from.a, b: far.b - from.b }, length = way.L ** 2 + way.a ** 2 + way.b ** 2 || 1;
      const shades = labs.map((lab, i) => {
        const at = Math.min(1, Math.max(0, ((lab.L - from.L) * way.L + (lab.a - from.a) * way.a + (lab.b - from.b) * way.b) / length));
        return fromOklab({ L: start.L + (end.L - start.L) * at, a: start.a + (end.a - start.a) * at, b: start.b + (end.b - start.b) * at }, targets[i].a);
      });
      // Moving one shade away from another would leave a ring in a smooth one.
      return graphic.glow === "smooth" ? shades : keepApart(graphic.centers, shades, graphic.weights, under);
    }
    // A wash moves as a whole. Shades sent to different palette colors would break it into bands.
    if (graphic.wash && main !== -1) {
      const from = toOklab(graphic.centers[main]), to = toOklab(targets[main]);
      return graphic.centers.map((color, i) => {
        const lab = toOklab(color);
        return fromOklab({ L: Math.min(1, Math.max(0, to.L + lab.L - from.L)), a: to.a, b: to.b }, targets[i].a);
      });
    }
    const gray = (c: RGBA) => { const lab = toOklab(c); return Math.hypot(lab.a, lab.b) < 0.04; };
    if (main === -1 || !gray(graphic.centers[main])) return keepApart(graphic.centers, targets, graphic.weights, under);
    const from = graphic.centers[main], to = targets[main];
    const [before, after] = [toOklab(from).L, toOklab(to).L];
    // A dark picture turned light, or a light one turned dark, turns its other grays the other way too.
    const direction = (before < 0.5) === (after < 0.5) ? 1 : -1;
    return keepApart(graphic.centers, targets.map((target, i) => {
      const color = graphic.centers[i];
      if (i === main || !gray(color)) return target;
      const was = contrast(hex(from), hex(color)), now = contrast(hex(to), hex(target));
      if (now >= was * 0.7) return target;
      const lab = toOklab(target);
      const L = Math.min(1, Math.max(0, after + direction * (toOklab(color).L - before)));
      return fromOklab({ L, a: lab.a, b: lab.b }, target.a);
    }), graphic.weights, under);
  }

  async function recolorRaster(blob: Blob, graphic: Graphic, surface?: Surface | null, gray = false, dark = false) {
    let bitmap = await createImageBitmap(blob);
    const natural: [number, number] = [bitmap.width, bitmap.height];
    // A very large graphic is redrawn at a size still sharp on any screen.
    const scale = maxSide / Math.max(bitmap.width, bitmap.height);
    if (scale < 1) {
      const full = bitmap;
      try {
        bitmap = await createImageBitmap(full, { resizeWidth: Math.round(full.width * scale), resizeHeight: Math.round(full.height * scale), resizeQuality: "high" });
      } finally {
        full.close();
      }
    }
    try {
      const { width, height } = bitmap;
      const context = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true })!;
      context.drawImage(bitmap, 0, 0);
      const image = context.getImageData(0, 0, width, height);
      const targets = targetsFor(graphic, surface, gray, dark);
      const average = remap(image.data, graphic.centers, targets);
      context.putImageData(image, 0, 0);
      let out = await context.canvas.convertToBlob({ type: "image/png" });
      // The smaller copy keeps the picture's own size, so an image or background sized by its picture stays the same size.
      if (scale < 1) {
        const [w, h] = natural;
        out = new Blob([`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><image href="${await dataURL(out)}" width="${w}" height="${h}" preserveAspectRatio="none"/></svg>`], { type: "image/svg+xml" });
      }
      const url = await publish(out);
      return url ? { url, average, size: natural } : null;
    } finally {
      bitmap.close();
    }
  }

  /** Recolors every frame of an animated GIF, PNG or WebP and puts them back together as an animated PNG. */
  async function recolorAnimation(blob: Blob, graphic: Graphic, surface?: Surface | null, gray = false, dark = false) {
    // Servers often send animations with no type or the wrong one; the file's first bytes say what it is.
    const head = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
    const ascii = (from: number, to: number) => String.fromCharCode(...head.subarray(from, to));
    const type = ascii(0, 3) === "GIF" ? "image/gif" : ascii(1, 4) === "PNG" ? "image/png" : ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP" ? "image/webp" : blob.type;
    if (typeof ImageDecoder === "undefined" || !(await ImageDecoder.isTypeSupported(type))) return null;
    const decoder = new ImageDecoder({ data: blob.stream(), type });
    try {
      await decoder.tracks.ready;
      const track = decoder.tracks.selectedTrack;
      await decoder.completed;
      const count = track?.frameCount ?? 0;
      if (count < 1) return null;
      const targets = targetsFor(graphic, surface, gray, dark);
      const frames: { png: Uint8Array; delay: number }[] = [];
      let average: RGBA | null = null;
      for (let i = 0; i < count; i++) {
        const { image: frame } = await decoder.decode({ frameIndex: i });
        try {
          const width = frame.displayWidth, height = frame.displayHeight;
          // Long or huge animations are toned instead of being held in memory frame by frame.
          if (i === 0 && (count > maxFrames || width * height * count > maxAnimationPixels)) return null;
          const context = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true })!;
          context.drawImage(frame, 0, 0);
          const image = context.getImageData(0, 0, width, height);
          const seen = remap(image.data, graphic.centers, targets);
          if (i === 0) average = seen;
          context.putImageData(image, 0, 0);
          const png = new Uint8Array(await (await context.canvas.convertToBlob({ type: "image/png" })).arrayBuffer());
          frames.push({ png, delay: (frame.duration ?? 100_000) / 1000 });
        } finally {
          frame.close();
        }
      }
      const out = frames.length === 1 ? frames[0].png : assembleAPNG(frames, track?.repetitionCount ?? 0);
      if (!out) return null;
      const url = await publish(new Blob([out as BlobPart], { type: "image/png" }));
      return url ? { url, average } : null;
    } finally {
      decoder.close();
    }
  }

  async function tonePhoto(blob: Blob) {
    const bitmap = await createImageBitmap(blob);
    try {
      const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
      const width = Math.round(bitmap.width * scale), height = Math.round(bitmap.height * scale);
      const context = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true })!;
      context.drawImage(bitmap, 0, 0, width, height);
      const image = context.getImageData(0, 0, width, height);
      const tone = toneTable(host.tones());
      const data = image.data;
      let opaque = true, sr = 0, sg = 0, sb = 0, n = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] < 255) opaque = false;
        const l = Math.round(0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]);
        for (let c = 0; c < 3; c++) data[i + c] = Math.round(tone[l * 3 + c] * toneShare + data[i + c] * (1 - toneShare));
        if (i % 64 === 0) { sr += data[i]; sg += data[i + 1]; sb += data[i + 2]; n++; }
      }
      context.putImageData(image, 0, 0);
      const out = await context.canvas.convertToBlob(opaque ? { type: "image/jpeg", quality: 0.9 } : { type: "image/png" });
      const url = await publish(out);
      return url ? { url, average: n ? { r: sr / n, g: sg / n, b: sb / n, a: 1 } : null } : null;
    } finally {
      bitmap.close();
    }
  }

  // ---------- SVG ----------

  /**
   * Recolors an SVG document. A standalone file draws black where it sets no color, so that
   * black is recolored too; a sprite drawn by <use> inherits the page's colors instead.
   */
  async function recolorSVG(text: string, options: { standalone: boolean; base?: string; surface?: Surface | null; gray?: boolean; dark?: boolean }): Promise<string | null> {
    const doc = parseSVG(text);
    if (!doc) return null;
    recolorDocument(doc, options);
    // Pictures embedded in the SVG; an SVG shown as an image can't load any others.
    for (const image of Array.from(doc.querySelectorAll("image, feImage"))) {
      const href = image.getAttribute("href") ?? image.getAttributeNS(xlink, "href");
      if (!href?.startsWith("data:image/") || /^data:image\/svg/i.test(href)) continue;
      const found = await source(href);
      if (found.kind !== "raster" || !found.graphic) continue;
      const out = await recolorRaster(found.blob, found.graphic, null, false, options.dark);
      if (!out) continue;
      const inline = out.url.startsWith("blob:") ? await dataURL(await (await fetch(out.url)).blob()) : out.url;
      if (out.url.startsWith("blob:")) URL.revokeObjectURL(out.url);
      image.hasAttribute("href") ? image.setAttribute("href", inline) : image.setAttributeNS(xlink, "xlink:href", inline);
    }
    return new XMLSerializer().serializeToString(doc);
  }

  /** The same, for SVG drawn from CSS data URLs, which must be recolored at once. */
  function recolorSVGNow(text: string): string | null {
    const doc = parseSVG(text);
    if (!doc) return null;
    recolorDocument(doc, { standalone: true });
    return new XMLSerializer().serializeToString(doc);
  }

  function recolorDocument(doc: XMLDocument, { standalone, base, surface, gray, dark }: { standalone: boolean; base?: string; surface?: Surface | null; gray?: boolean; dark?: boolean }) {
    const root = doc.documentElement;
    // Masks and clip paths shape other elements by their lightness, so they keep their colors.
    const shaping = (el: Element) => !!el.closest("mask, clipPath");
    const elements = [root, ...Array.from(root.querySelectorAll("*"))];
    // Shapes with no color of their own draw black; that black follows the palette too.
    const implicitBlack = standalone && !root.hasAttribute("fill") && !root.style?.getPropertyValue("fill");
    const blackColor = standalone && !root.hasAttribute("color") && !root.style?.getPropertyValue("color");
    // The picture's colors are mapped together, as a raster graphic's are, so a logo on a page with
    // no brand colors of its own still takes the palette's brand colors.
    // A sprite holds many separate drawings, each its own <svg> or <symbol>. Colors are kept apart
    // within each drawing, since colors in different drawings never touch.
    const parts = Array.from(root.children).filter((el) => el.localName === "svg" || el.localName === "symbol");
    const partOf = (el: Element) => (parts.length < 2 ? -1 : parts.findIndex((at) => at.contains(el)));
    const counts = new Map<string, { color: RGBA; n: number; byPart: Map<number, number> }>();
    const keyOf = (c: RGBA) => `${Math.round(c.r)},${Math.round(c.g)},${Math.round(c.b)}`;
    let part = -1;
    const collect: ColorMap = (c) => {
      const key = keyOf(c);
      const entry = counts.get(key) ?? { color: { ...c, a: 1 }, n: 0, byPart: new Map<number, number>() };
      entry.n++;
      entry.byPart.set(part, (entry.byPart.get(part) ?? 0) + 1);
      counts.set(key, entry);
      return null;
    };
    const walk = (map: ColorMap, write: boolean) => {
      for (const el of elements) {
        part = el.localName === "style" ? -1 : partOf(el);
        if (el.localName === "style") {
          const next = recolorCSS(el.textContent ?? "", map);
          if (write) el.textContent = next;
          continue;
        }
        if (shaping(el)) continue;
        for (const attr of svgColorAttrs) {
          const value = el.getAttribute(attr);
          if (!value) continue;
          const next = host.value(value, attr, map);
          if (write && next !== value) el.setAttribute(attr, next);
        }
        const style = (el as SVGElement).style;
        if (style?.length) host.style(style, map);
      }
    };
    walk(collect, false);
    // The black is in the drawings that have a shape with no color of its own.
    const unfilled = (el: Element) => {
      for (let node: Element | null = el; node && node !== root; node = node.parentElement) {
        if (node.hasAttribute("fill") || (node as SVGElement).style?.getPropertyValue("fill")) return false;
      }
      return true;
    };
    const blackParts = implicitBlack && parts.length >= 2 ? parts.flatMap((el, i) => (Array.from(el.querySelectorAll(svgShapes)).some(unfilled) ? [i] : [])) : [];
    if (implicitBlack || blackColor) {
      for (const at of blackParts.length ? blackParts : [-1]) {
        part = at;
        collect({ r: 0, g: 0, b: 0, a: 1 });
      }
    }
    const found = [...counts.values()];
    const total = found.reduce((sum, entry) => sum + entry.n, 0) || 1;
    const weights = found.map((entry) => entry.n / total);
    const shown = found.map((entry) => (gray ? grayOf(entry.color) : entry.color));
    const mapped = host.mapColors(shown, weights, dark);
    // One drawing's targets: its own colors and those every drawing shares, kept apart and visible.
    const settle = (at: number) => {
      const uses = (i: number) => (found[i].byPart.get(at) ?? 0) + (at === -1 ? 0 : found[i].byPart.get(-1) ?? 0);
      const here = found.flatMap((_, i) => (uses(i) ? [i] : []));
      const sum = here.reduce((n, i) => n + uses(i), 0) || 1;
      const kept = keepApart(here.map((i) => shown[i]), here.map((i) => mapped[i]), here.map((i) => uses(i) / sum), surface);
      return new Map(here.map((i, k) => [keyOf(found[i].color), surface ? keepVisible(shown[i], kept[k], surface) : kept[k]]));
    };
    const drawings = new Map<number, Map<string, RGBA>>();
    const targetsIn = (at: number) => {
      let targets = drawings.get(at);
      if (!targets) drawings.set(at, (targets = settle(at)));
      return targets;
    };
    const map: ColorMap = (c) => {
      const target = targetsIn(part).get(keyOf(c));
      return target ? { ...target, a: c.a } : null;
    };
    walk(map, true);
    // A document shown in an <object> can load other files; its links must not depend on where it came from.
    if (base) {
      for (const el of elements) {
        for (const name of ["href", "src"]) {
          const value = el.getAttribute(name) ?? (name === "href" ? el.getAttributeNS(xlink, "href") : null);
          if (!value || /^(#|data:|blob:|[a-z][a-z0-9+.-]*:)/i.test(value)) continue;
          try {
            const absolute = new URL(value, base).href;
            el.hasAttribute(name) ? el.setAttribute(name, absolute) : el.setAttributeNS(xlink, "xlink:href", absolute);
          } catch { /* invalid URL */ }
        }
      }
    }
    if (standalone) {
      const blackAt = (at: number) => ((part = at), host.value("#000000", "fill", map));
      const black = blackAt(blackParts.length ? blackParts[0] : -1);
      if (implicitBlack) root.setAttribute("fill", black);
      if (blackColor) root.setAttribute("color", black);
      // In a sprite, each drawing with shapes of no color of its own gets its own black.
      for (const at of blackParts) parts[at].setAttribute("fill", blackAt(at));
      for (const mask of Array.from(root.querySelectorAll("mask"))) {
        if (!mask.hasAttribute("fill")) mask.setAttribute("fill", "#000");
        if (!mask.hasAttribute("color")) mask.setAttribute("color", "#000");
      }
    }
  }

  /** Recolors a stylesheet's text by parsing it, so names like `.text-white` stay untouched. */
  function recolorCSS(css: string, map?: ColorMap) {
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
      const walk = (list: CSSRuleList) => {
        for (const rule of Array.from(list)) {
          if ("style" in rule && rule.style instanceof CSSStyleDeclaration) host.style(rule.style, map);
          if ("cssRules" in rule && rule.cssRules) walk(rule.cssRules as CSSRuleList);
        }
      };
      walk(sheet.cssRules);
      return Array.from(sheet.cssRules).map((rule) => rule.cssText).join("\n");
    } catch {
      return css;
    }
  }

  // ---------- Pictures in CSS ----------

  /**
   * The recolored picture for a CSS url(): its URL once ready, null when it stays as it is,
   * or undefined while it is being made (the declaration is written again when it is). A box in a
   * large dark area that stays dark takes its own copy.
   */
  function cssURL(url: string, wanted: boolean, dark = false): string | null | undefined {
    if (!active) return null;
    // A value the extension already wrote, read back from the page: move it to the current mapping.
    url = fromOf(url) ?? url;
    const key = `${host.key()}|${photos ? "toned" : "plain"}`;
    const done = settled.get(`${bare(url)}\n${key}${dark ? "\ndark" : ""}`);
    if (done) {
      if (done.kind === "unreadable" && done.origin && !/\.jpe?g(\?|#|$)/i.test(url)) host.blocked(done.origin);
      return done.kind === "recolored" ? done.url + fragmentOf(url) : null;
    }
    if (!wanted) return null;
    void result(url, "css", null, false, dark).then(() => {
      if (!active) return;
      cssWaiting = true;
      clearTimeout(cssTimer);
      cssTimer = window.setTimeout(() => { if (cssWaiting) { cssWaiting = false; host.cssReady(); } }, 30);
    });
    return undefined;
  }

  /** The average color of a recolored picture, for text drawn on it. */
  function averageOf(url: string) {
    return entryOf(url)?.average ?? null;
  }

  /** Whether a recolored picture, drawn at its own size or any other, covers the whole box it's the one background of. */
  function covers(url: string, style: CSSStyleDeclaration, box: DOMRect) {
    const size = entryOf(url)?.size;
    return !!size && [[box.left + 1, box.top + 1], [box.right - 1, box.top + 1], [box.left + 1, box.bottom - 1], [box.right - 1, box.bottom - 1]]
      .every(([x, y]) => placeBackground(style, box, 0, size[0], size[1], x, y));
  }

  /** The average color of a recolored picture with no see-through parts, as the page had it and now, for a logo drawn on it. */
  function surfaceIn(url: string): Surface | null {
    const entry = entryOf(url);
    return entry?.before && entry.average && entry.average.a >= 0.5 ? { before: entry.before, after: { ...entry.average, a: 1 } } : null;
  }

  /** Recolors a picture again that lies on one that has just been recolored. */
  function refit(el: Element) {
    if (active && el instanceof HTMLImageElement && shown.has(el)) void handle(el);
  }

  /** Whether a picture turned out not to be one, so the box shows only its background color. */
  function isBroken(url: string) {
    return broken.has(bare(fromOf(url) ?? url));
  }

  /** Whether a picture used in CSS turned out to be a photo, which keeps its colors. */
  function isPhoto(url: string) {
    return settled.get(`${bare(fromOf(url) ?? url)}\n${host.key()}|plain`)?.kind === "photo";
  }

  /** The picture a recolored URL was made from. */
  function originalOf(url: string) {
    return fromOf(url) ?? url;
  }

  // ---------- Pictures in the page ----------

  const near = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      near.unobserve(entry.target);
      observed.delete(entry.target);
      void handle(entry.target);
    }
  }, { rootMargin: "1500px" });
  /** The elements `near` watches. */
  const observed = new Set<Element>();
  const watch = (el: Element) => { observed.add(el); near.observe(el); };

  const kinds = "img, input[type=image], video, canvas, image, feImage, object, embed, use";

  /** Recolors a picture element, or tones it when it is a photo and photos are on. Its filter and the background the page gave it are read again only when they aren't given. */
  function consider(el: Element, filter?: string, background?: string) {
    if (!active) return;
    if (silhouette(el, filter)) return;
    if (el instanceof HTMLLinkElement) {
      if (/\bicon\b/i.test(el.rel)) void handle(el);
      return;
    }
    if (!el.matches(kinds)) {
      void backgroundOnPhoto(el, background);
      return;
    }
    if (el instanceof HTMLCanvasElement) return tone(el, true);
    // An image map, like a weather map with clickable regions, is read by its colors, as a photo is.
    if (el instanceof HTMLImageElement && el.useMap) return tone(el, true);
    // A video's poster and frames are toned together.
    if (el instanceof HTMLVideoElement) return tone(el, true);
    if (el.localName === "use" && !externalUse(el)) return;
    if (el instanceof HTMLObjectElement && !el.getAttribute("data")) return;
    if (el instanceof HTMLEmbedElement && !el.getAttribute("src")) return;
    // Pictures known to be photos get their filter at once, so it doesn't flicker on every palette.
    const known = knownKind(el);
    if (known === "photo") tone(el, true);
    if (el instanceof HTMLImageElement) {
      // The last recolored copy stays on screen while the one for a new palette is made.
      const last = shown.get(el);
      if (last && last.from === urlsOf(el)[0]) showContent(el, last.url, last.density);
      // A new responsive size or a new src loads a new picture.
      if (!listening.has(el)) {
        listening.add(el);
        el.addEventListener("load", () => { if (active && !(shown.get(el)?.from === urlsOf(el)[0])) void handle(el); });
      }
    }
    watch(el);
  }

  /** Favicons, which live in the head. */
  function considerIcons() {
    if (!active) return;
    for (const link of Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel~="icon" i], link[rel="apple-touch-icon" i], link[rel="mask-icon" i]'))) {
      if (link.closest("[data-hexmix-ui]")) continue;
      void handle(link);
    }
  }

  function knownKind(el: Element) {
    const url = urlsOf(el)[0];
    if (!url) return null;
    const done = settled.get(`${bare(url)}\n${host.key()}|plain`);
    return done?.kind === "photo" || done?.kind === "unreadable" ? "photo" : null;
  }

  const attrOf = (el: Element) =>
    el instanceof HTMLImageElement || el instanceof HTMLInputElement || el instanceof HTMLEmbedElement ? "src"
    : el instanceof HTMLVideoElement ? "poster"
    : el instanceof HTMLObjectElement ? "data"
    : "href";

  /** The element's own attribute, before the extension changed it. */
  function pageValue(el: Element, name: string) {
    const record = tracked.get(el);
    if (record?.attrs.has(name)) return record.attrs.get(name)!;
    const value = name === "href" ? el.getAttribute("href") ?? el.getAttributeNS(xlink, "href") : el.getAttribute(name);
    // A copy of an element the extension changed, such as a cloned carousel slide.
    return value ? fromOf(value) ?? value : value;
  }

  /** Every picture an element may show, as absolute URLs; the one showing now comes first. */
  function urlsOf(el: Element): string[] {
    const absolute = (value: string | null) => {
      if (!value) return null;
      const original = fromOf(value) ?? value;
      try { return new URL(original, el.baseURI).href; } catch { return null; }
    };
    const list: (string | null)[] = [];
    if (el instanceof HTMLImageElement) {
      // A page can draw an image from CSS content, such as a sharper picture for dense screens;
      // that picture is the one on screen. The extension's own copy leads back to its picture.
      // The extension's own copy stands for a CSS picture only when the page set one; otherwise the
      // image's src is what's on screen underneath, and it can change.
      const content = pagePicture(el);
      if (content) {
        pageContent.set(el, content.density);
        contentImages.add(el);
      } else pageContent.delete(el);
      const picked = content?.url ?? null;
      list.push(absolute(picked ?? (el.currentSrc || el.getAttribute("src"))));
    } else if (el.localName === "use") {
      const value = pageValue(el, "href");
      list.push(absolute(value?.split("#")[0] ?? null));
    } else {
      list.push(absolute(pageValue(el, attrOf(el))));
    }
    return [...new Set(list.filter((url): url is string => !!url && !url.startsWith("about:")))];
  }

  /**
   * The picture the page's own CSS content shows on an image. The extension's copy covers it, so
   * for an image the page draws from CSS the copy is lifted for a moment to read what's underneath.
   */
  function pagePicture(el: HTMLImageElement) {
    const inline = el.style.getPropertyValue("content").match(/url\("([^"]+)"\)/)?.[1];
    // The page's stylesheets may name a recolored copy too; it leads back to the page's picture.
    const original = (picture: { url: string; density: number } | null) => picture && { ...picture, url: fromOf(picture.url) ?? picture.url };
    if (!inline || !entryOf(inline)) return original(cssPicture(el));
    if (!pageContent.has(el)) return null;
    const attr = el.getAttribute("style");
    el.style.removeProperty("content");
    try {
      return original(cssPicture(el));
    } finally {
      // The same text as before, so the page's observers and the extension's own see no change.
      if (attr === null) el.removeAttribute("style");
      else el.setAttribute("style", attr);
    }
  }

  /** Recolors images whose CSS picture changed, after a new class or a new screen density. */
  function recheckContent() {
    if (!active) return;
    for (const el of contentImages) {
      if (!el.isConnected) { contentImages.delete(el); continue; }
      const now = urlsOf(el)[0];
      const last = shown.get(el);
      if (last && last.from === now) continue;
      if (last) hide(el);
      void handle(el);
    }
  }
  // Zooming or moving to another screen changes which picture of an image set shows.
  let resolution: MediaQueryList | null = null;
  const watchResolution = () => {
    resolution?.removeEventListener("change", onResolution);
    resolution = matchMedia(`(resolution: ${devicePixelRatio}dppx)`);
    resolution.addEventListener("change", onResolution);
  };
  const onResolution = () => { watchResolution(); recheckContent(); };
  watchResolution();

  /** The picture an image's CSS content shows, if any: one URL, or the one an image set picks for this screen. */
  function cssPicture(el: HTMLImageElement): { url: string; density: number } | null {
    const content = getComputedStyle(el).content;
    if (content.startsWith("url(")) {
      const url = content.match(/^url\("(.+)"\)$/)?.[1];
      return url ? { url, density: 1 } : null;
    }
    if (!content.startsWith("image-set(")) return null;
    // Computed image sets read like: url("a.png") 1dppx, url("b.avif") 2dppx type("image/avif").
    const options = [...content.matchAll(/url\("((?:[^"\\]|\\.)*)"\) ([\d.]+)dppx(?: type\("([^"]*)"\))?/g)]
      .filter((m) => !m[3] || /^image\/(png|jpeg|gif|webp|avif|svg\+xml|apng|bmp|x-icon)$/.test(m[3]))
      .map((m) => ({ url: m[1], density: Number(m[2]) }))
      .sort((a, b) => a.density - b.density);
    // The browser picks the smallest picture dense enough for the screen, or else the densest.
    return options.find((o) => o.density >= devicePixelRatio) ?? options.at(-1) ?? null;
  }

  function externalUse(el: Element) {
    const href = el.getAttribute("href") ?? el.getAttributeNS(xlink, "href");
    return !!href && !href.startsWith("#") && href.includes("#");
  }

  async function handle(el: Element) {
    const run = generation;
    if (!active || !el.isConnected) return;
    if (el instanceof HTMLImageElement && !el.complete) {
      el.addEventListener("load", () => { if (run === generation) void handle(el); }, { once: true });
      return;
    }
    if (waiting.get(el) === run) return;
    waiting.set(el, run);
    try {
      if (el.localName === "use") return await handleUse(el, run);
      const [url] = urlsOf(el);
      if (!url) return;
      if (el instanceof HTMLImageElement && url.startsWith("blob:")) {
        blobImages.set(url, new WeakRef(el));
        if (blobImages.size > maxSources) blobImages.delete(blobImages.keys().next().value!);
      }
      // A logo on a photo was drawn for that photo, which keeps its colors; it keeps its own, as text there does.
      if (el instanceof HTMLImageElement && !pageContent.has(el) && (await onPhoto(el))) {
        if (run !== generation || !active) return;
        restore(el);
        hide(el);
        // Text on the logo is on its own colors, so they're read all the same.
        await source(bare(url));
        if (run === generation && active) recheckOnce(el, url);
        return;
      }
      // An image is often see-through, like a logo on a header, and drawn on what's under it. A
      // picture from CSS shares its copy with the page's rules, which are the same everywhere.
      const done = await result(url, "element", el instanceof HTMLImageElement && !pageContent.has(el) ? host.surfaceOf(el) : null, grayed(el));
      if (run !== generation || !active || urlsOf(el)[0] !== url) return;
      if (done.kind === "unreadable" && done.origin && !/\.jpe?g(\?|#|$)/i.test(url) && visible(el)) host.blocked(done.origin);
      if (done.kind !== "recolored") {
        restore(el);
        hide(el);
        // Photos, animations and pictures the extension can't read are toned instead; tiny or broken ones are left alone.
        if (done.kind === "photo" || done.kind === "unreadable") tone(el, true);
        // What's on its see-through parts was taken to be on a photo until now.
        recheckOnce(el, url);
        return;
      }
      tone(el, false);
      await swap(el, url, done.url + fragmentOf(url), run);
    } finally {
      if (waiting.get(el) === run) waiting.delete(el);
    }
  }

  /** The address of a computed background that is one url() and nothing else, unescaped. */
  function onlyURL(value: string) {
    const match = /^url\("((?:[^"\\]|\\.)*)"\)$/.exec(value);
    return match ? match[1].replace(/\\(.)/g, "$1") : null;
  }

  /**
   * A logo an element draws as a CSS background, its own or a ::before or ::after's, on a photo,
   * keeps its colors, as an image there does. The page's rules share one recolored copy, so the
   * element is given the original.
   */
  async function backgroundOnPhoto(el: Element, background?: string) {
    // The element's own background, then its ::before and ::after, like a wordmark beside a logo.
    for (const layer of [null, "::before", "::after"] as const) {
      if (!layer && background && !background.includes("url(")) continue;
      const content = layer && host.contentOf(el, layer);
      if (content === "none" || content === "normal") continue;
      const style = getComputedStyle(el, layer);
      const shown = onlyURL(style.backgroundImage);
      if (!shown) continue;
      const original = fromOf(shown) ?? shown;
      if (original.startsWith("blob:")) continue;
      const run = generation;
      const found = await source(bare(original)).catch(() => null);
      if (!found || !(found.kind === "svg" || (found.kind === "raster" && found.graphic))) continue;
      // The picture is the element's own background, so what's under it is what's under the element's.
      if (!(await onPhoto(el, true)) || run !== generation || !active) return;
      // The page's rules may have taken the recolored copy meanwhile; it's still the same picture.
      const now = onlyURL(getComputedStyle(el, layer).backgroundImage);
      if (!now || (fromOf(now) ?? now) !== original) continue;
      const css = `url("${original.replace(/["\\]/g, "\\$&").replace(/\n/g, "\\a ")}")`;
      if (layer) host.layerRule(el, layer, `background-image:${css}!important`);
      else host.setInline(el, "background-image", css);
    }
  }

  /** Whether an image is drawn on a photo or a video, which keep their colors. */
  async function onPhoto(el: Element, layer = false) {
    const under = host.pictureUnder(el, layer);
    if (!under) return false;
    if (under === "video") return true;
    const found = await source(bare(under)).catch(() => null);
    if (found?.kind === "unreadable") return /\.jpe?g(\?|#|$)/i.test(under);
    return found?.kind === "raster" && !found.graphic;
  }

  const visible = (el: Element) => {
    const rect = el.getBoundingClientRect();
    return rect.width * rect.height >= 16 || el instanceof HTMLLinkElement;
  };

  /** Shows the recolored picture: through CSS content for images, in place of the page's URL for everything else. */
  async function swap(el: Element, from: string, url: string, run: number) {
    if (el instanceof HTMLImageElement) {
      // Decoding first keeps the picture from flashing empty while the new one loads.
      const image = new Image();
      const shownURL = await allowed(el, url);
      if (!shownURL) return;
      image.src = shownURL;
      try { await image.decode(); } catch { return; }
      if (run !== generation || !active || urlsOf(el)[0] !== from) return;
      // A picture chosen for a dense screen, like one marked 2x in srcset, shows at a fraction of its
      // pixel size; the copy says the same, or an image with no set size would grow.
      // A CSS picture says its own density.
      let source = "";
      try { source = new URL(el.currentSrc || el.src, el.baseURI).href; } catch { /* no picture */ }
      const ratio = pageContent.get(el) ?? (from === source && el.naturalWidth && image.naturalWidth ? image.naturalWidth / el.naturalWidth : 1);
      const density = Math.abs(ratio - 1) < 0.01 ? 1 : Math.round(ratio * 1000) / 1000;
      shown.set(el, { url: shownURL, from, image, density });
      showContent(el, shownURL, density);
    } else {
      const shownURL = await allowed(el, url);
      if (run !== generation || !active || urlsOf(el)[0] !== from) return;
      if (!shownURL) return restore(el);
      write(el, track(el), attrOf(el), shownURL);
    }
    recheck(el);
  }

  function recheckOnce(el: Element, url: string) {
    if (!copyOf(el) || recheckedFor.get(el) === url) return;
    recheckedFor.set(el, url);
    recheck(el);
  }

  /** Has what's drawn on a picture checked again, together with what's on others that change at about the same time. */
  function recheck(el: Element) {
    swappedNow.push(el);
    clearTimeout(swapTimer);
    swapTimer = window.setTimeout(() => { const list = swappedNow; swappedNow = []; releaseBrief(); if (active) host.swapped(list); }, 60);
  }

  function showContent(el: HTMLImageElement, url: string, density: number) {
    const now = getComputedStyle(el).content;
    if (now.includes(`"${url}"`) && now.startsWith("image-set") === (density !== 1)) return;
    host.setInline(el, "content", density === 1 ? `url("${url}")` : `image-set(url("${url}") ${density}x)`);
  }

  /** Stops drawing an image from a recolored copy. */
  function hide(el: Element) {
    if (!(el instanceof HTMLImageElement) || !shown.has(el)) return;
    shown.delete(el);
    host.removeInline(el, "content");
  }

  /** The recolored copy an image is drawn from, for reading its colors. */
  function drawable(el: Element) {
    return el instanceof HTMLImageElement ? shown.get(el)?.image ?? null : null;
  }

  function track(el: Element) {
    let record = tracked.get(el);
    if (!record) {
      record = { attrs: new Map(), mine: new Map(), fights: 0 };
      tracked.set(el, record);
    }
    return record;
  }

  function write(el: Element, record: Tracked, name: string, value: string | null) {
    const xlinkOnly = name === "href" && !el.hasAttribute("href") && el.hasAttributeNS(xlink, "href");
    const current = xlinkOnly ? el.getAttributeNS(xlink, "href") : el.getAttribute(name);
    if (!record.attrs.has(name)) record.attrs.set(name, current !== null ? fromOf(current) ?? current : current);
    record.mine.set(name, value);
    if (current === value) return;
    if (value === null) el.removeAttribute(name);
    else if (xlinkOnly) el.setAttributeNS(xlink, "xlink:href", value);
    else el.setAttribute(name, value);
  }

  /** Puts the page's own pictures back on one element. */
  function restore(el: Element) {
    const record = tracked.get(el);
    if (!record) return;
    tracked.delete(el);
    for (const [name, value] of record.attrs) {
      const xlinkOnly = name === "href" && !el.hasAttribute("href") && el.hasAttributeNS(xlink, "href");
      const current = xlinkOnly ? el.getAttributeNS(xlink, "href") : el.getAttribute(name);
      // The page changed it since; its own value stays.
      if (current !== record.mine.get(name)) continue;
      if (value === null) el.removeAttribute(name);
      else if (xlinkOnly) el.setAttributeNS(xlink, "xlink:href", value);
      else el.setAttribute(name, value);
    }
  }

  /**
   * The page changed a picture attribute. Writes the extension made itself are ignored; the
   * page's own become the values to restore, and the picture is recolored again. A page that keeps
   * putting its own picture back wins, so the two don't trade it forever.
   */
  function changed(el: Element, name: string) {
    if (!active) return;
    const record = tracked.get(el);
    const value = name === "xlink:href" ? el.getAttributeNS(xlink, "href") : el.getAttribute(name);
    const key = name === "xlink:href" ? "href" : name;
    // A new picture for an image: the old recolored copy goes at once, and the new one is recolored once it loads.
    const img = el instanceof HTMLSourceElement ? el.parentElement?.querySelector(":scope > img") : el;
    if (img instanceof HTMLImageElement) {
      if (shown.get(img)?.from !== urlsOf(img)[0]) hide(img);
      return void handle(img);
    }
    if (record) {
      if (record.mine.get(key) === value) return;
      record.attrs.set(key, value !== null ? fromOf(value) ?? value : value);
      record.mine.set(key, value);
      if (++record.fights > fightLimit) {
        restore(el);
        tone(el, false);
        given.add(el);
        return;
      }
    }
    if (given.has(el)) return;
    if (value && fromOf(value) !== null) return;
    if (!el.matches(kinds) && !(el instanceof HTMLLinkElement)) return;
    void handle(el);
  }
  const given = new WeakSet<Element>();

  // ---------- <use> sprites ----------

  /** An icon drawn from another SVG file is copied, recolored, into the page so the page can draw it. */
  async function handleUse(el: Element, run: number) {
    const value = pageValue(el, "href");
    if (!value) return;
    const [file, id] = value.split("#");
    let url: string;
    try { url = new URL(file, el.baseURI).href; } catch { return; }
    // Browsers only draw sprites from the page's own site.
    if (new URL(url).origin !== location.origin) return;
    const found = await source(url);
    if (found.kind !== "svg" || run !== generation || !active) return;
    const root = el.getRootNode() as Document | ShadowRoot;
    let holder = sprites.get(root);
    if (!holder) {
      const svg = document.createElementNS(svgNS, "svg");
      svg.setAttribute("aria-hidden", "true");
      svg.setAttribute("data-hexmix-ui", "");
      svg.style.cssText = "position:absolute;width:0;height:0;overflow:hidden";
      (root instanceof Document ? root.body ?? root.documentElement : root).append(svg);
      holder = { holder: svg, prefixes: new Map() };
      sprites.set(root, holder);
    }
    const key = `${url}\n${host.key()}`;
    let prefix = holder.prefixes.get(key);
    if (!prefix) {
      const text = await recolorSVG(found.text, { standalone: false });
      if (!text || run !== generation || !active) return;
      prefix = `hexmix${sprites.size}-${holder.prefixes.size}-`;
      const doc = parseSVG(text)!;
      const group = document.createElementNS(svgNS, "g");
      group.dataset.from = url;
      for (const node of Array.from(doc.documentElement.childNodes)) group.append(document.importNode(node, true));
      prefixIds(group, prefix);
      // The previous mapping's copy of the same file goes.
      holder.holder.querySelector(`g[data-from="${CSS.escape(url)}"]`)?.remove();
      for (const [k] of holder.prefixes) if (k.startsWith(`${url}\n`)) holder.prefixes.delete(k);
      holder.holder.append(group);
      holder.prefixes.set(key, prefix);
    }
    const record = track(el);
    write(el, record, "href", `#${prefix}${id}`);
  }

  // ---------- Silhouettes ----------

  /**
   * A CSS filter like `brightness(0) invert(1)` draws a picture as one flat color, often a
   * white logo for a dark header. That color follows the palette like any other, and stays visible
   * on the surface under it.
   */
  function silhouette(el: Element, filter = getComputedStyle(el).filter) {
    if (!filter.includes("brightness(0") || filter.includes("hexmix")) return false;
    const level = flatColor(filter);
    if (!level) return false;
    const flat = level.color;
    let [color] = host.mapColors([flat], [1]);
    // It stays visible on what it's drawn on, like a white logo on a bar that stays dark.
    const surface = host.surfaceOf(el);
    if (surface) color = keepVisible(flat, color, surface);
    const id = `hexmix-fill-${hexOf(color)}`;
    const root = el.getRootNode() as Document | ShadowRoot;
    if (!fills.has(root)) fills.set(root, new Set());
    fills.get(root)!.add(hexOf(color));
    ensureFilter(root);
    host.setInline(el, "filter", [`url("#${id}")`, ...level.rest].join(" "));
    return true;
  }

  // ---------- Photos ----------

  /** Tones a photo, video or canvas with the palette, or takes the tone off. */
  function tone(el: Element, on: boolean) {
    if (!on || !photos) {
      // Its inline filter is undone with the rest of the page's inline styles.
      filtered.delete(el);
      return;
    }
    const root = el.getRootNode() as Document | ShadowRoot;
    ensureFilter(root);
    const own = getComputedStyle(el).filter;
    const base = own && own !== "none" && !own.includes(filterId) ? ` ${own}` : "";
    host.setInline(el, "filter", `url("#${filterId}")${base}`);
    filtered.add(el);
  }

  function ensureFilter(root: Document | ShadowRoot) {
    let svg = filters.get(root);
    if (!svg?.isConnected) {
      svg = document.createElementNS(svgNS, "svg");
      svg.setAttribute("aria-hidden", "true");
      svg.setAttribute("data-hexmix-ui", "");
      svg.style.cssText = "position:absolute;width:0;height:0;overflow:hidden;pointer-events:none";
      (root instanceof Document ? root.body ?? root.documentElement : root).append(svg);
      filters.set(root, svg);
    }
    const text = filterMarkup(host.tones()) + [...(fills.get(root) ?? [])].map(fillMarkup).join("");
    if (filterText.get(svg) === text) return;
    filterText.set(svg, text);
    svg.innerHTML = text;
  }

  // ---------- Lifecycle ----------

  /** Starts or restarts recoloring pictures for the current mapping. */
  function begin() {
    active = true;
    generation++;
    for (const [root] of filters) ensureFilter(root);
    // Elements already recolored for an older mapping keep showing it until the new one is ready.
    for (const el of tracked.keys()) if (el.isConnected) watch(el);
  }

  function setPhotos(on: boolean) {
    photos = on;
  }

  // ---------- Following a drag ----------

  /** Copies made for one step of a drag, freed once nothing shows them. */
  const briefs = new Set<string>();
  let followRun: Promise<void> | null = null;
  let followAgain = false;

  function releaseBrief() {
    for (const url of briefs) {
      if (inUse(url)) continue;
      briefs.delete(url);
      made.delete(url);
      if (url.startsWith("blob:")) URL.revokeObjectURL(url);
    }
  }

  /**
   * Redraws the images on screen for the palette as it is now. A drag asks for this many times a
   * second; while one round is drawing, only the latest request is kept. Copies for a passing color
   * aren't kept for later, and pictures elsewhere wait for the apply that ends the drag.
   */
  function follow() {
    if (!active) return;
    if (followRun) { followAgain = true; return; }
    followRun = (async () => {
      do {
        followAgain = false;
        const run = generation;
        await Promise.all([...shown].map(([el, entry]) => followImage(el, entry, run).catch(() => {})));
        releaseBrief();
      } while (followAgain && active);
    })().finally(() => { followRun = null; });
  }

  async function followImage(el: HTMLImageElement, entry: { from: string; url: string; density: number }, run: number) {
    // Small enough to redraw many times a second.
    if (!el.isConnected || el.naturalWidth * el.naturalHeight > 1_000_000) return;
    const box = el.getBoundingClientRect();
    if (!box.width || !box.height || box.bottom < 0 || box.right < 0 || box.top > innerHeight || box.left > innerWidth) return;
    const found = await source(entry.from);
    if (found.kind === "raster" && found.animated) return;
    const key = `${host.key()}|plain`;
    const done = await limit(() => render(entry.from, key, "element", pageContent.has(el) ? null : host.surfaceOf(el), grayed(el), true));
    if (done.kind !== "recolored") return;
    made.set(done.url, { from: entry.from, key, average: done.average });
    briefs.add(done.url);
    const image = new Image();
    image.src = done.url;
    try { await image.decode(); } catch { return; }
    // An apply since then draws the picture itself.
    if (run !== generation || !active || shown.get(el)?.from !== entry.from) return;
    shown.set(el, { url: done.url, from: entry.from, image, density: entry.density });
    showContent(el, done.url, entry.density);
  }

  function reset() {
    active = false;
    generation++;
    near.disconnect();
    observed.clear();
    for (const el of [...tracked.keys()]) restore(el);
    // Their CSS content is undone with the page's other inline styles.
    shown.clear();
    contentImages.clear();
    filtered.clear();
    for (const { holder } of sprites.values()) holder.remove();
    sprites.clear();
    for (const svg of filters.values()) svg.remove();
    filters.clear();
    fills.clear();
    // Pictures the extension couldn't read may be readable after the user allows their site.
    for (const [url, found] of sources) void found.then((s) => { if (s.kind === "unreadable") sources.delete(url); });
    for (const [id, value] of settled) if (value.kind === "unreadable") { settled.delete(id); results.delete(id); }
  }

  /** Forgets elements the page removed; their inline styles are restored with the page's others. */
  function forget() {
    for (const el of [...tracked.keys()]) if (!el.isConnected) restore(el);
    for (const el of [...shown.keys()]) if (!el.isConnected) shown.delete(el);
    for (const el of filtered) if (!el.isConnected) filtered.delete(el);
    for (const el of contentImages) if (!el.isConnected) contentImages.delete(el);
    for (const el of [...waiting.keys()]) if (!el.isConnected) waiting.delete(el);
    for (const el of observed) if (!el.isConnected) { near.unobserve(el); observed.delete(el); }
  }

  /** Keeps the pictures of the last few mappings, so comparing and undo don't redo the work. */
  function remember(key: string) {
    const base = key.split("|")[0];
    const at = keysSeen.indexOf(base);
    if (at !== -1) keysSeen.splice(at, 1);
    keysSeen.push(base);
    while (keysSeen.length > keptKeys) {
      const old = keysSeen.shift()!;
      for (const [id, value] of settled) {
        if (!id.split("\n")[1].startsWith(`${old}|`)) continue;
        settled.delete(id);
        results.delete(id);
        // A picture still shown somewhere stays; it is replaced when it scrolls into view.
        const inline = value.kind === "recolored" ? inlined.get(value.url) : undefined;
        if (value.kind === "recolored" && !inUse(value.url)) {
          made.delete(value.url);
          inlined.delete(value.url);
          void inline?.then((data) => { if (!inUse(data)) made.delete(data); }, () => {});
          if (value.url.startsWith("blob:")) URL.revokeObjectURL(value.url);
        }
      }
    }
  }

  function inUse(url: string) {
    for (const entry of shown.values()) if (entry.url === url) return true;
    for (const record of tracked.values()) {
      for (const value of record.mine.values()) if (value?.includes(url)) return true;
    }
    return false;
  }

  // ---------- Picking ----------

  /** The picture's original color under a point on the screen, for picking a color from a logo. */
  /**
   * The original color of the picture under a point: an image's own picture, placed by object-fit
   * and object-position, or the top CSS background picture, placed by background-size, -position,
   * -origin and -repeat.
   */
  async function colorAt(el: Element, x: number, y: number): Promise<RGBA | null> {
    const style = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    const image = el.matches("img, input[type=image], image");
    let url: string | undefined, layer = 0;
    if (image) url = urlsOf(el)[0];
    else {
      const layers = splitLayers(style.backgroundImage);
      layer = layers.findIndex((value) => /^url\(/i.test(value));
      const raw = layer === -1 ? null : layers[layer].match(/^url\(\s*["']?(.*?)["']?\s*\)$/i)?.[1];
      if (raw) url = originalOf(new URL(raw, document.baseURI).href);
    }
    if (!url) return null;
    const found = await source(url);
    let drawable: ImageBitmap | HTMLImageElement | null = null;
    let width = 0, height = 0;
    if (found.kind === "raster") {
      const bitmap = await createImageBitmap(found.blob);
      [drawable, width, height] = [bitmap, bitmap.width, bitmap.height];
    } else if (found.kind === "svg") {
      const picture = new Image();
      picture.src = URL.createObjectURL(new Blob([found.text], { type: "image/svg+xml" }));
      try { await picture.decode(); } catch { return null; } finally { URL.revokeObjectURL(picture.src); }
      // An SVG without its own size fills the box it is drawn in.
      [drawable, width, height] = [picture, picture.naturalWidth || Math.max(1, Math.round(box.width)), picture.naturalHeight || Math.max(1, Math.round(box.height))];
    }
    if (!drawable) return null;
    try {
      const at = image ? placeImage(el, style, box, width, height, x, y) : placeBackground(style, box, layer, width, height, x, y);
      if (!at) return null;
      const context = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true })!;
      context.drawImage(drawable, -Math.floor(at[0]), -Math.floor(at[1]), width, height);
      const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
      return a < 128 ? null : { r, g, b, a: 1 };
    } finally {
      if (drawable instanceof ImageBitmap) drawable.close();
    }
  }

  return { drawsFromCSS: () => contentImages.size > 0, drawable, copyOf, copyBefore, replace, seeThrough, sampleOf, begin, follow, reset, consider, considerIcons, changed, forget, recheckContent, cssURL, averageOf, covers, surfaceIn, refit, isBroken, isPhoto, originalOf, setPhotos, colorAt, recolorSVGNow, madeFrom, photos: () => photos, toned: (el: Element) => filtered.has(el), isMade: (url: string) => !!entryOf(url) };

  // ---------- Helpers that need nothing from the page ----------

  function limit<T>(task: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const start = () => {
        running++;
        task().then(resolve, reject).finally(() => { running--; queue.shift()?.(); });
      };
      running < parallel ? start() : queue.push(start);
    });
  }
}

/**
 * Joins PNG frames of one size into an animated PNG that plays them in order, each replacing the
 * last. Returns null if the frames weren't encoded alike.
 */
function assembleAPNG(frames: { png: Uint8Array; delay: number }[], repetitions: number): Uint8Array | null {
  const chunksOf = (png: Uint8Array) => {
    const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
    const list: { type: string; data: Uint8Array }[] = [];
    for (let at = 8; at + 8 <= png.length;) {
      const length = view.getUint32(at);
      const type = String.fromCharCode(...png.subarray(at + 4, at + 8));
      list.push({ type, data: png.subarray(at + 8, at + 8 + length) });
      at += 12 + length;
    }
    return list;
  };
  const parts: Uint8Array[] = [frames[0].png.subarray(0, 8)];
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    parts.push(out);
  };
  const u32 = (...values: number[]) => {
    const out = new Uint8Array(values.length * 4);
    values.forEach((v, i) => new DataView(out.buffer).setUint32(i * 4, v));
    return out;
  };
  const first = chunksOf(frames[0].png);
  const header = first.find((c) => c.type === "IHDR")!.data;
  const size = new DataView(header.buffer, header.byteOffset, header.byteLength);
  chunk("IHDR", header);
  // Infinity means forever, which APNG writes as 0 plays.
  chunk("acTL", u32(frames.length, Number.isFinite(repetitions) ? repetitions + 1 : 0));
  let sequence = 0;
  frames.forEach((frame, index) => {
    const chunks = index === 0 ? first : chunksOf(frame.png);
    const ihdr = chunks.find((c) => c.type === "IHDR")?.data;
    if (!ihdr || ihdr.some((byte, i) => byte !== header[i])) throw new Error("frames differ");
    const control = new Uint8Array(26);
    const view = new DataView(control.buffer);
    view.setUint32(0, sequence++);
    view.setUint32(4, size.getUint32(0));
    view.setUint32(8, size.getUint32(4));
    // Offsets 12 and 16 stay 0; the delay is in milliseconds, then dispose none and blend source.
    view.setUint16(20, Math.max(0, Math.min(65535, Math.round(frame.delay))));
    view.setUint16(22, 1000);
    control[24] = 0;
    control[25] = 0;
    chunk("fcTL", control);
    for (const c of chunks) {
      if (c.type !== "IDAT") continue;
      if (index === 0) chunk("IDAT", c.data);
      else {
        const data = new Uint8Array(4 + c.data.length);
        new DataView(data.buffer).setUint32(0, sequence++);
        data.set(c.data, 4);
        chunk("fdAT", data);
      }
    }
  });
  chunk("IEND", new Uint8Array(0));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(bytes: Uint8Array) {
  let c = 0xffffffff;
  for (const b of bytes) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** The layers of a computed background value, top first. */
function splitLayers(value: string) {
  const layers: string[] = [];
  let depth = 0, from = 0;
  for (let i = 0; i < value.length; i++) {
    if (value[i] === "(") depth++;
    else if (value[i] === ")") depth--;
    else if (value[i] === "," && depth === 0) { layers.push(value.slice(from, i).trim()); from = i + 1; }
  }
  layers.push(value.slice(from).trim());
  return layers;
}

/** A length or percentage of `whole`; null for auto. Simple calc() sums of the two are understood. */
function lengthOf(token: string, whole: number): number | null {
  token = token.trim();
  if (!token || token === "auto") return null;
  const sum = token.match(/^calc\((.*)\)$/i)?.[1];
  if (sum) return sum.split(/\s+(?=[+-]\s)/).reduce((total, part) => {
    const [, sign, rest] = part.match(/^([+-])?\s*(.*)$/)!;
    return total + (sign === "-" ? -1 : 1) * (lengthOf(rest, whole) ?? 0);
  }, 0);
  return token.endsWith("%") ? (parseFloat(token) / 100) * whole : parseFloat(token) || 0;
}

/** Where a point falls in a picture of `width` by `height` pixels drawn at `size` and `offset` in `area`. */
function pixelIn(area: DOMRect, size: [number, number], offset: [number, number], repeat: [boolean, boolean], width: number, height: number, x: number, y: number): [number, number] | null {
  let lx = x - area.left - offset[0], ly = y - area.top - offset[1];
  const [w, h] = size;
  if (!(w > 0) || !(h > 0)) return null;
  if (repeat[0]) lx = ((lx % w) + w) % w;
  if (repeat[1]) ly = ((ly % h) + h) % h;
  if (lx < 0 || ly < 0 || lx >= w || ly >= h) return null;
  return [(lx / w) * width, (ly / h) * height];
}

/** The box a picture is placed in: the border, padding or content box. */
function boxOf(style: CSSStyleDeclaration, box: DOMRect, which: string) {
  const side = (name: string) => parseFloat(style.getPropertyValue(name)) || 0;
  const inset = (kind: "border" | "padding") => kind === "border"
    ? [side("border-top-width"), side("border-right-width"), side("border-bottom-width"), side("border-left-width")]
    : [side("padding-top"), side("padding-right"), side("padding-bottom"), side("padding-left")];
  const cut = which === "border-box" ? [0, 0, 0, 0] : which === "padding-box" ? inset("border") : inset("border").map((v, i) => v + inset("padding")[i]);
  return new DOMRect(box.left + cut[3], box.top + cut[0], Math.max(0, box.width - cut[1] - cut[3]), Math.max(0, box.height - cut[0] - cut[2]));
}

function placeImage(el: Element, style: CSSStyleDeclaration, box: DOMRect, width: number, height: number, x: number, y: number) {
  const area = el instanceof SVGElement ? box : boxOf(style, box, "content-box");
  const fit = style.objectFit;
  const contain = Math.min(area.width / width, area.height / height), cover = Math.max(area.width / width, area.height / height);
  const k = fit === "contain" ? contain : fit === "cover" ? cover : fit === "none" ? 1 : fit === "scale-down" ? Math.min(1, contain) : 0;
  const size: [number, number] = k ? [width * k, height * k] : [area.width, area.height];
  const [px = "50%", py = "50%"] = style.objectPosition.split(/\s+/);
  const offset: [number, number] = [lengthOf(px, area.width - size[0]) ?? 0, lengthOf(py, area.height - size[1]) ?? 0];
  return pixelIn(area, size, offset, [false, false], width, height, x, y);
}

function placeBackground(style: CSSStyleDeclaration, box: DOMRect, layer: number, width: number, height: number, x: number, y: number) {
  const pickLayer = (value: string) => { const list = splitLayers(value); return list[layer % list.length] ?? ""; };
  const area = style.backgroundAttachment.split(",")[layer]?.trim() === "fixed"
    ? new DOMRect(0, 0, innerWidth, innerHeight)
    : boxOf(style, box, pickLayer(style.backgroundOrigin) || "padding-box");
  const sizeValue = pickLayer(style.backgroundSize);
  let size: [number, number];
  if (sizeValue === "cover" || sizeValue === "contain") {
    const k = (sizeValue === "cover" ? Math.max : Math.min)(area.width / width, area.height / height);
    size = [width * k, height * k];
  } else {
    const [a = "auto", b = "auto"] = sizeValue.split(/\s+(?![^(]*\))/);
    let w = lengthOf(a, area.width), h = lengthOf(b, area.height);
    if (w === null && h === null) [w, h] = [width, height];
    else if (w === null) w = (h! * width) / height;
    else if (h === null) h = (w * height) / width;
    size = [w, h!];
  }
  const offset: [number, number] = [lengthOf(pickLayer(style.backgroundPositionX), area.width - size[0]) ?? 0, lengthOf(pickLayer(style.backgroundPositionY), area.height - size[1]) ?? 0];
  const repeat = pickLayer(style.backgroundRepeat).split(/\s+/);
  const across = repeat[0] === "repeat-x" ? [true, false] : repeat[0] === "repeat-y" ? [false, true] : [repeat[0], repeat[1] ?? repeat[0]].map((v) => v !== "no-repeat");
  return pixelIn(area, size, offset, across as [boolean, boolean], width, height, x, y);
}

let running = 0;
const queue: (() => void)[] = [];

const toneShare = 0.7;

function parseSVG(text: string): XMLDocument | null {
  const doc = new DOMParser().parseFromString(text, "image/svg+xml");
  if (doc.querySelector("parsererror") || doc.documentElement?.localName !== "svg") return null;
  return doc;
}

function isSVG(type: string, head: Uint8Array) {
  if (/svg/i.test(type)) return true;
  const text = new TextDecoder().decode(head).replace(/^﻿/, "").trimStart();
  return text.startsWith("<") && /<svg[\s>]/i.test(text);
}

/** Whether the file holds more than one frame: GIF, PNG (APNG), WebP and AVIF animations. */
/** Whether a picture is in a format made for photos: JPEG, AVIF or HEIC, or WebP with lossy data. */
function isLossy(head: Uint8Array) {
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return true;
  const text = String.fromCharCode(...head.subarray(0, 64));
  if (text.slice(4, 8) === "ftyp" && /^(avi[fs]|hei[cxms]|mif1)/.test(text.slice(8, 12))) return true;
  return text.startsWith("RIFF") && text.slice(8, 12) === "WEBP" && text.includes("VP8 ");
}

function isAnimated(head: Uint8Array, bytes: Uint8Array) {
  const ascii = (at: number, length: number) => String.fromCharCode(...head.subarray(at, at + length));
  const has = (text: string, within = bytes) => {
    const codes = Array.from(text, (c) => c.charCodeAt(0));
    outer: for (let i = 0; i <= within.length - codes.length; i++) {
      for (let j = 0; j < codes.length; j++) if (within[i + j] !== codes[j]) continue outer;
      return i;
    }
    return -1;
  };
  if (ascii(0, 4) === "GIF8") return has("NETSCAPE2.0") !== -1 || has("ANIMEXTS1.0") !== -1 || gifFrames(bytes) > 1;
  if (head[0] === 0x89 && ascii(1, 3) === "PNG") {
    const actl = has("acTL"), idat = has("IDAT");
    return actl !== -1 && (idat === -1 || actl < idat);
  }
  if (ascii(0, 4) === "RIFF" && ascii(8, 4) === "WEBP") return ascii(12, 4) === "VP8X" ? (head[20] & 0x02) !== 0 : false;
  if (ascii(4, 4) === "ftyp") return ascii(8, 4) === "avis" || has("avis", head) !== -1;
  return false;
}

/** Counts image descriptors in the part of a GIF read so far. */
function gifFrames(bytes: Uint8Array) {
  let frames = 0;
  for (let i = 13; i < bytes.length - 1; i++) {
    if (bytes[i] === 0x21 && bytes[i + 1] === 0xf9) frames++;
    if (frames > 1) break;
  }
  return frames;
}

/** A pixel's color, rounded so that nearly equal ones count as one. */
const shade = (data: Uint8ClampedArray, i: number) => ((data[i] >> 3) << 10) | ((data[i + 1] >> 3) << 5) | (data[i + 2] >> 3);

/** Whether a third of the pixels outside a picture's common colors have only others like them around. */
function clumped(data: Uint8ClampedArray, width: number, common: Set<number>) {
  const rare = (i: number) => i >= 0 && i < data.length && data[i + 3] >= 128 && !common.has(shade(data, i));
  let all = 0, inside = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (!rare(i)) continue;
    all++;
    if (rare(i - 4) && rare(i + 4) && rare(i - width * 4) && rare(i + width * 4)) inside++;
  }
  return inside > all / 3;
}

/**
 * Decides whether a picture is a flat-color graphic and finds its colors. Photos spread over
 * thousands of shades; logos, icons and illustrations use a few, plus anti-aliasing between them.
 */
function analyze(bitmap: ImageBitmap, lossy = false, jpeg = false): Graphic | null {
  // A picture in a photo format that is large in both directions is content even when flat, like
  // album art, a book cover or a video thumbnail. Logos saved this way are short banners.
  if (lossy && Math.min(bitmap.width, bitmap.height) >= 200) return null;
  const scale = Math.min(1, 160 / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale)), height = Math.max(1, Math.round(bitmap.height * scale));
  const context = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true })!;
  // Nearest-neighbor sampling keeps edges from inventing in-between colors.
  context.imageSmoothingEnabled = false;
  context.drawImage(bitmap, 0, 0, width, height);
  const data = context.getImageData(0, 0, width, height).data;
  const bins = new Map<number, { n: number; r: number; g: number; b: number }>();
  let opaque = 0, pairs = 0, smoothPairs = 0, steps = 0, vivid = 0, turns = 0, sumA = 0, sumB = 0;
  const strong: [number, number][] = [];
  const hues = new Array<number>(12).fill(0);
  const grays = new Array<number>(16).fill(0);
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    opaque++;
    // Shaded icons change gradually from pixel to pixel; photos are full of texture and noise.
    if ((i / 4) % width > 0 && data[i - 1] >= 128) {
      pairs++;
      const change = Math.max(Math.abs(data[i] - data[i - 4]), Math.abs(data[i + 1] - data[i - 3]), Math.abs(data[i + 2] - data[i - 2]));
      if (change <= 12) smoothPairs++;
      // A gradient changes a little from one pixel to the next; flat color doesn't change at all.
      if (change > 0 && change <= 12) steps++;
      // Texture and noise go lighter and darker by turns, where a gradient keeps going one way.
      if ((i / 4) % width > 1 && data[i - 5] >= 128) {
        const sum = (at: number) => data[at] + data[at + 1] + data[at + 2], now = sum(i) - sum(i - 4), last = sum(i - 4) - sum(i - 8);
        if (now * last < 0 && Math.min(Math.abs(now), Math.abs(last)) > 6) turns++;
      }
    }
    const lab = toOklab({ r: data[i], g: data[i + 1], b: data[i + 2], a: 1 });
    const chroma = Math.hypot(lab.a, lab.b);
    if (chroma > 0.1) {
      strong.push([lab.a / chroma, lab.b / chroma]);
      sumA += lab.a / chroma; sumB += lab.b / chroma;
    }
    if (chroma > 0.04) {
      vivid++;
      hues[Math.floor(((Math.atan2(lab.b, lab.a) / Math.PI + 1) * 6)) % 12]++;
    }
    if (Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]) <= 16) grays[Math.min(15, Math.floor((data[i] + data[i + 1] + data[i + 2]) / 48))]++;
    const key = shade(data, i);
    const bin = bins.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    bin.n++; bin.r += data[i]; bin.g += data[i + 1]; bin.b += data[i + 2];
    bins.set(key, bin);
  }
  if (!opaque) return { centers: [], weights: [], open: true };
  const sorted = [...bins.values()].sort((a, b) => b.n - a.n);
  // Nothing but shades of one strong color, with no texture, is a background someone drew, like a green
  // glow saved as a file. A photo on a colored backdrop has skin, grays or grain in it.
  const mean = Math.hypot(sumA, sumB) || 1, nearHue = strong.filter(([a, b]) => (a * sumA + b * sumB) / mean >= 0.9).length;
  const wash = opaque >= 1024 && opaque === data.length / 4 && nearHue >= opaque * 0.95 && turns <= pairs * 0.01;
  // So is a change from a plain color to a strong one with no edge anywhere in it. Any photo has edges or grain.
  const glow = !wash && opaque >= 1024 && opaque === data.length / 4 && strong.length >= opaque * 0.1 && strong.length <= opaque * 0.9 && nearHue >= strong.length * 0.95 && turns <= pairs * 0.01 && smoothPairs >= pairs * 0.999;
  // And so is artwork in few colors that are all shades of one, like a banner's words on a tint. A photo with as few is gray, like the Moon at night.
  const few = sorted.slice(0, 24).reduce((sum, bin) => sum + bin.n, 0);
  const tints = !jpeg && opaque === data.length / 4 && few >= opaque * 0.92 && vivid >= opaque * 0.04 && hues.filter((n) => n > vivid * 0.05).length === 1 && steps >= pairs * 0.3;
  const plain = wash || glow;
  // Such artwork is taken for one of the kinds of photo below.
  let spared = false;
  const photo = () => !tints || !(spared = true);
  const covered = sorted.slice(0, 48).reduce((sum, bin) => sum + bin.n, 0) / opaque;
  // Too many colors for a flat graphic. A shaded or gradient icon still counts: it has a see-through
  // background, changes smoothly, and keeps to a few hues, where a cut-out photo has texture and many hues.
  const families = hues.filter((n) => n > vivid * 0.05).length;
  const shaded = 1 - opaque / (data.length / 4) >= 0.1 && pairs > 0 && smoothPairs / pairs >= 0.9 && families <= 3;
  // Sites save photos as JPEG, AVIF or lossy WebP. A product photo on a plain studio background uses
  // few colors over most of its area, so in these formats a graphic must keep to even fewer.
  // At the size of an icon it's a logo, whose compressed edges are a larger part of it.
  const icon = Math.max(bitmap.width, bitmap.height) <= 64 && families >= 1 && families <= 2;
  if (!plain && covered < (lossy ? icon ? 0.94 : 0.97 : 0.85) && !shaded && photo()) return null;
  // A photo on a wide flat backdrop, like a cut-out of a person on a plain error page, passes that
  // count on its backdrop alone. Apart from the backdrop, a logo's few colors still cover nearly all
  // of it, where a photo spreads over hundreds of shades.
  const rest = opaque - sorted[0].n;
  if (!plain && !shaded && rest >= opaque * 0.05 && sorted.slice(1, 48).reduce((sum, bin) => sum + bin.n, 0) < rest * 0.75 && photo()) return null;
  // A large picture that still shows hundreds of distinct colors when shrunk, like a sale banner with
  // product photos on a flat color, is made of photos. A logo's few colors and their edges show far fewer.
  // A screenshot of an app shows as many, from the edges of its words, but few of its pixels have them,
  // and those lie along the edges. Where they lie together, they're a photo in it, like a person's face.
  const drawing = !lossy && few >= opaque * 0.9 && opaque - few <= rest * 0.25 && !clumped(data, width, new Set([...bins].sort(([, a], [, b]) => b.n - a.n).slice(0, 24).map(([key]) => key)));
  if (!plain && !shaded && !drawing && Math.min(bitmap.width, bitmap.height) >= 150 && bins.size >= 300 && photo()) return null;
  // A large picture in many distinct hues, like a climate map or a chart, is read by its colors: its
  // regions and series would merge if they took a palette's few colors. Logos keep to a few hues.
  // Small regions count, as a map's rarer zones do.
  if (Math.min(bitmap.width, bitmap.height) >= 150 && vivid / opaque >= 0.15 && hues.filter((n) => n > vivid * 0.02).length >= 7) return null;
  // A large picture with no see-through parts that is mostly soft gradient, like an ad banner with a
  // glow behind its words, is artwork: its shades would break into bands, and its words could lose
  // their contrast with what's behind them. One whose gradient stays near one color, like a card's
  // barely shaded navy, moves as a whole instead.
  const soft = Math.min(bitmap.width, bitmap.height) >= 100 && opaque / (data.length / 4) >= 0.95 && pairs > 0 && steps / pairs >= 0.3;
  // Black-and-white photos use only grays, so they look like few colors. Their tones spread over
  // many levels of gray, where a graphic's grays are a few flat ones; recoloring them would make
  // them look like negatives.
  // A wordmark cut out on a see-through banner isn't a photo, even when its anti-aliased letters
  // and their halo spread over many grays.
  const wordmark = bitmap.width >= bitmap.height * 3 && opaque / (data.length / 4) < 0.6;
  // Nor is a small shaded icon cut out of its background, like a gray microphone.
  const cutOut = Math.max(bitmap.width, bitmap.height) <= 64 && opaque / (data.length / 4) < 0.75;
  const levels = grays.map((n) => n / opaque).sort((a, b) => b - a);
  // Nor is a small line drawing, whose grays are only the edges between its black and its white.
  const lines = Math.max(bitmap.width, bitmap.height) <= 64 && pairs > 0 && smoothPairs / pairs < 0.35;
  if (!plain && !wordmark && !cutOut && !lines && levels.filter((share) => share >= 0.015).length >= 8 && levels.slice(2).reduce((sum, share) => sum + share, 0) >= 0.2 && photo()) return null;
  // Neighboring shades merge into one color, weighted by use.
  const centers: { color: RGBA; lab: ReturnType<typeof toOklab>; n: number }[] = [];
  for (const bin of sorted) {
    const color = { r: bin.r / bin.n, g: bin.g / bin.n, b: bin.b / bin.n, a: 1 };
    const lab = toOklab(color);
    const close = centers.find((c) => Math.hypot(c.lab.L - lab.L, c.lab.a - lab.a, c.lab.b - lab.b) < 0.035);
    if (close) {
      const total = close.n + bin.n;
      close.color = { r: (close.color.r * close.n + color.r * bin.n) / total, g: (close.color.g * close.n + color.g * bin.n) / total, b: (close.color.b * close.n + color.b * bin.n) / total, a: 1 };
      close.lab = toOklab(close.color);
      close.n = total;
    } else if (centers.length < 24 && bin.n / opaque > 0.002) {
      centers.push({ color, lab, n: bin.n });
    }
  }
  if (soft && !plain) {
    const [main] = [...centers].sort((a, b) => b.n - a.n);
    const near = centers.filter((c) => Math.hypot(c.lab.L - main.lab.L, c.lab.a - main.lab.a, c.lab.b - main.lab.b) < 0.13);
    // A photo taken at night is mostly dark too, but its darkness is made of many shades, and no one of them fills it.
    if ((main.n < opaque * 0.6 || bins.size >= 250 || near.reduce((sum, c) => sum + c.n, 0) < opaque * 0.85) && photo()) return null;
  }
  const main = centers.filter((c) => c.n >= opaque * 0.01).map((c) => hex(c.color));
  const quiet = opaque === data.length / 4 && main.every((a) => main.every((b) => contrast(a, b) < 1.4));
  return { centers: centers.map((c) => c.color), weights: centers.map((c) => c.n / opaque), open: opaque / (data.length / 4) < 0.95, soft, wash, glow: glow ? "smooth" : spared ? "drawn" : undefined, quiet };
}

/**
 * The average color of a recolored SVG as drawn, with how much of its box it covers as the alpha:
 * a thin grid or texture covers little, so text on it sits on the box's own color.
 */
async function svgAverage(url: string): Promise<RGBA | null> {
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const w = Math.min(64, img.naturalWidth || 64), h = Math.min(64, img.naturalHeight || 64);
    const context = new OffscreenCanvas(w, h).getContext("2d", { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(img, 0, 0, w, h);
    const data = context.getImageData(0, 0, w, h).data;
    let sr = 0, sg = 0, sb = 0, sa = 0;
    for (let i = 0; i < data.length; i += 4) { const a = data[i + 3]; sr += data[i] * a; sg += data[i + 1] * a; sb += data[i + 2] * a; sa += a; }
    return sa ? { r: sr / sa, g: sg / sa, b: sb / sa, a: sa / (255 * w * h) } : null;
  } catch {
    return null;
  }
}

/**
 * Moves every pixel by the change of the colors it sits between. A pixel blending two colors,
 * like an anti-aliased edge, moves by the same blend of their changes, so edges stay smooth.
 * Returns the average color of the result, with how much of the picture it covers as the alpha.
 */
function remap(data: Uint8ClampedArray, centers: RGBA[], targets: RGBA[]): RGBA | null {
  if (!centers.length) return null;
  const shift = centers.map((c, i) => [targets[i].r - c.r, targets[i].g - c.g, targets[i].b - c.b]);
  // Colors whose change turns them from light to dark, or dark to light, like white tiles turning dark.
  const gray = (c: { r: number; g: number; b: number }) => (c.r + c.g + c.b) / 3;
  const flips = centers.map((c, i) => (gray(c) - 127.5) * (gray(targets[i]) - 127.5) < 0 && Math.abs(gray(targets[i]) - gray(c)) > 64);
  // Shifts for each 6-bit color cell, worked out the first time a pixel needs one.
  const table = new Int16Array(3 * 262144);
  const known = new Uint8Array(262144);
  let sr = 0, sg = 0, sb = 0, sa = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const cell = ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2);
    if (!known[cell]) {
      known[cell] = 1;
      const cr = (r & 0xfc) + 2, cg = (g & 0xfc) + 2, cb = (b & 0xfc) + 2;
      let first = -1, second = -1, d1 = Infinity, d2 = Infinity;
      for (let k = 0; k < centers.length; k++) {
        const c = centers[k];
        const d = Math.hypot(c.r - cr, c.g - cg, c.b - cb);
        if (d < d1) { second = first; d2 = d1; first = k; d1 = d; }
        else if (d < d2) { second = k; d2 = d; }
      }
      // Where the pixel sits on the line from its nearest color to the next: 0 at the nearest, 1 at the next.
      // Between the two, it blends their changes; past the nearest, as on the bright core of a thin
      // light line around a gray center, it carries on the same way, so the picture's light-to-dark order holds.
      let t = 0, alone = second === -1;
      if (second !== -1) {
        const a = centers[first], b = centers[second];
        const dx = b.r - a.r, dy = b.g - a.g, dz = b.b - a.b, len2 = dx * dx + dy * dy + dz * dz;
        if (len2 > 0) {
          const along = ((cr - a.r) * dx + (cg - a.g) * dy + (cb - a.b) * dz) / len2;
          const off = Math.hypot(cr - (a.r + along * dx), cg - (a.g + along * dy), cb - (a.b + along * dz));
          // Off the line, like a color the picture uses too little to count, it only takes its nearest color's change.
          t = along >= 0 ? Math.min(along, 1) : off <= 0.25 * Math.sqrt(len2) ? Math.max(along, -1) : 0;
          alone = along < 0 && t === 0;
        }
      }
      if (alone && flips[first]) {
        // Turning its color the same way would lose it, as a small dark logo on a light tile that turns dark
        // would vanish. It keeps its own tint and its distance in lightness, on the other side.
        const target = targets[first], away = gray(centers[first]) - (cr + cg + cb) / 3;
        const values = [cr, cg, cb];
        for (let c = 0; c < 3; c++) table[cell * 3 + c] = Math.round([target.r, target.g, target.b][c] + values[c] - (values[0] + values[1] + values[2]) / 3 + away - values[c]);
      } else for (let c = 0; c < 3; c++) table[cell * 3 + c] = Math.round(shift[first][c] + (second === -1 ? 0 : t * (shift[second][c] - shift[first][c])));
    }
    data[i] = r + table[cell * 3];
    data[i + 1] = g + table[cell * 3 + 1];
    data[i + 2] = b + table[cell * 3 + 2];
    const a = data[i + 3];
    sr += data[i] * a; sg += data[i + 1] * a; sb += data[i + 2] * a; sa += a;
  }
  return sa ? { r: sr / sa, g: sg / sa, b: sb / sa, a: sa / (255 * data.length / 4) } : null;
}

/** Light-to-color tables for toning: dark tone, brand color in the middle, light tone. */
function toneTable([dark, brand, light]: [RGBA, RGBA, RGBA]) {
  const table = new Float32Array(256 * 3);
  const mid = Math.min(0.75, Math.max(0.25, luminance(brand)));
  for (let l = 0; l < 256; l++) {
    const t = l / 255;
    const [from, to, f] = t < mid ? [dark, brand, t / mid] : [brand, light, (t - mid) / (1 - mid)];
    table[l * 3] = from.r + (to.r - from.r) * f;
    table[l * 3 + 1] = from.g + (to.g - from.g) * f;
    table[l * 3 + 2] = from.b + (to.b - from.b) * f;
  }
  return table;
}

const luminance = ({ r, g, b }: RGBA) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

/** The same toning as an SVG filter, for pictures the extension can't or shouldn't redraw. */
function filterMarkup(tones: [RGBA, RGBA, RGBA]) {
  const table = toneTable(tones);
  const steps = 17;
  const channel = (c: number) => Array.from({ length: steps }, (_, i) => (table[Math.round((i / (steps - 1)) * 255) * 3 + c] / 255).toFixed(3)).join(" ");
  const k = toneShare;
  return `<filter id="${filterId}" color-interpolation-filters="sRGB" x="0" y="0" width="100%" height="100%">`
    + `<feColorMatrix type="matrix" values=".2126 .7152 .0722 0 0 .2126 .7152 .0722 0 0 .2126 .7152 .0722 0 0 0 0 0 1 0" result="gray"/>`
    + `<feComponentTransfer in="gray" result="toned"><feFuncR type="table" tableValues="${channel(0)}"/><feFuncG type="table" tableValues="${channel(1)}"/><feFuncB type="table" tableValues="${channel(2)}"/></feComponentTransfer>`
    + `<feComposite in="toned" in2="SourceGraphic" operator="arithmetic" k1="0" k2="${k}" k3="${1 - k}" k4="0"/>`
    + `</filter>`;
}

/** The gray CSS's grayscale() shows a color as. */
function grayOf(c: RGBA): RGBA {
  const v = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  return { r: v, g: v, b: v, a: c.a };
}

/** Whether an element is drawn only in grays, by a full grayscale() filter on it or a box around it. */
function grayed(el: Element) {
  for (let node: Element | null = el; node; node = node.parentElement ?? ((node.getRootNode() as ShadowRoot).host ?? null)) {
    const filter = getComputedStyle(node).filter;
    if (/grayscale\((1|100%|)\)/.test(filter) && !filter.includes("hexmix")) return true;
  }
  return false;
}

const hexOf = ({ r, g, b }: RGBA) => [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");

function fillMarkup(hex: string) {
  return `<filter id="hexmix-fill-${hex}" color-interpolation-filters="sRGB"><feFlood flood-color="#${hex}"/><feComposite in2="SourceAlpha" operator="in"/></filter>`;
}

/** What a filter function does to a color, as three rows of a matrix. Each amount is from 0 to 1, or above 1 for more color. */
const filterRows: Record<string, (amount: number) => number[][]> = {
  saturate: (s) => [[0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s], [0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s], [0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s]],
  grayscale: (g) => filterRows.saturate(1 - Math.min(1, g)),
  sepia: (v) => { const k = 1 - Math.min(1, v); return [[0.393 + 0.607 * k, 0.769 - 0.769 * k, 0.189 - 0.189 * k], [0.349 - 0.349 * k, 0.686 + 0.314 * k, 0.168 - 0.168 * k], [0.272 - 0.272 * k, 0.534 - 0.534 * k, 0.131 + 0.869 * k]]; },
  "hue-rotate": (angle) => {
    const c = Math.cos(angle), s = Math.sin(angle);
    return [[0.213 + c * 0.787 - s * 0.213, 0.715 - c * 0.715 - s * 0.715, 0.072 - c * 0.072 + s * 0.928], [0.213 - c * 0.213 + s * 0.143, 0.715 + c * 0.285 + s * 0.14, 0.072 - c * 0.072 - s * 0.283], [0.213 - c * 0.213 - s * 0.787, 0.715 - c * 0.715 + s * 0.715, 0.072 + c * 0.928 + s * 0.072]];
  },
};
const turns: Record<string, number> = { deg: Math.PI / 180, grad: Math.PI / 200, rad: 1, turn: Math.PI * 2 };

/**
 * The color a filter chain that starts with brightness(0) leaves every pixel at, and the functions
 * after it that keep their effect, like opacity() and drop-shadow(). Tools that turn a color into a
 * filter write chains like this. Null when the chain doesn't end in one flat color.
 */
export function flatColor(filter: string): { color: RGBA; rest: string[] } | null {
  const parts = filter.match(/[a-z-]+\((?:[^()]|\([^()]*\))*\)/gi) ?? [];
  let color: number[] | null = null;
  const rest: string[] = [];
  for (const part of parts) {
    const [, name, arg] = part.match(/^([a-z-]+)\((.*)\)$/i)!;
    if (name === "opacity" || name === "drop-shadow") { rest.push(part); continue; }
    const text = arg.trim(), amount = text === "" ? (name === "hue-rotate" ? 0 : 1) : text.endsWith("%") ? parseFloat(text) / 100 : parseFloat(text) * (name === "hue-rotate" ? turns[text.replace(/^[-+.\de]+/i, "")] ?? 1 : 1);
    if (name === "brightness" && amount === 0) { color = [0, 0, 0]; continue; }
    const rows = filterRows[name]?.(amount), change: ((v: number) => number) | undefined = name === "brightness" ? (v) => v * amount : name === "contrast" ? (v) => (v - 0.5) * amount + 0.5 : name === "invert" ? (v) => amount * (1 - v) + (1 - amount) * v : undefined;
    if (!rows && !change) return null;
    if (!color) {
      if (name === "brightness") return null;
      // Changes before brightness(0) don't matter; it erases them.
      continue;
    }
    const from: number[] = color;
    color = (rows ? rows.map((row) => row[0] * from[0] + row[1] * from[1] + row[2] * from[2]) : from.map(change!)).map((v) => Math.min(1, Math.max(0, v)));
  }
  return color && { color: { r: Math.round(color[0] * 255), g: Math.round(color[1] * 255), b: Math.round(color[2] * 255), a: 1 }, rest };
}

/** Gives a copied sprite's ids a prefix, and its references to them, so they can't clash with the page's. */
function prefixIds(root: Element, prefix: string) {
  const ids = new Set<string>();
  for (const el of Array.from(root.querySelectorAll("[id]"))) {
    ids.add(el.id);
    el.id = prefix + el.id;
  }
  if (!ids.size) return;
  const reference = /url\(\s*(["']?)#([^"')]+)\1\s*\)/g;
  const rename = (text: string) => text.replace(reference, (match, quote, id) => (ids.has(id) ? `url(${quote}#${prefix}${id}${quote})` : match));
  for (const el of [root, ...Array.from(root.querySelectorAll("*"))]) {
    for (const attr of Array.from(el.attributes)) {
      if ((attr.localName === "href") && attr.value.startsWith("#") && ids.has(attr.value.slice(1))) attr.value = `#${prefix}${attr.value.slice(1)}`;
      else if (attr.value.includes("url(")) attr.value = rename(attr.value);
    }
    if (el.localName === "style" && el.textContent) el.textContent = rename(el.textContent).replace(/#([\w-]+)/g, (match, id) => (ids.has(id) ? `#${prefix}${id}` : match));
  }
}

function dataURL(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

