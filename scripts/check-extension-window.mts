// End-to-end check of Hexmix's own window, the layout new users get: opens it with real toolbar
// clicks, with only the permissions a click gives, beside real browser windows.
// Run with `npm run test:extension:window`. It opens visible windows: headless Chromium reports
// window sizes it doesn't have.
import assert from 'node:assert/strict';
import {cp, mkdir, mkdtemp} from 'node:fs/promises';
import {createServer} from 'node:http';
import type {AddressInfo} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium, type Page} from 'playwright';

// Runs inside the extension's service worker, where `chrome` exists.
declare const chrome: any;

const out = 'artifacts/extension-window';
await mkdir(out, {recursive: true});
const server = createServer((request, response) => {
  const svg = request.url!.endsWith('.svg');
  response.setHeader('content-type', svg ? 'image/svg+xml' : 'text/html');
  response.end(svg
    ? '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#2563eb"/></svg>'
    : `<!doctype html><title>${request.url}</title><style>body{margin:0;background:#fff;color:#18181b;font:16px sans-serif}button{margin:24px;border:0;padding:12px 24px;background:#2563eb;color:#fff}</style><h1>Page</h1><button id="buy">Buy</button>`);
}).listen(0, '127.0.0.1');
await new Promise(resolve => server.once('listening', resolve));
const site = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

const extension = join(await mkdtemp(join(tmpdir(), 'hexmix-window-')), 'extension');
await cp('extension', extension, {recursive: true});
const context = await chromium.launchPersistentContext('', {
  channel: 'chromium', headless: false, viewport: null,
  ignoreDefaultArgs: ['--disable-extensions'],
  args: ['--enable-unsafe-extension-debugging'],
});
context.setDefaultTimeout(10_000);
const errors: string[] = [];
context.on('page', page => page.on('pageerror', error => errors.push(`${page.url().slice(0, 60)}: ${error.message}`)));
const browser: any = await context.browser()!.newBrowserCDPSession();
const started = context.waitForEvent('serviceworker');
const {id} = await browser.send('Extensions.loadUnpacked', {path: extension});
const worker = await started;

const step = (name: string) => console.log(`• ${name}`);
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
async function until<T>(what: string, read: () => T | Promise<T>, ok: (value: T) => boolean, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (ok(value)) return value;
    if (Date.now() > end) throw new Error(`${what}: ${JSON.stringify(value)}`);
    await pause(100);
  }
}
const trigger = async (page: Page) => {
  const {targetInfos} = await browser.send('Target.getTargets', {filter: [{type: 'tab'}]});
  await browser.send('Extensions.triggerAction', {id, targetId: targetInfos.findLast((t: any) => t.url === page.url()).targetId});
};
const clickIcon = async (page: Page) => { await page.bringToFront(); await trigger(page); };
const panels = () => context.pages().filter(page => page.url().includes('panel.html'));
const browserWindow = (): Promise<{left: number; width: number}> => worker.evaluate(async () => {
  const {left, width} = (await chrome.windows.getAll()).find((w: any) => w.type === 'normal');
  return {left, width};
});
const siteColor = 'rgb(37, 99, 235)';
const buttonColor = (page: Page) => page.evaluate(() => getComputedStyle(document.getElementById('buy')!).backgroundColor);
const openPages = async (path: string) => { const page = await context.newPage(); await page.goto(site + path); return page; };
/** Waits for the number of Hexmix windows, each with its controls drawn. */
const windowsOpen = async (count: number) => {
  await until(`${count} Hexmix windows`, () => panels().length, n => n === count);
  for (const panel of panels()) await panel.getByRole('toolbar', {name: 'Hexmix'}).waitFor();
};

try {
  const first = await openPages('/first');
  const start = await browserWindow();
  const full = (w: {width: number}) => w.width === start.width;

  step('Quick clicks');
  // Two quick clicks open one window, and closing it gives the browser its width back.
  await first.bringToFront();
  await Promise.all([trigger(first), trigger(first)]);
  await windowsOpen(1);
  await pause(1500);
  assert.equal(panels().length, 1, 'Two quick clicks open one window');
  const narrowed = await browserWindow();
  assert(narrowed.width < start.width, 'The browser makes room');
  await until('The page is recolored', () => buttonColor(first), color => color !== siteColor);
  await panels()[0].close();
  await until('The browser gets its width back', browserWindow, full);
  await until('The page gets its colors back', () => buttonColor(first), color => color === siteColor);

  step('Two tabs');
  // Two tabs share the room beside the browser, whichever window closes first.
  const second = await openPages('/second');
  for (const order of ['first', 'last'] as const) {
    await clickIcon(first); await windowsOpen(1);
    await clickIcon(second); await windowsOpen(2);
    assert.equal((await browserWindow()).width, narrowed.width, 'A second window narrows the browser no further');
    await panels().at(order === 'first' ? 0 : -1)!.close();
    await pause(800);
    assert.equal((await browserWindow()).width, narrowed.width, 'The room stays while a window uses it');
    await panels()[0].close();
    await until(`The browser gets its width back, ${order} closed first`, browserWindow, full);
  }
  await second.close();

  step('Picking');
  // While the user picks an element, the window says so and offers a way out.
  await clickIcon(first); await windowsOpen(1);
  const panel = panels()[0];
  const slot = panel.getByRole('button', {name: 'Give an element its own color'});
  const pickHint = first.locator('[data-hexmix-ui]', {hasText: 'Press Esc to cancel'});
  await slot.click();
  await pickHint.waitFor();
  await panel.getByText('Click an element on the page.').waitFor();
  await panel.screenshot({path: `${out}/picking.png`});
  await panel.getByRole('button', {name: 'Cancel', exact: true}).click();
  await pickHint.waitFor({state: 'detached'});
  await slot.click();
  await pickHint.waitFor();
  await panel.keyboard.press('Escape');
  await pickHint.waitFor({state: 'detached'});
  const before = await panel.locator('.win-name').innerText();
  await panel.getByRole('button', {name: 'Next palette'}).click();
  await until('The controls work again', () => panel.locator('.win-name').innerText(), name => name !== before);
  // Picking an element works, and the controls come back.
  await slot.click();
  await pickHint.waitFor();
  await first.locator('h1').click();
  await pickHint.waitFor({state: 'detached'});
  await panel.getByText('Click an element on the page.').waitFor({state: 'detached'});

  step('Reload while picking');
  // Reloading the page ends a pick.
  if (await slot.count()) {
    await slot.click();
    await pickHint.waitFor();
    const restarted = panels()[0].waitForEvent('domcontentloaded');
    await first.reload();
    await restarted;
    await until('The window starts over', () => panels()[0]?.getByRole('button', {name: 'Next palette'}).isEnabled(), Boolean);
    assert.equal(await panels()[0].getByText('Click an element on the page.').count(), 0);
  }
  await panels()[0].close();
  await until('The browser gets its width back', browserWindow, full);

  step('Picture');
  // A picture opened by itself says that Hexmix can't recolor it.
  const picture = await openPages('/logo.svg');
  await clickIcon(picture);
  await until('The picture gets the message', () => worker.evaluate(async () => chrome.action.getPopup({tabId: (await chrome.tabs.query({active: true, lastFocusedWindow: true}))[0]?.id})), popup => /blocked\.html$/.test(popup));
  assert.equal(panels().length, 0);
  await picture.close();

  step('Short window');
  // In a short window the color editor scrolls instead of running off the top.
  await worker.evaluate(() => chrome.storage.local.set({layout: 'strip'}));
  await clickIcon(first);
  const dock = first.locator('hexmix-dock');
  await dock.getByRole('toolbar', {name: 'Hexmix'}).waitFor();
  const cdp = await context.newCDPSession(first);
  await cdp.send('Emulation.setDeviceMetricsOverride', {width: 640, height: 430, deviceScaleFactor: 1, mobile: false});
  await dock.getByRole('button', {name: 'Text color'}).click();
  const editor = dock.getByRole('dialog', {name: 'Text color'});
  const top = await until('The editor fits', async () => (await editor.boundingBox())!.y, y => y >= 0);
  assert(top >= 0);
  await first.screenshot({path: `${out}/short.png`});
  await cdp.send('Emulation.clearDeviceMetricsOverride');

  step('Extension update');
  // If Chrome updates the extension while the dock is open, using the dock returns the page's own colors.
  const dark = await buttonColor(first);
  assert.notEqual(dark, siteColor);
  assert.deepEqual(errors, []);
  await browser.send('Extensions.uninstall', {id});
  await dock.getByRole('button', {name: 'Shuffle colors'}).or(dock.getByRole('button', {name: 'Next palette'})).first().click();
  await dock.waitFor({state: 'detached'});
  await until('The page gets its colors back', () => buttonColor(first), color => color === siteColor);
  console.log('Hexmix’s own window: quick clicks, shared room, picking, reload, pictures, short windows and updates pass.');
} catch (error) {
  console.error(error, panels().map(page => page.url().slice(0, 80)), errors);
  process.exitCode = 1;
} finally {
  await context.close();
  server.close();
}
