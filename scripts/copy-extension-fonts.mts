// Copies the font files the extension can put on a page into its build output.
import {copyFile, mkdir} from 'node:fs/promises';
import {fontFiles} from '../extension/src/page-fonts.ts';

await mkdir('extension/dist/fonts', {recursive: true});
await Promise.all(Object.values(fontFiles).map(file => copyFile(`public/fonts/${file}`, `extension/dist/fonts/${file}`)));
