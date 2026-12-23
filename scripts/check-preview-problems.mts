// Checks sample-site addresses that once showed a broken or endless preview: pages that don't exist,
// the Tervix status page and its first integration, at mobile and desktop sizes.
// Run with a served build: APP_URL=http://127.0.0.1:3000 npm run test:preview-problems
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {chromium} from 'playwright';

const base = process.env.APP_URL ?? 'http://127.0.0.1:3000', out = 'artifacts/preview-problems';
await mkdir(out, {recursive: true});
const browser = await chromium.launch();
try {
  for (const width of [390, 1440]) {
    const page = await browser.newPage({viewport: {width, height: 900}});
    const failed: string[] = [];
    page.on('response', response => { if (response.status() >= 400) failed.push(response.url()); });
    const ready = () => page.locator('iframe[data-preview-ready="true"]').waitFor({timeout: 15000});

    for (const [slug, name] of [['avenlo', 'Avenlo'], ['tervix', 'Tervix'], ['orvian', 'Orvian'], ['nuvexa', 'Nuvexa']]) {
      await page.goto(`${base}/${slug}/no-such-page`);
      await page.getByText('This page doesn’t exist.').waitFor({timeout: 15000});
      assert.equal(await page.getByText('Loading preview').count(), 0);
      if (slug === 'avenlo') await page.screenshot({path: `${out}/${width}-missing.png`});
      await page.getByRole('link', {name: `Open the ${name} homepage`}).click();
      await page.waitForURL(url => url.pathname === `/${slug}`);
      await ready();
      assert.equal(await page.getByText('This page doesn’t exist.').count(), 0);
    }

    failed.length = 0;
    await page.goto(`${base}/tervix/status`);
    await ready();
    const frame = page.frameLocator('iframe');
    assert.equal(await frame.locator('.brand-mark').evaluate(el => getComputedStyle(el).display), 'block', 'The status page has its styles');
    await frame.getByRole('button', {name: 'Get updates'}).click();
    await frame.getByRole('dialog').waitFor();
    await page.screenshot({path: `${out}/${width}-status.png`});
    await page.goto(`${base}/tervix/integrations/tool-001`);
    await ready();
    assert((await frame.locator('body').innerText()).length > 200, 'The first integration has content');
    await page.screenshot({path: `${out}/${width}-integration.png`});
    assert.deepEqual(failed, []);
    await page.close();
  }
  console.log('Missing pages, the status page and the first integration pass at both sizes.');
} finally { await browser.close(); }
