# Hexmix

Try color palettes and fonts on sample websites and dashboards. Save palettes, share links, and export CSS, Tailwind theme values, or JSON tokens.

## Run locally

Install dependencies:

```sh
npm install
```

Start the app:

```sh
npm run dev
```

Open [localhost:3000](http://localhost:3000). The editor, dashboards, and website previews run on this server.

## Main pages

- `/` — the Chrome extension, with sample sites below it.
- `/?colors=…` — choose a palette, fonts, and a preview. Links that carry colors open here.
- `/editor` — start with a blank page.
- `/avenlo`, `/tervix`, `/orvian`, `/nuvexa` — website previews.
- `/dashboards/ai-chatbot` — sample chat workspace.
- `/dashboards/infra-dashboard` — sample infrastructure dashboard.

Use the preview toolbar to change colors and fonts, save palettes, or switch pages. On phones, More tools contains share, export, undo, redo, and reset.

## Chrome extension

[Add it from the Chrome Web Store](https://chromewebstore.google.com/detail/hexmix/hkabgfjfnfgfiplemmbfmifdlhjmjgoj), or build it from this repository.

The extension in `extension/` tries a Hexmix palette on any website. It recolors the page's own colors, keeping hover states, tints and shades, and keeps text readable.

Build it, then load it in Chrome from `chrome://extensions` with **Load unpacked** and the `extension` folder:

```sh
npm run build:extension
```

Click the toolbar icon (or press Alt+Shift+H) to open Hexmix. The page takes on the palette right away. Hexmix opens in its own narrow window beside the browser, so nothing covers the page.

The Layout button moves the controls, and Hexmix remembers the choice:

- **Pop-out window** (the default): a window beside the browser. Chrome narrows the browser window to make room and widens it again when Hexmix closes.
- **Edge rail**: a thin column at the side of the page. Drag its grip to move it to either side, or up and down.
- **Filmstrip**: a bar at the bottom of the page. On a wide page it shows the palettes next to the current one.

On the page, Escape or the Hide button tucks the controls away into five dots. A full-screen browser, and a page too small for the rail, get the bar.

- **Browse**: all 353 palettes, with search and filters by theme, color and style. Hovering a palette previews it on the page; clicking applies it. Arrow keys step through them.
- **Colors**: the dock shows a swatch for each color the page has: text, background, and up to three brand colors. A page with one brand color gets three swatches. Point at a brand swatch to outline what it colors. The dashed slot lets you click any element to give it a color of its own.
- **Edit**: click a color to change it with a picker, a hex value, the eyedropper or nearby shades, and see its contrast. Lock a color to keep it when you shuffle. **Pick an element** chooses an element on the page for that role; picks are saved for each site.
- **Fonts**: try a heading and body font pair on the page.
- **Recolor photos and video**: tones photos, video, canvas drawings and animated images with the palette. Off by default; logos, icons and illustrations are recolored either way.
- **Hold to compare** shows the original colors while you hold the eye button. Undo and redo go back through every change.
- **Save and export**: save the palette to your library, copy or download it as CSS, Tailwind, JSON, an AI prompt or this page's changed CSS variables, or open it in Hexmix.
- **Keep on a site**: applies the palette and fonts whenever you open that site, without the dock. Chrome asks for access to the site first.
- **Allow changing colors from another site**: when a page's styles or pictures come from a domain that blocks reading them, the dock offers to let the extension fetch them so they can be recolored too, including frames from that domain.

Close Hexmix to restore the page's original colors. While Hexmix is on a page, Alt+Shift+S shuffles and Alt+Shift+← and → step through palettes, even with the dock hidden.

It recolors stylesheets, CSS variables, inline styles, gradients, shadows, `light-dark()` colors, registered properties, open and closed shadow roots, same-site frames, the browser bar color and browser defaults such as form controls, scrollbars and text selection. Content added later, inline colors set by scripts and frames that load later are recolored too, and the page starts over when the site switches its own theme. Text over a photo keeps a color that is readable on the photo.

Pictures are recolored too. SVG files and flat-color images such as logos, icons and illustrations move every color the way the page's own colors move, in `<img>` (with `srcset` and `<picture>` sources), CSS backgrounds, `image-set()`, `::before` content, list and border images, `<use>` sprites, SVG `<image>`, `<object>` and `<embed>`, favicons and shadow roots. Pictures far down the page are recolored as they come near, and pictures a script swaps in later are recolored again. A logo drawn as a silhouette with a CSS filter such as `brightness(0) invert(1)` takes the palette's matching color. Photos stay as they are unless photos are turned on.

- `npm run test:extension` loads the extension in Chromium and checks a fixture page.
- `npm run evaluate:extension` runs the recoloring on 50 real sites and saves before/after screenshots to `artifacts/extension-sites/`.
- `npm run score:extension` scores the recoloring on saved copies of real sites, the same way every time. See [Recoloring score](docs/recolor-score.md).
- `node scripts/record-speed-pages.mts` saves real pages, and `node scripts/measure-extension.mts <label>` times the recoloring on them and records what it wrote, to compare two builds for speed and output.
- `npm run package:extension` builds the zip to upload to the Chrome Web Store. See [Publishing the extension](docs/chrome-web-store.md).

Limits:

- Photos, video, canvas drawings and animated images are toned, not recolored color by color, and only when photos are turned on. A photo in a CSS background that the extension can't read keeps its colors.
- Pictures from another domain that blocks reading them keep their colors until you allow that domain. Sprites from another domain aren't drawn by browsers at all, so they keep their colors.
- Stylesheets from domains you haven't allowed are overridden element by element, so their hover colors stay the original ones. The same applies to text whose color was changed to keep it readable.
- A kept palette is applied once the page has loaded, so the original colors can show briefly.
- Saved palettes stay in the extension and aren't shared with the Hexmix web app.
- On a light site with a dark palette (or the reverse), dark sections of the page become light ones, so the page keeps its contrast between sections.

## TypeScript

Use Node.js 24 or later. Browser scripts compile automatically when you run the app. Edit files in `browser/`, not their generated JavaScript outputs.

Run `npm run typecheck` to check all project TypeScript. `npm run build` checks scripts and browser TypeScript before the Next.js build checks app TypeScript. See [TypeScript source and build outputs](docs/typescript.md).
