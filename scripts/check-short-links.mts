import assert from 'node:assert/strict';
import { chromium, type Page } from 'playwright';
import { parseState, stateParameter } from '../browser/public/share-state.ts';
import { clickToolbarAction, openSiteSwitcher } from './lib/studio-toolbar.mts';

// Links stay short, open what was linked, and older links keep opening.
const base = process.env.APP_URL ?? 'http://127.0.0.1:3300';
const browser = await chromium.launch();
const errors: string[] = [];
const address = (page: Page) => page.url().slice(base.length);
const faq = (page: Page, id: string) => page.frameLocator('iframe[data-preview-ready=true]').locator(id);
async function ready(page: Page, path: string) {
  await page.waitForURL(url => url.pathname === path);
  await page.locator('iframe[data-preview-ready=true]').first().waitFor();
}
async function open(path: string, width: number) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  page.setDefaultTimeout(45_000);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(base + path); await ready(page, new URL(path, base).pathname);
  return page;
}
const expanded = (page: Page, id: string) => page.waitForFunction(id => document.querySelector('iframe')?.contentDocument?.querySelector(id)?.getAttribute('aria-expanded') === 'true', id);
const linked = (page: Page, text: string) => page.waitForFunction(text => location.search.includes(text), text);
const switchTo = async (page: Page, name: string, path: string) => { await openSiteSwitcher(page); await page.getByRole('menuitem', { name, exact: true }).click(); await ready(page, path); };

try {
  for (const width of [390, 1440]) {
    for (const path of ['/avenlo', '/dashboards/infra-dashboard', '/dashboards/ai-chatbot']) {
      const page = await open(path, width);
      await page.waitForTimeout(500);
      assert.equal(address(page), path, 'A page as it opens has a bare address');
      await page.context().close();
    }

    const page = await open('/avenlo', width);
    await clickToolbarAction(page, 'Shuffle palette'); await clickToolbarAction(page, 'Shuffle palette');
    await linked(page, 'colors=');
    assert(address(page).length < 60, address(page));
    await page.reload(); await ready(page, '/avenlo');
    const second = new URL(page.url()).searchParams.get('colors');
    await clickToolbarAction(page, 'Undo palette');
    await page.waitForFunction(second => new URLSearchParams(location.search).get('colors') !== second, second);

    await faq(page, '#hfaq-q-2').click(); await linked(page, 's=.');
    const link = address(page);
    assert(link.length < 220, link);
    const views = parseState(stateParameter(new URL(page.url()))).views;
    assert.deepEqual(Object.keys(views), ['/avenlo|Page preview'], 'Only the open question is in the link');
    const recipient = await open(link, width);
    await expanded(recipient, '#hfaq-q-2');
    await recipient.waitForTimeout(600);
    assert.equal(new URL(recipient.url()).searchParams.get('colors'), new URL(page.url()).searchParams.get('colors'));
    assert(Math.abs(address(recipient).length - link.length) <= 12, `Opening a link must not make it longer: ${address(recipient)}`);
    await recipient.context().close();

    await switchTo(page, 'Orvian', '/orvian');
    assert(!address(page).includes('s=.'), 'A link holds one page');
    await switchTo(page, 'Avenlo', '/avenlo');
    await expanded(page, '#hfaq-q-2');
    await page.goBack(); await ready(page, '/orvian');
    await page.goBack(); await ready(page, '/avenlo');
    await expanded(page, '#hfaq-q-2');
    await page.context().close();

    // The page moves this carousel by itself as it opens. A scroll just before a click still counts.
    const stories = await open('/nuvexa', width);
    await stories.waitForTimeout(1500);
    assert.equal(address(stories), '/nuvexa', 'Movement that a page starts itself stays out of its link');
    await faq(stories, '[data-framer-name="Carousel Arrows"] button[aria-label="Next"]').click();
    await linked(stories, 's=.');
    await stories.waitForTimeout(1200);
    const { scroll } = parseState(stateParameter(new URL(stories.url()))).views['/nuvexa|Page preview']['document.view'] as { scroll: Record<string, { top: number; left: number }> };
    assert(scroll.document?.top > 0, 'The link keeps how far down the page is');
    assert(scroll['#stories-carousel']?.left > 0, 'The link keeps the carousel position');
    await stories.context().close();

    // The form that links had before they were shortened.
    const old = { v: 1, views: { '/avenlo': { 'Studio.Studio.panel': 'saved' }, '/avenlo|Page preview': { 'document.view': { expanded: ['#hfaq-q-1'], collapsed: ['#hfaq-q-2'], tabs: [], details: [], dialogs: [], current: [], classes: {}, hidden: {}, scroll: {} } } } };
    const before = await open(`/avenlo?colors=0c0a09-ffffff-ff6467-fbf9f5-db4f51&heading=System&body=System&state=${Buffer.from(JSON.stringify(old)).toString('base64url')}`, width);
    await before.locator('.palette-panel').waitFor();
    await expanded(before, '#hfaq-q-1');
    await before.context().close();
    console.log('Passed', width);
  }
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
