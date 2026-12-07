// End-to-end check for the Chrome extension: loads the built extension into Chromium,
// opens its popup against a fixture page, and verifies recoloring, picking, export and reset.
// Run with `npm run test:extension`. Screenshots go to artifacts/extension/.
import assert from 'node:assert/strict';
import {createHash, generateKeyPairSync} from 'node:crypto';
import {cp, mkdir, mkdtemp, readFile, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium, type Page} from 'playwright';
import {expectUI} from 'lintapple/playwright';
import {quickPickPresets} from '../src/lib/palette.ts';

const out = 'artifacts/extension';
await mkdir(out, {recursive: true});
const palette = quickPickPresets.find(p => p.id === 'after-hours')!.colors;

// Fixture pages: the site on 127.0.0.1, a CORS-enabled "CDN" on localhost.
const page = `<!doctype html><html><head><title>Fixture</title>
<meta name="theme-color" content="#2563eb">
<style>
:root { --brand: #2563eb; --surface: 0 0% 100%; }
:root.dark { --surface: 240 10% 4%; }
.dark body { color: #fafafa; }
@property --ring { syntax: '<color>'; inherits: true; initial-value: #2563eb; }
.prop { background: var(--ring); color: #fff; }
.ld { background: light-dark(#ffffff, #000000); color: light-dark(#18181b, #fafafa); border: 1px solid #e4e4e7; }
.icon { display: inline-block; width: 16px; height: 16px; background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Ccircle cx='8' cy='8' r='8' fill='%232563eb'/%3E%3C/svg%3E"); }
body { margin: 0; background: hsl(var(--surface)); color: #18181b; font: 16px/1.5 sans-serif; }
main { padding: 24px; }
.btn { display: inline-block; background: var(--brand); color: #fff; padding: 16px 48px; border: 0; font-size: 16px; }
.btn:hover { background: #1d4ed8; }
.card { background: #f4f4f5; border: 1px solid #e4e4e7; padding: 16px; }
.tag { background: #fee2e2; color: #b91c1c; padding: 2px 6px; }
.tile, .tile div { height: 1500px; background: #000; color: #f5f5f7; }
</style>
<link rel="stylesheet" href="CDN/cdn.css">
<link rel="stylesheet" href="BLOCKED/blocked.css">
</head><body>
<header id="header" style="background:#27272a;color:#fafafa;padding:16px">Inline header</header>
<main>
<h1>Recolor fixture <svg width="16" height="16" aria-hidden="true"><circle cx="8" cy="8" r="8" fill="#2563eb"/></svg></h1>
<p class="card" id="card">Card text on a gray surface with a light border.</p>
<button class="btn" id="btn">Buy now</button> <span class="tag" id="tag">Sale</span> <span class="cdn" id="cdn">From a cross-origin sheet</span>
<div class="grad" id="grad">From a sheet that blocks reading</div>
<x-card></x-card> <x-closed></x-closed>
<p><span class="prop" id="prop">Registered property</span> <span class="ld" id="ld">light-dark()</span> <span class="icon" id="icon"></span></p>
<p><input type="checkbox" id="check" checked> <select id="select"><option>Option</option></select> <span id="selectable">Selectable text</span></p>
<iframe id="same" src="/frame" width="200" height="60"></iframe> <iframe id="cross" src="BLOCKED/frame" width="200" height="60"></iframe>
<div style="background:url(/photo.png) center/cover;padding:16px"><span id="onphoto" style="color:#fff">Text on a photo</span></div>
<p><a id="iconlink" href="#" style="color:#1d4ed8;background:url(/icon.png) right center no-repeat;padding-right:16px">Link with an icon</a></p>
<div style="position:relative;width:300px"><video width="300" height="100" style="display:block"></video><div id="scrim" style="position:absolute;inset:0;background:linear-gradient(90deg, #000, transparent)"></div><span id="onvideo" style="position:absolute;left:16px;top:40px;color:#fff">Text on a video</span></div>
<div id="dynamic" style="padding:4px">Colored by a script later</div>
<div style="position:relative"><img alt="" width="300" height="80" style="display:block" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'%3E%3Crect width='100%25' height='100%25' fill='%23f5f5f7'/%3E%3C/svg%3E"><span id="onpicture" style="position:absolute;left:16px;top:24px;color:#18181b">Text on a picture</span></div>
</main>
<!-- Nested dark tiles add up to more area than anything else, but the page itself stays white. -->
<section class="tile"><div>Dark tile</div></section><section class="tile"><div>Another dark tile</div></section>
<script>customElements.define('x-closed', class extends HTMLElement {
  constructor() { super(); this.attachShadow({mode: 'closed'}).innerHTML = '<style>.inner { background: #2563eb; color: #fff; padding: 8px; }</style><div class="inner">Inside a closed shadow root</div>'; }
});
// Enough elements to pass the first batch; the last one is fixed in the background.
const many = document.createElement('div'); many.hidden = true; many.id = 'many';
many.innerHTML = '<i></i>'.repeat(12500);
document.currentScript.before(many);
const far = Object.assign(document.createElement('div'), {id: 'far', textContent: 'Far down a large page'}); far.style.background = '#2563eb'; far.style.color = '#fff';
document.currentScript.before(far);
customElements.define('x-card', class extends HTMLElement {
  constructor() { super(); this.attachShadow({mode: 'open'}).innerHTML = '<style>.inner { background: #2563eb; color: #fff; padding: 8px; } .inner:hover { background: #1d4ed8; }</style><div class="inner">Inside a shadow root</div>'; }
});</script>
<script>setTimeout(() => {
  const late = Object.assign(document.createElement('div'), {id: 'late', className: 'btn', textContent: 'Added later'});
  const style = Object.assign(document.createElement('style'), {textContent: '.late2 { background: #2563eb; color: #fff; }'});
  const late2 = Object.assign(document.createElement('div'), {id: 'late2', className: 'late2', textContent: 'Styled later'});
  document.head.append(style); document.body.append(late, late2);
  // CSS-in-JS libraries insert rules into an existing sheet without adding elements to the head.
  document.styleSheets[0].insertRule('.late3 { background: #2563eb; color: #fff; }', document.styleSheets[0].cssRules.length);
  document.styleSheets[0].insertRule('.late3:hover { background: #1d4ed8; }', document.styleSheets[0].cssRules.length);
  document.body.append(Object.assign(document.createElement('div'), {id: 'late3', className: 'late3', textContent: 'Inserted rule'}));
  document.querySelector('main').append(Object.assign(document.createElement('iframe'), {id: 'lateframe', src: '/frame', width: 200, height: 60}));
}, 1500);</script>
</body></html>`;
const cdn = `.cdn { color: #16a34a; background: #18181b; padding: 2px 6px; }`;
const blockedCSS = `.grad { background-image: linear-gradient(90deg, #2563eb, #1d4ed8); box-shadow: 0 0 0 4px #93c5fd; color: #fff; padding: 8px; margin: 8px 0; }`;
const frame = `<!doctype html><body style="margin:0"><style>body { background: #fff; color: #18181b; } .fbtn { background: #2563eb; color: #fff; padding: 8px; }</style><div class="fbtn" id="fbtn">In a frame</div></body>`;
// The site on 127.0.0.1, a CDN on localhost that allows cross-origin reads, and one on
// blocked.localhost that doesn't (and also serves a cross-origin frame).
const servers = await Promise.all(['site', 'cdn', 'blocked'].map(kind => new Promise<{url: string; close: () => void}>(resolve => {
  const server = createServer((req, res) => {
    if (kind === 'cdn') { res.writeHead(200, {'content-type': 'text/css', 'access-control-allow-origin': '*'}); return res.end(cdn); }
    if (req.url === '/frame') { res.writeHead(200, {'content-type': 'text/html'}); return res.end(frame); }
    if (kind === 'blocked') { res.writeHead(200, {'content-type': 'text/css'}); return res.end(blockedCSS); }
    res.writeHead(200, {'content-type': 'text/html'}); res.end(page.replace('CDN', cdnURL).replaceAll('BLOCKED', blockedURL));
  }).listen(0, kind === 'blocked' ? '::' : '127.0.0.1', () => {
    const host = {site: '127.0.0.1', cdn: 'localhost', blocked: 'blocked.localhost'}[kind];
    resolve({url: `http://${host}:${(server.address() as any).port}`, close: () => server.close()});
  });
})));
const [site, cdnServer, blockedServer] = servers;
var cdnURL = cdnServer.url, blockedURL = blockedServer.url;

// Test copy of the extension with host access to the given sites and a fixed ID.
async function launch(hosts: string[]) {
  const dir = await mkdtemp(join(tmpdir(), 'hexmix-extension-'));
  await cp('extension', dir, {recursive: true});
  const {publicKey} = generateKeyPairSync('rsa', {modulusLength: 2048});
  const der = publicKey.export({type: 'spki', format: 'der'});
  const id = [...createHash('sha256').update(der).digest('hex').slice(0, 32)].map(c => String.fromCharCode(97 + parseInt(c, 16))).join('');
  const manifest = JSON.parse(await readFile('extension/manifest.json', 'utf8'));
  await writeFile(join(dir, 'manifest.json'), JSON.stringify({...manifest, key: der.toString('base64'), host_permissions: hosts}));
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    viewport: {width: 900, height: 900},
    args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`],
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  return {context, id};
}
const {context, id} = await launch(['http://127.0.0.1/*', 'http://localhost/*']);
const errors: string[] = [];
const policy = JSON.parse(await readFile('ui-policy.json', 'utf8'));
const reports: unknown[] = [];
// The popup renders at its own fixed width, so it is checked at that size in both themes.
async function audit(target: Page, state: string) {
  for (const colorScheme of ['light', 'dark'] as const) {
    await target.emulateMedia({colorScheme});
    let report: unknown = null;
    try { await expectUI(target, {attach: async (_, a) => { report = JSON.parse(String(a?.body)); }}, policy); }
    finally { reports.push({state, colorScheme, report}); await writeFile(`${out}/ui.json`, JSON.stringify(reports, null, 2)); }
    await target.screenshot({path: `${out}/popup-${state}-${colorScheme}.png`});
  }
  await target.emulateMedia({colorScheme: 'light'});
}
const distance = (a: string, b: string) => Math.max(...[1, 3, 5].map(i => Math.abs(parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16))));
const near = (actual: string, expected: string, label: string, tolerance = 3) => assert(distance(actual, expected) <= tolerance, `${label}: expected ${expected}, got ${actual}`);
const lightness = (c: string) => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)).reduce((a, b) => a + b);
const toHex = (value: string) => { const [r, g, b] = value.match(/[\d.]+/g)!.map(Number); return '#' + [r, g, b].map(v => Math.round(v).toString(16).padStart(2, '0')).join(''); };
const color = async (target: Page, selector: string, prop = 'background-color') => toHex(await target.locator(selector).evaluate((el, p) => getComputedStyle(el).getPropertyValue(p), prop));
const luminance = (hex: string) => { const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const ratio = (a: string, b: string) => { const [x, y] = [luminance(a), luminance(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

try {
  const fixture = await context.newPage();
  fixture.on('pageerror', e => errors.push(e.message));
  await fixture.goto(site.url);
  const before = {body: await color(fixture, 'body'), btn: await color(fixture, '#btn'), cdn: await color(fixture, '#cdn', 'color')};
  assert.equal(before.body, '#ffffff');
  assert.equal(before.cdn, '#16a34a');
  await fixture.screenshot({path: `${out}/before.png`});

  let popup = await context.newPage();
  popup.on('pageerror', e => errors.push(e.message));
  await popup.goto(`chrome-extension://${id}/popup.html`);
  const tabId = await popup.evaluate(async url => (await (globalThis as any).chrome.tabs.query({})).find((t: any) => t.url?.startsWith(url)).id, site.url);
  const open = async () => { if (popup.isClosed()) { popup = await context.newPage(); popup.on('pageerror', e => errors.push(e.message)); } await popup.goto(`chrome-extension://${id}/popup.html?tab=${tabId}`); await popup.locator('main[data-ready]').waitFor(); };
  await open();
  assert(await popup.getByRole('button', {name: 'Restore original colors'}).isVisible(), 'Opening the popup applies the palette');

  await popup.getByRole('button', {name: 'After hours'}).click();
  await fixture.waitForFunction(bg => getComputedStyle(document.body).backgroundColor !== 'rgb(255, 255, 255)', null);
  await fixture.waitForTimeout(200);

  // Variable-driven and HSL-triplet colors, neutrals and the main brand color.
  near(await color(fixture, 'body'), palette.background, 'Page background');
  const onPicture = await color(fixture, '#onpicture', 'color');
  assert(ratio(onPicture, '#f5f5f7') >= 4.5, `Text on a picture is readable on the picture: ${onPicture}`);
  assert.equal(await color(fixture, '#onphoto', 'color'), '#ffffff', 'Text on a background photo keeps its color');
  assert.match(await fixture.locator('#scrim').evaluate(el => getComputedStyle(el).backgroundImage), /rgb\(0, 0, 0\)/, 'A dark layer over a video stays dark');
  assert.equal(await color(fixture, '#onvideo', 'color'), '#ffffff', 'Text on a video keeps its color');
  assert(ratio(await color(fixture, '#iconlink', 'color'), await color(fixture, 'body')) >= 4.5, 'A link with a background icon is readable on the page');
  near(await color(fixture, 'h1', 'color'), palette.text, 'Body text');
  near(await color(fixture, '#btn'), palette.primary, 'Brand button uses primary');
  assert.notEqual(await color(fixture, '#header'), '#27272a', 'Inline header background is remapped');
  const card = await color(fixture, '#card');
  assert(distance(card, palette.background) > 4 && distance(card, palette.background) < 60, `Card stays a subtle step from the background: ${card}`);
  // Another hue family keeps its light tint behind darker text.
  const tag = await color(fixture, '#tag');
  assert(lightness(tag) > lightness(await color(fixture, '#tag', 'color')) && distance(tag, palette.background) > 60, `Light red tint stays a light tint: ${tag}`);
  // Cross-origin sheet is rewritten; text stays readable on its surface.
  const cdnColor = await color(fixture, '#cdn', 'color'), cdnBg = await color(fixture, '#cdn');
  assert.notEqual(cdnColor, before.cdn, 'Cross-origin sheet colors change');
  assert(ratio(cdnColor, cdnBg) >= 4.5, `CDN text contrast ${ratio(cdnColor, cdnBg).toFixed(2)}`);
  for (const selector of ['h1', '#card', '#btn', '#header'])
    assert(ratio(await color(fixture, selector, 'color'), await fixture.locator(selector).evaluate(el => { for (let n: Element | null = el; n; n = n.parentElement) { const c = getComputedStyle(n).backgroundColor; if (!c.endsWith(', 0)') && c !== 'transparent') return c; } return 'rgb(255,255,255)'; }).then(toHex)) >= 4.5, `${selector} text is readable`);
  // Hover state from the stylesheet follows the palette, darker than the base.
  await fixture.hover('#btn');
  const hover = await color(fixture, '#btn');
  assert(distance(hover, '#1d4ed8') > 40 && lightness(hover) < lightness(palette.primary), `Hover is a darker primary: ${hover}`);
  await fixture.mouse.move(1, 1);
  // Content added later, including a new style element.
  await fixture.locator('#late2').waitFor();
  await fixture.waitForTimeout(400);
  near(await color(fixture, '#late'), palette.primary, 'Late element');
  near(await color(fixture, '#late2'), palette.primary, 'Late style element');
  // A rule inserted into an existing sheet is rewritten, so its hover state follows too.
  near(await color(fixture, '#late3'), palette.primary, 'Inserted rule');
  await fixture.hover('#late3');
  const insertedHover = await color(fixture, '#late3');
  assert(distance(insertedHover, '#1d4ed8') > 40 && lightness(insertedHover) < lightness(palette.primary), `Inserted hover rule is a darker primary: ${insertedHover}`);
  await fixture.mouse.move(1, 1);

  // Shadow DOM: the component's own styles and hover state.
  const inner = fixture.locator('x-card .inner');
  near(toHex(await inner.evaluate(el => getComputedStyle(el).backgroundColor)), palette.primary, 'Shadow root content');
  await inner.hover();
  assert(lightness(toHex(await inner.evaluate(el => getComputedStyle(el).backgroundColor))) < lightness(palette.primary), 'Shadow root hover is a darker primary');
  await fixture.mouse.move(1, 1);

  // A sheet that blocks cross-origin reads: gradients and shadows are still overridden per element.
  const grad = await fixture.locator('#grad').evaluate(el => [getComputedStyle(el).backgroundImage, getComputedStyle(el).boxShadow]);
  assert(!grad[0].includes('rgb(37, 99, 235)') && !grad[0].includes('rgb(29, 78, 216)'), `Gradient colors change: ${grad[0]}`);
  assert(!grad[1].includes('rgb(147, 197, 253)'), `Shadow color changes: ${grad[1]}`);
  await popup.getByText('Some colors come from another site and may not change.').waitFor();
  assert(await popup.getByRole('button', {name: `Allow changing colors from ${new URL(blockedURL).host}`}).isVisible());

  // Round 2: SVG data URLs, light-dark(), registered properties, closed shadow roots,
  // the browser bar color and elements past the first batch.
  const icon = await fixture.locator('#icon').evaluate(el => getComputedStyle(el).backgroundImage);
  assert(!icon.includes('2563eb') && icon.includes(encodeURIComponent(palette.primary)), `SVG icon is recolored: ${icon.slice(0, 160)}`);
  near(await color(fixture, '#ld'), palette.background, 'light-dark() keeps the light branch under a forced dark scheme');
  near(await color(fixture, '#ld', 'color'), palette.text, 'light-dark() text');
  near(await color(fixture, '#prop'), palette.primary, 'Registered property initial value');
  // elementFromPoint on a closed root returns its host, so read the pixel instead.
  const closedBox = (await fixture.locator('x-closed').boundingBox())!;
  const pixel = await fixture.screenshot({clip: {x: closedBox.x + 2, y: closedBox.y + 2, width: 1, height: 1}});
  near(await fixture.evaluate(async png => { const img = new Image(); img.src = 'data:image/png;base64,' + png; await img.decode(); const c = Object.assign(document.createElement('canvas'), {width: 1, height: 1}).getContext('2d')!; c.drawImage(img, 0, 0); const [r, g, b] = c.getImageData(0, 0, 1, 1).data; return '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join(''); }, pixel.toString('base64')), palette.primary, 'Closed shadow root content', 6);
  near(await fixture.locator('meta[name="theme-color"]').getAttribute('content') as string, palette.primary, 'Theme color');
  await fixture.waitForFunction(() => getComputedStyle(document.getElementById('far')!).backgroundColor !== 'rgb(37, 99, 235)', null, {timeout: 5000});
  near(await color(fixture, '#far'), palette.primary, 'Element past the first batch');

  // Defaults the site leaves to the browser follow a dark palette.
  assert.equal(await fixture.evaluate(() => getComputedStyle(document.documentElement).colorScheme), 'dark', 'Native controls and scrollbars use dark styling');
  near(toHex(await fixture.locator('#check').evaluate(el => getComputedStyle(el).accentColor)), palette.primary, 'Checkbox accent color');
  assert(distance(await color(fixture, '#select'), '#ffffff') > 100, 'Select field follows the palette');
  near(toHex(await fixture.locator('#selectable').evaluate(el => getComputedStyle(el, '::selection').backgroundColor)), palette.primary, 'Selection color');

  // Same-site frames are recolored; cross-site frames are left alone without errors.
  near(toHex(await fixture.frameLocator('#same').locator('#fbtn').evaluate(el => getComputedStyle(el).backgroundColor)), palette.primary, 'Same-site frame');
  assert.equal(await fixture.frameLocator('#cross').locator('#fbtn').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(37, 99, 235)', 'Cross-site frame is untouched');
  // A frame added after the palette was applied is recolored when it loads.
  await fixture.frameLocator('#lateframe').locator('#fbtn').waitFor();
  await fixture.waitForFunction(() => {
    const doc = (document.getElementById('lateframe') as HTMLIFrameElement).contentDocument;
    return doc && getComputedStyle(doc.getElementById('fbtn')!).backgroundColor !== 'rgb(37, 99, 235)';
  }, null, {timeout: 5000});
  near(toHex(await fixture.frameLocator('#lateframe').locator('#fbtn').evaluate(el => getComputedStyle(el).backgroundColor)), palette.primary, 'Frame added later');

  // Inline colors a script sets later are recolored; other inline changes leave the recoloring alone.
  await fixture.evaluate(() => { const el = document.getElementById('dynamic')!; el.style.background = '#2563eb'; el.style.color = '#fff'; });
  await fixture.waitForTimeout(500);
  near(await color(fixture, '#dynamic'), palette.primary, 'Inline color set by a script');
  const header = await color(fixture, '#header');
  await fixture.evaluate(() => { document.getElementById('header')!.style.letterSpacing = '0px'; });
  await fixture.waitForTimeout(500);
  assert.equal(await color(fixture, '#header'), header, 'A non-color inline change keeps the recolored header');
  await fixture.evaluate(() => { document.getElementById('header')!.style.removeProperty('letter-spacing'); });
  await fixture.screenshot({path: `${out}/after.png`});

  // Editing a hex value applies it.
  await popup.getByLabel('Primary', {exact: true}).fill('#7c3aed');
  await popup.getByLabel('Primary', {exact: true}).press('Enter');
  await fixture.waitForTimeout(300);
  near(await color(fixture, '#btn'), '#7c3aed', 'Edited primary');
  await popup.getByRole('button', {name: 'After hours'}).click();
  await fixture.waitForTimeout(300);

  // Export includes the palette and the changed variables.
  await popup.getByRole('button', {name: 'Copy CSS'}).click();
  await popup.getByRole('button', {name: 'Copied'}).waitFor();
  const css = await popup.evaluate(() => navigator.clipboard.readText());
  assert.match(css, /--color-primary: #cda37b/);
  assert.match(css, /--brand: #cda37b/);
  assert.match(css, /--surface: /);

  // Picking the button as Accent moves the blue family to accent.
  await popup.getByRole('button', {name: 'Pick an element for Accent'}).click();
  await popup.waitForEvent('close');
  await fixture.bringToFront();
  await fixture.locator('div[data-hexmix-ui]').first().waitFor({state: 'attached'});
  await fixture.click('#btn');
  await fixture.waitForTimeout(300);
  await fixture.mouse.move(1, 1);
  near(await color(fixture, '#btn'), palette.accent, 'Picked button uses accent');
  near(await color(fixture, '#late'), palette.accent, 'Same color elsewhere follows the pick');
  assert.equal(await fixture.locator('div[data-hexmix-ui]').count(), 0, 'Picker UI is removed');
  await fixture.screenshot({path: `${out}/picked.png`});

  // Picks persist for the site; reopening keeps them, clearing removes them.
  await open();
  near(await color(fixture, '#btn'), palette.accent, 'Pick survives reopening');
  await popup.setViewportSize({width: 288, height: 300});
  await audit(popup, 'with-picks');
  await popup.getByRole('button', {name: 'Clear picked elements'}).click();
  await fixture.waitForTimeout(300);
  near(await color(fixture, '#btn'), palette.primary, 'Clearing picks');

  // The site switching its own theme starts over from the new theme.
  await fixture.evaluate(() => document.documentElement.classList.add('dark'));
  await fixture.waitForTimeout(700);
  near(await color(fixture, 'body'), palette.background, 'Page background after the site switches to dark', 6);
  near(await color(fixture, 'h1', 'color'), palette.text, 'Text after the site switches to dark', 6);
  await fixture.evaluate(() => document.documentElement.classList.remove('dark'));
  await fixture.waitForTimeout(700);
  near(await color(fixture, 'body'), palette.background, 'Page background after switching back', 6);

  // Reset restores the original page.
  await popup.getByRole('button', {name: 'Restore original colors'}).click();
  await popup.getByRole('button', {name: 'Apply palette'}).waitFor();
  assert.equal(await color(fixture, 'body'), before.body);
  assert.equal(await color(fixture, '#btn'), before.btn);
  assert.equal(await color(fixture, '#cdn', 'color'), before.cdn);
  assert.equal(await fixture.locator('[data-hexmix-sheet]').count(), 0, 'Fetched sheet copy is removed');
  assert.equal(await fixture.locator('#header').getAttribute('style'), 'background:#27272a;color:#fafafa;padding:16px');
  assert.equal(await fixture.evaluate(() => getComputedStyle(document.documentElement).colorScheme), 'normal', 'Color scheme is restored');
  assert.equal(await fixture.locator('x-card .inner').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(37, 99, 235)', 'Shadow root is restored');
  assert.equal(await fixture.locator('meta[name="theme-color"]').getAttribute('content'), '#2563eb', 'Theme color is restored');
  assert.equal(await fixture.locator('meta[name="theme-color"]').count(), 1);
  assert.equal(await fixture.frameLocator('#same').locator('#fbtn').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(37, 99, 235)', 'Frame is restored');
  assert.equal(await fixture.frameLocator('#lateframe').locator('#fbtn').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(37, 99, 235)', 'Frame added later is restored');
  assert.equal(await fixture.locator('#dynamic').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(37, 99, 235)', 'Restoring keeps the color the script set');

  // Pages Chrome blocks show a plain message.
  const blocked = await context.newPage();
  await blocked.goto('chrome://version');
  const blockedId = await popup.evaluate(async () => Math.max(...(await (globalThis as any).chrome.tabs.query({})).map((t: any) => t.id)));
  await popup.goto(`chrome-extension://${id}/popup.html?tab=${blockedId}`);
  await popup.getByText('Chrome doesn’t allow extensions on this page.').waitFor();
  await audit(popup, 'blocked');

  assert.deepEqual(errors, []);
  await context.close();

  // With access to the blocking site, its sheet is fetched by the extension and rewritten,
  // so hover rules there follow the palette and the popup shows no notice.
  const allowed = await launch(['http://127.0.0.1/*', 'http://localhost/*', 'http://blocked.localhost/*']);
  const page2 = await allowed.context.newPage();
  page2.on('pageerror', e => errors.push(e.message));
  await page2.goto(site.url);
  const popup2 = await allowed.context.newPage();
  await popup2.goto(`chrome-extension://${allowed.id}/popup.html`);
  const tab2 = await popup2.evaluate(async url => (await (globalThis as any).chrome.tabs.query({})).find((t: any) => t.url?.startsWith(url)).id, site.url);
  await popup2.goto(`chrome-extension://${allowed.id}/popup.html?tab=${tab2}`);
  await popup2.locator('main[data-ready]').waitFor();
  await popup2.getByRole('button', {name: 'After hours'}).click();
  await page2.waitForTimeout(400);
  assert.equal(await popup2.locator('.notice').count(), 0, 'No blocked-styles notice');
  assert.equal(await page2.locator('[data-hexmix-sheet]').count(), 2, 'Both cross-origin sheets are fetched');
  assert(!(await page2.locator('#grad').getAttribute('style')), 'Fetched sheet needs no inline overrides');
  assert(!(await page2.locator('#grad').evaluate(el => getComputedStyle(el).backgroundImage)).includes('rgb(37, 99, 235)'), 'Fetched gradient is rewritten');
  // With access, the cross-site frame is recolored too.
  near(toHex(await page2.frameLocator('#cross').locator('#fbtn').evaluate(el => getComputedStyle(el).backgroundColor)), palette.primary, 'Cross-site frame with access');

  // Keeping the palette on the site recolors it on every load without opening the popup.
  await popup2.getByRole('button', {name: `Keep this palette on ${new URL(site.url).host}`}).click();
  await popup2.getByRole('button', {name: `Stop keeping this palette on ${new URL(site.url).host}`}).waitFor();
  await page2.reload();
  await page2.waitForFunction(() => getComputedStyle(document.body).backgroundColor !== 'rgb(255, 255, 255)', null, {timeout: 10000});
  near(await color(page2, 'body'), palette.background, 'Kept palette after reload');
  await popup2.goto(`chrome-extension://${allowed.id}/popup.html?tab=${tab2}`);
  await popup2.getByRole('button', {name: `Stop keeping this palette on ${new URL(site.url).host}`}).click();
  await popup2.getByRole('button', {name: `Keep this palette on ${new URL(site.url).host}`}).waitFor();
  await page2.reload();
  await page2.waitForTimeout(1500);
  assert.equal(await color(page2, 'body'), '#ffffff', 'Original colors after unkeeping');
  await allowed.context.close();

  assert.deepEqual(errors, []);
  console.log(`Extension check passed. Screenshots: ${out}/`);
} finally {
  await context.close().catch(() => {});
  servers.forEach(s => s.close());
}
