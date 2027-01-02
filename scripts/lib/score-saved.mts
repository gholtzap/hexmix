import {chromium, type BrowserContext, type Page} from 'playwright';
import {forgiveDrift, scorePage, type Subject} from './recolor-score.mts';
import {installTools, watchWork} from './score-page-tools.mts';
import {serve, viewport, type Saved} from './score-pages.mts';
import {checkedPhotos} from './score-sites.mts';

// The CPU draws everything, in one color space, so a screenshot doesn't depend on the computer's screen or graphics.
const launch = () => chromium.launch({args: ['--disable-gpu', '--force-color-profile=srgb', '--disable-lcd-text', '--font-render-hinting=none', '--disable-partial-raster', '--disable-skia-runtime-opts', '--disable-checker-imaging', '--disable-threaded-animation', '--disable-threaded-scrolling', '--disable-image-animation-resync', '--run-all-compositor-stages-before-draw', '--blink-settings=imageAnimationPolicy=2']});

type Opened = {page: Page; settle: () => Promise<void>; scroll: () => Promise<void>};

/** Opens a page where time, chance and pictures are the same on every visit, and scores what `subject` does to it. */
export async function scoreOpened(serve: (context: BrowserContext) => Promise<string>, subject: (opened: Opened) => Promise<Subject>) {
  const browser = await launch();
  try {
    const context = await browser.newContext({viewport, bypassCSP: true, reducedMotion: 'reduce', locale: 'en-US', timezoneId: 'UTC', deviceScaleFactor: 1});
    const url = await serve(context), page = await context.newPage(), errors: string[] = [];
    await page.addInitScript(watchWork);
    await page.clock.install({time: new Date('2026-01-01T12:00:00Z')});
    await page.addInitScript(() => { let seed = 1; Math.random = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; }; });
    await page.goto(url, {waitUntil: 'load', timeout: 60_000});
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
    // A page's own script may still be on its way, like one that draws a scene.
    await page.waitForLoadState('networkidle', {timeout: 5000}).catch(() => {});
    await page.evaluate(`window.__name ??= (f) => f; window.__score = (${installTools})(${JSON.stringify(checkedPhotos)})`);
    page.on('pageerror', (error) => errors.push(error.message));
    return await scorePage(page, await context.newCDPSession(page), await subject({page, settle, scroll}), errors, async () => { await settle(); await scroll(); });
  } finally { await browser.close(); }
}

/**
 * Opens a saved page, recolors it with a build of the extension's engine, and scores it. To check the
 * score itself, `spoil` runs code on the page once Hexmix is done, before it can put the change right.
 */
export async function scoreSaved(saved: Saved, engine: string, spoil: {apply?: string; reset?: string} = {}) {
  const open = (engine: string | null, spoil: {apply?: string; reset?: string}) => scoreOpened(async (context) => (await serve(context, saved)).url, async ({page, settle, scroll}) => {
    const call = async (name: string, ...args: unknown[]) => { if (engine) await page.evaluate(([name, args]) => { void window.__hexmix![name as string](...(args as unknown[])); }, [name, args] as const); };
    if (engine) await page.evaluate(engine);
    return {
      apply: async (palette) => { await call('apply', palette, {}); await settle(); await scroll(); if (spoil.apply) await page.evaluate(spoil.apply); },
      reset: async () => { await call('reset'); await settle(); if (spoil.reset) await page.evaluate(spoil.reset); },
    };
  });
  const result = await open(engine, spoil);
  // Visited again without Hexmix only when something differs at the end, to see whether the page did that itself.
  if (result.score.damage.unrestored) forgiveDrift(result, (await open(null, {})).shots);
  return result;
}
