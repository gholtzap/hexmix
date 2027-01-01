import {readFile} from 'node:fs/promises';
import type {BrowserContext} from 'playwright';

export const pagesDir = process.env.SCORE_PAGES ?? 'artifacts/score/pages';
export const viewport = {width: 1280, height: 800};
export type Saved = {url: string; html: string; files: Record<string, {file: string; type: string}>};

export const readSaved = async (name: string): Promise<Saved> => JSON.parse(await readFile(`${pagesDir}/${name}.json`, 'utf8'));

// A font for use only when it's there at once shows or not by how fast it came, and a later redraw can
// bring it in. Served as a font to wait for, it shows from the start, as on a second visit.
const steadyFonts = (css: string) => css.replace(/(font-display\s*:\s*)(optional|fallback|auto|block)/g, '$1swap');

// The whole page is measured in a window as tall as it is, so sizes that follow the window's height keep the height they had.
const steadyHeights = (css: string) => css.replace(/(?<![\w.#-])(-?\d*\.?\d+)[dsl]?vh\b/g, (_, amount) => `${(Number(amount) * viewport.height) / 100}px`);
export const steady = (css: string) => steadyHeights(steadyFonts(css));

// The browser refuses a stylesheet that doesn't match the hash its link gives, and `steady` changes a few.
const withoutHashes = (html: string) => html.replace(/(<(?:link|script)\b[^>]*?)\sintegrity="[^"]*"/g, '$1');

/** Serves a saved page to a browser, and nothing else: a request the page didn't make when it was saved fails. */
export async function serve(context: BrowserContext, saved: Saved) {
  const state = {url: saved.url, busy: 0};
  await context.route('**/*', async (route) => {
    const request = route.request(), url = request.url();
    if (url === saved.url && request.isNavigationRequest()) return route.fulfill({contentType: 'text/html; charset=utf-8', body: steady(withoutHashes(saved.html))});
    const found = saved.files[url];
    if (!found) return route.abort();
    state.busy++;
    // Any file may be read by the page, as when the user has let Hexmix read the page's other sites.
    const headers = {'content-type': found.type, 'access-control-allow-origin': new URL(saved.url).origin, 'access-control-allow-credentials': 'true'};
    try {
      const body = await readFile(`${pagesDir}/files/${found.file}`);
      await route.fulfill({status: 200, headers, body: found.type.includes('css') ? steady(body.toString('utf8')) : body});
    } finally { state.busy--; }
  });
  return state;
}
