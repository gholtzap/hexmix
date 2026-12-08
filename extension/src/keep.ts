// Runs after recolor.js on sites where the user chose to keep their palette.
import { readLook, siteKey } from "./look.ts";

(async () => {
  const stored = await chrome.storage.local.get([siteKey(location.origin), "palette", "fonts", "photos"]);
  const look = readLook(stored[siteKey(location.origin)]) ?? readLook({ palette: stored.palette, fonts: stored.fonts, photos: stored.photos });
  if (!look) return;
  if (look.photos) await (window as any).__hexmix?.setPhotos(true);
  await (window as any).__hexmix?.apply(look.palette);
  if (look.fonts) await (window as any).__hexmix?.setFonts(look.fonts);
})();
