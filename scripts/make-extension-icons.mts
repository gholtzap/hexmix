// Draws the extension's toolbar and store icons from the Hexmix logo. Run with
// `node scripts/make-extension-icons.mts` after the logo changes; the icons are committed.
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {chromium} from 'playwright';

const sizes = [16, 32, 48, 128];
const logo = `data:image/webp;base64,${(await readFile('public/hexmix-logo.webp')).toString('base64')}`;
await mkdir('extension/icons', {recursive: true});
const browser = await chromium.launch();
const page = await browser.newPage();
for (const size of sizes) {
  // Chrome's guidance: a 128px icon holds 96px of artwork with 16px of transparent space on each side.
  const inset = size === 128 ? 16 : 0;
  const data = await page.evaluate(async ({logo, size, inset}) => {
    const image = new Image();
    image.src = logo;
    await image.decode();
    const canvas = Object.assign(document.createElement('canvas'), {width: size, height: size});
    const context = canvas.getContext('2d')!;
    const box = size - inset * 2;
    context.beginPath();
    context.roundRect(inset, inset, box, box, box * 0.22);
    context.clip();
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, inset, inset, box, box);
    return canvas.toDataURL('image/png').split(',')[1];
  }, {logo, size, inset});
  await writeFile(`extension/icons/icon-${size}.png`, Buffer.from(data, 'base64'));
}
await browser.close();
console.log(`Wrote ${sizes.map(size => `icon-${size}.png`).join(', ')} to extension/icons/`);
