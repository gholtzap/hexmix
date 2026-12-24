// Saves real pages, with their styles and pictures but without their scripts, for measure-extension.mts.
import {mkdir, writeFile} from 'node:fs/promises';
import {chromium} from 'playwright';
const out = 'artifacts/speed/sites';
await mkdir(out, {recursive: true});
const sites: Record<string, string> = Object.fromEntries((process.argv.slice(2).length ? process.argv.slice(2) : [
  'wikipedia=https://en.wikipedia.org/wiki/Color', 'github=https://github.com', 'stripe=https://stripe.com', 'mdn=https://developer.mozilla.org/en-US/',
  'bbc=https://www.bbc.com/news', 'python=https://www.python.org', 'hn=https://news.ycombinator.com', 'tailwind=https://tailwindcss.com', 'apple=https://www.apple.com',
]).map((s) => s.split(/=(.*)/s) as [string, string]));
const browser = await chromium.launch();
for (const [name, url] of Object.entries(sites)) {
  const context = await browser.newContext({viewport: {width: 1280, height: 900}, bypassCSP: true, recordHar: {path: `${out}/${name}.har`, content: 'embed', mode: 'minimal'}});
  const page = await context.newPage();
  try {
    await page.goto(url, {waitUntil: 'load', timeout: 45_000}).catch(() => {});
    await page.evaluate(async () => { for (let y = 0; y < Math.min(document.documentElement.scrollHeight, 12000); y += 700) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 100)); } scrollTo(0, 0); });
    await page.waitForTimeout(1500);
    const html = await page.evaluate(() => {
      // Rules a script inserted aren't in the markup; write them down.
      for (const s of Array.from(document.querySelectorAll('style'))) if (s.sheet && !s.textContent!.trim() && s.sheet.cssRules.length) s.textContent = Array.from(s.sheet.cssRules).map((r) => r.cssText).join('\n');
      const copy = document.documentElement.cloneNode(true) as HTMLElement;
      copy.querySelectorAll('script, noscript, iframe, link[rel=preload], link[rel=modulepreload], meta[http-equiv]').forEach((s) => s.remove());
      return '<!doctype html>' + copy.outerHTML;
    });
    await writeFile(`${out}/${name}.html`, html);
    await writeFile(`${out}/${name}.url`, page.url());
    console.log(name, await page.evaluate(() => document.querySelectorAll('*').length), html.length);
  } catch (error) { console.log(name, 'failed', String(error).slice(0, 100)); }
  await context.close();
}
await browser.close();
