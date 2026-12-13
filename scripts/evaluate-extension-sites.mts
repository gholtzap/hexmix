// Runs the installed extension on real sites, through its dock the way a person uses it, and saves
// before/after composites to artifacts/extension-sites/ for review. Run with `npm run evaluate:extension`.
// Optional: pass site URLs as arguments to evaluate only those.
import {cp, mkdir, mkdtemp, readFile, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium, type BrowserContext, type Page} from 'playwright';

const out = 'artifacts/extension-sites';
const defaults = [
  'https://stripe.com', 'https://linear.app', 'https://vercel.com', 'https://github.com', 'https://tailwindcss.com',
  'https://ui.shadcn.com', 'https://en.wikipedia.org/wiki/Color', 'https://news.ycombinator.com', 'https://www.bbc.com/news', 'https://www.python.org',
  'https://www.mozilla.org/en-US/', 'https://developer.mozilla.org/en-US/', 'https://www.notion.com', 'https://www.figma.com', 'https://www.apple.com',
  'https://www.craigslist.org', 'https://dev.to', 'https://www.airbnb.com', 'https://supabase.com', 'https://www.duolingo.com',
  'https://luxagent.dev', 'https://www.youtube.com', 'https://www.reddit.com', 'https://www.amazon.com', 'https://www.nytimes.com',
  'https://www.theverge.com', 'https://www.microsoft.com/en-us', 'https://www.google.com', 'https://stackoverflow.com/questions', 'https://www.npmjs.com',
  'https://react.dev', 'https://nextjs.org', 'https://www.shopify.com', 'https://www.spotify.com/us/', 'https://www.netflix.com',
  'https://www.cloudflare.com', 'https://openai.com', 'https://www.anthropic.com', 'https://medium.com', 'https://www.etsy.com',
  'https://www.ikea.com/us/en/', 'https://www.nasa.gov', 'https://www.gov.uk', 'https://www.w3.org', 'https://developer.apple.com',
  'https://www.twitch.tv', 'https://www.producthunt.com', 'https://www.dropbox.com', 'https://slack.com', 'https://www.espn.com',
];
const sites = process.argv.slice(2).length ? process.argv.slice(2) : defaults;
await mkdir(out, {recursive: true});

// A copy of the extension that may run on every site, so the dock can open without a toolbar click.
const dir = await mkdtemp(join(tmpdir(), 'hexmix-evaluate-'));
await cp('extension', dir, {recursive: true});
const manifest = JSON.parse(await readFile('extension/manifest.json', 'utf8'));
await writeFile(join(dir, 'manifest.json'), JSON.stringify({...manifest, host_permissions: ['<all_urls>']}));

// Share of text elements that were readable (4.5:1) before and are not after.
async function contrasts(page: Page) {
  return page.evaluate(() => {
    const lum = (rgb: string) => { const m = rgb.match(/[\d.]+/g)!.slice(0, 3).map(Number).map(v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]; };
    const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
    const surface = (el: Element | null) => { for (let n = el; n; n = n.parentElement) { const s = getComputedStyle(n); if (s.backgroundImage !== 'none') return null; const m = s.backgroundColor.match(/[\d.]+/g); if (m && (m[3] === undefined || +m[3] > 0.5)) return s.backgroundColor; } return 'rgb(255,255,255)'; };
    const result: number[] = [];
    for (const el of Array.from(document.querySelectorAll('body *')).slice(0, 4000)) {
      if (!Array.from(el.childNodes ?? []).some(n => n.nodeType === 3 && n.textContent!.trim())) continue;
      const r = el.getBoundingClientRect(); if (!r.width || r.bottom < 0 || r.top > innerHeight) continue;
      const bg = surface(el); if (!bg) continue;
      result.push(ratio(getComputedStyle(el).color, bg));
    }
    return result;
  });
}

// Colors painted on screen, to confirm the page visibly changed.
const paint = (page: Page) => page.evaluate(() => Array.from(document.querySelectorAll('body, body *')).slice(0, 3000).map(el => { const s = getComputedStyle(el); return s.backgroundColor + s.color; }).join());

const context: BrowserContext = await chromium.launchPersistentContext('', {channel: 'chromium', viewport: {width: 1280, height: 800}, locale: 'en-US', args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`]});
let [worker] = context.serviceWorkers();
worker ??= await context.waitForEvent('serviceworker');

type Row = {site: string; state?: string; changed?: boolean; error?: string; ms?: number; lost?: Record<string, number>; shots?: string[]};
const rows: Row[] = [];
for (const site of sites) {
  const name = new URL(site).hostname.replace(/^www\./, '') + new URL(site).pathname.replace(/\W+/g, '-').replace(/-$/, '');
  const row: Row = {site, lost: {}, shots: []};
  const page = await context.newPage();
  try {
    await page.goto(site, {waitUntil: 'load', timeout: 45000});
    await page.waitForTimeout(2500);
    await page.screenshot({path: `${out}/${name}-before.png`});
    row.shots!.push(`${name}-before.png`);
    const before = await contrasts(page), paintBefore = await paint(page);
    const tabId = await worker.evaluate(async (url: string) => (await (globalThis as any).chrome.tabs.query({})).find((t: any) => t.url === url)?.id, page.url());
    const dock = page.locator('hexmix-dock');
    const toggle = () => worker.evaluate((id: number) => (globalThis as any).chrome.storage.local.set({layout: 'strip'}).then(() => (globalThis as any).hexmixToggleDock(id)), tabId);
    for (const [mode, preset] of [['light', 'Garden party'], ['dark', 'After hours']] as const) {
      const start = Date.now();
      await toggle();
      await dock.getByRole('toolbar', {name: 'Hexmix'}).waitFor({timeout: 15000});
      await dock.getByRole('button', {name: /^Browse palettes/}).click();
      await dock.getByRole('button', {name: `Apply ${preset}`}).click();
      await dock.getByRole('button', {name: `Browse palettes, current: ${preset}`}).waitFor();
      await page.waitForTimeout(150);
      row.state = await dock.getByText('Hexmix couldn’t recolor this page.').isVisible() ? 'not applied' : 'applied';
      // Hiding the dock leaves the page recolored, so screenshots show only the page.
      await page.keyboard.press('Escape');
      await toggle();
      await dock.getByRole('toolbar').waitFor({state: 'hidden'});
      if (row.state !== 'applied') break;
      // Some sites take a couple of seconds to recolor the first time; wait for the page to change.
      if (mode === 'light') for (let waited = 0; waited < 6000 && (await paint(page)) === paintBefore; waited += 250) await page.waitForTimeout(250);
      row.ms = Date.now() - start;
      await page.waitForTimeout(900);
      await page.screenshot({path: `${out}/${name}-${mode}.png`});
      row.shots!.push(`${name}-${mode}.png`);
      if (mode === 'light') row.changed = (await paint(page)) !== paintBefore;
      const after = await contrasts(page);
      const wasReadable = before.filter(r => r >= 4.5).length;
      row.lost![mode] = wasReadable ? Math.max(0, wasReadable - after.filter(r => r >= 4.5).length) / wasReadable : 0;
    }
  } catch (error) {
    row.error = String(error).split('\n')[0];
  }
  rows.push(row);
  const lost = (mode: string) => row.lost![mode] === undefined ? '-' : `${(row.lost![mode] * 100).toFixed(0)}%`;
  console.log(site, row.error ?? (row.state !== 'applied' ? `FAILED: ${row.state}` : `${row.changed ? 'changed' : 'NOT CHANGED'}, readable text lost: light ${lost('light')}, dark ${lost('dark')}`));
  await page.close();
}

// Contact sheets: four sites per image, before / light / dark side by side.
const sheet = await context.newPage();
await sheet.setViewportSize({width: 1290, height: 1200});
const ok = rows.filter(r => r.shots!.length === 3);
for (let i = 0; i < ok.length; i += 4) {
  const group = ok.slice(i, i + 4);
  const images = await Promise.all(group.flatMap(r => r.shots!.map(async s => `data:image/png;base64,${(await readFile(`${out}/${s}`)).toString('base64')}`)));
  await sheet.setContent(`<body style="margin:0;font:13px sans-serif;background:#ddd">${group.map((r, g) => `<div style="padding:4px 4px 0">${r.site}</div><div style="display:flex;gap:4px;padding:4px">${images.slice(g * 3, g * 3 + 3).map(src => `<img src="${src}" style="width:424px">`).join('')}</div>`).join('')}</body>`);
  await sheet.waitForTimeout(200);
  await sheet.screenshot({path: `${out}/sheet-${i / 4 + 1}.png`, fullPage: true});
}
await writeFile(`${out}/results.json`, JSON.stringify(rows, null, 2));
await context.close();
const failed = rows.filter(r => r.error || r.state !== 'applied' || !r.changed);
console.log(`${rows.length - failed.length}/${rows.length} sites recolored`);
