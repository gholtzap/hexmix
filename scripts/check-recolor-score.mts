// Checks the recoloring score itself: a page Hexmix recolors well is clean, and breaking Hexmix in one
// way at a time fails the check meant to catch it. Build the extension first.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {scoreSaved} from './lib/score-saved.mts';
import type {Score} from './lib/recolor-score.mts';

const html = `<!doctype html><html lang="en"><head><title>Score</title><style>
body{margin:0;background:#ffffff;color:#18181b;font:16px/1.5 sans-serif}main{padding:32px;max-width:900px}
.card{background:#f4f4f5;border:1px solid #a1a1aa;padding:24px;margin:24px 0}.btn{display:inline-block;background:#2563eb;color:#ffffff;border:0;padding:12px 24px;font:inherit}
.note{color:#52525b}:root{--blue:#0068d6}.pill{position:relative;z-index:0;color:#0057b3;padding:4px 12px}.pill::before{content:'';position:absolute;inset:0;z-index:-1;background:oklch(from var(--blue) .94 calc(c * .1) h)}
.band{background:#1e3a8a;color:#ffffff;padding:24px}</style></head>
<body><main><h1>A plain page</h1><p>Some text to read on the page.</p><div class="card"><h2>A card</h2><p class="note">A quieter note in the card.</p><button class="btn">Start</button></div>
<div class="band"><p>Text on a dark band.</p></div><div class="band" style="background:linear-gradient(90deg,#2563eb,#1e40af)"><p>Text all the way along a gradient that changes from one blue to another, in white letters.</p></div>
<section style="position:relative;background:#ffffff;height:260px"><div style="position:absolute;inset:0;pointer-events:none;background:radial-gradient(103% 100% at 50% 100%,#2563eb 0%,#60a5fa 20%,#dbeafe 50%,#ffffff 90%)"></div><div style="position:relative;z-index:1;padding-top:90px;text-align:center;color:#475569"><p style="margin:0">A number over a glow</p></div></section>
<p><span class="pill">New</span></p>
<input placeholder="Search" style="border:1px solid #71717a;background:#ffffff;padding:8px;font:inherit"><div style="position:relative;height:60px;margin-top:24px"><p style="position:absolute;margin:0;color:#18181b">Text under a panel</p><div style="position:absolute;inset:0;background:#1e3a8a;color:#ffffff"><p class="cover" style="margin:0">Text on the panel</p></div></div></main></body></html>`;
// Most of this page's text is near-white, on its dark sections, but the page is a white one.
const mixed = `<!doctype html><html lang="en"><head><title>Mixed</title><style>body{margin:0;background:#1e1919;color:#f7f5f2;font:16px/1.5 sans-serif}section{padding:32px}h2{font-size:48px;margin:0}
.light{background:#ffffff;color:#1e1919;min-height:1400px}.out{display:inline-block;border:2px solid #1e1919;color:#1e1919;padding:12px 24px}</style></head>
<body><main style="background:#ffffff"><section style="background:#1e1919"><h2>A large headline on a dark part of the page, and some more of it</h2><h2>And another large headline that says a few more things</h2></section>
<section class="light"><p>A little text.</p><a class="out" href="#">Get started</a></section></main></body></html>`;
const saved = {url: 'https://score.test/', html, files: {}}, engine = await readFile('extension/dist/recolor.js', 'utf8');

const style = (selector: string, css: string) => `{const sheet = new CSSStyleSheet(); sheet.replaceSync(${JSON.stringify(`html:not(#own) body ${selector}{${css}}`)}); document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];}`;
const breaks: [string, keyof Score['pass'], {apply?: string; reset?: string}][] = [
  ['A button left in its own color', 'missed', {apply: style('.btn', 'background:#2563eb!important')}],
  ['Text too close to its background', 'unreadable', {apply: style('.note', 'color:color-mix(in srgb, currentColor 30%, transparent)!important')}],
  ['A placeholder too close to its field', 'unreadable', {apply: style('input::placeholder', 'color:rgb(128 128 128 / .3)!important')}],
  ['A card with no edge', 'lost', {apply: style('.card', 'background:transparent!important;border-color:transparent!important')}],
  ['A color from no palette', 'offPalette', {apply: style('main', 'background:#ff00ff!important')}],
  ['Text that changed size', 'damage', {apply: style('h1', 'font-size:40px!important')}],
  ['An error on the page', 'damage', {apply: "setTimeout(() => { throw new Error('Broken on purpose'); }, 0)"}],
  ['A color left behind after closing', 'damage', {reset: style('.card', 'background:#f2b872!important')}],
];

const [first, second] = [await scoreSaved(saved, engine), await scoreSaved(saved, engine)].map(({score}) => score);
assert.deepEqual(first.pass, {missed: true, unreadable: true, lost: true, offPalette: true, damage: true}, `A page recolored well is clean: ${JSON.stringify(first)}`);
assert.deepEqual(first, second, 'The same page and build get the same score');
const {score: sections} = await scoreSaved({...saved, html: mixed}, engine);
assert.deepEqual(sections.pass, first.pass, `A white page with dark sections is clean: ${JSON.stringify(sections)}`);
for (const [what, check, spoil] of breaks) {
  const {score} = await scoreSaved(saved, engine, spoil);
  assert.equal(score.pass[check], false, `${what} fails "${check}": ${JSON.stringify(score)}`);
  console.log(`${what}: caught by "${check}"`);
}
const {score: busy} = await scoreSaved(saved, engine, {apply: "for (const el of document.querySelectorAll('*')) getComputedStyle(el)"});
assert(busy.work.elements > first.work.elements, 'More work is counted');
console.log('More work than before: counted');
