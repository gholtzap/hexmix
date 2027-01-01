// Saves real pages for score-recolor.mts: the page as it stood once its scripts had run, without
// those scripts, and only the styles, pictures and fonts that saved page asks for.
// The copies are other people's pages, so they stay in artifacts/, out of Git.
//   node scripts/record-score-pages.mts [--held] [name ...]
import {createHash} from 'node:crypto';
import {access, mkdir, writeFile} from 'node:fs/promises';
import {chromium, type BrowserContext, type Response} from 'playwright';
import {pagesDir, viewport, type Saved} from './lib/score-pages.mts';
import {held, sites} from './lib/score-sites.mts';

const args = process.argv.slice(2), names = args.filter((a) => !a.startsWith('--'));
const list = Object.entries(args.includes('--held') ? held : sites).filter(([name]) => !names.length || names.includes(name));
await mkdir(`${pagesDir}/files`, {recursive: true});

/** Loads the live page, and writes down what its scripts made of it. */
async function snapshot(context: BrowserContext, url: string) {
  const page = await context.newPage();
  await page.goto(url, {waitUntil: 'load', timeout: 45_000}).catch(() => {});
  await page.waitForTimeout(2000);
  await page.evaluate(async () => {
    for (let y = 0; y < Math.min(document.documentElement.scrollHeight, 8000); y += 600) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 120)); }
    scrollTo(0, 0);
  });
  await page.waitForTimeout(1500);
  const html = await page.evaluate(() => {
    const roots: (Document | ShadowRoot)[] = [document];
    for (const root of roots) for (const el of Array.from(root.querySelectorAll('*'))) if (el.shadowRoot) roots.push(el.shadowRoot);
    const text = (sheet: CSSStyleSheet) => Array.from(sheet.cssRules).map((rule) => rule.cssText).join('\n');
    for (const root of roots) {
      // Rules a script inserted, and sheets it adopted, aren't in the markup.
      for (const s of Array.from(root.querySelectorAll('style'))) if (s.sheet && !s.textContent!.trim() && s.sheet.cssRules.length) s.textContent = text(s.sheet);
      for (const sheet of root.adoptedStyleSheets) { const s = document.createElement('style'); s.textContent = text(sheet); (root instanceof Document ? root.head : root).append(s); }
      root.querySelectorAll('script, noscript, iframe, link[rel=preload], link[rel=modulepreload], link[rel=prefetch], meta[http-equiv]').forEach((el) => el.remove());
      for (const el of Array.from(root.querySelectorAll('*'))) {
        for (const {name} of Array.from(el.attributes)) if (name.startsWith('on')) el.removeAttribute(name);
        if (el.getAttribute('loading') === 'lazy') el.setAttribute('loading', 'eager');
        if (el instanceof HTMLInputElement && !['password', 'file'].includes(el.type)) el.setAttribute('value', el.value);
      }
    }
    const root = document.documentElement, shell = (root.cloneNode(false) as HTMLElement).outerHTML.replace(/<\/html>$/, '');
    return `<!doctype html>${shell}${(root as any).getHTML({shadowRoots: roots.slice(1)})}</html>`;
  });
  const found = page.url(), elements = await page.evaluate(() => document.querySelectorAll('*').length);
  await page.close();
  return {html, url: found, elements};
}

for (const [name, address] of list) {
  if (!args.includes('--again') && await access(`${pagesDir}/${name}.json`).then(() => true, () => false)) continue;
  // One browser a site, closed after two minutes: some pages crash it, and some never finish.
  const browser = await chromium.launch();
  const limit = setTimeout(() => { void browser.close(); }, 120_000);
  try {
    const userAgent = `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${browser.version().split('.')[0]}.0.0.0 Safari/537.36`;
    const live = await browser.newContext({viewport, bypassCSP: true, locale: 'en-US', reducedMotion: 'reduce', userAgent});
    const {html, url, elements} = await snapshot(live, address);
    // A site that turns robots away shows them a page of a few elements.
    if (elements < 50) throw new Error('This site refused the browser');
    // Open the saved page once with the network on, and keep what it loads.
    const files: Saved['files'] = {}, waiting: Promise<void>[] = [];
    const keep = async (response: Response) => {
      const kind = response.request().resourceType(), at = response.url();
      if (!['stylesheet', 'image', 'font'].includes(kind) || !/^https?:/.test(at) || response.status() >= 300) return;
      const body = await response.body().catch(() => null);
      if (!body || body.length > 4_000_000) return;
      const file = createHash('sha256').update(body).digest('hex').slice(0, 24);
      await writeFile(`${pagesDir}/files/${file}`, body);
      let from: string = at;
      for (let request = response.request(); request; request = request.redirectedFrom()!) { from = request.url(); files[from] = {file, type: response.headers()['content-type'] ?? ''}; }
    };
    const page = await live.newPage();
    page.on('response', (response) => { waiting.push(keep(response)); });
    await page.route((at) => at.href === url, (route) => route.request().isNavigationRequest() ? route.fulfill({contentType: 'text/html; charset=utf-8', body: html}) : route.fallback());
    await page.goto(url, {waitUntil: 'load', timeout: 45_000}).catch(() => {});
    await page.evaluate(async () => { for (let y = 0; y < Math.min(document.documentElement.scrollHeight, 8000); y += 600) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 80)); } });
    await page.waitForTimeout(1500);
    await Promise.all(waiting);
    const saved: Saved = {url, html, files: Object.fromEntries(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1)))};
    await writeFile(`${pagesDir}/${name}.json`, JSON.stringify(saved));
    console.log(name, JSON.stringify(await page.title()), 'elements', await page.evaluate(() => document.querySelectorAll('*').length), 'files', Object.keys(files).length);
  } catch (error) { console.log(name, 'failed', String(error).split('\n')[0]); }
  clearTimeout(limit);
  await browser.close();
}
