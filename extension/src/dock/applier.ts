// Keeps the page in step with what the dock wants it to show. Recoloring a page takes from a few
// to a few hundred milliseconds, and hovering across palettes asks for many in a row, so requests
// coalesce: while one runs, only the latest waiting request is kept, and it runs next.

import type { Role } from "../../../src/lib/palette.ts";
import { sameLook, type SiteLook } from "../look.ts";

type Target = SiteLook | null;
/** `roles` lists the palette's brand roles that color something on the page. */
export type PageStatus = { applied: boolean; picks: number; otherSites: string[]; origin: string; photos: boolean; roles: Role[] };
type Engine = {
  apply(palette: SiteLook["palette"]): Promise<PageStatus>;
  reset(): Promise<PageStatus>;
  setFonts(fonts: SiteLook["fonts"]): Promise<void>;
  setPhotos(on: boolean): Promise<PageStatus>;
};

const same = (a: Target | undefined, b: Target) => a !== undefined && (a === null || b === null ? a === b : sameLook(a, b));

export type FrameCommands = [string, unknown[]][];

export function createApplier(engine: Engine, onStatus: (status: PageStatus) => void, onError: (error: unknown) => void, frames: (commands: FrameCommands) => void = pageFrames) {
  let shown: Target | undefined;
  let waiting: { target: Target } | null = null;
  let running = false;

  async function show(target: Target) {
    if (target === null) {
      await engine.setFonts(null);
      onStatus(await engine.reset());
      frames([["setFonts", [null]], ["reset", []]]);
      return;
    }
    // Photos are set first so the apply that follows tones them, without a second pass.
    await engine.setPhotos(target.photos);
    const status = await engine.apply(target.palette);
    await engine.setFonts(target.fonts);
    onStatus(status);
    frames([["setPhotos", [target.photos]], ["apply", [target.palette]], ["setFonts", [target.fonts]]]);
  }

  async function drain() {
    running = true;
    while (waiting) {
      const { target } = waiting;
      waiting = null;
      if (same(shown, target)) continue;
      try {
        await show(target);
        shown = target;
      } catch (error) {
        shown = undefined;
        onError(error);
      }
    }
    running = false;
  }

  return {
    /** Shows the target on the page once any running change finishes. */
    request(target: Target) {
      waiting = { target };
      if (!running) void drain();
    },
  };
}

/** Same-site frames have their own copy of the engine; the service worker reaches them. */
export function pageFrames(commands: FrameCommands) {
  if (window.top !== window || !document.querySelector("iframe")) return;
  chrome.runtime.sendMessage({ type: "frames", commands }).catch(() => {});
}
