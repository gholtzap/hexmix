export const extensionURL = "https://chromewebstore.google.com/detail/hexmix/hkabgfjfnfgfiplemmbfmifdlhjmjgoj";

/** Browsers that can add extensions from the Chrome Web Store: Chrome and its relatives, such as Edge and Brave, on a computer. Each pattern matches a whole user agent. */
const chromium = ".*\\bChrome/\\d.*", handheld = ".*\\b(?:Mobile|Android|iPhone|iPad)\\b.*";

/** Which page opens at /. A link that carries colors or a shared view opens the palette tool; the plain address is the extension's page, with the main action this browser can take. */
export const homeRewrites = [
  ...["colors", "s", "state", "snapshot"].map((key) => ({ source: "/", has: [{ type: "query" as const, key }], destination: "/palettes" })),
  { source: "/", has: [{ type: "header" as const, key: "user-agent", value: chromium }], missing: [{ type: "header" as const, key: "user-agent", value: handheld }], destination: "/in-chrome" },
];

export const canAddExtension = (userAgent: string) => new RegExp(`^${chromium}$`).test(userAgent) && !new RegExp(`^${handheld}$`).test(userAgent);
