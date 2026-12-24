export const extensionURL = "https://chromewebstore.google.com/detail/hexmix/hkabgfjfnfgfiplemmbfmifdlhjmjgoj";

/** Whether a browser can add extensions from the Chrome Web Store: Chrome and its relatives, such as Edge and Brave, on a computer. */
export const canAddExtension = (userAgent: string) => /\bChrome\/\d/.test(userAgent) && !/\b(Mobile|Android|iPhone|iPad)\b/.test(userAgent);
