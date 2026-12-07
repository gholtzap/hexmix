// Runs after recolor.js on sites where the user chose to keep their palette.
import { siteKey, type SiteLook } from "./look.ts";

(async () => {
  const stored = await chrome.storage.local.get([siteKey(location.origin), "palette", "fonts"]);
  const look: SiteLook | undefined = stored[siteKey(location.origin)] ?? (stored.palette && { palette: stored.palette, fonts: stored.fonts ?? null });
  if (!look) return;
  await (window as any).__hexmix?.apply(look.palette);
  if (look.fonts) await (window as any).__hexmix?.setFonts(look.fonts);
})();
