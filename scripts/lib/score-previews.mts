// Scores the sample pages on hexmix.dev: how well each one takes on a palette chosen in the editor.
import type {Page} from 'playwright';
import {isDarkPalette, samePalette, surfaceForegrounds, type Palette} from '../../src/lib/palette.ts';
import {dashboardPalettes, sitePreviews} from '../../src/lib/previews.ts';
import {steady} from './score-pages.mts';
import {scoreOpened} from './score-saved.mts';

export type Preview = {path: string; colors: Palette; dashboard?: true};
export const previews: Record<string, Preview> = {
  ...Object.fromEntries(Object.values(sitePreviews).map((site) => [site.slug, {path: site.url, colors: site.colors}])),
  chatbot: {path: '/dashboard-previews/workspace/app?view=chat', colors: dashboardPalettes.chatbot, dashboard: true},
  infrastructure: {path: '/dashboard-previews/infrastructure?page=projects', colors: dashboardPalettes.infra, dashboard: true},
};

/** Gives a preview a palette as the editor does, in `updateFrame` in Studio.tsx. */
async function choose(page: Page, preview: Preview, palette: Palette) {
  const recolored = !samePalette(palette, preview.colors), foregrounds = surfaceForegrounds(palette);
  if (!preview.dashboard) {
    await page.evaluate((data) => { window.dispatchEvent(new MessageEvent('message', {data, source: window.parent, origin: location.origin})); }, {type: 'color-editor-theme', palette, foregrounds, heading: 'System', body: 'System', paletteActive: recolored, dark: isDarkPalette(palette)});
    return;
  }
  await page.evaluate(({palette, foregrounds, recolored}) => {
    const root = document.documentElement;
    if (!document.querySelector('script[data-preview-contrast]')) {
      const script = Object.assign(document.createElement('script'), {type: 'module', src: '/preview-contrast.js'});
      script.dataset.previewContrast = 'true';
      document.head.append(script);
      for (const href of ['/mobile-preview.css', '/fonts/fonts.css']) document.head.append(Object.assign(document.createElement('link'), {rel: 'stylesheet', href}));
    }
    Object.assign(root.dataset, {editorHeading: 'false', editorBody: 'false', recolored: String(recolored)});
    for (const [role, color] of Object.entries(palette)) root.style.setProperty(`--p-${role}`, color);
    for (const [surface, color] of Object.entries(foregrounds)) root.style.setProperty(`--p-on-${surface}`, color);
    root.style.setProperty('--p-bg', palette.background);
  }, {palette, foregrounds, recolored});
}

/** Scores a preview served by the app at `app`. Nothing else is reached. */
export const scorePreview = (app: string, preview: Preview) => scoreOpened(async (context) => {
  await context.route('**/*', async (route) => {
    if (new URL(route.request().url()).origin !== new URL(app).origin) return route.abort();
    if (!['document', 'stylesheet'].includes(route.request().resourceType())) return route.continue();
    const response = await route.fetch({maxRetries: 3});
    return route.fulfill({response, body: steady(await response.text())});
  });
  // A preview only takes colors from the page around it. It's opened by itself here, to be measured, so this stands in for the editor.
  if (!preview.dashboard) await context.addInitScript(() => { Object.defineProperty(window, 'parent', {value: Object.assign(new MessageChannel().port1, {postMessage() {}})}); });
  return app + preview.path;
}, async ({page, settle, scroll}) => {
  const show = async (palette: Palette) => {
    await choose(page, preview, palette);
    await settle(); await scroll();
    const wanted = Object.values({text: palette.text, background: palette.background, primary: palette.primary, secondary: palette.secondary, accent: palette.accent}).join('|');
    const {ready, shown} = await page.evaluate(() => ({ready: document.documentElement.dataset.contrastReady, shown: document.documentElement.dataset.contrastPalette}));
    if (ready !== 'true' || shown !== wanted) throw new Error(`The preview didn't finish: ready ${ready}, showing ${shown}`);
  };
  // The sample in its own colors, as the editor first shows it, is what a palette is compared with.
  await show(preview.colors);
  return {apply: show, reset: () => show(preview.colors)};
});
