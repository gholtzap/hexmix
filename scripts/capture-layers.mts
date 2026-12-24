// Splits a sample site into one layer per color for the home page. See src/lib/layer-scene.ts for how the layers are drawn.
// Run `npm run capture:layers` with the built app running at APP_URL (http://127.0.0.1:3000 by default).
// Each picture in public/layers/ holds two halves. Top: text, primary, secondary. Bottom: accent, text on primary, text on secondary.
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import sharp from 'sharp';
import { paletteQuery } from '../src/lib/palette.ts';

const base = process.env.APP_URL || 'http://127.0.0.1:3000', out = 'public/layers';
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chromium' });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, reducedMotion: 'reduce' });
  // Any mix of these five colors has one answer, so each pixel tells how much of each color it has.
  await page.goto(`${base}/avenlo?${paletteQuery({ text: '#000000', background: '#ffffff', primary: '#ff00ff', secondary: '#00ffff', accent: '#00ff00' })}`);
  await page.locator('[data-app-ready]').first().waitFor();
  await page.frameLocator('iframe').locator('html[data-contrast-ready="true"]').waitFor();
  await page.waitForTimeout(2500);
  await page.addStyleTag({ content: '.toolbar-anchor, .toolbar-reopen, .preview-site-switcher { visibility: hidden !important }' });
  const { data, info: { width: w, height: h } } = await sharp(await page.screenshot({ animations: 'disabled' })).removeAlpha().raw().toBuffer({ resolveWithObject: true });

  const shares = new Float32Array(w * h * 5); // text, background, primary, secondary, accent
  for (let i = 0; i < w * h; i++) {
    const [r, g, b] = [data[i * 3]! / 255, data[i * 3 + 1]! / 255, data[i * 3 + 2]! / 255];
    let text = 0, background = r + g - 1, primary = 1 - g, secondary = b - r, accent = 1 - b;
    if (Math.max(r, g, b) - Math.min(r, g, b) < 0.02) { background = (r + g + b) / 3; text = 1 - background; primary = secondary = accent = 0; }
    else if (background < 0 || secondary < 0 || accent < 0) {
      background = Math.min(r, g, b);
      primary = Math.min(r, b) - background;
      secondary = Math.min(g - background, b - background - primary);
      accent = Math.max(0, g - background - secondary);
      text = 1 - background - primary - secondary - accent;
    }
    const parts = [text, background, primary, secondary, accent].map(value => Math.max(0, value)), total = parts.reduce((sum, value) => sum + value, 0) || 1;
    shares.set(parts.map(value => value / total), i * 5);
  }

  // Text on a colored button is kept apart, so it can stay readable on any color.
  const reach = 16;
  const [backgrounds, primaries, secondaries] = [1, 2, 3].map(role => {
    const sums = new Float64Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) for (let x = 0, row = 0; x < w; x++) { row += shares[(y * w + x) * 5 + role]! > 0.85 ? 1 : 0; sums[(y + 1) * (w + 1) + x + 1] = sums[y * (w + 1) + x + 1]! + row; }
    return (x: number, y: number) => {
      const left = Math.max(0, x - reach), right = Math.min(w, x + reach + 1), top = Math.max(0, y - reach) * (w + 1), bottom = Math.min(h, y + reach + 1) * (w + 1);
      return sums[bottom + right]! - sums[top + right]! - sums[bottom + left]! + sums[top + left]!;
    };
  }) as [(x: number, y: number) => number, (x: number, y: number) => number, (x: number, y: number) => number];
  const layers = Buffer.alloc(w * h * 2 * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, [text, , primary, secondary, accent] = [...shares.subarray(i * 5, i * 5 + 5)].map(value => Math.round(value * 255)) as [number, number, number, number, number];
    let on = '';
    if (text > 7) {
      const plain = backgrounds(x, y), first = primaries(x, y), second = secondaries(x, y);
      if (first > 40 && first >= second && first > plain) on = 'primary';
      else if (second > 40 && second > plain) on = 'secondary';
    }
    layers.set([on ? 0 : text, primary, secondary], i * 3);
    layers.set([accent, on === 'primary' ? text : 0, on === 'secondary' ? text : 0], (w * h + i) * 3);
  }
  for (const { name, width, quality } of [{ name: 'wide', width: 2400, quality: 90 }, { name: 'narrow', width: 1400, quality: 88 }])
    await sharp(layers, { raw: { width: w, height: h * 2, channels: 3 } }).resize(width).webp({ quality, effort: 6, smartSubsample: true }).toFile(`${out}/avenlo-${name}.webp`);

  // The pictures shown when the browser can't draw the layers.
  for (const { name, file, viewport, left, top } of [{ name: 'wide', file: 'still', viewport: { width: 1440, height: 900 }, left: 630, top: 150 }, { name: 'narrow', file: 'still-narrow', viewport: { width: 390, height: 844 }, left: 0, top: 310 }]) {
    const still = await browser.newPage({ viewport, deviceScaleFactor: 2, reducedMotion: 'reduce' });
    await still.route(`**/layers/avenlo-${name}.webp`, route => route.fulfill({ path: `${out}/avenlo-${name}.webp` }));
    await still.goto(base);
    await still.locator('canvas[data-ready]').waitFor();
    await still.addStyleTag({ content: 'section:has(canvas) :is(header, h1, p, label, [data-actions], svg) { visibility: hidden !important }' });
    await still.waitForTimeout(500);
    await sharp(await still.screenshot({ clip: { x: left, y: top, width: viewport.width - left, height: viewport.height - top } })).webp({ quality: 82, effort: 6 }).toFile(`${out}/${file}.webp`);
  }
} finally { await browser.close(); }
