import assert from 'node:assert/strict';
import {chromium, type Page} from 'playwright';

const base = process.env.APP_URL ?? 'http://127.0.0.1:3000';
const browser = await chromium.launch();
const errors: string[] = [];
const panels = '[data-slot="popover-content"], .font-panel, [data-radix-menu-content]';

async function open(width: number, reducedMotion: 'reduce' | 'no-preference') {
  const phone = width < 500;
  const context = await browser.newContext({viewport: {width, height: 760}, hasTouch: phone, isMobile: phone, reducedMotion});
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${base}/avenlo`);
  await page.locator('iframe[data-preview-ready=true]').waitFor();
  return page;
}
const press = (page: Page, name: string) => page.getByRole('button', {name, exact: true}).first().click();
/** What moves in the editor's own panels, menus and dialog during the next moments. */
const watch = (page: Page) => page.evaluate(() => {
  const seen = new Set<string>();
  const until = performance.now() + 600;
  const look = () => {
    for (const animation of document.getAnimations()) {
      const target = (animation.effect as KeyframeEffect).target!;
      const panel = target.closest('[data-slot="popover-content"], [data-radix-menu-content], .font-panel, .role-map-key, .toast, dialog');
      if (panel === target) seen.add(`${target.getAttribute('data-slot') ?? target.className ?? ''}|${(animation as CSSAnimation).animationName ?? (animation as CSSTransition).transitionProperty ?? 'fade'}`);
    }
    if (performance.now() < until) requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
  (window as any).moved = () => [...seen];
});
const moved = async (page: Page) => { await page.waitForTimeout(650); return (await page.evaluate(() => (window as any).moved())) as string[]; };
const count = (page: Page) => page.locator(panels).count();

for (const width of [1280, 390]) {
  const page = await open(width, 'no-preference');
  await watch(page);
  await press(page, 'Primary color');
  await page.getByRole('dialog', {name: 'Primary color'}).waitFor();
  assert((await moved(page)).includes('popover-content|panel-grow'), `A color picker opens out of the toolbar at ${width}px`);

  // On phones an open picker covers the other colors.
  if (width > 500) {
    // The next color's picker is in the same place, so it doesn't open again, and the last one is gone.
    await page.evaluate(() => {
      const seen = ((window as any).faint = [] as number[]);
      const until = performance.now() + 400;
      const look = () => { seen.push(Math.max(0, ...[...document.querySelectorAll('[data-slot="popover-content"]')].map(el => Number(getComputedStyle(el).opacity)))); if (performance.now() < until) requestAnimationFrame(look); };
      requestAnimationFrame(look);
    });
    await press(page, 'Accent color');
    await page.getByRole('dialog', {name: 'Accent color'}).waitFor();
    await page.waitForTimeout(450);
    assert.equal(await page.evaluate(() => Math.min(...(window as any).faint)), 1, `A picker never fades while colors change at ${width}px`);
    assert.equal(await count(page), 1, `Only one picker is left after changing colors at ${width}px`);
  }

  await watch(page);
  await page.keyboard.press('Escape');
  assert((await moved(page)).includes('popover-content|fade'), `A picker leaves smoothly at ${width}px`);
  assert.equal(await count(page), 0, `Nothing is left of a closed picker at ${width}px`);

  await watch(page);
  await press(page, 'More tools');
  assert((await moved(page)).includes('dropdown-menu-content|panel-grow'), `A menu opens out of its button at ${width}px`);
  if (width < 500) {
    // Palettes cover the closing menu, so the two are never read through each other.
    await page.evaluate(() => {
      const seen = ((window as any).solid = [] as number[]);
      const until = performance.now() + 500;
      const look = () => { const panel = document.querySelector('[data-slot="popover-content"]'); if (panel) seen.push(Number(getComputedStyle(panel).opacity)); if (performance.now() < until) requestAnimationFrame(look); };
      requestAnimationFrame(look);
    });
    await page.getByRole('menuitem', {name: 'Palettes'}).first().click();
    await page.waitForTimeout(550);
    assert.equal(await page.evaluate(() => Math.min(...(window as any).solid)), 1, 'Palettes are solid over the closing menu');
    assert(await page.getByRole('dialog', {name: 'Palettes'}).isVisible(), 'Palettes stay open after the menu has left');
    await press(page, 'Close palettes');
    await page.waitForTimeout(250);
    assert.equal(await count(page), 0, 'Nothing is left of the menu and the palettes');
    await press(page, 'More tools');
  }
  await watch(page);
  await page.getByRole('menuitem', {name: /^Export/}).first().click();
  assert((await moved(page)).some(name => name.endsWith('|scale')), `The export dialog settles into place at ${width}px`);
  await press(page, 'Close export');
  await page.locator('dialog:has(> .export-dialog)').waitFor({state: 'hidden'});

  if (width > 500) {
    await press(page, 'Fonts');
    await page.waitForTimeout(300);
    await press(page, 'Fonts');
    const leaving = await page.evaluate(() => { const panel = document.querySelector<HTMLElement>('.font-panel'); return !panel || (panel.inert && panel.getAttribute('aria-hidden') === 'true'); });
    assert(leaving, 'A panel that is fading out is out of reach');
    await page.waitForTimeout(250);
    assert.equal(await count(page), 0, 'Nothing is left of the closed fonts');
  }
  await page.context().close();
}

const calm = await open(1280, 'reduce');
for (const name of ['Primary color', 'Accent color', 'Fonts', 'Palettes', 'Fonts', 'Fonts', 'Show color map', 'Hide color map', 'More tools']) {
  await watch(calm);
  await press(calm, name);
  assert.deepEqual(await moved(calm), [], `Reduced motion keeps ${name} still`);
}
assert.deepEqual(errors, []);
await browser.close();
console.log('Panels open from their buttons, replace each other without a flicker, leave nothing behind and keep still with reduced motion.');
