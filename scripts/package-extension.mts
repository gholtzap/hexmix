// Builds the extension and zips what Chrome runs, without its source, for the Chrome Web Store.
// Run with `npm run package:extension`; the zip goes to artifacts/extension/.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {mkdir, readFile, rm} from 'node:fs/promises';
import {resolve} from 'node:path';

const manifest = JSON.parse(await readFile('extension/manifest.json', 'utf8'));
const shipped = ['manifest.json', 'access.html', 'blocked.html', 'panel.html', 'icons', 'dist'];
const zip = resolve(`artifacts/extension/hexmix-extension-${manifest.version}.zip`);

// A clean build, so files left from older versions aren't shipped.
await rm('extension/dist', {recursive: true, force: true});
execFileSync('npm', ['run', '-s', 'build:extension'], {stdio: 'inherit'});
await mkdir('artifacts/extension', {recursive: true});
await rm(zip, {force: true});
execFileSync('zip', ['-r', '-X', '-q', zip, ...shipped, '-x', '*.DS_Store'], {cwd: 'extension'});

// Every file the manifest names is in the zip, and nothing outside the shipped folders is.
const files = execFileSync('unzip', ['-Z1', zip], {encoding: 'utf8'}).split('\n').filter(name => name && !name.endsWith('/'));
const named = [
  manifest.background.service_worker,
  ...Object.values(manifest.icons),
  ...Object.values(manifest.action.default_icon),
  ...manifest.web_accessible_resources.flatMap((entry: {resources: string[]}) => entry.resources).filter((path: string) => !path.includes('*')),
] as string[];
for (const path of named) assert(files.includes(path), `${path} is in the zip`);
for (const file of files) assert(shipped.some(entry => file === entry || file.startsWith(`${entry}/`)), `${file} belongs in the zip`);
const fonts = files.filter(file => file.endsWith('.woff2'));
assert(fonts.length, 'Fonts are in the zip');
for (const font of fonts) assert(files.includes(font.replace('-latin.woff2', '-OFL.txt')), `${font} ships with its license`);
assert(existsSync(zip));
console.log(`${zip} (${files.length} files, version ${manifest.version})`);
