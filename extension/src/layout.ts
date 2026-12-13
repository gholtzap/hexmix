// Where Hexmix's controls sit. The user picks one in the dock's settings; it applies to every site.
import type { SavedPalette } from "../../src/lib/palette.ts";
import { initialPalette, restorePalettes } from "../../src/lib/palette.ts";
import { readLook, siteKey, type SiteLook } from "./look.ts";

/** window: its own window beside the browser. rail: a strip on the page's side. strip: a bar along the page's bottom. */
export type Layout = "window" | "rail" | "strip";
export const layouts: Layout[] = ["window", "rail", "strip"];
export const defaultLayout: Layout = "window";
export const layoutLabels: Record<Layout, string> = { window: "Pop-out window", rail: "Edge rail", strip: "Filmstrip" };

/** Validates a stored layout; anything else is the default. */
export const readLayout = (value: unknown): Layout => (layouts.includes(value as Layout) ? (value as Layout) : defaultLayout);

/** Where the side rail sits: which side, and how far down, as a fraction of the space it can move in. */
export type RailPlace = { side: "left" | "right"; y: number };
export const defaultRail: RailPlace = { side: "right", y: 0.5 };
export function readRail(value: unknown): RailPlace {
  const { side, y } = (value ?? {}) as Partial<RailPlace>;
  return { side: side === "left" ? "left" : "right", y: typeof y === "number" && y >= 0 && y <= 1 ? y : 0.5 };
}

export type Start = { look: SiteLook; saved: SavedPalette[]; layout: Layout; rail: RailPlace };

/** What the controls start with on a site: its last look, the saved palettes and the chosen layout. */
export async function readStart(origin: string): Promise<Start> {
  const key = siteKey(origin);
  const stored = await chrome.storage.local.get([key, "palette", "fonts", "photos", "saved", "layout", "rail"]);
  const look = readLook(stored[key]) ?? readLook({ palette: stored.palette, fonts: stored.fonts, photos: stored.photos }) ?? { palette: initialPalette, fonts: null, photos: false };
  let saved: SavedPalette[] = [];
  try { saved = restorePalettes(stored.saved ?? []); } catch { /* Ignore an unreadable collection. */ }
  return { look, saved, layout: readLayout(stored.layout), rail: readRail(stored.rail) };
}
