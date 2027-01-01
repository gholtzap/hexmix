// Scores the extension's recoloring on saved pages. Record them first with record-score-pages.mts.
//   node scripts/score-recolor.mts <label> [--held] [--shots] [--engine=file] [--runs=n] [--against=label] [name ...]
// Writes artifacts/score/<label>/results.json, which is the same, byte for byte, for the same build.
import {access, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import {encode} from './lib/png.mts';
import {scorePage, type Score} from './lib/recolor-score.mts';
import {installTools, watchWork} from './lib/score-page-tools.mts';
import {pagesDir, serve, viewport} from './lib/score-pages.mts';
import {held, sites} from './lib/score-sites.mts';

const flags = process.argv.slice(2).filter((a) => a.startsWith('--')), [label = 'candidate', ...only] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const flag = (name: string) => flags.find((f) => f.startsWith(`--${name}=`))?.split('=')[1];
const engine = await readFile(flag('engine') ?? 'extension/dist/recolor.js', 'utf8'), runs = Number(flag('runs') ?? 1), out = `artifacts/score/${label}`;
await mkdir(out, {recursive: true});
const unknown = only.filter((name) => !(name in sites) && !(name in held));
if (unknown.length) throw new Error(`No such site: ${unknown.join(', ')}`);
const wanted = Object.keys(flags.includes('--held') ? held : sites).filter((name) => !only.length || only.includes(name)), names: string[] = [];
for (const name of wanted) if (await access(`${pagesDir}/${name}.json`).then(() => true, () => false)) names.push(name);

// The CPU draws everything, in one color space, so a screenshot doesn't depend on the computer's screen or graphics.
const launch = () => chromium.launch({args: ['--disable-gpu', '--force-color-profile=srgb', '--disable-lcd-text', '--font-render-hinting=none', '--disable-partial-raster', '--disable-skia-runtime-opts', '--disable-checker-imaging', '--disable-threaded-animation', '--disable-threaded-scrolling', '--disable-image-animation-resync', '--run-all-compositor-stages-before-draw', '--blink-settings=imageAnimationPolicy=2']});

async function run(name: string, shots: boolean): Promise<Score> {
  const browser = await launch();
  try {
    const context = await browser.newContext({viewport, bypassCSP: true, reducedMotion: 'reduce', locale: 'en-US', timezoneId: 'UTC', deviceScaleFactor: 1});
    const served = await serve(context, name), page = await context.newPage(), errors: string[] = [];
    await page.addInitScript(watchWork);
    await page.clock.install({time: new Date('2026-01-01T12:00:00Z')});
    await page.addInitScript(() => { let seed = 1; Math.random = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; }; });
    await page.goto(served.url, {waitUntil: 'load', timeout: 60_000});
    await page.clock.pauseAt(new Date('2026-01-01T12:10:00Z'));
    /** Lets time pass on the page, a little at a time, until nothing changes it any more. */
    const settle = () => page.evaluate(() => window.__real.settle());
    /** Pictures load, and are recolored, as they come near the screen. */
    const scroll = async () => {
      const height = Math.min(5600, await page.evaluate(() => document.documentElement.scrollHeight));
      for (let y = 0; y < height; y += 700) await page.evaluate(async (top) => { scrollTo({top, behavior: 'instant'}); await window.__real.pass(100); }, y);
      await page.evaluate(() => scrollTo({top: 0, behavior: 'instant'}));
      await settle();
    };
    // Every picture is there from the start, as whether a lazy one arrives before Hexmix looks at it is down to chance.
    await page.evaluate(() => { for (const img of document.querySelectorAll<HTMLImageElement>('img[loading=lazy]')) img.loading = 'eager'; });
    // So is every font, as text changes size when its own replaces the first one shown.
    await page.evaluate(() => Promise.allSettled([...document.fonts].map((font) => font.load())).then(() => undefined));
    await scroll();
    await page.evaluate(`window.__name ??= (f) => f; window.__score = (${installTools})()`);
    page.on('pageerror', (error) => errors.push(error.message));
    const call = (name: string, ...args: unknown[]) => page.evaluate(([name, args]) => { void window.__hexmix![name as string](...(args as unknown[])); }, [name, args] as const);
    await page.evaluate(engine);
    const {score, shots: pictures} = await scorePage(page, await context.newCDPSession(page), {
      apply: async (palette) => { await call('apply', palette, {}); await settle(); await scroll(); },
      reset: async () => { await call('reset'); await settle(); },
    }, errors);
    if (shots) for (const [shot, bitmap] of Object.entries(pictures)) await writeFile(`${out}/${name}-${shot}.png`, encode(bitmap));
    return score;
  } finally { await browser.close(); }
}

type Results = Record<string, Score | {error: string}>;
const before = flag('against') ? JSON.parse(await readFile(`artifacts/score/${flag('against')}/results.json`, 'utf8')) as Results : null;
const results: Results = {}, unsteady: string[] = [], waiting = [...names];
await Promise.all(Array.from({length: Number(process.env.WORKERS ?? 3)}, async () => {
  for (let name = waiting.shift(); name; name = waiting.shift()) {
    try {
      const all: Score[] = [];
      for (let i = 0; i < runs; i++) all.push(await run(name, flags.includes('--shots') && !i));
      await rm(`${out}/${name}-runs.json`, {force: true});
      if (new Set(all.map((score) => JSON.stringify(score))).size > 1) { unsteady.push(name); await writeFile(`${out}/${name}-runs.json`, JSON.stringify(all, null, 1)); }
      const s = all[0], earlier = before?.[name];
      if (earlier && !('error' in earlier)) s.pass.work = s.work.elements + s.work.writes <= earlier.work.elements + earlier.work.writes;
      results[name] = s;
      console.log(name.padEnd(14), Object.values(s.pass).every(Boolean) ? 'CLEAN' : '     ', `missed ${String(s.missed).padStart(7)}  unreadable ${String(s.unreadable).padStart(3)}  lost ${String(s.lost).padStart(3)}  off ${s.offPalette.toFixed(4)}  moved ${s.damage.moved} errors ${s.damage.errors} unrestored ${s.damage.unrestored}  work ${s.work.elements}/${s.work.writes}  excluded ${(s.excluded * 100).toFixed(0)}%`);
    } catch (error) { results[name] = {error: String(error).split('\n')[0]}; console.log(name, 'FAILED', String(error).split('\n')[0]); }
  }
}));
const sorted = Object.fromEntries(Object.entries(results).sort(([a], [b]) => (a < b ? -1 : 1))), steady = Object.entries(sorted).filter((entry): entry is [string, Score] => !('error' in entry[1]) && !unsteady.includes(entry[0])), scores = steady.map(([, s]) => s);
await writeFile(`${out}/results.json`, JSON.stringify(sorted, null, 1));
const total = (of: (s: Score) => number) => scores.reduce((sum, s) => sum + of(s), 0);
console.log(`\n${scores.filter((s) => Object.values(s.pass).every(Boolean)).length}/${names.length} clean.`, ...Object.keys(scores[0]?.pass ?? {}).map((key) => `${key} ${scores.filter((s) => s.pass[key]).length}`),
  `| missed ${total((s) => s.missed)} unreadable ${total((s) => s.unreadable)} lost ${total((s) => s.lost)} moved ${total((s) => s.damage.moved)} unrestored ${total((s) => s.damage.unrestored)} work ${total((s) => s.work.elements)}/${total((s) => s.work.writes)}`);
// What changed on each site since the earlier build. Fewer is better for all of them.
if (before) {
  const counts = (s: Score): Record<string, number> => ({missed: s.missed, unreadable: s.unreadable, lost: s.lost, off: s.offPalette, moved: s.damage.moved, errors: s.damage.errors, unrestored: s.damage.unrestored});
  const lines = {better: [] as string[], worse: [] as string[]};
  for (const [name, s] of steady) {
    const earlier = before[name];
    if (!earlier || 'error' in earlier) continue;
    const was = counts(earlier), now = counts(s);
    for (const key of Object.keys(now)) if (now[key] !== was[key]) lines[now[key] < was[key] ? 'better' : 'worse'].push(`${name} ${key} ${was[key]} -> ${now[key]}`);
  }
  for (const [kind, found] of Object.entries(lines)) console.log(`\n${kind} (${found.length})${found.map((line) => `\n  ${line}`).join('')}`);
}
const failed = Object.keys(sorted).filter((name) => 'error' in sorted[name]);
if (failed.length) { console.log(`FAILED: ${failed.join(', ')}`); process.exitCode = 1; }
if (runs > 1) console.log(unsteady.length ? `NOT THE SAME EVERY RUN: ${unsteady.join(', ')}` : `The same in all ${runs} runs.`);
