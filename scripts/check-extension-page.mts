import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { chromium, devices, type Page } from 'playwright';
import sharp from 'sharp';
import { expectUI } from 'lintapple/playwright';
import { extensionURL } from '../src/lib/extension.ts';
import { layerTour } from '../src/lib/layer-tour.ts';
import { defaultDarkPalette, readPalette, roles } from '../src/lib/palette.ts';

const base = process.env.APP_URL || 'http://127.0.0.1:3000';
const output = 'artifacts/extension-page';
await mkdir(output, { recursive: true });
const shared = JSON.parse(await readFile('ui-policy.json', 'utf8'));
// This page has its own typeface and display sizes that grow with the window. The other rules are the shared ones.
const policy = { ...shared, fonts: [...shared.fonts, 'ui-monospace', 'SF Mono', 'Menlo'], fontSizes: [12, 14, 15, 16, 17, 18, 20, 24, 41.76, 46, 54, 100.8], typeRules: [],
  exceptions: [...shared.exceptions, { selector: 'section:has(canvas) :is(header a, header a span, h1, h2, p, p span, [data-role], [data-role] span, [data-actions] a), section:has(canvas) + section :is(h2, [data-code] > span, a)', rules: ['text-contrast'], reason: 'This text is over a moving picture, which the checker cannot read. The readable check below measures the picture behind each line. The wide labels have their own dark background.' }] };
const tour = layerTour(3);
/** Scrolls to a part of the story, from 0 to 1, or to the very end of the page. */
const scrollTo = (page: Page, part: number | 'end') => page.locator('[data-app-ready]').evaluate((node, travelled) => { node.scrollTop = travelled === null ? node.scrollHeight : travelled / 100 * node.clientHeight; }, part === 'end' ? null : tour.travelledAt(part));
/** Fails when a sheet reaches the big text. Everywhere else behind it, the page is one flat color. */
const clearOfText = async (page: Page, state: string) => {
  const boxes = await page.locator('h1, h2').evaluateAll(all => all.filter(node => node.checkVisibility({ opacityProperty: true, visibilityProperty: true })).flatMap(node => { const range = document.createRange(); range.selectNodeContents(node); return [...range.getClientRects()].map(({ x, y, width, height }) => ({ x, y, width, height })); }));
  assert(boxes.length > 0, state);
  const hide = await page.addStyleTag({ content: 'h1, h2, header { visibility: hidden !important }' });
  const { data, info } = await sharp(await page.screenshot()).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  await hide.evaluate(node => (node as HTMLElement).remove());
  for (const box of boxes) for (let y = Math.max(0, Math.ceil(box.y)); y < Math.min(info.height, box.y + box.height); y++) for (let x = Math.max(0, Math.ceil(box.x)); x < Math.min(info.width, box.x + box.width); x++) {
    const i = (y * info.width + x) * 3;
    assert(Math.max(data[i]!, data[i + 1]!, data[i + 2]!) < 20, `${state}: a sheet is behind the text at ${x}, ${y}`);
  }
};
const browser = await chromium.launch({ channel: 'chromium' });
const reports = [], errors = [];
let lowest = Infinity;
const chrome = devices['Desktop Chrome'].userAgent, phone = devices['iPhone 13'].userAgent;
try {
  await Promise.all([
    { name: 'chrome', userAgent: chrome, width: 1440, canAdd: true },
    { name: 'chrome-narrow', userAgent: chrome, width: 390, canAdd: true },
    { name: 'phone', userAgent: phone, width: 390, canAdd: false },
    { name: 'safari', userAgent: devices['Desktop Safari'].userAgent, width: 1440, canAdd: false },
  ].map(async ({ name, userAgent, width, canAdd }) => { const narrow = width <= 760, height = narrow ? 675 : 900; for (const colorScheme of ['light', 'dark'] as const) {
    const context = await browser.newContext({ viewport: { width, height }, userAgent, colorScheme });
    // The visitors run at once and would share the computer's clipboard, so each page keeps its own.
    await context.addInitScript(() => { navigator.clipboard.writeText = async text => { (window as any).copiedText = text; }; });
    const page = await context.newPage();
    const audit = async (state: string) => {
      await page.waitForTimeout(400);
      let report = { findings: [] };
      try { await expectUI(page, { attach: async (_, data) => { report = JSON.parse(String(data.body)); } }, policy); }
      finally { reports.push({ name, colorScheme, state, report }); }
      await page.screenshot({ path: `${output}/${name}-${colorScheme}-${state}.png` });
    };
    page.setDefaultTimeout(15000);
    page.on('pageerror', error => errors.push(error.message));
    const scripts: string[] = [];
    page.on('response', async response => { if (response.request().resourceType() === 'script') scripts.push(await response.text().catch(() => '')); });
    /** Measures the brightest part of the picture behind each line of text. */
    const readable = async (state: string, texts = 'section:has(canvas) :is(header a, h1, h2, p, [data-role], [data-actions] a:last-child)', hidden = `section:has(canvas) :is(header, h1, h2, p, ${narrow ? '[data-role], ' : ''}[data-actions])`) => {
      const lines = await page.evaluate(([texts, narrow]) => [...document.querySelectorAll<HTMLElement>(texts)].filter(node => node.checkVisibility({ visibilityProperty: true }) && (narrow || !node.dataset.role)).flatMap(node => {
        const words = document.createTreeWalker(node, NodeFilter.SHOW_TEXT), boxes: DOMRect[] = [];
        while (words.nextNode()) { const range = document.createRange(); range.selectNodeContents(words.currentNode); boxes.push(...range.getClientRects()); }
        const large = parseFloat(getComputedStyle(node).fontSize) >= 24;
        return boxes.filter(box => box.width > 1 && box.height > 1).map(box => ({ text: node.textContent!.slice(0, 24), color: getComputedStyle(node).color, need: large ? 3 : 4.5, box: { x: box.x, y: box.y, width: box.width, height: box.height } }));
      }), [texts, narrow] as const);
      const hide = await page.addStyleTag({ content: `${hidden} { opacity: 0 !important }` });
      const picture = sharp(await page.screenshot());
      const { data, info } = await picture.removeAlpha().raw().toBuffer({ resolveWithObject: true });
      await hide.evaluate(node => (node as HTMLElement).remove());
      const light = (rgb: number[]) => { const [r, g, b] = rgb.map(v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!; };
      assert(lines.length > 0);
      for (const { text, color, need, box } of lines) {
        const ink = light(color.match(/\d+/g)!.slice(0, 3).map(Number));
        let brightest = 0;
        for (let y = Math.max(0, Math.floor(box.y)); y < Math.min(info.height, box.y + box.height); y++) for (let x = Math.max(0, Math.floor(box.x)); x < Math.min(info.width, box.x + box.width); x++) {
          const i = (y * info.width + x) * 3;
          brightest = Math.max(brightest, light([data[i]!, data[i + 1]!, data[i + 2]!]));
        }
        const ratio = (ink + 0.05) / (brightest + 0.05);
        lowest = Math.min(lowest, ratio / need);
        assert(ratio >= need, `${name} ${state}: "${text}" has a contrast of ${ratio.toFixed(2)}:1`);
      }
    };
    const response = (await page.goto(base))!;
    await page.locator('[data-app-ready]').waitFor();
    // Served from a cache, with the page in the HTML, and without the palette tool's code.
    assert.doesNotMatch(response.headers()['cache-control'], /no-store/);
    assert.match(await response.text(), /Change the colors of any website\.<\/h1>/);
    assert.equal(await page.title(), 'Hexmix — Change the colors of any website');
    await page.waitForLoadState('load');
    assert(scripts.length > 0 && !scripts.some(code => code.includes('Shuffle palette')), 'The page must not load the palette tool');

    // The extension comes first for everyone. A phone shows only that button at the top.
    const actions = page.locator('[data-actions]').first().locator('a');
    assert.deepEqual(await actions.allTextContents(), [canAdd ? 'Add to Chrome' : 'Install the Chrome extension', 'Try sample sites'], name);
    assert.equal(await actions.last().isVisible(), !narrow);
    assert.equal(await page.locator(`a[href="${extensionURL}"]`).count(), 2);
    const box = (await actions.first().boundingBox())!;
    assert(box.y + box.height < height, 'The main action must show without scrolling');
    const root = page.locator('[data-app-ready]');
    assert(await root.evaluate(node => node.scrollWidth <= innerWidth), 'The page must not scroll sideways');
    assert.equal(await root.evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(8, 8, 10)', 'The page is dark whatever the device prefers');

    // The layers draw, and a label changes its color.
    await page.locator('canvas[data-ready]').waitFor();
    const scroll = (part: number | 'end') => scrollTo(page, part);
    const primary = page.locator('[data-role="primary"]');
    const labels = () => page.waitForFunction(() => getComputedStyle(document.querySelector('[data-role="background"]')!).opacity === '1');
    if (narrow) { await page.waitForTimeout(2200); assert.equal(await primary.isVisible(), false, 'The labels wait for the headline to leave'); }
    else await labels();
    // A page at rest draws nothing. Drawing without a reason once blocked slow computers for seconds.
    await page.waitForTimeout(1500);
    const drawn = await page.evaluate(async () => {
      const draw = WebGL2RenderingContext.prototype.drawElements;
      let count = 0;
      WebGL2RenderingContext.prototype.drawElements = function (...args) { count++; return draw.apply(this, args); };
      await new Promise(done => setTimeout(done, 400));
      WebGL2RenderingContext.prototype.drawElements = draw;
      return count;
    });
    assert.equal(drawn, 0, 'The layers must not redraw while nothing changes');
    await audit('start');
    await readable('start');
    for (const part of [0.2, 0.32, 0.4, 0.52, 1]) { await scroll(part); await page.waitForTimeout(500); await readable(`at ${part}`); }
    await scroll(narrow ? 0.2 : 0); await labels();
    if (narrow) await audit('labels');
    /** The lines of code at the end of the page, in the order they are copied in. */
    const lines = () => page.locator('[data-code]').evaluateAll((all, roles) => roles.map(role => all.find(line => line.getAttribute('data-code') === role)!.textContent!), [...roles]);
    // A label opens the page's own color picker. It changes that color and no other.
    const colors = () => page.locator('[data-role]').evaluateAll(all => Object.fromEntries(all.map(label => [label.getAttribute('data-role')!, label.querySelector('span')!.textContent!])));
    const picker = page.locator('[data-slot="color-picker-area"]'), hexField = page.locator('[data-slot="color-picker-fields"] input');
    assert.equal(await page.locator('input[type="color"]').count(), 0, "The computer's own color window must not open");
    const old = await colors();
    await primary.click(); await picker.waitFor();
    assert.equal(await primary.getAttribute('aria-expanded'), 'true');
    await audit('picker');
    await hexField.fill('00ffaa'); await hexField.press('Enter');
    await page.waitForFunction(() => document.querySelector('[data-role="primary"] span')!.textContent === '#00ffaa');
    await page.waitForTimeout(400);
    assert.deepEqual(await colors(), { ...old, primary: '#00ffaa' });
    await picker.focus(); await page.keyboard.press('ArrowLeft');
    await page.waitForFunction(() => document.querySelector('[data-role="primary"] span')!.textContent !== '#00ffaa');
    await hexField.fill('00ffaa'); await hexField.press('Enter');
    // Escape returns to the label. The same label closes the picker, and scrolling on does too.
    await page.keyboard.press('Escape'); await picker.waitFor({ state: 'detached' });
    await page.waitForFunction(() => document.activeElement === document.querySelector('[data-role="primary"]'), undefined, { timeout: 2000 });
    if (!narrow) {
      await primary.click(); await picker.waitFor(); await primary.click(); await picker.waitFor({ state: 'detached' });
      await primary.click(); await picker.waitFor(); await page.locator('[data-role="text"]').click();
      await page.getByRole('dialog', { name: 'Text color' }).waitFor();
      await scroll(0.15); await picker.waitFor({ state: 'detached' });
    }
    const copiedText = () => page.evaluate(() => (window as any).copiedText as string);
    assert.equal((await lines())[2], '--color-primary: #00ffaa;');

    // The toolbar arrives with the finished site. Its controls change the colors and copy exactly the code on the page.
    const bar = page.getByRole('toolbar', { name: 'Site colors' });
    await scroll(1); await bar.waitFor();
    await page.waitForFunction(() => document.querySelector('[role="toolbar"]')!.getBoundingClientRect().bottom < innerHeight - 8);
    const place = (await bar.boundingBox())!;
    assert(place.x >= 8 && place.x + place.width <= width - 8, 'The toolbar must fit the screen');
    assert.equal(await primary.isVisible(), false, 'The labels leave with the sheets');
    await bar.getByRole('button', { name: /^Use / }).first().click();
    assert.equal(await bar.getByRole('button', { pressed: true }).count(), 1);
    if (width > 760) {
      const shown = () => page.locator('[data-code]').evaluateAll(all => all.map(line => line.textContent).join()), before = await shown();
      await bar.getByRole('button', { name: 'Accent color' }).click(); await picker.waitFor();
      await audit('toolbar-picker');
      await page.keyboard.press('Escape'); await picker.waitFor({ state: 'detached' });
      await bar.getByRole('button', { name: 'Shuffle colors' }).click();
      await page.waitForFunction(old => [...document.querySelectorAll('[data-code]')].map(line => line.textContent).join() !== old, before);
    }
    await audit('finished');
    await bar.getByRole('button', { name: 'Copy CSS' }).click();
    await bar.getByRole('button', { name: 'Copied' }).waitFor();
    assert.equal(await copiedText(), `:root {\n${(await lines()).map(line => `  ${line}\n`).join('')}}\n`);
    await page.mouse.move(1, 1);
    await scroll('end');
    await page.waitForTimeout(500);
    if (width > 760) assert.equal(await bar.isVisible(), false, 'The toolbar leaves when the site comes apart');
    await audit('end');
    await readable('end', '#code-title, [data-code] span, [aria-labelledby="code-title"] a:not(:first-child)', '#code-title, [data-code], [aria-labelledby="code-title"] a');
    // The code is there to look at. Only its format changes, and the pill under the format ends up on the chosen one.
    const end = page.getByRole('region', { name: 'Then copy the code.' }), code = await lines();
    assert.deepEqual(await end.getByRole('button').allTextContents(), ['CSS', 'Tailwind', 'JSON']);
    await end.getByRole('button', { name: 'JSON' }).click(); await page.waitForTimeout(600);
    assert.deepEqual((await lines()).map(line => line.match(/#\w{6}/)![0]), code.map(line => line.match(/#\w{6}/)![0]));
    assert.match((await lines())[0]!, /^"text": /);
    const pill = await end.getByRole('group', { name: 'Format' }).evaluate(group => { const chosen = group.querySelector<HTMLElement>('[aria-pressed="true"]')!, style = getComputedStyle(group.querySelector('i')!); return [new DOMMatrix(style.transform).m41 - chosen.offsetLeft, parseFloat(style.width) - chosen.offsetWidth]; });
    assert(pill.every(off => Math.abs(off) < 1), `The pill is off its label by ${pill}`);
    await audit('json');
    await scroll(0);

    // A phone can't add the extension, so its button offers to send the link to a computer. A computer goes to the store.
    const main = actions.first();
    const handled = () => main.evaluate(node => { let stopped = false; addEventListener('click', event => { stopped = event.defaultPrevented; event.preventDefault(); }, { once: true }); (node as HTMLElement).click(); return stopped; });
    if (name === 'phone') {
      const sheet = page.getByRole('dialog', { name: 'Install it on your computer' });
      const share = (outcome: string) => page.evaluate(outcome => { (navigator as any).share = outcome === 'missing' ? undefined : async (data: ShareData) => { (window as any).shared = data.url; if (outcome === 'cancel') throw new DOMException('', 'AbortError'); }; }, outcome);
      await main.click(); await sheet.waitFor();
      await audit('share');
      assert.equal(context.pages().length, 1, 'The store must not open on a phone');
      await share('cancel'); await sheet.getByRole('button', { name: 'Share the link' }).click();
      assert.equal(await page.evaluate(() => (window as any).shared), extensionURL);
      assert.equal(await sheet.isVisible(), true, 'Leaving the share menu returns to the panel');
      await share('missing'); await sheet.getByRole('button', { name: 'Share the link' }).click();
      await sheet.getByRole('button', { name: 'Link copied' }).waitFor();
      assert.equal(await page.evaluate(() => (window as any).copiedText), extensionURL);
      await sheet.getByRole('button', { name: 'Not now' }).click(); await sheet.waitFor({ state: 'detached' });
      assert.equal(await main.evaluate(node => node === document.activeElement), true, 'Closing returns to the button');
      await main.click(); await page.keyboard.press('Escape'); await sheet.waitFor({ state: 'detached' });
      await main.click(); await page.mouse.click(195, 40); await sheet.waitFor({ state: 'detached' });
      await main.click(); await share('sent'); await sheet.getByRole('button', { name: 'Share the link' }).click(); await sheet.waitFor({ state: 'detached' });
    } else assert.equal(await handled(), false, 'A computer opens the store');

    // The sample sites open the palette tool.
    await page.getByRole('link', { name: 'Try sample sites' }).first().click();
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
    await context.close();
  } }));

  // Someone who asks for less motion gets the layers without the opening or the drift.
  const still = await browser.newPage({ reducedMotion: 'reduce', userAgent: chrome });
  await still.goto(base);
  await still.locator('canvas[data-ready]').waitFor();
  await still.waitForTimeout(300);
  const spot = () => still.locator('[data-role="text"]').evaluate(node => node.style.transform);
  const first = await spot();
  await still.mouse.move(900, 500); await still.waitForTimeout(600);
  assert.equal(await spot(), first);

  assert.equal(await still.locator('[data-code]').count(), 5);

  // Pointing at a label changes nothing but the label.
  const places = () => still.locator('[data-role]').evaluateAll(all => all.map(label => (label as HTMLElement).style.transform).join());
  const resting = await places();
  await still.locator('[data-role="primary"]').hover(); await still.waitForTimeout(500);
  assert.equal(await places(), resting, 'A sheet must not move when someone points at its label');

  // The sheets stay clear of the big text on every wide screen, wherever the pointer is.
  await Promise.all([[900, 700], [1024, 768], [1280, 640], [1280, 720], [1440, 700], [1440, 900], [1920, 1080], [2560, 1300]].map(async ([width, height]) => {
    const page = await browser.newPage({ viewport: { width: width!, height: height! }, userAgent: chrome });
    await page.goto(base);
    await page.locator('canvas[data-ready]').waitFor();
    await page.waitForTimeout(2800);
    for (const part of [0, 0.2, 0.3, 0.33, 'end'] as const) {
      await scrollTo(page, part);
      for (const [x, y] of [[2, 2], [width! - 2, height! - 2]] as const) { await page.mouse.move(x, y); await page.waitForTimeout(700); await clearOfText(page, `${width}×${height} at ${part}`); }
    }
    await page.close();
  }));

  // The keyboard reaches the code from the top of the page, and the page follows.
  const keys = await browser.newPage({ userAgent: chrome });
  await keys.goto(base);
  await keys.locator('canvas[data-ready]').waitFor();
  await keys.getByRole('button', { name: 'CSS', exact: true }).focus();
  await keys.locator('[data-shown] #code-title').waitFor();

  // A browser that can't draw the layers gets one picture, and the rest of the page.
  const plain = await browser.newPage({ userAgent: chrome });
  await plain.addInitScript(() => { HTMLCanvasElement.prototype.getContext = () => null; });
  await plain.goto(base);
  await plain.locator('img[alt*="pulled apart"]').waitFor();
  assert.equal(await plain.locator('canvas').isVisible(), false);
  assert.equal(await plain.getByRole('toolbar').count(), 0);
  for (const [width, height] of [[1280, 720], [1440, 900], [900, 700]] as const) { await plain.setViewportSize({ width, height }); await clearOfText(plain, `the still picture at ${width}×${height}`); }
  await plain.locator('#code-title').scrollIntoViewIfNeeded();
  await plain.screenshot({ path: `${output}/without-webgl.png` });
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await writeFile(`${output}/report.json`, JSON.stringify({ reports, errors }, null, 2));
}
console.log(`Checked the extension page: ${reports.length} states; no findings. The closest text has ${lowest.toFixed(1)} times the contrast it needs.`);
