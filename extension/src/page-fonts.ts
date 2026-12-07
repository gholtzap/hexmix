// Sets the page's heading and body fonts to a Hexmix font pair, using the same selectors as the
// Hexmix previews. Font files ship with the extension and are handed to the page as data, so a
// site's own font rules can't block them.

import { fonts, type FontName } from "../../src/lib/fonts.ts";

export type PageFonts = { heading: FontName; body: FontName };

/** Font files bundled from public/fonts. Fonts without a file are installed on the system. */
export const fontFiles: Partial<Record<FontName, string>> = {
  Inter: "inter-latin.woff2",
  "DM Sans": "dm-sans-latin.woff2",
  Manrope: "manrope-latin.woff2",
  "Space Grotesk": "space-grotesk-latin.woff2",
  "Plus Jakarta Sans": "plus-jakarta-sans-latin.woff2",
  Outfit: "outfit-latin.woff2",
  Lora: "lora-latin.woff2",
  "Playfair Display": "playfair-display-latin.woff2",
};

const loads = new Map<FontName, Promise<void>>();

/** Adds a bundled font to the document once; shadow roots, including the dock's, can use it too. */
export function loadFont(name: FontName): Promise<void> {
  const file = fontFiles[name];
  if (!file || !globalThis.chrome?.runtime?.getURL) return Promise.resolve();
  let load = loads.get(name);
  if (!load) {
    load = fetch(globalThis.chrome.runtime.getURL(`dist/fonts/${file}`))
      .then((response) => response.arrayBuffer())
      .then(async (data) => {
        const face = new FontFace(name, data, { weight: "400 700", display: "swap" });
        document.fonts.add(await face.load());
      })
      .catch(() => { loads.delete(name); });
    loads.set(name, load);
  }
  return load;
}

const heading = `:is(h1,h2,h3,h4,h5,h6,[role="heading"])`;
// Code and icon fonts keep their own faces.
const kept = `:not(:where(code,pre,kbd,samp,svg *,[class*="icon" i],[class*="material-symbol"],[class*="material-icon"],[class*="fa-"],[class*="glyph"]))`;

let style: HTMLStyleElement | null = null;

/** Applies a font pair to the page, or restores the site's own fonts with null. */
export async function setFonts(next: PageFonts | null) {
  if (!next) {
    style?.remove();
    style = null;
    return;
  }
  await Promise.all([loadFont(next.heading), loadFont(next.body)]);
  if (!style) {
    style = document.createElement("style");
    style.dataset.hexmixUi = "";
    style.dataset.hexmixFonts = "";
  }
  if (!style.isConnected) document.documentElement.append(style);
  style.textContent = [
    `body${kept}, body :is(p,span,a,button,input,textarea,select,label,li,td,th,dd,dt,blockquote,figcaption,small,strong,em,div)${kept}:not(:where(${heading} *)) { font-family: ${fonts[next.body]} !important; }`,
    `${heading}${kept}, ${heading} *${kept} { font-family: ${fonts[next.heading]} !important; }`,
  ].join("\n");
}
