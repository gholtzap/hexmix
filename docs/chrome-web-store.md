# Publishing the extension to the Chrome Web Store

## Build what you upload

```sh
npm run package:extension
npm run store-images:extension
```

The first command builds `artifacts/extension/hexmix-extension-<version>.zip`, which holds only the files Chrome runs. The second captures four 1280×800 screenshots and the 440×280 promo tile in `artifacts/extension/store/`, using hexmix.dev's sample sites.

Raise `version` in `extension/manifest.json` before uploading an update; the store rejects a version it already has.

## Store listing

**Name:** Hexmix

**Summary** (from the manifest): Try color palettes and fonts on any website.

**Category:** Developer Tools

**Description:**

> See any website in a new color palette before you commit to one.
>
> Click the Hexmix icon and its controls open in a narrow window beside the browser, so nothing covers the page. The site takes on the palette right away, and you keep browsing it as usual. If you'd rather have the controls on the page, choose a thin rail at its edge or a bar along the bottom.
>
> • Browse 353 palettes, with search and filters for light or dark, color and style. Hover a palette to preview it on the page.
> • The dock shows only the colors the page has. Point at one to see what it changes.
> • Click a color to change it with a picker, a hex value, the eyedropper or nearby shades, and check its contrast.
> • Lock colors you like and shuffle the rest.
> • Pick an element on the page to set which color it uses.
> • Try heading and body font pairs.
> • Logos, icons and illustrations take on the palette too, and photos and video can be toned to match.
> • Hold the eye button to compare with the original colors. Undo and redo any change.
> • Save palettes, and copy or download them as CSS, Tailwind, JSON or an AI prompt.
> • Keep a palette on a site, so it opens recolored every time.
>
> Closing Hexmix restores the page's own colors. Hexmix runs in your browser and doesn't collect any data.

**Homepage:** https://hexmix.dev

**Screenshots, in order, with captions:**

1. `1-browse.png`: Hover a palette to preview it on the page.
2. `2-edit.png`: Change any color and check its contrast.
3. `3-fonts.png`: Try a palette and fonts together.
4. `4-export.png`: Save the palette or export it for your code.

**Small promo tile:** `promo-tile.png`

## Privacy tab

**Single purpose:** Try color palettes and fonts on the website you're viewing.

**Permission justifications:**

- `activeTab`: Recolors the page the user is viewing, only after they click the Hexmix icon or press its shortcut.
- `scripting`: Adds the recoloring code and the controls to that page.
- `declarativeNetRequestWithHostAccess`: When Hexmix downloads a picture from another domain to recolor it, names the page's site as the request's referrer, as the page's own request for that picture did. Many image servers refuse requests without it. Works only on sites the user allowed, and changes no other requests.
- `storage`: Keeps the user's saved palettes, last palette, fonts and photo setting, element picks and kept sites on their device.
- Optional host access (`<all_urls>`): Requested only when the user turns on Keep for a site, or allows recoloring stylesheets and pictures served from another domain. Chrome asks the user for each site.

**Remote code:** No. All code is in the package.

**Data usage:** Collects none of the listed data types. Check the three certifications: no selling or transferring data, no use unrelated to the single purpose, no use for creditworthiness or lending.

**Privacy policy URL:** https://hexmix.dev/privacy

## Submit

Register at https://chrome.google.com/webstore/devconsole (one-time $5 fee), choose **New item**, upload the zip, fill in the sections above, and submit. Choose **Unlisted** visibility first if you want to try the published version from its link before making it public.
