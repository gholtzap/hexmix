// Copies the font files the extension can put on a page into its build output, with the
// Open Font License that each font must be distributed with.
import {copyFile, mkdir} from 'node:fs/promises';
import {fontFiles} from '../extension/src/page-fonts.ts';

await mkdir('extension/dist/fonts', {recursive: true});
const files = Object.values(fontFiles).flatMap(file => [file, file.replace('-latin.woff2', '-OFL.txt')]);
await Promise.all(files.map(file => copyFile(`public/fonts/${file}`, `extension/dist/fonts/${file}`)));
