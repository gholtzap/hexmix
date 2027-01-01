import {readFile} from 'node:fs/promises';
import type {BrowserContext} from 'playwright';

export const pagesDir = process.env.SCORE_PAGES ?? 'artifacts/score/pages';
export const viewport = {width: 1280, height: 800};
export type Saved = {url: string; html: string; files: Record<string, {file: string; type: string}>};

// A font for use only when it's there at once shows or not by how fast it came, and a later redraw can
// bring it in. Served as a font to wait for, it shows from the start, as on a second visit.
const steadyFonts = (css: string) => css.replace(/(font-display\s*:\s*)(optional|fallback|auto|block)/g, '$1swap');

/** Serves a saved page to a browser, and nothing else: a request the page didn't make when it was saved fails. */
export async function serve(context: BrowserContext, name: string) {
  const saved: Saved = JSON.parse(await readFile(`${pagesDir}/${name}.json`, 'utf8'));
  const state = {url: saved.url, busy: 0};
  await context.route('**/*', async (route) => {
    const request = route.request(), url = request.url();
    if (url === saved.url && request.isNavigationRequest()) return route.fulfill({contentType: 'text/html; charset=utf-8', body: steadyFonts(saved.html)});
    const found = saved.files[url];
    if (!found) return route.abort();
    state.busy++;
    // Any file may be read by the page, as when the user has let Hexmix read the page's other sites.
    const headers = {'content-type': found.type, 'access-control-allow-origin': new URL(saved.url).origin, 'access-control-allow-credentials': 'true'};
    try {
      const body = await readFile(`${pagesDir}/files/${found.file}`);
      await route.fulfill({status: 200, headers, body: found.type.includes('css') ? steadyFonts(body.toString('utf8')) : body});
    } finally { state.busy--; }
  });
  return state;
}
