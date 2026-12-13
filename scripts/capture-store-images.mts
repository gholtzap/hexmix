// Captures the Chrome Web Store screenshots (1280×800) and promo tile (440×280) with the built extension
// on Hexmix's sample sites. Run `npm run store-images:extension`, optionally with the app's URL
// (hexmix.dev by default). Images go to artifacts/extension/store/.
import {cp, mkdir, mkdtemp, readFile, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium, type Page} from 'playwright';

const app = process.argv[2] ?? 'https://hexmix.dev';
const out = 'artifacts/extension/store';
await mkdir(out, {recursive: true});

// A copy of the extension that may run on the app, so the dock opens without a toolbar click.
const dir = await mkdtemp(join(tmpdir(), 'hexmix-store-'));
await cp('extension', dir, {recursive: true});
const manifest = JSON.parse(await readFile('extension/manifest.json', 'utf8'));
await writeFile(join(dir, 'manifest.json'), JSON.stringify({...manifest, host_permissions: ['<all_urls>']}));
const context = await chromium.launchPersistentContext('', {channel: 'chromium', viewport: {width: 1280, height: 800}, locale: 'en-US', args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`]});
const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');

async function openSite(site: string) {
  const page = await context.newPage();
  await page.goto(`${app}/render/${site}`, {waitUntil: 'load'});
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(800);
  const tabId = await worker.evaluate(async (url: string) => (await (globalThis as any).chrome.tabs.query({})).find((t: any) => t.url === url)?.id, page.url());
  await worker.evaluate((id: number) => (globalThis as any).chrome.storage.local.set({layout: 'strip'}).then(() => (globalThis as any).hexmixToggleDock(id)), tabId);
  const dock = page.locator('hexmix-dock');
  await dock.getByRole('toolbar', {name: 'Hexmix'}).waitFor();
  return {page, dock};
}
async function apply(dock: ReturnType<Page['locator']>, name: string) {
  await dock.getByRole('button', {name: /^Browse palettes/}).click();
  await dock.getByRole('searchbox', {name: 'Search palettes'}).fill(name);
  await dock.getByRole('button', {name: `Apply ${name}`, exact: true}).click();
  await dock.getByRole('button', {name: `Browse palettes, current: ${name}`}).waitFor();
  await dock.page().keyboard.press('Escape');
}
/** Waits for Avenlo's headline, which types its last words, to show them in full. */
const typed = (page: Page) => page.waitForFunction(() => { const el = document.querySelector('.hero__typed'); return !el || [...document.querySelectorAll('.hero__sizer')].some(phrase => phrase.textContent!.trim() === el.textContent!.trim()); }, null, {timeout: 20000, polling: 50});
const shot = async (page: Page, name: string) => { await page.mouse.move(0, 0); await page.waitForTimeout(900); await typed(page); await page.screenshot({path: `${out}/${name}.png`}); await page.close(); };

// 1. Browsing: hovering a palette previews it on the site.
{
  const {page, dock} = await openSite('avenlo');
  await dock.getByRole('button', {name: /^Browse palettes/}).click();
  await dock.getByRole('button', {name: 'Apply Blue hour'}).hover();
  await page.waitForTimeout(900);
  await page.screenshot({path: `${out}/1-browse.png`});
  await page.close();
}
// 2. Editing one color, with its contrast.
{
  const {page, dock} = await openSite('orvian');
  await apply(dock, 'After hours');
  await dock.getByRole('button', {name: 'Primary color'}).click();
  await page.waitForTimeout(600);
  await page.screenshot({path: `${out}/2-edit.png`});
  await page.close();
}
// 3. A palette and a font pair together.
{
  const {page, dock} = await openSite('avenlo');
  await apply(dock, 'Garden party');
  await dock.getByRole('button', {name: 'Fonts'}).click();
  await dock.getByRole('button', {name: /^Playfair Display/}).click();
  await page.waitForFunction(() => document.fonts.check('16px "Playfair Display"'));
  await page.keyboard.press('Escape');
  // Without a focused button, no tooltip covers the page.
  await page.evaluate(() => (document.querySelector('hexmix-dock')!.shadowRoot!.activeElement as HTMLElement | null)?.blur());
  await shot(page, '3-fonts');
}
// 4. Saving and exporting.
{
  const {page, dock} = await openSite('tervix');
  await apply(dock, 'Blue hour');
  await page.mouse.wheel(0, 140);
  await dock.getByRole('button', {name: 'Save and export'}).click();
  await dock.getByRole('tab', {name: 'Tailwind'}).click();
  await shot(page, '4-export');
}
await context.close();

// The promo tile: the logo, the name, what it does and a palette.
const browser = await chromium.launch();
const tile = await browser.newPage({viewport: {width: 440, height: 280}});
const logo = `data:image/webp;base64,${(await readFile('public/hexmix-logo.webp')).toString('base64')}`;
const colors = ['#f3eee7', '#cda37b', '#e7c099', '#4d493e', '#242522'];
await tile.setContent(`<!doctype html><body style="margin:0;width:440px;height:280px;display:grid;place-content:center;justify-items:center;gap:16px;background:#111112;color:#f5f5f7;font:500 14px/20px -apple-system,BlinkMacSystemFont,'SF Pro Text',system-ui,sans-serif">
  <div style="display:flex;align-items:center;gap:12px"><img src="${logo}" width="56" height="56" style="border-radius:13px"><span style="font-size:32px;line-height:40px;letter-spacing:-0.02em">Hexmix</span></div>
  <div style="color:#a1a1a6;font-weight:400;font-size:16px">Try palettes and fonts on any website</div>
  <div style="display:flex;gap:6px;padding:8px;border-radius:14px;background:#1e1e20;box-shadow:inset 0 0 0 0.5px rgb(255 255 255 / 0.16)">${colors.map(c => `<i style="width:28px;height:28px;border-radius:8px;background:${c};box-shadow:inset 0 0 0 1px rgb(255 255 255 / 0.16)"></i>`).join('')}</div>
</body>`);
await tile.evaluate(() => document.fonts.ready);
await tile.screenshot({path: `${out}/promo-tile.png`});
await browser.close();
console.log(`Store images in ${out}/`);
