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

- `/` — choose a palette, fonts, and a preview.
- `/editor` — start with a blank page.
- `/avenlo`, `/tervix`, `/orvian`, `/nuvexa` — website previews.
- `/dashboards/ai-chatbot` — sample chat workspace.
- `/dashboards/infra-dashboard` — sample infrastructure dashboard.

Use the preview toolbar to change colors and fonts, save palettes, or switch pages. On phones, More tools contains share, export, undo, redo, and reset.

## Chrome extension

The extension in `extension/` tries a Hexmix palette on any website. It recolors the page's own colors, keeping hover states, tints and shades, and keeps text readable.

Build it, then load it in Chrome from `chrome://extensions` with **Load unpacked** and the `extension` folder:

```sh
npm run build:extension
```

Click the toolbar icon to recolor the current tab. Edit colors or pick a preset to update the page. Use the picker beside a color to choose an element on the page for that role; picks are saved for each site. **Copy CSS** copies the palette, changed CSS variables and a list of color changes.

- **Keep this palette on a site**: the pin button applies the palette whenever you open that site. Chrome asks for access to the site first.
- **Allow changing colors from another site**: when a page's styles come from a domain that blocks reading them, the popup offers to let the extension fetch them so they can be recolored too, including frames from that domain.

It recolors stylesheets, CSS variables, inline styles, gradients, shadows, SVG icons in CSS, `light-dark()` colors, registered properties, open and closed shadow roots, same-site frames, the browser bar color and browser defaults such as form controls, scrollbars and text selection. Content added later, inline colors set by scripts and frames that load later are recolored too, and the page starts over when the site switches its own theme. Text over a photo keeps a color that is readable on the photo.

- `npm run test:extension` loads the extension in Chromium and checks a fixture page.
- `npm run evaluate:extension` runs the recoloring on 20 real sites and saves before/after screenshots to `artifacts/extension-sites/`.

Limits:

- Images, video, canvas drawings and SVG files loaded as images keep their colors.
- Stylesheets from domains you haven't allowed are overridden element by element, so their hover colors stay the original ones. The same applies to text whose color was changed to keep it readable.
- A kept palette is applied once the page has loaded, so the original colors can show briefly.
- On a light site with a dark palette (or the reverse), dark sections of the page become light ones, so the page keeps its contrast between sections.

## TypeScript

Use Node.js 24 or later. Browser scripts compile automatically when you run the app. Edit files in `browser/`, not their generated JavaScript outputs.

Run `npm run typecheck` to check all project TypeScript. `npm run build` checks scripts and browser TypeScript before the Next.js build checks app TypeScript. See [TypeScript source and build outputs](docs/typescript.md).
