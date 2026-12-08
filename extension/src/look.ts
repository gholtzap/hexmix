import { isPalette, samePalette, type Palette } from "../../src/lib/palette.ts";
import { fonts } from "../../src/lib/fonts.ts";
import type { PageFonts } from "./page-fonts.ts";

/**
 * What Hexmix puts on a page: a palette, optionally a font pair (null keeps the site's own), and
 * whether photos and video are toned with the palette.
 */
export type SiteLook = { palette: Palette; fonts: PageFonts | null; photos: boolean };

/** Storage key for the look last used on a site, which "Keep on this site" reapplies. */
export const siteKey = (origin: string) => `site:${origin}`;

export const sameFonts = (a: PageFonts | null, b: PageFonts | null) => a === b || (!!a && !!b && a.heading === b.heading && a.body === b.body);
export const sameLook = (a: SiteLook, b: SiteLook) => samePalette(a.palette, b.palette) && sameFonts(a.fonts, b.fonts) && a.photos === b.photos;

/** Validates a stored look; storage can hold values from older versions. */
export function readLook(value: unknown): SiteLook | null {
  if (!value || typeof value !== "object") return null;
  const { palette, fonts: pair, photos } = value as Partial<SiteLook>;
  if (!isPalette(palette)) return null;
  const valid = pair && Object.hasOwn(fonts, pair.heading) && Object.hasOwn(fonts, pair.body);
  return { palette, fonts: valid ? pair : null, photos: photos === true };
}
