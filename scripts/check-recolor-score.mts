// Checks the recoloring score itself: a page Hexmix recolors well is clean, and breaking Hexmix in one
// way at a time fails the check meant to catch it. Build the extension first.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {encode} from './lib/png.mts';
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
// A tall photo ends with its section, and text comes after it. A white fade covers part of a drawing, with a heading on it.
const drawing = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="#fff"/><path d="M0 200h300M0 250h300M100 150v150M200 150v150" stroke="#2563eb" stroke-width="2"/></svg>')}`;
/** A 300 by 240 picture, drawn pixel by pixel. */
const picture = (color: (x: number, y: number) => number[]) => `data:image/png;base64,${encode({width: 300, height: 240, data: Uint8Array.from({length: 300 * 240 * 3}, (_, i) => color((i / 3 | 0) % 300, i / 900 | 0)[i % 3])}).toString('base64')}`;
const panel = picture((x, y) => x === 40 || y === 30 ? [170, 0, 0] : [16, 17, 19]), card = picture((x, y) => [2 + (x + y) % 3, 8 + (y >> 4) + x % 2, 60 + Math.round(y / 6) + (x * 3 + y) % 5]);
const avatar = picture((x, y) => (x / 30 | 0) % 2 === (y / 30 | 0) % 2 ? [236, 190, 220] : [255, 255, 255]);
const tile = `data:image/png;base64,${encode({width: 40, height: 40, data: Uint8Array.from({length: 40 * 40 * 3}, (_, i) => [142, 198, 63][i % 3])}).toString('base64')}`;
// A green glow saved as a picture: light in the middle, darker toward its edges.
const glow = `data:image/png;base64,${encode({width: 140, height: 300, data: Uint8Array.from({length: 140 * 300 * 3}, (_, i) => { const at = Math.floor(i / 3), far = Math.min(1, Math.hypot((at % 140 - 70) / 99, (Math.floor(at / 140) - 150) / 212)); return Math.round([172, 214, 112][i % 3] * (1 - far) + [40, 140, 50][i % 3] * far); })}).toString('base64')}`;
const noise = `data:image/png;base64,${encode({width: 120, height: 120, data: Uint8Array.from({length: 120 * 120 * 3}, (_, i) => (i * 7919 + (i >> 3) * 104729) % 256)}).toString('base64')}`;
const pictures = `<!doctype html><html lang="en"><head><title>Pictures</title><style>body{margin:0;background:#ffffff;color:#18181b;font:16px/1.5 sans-serif}</style></head>
<body><section style="height:200px;overflow:hidden"><img alt="" src="${noise}" style="display:block;width:600px;height:700px"></section><section style="padding:24px"><h2>Text after a picture</h2><p style="color:#525252">And some more, in gray.</p></section>
<div style="position:relative;width:300px;height:300px;margin:24px"><img alt="" src="${drawing}" style="position:absolute;inset:0"><div style="position:absolute;inset:0;background:linear-gradient(to top,transparent 50%,#ffffff 85%)"></div><h2 style="position:relative;margin:0;padding:12px">A heading</h2></div></body></html>`;
// Most of this page's text is near-white, on its dark sections, but the page is a white one.
const mixed = `<!doctype html><html lang="en"><head><title>Mixed</title><style>body{margin:0;background:#1e1919;color:#f7f5f2;font:16px/1.5 sans-serif}section{padding:32px}h2{font-size:48px;margin:0}
.light{background:#ffffff;color:#1e1919;min-height:1400px}.out{display:inline-block;border:2px solid #1e1919;color:#1e1919;padding:12px 24px}</style></head>
<body><main style="background:#ffffff"><section style="background:#1e1919"><h2>A large headline on a dark part of the page, and some more of it</h2><h2>And another large headline that says a few more things</h2></section>
<section class="light"><p>A little text.</p><a class="out" href="#">Get started</a></section></main></body></html>`;
// A picture of 64 by 64 pixels in colors that keep changing, as a photo's do.
const photo = (() => {
  const size = 64, file = Buffer.alloc(54 + size * size * 3);
  file.write('BM'); file.writeUInt32LE(file.length, 2); file.writeUInt32LE(54, 10); file.writeUInt32LE(40, 14);
  file.writeInt32LE(size, 18); file.writeInt32LE(size, 22); file.writeUInt16LE(1, 26); file.writeUInt16LE(24, 28);
  for (let i = 54, seed = 7; i < file.length; i++) { seed = (seed * 48271) % 2147483647; file[i] = seed % 256; }
  return `data:image/bmp;base64,${file.toString('base64')}`;
})();
// Faint or layered colors, each on a page of its own: a panel under text, text faded by its box, a card's faint ring
// with soft shadows, a card with only a shadow, a colored line, a tab over its track, text under a filter or a shadow, a see-through button, a solid box over a photo, and a glow made of several gradients.
const page = (css: string, body: string) => `<!doctype html><html lang="en"><head><title>Faint</title><style>body{margin:0;padding:32px;background:#ffffff;color:#18181b;font:16px/1.5 sans-serif}${css}</style></head><body>${body}</body></html>`;
const faint: Record<string, string> = {
  'Text on a see-through panel': page('.code{background:#030712;border-radius:12px;padding:8px}.code pre{margin:0;padding:24px;background:rgb(255 255 255 / .1)}.code span{color:#7f9fb8}', '<h1>Code</h1><p>Some words before the code.</p><div class="code"><pre><span>const answer = 42; // the quiet part</span></pre></div>'),
  'Text faded by its box': page('.card{background:#e6eeff;color:#08090a;padding:32px}.who{opacity:.6}', '<h1>People</h1><p>Some words before the card.</p><div class="card"><p>What they said about it.</p><p class="who">Who said it, and where they work</p></div>'),
  'A faint ring with soft shadows': page('.card{background:#ffffff;border-radius:12px;padding:24px;width:320px;box-shadow:0 0 0 1px rgb(10 10 10 / .05),0 1px 3px 0 rgb(0 0 0 / .1),0 1px 2px -1px rgb(0 0 0 / .1)}', '<h1>Cards</h1><p>Some words before the card.</p><div class="card"><p>On the card.</p></div>'),
  'A card set off by its shadow alone': page('.card{background:#ffffff;border-radius:12px;padding:24px;width:320px;box-shadow:0 8px 23px rgb(0 0 0 / .2)}', '<h1>Cards</h1><p>Some words before the card.</p><div class="card"><p>On the card.</p></div>'),
  'A colored line under a link': page('.foot{background:#2b5b84;padding:24px}.foot a{color:#ffffff;text-decoration:none;border-bottom:1px solid #4f90c6}', '<h1>Links</h1><p>Some words before the footer.</p><div class="foot"><a href="#">A link in the footer</a></div>'),
  'A tab over a track beside it': page('.tabs{position:relative;display:flex;width:240px}.tabs button{position:relative;z-index:2;flex:1;height:44px;border:0;background:none;color:#131313;font:inherit}.tabs .on{background:#5200ff;color:#ffffff}.track{position:absolute;inset:0;z-index:1;background:#e9e9e9}', '<h1>Tabs</h1><p>Some words before the tabs.</p><div class="tabs"><button class="on">Latest</button><button>Following</button><div class="track"></div></div>'),
  'Text in a muted window': page('.window{background:#ffffff;padding:24px;width:360px;filter:saturate(.78) contrast(.84) brightness(1.07)}.window p{color:rgb(0 0 0 / .54)}', '<h1>A window</h1><p>Some words before the window.</p><div class="window"><p>In a window that is muted</p></div>'),
  'Text under the edge of a shadow': page(':root{--ink:#000000}.back,.front{position:absolute;top:140px;background:#ffffff}.back{left:32px;width:300px;height:200px;padding:16px;color:rgb(0 0 0 / .6)}.front{left:150px;width:300px;height:260px}.front::after{content:"";position:absolute;inset:0;box-shadow:0 0 60px color-mix(in srgb,var(--ink) 40%,transparent)}', '<h1>Two windows</h1><p>Some words before the windows.</p><div class="back">Words behind</div><div class="front"></div>'),
  'A see-through button on a gradient': page('body{background:#000000;color:#ffffff}.banner{background:linear-gradient(91deg,#261733,#151a3f);padding:24px}.banner button{background:rgb(128 128 128 / .4);color:#ffffff;border:0;padding:12px 24px;font:inherit;margin-left:900px}', '<h1>A banner</h1><p>Some words before the banner.</p><div class="banner"><button>Learn more</button></div>'),
  'A solid box with a glow over a photo': page(`.hero{position:relative;height:360px;margin:0 -32px}.hero img{width:100%;height:100%;object-fit:cover}.curve{position:absolute;left:0;right:0;bottom:0;height:140px;background:radial-gradient(50% 500% at 50% -420%,rgb(64 97 231 / .4) 80%,rgb(0 0 0 / .1)) #000000}body{background:#000000;color:#ffffff}`, `<h1>A hero</h1><div class="hero"><img src="${photo}" alt=""><div class="curve"></div></div><p>Some words after the photo.</p>`),
  'A button with a solid bottom edge': page('button{background:#f3f2f1;color:#0b0c0c;border:0;padding:12px 24px;font:inherit;box-shadow:0 3px 0 #0b0c0c}', '<h1>A button</h1><p>Some words before the button.</p><button>Report a problem</button>'),
  'A line drawn by ::after in a worked-out color': page(':root{--ink:#171717}.card{position:relative;height:120px;width:300px}.card::after{content:"";position:absolute;inset:0;background:linear-gradient(45deg,transparent 49%,oklch(from var(--ink) .92 0 h) 49%,oklch(from var(--ink) .92 0 h) 51%,transparent 51%)}', '<h1>A card</h1><p>Some words before the card.</p><div class="card"></div>'),
  'An icon turned white by a filter': page(`.bar{background:#7029b2;padding:24px}.bar img{display:block;width:80px;height:80px;filter:brightness(0) saturate(1) invert(1) sepia(.97) saturate(0) hue-rotate(75deg) brightness(1.03)}`, `<h1>An icon</h1><p>Some words before the icon.</p><div class="bar"><img alt="" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 10'%3E%3Ccircle cx='5' cy='5' r='4'/%3E%3C/svg%3E"></div>`),
  'An emoji drawn by ::after': page('.icon::after{content:"⭐";font-size:32px}', '<h1>An emoji</h1><p>Some words before the emoji.</p><span class="icon"></span>'),
  'Text on a bar that ignores the pointer': page('.head{position:relative;height:90px}.bar{position:absolute;inset:0;background:#282828;pointer-events:none}.row{position:relative;padding:24px;color:#ffffff}', '<h1>A header</h1><p>Some words before the header.</p><div class="head"><div class="bar"></div><div class="row">Search for a place</div></div><p>Some words after the header.</p>'),
  'Text on a faded button': page('.bar{background:#1e415e;padding:24px}a{display:inline-block;padding:8px 12px;margin:4px;background:#306998;color:#cadff0;opacity:.7}', '<h1>A slideshow</h1><p>Some words before the pages.</p><div class="bar"><a>2</a><a>3</a><a>4</a></div><p>Some words after the pages.</p>'),
  'Text on a faded, see-through chip': page('.bar{background:#202020;padding:24px}a{display:inline-block;padding:8px 12px;margin:4px;background:rgba(249,249,251,.816);color:#313131;opacity:.85}', '<h1>A slideshow</h1><p>Some words before the pages.</p><div class="bar"><a>2</a><a>3</a><a>4</a></div><p>Some words after the pages.</p>'),
  'A button on a dark panel with a picture': page(`.panel{width:300px;height:240px;padding:60px 20px;background:#000 url(${panel}) center/cover;color:#ffffff}.panel a{display:block;padding:10px;border-radius:20px;background:#ffffff;color:#101113}`, '<h1>A panel</h1><p>Some words before the panel.</p><div class="panel"><p>All in one place</p><a>Sign up now</a></div><p>Some words after the panel.</p>'),
  'A card with a softly shaded picture': page(`.card{width:300px;height:240px;padding:60px 20px;background:url(${card}) center/cover;color:#ffffff}`, '<h1>A card</h1><p>Some words before the card.</p><div class="card"><p>Join a public league</p></div><p>Some words after the card.</p>'),
  'Rules that look at the style attribute': page('.badge:not([style]){display:none}.badge{padding:8px 20px;border:2px solid #b45309;background:#fef3c7;color:#92400e}:where([style*="border-top-color"]){border-top-style:solid;border-top-width:20px}.row{display:flex;gap:8px}.note{border:1px solid #b45309;padding:8px;color:#92400e;background:#fffbeb}', '<h1>A shop</h1><div class="row"><span class="badge">New</span><span class="note">Free delivery</span><span class="note" style="color:#166534">In stock</span></div><p>Some words after the row.</p>'),
  'Dark letters with a light edge': page('.key{display:inline-block;padding:14px 20px;background:#ffd343;color:#4d4d4d;text-shadow:1px 1px 1px rgba(255,255,255,.6);font-size:20px}', '<h1>A tutorial</h1><p>Some words before the button.</p><a class="key">Launch it now</a><p>Some words after the button.</p>'),
  'Faded buttons with a gradient': page('.bar{background:#1c3b56;padding:16px;width:300px}.bar a{display:inline-block;padding:8px 14px;border-radius:6px;background:linear-gradient(#3776ab 10%,#2b5b84 90%);color:#ffffff;opacity:.7}', '<h1>A slideshow</h1><p>Some words before it.</p><div class="bar"><a>First</a> <a>Second</a></div><p>Some words after it.</p>'),
  'White words on a bright spot of a dark hero': page('.hero{width:600px;height:260px;padding:60px;background:radial-gradient(60% 80% at 40% 40%,#0061fe 0%,rgba(0,97,254,0) 70%),#0b2c9e;color:#ffffff}.hero p{font-size:24px}.go{background:#0b2c9e;color:#ffffff;padding:8px 20px}', '<h1>A product</h1><p>Some words before the hero.</p><div class="hero"><p>Everything you need in one place</p></div><a class="go">Get started</a>'),
  'A pale pattern on white': page(`.face{display:block;width:60px;height:48px}`, `<h1>Questions</h1><p>Some words before the picture.</p><a href="#" style="display:block;width:60px;height:48px;background:#ffffff"><img class="face" src="${avatar}" alt=""></a><p>Some words after the picture.</p>`),
  'A fade over a photo that ends in black': page(`.shot{position:relative;width:400px;height:300px}.shot img{width:400px;height:300px;display:block}.shot div{position:absolute;inset:0;background:linear-gradient(rgba(0,0,0,0),#000000 60%);color:#ffffff}.shot p{position:absolute;bottom:10px;left:16px}`, `<h1>A film</h1><p>Some words before the photo.</p><div class="shot"><img src="${photo}" alt=""><div><p>Watch the trailer</p></div></div>`),
  'A play button on a photo': page(`.shot{position:relative;width:400px;height:300px}.shot img{width:400px;height:300px;display:block}.play{position:absolute;left:170px;top:120px;width:60px;height:60px}.play::before{content:"";position:absolute;inset:0;border-radius:50%;background:rgba(255,255,255,.8)}.play::after{content:"";position:absolute;left:18px;top:18px;width:24px;height:24px;background:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M4 2l18 10L4 22z' fill='%2348494a'/%3E%3C/svg%3E") center/cover}`, `<h1>A film</h1><p>Some words before the photo.</p><div class="shot"><img src="${photo}" alt=""><span class="play"></span></div>`),
  'White words on a glow with a grainy picture in it': page(`.main{position:relative;background:#121212;color:#ffffff;height:360px;overflow:hidden}.glow{position:absolute;left:0;right:0;top:0;height:200px;background:linear-gradient(rgba(0,0,0,.6) 0,#121212 100%),url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='300' height='300'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.75'/%3E%3CfeColorMatrix type='saturate' values='0'/%3E%3C/filter%3E%3Cpath filter='url(%23n)' opacity='.05' d='M0 0h300v300H0z'/%3E%3C/svg%3E") #535353}.main h2{position:relative;margin:0;padding:40px}`, '<div class="main"><div class="glow"></div><h2>Trending songs</h2></div>'),
  'A glow made of several gradients': page('.hero{position:relative;background:#0b2c9e;color:#ffffff;height:360px;overflow:hidden}.glow{position:absolute;inset:0;background:radial-gradient(40% 54% at 56% 18%,#0061fe 0%,rgba(0,97,254,0) 64%),radial-gradient(54% 48% at 28% 86%,#0b2c9e 0%,rgba(11,44,158,0) 64%)}.hero h2{position:relative;margin:0;padding-top:60px;text-align:center}', '<h1>A page</h1><p>Some words before the hero.</p><div class="hero"><div class="glow"></div><h2>A headline on the glow</h2></div>'),
  'A faded button': page('.bar{background:#faf8ee;padding:24px}.go{display:inline-block;opacity:.8;background:#711e5e;color:#ffffff;padding:10px 24px;border-radius:20px}', '<h1>A page</h1><p>Some words before the button.</p><div class="bar"><a class="go" href="#">Accept</a></div>'),
  'Cards on a dark section': page('section{background:#191919;color:#ffffff;padding:32px}.tile{width:300px;background:#292929;border-radius:12px;padding:20px}.field{background:#111111;margin-top:12px;padding:12px;display:block;color:#ffffff}', '<h1>A page</h1><p>Some words before the section, and a few more of them so the page is a light one.</p><div style="height:400px"></div><section><div class="tile"><p>Run jobs in the background</p><a class="field" href="#">npm install</a></div></section>'),
  'See-through letters drawn by a gradient': page('.quiet{font-size:32px;color:transparent;background:linear-gradient(90deg,rgb(0 0 0 / .4),rgb(0 0 0 / .8) 32%,rgb(0 0 0 / .4));background-clip:text;-webkit-background-clip:text}.box{background:#ededed;padding:24px}', '<h1>A page</h1><p>Some words before the letters.</p><div class="box"><span class="quiet">Working on it</span></div>'),
  'A row that fades out at its end, over a photo': page(`.row{position:relative;width:420px;height:300px;overflow:hidden}.row img{position:absolute;left:60px;top:0;width:400px;height:300px}.row div{position:absolute;right:0;top:0;width:60px;height:300px;background:linear-gradient(to left,#ffffff,rgb(255 255 255 / .6) 60%,rgb(255 255 255 / 0))}`, `<h1>A page</h1><p>Some words before the row.</p><div class="row"><img src="${photo}" alt=""><div></div></div>`),
  'A bar that lets a hero show through': page('.hero{position:absolute;left:0;right:0;top:0;height:400px;background:#1e2a78}.bar{position:relative;margin:24px;padding:16px;background:rgb(255 255 255 / .1);color:#ffffff}.bar a{color:#ffffff}', '<div class="hero"></div><div class="bar"><a href="#">Products</a> <a href="#">Pricing</a></div><div style="height:360px"></div><h1>A page</h1><p>Some words after the hero.</p>'),
  'Words on a one-color glow': page(`.side{width:140px;height:300px;box-sizing:border-box;padding:20px 10px;background:url("${glow}") no-repeat;color:#102a08}`, '<h1>A page</h1><p>Some words before the box.</p><div class="side"><p>Enter your city</p><a href="#" style="color:#0c2400">Privacy</a></div>'),
  'Words on a repeating picture': page(`.side{width:300px;padding:20px;background:url("${tile}") repeat;color:#1a1a1a}`, '<h1>A page</h1><p>Some words before the box.</p><div class="side"><p>Enter your city</p><a href="#" style="color:#123c00">Get the weather</a></div>'),
  'A label drawn by a stylesheet, with its opacity in a variable': page('.ad::before{content:"Advertisement";font-size:40px;font-weight:700;color:rgb(107 110 125/var(--label-opacity,1))}', '<h1>A page</h1><p>Some words before the label.</p><div class="ad"></div>'),
  'Words already in a field': page('input{border:1px solid #767676;background:#ffffff;color:#999999;padding:8px;font:inherit}', '<h1>A page</h1><p>Some words before the field.</p><input value="Enter location">'),
};
// Letters cut out of a gradient, with no color of their own, and letters in a plain color with such a gradient still under them.
const lettered = page('.big{font-size:48px;line-height:1.2;background:linear-gradient(90deg,#1d4ed8,#7e22ce);background-clip:text;-webkit-background-clip:text}.clear{color:transparent}', '<h1>Words</h1><p>Some words before the big ones.</p><div><span class="big clear">Drawn with a gradient</span></div><div><span class="big">In a plain color over one</span></div>');
// A dialog's dark layer over the page tints its text and what the text is on alike.
const dimmed = page('.layer{position:fixed;inset:0;pointer-events:none;background:rgb(0 0 0 / .6)}.box{position:fixed;left:400px;top:300px;padding:32px;background:#ffffff}', '<h1>Under a dialog</h1><p>Words that are still there, under the dark layer.</p><p style="color:#2563eb">Some of them in blue.</p><div class="layer"></div><div class="box">In the dialog</div>');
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
const {score: cut} = await scoreSaved({...saved, html: pictures}, engine);
assert.deepEqual(cut.pass, first.pass, `Text after a picture that is cut off, or on a fade over a drawing, is clean: ${JSON.stringify(cut)}`);
/** Each page is opened in a browser of its own, so a few can be checked at once. */
async function each<T>(items: T[], check: (item: T) => Promise<void>) {
  const waiting = [...items];
  await Promise.all(Array.from({length: 3}, async () => { for (let item = waiting.shift(); item; item = waiting.shift()) await check(item); }));
}
await each(Object.entries(faint), async ([what, html]) => {
  const {score} = await scoreSaved({...saved, html}, engine);
  assert.deepEqual(score.pass, first.pass, `${what} is clean: ${JSON.stringify(score)}`);
});
// A page that changes by itself isn't damaged by Hexmix, which still answers for what it leaves behind there.
const ticking = {...saved, html: page('.bar{width:300px;height:40px;background:#dbeafe}', `<h1>A page that changes</h1><p>Some words on it.</p><div class="bar"></div><script>let n=0;setInterval(()=>{if(n<400)document.querySelector('.bar').style.width=300+ ++n/4+'px'},100)</script>`)};
const [{score: changing}, {score: left}] = await Promise.all([scoreSaved(ticking, engine), scoreSaved(ticking, engine, {reset: style('h1', 'color:#c2367a!important')})]);
assert.equal(changing.damage.unrestored, 0, `A page that changes by itself isn't damage: ${JSON.stringify(changing)}`);
assert.equal(left.pass.damage, false, `A color left behind on a page that changes fails "damage": ${JSON.stringify(left)}`);
console.log('A color left behind on a page that changes: caught by "damage"');
const {score: cutOut} = await scoreSaved({...saved, html: lettered}, engine);
assert.deepEqual(cutOut.pass, first.pass, `Letters over a gradient of their own shape are clean: ${JSON.stringify(cutOut)}`);
const {score: under} = await scoreSaved({...saved, html: dimmed}, engine);
assert.deepEqual(under.pass, first.pass, `Text under a dialog's dark layer is clean: ${JSON.stringify(under)}`);
const {score: pale} = await scoreSaved({...saved, html: lettered}, engine, {apply: "document.querySelector('.clear').style.setProperty('background-image', 'linear-gradient(#8887, #8887)', 'important')"});
assert.equal(pale.pass.unreadable, false, `Pale letters drawn with a gradient fail "unreadable": ${JSON.stringify(pale)}`);
console.log('Pale letters drawn with a gradient: caught by "unreadable"');
await each(breaks, async ([what, check, spoil]) => {
  const {score} = await scoreSaved(saved, engine, spoil);
  assert.equal(score.pass[check], false, `${what} fails "${check}": ${JSON.stringify(score)}`);
  console.log(`${what}: caught by "${check}"`);
});
const {score: busy} = await scoreSaved(saved, engine, {apply: "for (const el of document.querySelectorAll('*')) getComputedStyle(el)"});
assert(busy.work.elements > first.work.elements, 'More work is counted');
console.log('More work than before: counted');
