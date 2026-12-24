import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { chromium, devices } from 'playwright';
import { expectUI } from 'lintapple/playwright';
import { extensionURL } from '../src/lib/extension.ts';
import { defaultDarkPalette, readPalette } from '../src/lib/palette.ts';

const base = process.env.APP_URL || 'http://127.0.0.1:3000';
const output = 'artifacts/extension-page';
await mkdir(output, { recursive: true });
const policy = JSON.parse(await readFile('ui-policy.json', 'utf8'));
// The full Chromium build; the default headless one can't play the demo's video format.
const browser = await chromium.launch({ channel: 'chromium' });
const reports = [], errors = [];
const chrome = devices['Desktop Chrome'].userAgent, phone = devices['iPhone 13'].userAgent;
try {
  for (const { name, userAgent, width, canAdd } of [
    { name: 'chrome', userAgent: chrome, width: 1440, canAdd: true },
    { name: 'chrome-narrow', userAgent: chrome, width: 390, canAdd: true },
    { name: 'phone', userAgent: phone, width: 390, canAdd: false },
    { name: 'safari', userAgent: devices['Desktop Safari'].userAgent, width: 1440, canAdd: false },
  ]) for (const colorScheme of ['light', 'dark'] as const) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, userAgent, colorScheme });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', error => errors.push(error.message));
    const scripts: string[] = [];
    page.on('response', async response => { if (response.request().resourceType() === 'script') scripts.push(await response.text().catch(() => '')); });
    const response = (await page.goto(base))!;
    await page.locator('[data-app-ready]').waitFor();
    // Served from a cache, with the page in the HTML, and without the palette tool's code.
    assert.doesNotMatch(response.headers()['cache-control'], /no-store/);
    assert.match(await response.text(), /Try new colors on any website\.<\/h1>/);
    assert.equal(await page.title(), 'Hexmix — Try new colors on any website');
    await page.waitForLoadState('load');
    assert(scripts.length > 0 && !scripts.some(code => code.includes('Shuffle palette')), 'The page must not load the palette tool');

    // The main action is the one this visitor can take.
    const actions = page.locator('.extension-actions a');
    assert.deepEqual(await actions.allTextContents(), canAdd ? ['Add to Chrome', 'Try sample sites'] : ['Try sample sites', 'See the extension'], name);
    assert.equal(await actions.first().getAttribute('class'), 'extension-action');
    assert.equal(await page.locator(`a[href="${extensionURL}"]`).count(), 1);
    assert.equal(await page.getByText('The extension needs Chrome on a computer.').count(), canAdd ? 0 : 1);
    const box = (await actions.first().boundingBox())!;
    assert(box.y + box.height < 900, 'The main action must show without scrolling');
    assert.equal(await page.getByRole('region', { name: 'Color toolbar' }).count(), 0);
    assert(await page.locator('.home-page').evaluate(node => node.scrollWidth <= innerWidth), 'The page must not scroll sideways');

    // The recording plays by itself, in the size made for this screen, and can be stopped.
    const video = page.locator('.extension-demo video');
    await page.waitForFunction(() => document.querySelector('video')!.currentTime > 0.2);
    assert.match(await video.evaluate((node: HTMLVideoElement) => node.currentSrc), width > 600 ? /wide\.mp4$/ : /narrow\.mp4$/);
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await page.getByRole('button', { name: 'Play', exact: true }).waitFor();
    assert.equal(await video.evaluate((node: HTMLVideoElement) => node.paused), true);

    await page.locator('.home-preview-card').last().scrollIntoViewIfNeeded();
    await page.locator('.home-page').evaluate(node => { node.scrollTop = 0; });
    await page.mouse.move(1, 1);
    let report = { findings: [] };
    try { await expectUI(page, { attach: async (_, data) => { report = JSON.parse(String(data.body)); } }, policy); }
    finally { reports.push({ name, colorScheme, report }); }
    await page.screenshot({ path: `${output}/${name}-${colorScheme}.png` });

    // The sample sites are still here, and lead to the palette tool.
    assert.equal(await page.locator('.home-preview-link').count(), 6);
    await page.getByRole('link', { name: 'Try sample sites' }).click();
    await page.getByRole('region', { name: 'Color toolbar' }).waitFor();
    assert.deepEqual(readPalette(new URL(page.url()).search), defaultDarkPalette);
    assert.equal(new URL(page.url()).pathname, '/');
    assert.equal(await page.title(), 'Hexmix — Choose colors on real designs');
    assert(scripts.some(code => code.includes('Shuffle palette')), 'The palette tool brings its own code');
    await page.goBack();
    await page.locator('#extension-title').waitFor();
    await page.goForward();
    await page.getByRole('region', { name: 'Color toolbar' }).waitFor();
    assert.equal(await page.getByRole('link', { name: 'Get the extension' }).getAttribute('href'), extensionURL);
    await page.getByRole('link', { name: 'Hexmix', exact: true }).click();
    await page.locator('#extension-title').waitFor();
    await page.getByRole('link', { name: 'Avenlo', exact: true }).click();
    await page.waitForURL(/\/avenlo\?/);
    await context.close();
  }

  // Someone who asks for less motion gets a still picture until they press Play.
  const still = await browser.newPage({ reducedMotion: 'reduce', userAgent: chrome });
  await still.goto(base);
  await still.waitForTimeout(1500);
  assert.equal(await still.locator('video').evaluate((node: HTMLVideoElement) => node.paused), true);
  await still.getByRole('button', { name: 'Play', exact: true }).click();
  await still.getByRole('button', { name: 'Pause', exact: true }).waitFor();
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await writeFile(`${output}/report.json`, JSON.stringify({ reports, errors }, null, 2));
}
console.log(`Checked the extension page: ${reports.length} visitors and themes; no findings.`);
