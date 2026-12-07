// Runs after recolor.js on sites where the user chose to keep the palette.
(async () => {
  const { palette } = await chrome.storage.local.get("palette");
  if (palette) (window as any).__hexmix?.apply(palette);
})();
