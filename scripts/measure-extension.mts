// Times the recoloring engine on saved pages and records everything it wrote, so two builds can be
// compared for both speed and output. Record pages first with record-speed-pages.mts.
//   node scripts/measure-extension.mts <label> [engine.js] [page ...]
// Compare artifacts/speed/<label>/*.txt with diff; they hold every style and rule the engine wrote.
import {mkdir, readdir, readFile, writeFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import {presets} from '../src/lib/palette-presets.ts';
import {quickPickPresets} from '../src/lib/palette.ts';
declare global { interface Window { __print: () => string; __hexmix?: Record<string, (...args: any[]) => unknown> } }

const [label = 'candidate', enginePath = 'extension/dist/recolor.js', ...only] = process.argv.slice(2);
// The first run records output; the rest measure CPU time.
const runs = Number(process.env.RUNS ?? 4);
const dir = 'artifacts/speed/sites', out = `artifacts/speed/${label}`;
await mkdir(out, {recursive: true});
const engine = await readFile(enginePath, 'utf8');
const dark = quickPickPresets.find((p) => p.id === 'after-hours')!.colors, light = presets[3].colors;
const drag = (i: number) => ({...light, primary: `#${(0x2060a0 + i * 0x030201).toString(16)}`});
const pages = (await readdir(dir)).filter((f) => f.endsWith('.html')).map((f) => f.slice(0, -5)).filter((f) => !only.length || only.includes(f));
const median = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)];
const table: Record<string, Record<string, number>> = {};
const browser = await chromium.launch();
for (const name of pages) {
  const html = await readFile(`${dir}/${name}.html`, 'utf8'), url = (await readFile(`${dir}/${name}.url`, 'utf8')).trim();
  const times: Record<string, number[]> = {};
  for (let run = 0; run < runs; run++) {
    const context = await browser.newContext({viewport: {width: 1280, height: 900}, bypassCSP: true, reducedMotion: 'reduce'});
    await context.routeFromHAR(`${dir}/${name}.har`, {notFound: 'abort'});
    await context.route((u) => u.href === url, (route) => route.request().isNavigationRequest() ? route.fulfill({contentType: 'text/html; charset=utf-8', body: html}) : route.fallback());
    const page = await context.newPage();
    await page.goto(url, {waitUntil: 'load'});
    await page.waitForTimeout(800);
    await page.addScriptTag({content: engine});
    await page.evaluate(() => {
      // Everything the engine can write: inline styles, rules, its own sheets and picture attributes.
      window.__print = () => {
        const lines: string[] = [];
        const tidy = (s: string) => s.replace(/blob:[^"')\s]+/g, 'blob');
        const walk = (root: Document | ShadowRoot) => {
          for (const sheet of [...Array.from(root.styleSheets), ...root.adoptedStyleSheets]) {
            try { for (const rule of Array.from(sheet.cssRules)) lines.push(tidy(rule.cssText)); } catch { lines.push('unreadable'); }
          }
          for (const el of Array.from(root.querySelectorAll('*'))) {
            const style = el.getAttribute('style');
            lines.push(`${el.localName} ${tidy(style ?? '')} ${tidy(el.getAttribute('href') ?? '')} ${el.getAttribute('data-hexmix-layer') ?? ''}`);
            if (el.shadowRoot) walk(el.shadowRoot);
          }
        };
        walk(document);
        return lines.join('\n');
      };
    });
    const prints: string[] = [];
    const cdp = await context.newCDPSession(page);
    await cdp.send('Performance.enable');
    // All main-thread work so far, in ms, including what runs after a step returns.
    const busy = async () => (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'TaskDuration')!.value * 1000;
    const step = async (key: string, fn: string, args: unknown[], settle = 1500) => {
      const before = await busy();
      const [ms, print] = await page.evaluate(async ([fn, args, recording]) => {
        void document.body.offsetHeight;
        const start = performance.now();
        await window.__hexmix![fn as string](...(args as unknown[]));
        // Includes the browser's own work to show the result.
        void document.body.offsetHeight;
        const ms = performance.now() - start;
        return [ms, recording ? window.__print() : ''] as const;
      }, [fn, args, !run] as const);
      (times[key] ??= []).push(ms);
      if (!run) prints.push(`== ${key}\n${print}`);
      await page.waitForTimeout(settle);
      if (settle && run) (times[`${key} cpu`] ??= []).push(await busy() - before);
      if (settle && !run) prints.push(`== ${key} settled\n${await page.evaluate(() => window.__print())}`);
    };
    await step('open', 'apply', [dark, {}]);
    await step('switch', 'apply', [light, {}]);
    for (let i = 0; i < 5; i++) await step('drag', 'follow', [drag(i)], 0);
    await step('again', 'apply', [dark, {}]);
    // Moving the pointer over the page's own links and buttons.
    const spots = await page.evaluate(() => Array.from(document.querySelectorAll('a[href], button')).map((el) => el.getBoundingClientRect()).filter((r) => r.width > 8 && r.height > 8 && r.top > 0 && r.bottom < innerHeight).slice(0, 12).map((r) => [r.left + r.width / 2, r.top + r.height / 2]));
    const before = await busy();
    for (const [x, y] of spots) { await page.mouse.move(x, y); await page.waitForTimeout(60); }
    (times['hover cpu'] ??= []).push(await busy() - before);
    await page.mouse.move(1, 899);
    await page.waitForTimeout(800);
    prints.push(`== hover\n${await page.evaluate(() => window.__print())}`);
    // The page is still now; anything running is overhead.
    const still = await busy();
    await page.waitForTimeout(4000);
    (times['idle cpu/s'] ??= []).push((await busy() - still) / 4);
    await step('theme', 'rescan', []);
    await step('reset', 'reset', []);
    if (!run) { await writeFile(`${out}/${name}.txt`, prints.join('\n')); }
    await context.close();
  }
  table[name] = Object.fromEntries(Object.entries(times).map(([k, v]) => [k, Math.round(median(v) * 10) / 10]));
  }
const sum = (key: string) => pages.reduce((n, name) => n + table[name][key], 0);
for (const key of Object.keys(table[pages[0]])) console.log(key.padEnd(12), sum(key).toFixed(0).padStart(6), pages.map((n) => `${n} ${table[n][key]}`).join('  '));
await browser.close();
await writeFile(`${out}/times.json`, JSON.stringify(table, null, 2));
