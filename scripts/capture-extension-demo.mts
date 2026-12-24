// Records the extension in use on a sample site for the homepage: one live take per size, at real speed.
// Run `npm run capture:extension-demo`, optionally with the app's URL (127.0.0.1:3000 by default). Needs ffmpeg.
// The videos and their first frames go to public/extension-demo/.
import {execFileSync} from 'node:child_process';
import {cp, mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import sharp from 'sharp';
import {chromium, type Locator} from 'playwright';

const app = process.argv[2] ?? 'http://127.0.0.1:3000';
const out = 'public/extension-demo';
await mkdir(out, {recursive: true});
const dir = await mkdtemp(join(tmpdir(), 'hexmix-demo-'));
await cp('extension', dir, {recursive: true});
const manifest = JSON.parse(await readFile('extension/manifest.json', 'utf8'));
await writeFile(join(dir, 'manifest.json'), JSON.stringify({...manifest, host_permissions: ['<all_urls>']}));
const sleep = (ms: number) => new Promise(done => setTimeout(done, ms));

for (const {name, width, height, scale} of [{name: 'wide', width: 1280, height: 800, scale: 1.25}, {name: 'narrow', width: 460, height: 576, scale: 1.5}]) {
  const context = await chromium.launchPersistentContext('', {channel: 'chromium', viewport: {width, height}, deviceScaleFactor: scale, locale: 'en-US', args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`]});
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const page = await context.newPage();
  await page.goto(`${app}/render/avenlo`, {waitUntil: 'load'});
  await page.evaluate(() => document.fonts.ready);
  await sleep(1500);
  const tabId = await worker.evaluate(async (url: string) => (await (globalThis as any).chrome.tabs.query({})).find((t: any) => t.url === url)?.id, page.url());
  const toggle = () => worker.evaluate((id: number) => (globalThis as any).chrome.storage.local.set({layout: 'strip'}).then(() => (globalThis as any).hexmixToggleDock(id)), tabId);
  const dock = page.locator('hexmix-dock');

  // A recording of the page has no pointer in it, so one is drawn where the mouse is.
  await page.evaluate(() => {
    const pointer = document.createElement('div');
    pointer.dataset.hexmixUi = '';
    pointer.popover = 'manual';
    pointer.style.cssText = 'all:initial;position:fixed;left:0;top:0;width:24px;height:32px;pointer-events:none;z-index:2147483647';
    pointer.innerHTML = '<svg width="24" height="32" viewBox="-2 -2 16 23"><path d="M0 0v16.6l3.9-3.7 2.6 5.9 2.6-1.1-2.5-5.8h5.3z" fill="#000" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/></svg>';
    const front = () => { document.documentElement.append(pointer); try { pointer.hidePopover(); } catch { /* not shown yet */ } pointer.showPopover(); };
    front();
    (window as any).pointerToFront = front;
    addEventListener('mousemove', event => { pointer.style.transform = `translate(${event.clientX - 3}px, ${event.clientY - 3}px)`; }, true);
  });
  let at = [width * 0.62, height * 0.55];
  await page.mouse.move(at[0], at[1]);
  /** Moves like a hand: a quick start and a long settle. */
  async function go(x: number, y: number, ms: number, ease = (u: number) => 1 - (1 - u) ** 3) {
    const from = at, start = performance.now();
    for (let u = 0; u < 1;) {
      u = Math.min(1, (performance.now() - start) / ms);
      at = [from[0] + (x - from[0]) * ease(u), from[1] + (y - from[1]) * ease(u)];
      await page.mouse.move(at[0], at[1]);
      await sleep(10);
    }
  }
  async function to(target: Locator, ms: number) { const box = (await target.boundingBox())!; await go(box.x + box.width / 2, box.y + box.height / 2 + 2, ms); }
  const button = (label: string | RegExp) => dock.getByRole('button', {name: label});
  const press = () => page.mouse.click(at[0], at[1], {delay: 60});

  const cdp = await context.newCDPSession(page);
  const frames: {time: number; data: string}[] = [];
  cdp.on('Page.screencastFrame', frame => { frames.push({time: frame.metadata.timestamp!, data: frame.data}); void cdp.send('Page.screencastFrameAck', {sessionId: frame.sessionId}).catch(() => {}); });
  await cdp.send('Page.startScreencast', {format: 'jpeg', quality: 92, maxWidth: width * scale, maxHeight: height * scale});
  await sleep(1100);
  await toggle();
  await dock.getByRole('toolbar', {name: 'Hexmix'}).waitFor();
  await page.evaluate(() => (window as any).pointerToFront());
  await sleep(900);
  await to(button(/^Shuffle/), 600);
  for (const pause of [1000, 900, 1000]) { await press(); await sleep(pause); }
  await to(button('Primary color'), 500);
  await press();
  await sleep(500);
  const hue = (await dock.getByRole('slider', {name: 'Hue'}).boundingBox())!;
  const slow = (u: number) => 0.5 - 0.5 * Math.cos(Math.PI * u);
  await go(hue.x + hue.width * 0.1, hue.y + hue.height / 2, 450);
  await page.mouse.down();
  await go(hue.x + hue.width * 0.9, hue.y + hue.height / 2, 2600, slow);
  await go(hue.x + hue.width * 0.55, hue.y + hue.height / 2, 1100, slow);
  await sleep(200);
  await page.mouse.up();
  await sleep(300);
  await page.keyboard.press('Escape');
  await to(button(/^Hold to see/), 600);
  await page.mouse.down();
  await sleep(900);
  await page.mouse.up();
  await sleep(1300);
  await cdp.send('Page.stopScreencast');
  await context.close();

  // Frames come only when the page changes, so each is held until the next.
  const work = await mkdtemp(join(tmpdir(), 'hexmix-frames-'));
  const list: string[] = [];
  for (const [i, frame] of frames.entries()) {
    await writeFile(join(work, `${i}.jpg`), Buffer.from(frame.data, 'base64'));
    list.push(`file '${i}.jpg'`, `duration ${Math.max(0.001, (frames[i + 1]?.time ?? frame.time + 0.5) - frame.time).toFixed(4)}`);
  }
  await writeFile(join(work, 'list.txt'), list.join('\n'));
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-i', join(work, 'list.txt'), '-vf', 'fps=30,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-c:v', 'libx264', '-preset', 'veryslow', '-crf', '25', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-movflags', '+faststart', '-an', `${out}/${name}.mp4`]);
  const still = execFileSync('ffmpeg', ['-v', 'error', '-i', `${out}/${name}.mp4`, '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', '-'], {maxBuffer: 5e7});
  await sharp(still).webp({quality: 88, effort: 6, smartSubsample: true}).toFile(`${out}/${name}.webp`);
  await rm(work, {recursive: true});
  console.log(`${name}: ${frames.length} frames, ${(frames.at(-1)!.time - frames[0].time).toFixed(1)} s`);
}
