// End-to-end check for the Chrome extension: loads the built extension into Chromium, opens the
// dock on a fixture page the way the toolbar icon does, and verifies recoloring, browsing with
// live previews, editing, fonts, picking, saving, export, keeping and reset.
// Run with `npm run test:extension`. Screenshots go to artifacts/extension/.
import assert from 'node:assert/strict';
import {createHash, generateKeyPairSync} from 'node:crypto';
import {cp, mkdir, mkdtemp, readFile, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {crc32, deflateSync} from 'node:zlib';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium, type BrowserContext, type Page, type Worker} from 'playwright';
import {expectUI} from 'lintapple/playwright';

// Runs inside the extension's service worker, where `chrome` exists.
declare const chrome: any;
import {quickPickPresets} from '../src/lib/palette.ts';
import {keepApart, keepVisible} from '../extension/src/images.ts';
import {presets} from '../src/lib/palette-presets.ts';

const out = 'artifacts/extension';
await mkdir(out, {recursive: true});
const palette = quickPickPresets.find(p => p.id === 'after-hours')!.colors;

// Fixture pages: the site on 127.0.0.1, a CORS-enabled "CDN" on localhost.
const page = `<!doctype html><html><head><title>Fixture</title>
<meta name="theme-color" content="#2563eb">
<style>
:root { --brand: #2563eb; --surface: 0 0% 100%; }
:root.dark { --surface: 240 10% 4%; }
.dark body { color: #fafafa; }
@property --ring { syntax: '<color>'; inherits: true; initial-value: #2563eb; }
.prop { background: var(--ring); color: #fff; }
/* A white fade written as a shorthand with a variable in it, whose parts the browser leaves unresolved. */
.vignette::after { content: ""; display: block; width: 160px; height: 60px; background: radial-gradient(circle at var(--vx, 50%) 50%, #fff0 10px, #fff 60px); }
.ld { background: light-dark(#ffffff, #000000); color: light-dark(#18181b, #fafafa); border: 1px solid #e4e4e7; }
.icon { display: inline-block; width: 16px; height: 16px; background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Ccircle cx='8' cy='8' r='8' fill='%232563eb'/%3E%3C/svg%3E"); }
body { margin: 0; background: hsl(var(--surface)); color: #18181b; font: 16px/1.5 sans-serif; }
main { padding: 24px; }
.btn { display: inline-block; background: var(--brand); color: #fff; padding: 16px 48px; border: 0; font-size: 16px; }
.btn:hover { background: #1d4ed8; }
.deepbtn { display: inline-block; background: #0176d3; color: #fff; padding: 8px 24px; border: 0; }
.deepbtn:hover { background: #014486; }
.card { background: #f4f4f5; border: 1px solid #e4e4e7; padding: 16px; }
.tag { background: #fee2e2; color: #b91c1c; padding: 2px 6px; }
.tile, .tile div { height: 1500px; background: #000; color: #f5f5f7; }
</style>
<link rel="stylesheet" href="CDN/cdn.css">
<link rel="stylesheet" href="BLOCKED/blocked.css">
</head><body>
<header id="header" style="background:#27272a;color:#fafafa;padding:16px">Inline header <span id="headerchip" style="background:#ffffff;color:#27272a;padding:4px">Sign up</span></header>
<main>
<h1>Recolor fixture <svg width="16" height="16" aria-hidden="true"><circle cx="8" cy="8" r="8" fill="#2563eb"/></svg></h1>
<p class="card" id="card">Card text on a gray surface with a light border.</p>
<div id="darkbar" style="background:#18181b;padding:8px;width:48px"><img id="inverted" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='32' height='32'%3E%3Ccircle cx='16' cy='16' r='14' fill='%23111111'/%3E%3C/svg%3E" width="32" height="32" style="filter:invert(1)" alt=""></div>
<section id="gradhero" style="background:linear-gradient(#ffffff 50%, #111111 100%);height:240px;width:320px"><h2 id="gradhead" style="color:#181818;margin:0;padding:16px">Gradient headline</h2></section>
<div id="lightbar" style="background:#f4f4f5;padding:8px;width:48px"><img id="inverted2" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='32' height='32'%3E%3Ccircle cx='16' cy='16' r='14' fill='%23f5f5f5'/%3E%3C/svg%3E" width="32" height="32" style="filter:invert(1)" alt=""></div>
<div id="logobar" style="background:#ffffff;padding:8px;width:140px"><img id="navylogo" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='32'%3E%3Ccircle cx='16' cy='16' r='14' fill='%230D0031'/%3E%3Crect x='36' y='8' width='80' height='16' fill='%230D0031'/%3E%3C/svg%3E" width="120" height="32" alt="Logo"><svg id="navyinline" width="120" height="32" viewBox="0 0 120 32"><circle cx="16" cy="16" r="14" fill="#0D0031"/><rect x="36" y="8" width="80" height="16" fill="#0D0031"/></svg></div>
<div id="marktile" style="background:#ffffff;padding:8px;width:160px"><img id="marklogo" src="/img/marklogo.png" width="160" height="40" alt="Logo"></div>
<div id="palepanel" style="background:#fdf7e7;border:1px solid #f4d27b;width:300px;height:160px;padding:8px">The Overflow Blog</div>
<img id="logogrid" src="/img/logogrid.png" width="200" height="100" alt="Partners">
<span id="iconsheet" style="display:inline-block;width:100px;height:40px;background:url(/img/iconsheet.svg) 0 -40px"></span>
<img id="twotone" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='98' height='40'%3E%3Crect width='98' height='40' fill='%230058a3'/%3E%3Cellipse cx='49' cy='20' rx='47' ry='18' fill='%23ffdb00'/%3E%3Crect x='30' y='14' width='38' height='12' fill='%230058a3'/%3E%3C/svg%3E" width="98" height="40" alt="Store">
<div id="feeditem" style="background:#2563eb;color:#fff">Feed item</div>
<div id="blendtile" style="background:#eeeeee;padding:8px;width:120px"><img id="blended" src="/img/white.png?blend" width="64" height="64" style="mix-blend-mode:multiply" alt=""><span id="blendtext" style="mix-blend-mode:multiply">Blended item</span></div>
<button class="btn" id="btn">Buy now</button> <button class="deepbtn" id="deepbtn">Log in</button> <span class="tag" id="tag">Sale</span> <span class="cdn" id="cdn">From a cross-origin sheet</span>
<div class="grad" id="grad">From a sheet that blocks reading</div>
<div class="vignette" id="vignette"></div>
<x-card></x-card> <x-closed></x-closed> <x-pill id="pill">Personal</x-pill>
<p><span class="prop" id="prop">Registered property</span> <span class="ld" id="ld">light-dark()</span> <span class="icon" id="icon"></span></p>
<p><input type="checkbox" id="check" checked> <select id="select"><option>Option</option></select> <span id="selectable">Selectable text</span></p>
<iframe id="same" src="/frame" width="200" height="60"></iframe> <iframe id="cross" src="BLOCKED/frame" width="200" height="60"></iframe> <iframe id="inline" srcdoc="<body style='margin:0;background:#fff'><div id='fbtn' style='background:#2563eb;color:#fff;padding:8px'>Written in place</div></body>" width="200" height="60"></iframe>
<div style="background:url(/img/photo.png?onphoto) center/cover;padding:16px"><span id="onphoto" style="color:#fff">Text on a photo</span> <a id="onphotobutton" href="#" style="color:#fff;border:1px solid #fff">Join</a></div>
<div style="background:#ffffff;width:320px;height:400px"><div style="position:relative;height:120px"><img alt="" src="BLOCKED/img/lightphoto.png?cover" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover"><a id="oncover" href="#" style="position:relative;color:#18181b;font-size:20px">Pricing</a></div></div>
<div style="position:relative"><img alt="" width="300" height="80" style="display:block" src="/img/lightphoto.png"><span id="onlightphoto" style="position:absolute;left:16px;top:24px;color:#fff;font-size:24px">Headline on a bright photo</span></div>
<p><a id="iconlink" href="#" style="color:#1d4ed8;background:url(/icon.png) right center no-repeat;padding-right:16px">Link with an icon</a></p>
<div style="position:relative;width:300px"><video width="300" height="100" style="display:block"></video><div id="scrim" style="position:absolute;inset:0;background:linear-gradient(90deg, #000, transparent)"></div><span id="onvideo" style="position:absolute;left:16px;top:40px;color:#fff">Text on a video</span></div>
<div id="dynamic" style="padding:4px">Colored by a script later</div>
<input id="searchbox" placeholder="Search" style="border:1px solid #c6c6c6;background:#fff">
<div hidden><p style="color:#eeeeee;font-size:40px">Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. Messages in a video player's popups, hidden until they're needed. </p></div>
<div style="position:relative"><img alt="" width="300" height="80" style="display:block" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'%3E%3Crect width='100%25' height='100%25' fill='%23f5f5f7'/%3E%3C/svg%3E"><span id="onpicture" style="position:absolute;left:16px;top:24px;color:#18181b">Text on a picture</span></div>
<div style="position:relative;width:320px;height:120px"><div id="glhero" style="background:#f5f5f5;position:absolute;inset:0"><canvas id="gl" width="320" height="120" style="display:block"></canvas></div><h3 id="onglhero" style="position:relative;color:#18181b;margin:0;padding:16px">Your shortcut</h3></div>
<div style="position:relative;width:320px;height:120px"><div id="canvashero" style="background:#f5f5f5;position:absolute;inset:0"><canvas id="flatcanvas" width="320" height="120" style="display:block"></canvas><div style="position:absolute;right:8px;top:8px;padding:4px;background:linear-gradient(rgba(255,255,255,.6),rgba(255,255,255,.6))"><svg width="40" height="16"><rect id="canvaslogo" width="40" height="16" fill="#18181b"/></svg></div></div><h3 id="oncanvashero" style="position:relative;color:#18181b;margin:0;padding:16px">Your shortcut to everything</h3></div>
<div style="position:relative;isolation:isolate;width:320px;height:84px"><span id="cardback" style="position:absolute;inset:0;z-index:-1;background:#a9ada9"></span><canvas id="cardgl" width="320" height="84" style="position:absolute;inset:0;z-index:-1"></canvas><span id="oncard" style="color:rgba(24,24,27,.8);text-shadow:0 1px 0 rgba(255,255,255,.45)">Find, validate, and fix</span></div>
<div style="position:relative"><nav style="position:absolute;top:0;left:0;padding:8px"><a id="overphoto" href="#" style="color:#fff">Nitro</a></nav><section style="background:url(/img/photo.png?overphoto) center/cover;height:120px"></section></div>
<div style="position:relative"><img id="photologo" alt="Brand" width="80" height="24" style="position:absolute;left:8px;top:8px" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='80' height='24'%3E%3Crect x='4' y='4' width='36' height='16' fill='%23ffffff'/%3E%3Crect x='44' y='4' width='32' height='16' fill='%231ce783'/%3E%3C/svg%3E"><section style="background:url(/img/photo.png?logo) center/cover;height:80px"></section></div>
<section style="background:url(/img/photo.png?ancestor) center/cover;padding:8px"><img id="ancestorlogo" alt="Brand" width="80" height="24" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='80' height='24'%3E%3Crect x='4' y='4' width='36' height='16' fill='%23ffffff'/%3E%3Crect x='44' y='4' width='32' height='16' fill='%231ce783'/%3E%3C/svg%3E"></section>
<style>.playicon::before{content:"\\25B6"}</style><div style="position:relative;width:200px;height:120px"><img alt="" src="/img/photo.png?glyph" style="position:absolute;inset:0;width:100%;height:100%"><span id="photoglyph" class="playicon" aria-hidden="true" style="position:absolute;left:12px;top:12px;color:#ffffff;font-size:24px"></span><svg width="24" height="24" viewBox="0 0 24 24" style="position:absolute;left:60px;top:12px"><path id="photoshape" d="M0 0h24v24H0z" fill="#ffffff"/></svg><a id="photooutline" href="#" style="position:absolute;left:100px;top:12px;border:1px solid #000000;border-radius:12px;color:#000000;padding:2px 8px;font-size:12px">Learn more</a></div>
<style>:root{--ink:#000000}#scrimcard::before{content:"";position:absolute;inset:0;background:linear-gradient(0deg,var(--ink),transparent 80%)}</style><div style="position:relative;width:400px;height:200px"><div id="scrimcard" style="position:absolute;inset:0;background:url(/img/photo.png?scrimcard) center/cover"></div><h3 style="position:absolute;left:16px;bottom:8px;margin:0;color:#ffffff">Why bears hunt</h3></div>
<style>#fadehero::after{content:"";position:absolute;inset:0;background:linear-gradient(transparent 30%,var(--ink))}</style><section id="fadehero" style="position:relative;width:400px;height:200px;background:#000000"><img alt="" src="/img/photo.png?fadehero" style="position:absolute;inset:0;width:100%;height:100%"><h3 style="position:absolute;left:16px;bottom:8px;margin:0;color:#ffffff;z-index:1">Space</h3></section>
<section style="position:relative;background:#ffffff;width:400px;height:120px"><img alt="" src="/img/photo.png?tintbtn" style="position:absolute;inset:0;width:100%;height:100%"><a href="#" style="position:relative;display:inline-block;margin:16px;padding:8px;background-image:linear-gradient(90deg,rgba(255,0,0,.3),rgba(0,0,255,.3))"><span id="tintlabel" style="color:#000000">Try for free</span></a></section>
<div style="position:relative;width:300px;height:60px"><canvas width="0" height="0" style="position:absolute;inset:0;width:100%;height:100%"></canvas><svg width="40" height="20" viewBox="0 0 40 20" style="position:relative;margin:20px"><path id="unreadlogo" d="M0 0h40v20H0z" fill="#000000"/></svg></div>
<style>.bglogo{position:relative;background:url(/img/logo.svg?bglogo) no-repeat 0 0/48px 22px}.bglogo::after{content:"";position:absolute;left:56px;top:0;width:80px;height:22px;background:url(/img/logo.svg?wordmark) no-repeat 0 0/80px 22px}</style><div style="background:url(/img/photo.png?bglogo) center/cover;padding:8px"><div id="bglogo" class="bglogo" style="width:48px;height:22px;text-indent:-9999px">Brand</div></div>
<div id="gridbar" style="background:#f8f8f8 url(/img/grid.svg) 0 0/cover;width:400px;height:60px;padding:16px;box-sizing:border-box"><span id="gridtext" style="color:#171717">My Portfolio</span></div>
<style>.herologo{background:url(/img/logo.svg?herologo) no-repeat 0 0/80px 24px}.datalogo{background:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='80' height='24'%3E%3Crect width='80' height='24' fill='%23ffffff'/%3E%3C/svg%3E") no-repeat 0 0/80px 24px}</style><section style="position:relative;background:#ffffff;width:400px;height:100px"><img alt="" src="/img/photo.png?herologo" style="position:absolute;inset:0;width:100%;height:100%"><div style="position:relative;padding:8px"><a id="herologo" class="herologo" href="#" style="display:block;width:80px;height:24px"></a><a id="datalogo" class="datalogo" href="#" style="display:block;width:80px;height:24px"></a></div></section>
<div id="containhero" style="width:400px;height:200px;background:url(/img/backdrop.png) no-repeat center/contain"><p id="containtext" style="margin:0;padding:16px;color:#333333">Something went wrong on our end</p></div>
<style>#gridfade::after{content:"";position:absolute;inset:0;z-index:-1;background:radial-gradient(circle,#fff0 40px,#ffffff 240px)}</style><div id="gridfade" style="position:relative;width:400px;height:200px"><img alt="" src="/img/photo.png?gridfade" style="width:100%;height:100%"></div>
<style>.custombar{background:rgb(var(--background))}</style><div style="--background:255 255 255"><div id="restylebar" class="custombar" style="background-color:#0e3a3d;color:#ffffff;padding:12px;display:flex;gap:8px"><svg width="16" height="16" viewBox="0 0 16 16"><path id="restyleicon" d="M0 0h16v16H0z" fill="white"/></svg><span>Find a store</span></div></div>
<p><a id="underlinebtn" href="#" style="display:inline-block;padding:12px 20px;border-radius:12px;background:#d1f470;color:#11110d;text-decoration:none"><span id="underlinelabel" style="background:linear-gradient(90deg,rgba(17,17,13,.7) 40%,transparent 40% 60%,#11110d 60%) no-repeat 100% 100%/250% 1px">Try for free</span></a></p>
<section style="position:relative;height:100px"><div style="position:absolute;inset:0;background:url(/img/photo.png?ribbon) center/cover"></div><div style="position:absolute;left:0;right:0;bottom:0;height:60px;background:#0f495c linear-gradient(#0f495c,#08141f) center/cover"><img id="ribbonlogo" alt="Bundle" width="80" height="24" style="margin:8px" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='80' height='24'%3E%3Crect x='4' y='4' width='36' height='16' fill='%23ffffff'/%3E%3Crect x='44' y='4' width='32' height='16' fill='%231ce783'/%3E%3C/svg%3E"></div></section>
<div id="brokenbg" style="background:#f1f1f1 url(/img/missing.jpg) center/cover;padding:8px"><p id="brokentext" style="color:#000;margin:0">We're working on it.</p></div>
<section style="position:relative;height:80px;background:linear-gradient(135deg,#333333,#333333)"><div style="position:absolute;inset:0;background:url(/img/photo.png?btnhero) center/cover"></div><button id="photobtn" style="position:relative;margin:20px;background:#1ce783;color:#000;border:0;padding:8px 24px">Get both</button></section>
<span id="greenchip" style="background:#1ce783;color:#000">Bundle</span>
<img id="wordmark" alt="Service" src="/img/wordmark.png" width="160" height="16">
<div id="wavehero" style="background:#fff;width:320px;height:120px;overflow:hidden;position:relative"><canvas width="320" height="120" style="position:absolute;left:120px;top:0"></canvas></div>
<script>{
  // A hero drawn in 3D for a couple of seconds, and one drawn flat that's see-through on its left.
  const gl = document.getElementById('gl').getContext('webgl');
  let frames = 0;
  const draw = () => { gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.enable(gl.SCISSOR_TEST); gl.scissor(200, 0, 120, 120); gl.clearColor(0.85, 0.1, 0.2, 1); gl.clear(gl.COLOR_BUFFER_BIT); gl.disable(gl.SCISSOR_TEST); if (++frames < 120) requestAnimationFrame(draw); };
  draw();
  const card = document.getElementById('cardgl').getContext('webgl');
  card.clearColor(0.68, 0.7, 0.68, 1); card.clear(card.COLOR_BUFFER_BIT);
  const flat = document.getElementById('flatcanvas').getContext('2d');
  flat.fillStyle = '#d91a33'; flat.fillRect(200, 0, 120, 120);
}</script>
<ul style="list-style:none;display:flex;gap:8px;padding:0"><li style="filter:grayscale(1)"><img class="graymark" id="graymark1" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='60' height='24'%3E%3Crect x='6' y='4' width='48' height='16' fill='%23635bff'/%3E%3C/svg%3E" width="60" height="24" alt="Partner"></li><li style="filter:grayscale(1)"><img class="graymark" id="graymark2" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='60' height='24'%3E%3Crect x='6' y='4' width='48' height='16' fill='%2316a34a'/%3E%3C/svg%3E" width="60" height="24" alt="Partner"></li><li style="filter:grayscale(1)"><img class="graymark" id="graymark3" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='60' height='24'%3E%3Crect x='6' y='4' width='48' height='16' fill='%23ea580c'/%3E%3C/svg%3E" width="60" height="24" alt="Partner"></li></ul>
<svg id="maskedlogo" width="120" height="32" viewBox="0 0 120 32" fill="none"><mask id="logomask" style="mask-type:luminance" maskUnits="userSpaceOnUse" x="0" y="0" width="120" height="32"><path id="maskshape" d="M0 0h120v32H0z" fill="white"/></mask><g mask="url(#logomask)"><path d="M4 4h112v24H4z" fill="#7d2ae7"/></g></svg>
<style>#consent #consentok{background:#1d4ed8;color:#ffffff;border:0;padding:8px 16px;transition:background-color 3s!important}</style><div id="consent"><button id="consentok">Accept cookies</button></div>
<style>:root{--brand-rgb: 29, 78, 216;--brand-space: 29 78 216}#rgbspace{background:transparent}#rgbspace::before{content:"";display:block;width:40px;height:10px;background:rgb(var(--brand-space) / 1)}#rgbvar{position:relative;display:inline-block;padding:8px 16px;color:#ffffff}#rgbvar::before{content:"";position:absolute;inset:0;z-index:-1;background:rgb(var(--brand-rgb))}</style><a id="rgbvar" href="#">Get started</a><span id="rgbspace"></span>
<div id="softcard" style="width:200px;height:40px;background:#ffffff;box-shadow:0 16px 32px rgba(0,0,0,.1), 0 0 0 3px #1d4ed8"></div>
</main>
<!-- Nested dark tiles add up to more area than anything else, but the page itself stays white. -->
<section class="tile"><div>Dark tile</div></section><section class="tile"><div>Another dark tile</div></section>
<script>customElements.define('x-closed', class extends HTMLElement {
  constructor() { super(); this.attachShadow({mode: 'closed'}).innerHTML = '<style>.inner { background: #2563eb; color: #fff; padding: 8px; }</style><div class="inner">Inside a closed shadow root</div>'; }
});
// Enough elements to pass the first batch; the last one is fixed in the background.
const many = document.createElement('div'); many.hidden = true; many.id = 'many';
many.innerHTML = '<i></i>'.repeat(12500);
document.currentScript.before(many);
const far = Object.assign(document.createElement('div'), {id: 'far', textContent: 'Far down a large page'}); far.style.background = '#2563eb'; far.style.color = '#fff';
document.currentScript.before(far);
// A component that colors the text put in it from its own stylesheet.
customElements.define('x-pill', class extends HTMLElement {
  constructor() { super(); this.attachShadow({mode: 'open'}).innerHTML = '<style>:host { display: inline-block; } .pill { background: #0f2c59; padding: 6px 12px; border-radius: 99px; } slot { color: #fff; }</style><span class="pill"><slot></slot></span>'; }
});
customElements.define('x-card', class extends HTMLElement {
  constructor() { super(); this.attachShadow({mode: 'open'}).innerHTML = '<style>.inner { background: #2563eb; color: #fff; padding: 8px; } .inner:hover { background: #1d4ed8; }</style><div class="inner">Inside a shadow root</div>'; }
});</script>
<script>setTimeout(() => {
  const late = Object.assign(document.createElement('div'), {id: 'late', className: 'btn', textContent: 'Added later'});
  const style = Object.assign(document.createElement('style'), {textContent: '.late2 { background: #2563eb; color: #fff; }'});
  const late2 = Object.assign(document.createElement('div'), {id: 'late2', className: 'late2', textContent: 'Styled later'});
  document.head.append(style); document.body.append(late, late2);
  // CSS-in-JS libraries insert rules into an existing sheet without adding elements to the head.
  document.styleSheets[0].insertRule('.late3 { background: #2563eb; color: #fff; }', document.styleSheets[0].cssRules.length);
  document.styleSheets[0].insertRule('.late3:hover { background: #1d4ed8; }', document.styleSheets[0].cssRules.length);
  document.body.append(Object.assign(document.createElement('div'), {id: 'late3', className: 'late3', textContent: 'Inserted rule'}));
  document.querySelector('main').append(Object.assign(document.createElement('iframe'), {id: 'lateframe', src: '/frame', width: 200, height: 60}));
}, 1500);</script>
</body></html>`;
const cdn = `.cdn { color: #16a34a; background: #18181b; padding: 2px 6px; }`;
const blockedCSS = `.grad { background-image: linear-gradient(90deg, #2563eb, #1d4ed8); box-shadow: 0 0 0 4px #93c5fd; color: #fff; padding: 8px; margin: 8px 0; }`;
// Pictures of every kind, for image recoloring.
/** Encodes RGBA pixels as a PNG. */
function png(width: number, height: number, pixel: (x: number, y: number) => [number, number, number, number]) {
  const crcTable = Array.from({length: 256}, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (bytes: Buffer) => { let c = 0xffffffff; for (const b of bytes) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Buffer) => { const head = Buffer.alloc(8); head.writeUInt32BE(data.length); head.write(type, 4); const tail = Buffer.alloc(4); tail.writeUInt32BE(crc(Buffer.concat([head.subarray(4), data]))); return Buffer.concat([head, data, tail]); };
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) raw.set(pixel(x, y), y * (width * 4 + 1) + 1 + x * 4);
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width); ihdr.writeUInt32BE(height, 4); ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
// A flat graphic: a blue square with a soft edge on white, transparent corners.
const flatPNG = png(64, 64, (x, y) => {
  if (x < 4 && y < 4) return [0, 0, 0, 0];
  const t = Math.min(1, Math.max(0, (x - 30) / 2));
  return [Math.round(37 + (255 - 37) * t), Math.round(99 + (255 - 99) * t), Math.round(235 + (255 - 235) * t), 255];
});
// A black wordmark with a white halo on a see-through banner: its anti-aliased edges spread over many grays.
const wordmarkPNG = png(160, 16, (x, y) => {
  const at = (x - 4) % 40, ramp = [255, 224, 192, 160, 128, 96, 64, 32];
  if (x < 4 || at >= 22 || y < 2 || y > 13) return [0, 0, 0, 0];
  const v = at < 8 ? ramp[at] : at < 14 ? 0 : ramp[21 - at];
  return [v, v, v, 255];
});
// A logo with a brand-colored mark and near-black lettering, see-through around both.
const markLogoPNG = png(160, 40, (x, y) => y < 8 || y >= 32 ? [0, 0, 0, 0] : x >= 4 && x < 44 ? [101, 205, 205, 255] : x >= 60 && x < 150 && x % 10 < 3 ? [9, 15, 22, 255] : [0, 0, 0, 0]);
const whitePNG = png(32, 32, () => [255, 255, 255, 255]);
// Light tiles with small logos in several dark colors, each too small to count as one of the picture's colors.
const logoMarks: [number, number, [number, number, number]][] = [[20, 20, [16, 16, 64]], [80, 20, [64, 16, 16]], [140, 20, [16, 64, 16]], [20, 70, [8, 8, 8]], [80, 70, [48, 32, 80]], [140, 70, [80, 48, 16]]];
const logoGridPNG = png(200, 100, (x, y) => {
  const mark = logoMarks.find(([mx, my]) => x >= mx && x < mx + 6 && y >= my && y < my + 5);
  return mark ? [...mark[2], 255] : [238, 238, 238, 255];
});
// A 1-pixel-wide gradient strip, repeated across a header as older sites do.
const stripPNG = png(1, 40, (x, y) => [37, Math.round(99 - y), Math.round(235 - y * 2), 255]);
// A photo: smooth light and noise in every pixel.
let seed = 7;
const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 60 - 30;
const photoPNG = png(96, 64, (x, y) => [180 + noise() - x, 120 + noise() + y, 60 + noise() + x / 2, 255].map(v => Math.max(0, Math.min(255, Math.round(v)))) as [number, number, number, number]);
// A bright photo, like a sunlit wall, for a white headline set on it.
const lightPhotoPNG = png(300, 80, (x, y) => [214 + noise() + (x % 37) / 3, 204 + noise() + (y % 11), 190 + noise() - (x % 23) / 2, 255].map(v => Math.max(0, Math.min(255, Math.round(v)))) as [number, number, number, number]);
// A shaded icon (a circle shaded across both directions) and a photo cut out in the same circle.
const inCircle = (x: number, y: number) => (x - 31.5) ** 2 + (y - 31.5) ** 2 <= 28 ** 2;
// Line art on a dark square: a gray used enough to count as one of its colors, and a few lighter
// pixels, like the bright core of a thin line, used too little to count.
const ringPNG = png(160, 160, (x, y) => y < 5 ? [160, 160, 160, 255] : y === 150 && x <= 30 ? [240, 240, 240, 255] : [16, 16, 16, 255]);
// A map in many zone colors on white, like a climate map.
const zones: [number, number, number, number][] = [[230, 30, 30, 255], [245, 150, 20, 255], [240, 220, 40, 255], [120, 200, 40, 255], [30, 160, 90, 255], [30, 190, 220, 255], [40, 80, 220, 255], [170, 50, 210, 255]];
const zonesPNG = png(200, 200, (x, y) => y < 40 ? [255, 255, 255, 255] : zones[Math.floor(x / 25)]);
// A photo of a person on a wide plain backdrop, like an error page's.
const backdropPhotoPNG = png(400, 200, (x, y) => x >= 170 && x < 250 && y >= 50 && y < 170 ? [Math.round(230 - (y - 50) * 1.2 + noise() / 4), Math.round(110 + (x - 170) * 0.8 + noise() / 4), Math.round(50 + (y - 50) * 0.5 + noise() / 4), 255] : [248, 249, 250, 255]);
// A sale banner: a flat color with a product photo on it, mostly two colors with fine detail in many.
const bannerPNG = png(400, 200, (x, y) => x >= 320 && x < 360 && y >= 40 && y < 100 ? [(x * 6) % 256, (y * 4) % 256, 140, 255] : x >= 200 && x < 320 && y >= 40 && y < 160 ? (x < 260 ? [245, 196, 0, 255] : [34, 34, 34, 255]) : [29, 107, 47, 255]);
const shadedPNG = png(64, 64, (x, y) => inCircle(x, y) ? [20 + x * 1.5, 80 + y * 1.6, 235, 255].map(Math.round) as [number, number, number, number] : [0, 0, 0, 0]);
const cutoutPNG = png(64, 64, (x, y) => inCircle(x, y) ? [180 + noise() - x, 120 + noise() + y, 60 + noise() + x / 2, 255].map(v => Math.max(0, Math.min(255, Math.round(v)))) as [number, number, number, number] : [0, 0, 0, 0]);
// An animated graphic: two frames, the second mirrored, each shown for 200ms, looping forever.
const flatFrame = (mirror: boolean) => png(64, 64, (x, y) => (mirror ? x >= 34 : x < 30) ? [37, 99, 235, 255] : [255, 255, 255, 255]);
const animatedPNG = (() => {
  const chunksOf = (file: Buffer) => { const list: {type: string; data: Buffer}[] = []; for (let at = 8; at < file.length;) { const length = file.readUInt32BE(at); list.push({type: file.toString('latin1', at + 4, at + 8), data: file.subarray(at + 8, at + 8 + length)}); at += 12 + length; } return list; };
  const chunk = (type: string, data: Buffer) => { const head = Buffer.alloc(8); head.writeUInt32BE(data.length); head.write(type, 4); const tail = Buffer.alloc(4); tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data]))); return Buffer.concat([head, data, tail]); };
  const [a, b] = [flatFrame(false), flatFrame(true)].map(chunksOf);
  const control = (sequence: number) => { const data = Buffer.alloc(26); data.writeUInt32BE(sequence); data.writeUInt32BE(64, 4); data.writeUInt32BE(64, 8); data.writeUInt16BE(200, 20); data.writeUInt16BE(1000, 22); return chunk('fcTL', data); };
  const idat = (list: typeof a) => list.filter(c => c.type === 'IDAT').map(c => c.data);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', a[0].data), chunk('acTL', Buffer.from([0, 0, 0, 2, 0, 0, 0, 0])),
    control(0), ...idat(a).map(d => chunk('IDAT', d)),
    control(1), ...idat(b).map((d, i) => chunk('fdAT', Buffer.concat([Buffer.from([0, 0, 0, 2 + i]), d]))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
})();
// A graphic too wide to redraw at full size, and a photo too big to redraw at all.
const widePNG = png(5000, 40, x => x < 2500 ? [37, 99, 235, 255] : [255, 255, 255, 255]);
const pngChunk = (type: string, data: Buffer) => { const head = Buffer.alloc(8); head.writeUInt32BE(data.length); head.write(type, 4); const tail = Buffer.alloc(4); tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data]))); return Buffer.concat([head, data, tail]); };
const hugePNG = Buffer.concat([photoPNG.subarray(0, -12), pngChunk('hxPd', Buffer.alloc(21 * 1024 * 1024)), photoPNG.subarray(-12)]);
// An icon stack: one file, each icon shown when the address's fragment names it.
const stackSVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40" width="40" height="40"><style>g { display: none; } g:target { display: inline; }</style><g id="mark"><rect width="40" height="40" fill="#2563eb"/></g><g id="other"><rect width="40" height="40" fill="#f5c05a"/></g></svg>`;
// A logo like many sites draw: brand fills, a gradient, a shape with no fill (black), a mask and a stylesheet.
// A sprite of two separate drawings: a blue mark, and a wordmark drawn with no color of its own, so black.
const iconSheetSVG = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="80"><svg id="mark" width="100" height="40"><rect width="100" height="40" fill="#60a5fa"/></svg><svg id="wordmark" y="40" width="100" height="40"><rect width="100" height="40"/></svg></svg>`;
// A faint grid drawn over a box's own color, like a banner's texture: thin lines on a transparent field.
const gridSVG = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="60"><g stroke="#dcdcdc" stroke-width="1">${Array.from({length: 20}, (_, i) => `<line x1="${i * 20 + 0.5}" y1="0" x2="${i * 20 + 0.5}" y2="60"/>`).join('')}${Array.from({length: 3}, (_, i) => `<line x1="0" y1="${i * 20 + 0.5}" x2="400" y2="${i * 20 + 0.5}"/>`).join('')}</g><rect x="300" y="0" width="100" height="60" fill="#cfe3f5" fill-opacity="0.3"/></svg>`;
const logoSVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 40" width="100" height="40">
<style>.text-white { fill: #f5c05a; }</style>
<defs><linearGradient id="g"><stop offset="0" stop-color="#2563eb"/><stop offset="1" style="stop-color:#1d4ed8"/></linearGradient>
<mask id="m"><rect width="100" height="40" fill="#fff"/><circle cx="90" cy="20" r="6" fill="#000"/></mask></defs>
<rect width="40" height="40" fill="#2563eb"/>
<rect x="40" width="20" height="40" class="text-white"/>
<rect x="60" width="20" height="40"/>
<rect x="80" width="20" height="40" fill="url(#g)" mask="url(#m)"/>
</svg>`;
const spriteSVG = `<svg xmlns="http://www.w3.org/2000/svg"><symbol id="dot" viewBox="0 0 10 10"><circle cx="5" cy="5" r="5" fill="#2563eb"/></symbol></svg>`;
const imagesPage = `<!doctype html><html><head><title>Images</title><link rel="icon" href="/img/flat.png?icon">
<style>
body { margin: 0; background: #ffffff; color: #18181b; font: 16px/1.5 sans-serif; }
main { padding: 16px; display: flex; flex-wrap: wrap; gap: 8px; align-items: start; }
.btn { background: #2563eb; color: #fff; padding: 8px; }
.sheetbg { width: 100px; height: 40px; background-image: image-set(url("img/logo.svg?set") 1x); }
.before::before { content: url("img/logo.svg?before"); }
.unused-on-this-page { background-image: url("img/never.png"); }
.cssbg { width: 64px; height: 64px; background: url("img/flat.png?css") 0 0 / 100% 100%; }
.menu.open::before { content: ""; display: block; width: 64px; height: 64px; background-image: url("img/flat.png?pseudo"); }
.later-bg { width: 64px; height: 64px; background-image: url("img/flat.png?later"); }
.stackbg { width: 40px; height: 40px; background: url("img/stack.svg#mark"); }
.strip { width: 120px; height: 40px; background: url("img/strip.png") repeat-x; }
.dense { content: url("img/flat.png?dense"); }
.denseset { content: image-set(url("/img/flat.png?set1") 1x, url("/img/white.png?set2") 2x); }
.themed { content: url("/img/logo.svg?light"); }
.themed.night { content: url("/img/white.png?night"); }
.denseonly { content: -webkit-image-set(url("/img/flat.png?only") 2x); }
.tiled { width: 120px; height: 40px; background: url("img/flat.png?tile") 10px 0 / 32px 32px repeat-x; }
.hero { width: 64px; height: 64px; background: url("img/flat.png?hero") center / cover; }
</style></head><body><main>
<span class="btn">Brand</span>
<img id="logo" src="/img/logo.svg" width="100" height="40" alt="Logo">
<img id="flat" src="/img/flat.png" width="64" height="64" alt="">
<img id="imagemap" src="/img/flat.png?imagemap" usemap="#regions" width="64" height="64" alt=""><map name="regions"><area shape="rect" coords="0,0,32,64" href="#" alt="West"></map>
<img id="zones" src="/img/zones.png" width="200" height="200" alt="Climate zones">
<img id="backdropphoto" src="/img/backdrop.png" width="400" height="200" alt="">
<img id="salebanner" src="/img/banner.png" width="400" height="200" alt="Up to 45% off tools">
<div id="menu" class="menu"></div>
<svg id="svgpic" width="64" height="64" xmlns:xlink="http://www.w3.org/1999/xlink"><image width="64" height="64" xlink:href="/img/flat.png?xlink"/></svg>
<img id="photo" src="/img/photo.png" width="96" height="64" alt="">
<img id="wide" src="/img/wide.png" width="500" height="4" alt="">
<div style="width:0;height:0;overflow:hidden"><img id="wideauto" src="/img/wide.png?auto" alt=""></div>
<img id="animated" src="/img/animated.png" width="64" height="64" alt="">
<img id="ring" src="/img/ring.png" width="160" height="160" alt="">
<img id="shaded" src="/img/shaded.png" width="64" height="64" alt="">
<img id="cutout" src="/img/cutout.png" width="64" height="64" alt="">
<img id="huge" src="/img/huge.png" width="96" height="64" alt="">
<picture><source srcset="/img/flat.png?a 1x, /img/flat.png?b 2x"><img id="pic" src="/img/flat.png?c" width="64" height="64" alt=""></picture>
<picture><source media="(min-width: 800px)" srcset="/img/flat.png?wide"><img id="art" src="/img/white.png?narrow" width="64" height="64" alt=""></picture>
<img id="srcset" srcset="/img/logo.svg?one 1x, data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='10'%20height='10'%3E%3Crect%20width='10'%20height='10'%20fill='%232563eb'/%3E%3C/svg%3E 2x" width="100" height="40" alt="">
<div id="cssbg" class="cssbg"></div>
<div id="tiled" class="tiled"></div>
<div id="strip" class="strip"></div>
<img id="dense2x" srcset="/img/flat.png?retina 2x" alt="">
<img id="stack" src="/img/stack.svg#mark" width="40" height="40" alt=""><div id="stackbg" class="stackbg"></div>
<img id="dense" class="dense" src="/img/white.png?dense" width="64" height="64" alt="">
<picture><source media="(max-width: 600px)" srcset="/img/white.png?narrow"><img id="artdir" src="/img/flat.png?wide" width="64" height="64" alt=""></picture>
<img id="denseset" class="denseset" src="/img/white.png?denseset" width="64" height="64" alt="">
<img id="product" width="100" height="100" alt="">
<script>{
  // A product photo on a plain white studio background, saved as JPEG.
  const canvas = Object.assign(document.createElement('canvas'), {width: 200, height: 200}), x = canvas.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, 200, 200);
  const shade = x.createRadialGradient(85, 80, 5, 100, 100, 70);
  shade.addColorStop(0, '#8a9a5a'); shade.addColorStop(0.6, '#4d5a2a'); shade.addColorStop(1, '#262d12');
  x.fillStyle = shade; x.beginPath(); x.ellipse(100, 105, 60, 80, 0, 0, Math.PI * 2); x.fill();
  const image = x.getImageData(0, 0, 200, 200);
  let seed = 7;
  for (let i = 0; i < image.data.length; i += 4) {
    if (image.data[i] > 240) continue;
    for (let k = 0; k < 3; k++) { seed = (seed * 16807) % 2147483647; image.data[i + k] = Math.max(0, Math.min(255, image.data[i + k] + (seed / 2147483647) * 24 - 12)); }
  }
  x.putImageData(image, 0, 0);
  canvas.toBlob(blob => { document.getElementById('product').src = URL.createObjectURL(blob); }, 'image/jpeg', 0.9);
  // Album art: a flat cover saved as JPEG, and a flat logo saved the same way.
  const flat = (id, w, h, draw) => {
    const c = Object.assign(document.createElement('canvas'), {width: w, height: h}), g = c.getContext('2d');
    draw(g);
    c.toBlob(blob => { document.getElementById(id).src = URL.createObjectURL(blob); }, 'image/jpeg', 0.9);
  };
  flat('cover', 300, 300, g => { g.fillStyle = '#2b7fd6'; g.fillRect(0, 0, 300, 300); g.fillStyle = '#e8b21c'; g.fillRect(140, 60, 20, 180); g.fillRect(100, 110, 100, 20); });
  // A page design with black-and-white photos on a pale pink background, saved as PNG.
  const page = Object.assign(document.createElement('canvas'), {width: 200, height: 260}), pg = page.getContext('2d');
  pg.fillStyle = '#ece4e6'; pg.fillRect(0, 0, 200, 260);
  for (const top of [40, 150]) {
    const light = pg.createRadialGradient(120, top + 40, 5, 120, top + 40, 90);
    light.addColorStop(0, '#f0f0f0'); light.addColorStop(0.5, '#777777'); light.addColorStop(1, '#111111');
    pg.fillStyle = light; pg.fillRect(40, top, 160, 95);
  }
  page.toBlob(blob => { document.getElementById('grayphotos').src = URL.createObjectURL(blob); }, 'image/png');
  // An ad banner saved as PNG: a soft glow on navy with bright words, and a flat one of the same size.
  const png = (id, w, h, draw) => {
    const c = Object.assign(document.createElement('canvas'), {width: w, height: h}), g = c.getContext('2d');
    draw(g);
    c.toBlob(blob => { document.getElementById(id).src = URL.createObjectURL(blob); }, 'image/png');
  };
  png('banner', 400, 120, g => {
    g.fillStyle = '#0a1020'; g.fillRect(0, 0, 400, 120);
    const glow = g.createRadialGradient(300, 60, 4, 300, 60, 200);
    glow.addColorStop(0, '#1d4f7a'); glow.addColorStop(1, '#0a1020');
    g.fillStyle = glow; g.fillRect(0, 0, 400, 120);
    g.fillStyle = '#5eead4'; g.fillRect(20, 30, 150, 18); g.fillRect(20, 60, 110, 18);
  });
  png('flatbanner', 400, 120, g => { g.fillStyle = '#ffffff'; g.fillRect(0, 0, 400, 120); g.fillStyle = '#2563eb'; g.fillRect(20, 30, 150, 18); g.fillRect(20, 60, 110, 18); });
  flat('jpeglogo', 240, 60, g => { g.fillStyle = '#ffffff'; g.fillRect(0, 0, 240, 60); g.fillStyle = '#2563eb'; g.fillRect(10, 10, 60, 40); g.fillRect(90, 20, 140, 20); });
}</script>
<img id="cover" width="150" height="150" alt=""><img id="banner" width="200" height="60" alt=""><img id="flatbanner" width="200" height="60" alt=""><img id="grayphotos" width="100" height="130" alt=""><img id="jpeglogo" width="120" height="30" alt="">
<img id="revoked" width="64" height="64" alt="">
<script>fetch('/img/logo.svg?revoked').then(r => r.blob()).then(blob => {
  const img = document.getElementById('revoked'), url = URL.createObjectURL(blob);
  img.onload = () => URL.revokeObjectURL(url);
  img.src = url;
});</script>
<img id="themed" class="themed" src="/img/flat.png?themed" width="64" height="64" alt="">
<img id="denseonly" class="denseonly" src="/img/white.png?denseonly" alt="">
<div class="hero"><span id="onhero" style="color:#18181b">Hi</span></div>
<div id="sheetbg" class="sheetbg"></div>
<span id="before" class="before"></span>
<svg id="sprite" width="20" height="20"><use href="/img/sprite.svg#dot"/></svg>
<object id="obj" data="/img/logo.svg?obj" type="image/svg+xml" width="100" height="40"></object>
<img id="blockedimg" src="BLOCKED/img/flat.png" width="64" height="64" alt="">
<video id="video" width="96" height="64" poster="/img/photo.png?poster"></video>
<canvas id="canvas" width="40" height="40"></canvas>
<x-pictures></x-pictures>
<img id="swapped" src="/img/flat.png?first" width="64" height="64" alt="">
<img id="silhouette" src="/img/flat.png?white" width="32" height="32" style="filter: brightness(0) invert(1) drop-shadow(0 0 1px #000)" alt="">
<div id="darkbar" style="position:relative;background:#101010;padding:8px;width:48px"><canvas width="64" height="48" style="position:absolute;inset:0;width:100%;height:100%"></canvas><img id="darksilhouette" src="/img/flat.png?darkbar" width="32" height="32" style="position:relative;filter: brightness(0) invert(1)" alt=""></div>
</main>
<img id="lazy" loading="lazy" src="/img/flat.png?lazy" width="64" height="64" style="display:block;margin-top:2400px" alt="">
<script>customElements.define('x-pictures', class extends HTMLElement {
  constructor() { super(); this.attachShadow({mode: 'open'}).innerHTML = '<img id="inner" src="/img/logo.svg?shadow" width="100" height="40" alt="">'; }
});
const c = document.getElementById('canvas').getContext('2d'); c.fillStyle = '#c05030'; c.fillRect(0, 0, 40, 40);</script>
</body></html>`;
// A plain page for checking the dock's own interface.
// A page a dialog holds in place: its body is fixed while the dialog is open, so the page scrolls no
// further than the window, and a large dark band in it covers most of that.
const lockedPage = `<!doctype html><html lang="en"><head><title>Locked</title></head><body style="position:fixed;width:100%;margin:0;background:#ffffff;color:#18181b;font:16px system-ui"><main style="padding:24px"><h1>Top stories</h1><p>Plain text on a white page.</p></main><section style="background:#111111;color:#ffffff;height:900px;padding:24px"><h2>Watch the latest video stories from around the world tonight</h2><h2>Watch the latest video stories from around the world tonight</h2><h2>Watch the latest video stories from around the world tonight</h2><h2>Watch the latest video stories from around the world tonight</h2><h2>Watch the latest video stories from around the world tonight</h2><h2>Watch the latest video stories from around the world tonight</h2><h2>Watch the latest video stories from around the world tonight</h2><h2>Watch the latest video stories from around the world tonight</h2><h2>Watch the latest video stories from around the world tonight</h2><h2>Watch the latest video stories from around the world tonight</h2><h2>Watch the latest video stories from around the world tonight</h2><h2>Watch the latest video stories from around the world tonight</h2></section><div style="height:2400px">More stories</div><div id="backdrop" style="position:fixed;inset:0;background:rgba(0,0,0,.4)"><div style="position:fixed;left:30%;top:30%;background:#ffffff;padding:24px">Legal terms</div></div></body></html>`;
// A dark page whose headline is over a video, but on a page-colored layer drawn over the video with a round window
// cut in it, so the video shows only on the right.
const faintPage = `<!doctype html><html lang="en"><head><title>Faint</title><style>#field::placeholder{color:#757575}#faintfield::placeholder{color:rgba(0,0,0,.55)}</style></head><body style="margin:0;background:#ffffff;color:#18181b;font:16px system-ui"><p>Plain text on a white page.</p><p id="caption" style="color:rgba(0,0,0,.55)">A see-through caption</p><div id="gradient" style="background:linear-gradient(90deg,#2563eb,#1e40af);color:#ffffff;padding:1px 0"><p id="ongradient">Text all the way along a gradient, from one side of the window to the other, in white letters on blue that change to another blue</p></div><div style="background:#f4f4f5;padding:24px"><input id="field" placeholder="Search" style="border:0;background:#ffffff"><input id="faintfield" placeholder="Search" style="border:0;background:transparent"></div></body></html>`;
const canvasPage = `<!doctype html><html lang="en"><head><title>Canvas</title></head><body style="margin:0;background:#ffffff;color:#18181b;font:16px system-ui"><p>Plain text on a white page.</p><div style="position:relative;width:600px;height:260px"><div id="undercanvas" style="position:absolute;inset:0;background:radial-gradient(#ffa577,#a960ee)"></div><div style="position:relative;z-index:1"><canvas width="600" height="160" style="position:absolute;left:0;top:50px"></canvas></div></div><div style="position:relative;width:600px;height:260px"><div id="overcanvas" style="position:absolute;inset:0;z-index:2;background:radial-gradient(#ffa577,#a960ee)"></div><canvas width="600" height="160" style="position:absolute;left:0;top:50px"></canvas></div></body></html>`;
const videoHeroPage = `<!doctype html><html lang="en"><head><title>Video hero</title></head><body style="margin:0;background:#000000;color:#ffffff;font:16px system-ui"><p>Plain white text on a black page, for reading.</p><section style="position:relative;height:420px"><video width="400" height="420" style="position:absolute;left:260px;top:0;background:#333"></video><div style="position:absolute;left:260px;top:0;width:400px;height:420px;background:#000000;-webkit-mask-image:radial-gradient(circle at 75% 50%, transparent 120px, #000 121px);mask-image:radial-gradient(circle at 75% 50%, transparent 120px, #000 121px)"></div><h2 id="videohead" style="position:relative;width:640px;margin:0;padding-top:40px;font:800 40px/1.2 system-ui;color:#ffffff;white-space:nowrap">The ultimate home of music<br>for<br>fans</h2></section><p>More white text on the black page.</p></body></html>`;
const blank = `<!doctype html><html lang="en"><head><title>Blank</title><meta name="viewport" content="width=device-width"><style>html { background: #ffffff; } body { margin: 0; min-height: 100vh; background: #ffffff; color: #18181b; font: 16px/1.5 system-ui, sans-serif; } main { padding: 24px; } .btn { display: inline-block; background: #2563eb; color: #fff; padding: 12px 24px; }</style></head><body><main><h1>Plain page</h1><p>Some text to recolor.</p><span class="btn">Button</span></main></body></html>`;
const cspPage = `<!doctype html><html lang="en"><head><title>Policy</title></head><body style="background:#fff;color:#18181b"><img id="logo" src="/img/logo.svg?csp" width="100" height="40" alt="Logo"><object id="obj" data="/img/logo.svg?cspobj" type="image/svg+xml" width="100" height="40"></object><div id="bg" style="width:64px;height:64px;background-image:url('/img/flat.png?cspbg')"></div></body></html>`;
// A gray page whose only color is its logo.
const paleLedPage = `<!doctype html><html lang="en"><head><title>Pale</title></head><body style="margin:0;background:#ffffff;color:#18181b;font:16px system-ui"><section style="background:#e8f1ff;height:600px;padding:24px"><h1>Build a site</h1><a id="paleledbutton" href="#" style="display:inline-block;background:#166aea;color:#ffffff;padding:8px 24px;border-radius:24px">Start for free</a></section><p>Plain text on a white page.</p></body></html>`;
const fieldLabelPage = `<!doctype html><html lang="en"><head><title>Field</title></head><body style="margin:0;background:#000000;color:#ffffff;font:16px system-ui"><div style="position:relative;width:400px;height:140px"><img alt="" src="/img/photo.png?field" style="position:absolute;inset:0;width:100%;height:100%"><div style="position:absolute;left:24px;top:40px;width:300px;height:56px"><div style="position:absolute;inset:0;background:rgba(22,22,22,.7);border-radius:4px"></div><label id="floatlabel" style="position:absolute;left:16px;top:18px;color:rgba(255,255,255,.7)">Email address</label></div></div><h1>Unlimited movies</h1><p>Plain text on a black page.</p></body></html>`;
const tintedPage = `<!doctype html><html lang="en"><head><title>Verification</title></head><body style="margin:0;background:#fff1e5;color:#33302e;font:16px system-ui;padding:24px"><h1 style="color:#000000">Financial Daily</h1><h2>Security verification</h2><p id="tintedtext">Reviewing the security of your connection. For help visit <a href="#" style="color:#0d7680">help.example.com</a>.</p><div id="tintedbox" style="background:#f2dfce;padding:24px;width:700px;color:#4d4845">The following information can help our support team.</div></body></html>`;
const controlsPage = `<!doctype html><html lang="en"><head><title>Controls</title><style>:root{accent-color:#2563eb}</style></head><body style="margin:0;background:#ffffff;color:#111827;font:16px system-ui;padding:24px"><p><input id="rng" type="range" value="30"> <progress id="prog" value="60" max="100"></progress> <label><input id="check" type="checkbox" checked> Remember me</label></p><p><a href="#" style="display:inline-block;background:#2563eb;color:#ffffff;padding:10px 16px">Get started</a></p></body></html>`;
const badgesPage = `<!doctype html><html lang="en"><head><title>Badges</title><style>.badge{display:inline-block;padding:2px 8px;border-radius:999px;font-size:12px}</style></head><body style="margin:0;background:#ffffff;color:#111827;font:16px system-ui;padding:24px"><p><span id="okbadge" class="badge" style="background:#dcfce7;color:#166534">Passing</span> <span id="warnbadge" class="badge" style="background:#fef9c3;color:#854d0e">Flaky</span> <span id="errbadge" class="badge" style="background:#fee2e2;color:#991b1b">Failing</span></p><nav style="width:240px"><a href="#" style="display:block;color:#1d4ed8;padding:6px 12px">Installation</a><a id="navsel" href="#" style="display:block;background:#ecf4fe;color:#1d4ed8;padding:6px 12px">Quick start</a><a href="#" style="display:block;color:#1d4ed8;padding:6px 12px">Thinking in components</a></nav><div id="outlined" style="border:1px solid #bfdbfe;padding:16px;width:600px;margin-bottom:8px">A card with a pale blue border.</div><div id="callout" style="background:#eef8f0;border:1px solid #bfe3c6;padding:20px;width:700px;color:#111827">Baseline: widely available across browsers.</div><p><a href="#" style="display:inline-block;background:#1a7f37;color:#ffffff;padding:16px 32px;font-size:20px">Get started</a></p><p>Search results with <mark id="hit" style="background:#fff3a3">highlighted words</mark> in them.</p><div style="height:6000px"></div></body></html>`;
const navyPage = `<!doctype html><html lang="en"><head><title>Navy</title></head><body style="margin:0;background:#0b1d3a;color:#e8eef7;font:16px system-ui;padding:24px"><h1 style="color:#ffffff">Navy Company</h1><p>Plain words on a navy page.</p><div id="navypanel" style="background:#13284d;padding:24px;width:700px">A panel a shade lighter than the page.</div><a id="navybutton" href="#" style="display:inline-block;margin-top:16px;background:#ffb000;color:#0b1d3a;padding:10px 16px">Get started</a></body></html>`;
const underlinePage = `<!doctype html><html lang="en"><head><title>News</title></head><body style="margin:0;background:#ffffff;color:#000000;font:18px system-ui;padding:24px"><div style="background:#a31f34;color:#ffffff;height:160px;padding:24px">Institute news</div><a href="#" style="display:inline-block;background:#ff1423;color:#ffffff;padding:10px 16px">Search</a><p>Like Plutarch's <a id="underlink" href="#" style="color:#000000;text-decoration:none;background-image:linear-gradient(rgba(0,0,0,0) calc(100% - 2px), #ff1423 0)">Ship of Theseus</a>, the network is rebuilt.</p></body></html>`;
const floatBannerPage = `<!doctype html><html lang="en"><head><title>Questions</title></head><body style="margin:0;background:#ffffff;color:#1f1f1f;font:16px system-ui;padding:24px"><h1>Newest questions</h1><div style="background:#0a95ff;color:#ffffff;width:700px;height:200px;padding:24px">Ask a question</div><p style="color:#0a95ff">Browse all tags</p><div style="height:6000px"></div><div id="floatbanner" style="position:fixed;left:16px;bottom:16px;width:410px;height:180px;background:#edf5fd;padding:16px;box-sizing:border-box">By continuing to use this website, you agree we can store cookies.</div></body></html>`;
const palePanelPage = `<!doctype html><html lang="en"><head><title>Panels</title></head><body style="margin:0;background:#ffffff;color:#1f1f1f;font:16px system-ui;padding:24px"><h1>Courses</h1><div style="background:#0056d2;color:#ffffff;width:700px;height:220px;padding:24px">Start, switch, or advance your career</div><a href="#" style="display:inline-block;background:#0056d2;color:#ffffff;padding:10px 16px">Join for free</a><p style="color:#0056d2">Browse all courses</p><div id="palepanel" style="background:#e3edfc;padding:24px;width:700px;height:360px"><h2>Most popular</h2><div id="panelcard" style="background:#ffffff;padding:16px">Data Analytics</div></div><span style="background:#fee2e2;color:#b91c1c;padding:2px 6px">New</span></body></html>`;
const carouselPage = `<!doctype html><html lang="en"><head><title>Carousel</title></head><body style="margin:0;background:#ffffff;color:#1f1f1f;font:16px system-ui"><h1>Gifts</h1><div style="width:300px;overflow:hidden"><div id="track" style="display:flex;width:600px"><div style="position:relative;width:300px;height:200px;flex:none"><img src="/img/photo.png?slidea" alt="" style="position:absolute;inset:0;width:100%;height:100%"><p style="position:relative;margin:0;padding:16px;color:#ffffff">Holiday shop</p></div><div style="position:relative;width:300px;height:200px;flex:none"><img src="/img/photo.png?slideb" alt="" style="position:absolute;inset:0;width:100%;height:100%"><p id="nextslide" style="position:relative;margin:0;padding:16px;color:#ffffff">Home edit</p></div></div></div></body></html>`;
const coveredNavPage = `<!doctype html><html lang="en"><head><title>Covered</title></head><body style="margin:0;background:#ffffff;color:#000000;font:16px system-ui"><nav style="padding:12px"><a href="#" style="color:#000000"><span id="coveredlabel">Products</span></a></nav><div id="cookiebanner" style="position:fixed;top:0;left:0;right:0;height:80px;background:#1f1f1f;color:#ffffff;padding:12px">We use cookies.</div><h1>Platform</h1><p>Plain text on a white page.</p></body></html>`;
const shadowNavPage = `<!doctype html><html lang="en"><head><title>Shadow</title></head><body style="margin:0;background:#ffffff;color:#000000;font:16px system-ui"><top-nav></top-nav><h1>Library</h1><p>Plain text on a white page.</p><script>customElements.define('top-nav', class extends HTMLElement { constructor() { super(); this.attachShadow({mode: 'open'}).innerHTML = '<nav style="background:#222222;padding:12px"><a href="#" style="color:#ffffff"><span id="shadowlabel">Texts</span></a></nav>'; } });</script></body></html>`;
const ghostImagePage = `<!doctype html><html lang="en"><head><title>Ghost</title></head><body style="margin:0;background:#ffffff;color:#000000;font:16px system-ui"><h1 id="ghosttext">New on the store</h1><p>Plain text on a white page.</p><div style="position:relative;height:200px;overflow:hidden"><img alt="" loading="lazy" style="position:fixed;inset:0;width:100%;height:100%"></div></body></html>`;
const thirdButtonPage = `<!doctype html><html lang="en"><head><title>Third</title></head><body style="margin:0;background:#ffffff;color:#18181b;font:16px system-ui"><section style="background:#dc2626;color:#ffffff;height:300px;padding:24px">Sale</section><section style="background:#16a34a;color:#ffffff;height:200px;padding:24px">Fresh</section><p>Plain text on a white page. <a id="thirdbutton" href="#" style="display:inline-block;background:#166aea;color:#ffffff;padding:8px 24px;border-radius:24px">Start for free</a></p></body></html>`;
// A page with one brand color: a blue button and blue links carry it, one muted link in another hue is
// too faint to count, and a gray card has no color at all.
const fewColorsPage = `<!doctype html><html lang="en"><head><title>Few colors</title></head><body style="margin:0;background:#ffffff;color:#18181b;font:16px system-ui;padding:24px"><h1>Field notes</h1><p>Plain text on a white page, with <a id="bluelink" href="#" style="color:#2563eb">a blue link</a> and <a id="faintlink" href="#" style="color:#6f4d6b">a muted one</a>.</p><a id="bluebutton" href="#" style="display:inline-block;background:#2563eb;color:#ffffff;padding:12px 32px">Read the notes</a><div id="graycard" style="margin-top:24px;background:#e4e4e7;width:320px;height:120px;padding:16px">A gray card.</div><div id="chart" style="display:flex;gap:4px;margin-top:24px;width:max-content">${'<i style="display:block;width:12px;height:12px;background:#2563eb"></i>'.repeat(12)}</div></body></html>`;
const grayOnlyPage = `<!doctype html><html lang="en"><head><title>Gray only</title></head><body style="margin:0;background:#f4f4f5;color:#27272a;font:16px system-ui;padding:24px"><h1>Minutes</h1><p>Plain gray text on a gray page.</p><div style="background:#e4e4e7;padding:16px;width:320px">A gray card.</div></body></html>`;
const neutralPage = `<!doctype html><html lang="en"><head><title>Gray</title><style>.mark { content: url("/img/logo.svg?day"); } .night .mark, .badge { content: url("/img/flat.png?night"); }</style></head><body style="background:#f4f4f5;color:#27272a;font:16px system-ui"><img id="logo" src="/img/logo.svg?neutral" width="100" height="40" alt="Logo"><p>Plain gray text.</p><img class="mark" id="mark" src="/img/white.png?mark" width="64" height="64" alt=""><img class="badge" src="/img/white.png?badge" width="16" height="16" alt=""></body></html>`;
// A long page for dragging a color, with a drawing that replaces its shapes many times a second, as
// animated characters do. After each frame is drawn, the page notes the color the newest shape had in it.
const animatedPage = `<!doctype html><html lang="en"><head><title>Animated</title><style>:root{--brand:#2563eb}.go{background:var(--brand);color:#fff;border:0;padding:8px 24px}.row{border-bottom:1px solid #e4e4e7;color:#52525b}</style></head><body style="margin:0;background:#ffffff;color:#18181b;font:16px system-ui;padding:24px"><h1>Lesson</h1><button class="go" id="go">Start</button> <span id="tag" style="background:#dbeafe;color:#1d4ed8">New</span> <img id="mark" alt="" width="40" height="40" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='40' height='40'%3E%3Crect width='40' height='40' fill='%232563eb'/%3E%3C/svg%3E"><svg id="character" width="80" height="80" viewBox="0 0 80 80"></svg><div id="rows"></div><script>
document.getElementById('rows').innerHTML = '<div class="row"><b>Word</b> <span>meaning</span></div>'.repeat(2000);
window.drawn = [];
const character = document.getElementById('character');
let last = 0;
const draw = (time) => {
  if (time - last > 80) {
    last = time;
    character.innerHTML = '<g><path d="M0 0h80v80H0z" fill="#2563eb"/></g>';
    const shape = character.querySelector('path');
    requestAnimationFrame(() => setTimeout(() => { if (shape.isConnected) window.drawn.push(getComputedStyle(shape).fill); }));
  }
  requestAnimationFrame(draw);
};
requestAnimationFrame(draw);
// A whole drawing arriving at once, whose shapes get their colors a frame later, as animation players do.
window.arrive = () => new Promise((resolve) => {
  const cast = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  cast.setAttribute('viewBox', '0 0 80 80'); cast.setAttribute('width', '80'); cast.setAttribute('height', '80');
  cast.innerHTML = '<path d="M0 0h80v80H0z" fill="#2563eb"/>'.repeat(1500) + '<path class="later" d="M0 0h80v80H0z"/>'.repeat(20);
  document.querySelector('h1').after(cast);
  const seen = new Set();
  let frames = 0;
  const look = () => {
    if (frames === 1) cast.querySelectorAll('.later').forEach((el) => el.setAttribute('fill', '#2563eb'));
    setTimeout(() => {
      cast.querySelectorAll('path').forEach((el) => seen.add(getComputedStyle(el).fill));
      ++frames < 40 ? requestAnimationFrame(look) : (cast.remove(), resolve([...seen]));
    });
  };
  requestAnimationFrame(look);
});
</script></body></html>`;
const frame = `<!doctype html><body style="margin:0"><style>body { background: #fff; color: #18181b; } .fbtn { background: #2563eb; color: #fff; padding: 8px; }</style><div class="fbtn" id="fbtn">In a frame</div></body>`;
// The site on 127.0.0.1, a CDN on localhost that allows cross-origin reads, and one on
// blocked.localhost that doesn't (and also serves a cross-origin frame).
// A fourth server, on another port of blocked.localhost, is the site's picture server: it serves a
// signed-in picture only with the cookie the site's page sets, and allows no cross-origin reads.
const servers = await Promise.all(['site', 'cdn', 'blocked', 'pictures'].map(kind => new Promise<{url: string; close: () => void}>(resolve => {
  const server = createServer((req, res) => {
    if (kind === 'cdn') { res.writeHead(200, {'content-type': 'text/css', 'access-control-allow-origin': '*'}); return res.end(cdn); }
    // Like many image hosts, it refuses pictures to requests that don't come from the site's pages.
    if (kind === 'pictures' && req.url === '/img/guarded.png') {
      const fromSite = req.headers.referer === `${blockedURL}/`;
      res.writeHead(fromSite ? 200 : 403, {'content-type': 'image/png'});
      return res.end(fromSite ? flatPNG : '');
    }
    if (kind === 'pictures') {
      const signedIn = /(^|;\s*)hx=1(;|$)/.test(req.headers.cookie ?? '');
      res.writeHead(signedIn ? 200 : 403, {'content-type': 'image/png'});
      return res.end(signedIn ? flatPNG : '');
    }
    if (kind === 'blocked' && req.url === '/signed-in') {
      res.writeHead(200, {'content-type': 'text/html', 'set-cookie': 'hx=1; Path=/'});
      return res.end(`<!doctype html><html lang="en"><head><title>Signed in</title></head><body style="background:#fff"><img id="avatar" src="${picturesURL}/img/avatar.png" width="64" height="64" alt="Avatar"><img id="guarded" src="${picturesURL}/img/guarded.png" width="64" height="64" alt=""></body></html>`);
    }
    const path = (req.url ?? '').split('?')[0];
    if (path === '/img/flat.png') { res.writeHead(200, {'content-type': 'image/png'}); return res.end(flatPNG); }
    if (path === '/img/banner.png') { res.writeHead(200, {'content-type': 'image/png'}); return res.end(bannerPNG); }
    if (path === '/img/backdrop.png') { res.writeHead(200, {'content-type': 'image/png'}); return res.end(backdropPhotoPNG); }
    if (path === '/img/zones.png') { res.writeHead(200, {'content-type': 'image/png'}); return res.end(zonesPNG); }
    if (path === '/img/strip.png') { res.writeHead(200, {'content-type': 'image/png'}); return res.end(stripPNG); }
    if (path === '/img/logogrid.png') { res.writeHead(200, {'content-type': 'image/png'}); return res.end(logoGridPNG); }
    // A site's error page served in place of a missing picture.
    if (path === '/img/missing.jpg') { res.writeHead(200, {'content-type': 'text/html'}); return res.end('<!doctype html><title>Not found</title><p>Not found</p>'); }
    if (path === '/img/wordmark.png') { res.writeHead(200, {'content-type': 'image/png'}); return res.end(wordmarkPNG); }
    if (path === '/img/marklogo.png') { res.writeHead(200, {'content-type': 'image/png'}); return res.end(markLogoPNG); }
    if (path === '/img/white.png') { res.writeHead(200, {'content-type': 'image/png'}); return res.end(whitePNG); }
    if (path === '/img/ring.png') { res.writeHead(200, {'content-type': 'image/png'}); return res.end(ringPNG); }
    if (path === '/img/shaded.png') { res.writeHead(200, {'content-type': 'image/png'}); return res.end(shadedPNG); }
    if (path === '/img/cutout.png') { res.writeHead(200, {'content-type': 'image/png'}); return res.end(cutoutPNG); }
    // Sent with a generic type, as some servers do.
    if (path === '/img/animated.png') { res.writeHead(200, {'content-type': 'application/octet-stream'}); return res.end(animatedPNG); }
    if (path === '/img/wide.png') { res.writeHead(200, {'content-type': 'image/png'}); return res.end(widePNG); }
    if (path === '/img/huge.png') { res.writeHead(200, {'content-type': 'image/png'}); return res.end(hugePNG); }
    if (path === '/img/lightphoto.png') { res.writeHead(200, {'content-type': 'image/png'}); return res.end(lightPhotoPNG); }
    if (path === '/img/photo.png') { res.writeHead(200, {'content-type': 'image/png'}); return res.end(photoPNG); }
    if (path === '/img/stack.svg') { res.writeHead(200, {'content-type': 'image/svg+xml'}); return res.end(stackSVG); }
    if (path === '/img/iconsheet.svg') { res.writeHead(200, {'content-type': 'image/svg+xml'}); return res.end(iconSheetSVG); }
    if (path === '/img/grid.svg') { res.writeHead(200, {'content-type': 'image/svg+xml'}); return res.end(gridSVG); }
    if (path === '/img/logo.svg') { res.writeHead(200, {'content-type': 'image/svg+xml'}); return res.end(logoSVG); }
    if (path === '/img/sprite.svg') { res.writeHead(200, {'content-type': 'image/svg+xml'}); return res.end(spriteSVG); }
    if (path === '/images') { res.writeHead(200, {'content-type': 'text/html'}); return res.end(imagesPage.replaceAll('BLOCKED', blockedURL)); }
    // Pages whose policy refuses blob: documents in <object>, and one that also refuses data:.
    // A page that allows pictures only from its own server: no blob: or data: copies at all.
    if (path === '/csp-images' || path === '/csp-images-data') {
      res.writeHead(200, {'content-type': 'text/html', 'content-security-policy': `img-src 'self'${path === '/csp-images-data' ? ' data:' : ''}`});
      return res.end(cspPage);
    }
    if (path === '/csp-data' || path === '/csp-none') {
      res.writeHead(200, {'content-type': 'text/html', 'content-security-policy': `object-src 'self'${path === '/csp-data' ? ' data:' : ''}`});
      return res.end(cspPage);
    }
    if (req.url === '/faint') { res.writeHead(200, {'content-type': 'text/html'}); return res.end(faintPage); }
    if (req.url === '/canvas') { res.writeHead(200, {'content-type': 'text/html'}); return res.end(canvasPage); }
    if (req.url === '/videohero') { res.writeHead(200, {'content-type': 'text/html'}); return res.end(videoHeroPage); }
    if (req.url === '/locked') { res.writeHead(200, {'content-type': 'text/html'}); return res.end(lockedPage); }
    if (req.url === '/paleled') { res.writeHead(200, {'content-type': 'text/html'}); return res.end(paleLedPage); }
    if (req.url === '/fieldlabel') { res.writeHead(200, {'content-type': 'text/html'}); return res.end(fieldLabelPage); }
    if (req.url === '/carousel') { res.writeHead(200, {'content-type': 'text/html'}); return res.end(carouselPage); }
    if (req.url === '/controls') { res.writeHead(200, {'content-type': 'text/html'}); return res.end(controlsPage); }
    if (req.url === '/badges') { res.writeHead(200, {'content-type': 'text/html'}); return res.end(badgesPage); }
    if (req.url === '/navy') { res.writeHead(200, {'content-type': 'text/html'}); return res.end(navyPage); }
    // A deep purple page is tinted more strongly, though it is as dark.
    if (req.url === '/purple') { res.writeHead(200, {'content-type': 'text/html'}); return res.end(navyPage.replace('#0b1d3a', '#1e0b3a').replace('#13284d', '#2a1250')); }
    if (req.url === '/tinted') { res.writeHead(200, {'content-type': 'text/html'}); return res.end(tintedPage); }
    if (req.url === '/underline') { res.writeHead(200, {'content-type': 'text/html'}); return res.end(underlinePage); }
    if (req.url === '/floatbanner') { res.writeHead(200, {'content-type': 'text/html'}); return res.end(floatBannerPage); }
    if (req.url === '/palepanel') { res.writeHead(200, {'content-type': 'text/html'}); return res.end(palePanelPage); }
    if (req.url === '/coverednav') { res.writeHead(200, {'content-type': 'text/html'}); return res.end(coveredNavPage); }
    if (req.url === '/shadownav') { res.writeHead(200, {'content-type': 'text/html'}); return res.end(shadowNavPage); }
    if (req.url === '/ghostimage') { res.writeHead(200, {'content-type': 'text/html'}); return res.end(ghostImagePage); }
    if (req.url === '/thirdbutton') { res.writeHead(200, {'content-type': 'text/html'}); return res.end(thirdButtonPage); }
    if (req.url === '/neutral') { res.writeHead(200, {'content-type': 'text/html'}); return res.end(neutralPage); }
    if (req.url === '/frame') { res.writeHead(200, {'content-type': 'text/html'}); return res.end(frame); }
    if (req.url === '/fewcolors') { res.writeHead(200, {'content-type': 'text/html'}); return res.end(fewColorsPage); }
    if (req.url === '/animated') { res.writeHead(200, {'content-type': 'text/html'}); return res.end(animatedPage); }
    if (req.url === '/grayonly') { res.writeHead(200, {'content-type': 'text/html'}); return res.end(grayOnlyPage); }
    if (req.url === '/blank') { res.writeHead(200, {'content-type': 'text/html'}); return res.end(blank); }
    if (kind === 'blocked') { res.writeHead(200, {'content-type': 'text/css'}); return res.end(blockedCSS); }
    res.writeHead(200, {'content-type': 'text/html'}); res.end(page.replace('CDN', cdnURL).replaceAll('BLOCKED', blockedURL));
  }).listen(0, kind === 'blocked' || kind === 'pictures' ? '::' : '127.0.0.1', () => {
    const host = {site: '127.0.0.1', cdn: 'localhost', blocked: 'blocked.localhost', pictures: 'blocked.localhost'}[kind];
    resolve({url: `http://${host}:${(server.address() as any).port}`, close: () => server.close()});
  });
})));
const [site, cdnServer, blockedServer, picturesServer] = servers;
var cdnURL = cdnServer.url, blockedURL = blockedServer.url, picturesURL = picturesServer.url;

// Test copy of the extension with host access to the given sites and a fixed ID.
async function launch(hosts: string[]) {
  const dir = await mkdtemp(join(tmpdir(), 'hexmix-extension-'));
  await cp('extension', dir, {recursive: true});
  const {publicKey} = generateKeyPairSync('rsa', {modulusLength: 2048});
  const der = publicKey.export({type: 'spki', format: 'der'});
  const id = [...createHash('sha256').update(der).digest('hex').slice(0, 32)].map(c => String.fromCharCode(97 + parseInt(c, 16))).join('');
  const manifest = JSON.parse(await readFile('extension/manifest.json', 'utf8'));
  await writeFile(join(dir, 'manifest.json'), JSON.stringify({...manifest, key: der.toString('base64'), host_permissions: hosts}));
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    viewport: {width: 900, height: 900},
    args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`],
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  return {context, id};
}
const {context, id} = await launch(['http://127.0.0.1/*', 'http://localhost/*']);
const serviceWorker = async (ctx: BrowserContext): Promise<Worker> => ctx.serviceWorkers()[0] ?? ctx.waitForEvent('serviceworker');
const tabOf = async (ctx: BrowserContext, url: string): Promise<number> => (await serviceWorker(ctx)).evaluate(async u => (await chrome.tabs.query({})).find((t: any) => t.url?.startsWith(u)).id, url);
/** Does what clicking the toolbar icon does. */
const clickIcon = async (ctx: BrowserContext, tabId: number) => (await serviceWorker(ctx)).evaluate(async id => {
  // These checks are of the bar on the page unless a check has chosen another layout.
  if (!('layout' in await chrome.storage.local.get('layout'))) await chrome.storage.local.set({layout: 'strip'});
  await (globalThis as any).hexmixToggleDock(id);
}, tabId);
const dockOf = (target: Page) => target.locator('hexmix-dock');
/** The dock's color swatches, by name, without the free slot. */
const swatchesOf = (dock: ReturnType<typeof dockOf>) => dock.locator('button.swatch:not(.slot)').evaluateAll(els => els.map(el => el.getAttribute('aria-label')!.replace(' color', '')));
/** The brand role the dock's free slot gives a picked element: the first one the page doesn't use. */
async function freeRole(dock: ReturnType<typeof dockOf>) {
  const shown = await swatchesOf(dock);
  const label = (['Primary', 'Accent', 'Secondary'] as const).find(name => !shown.includes(name))!;
  return {label, role: label.toLowerCase() as 'primary' | 'accent' | 'secondary'};
}
async function openDock(ctx: BrowserContext, target: Page) {
  if (!(await dockOf(target).count())) await clickIcon(ctx, await tabOf(ctx, target.url()));
  await dockOf(target).getByRole('toolbar', {name: 'Hexmix'}).waitFor();
}
/** Waits for the page's body to reach a color, after previews and applies settle. */
const bodyIs = (target: Page, hex: string) => target.waitForFunction(h => { const [r, g, b] = getComputedStyle(document.body).backgroundColor.match(/\d+/g)!.map(Number); const [x, y, z] = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)); return Math.max(Math.abs(r - x), Math.abs(g - y), Math.abs(b - z)) <= 3; }, hex, {timeout: 5000});
const errors: string[] = [];
const policy = JSON.parse(await readFile('ui-policy.json', 'utf8'));
const reports: unknown[] = [];
// The dock is checked on a plain page at the policy's sizes, in both themes, in each state.
async function audit(target: Page, state: string) {
  for (const viewport of policy.viewports as {width: number; height: number}[]) {
    await target.setViewportSize(viewport);
    for (const colorScheme of ['light', 'dark'] as const) {
      await target.emulateMedia({colorScheme});
      await target.waitForTimeout(150);
      await target.locator('hexmix-dock').evaluate(host => Promise.allSettled(host.shadowRoot!.getAnimations().map(animation => animation.finished)));
      // The page's checks can't see into the dock's shadow root, so its fit is checked here.
      const overflow = await target.locator('hexmix-dock').evaluate(host => [...host.shadowRoot!.querySelectorAll('.glass, .panel, .dock button')].filter(el => { const r = el.getBoundingClientRect(); return r.width && (r.left < 0 || r.right > innerWidth || r.top < 0 || r.bottom > innerHeight); }).map(el => el.getAttribute('aria-label') ?? el.className));
      assert.deepEqual(overflow, [], `Dock fits ${viewport.width}px (${state})`);
      let report: unknown = null;
      try { await expectUI(target, {attach: async (_, a) => { report = JSON.parse(String(a?.body)); }}, policy); }
      finally { reports.push({state, viewport, colorScheme, report}); await writeFile(`${out}/ui.json`, JSON.stringify(reports, null, 2)); }
      await target.screenshot({path: `${out}/dock-${state}-${viewport.width}-${colorScheme}.png`});
    }
  }
  await target.emulateMedia({colorScheme: 'light'});
  await target.setViewportSize({width: 900, height: 900});
}
const distance = (a: string, b: string) => Math.max(...[1, 3, 5].map(i => Math.abs(parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16))));
const near = (actual: string, expected: string, label: string, tolerance = 3) => assert(distance(actual, expected) <= tolerance, `${label}: expected ${expected}, got ${actual}`);
const lightness = (c: string) => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)).reduce((a, b) => a + b);
const toHex = (value: string) => { const [r, g, b] = value.match(/[\d.]+/g)!.map(Number); return '#' + [r, g, b].map(v => Math.round(v).toString(16).padStart(2, '0')).join(''); };
const color = async (target: Page, selector: string, prop = 'background-color') => toHex(await target.locator(selector).evaluate((el, p) => getComputedStyle(el).getPropertyValue(p), prop));
const luminance = (hex: string) => { const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
/** The color of an image element's pixel at a fraction of its size, as the page draws it. */
const pixelOf = (target: Page, selector: string, fx: number, fy: number) => target.locator(selector).first().evaluate(async (img: HTMLImageElement, [fx, fy]) => {
  // A recolored image is drawn from its copy in CSS content; its src stays the page's.
  const probe = new Image(); probe.src = getComputedStyle(img).content.match(/url\("([^"]+)/)?.[1] ?? (img.currentSrc || img.src); await probe.decode();
  const w = img.width || probe.naturalWidth, h = img.height || probe.naturalHeight;
  const c = Object.assign(document.createElement('canvas'), {width: w, height: h}).getContext('2d')!;
  c.drawImage(probe, 0, 0, w, h);
  const [r, g, b] = c.getImageData(Math.floor(w * fx), Math.floor(h * fy), 1, 1).data;
  return '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
}, [fx, fy] as [number, number]);
const ratio = (a: string, b: string) => { const [x, y] = [luminance(a), luminance(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

try {
  const fixture = await context.newPage();
  fixture.on('pageerror', e => errors.push(e.message));
  await fixture.goto(site.url);
  const before = {body: await color(fixture, 'body'), btn: await color(fixture, '#btn'), cdn: await color(fixture, '#cdn', 'color')};
  assert.equal(before.body, '#ffffff');
  assert.equal(before.cdn, '#16a34a');
  await fixture.screenshot({path: `${out}/before.png`});

  // Clicking the icon opens the dock and recolors the page with the starting palette.
  await openDock(context, fixture);
  const dock = dockOf(fixture);
  await bodyIs(fixture, quickPickPresets[0].colors.background);
  assert(await dock.getByRole('button', {name: 'Restore original colors and close'}).isVisible(), 'The dock is open');

  await dock.getByRole('button', {name: /^Browse palettes/}).click();
  await dock.getByRole('button', {name: 'Apply After hours'}).click();
  await bodyIs(fixture, palette.background);
  await dock.getByRole('button', {name: /^Browse palettes, current: After hours/}).click();
  await fixture.waitForTimeout(200);

  // Variable-driven and HSL-triplet colors, neutrals and the main brand color.
  near(await color(fixture, 'body'), palette.background, 'Page background');
  // A pale panel whose only stronger shade of its hue is a thin border stays close to the page, not the
  // palette's full brand color.
  const panel = await color(fixture, '#palepanel'), page = await color(fixture, 'body');
  assert(ratio(panel, page) < 1.6, `A pale panel stays close to the page: ${panel} on ${page}`);
  // Text the page hides, like a video player's popups, doesn't decide the page's text color, so a
  // light gray border stays light.
  const searchBorder = await color(fixture, '#searchbox', 'border-top-color');
  assert(distance(searchBorder, palette.background) < distance(searchBorder, palette.text), `A light gray border stays light: ${searchBorder}`);
  // The SVG picture under the text is recolored too, and the text follows it.
  await fixture.waitForFunction(() => getComputedStyle(document.querySelector('#onpicture')!.previousElementSibling!).content.includes('blob:'), null, {timeout: 5000});
  await fixture.waitForTimeout(300);
  const pictureNow = await pixelOf(fixture, 'img:has(+ #onpicture)', 0.5, 0.1);
  const onPicture = await color(fixture, '#onpicture', 'color');
  assert(ratio(onPicture, pictureNow) >= 4.5, `Text on a recolored picture is readable on it: ${onPicture} on ${pictureNow}`);
  assert.equal(await color(fixture, '#onphoto', 'color'), '#ffffff', 'Text on a background photo keeps its color');
  assert.equal(await color(fixture, '#onphotobutton', 'border-top-color'), '#ffffff', 'The outline of a button on a background photo keeps its color with its text');
  // A menu laid over the hero's background photo, outside the hero, is on the photo too.
  assert.equal(await color(fixture, '#overphoto', 'color'), '#ffffff', 'A link laid over a background photo keeps its color');
  // So does a white logo there: the photo keeps its colors, and the logo was drawn for it.
  await fixture.locator('#photologo').scrollIntoViewIfNeeded();
  // The logo next to it on the page settles in the same pass.
  await fixture.locator('#navylogo').evaluate(async el => { el.scrollIntoView(); });
  await fixture.waitForFunction(() => getComputedStyle(document.getElementById('navylogo')!).content.includes('blob:'), null, {timeout: 8000});
  await fixture.locator('#photologo').scrollIntoViewIfNeeded();
  await fixture.waitForTimeout(2000);
  assert.equal(await pixelOf(fixture, '#photologo', 0.25, 0.5), '#ffffff', 'A logo laid over a background photo keeps its colors');
  // So does one inside a box whose background is that photo.
  await fixture.locator('#ancestorlogo').scrollIntoViewIfNeeded();
  await fixture.waitForTimeout(1000);
  assert.equal(await pixelOf(fixture, '#ancestorlogo', 0.25, 0.5), '#ffffff', 'A logo in a box with a background photo keeps its colors');
  // An icon font's glyph on a photo keeps its color, as text there does.
  await fixture.locator('#photoglyph').scrollIntoViewIfNeeded();
  await fixture.waitForTimeout(1000);
  const glyph = toHex(await fixture.locator('#photoglyph').evaluate(el => getComputedStyle(el, '::before').color));
  assert.equal(glyph, '#ffffff', 'An icon glyph laid over a photo keeps its color');
  assert.equal(toHex(await fixture.locator('#photoshape').evaluate(el => getComputedStyle(el).fill)), '#ffffff', 'An inline SVG shape laid over a photo keeps its color');
  assert.equal(await color(fixture, '#photooutline', 'border-top-color'), '#000000', 'The outline of a see-through button on a photo keeps its color');
  // A logo drawn as an element's CSS background, on a photo, keeps its colors.
  await fixture.locator('#bglogo').scrollIntoViewIfNeeded();
  await fixture.waitForTimeout(1500);
  const bgLogo = await fixture.locator('#bglogo').evaluate(el => getComputedStyle(el).backgroundImage);
  assert(bgLogo.includes('/img/logo.svg?bglogo'), `A CSS background logo on a photo keeps its colors: ${bgLogo.slice(0, 60)}`);
  const layerMark = await fixture.locator('#bglogo').evaluate(el => getComputedStyle(el, '::after').backgroundImage);
  assert(layerMark.includes('/img/logo.svg?wordmark'), `A wordmark a logo's ::after draws on a photo keeps its colors: ${layerMark.slice(0, 60)}`);
  // So does one drawn over a photo laid on a box's own background color, like a hero's video.
  // Text on a box with a faint recolored grid over its color stays readable on the box's new color.
  await fixture.locator('#gridbar').scrollIntoViewIfNeeded();
  await fixture.waitForFunction(() => getComputedStyle(document.querySelector('#gridbar')!).backgroundImage.includes('blob:') || getComputedStyle(document.querySelector('#gridbar')!).backgroundImage.includes('data:'), null, {timeout: 8000});
  await fixture.waitForTimeout(500);
  const [gridText, gridBox] = [await color(fixture, '#gridtext', 'color'), await color(fixture, '#gridbar')];
  assert(ratio(gridText, gridBox) >= 4.5, `Text on a faint grid stays readable: ${gridText} on ${gridBox}`);
  await fixture.locator('#herologo').scrollIntoViewIfNeeded();
  await fixture.waitForTimeout(1500);
  const heroLogo = await fixture.locator('#herologo').evaluate(el => getComputedStyle(el).backgroundImage);
  assert(heroLogo.includes('/img/logo.svg?herologo'), `A CSS logo over a hero photo keeps its colors: ${heroLogo.slice(0, 60)}`);
  const dataLogo = await fixture.locator('#datalogo').evaluate(el => decodeURIComponent(getComputedStyle(el).backgroundImage));
  assert(/<rect[^>]*fill=.#ffffff/i.test(dataLogo), `A logo written into the stylesheet over a hero photo keeps its colors: ${dataLogo.slice(0, 160)}`);
  // Text on a photo fitted into its box with contain, like an error page's, stays readable on the photo.
  await fixture.locator('#containtext').scrollIntoViewIfNeeded();
  await fixture.waitForTimeout(1500);
  const containText = await color(fixture, '#containtext', 'color');
  assert(ratio(containText, '#f8f9fa') >= 4.5, `Text on a contained photo stays readable: ${containText} on #f8f9fa`);
  // A logo over a canvas that can't be read, like an animated backdrop, follows the palette.
  await fixture.locator('#unreadlogo').scrollIntoViewIfNeeded();
  await fixture.waitForTimeout(1000);
  const backdropLogo = toHex(await fixture.locator('#unreadlogo').evaluate(el => getComputedStyle(el).fill));
  assert(ratio(backdropLogo, await color(fixture, 'body')) >= 3, `A logo over an unreadable canvas stays visible: ${backdropLogo}`);
  // A label on a see-through tinted button over a photo keeps its color, as text on the photo does.
  await fixture.locator('#tintlabel').scrollIntoViewIfNeeded();
  await fixture.waitForTimeout(1000);
  assert.equal(await color(fixture, '#tintlabel', 'color'), '#000000', 'A label on a see-through button over a photo keeps its color');
  // A gradient a photo draws over itself with ::before keeps its dark color under the white headline.
  await fixture.locator('#scrimcard').scrollIntoViewIfNeeded();
  await fixture.waitForTimeout(1000);
  const scrimLayer = await fixture.locator('#scrimcard').evaluate(el => getComputedStyle(el, '::before').backgroundImage);
  assert(scrimLayer.includes('rgb(0, 0, 0)'), `A photo's own gradient scrim keeps its color: ${scrimLayer}`);
  // So does one a box draws over the photo inside it.
  await fixture.locator('#fadehero').scrollIntoViewIfNeeded();
  await fixture.waitForTimeout(1000);
  const fadeLayer = await fixture.locator('#fadehero').evaluate(el => getComputedStyle(el, '::after').backgroundImage);
  assert(fadeLayer.includes('rgb(0, 0, 0)'), `A gradient a box lays over its own photo keeps its color: ${fadeLayer}`);
  // A backdrop drawn behind the box's contents isn't over its photo, and follows the palette.
  const gridLayer = await fixture.locator('#gridfade').evaluate(el => getComputedStyle(el, '::after').backgroundImage);
  assert(!gridLayer.includes('rgb(255, 255, 255)'), `A backdrop behind a box's photo follows the palette: ${gridLayer}`);
  // When the page restyles a bar, the icons in it are fitted to its new color.
  await fixture.locator('#restylebar').scrollIntoViewIfNeeded();
  await fixture.locator('#restylebar').evaluate(el => el.setAttribute('style', 'color:#ffffff;padding:12px;display:flex;gap:8px'));
  await fixture.waitForTimeout(1000);
  const [restyledIcon, restyledBar] = [toHex(await fixture.locator('#restyleicon').evaluate(el => getComputedStyle(el).fill)), await color(fixture, '#restylebar')];
  assert(ratio(restyledIcon, restyledBar) >= 3, `An icon stays visible on a bar the page restyles: ${restyledIcon} on ${restyledBar}`);
  // A label with an underline drawn as a thin background strip is read against its button.
  await fixture.locator('#underlinebtn').scrollIntoViewIfNeeded();
  await fixture.waitForTimeout(500);
  const [underlined, underlineButton] = [await color(fixture, '#underlinelabel', 'color'), await color(fixture, '#underlinebtn')];
  assert(ratio(underlined, underlineButton) >= 4.5, `A label with a drawn underline stays readable on its button: ${underlined} on ${underlineButton}`);
  // Text on a box whose picture turns out not to be one is checked against the box's color.
  await fixture.locator('#brokenbg').scrollIntoViewIfNeeded();
  await fixture.waitForFunction(() => getComputedStyle(document.getElementById('brokentext')!).color !== 'rgb(0, 0, 0)', null, {timeout: 8000}).catch(() => {});
  const [brokenText, brokenBg] = [await color(fixture, '#brokentext', 'color'), await color(fixture, '#brokenbg')];
  assert(ratio(brokenText, brokenBg) >= 4.5, `Text on a box with a broken picture stays readable: ${brokenText} on ${brokenBg}`);
  // A button on a photo laid over its section's background is checked against the photo, not the hidden background.
  assert.equal(await color(fixture, '#photobtn'), await color(fixture, '#greenchip'), 'A button on a photo takes its color\'s plain mapping');
  // A black wordmark with anti-aliased gray edges on a see-through banner is recolored like a logo, not kept as a photo.
  await fixture.locator('#wordmark').scrollIntoViewIfNeeded();
  await fixture.waitForFunction(() => getComputedStyle(document.getElementById('wordmark')!).content.includes('blob:'), null, {timeout: 8000}).catch(() => {});
  const wordmarkCore = await pixelOf(fixture, '#wordmark', 15 / 160, 0.5);
  assert(lightness(wordmarkCore) > 450, `A black wordmark turns light on a dark palette: ${wordmarkCore}`);
  // A solid bar laid over that photo takes the palette's colors, as nothing shows through it, and the logo on it stays visible.
  await fixture.waitForFunction(() => getComputedStyle(document.getElementById('ribbonlogo')!).content.includes('blob:'), null, {timeout: 8000});
  const ribbonLogo = await pixelOf(fixture, '#ribbonlogo', 0.25, 0.5);
  const ribbon = await fixture.evaluate(() => getComputedStyle(document.getElementById('ribbonlogo')!.parentElement!).backgroundImage);
  const ends = [...ribbon.matchAll(/rgb\((\d+), (\d+), (\d+)\)/g)].map((m) => `#${m.slice(1).map((v) => Number(v).toString(16).padStart(2, '0')).join('')}`);
  assert(ends.length === 2 && !ends.includes('#0f495c') && !ends.includes('#08141f'), `A solid bar over a photo is recolored: ${ribbon}`);
  assert(ends.every((end) => ratio(ribbonLogo, end) >= 3), `A logo on a gradient bar stays visible: ${ribbonLogo} on ${ribbon}`);
  await fixture.evaluate(() => scrollTo(0, 0));
  assert.equal(await color(fixture, '#onlightphoto', 'color'), '#ffffff', 'A headline on a bright photo keeps its color');
  // A photo the page can't read that's cropped to fill its box, like a hero, is solid under the text on it.
  assert.equal(await color(fixture, '#oncover', 'color'), '#18181b', 'A link on a hero photo the page cannot read keeps its color');
  // Its solid end, which hides the video, may take the palette's own near-black. The rest keeps letting the video through.
  const scrimNow = await fixture.locator('#scrim').evaluate(el => getComputedStyle(el).backgroundImage);
  const scrimStops = [...scrimNow.matchAll(/rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)/g)].map((m) => ({ hex: `#${m.slice(1, 4).map((v) => Number(v).toString(16).padStart(2, '0')).join('')}`, a: Number(m[4] ?? 1) }));
  assert(scrimStops.length >= 2 && scrimStops[0].a === 1 && scrimStops.at(-1)!.a === 0 && scrimStops.every((stop) => luminance(stop.hex) <= 0.02), `A dark layer over a video stays dark: ${scrimNow}`);
  assert.equal(await color(fixture, '#onvideo', 'color'), '#ffffff', 'Text on a video keeps its color');
  assert(ratio(await color(fixture, '#iconlink', 'color'), await color(fixture, 'body')) >= 4.5, 'A link with a background icon is readable on the page');
  near(await color(fixture, 'h1', 'color'), palette.text, 'Body text');
  // A headline at the top of a gradient is read against the gradient's color there, not its average.
  const heroTop = await fixture.locator('#gradhero').evaluate(el => getComputedStyle(el).backgroundImage.match(/rgba?\([^)]+\)/)![0]);
  const topHex = '#' + heroTop.match(/\d+/g)!.slice(0, 3).map(v => (+v).toString(16).padStart(2, '0')).join('');
  const gradHead = await color(fixture, '#gradhead', 'color');
  assert(ratio(gradHead, topHex) >= 4.5, `A headline on a gradient stays readable where it sits: ${gradHead} on ${topHex}`);
  // A black icon the page inverts to white on a dark bar stays visible on the bar.
  await fixture.waitForFunction(() => getComputedStyle(document.getElementById('inverted')!).content.includes('blob:'), null, {timeout: 8000});
  const drawn = await pixelOf(fixture, '#inverted', 0.5, 0.5);
  const shown = '#' + [1, 3, 5].map(i => (255 - parseInt(drawn.slice(i, i + 2), 16)).toString(16).padStart(2, '0')).join('');
  assert(ratio(shown, await color(fixture, '#darkbar')) >= 3, `An icon the page inverts stays visible: ${shown} on ${await color(fixture, '#darkbar')}`);
  // And a white icon the page inverts to black on a light bar, which the palette turns dark.
  await fixture.waitForFunction(() => getComputedStyle(document.getElementById('inverted2')!).content.includes('blob:'), null, {timeout: 8000});
  const drawn2 = await pixelOf(fixture, '#inverted2', 0.5, 0.5);
  const shown2 = '#' + [1, 3, 5].map(i => (255 - parseInt(drawn2.slice(i, i + 2), 16)).toString(16).padStart(2, '0')).join('');
  assert(ratio(shown2, await color(fixture, '#lightbar')) >= 3, `An icon the page inverts on a light bar stays visible: ${shown2} on ${await color(fixture, '#lightbar')}`);
  // Small dark logos on light tiles stay visible when the tiles turn dark, though they're too small to count as
  // the picture's own colors.
  await fixture.waitForFunction(() => getComputedStyle(document.getElementById('logogrid')!).content.includes('blob:'), null, {timeout: 8000});
  const tile = await pixelOf(fixture, '#logogrid', 0.5, 0.5);
  for (const [mx, my] of logoMarks) {
    const mark = await pixelOf(fixture, '#logogrid', (mx + 3) / 200, (my + 2.5) / 100);
    assert(ratio(mark, tile) >= 3, `A small logo stays visible on its tile: ${mark} on ${tile}`);
  }
  // A button that animates its colors with an important rule, like a cookie banner's, is checked in its final colors.
  const [consentText, consentBg] = await fixture.locator('#consentok').evaluate(el => { el.getAnimations().forEach(a => a.finish()); const s = getComputedStyle(el); return [s.color, s.backgroundColor]; });
  assert(ratio(toHex(consentText), toHex(consentBg)) >= 4.5, `An animated button stays readable: ${consentText} on ${consentBg}`);
  // A color a page keeps as bare channels and draws with rgb(var(--name)) follows the palette.
  // It takes the same color as the same blue drawn directly, like the animated button above.
  assert.equal(toHex(await fixture.locator('#rgbvar').evaluate(el => getComputedStyle(el, '::before').backgroundColor)), toHex(consentBg), 'A color kept as channels in a variable');
  assert.equal(toHex(await fixture.locator('#rgbspace').evaluate(el => getComputedStyle(el, '::before').backgroundColor)), toHex(consentBg), 'A color kept as space-separated channels');
  // A card's soft black shadow stays a shadow, while a ring drawn with a shadow follows the palette.
  const softShadow = await fixture.locator('#softcard').evaluate(el => getComputedStyle(el).boxShadow);
  assert(softShadow.startsWith('rgba(0, 0, 0, 0.1) 0px 16px 32px') && !softShadow.includes('rgb(29, 78, 216)'), `A soft shadow stays dark and a ring is recolored: ${softShadow}`);
  // A mask's shapes keep their colors: they decide what of a logo shows, by their lightness.
  assert.equal(await fixture.locator('#maskshape').evaluate(el => getComputedStyle(el).fill), 'rgb(255, 255, 255)', 'A mask keeps its colors');
  // Partner logos a page shows only in grays stay visible as grays.
  await fixture.locator('#graymark1').scrollIntoViewIfNeeded();
  for (const i of [1, 2, 3]) {
    await fixture.waitForFunction(id => getComputedStyle(document.getElementById(id)!).content.includes('blob:'), `graymark${i}`, {timeout: 8000});
    const drawn = await pixelOf(fixture, `#graymark${i}`, 0.5, 0.5);
    const v = Math.round(0.2126 * parseInt(drawn.slice(1, 3), 16) + 0.7152 * parseInt(drawn.slice(3, 5), 16) + 0.0722 * parseInt(drawn.slice(5, 7), 16));
    const shown = '#' + v.toString(16).padStart(2, '0').repeat(3);
    assert(ratio(shown, palette.background) >= 3, `A logo shown in grays stays visible: ${shown} (from ${drawn}) on ${palette.background}`);
  }
  await fixture.evaluate(() => scrollTo(0, 0));
  // A sprite's black wordmark stays visible on the page: the sprite's blue mark is another drawing, so the
  // two needn’t be kept apart.
  await fixture.waitForFunction(() => getComputedStyle(document.getElementById('iconsheet')!).backgroundImage.includes('blob:'), null, {timeout: 8000});
  const wordmark = await fixture.locator('#iconsheet').evaluate(async el => {
    const probe = new Image(); probe.src = getComputedStyle(el).backgroundImage.match(/url\("([^"]+)/)![1]; await probe.decode();
    const c = Object.assign(document.createElement('canvas'), {width: 100, height: 80}).getContext('2d')!;
    c.drawImage(probe, 0, 0, 100, 80);
    const [r, g, b] = c.getImageData(50, 60, 1, 1).data;
    return '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
  });
  assert(ratio(wordmark, palette.background) >= 3, `A sprite's black wordmark stays visible: ${wordmark} on ${palette.background}`);
  // A logo's lettering stays apart from the field behind it, though the palette moves both toward one color.
  await fixture.waitForFunction(() => getComputedStyle(document.getElementById('twotone')!).content.includes('blob:'), null, {timeout: 8000});
  const field = await pixelOf(fixture, '#twotone', 0.03, 0.08), lettering = await pixelOf(fixture, '#twotone', 0.2, 0.5);
  assert(ratio(field, lettering) >= 2.5, `A two-color logo keeps its colors apart: ${lettering} on ${field}`);
  // A palette that moves a blue field and its yellow lettering to two near greens, as a light palette did
  // to a store's logo, gets the lettering moved lighter again.
  const rgb = (h: string) => ({r: parseInt(h.slice(1, 3), 16), g: parseInt(h.slice(3, 5), 16), b: parseInt(h.slice(5, 7), 16), a: 1});
  const toHexColor = (c: {r: number; g: number; b: number}) => '#' + [c.r, c.g, c.b].map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
  const [greenField, greenLettering] = keepApart([rgb('#0058a3'), rgb('#ffdb00')], [rgb('#5f7d5f'), rgb('#6e8c6a')], [0.7, 0.3]).map(toHexColor);
  assert(ratio(greenField, greenLettering) >= 3 && luminance(greenLettering) > luminance(greenField), `Lettering moved to one color with its field is set apart again: ${greenLettering} on ${greenField}`);
  // Setting a logo's lettering apart from its mark never moves it onto the color under the logo: near-black
  // lettering made light for a tile turned dark stays light, though the mark beside it is a mid blue.
  const darkened = {before: rgb('#f6eedb'), after: rgb('#171717')};
  const [, tileLettering] = keepApart([rgb('#65cdcd'), rgb('#090f16')], [rgb('#5b9af1'), rgb('#e0e0e0')], [0.6, 0.4], darkened).map(toHexColor);
  assert(ratio(tileLettering, '#171717') >= 4.5, `A logo's lettering stays visible on a tile turned dark: ${tileLettering} on #171717`);
  await fixture.waitForFunction(() => { const el = document.getElementById('marklogo')!; el.scrollIntoView({block: 'center'}); return getComputedStyle(el).content.includes('blob:'); }, null, {timeout: 8000});
  const markLettering = await pixelOf(fixture, '#marklogo', 61.5 / 160, 0.5), markTile = await color(fixture, '#marktile');
  assert(ratio(markLettering, markTile) >= 4.5, `A logo's lettering stays visible beside its mark: ${markLettering} on ${markTile}`);
  // A white logo on a dark bar that the palette turns dark green has lost most of its contrast, though not all.
  const dimLogo = toHexColor(keepVisible(rgb('#ffffff'), rgb('#25382d'), {before: rgb('#07080a'), after: rgb('#07080a')}));
  assert(ratio(dimLogo, '#07080a') >= 3, `A logo that loses most of its contrast is set apart again: ${dimLogo} on #07080a`);
  // An orange logo on a white tile is under 3:1 but plainly visible; a palette turning it a pale tint of
  // the tile's new color gets it back to where it was.
  const paleLogo = toHexColor(keepVisible(rgb('#ff6116'), rgb('#e4e9d6'), {before: rgb('#f8f8f8'), after: rgb('#f3f6f0')}));
  assert(ratio(paleLogo, '#f3f6f0') >= 2.5, `An orange logo on a white tile stays visible: ${paleLogo} on #f3f6f0`);
  // A very dark navy logo on a white header stays visible when the header turns dark, drawn inline too.
  const inlineNavy = await color(fixture, '#navyinline circle', 'fill');
  assert(ratio(inlineNavy, await color(fixture, '#logobar')) >= 3, `A dark inline logo stays visible on its header: ${inlineNavy} on ${await color(fixture, '#logobar')}`);
  await fixture.waitForFunction(() => getComputedStyle(document.getElementById('navylogo')!).content.includes('blob:'), null, {timeout: 8000});
  const navy = await pixelOf(fixture, '#navylogo', 0.13, 0.5), logoBar = await color(fixture, '#logobar');
  assert(ratio(navy, logoBar) >= 3, `A dark logo stays visible on its header: ${navy} on ${logoBar}`);
  // An element the page removes, as an endless feed does, is restored and forgotten; added back, it is recolored again.
  assert.notEqual(await color(fixture, '#feeditem'), '#2563eb', 'The feed item is recolored');
  await fixture.evaluate(() => { const el = document.getElementById('feeditem')!; (window as any).feedItem = el; el.remove(); });
  await fixture.waitForFunction(() => (window as any).feedItem.getAttribute('style') === 'background:#2563eb;color:#fff', null, {timeout: 9000})
    .catch(() => { throw new Error('A removed element keeps the extension’s styles'); });
  await fixture.evaluate(() => document.getElementById('blendtile')!.before((window as any).feedItem));
  await fixture.waitForFunction(() => getComputedStyle(document.getElementById('feeditem')!).backgroundColor !== 'rgb(37, 99, 235)', null, {timeout: 5000})
    .catch(() => { throw new Error('An element added back is not recolored'); });
  // A picture and text blended into a light tile with multiply are drawn plainly once the tile is dark.
  assert(luminance(await color(fixture, '#blendtile')) < 0.2, 'The light tile turns dark');
  assert.equal(await fixture.locator('#blended').evaluate(el => getComputedStyle(el).mixBlendMode), 'normal', 'A multiplied picture on a dark tile is drawn plainly');
  assert.equal(await fixture.locator('#blendtext').evaluate(el => getComputedStyle(el).mixBlendMode), 'normal', 'Multiplied text on a dark tile is drawn plainly');
  near(await color(fixture, '#btn'), palette.primary, 'Brand button uses primary');
  assert.notEqual(await color(fixture, '#header'), '#27272a', 'Inline header background is remapped');
  // A dark bar on a light page stays dark, instead of becoming the page's brightest part, and what
  // stood out in it still does.
  const bar = await color(fixture, '#header'), chip = await color(fixture, '#headerchip');
  assert(luminance(bar) <= luminance(palette.background), `A dark bar stays dark on a dark palette: ${bar}`);
  assert(ratio(chip, bar) >= 4.5 && ratio(await color(fixture, '#headerchip', 'color'), chip) >= 4.5, `A light button in a dark bar stands out: ${chip} on ${bar}`);
  // So does a dark field the page adds to the bar later.
  await fixture.evaluate(() => {
    const sheet = document.head.appendChild(document.createElement('style'));
    sheet.id = 'latesheet';
    sheet.textContent = '#latefield{background:#000000;color:#ffffff}';
    document.getElementById('header')!.append(Object.assign(document.createElement('div'), {id: 'latefield', textContent: 'Search'}));
  });
  await fixture.waitForFunction(() => document.getElementById('latefield')!.style.backgroundColor !== '', null, {timeout: 5000}).catch(() => {});
  const lateField = await color(fixture, '#latefield');
  assert(luminance(lateField) <= luminance(palette.background) && ratio(await color(fixture, '#latefield', 'color'), lateField) >= 4.5, `A dark field added to a dark bar stays dark: ${lateField}`);
  await fixture.evaluate(() => { document.getElementById('latefield')!.remove(); document.getElementById('latesheet')!.remove(); });
  const card = await color(fixture, '#card');
  assert(distance(card, palette.background) > 4 && distance(card, palette.background) < 60, `Card stays a subtle step from the background: ${card}`);
  // Another hue family keeps its light tint behind darker text.
  const tag = await color(fixture, '#tag');
  assert(lightness(tag) > lightness(await color(fixture, '#tag', 'color')) && distance(tag, palette.background) > 60, `Light red tint stays a light tint: ${tag}`);
  // Cross-origin sheet is rewritten; text stays readable on its surface.
  const cdnColor = await color(fixture, '#cdn', 'color'), cdnBg = await color(fixture, '#cdn');
  assert.notEqual(cdnColor, before.cdn, 'Cross-origin sheet colors change');
  assert(ratio(cdnColor, cdnBg) >= 4.5, `CDN text contrast ${ratio(cdnColor, cdnBg).toFixed(2)}`);
  for (const selector of ['h1', '#card', '#btn', '#header'])
    assert(ratio(await color(fixture, selector, 'color'), await fixture.locator(selector).evaluate(el => { for (let n: Element | null = el; n; n = n.parentElement) { const c = getComputedStyle(n).backgroundColor; if (!c.endsWith(', 0)') && c !== 'transparent') return c; } return 'rgb(255,255,255)'; }).then(toHex)) >= 4.5, `${selector} text is readable`);
  // Hover state from the stylesheet follows the palette, darker than the base.
  await fixture.hover('#btn');
  const hover = await color(fixture, '#btn');
  assert(distance(hover, '#1d4ed8') > 40 && lightness(hover) < lightness(palette.primary), `Hover is a darker primary: ${hover}`);
  // A label stays readable on a hover color much darker than the button.
  await fixture.hover('#deepbtn');
  await fixture.waitForTimeout(200);
  const [deepLabel, deepHover] = [await color(fixture, '#deepbtn', 'color'), await color(fixture, '#deepbtn')];
  assert(ratio(deepLabel, deepHover) >= 4.5, `A button's label stays readable on its hover color: ${deepLabel} on ${deepHover}`);
  await fixture.mouse.move(1, 1);
  await fixture.waitForTimeout(200);
  const [restLabel, rest] = [await color(fixture, '#deepbtn', 'color'), await color(fixture, '#deepbtn')];
  assert(ratio(restLabel, rest) >= 4.5, `The label is readable again once the pointer leaves: ${restLabel} on ${rest}`);
  await fixture.mouse.move(1, 1);
  // Content added later, including a new style element.
  await fixture.locator('#late2').waitFor();
  await fixture.waitForTimeout(400);
  near(await color(fixture, '#late'), palette.primary, 'Late element');
  near(await color(fixture, '#late2'), palette.primary, 'Late style element');
  // A rule inserted into an existing sheet is rewritten, so its hover state follows too.
  near(await color(fixture, '#late3'), palette.primary, 'Inserted rule');
  await fixture.hover('#late3');
  const insertedHover = await color(fixture, '#late3');
  assert(distance(insertedHover, '#1d4ed8') > 40 && lightness(insertedHover) < lightness(palette.primary), `Inserted hover rule is a darker primary: ${insertedHover}`);
  await fixture.mouse.move(1, 1);

  // Rules a script inserts for a class, with no element added, are rewritten too: at the end of a sheet, or swapped for another.
  await fixture.evaluate(() => {
    const sheet = document.styleSheets[0];
    sheet.insertRule('.swapped { background: #16a34a; }', 0);
    sheet.insertRule('.quiet { background: #2563eb; }', sheet.cssRules.length);
    document.getElementById('dynamic')!.classList.add('quiet');
  });
  await fixture.waitForTimeout(700);
  near(await color(fixture, '#dynamic'), palette.primary, 'Rule inserted without adding an element');
  await fixture.evaluate(() => {
    const sheet = document.styleSheets[0];
    sheet.deleteRule(0);
    sheet.insertRule('.swapped { background: #2563eb; }', 0);
    document.getElementById('dynamic')!.className = 'swapped';
  });
  await fixture.waitForTimeout(700);
  near(await color(fixture, '#dynamic'), palette.primary, 'Rule swapped for another');
  // A shadow root attached to an element already on the page, which changes no element either.
  await fixture.evaluate(() => {
    const root = document.getElementById('dynamic')!.attachShadow({mode: 'open'});
    root.innerHTML = '<style>b { background: #2563eb; }</style><b>Attached later</b><slot></slot>';
  });
  await fixture.waitForFunction((from) => getComputedStyle(document.getElementById('dynamic')!.shadowRoot!.querySelector('b')!).backgroundColor !== from, 'rgb(37, 99, 235)', {timeout: 12_000})
    .catch(() => { throw new Error('A shadow root attached later is not recolored'); });
  await fixture.evaluate(() => { document.getElementById('dynamic')!.className = ''; });
  // A page that isn't changing is left alone: Hexmix adds and removes nothing while it waits.
  await fixture.waitForTimeout(1000);
  const stirred = await fixture.evaluate(async () => {
    let changes = 0;
    const observer = new MutationObserver((records) => { changes += records.length; });
    observer.observe(document.documentElement, {childList: true, subtree: true, attributes: true});
    await new Promise((resolve) => setTimeout(resolve, 2500));
    observer.disconnect();
    return changes;
  });
  assert.equal(stirred, 0, `A still page is left alone: ${stirred} changes in 2.5 seconds`);

  // A canvas filling a light box is the hero's artwork, though a 3D one reads back empty between frames.
  // Where it's see-through, the box shows, and a headline over it stays readable though the page turns dark.
  assert.notEqual(await color(fixture, '#wavehero'), '#ffffff', 'A box with a canvas off to one side is recolored');
  for (const [box, text] of [['#glhero', '#onglhero'], ['#canvashero', '#oncanvashero']]) {
    assert.equal(await color(fixture, box), '#f5f5f5', `The box a canvas fills keeps its color: ${box}`);
    const onCanvas = await color(fixture, text, 'color');
    assert(ratio(onCanvas, '#f5f5f5') >= 4.5, `A headline on a canvas stays readable: ${onCanvas} on #f5f5f5 (${text})`);
  }
  // An empty box laid under a canvas, as a card's fill is until its shader draws, is the canvas's backdrop
  // too. The canvas keeps its colors, so the box, the text over it and the text's shadow do as well.
  assert.equal(await color(fixture, '#cardback'), '#a9ada9', 'The box under a card’s canvas keeps its color');
  const onCard = await fixture.locator('#oncard').evaluate(el => [getComputedStyle(el).color, getComputedStyle(el).textShadow]);
  assert.deepEqual(onCard, ['rgba(24, 24, 27, 0.8)', 'rgba(255, 255, 255, 0.45) 0px 1px 0px'], 'Text on a card’s canvas keeps its colors');
  // A dark logo in a see-through bar over that canvas stays visible on it.
  const canvasLogo = toHex(await fixture.locator('#canvaslogo').evaluate(el => getComputedStyle(el).fill));
  assert(ratio(canvasLogo, '#f5f5f5') >= 3, `A logo over a canvas stays visible: ${canvasLogo} on #f5f5f5`);
  // Colors in a shorthand that also uses a variable are recolored too.
  const vignette = await fixture.locator('#vignette').evaluate(el => getComputedStyle(el, '::after').backgroundImage);
  assert(!vignette.includes('rgb(255, 255, 255)'), `A white fade written with a variable follows the palette: ${vignette}`);
  // Text a component colors from inside its shadow root is checked in the color it's drawn in.
  const [pillText, pillBg] = await fixture.locator('#pill').evaluate(el => [getComputedStyle(el.shadowRoot!.querySelector('slot')!).color, getComputedStyle(el.shadowRoot!.querySelector('.pill')!).backgroundColor]);
  assert(ratio(toHex(pillText), toHex(pillBg)) >= 4.5, `Text put in a component stays readable: ${pillText} on ${pillBg}`);
  // Shadow DOM: the component's own styles and hover state.
  const inner = fixture.locator('x-card .inner');
  near(toHex(await inner.evaluate(el => getComputedStyle(el).backgroundColor)), palette.primary, 'Shadow root content');
  await inner.hover();
  assert(lightness(toHex(await inner.evaluate(el => getComputedStyle(el).backgroundColor))) < lightness(palette.primary), 'Shadow root hover is a darker primary');
  await fixture.mouse.move(1, 1);

  // A sheet that blocks cross-origin reads: gradients and shadows are still overridden per element.
  const grad = await fixture.locator('#grad').evaluate(el => [getComputedStyle(el).backgroundImage, getComputedStyle(el).boxShadow]);
  assert(!grad[0].includes('rgb(37, 99, 235)') && !grad[0].includes('rgb(29, 78, 216)'), `Gradient colors change: ${grad[0]}`);
  assert(!grad[1].includes('rgb(147, 197, 253)'), `Shadow color changes: ${grad[1]}`);
  await dock.getByText('Some colors come from another site and may not change.').waitFor();
  const allowFrame = dock.locator('iframe[title="Allow other sites"]').contentFrame();
  await allowFrame.getByRole('button', {name: `Allow changing colors from ${new URL(blockedURL).host}`}).waitFor();

  // Round 2: SVG data URLs, light-dark(), registered properties, closed shadow roots,
  // the browser bar color and elements past the first batch.
  const icon = await fixture.locator('#icon').evaluate(el => getComputedStyle(el).backgroundImage);
  assert(!icon.includes('2563eb') && icon.includes(encodeURIComponent(palette.primary)), `SVG icon is recolored: ${icon.slice(0, 160)}`);
  near(await color(fixture, '#ld'), palette.background, 'light-dark() keeps the light branch under a forced dark scheme');
  near(await color(fixture, '#ld', 'color'), palette.text, 'light-dark() text');
  near(await color(fixture, '#prop'), palette.primary, 'Registered property initial value');
  // elementFromPoint on a closed root returns its host, so read the pixel instead.
  const closedBox = (await fixture.locator('x-closed').boundingBox())!;
  const pixel = await fixture.screenshot({clip: {x: closedBox.x + 2, y: closedBox.y + 2, width: 1, height: 1}});
  near(await fixture.evaluate(async png => { const img = new Image(); img.src = 'data:image/png;base64,' + png; await img.decode(); const c = Object.assign(document.createElement('canvas'), {width: 1, height: 1}).getContext('2d')!; c.drawImage(img, 0, 0); const [r, g, b] = c.getImageData(0, 0, 1, 1).data; return '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join(''); }, pixel.toString('base64')), palette.primary, 'Closed shadow root content', 6);
  near(await fixture.locator('meta[name="theme-color"]').getAttribute('content') as string, palette.primary, 'Theme color');
  await fixture.waitForFunction(() => getComputedStyle(document.getElementById('far')!).backgroundColor !== 'rgb(37, 99, 235)', null, {timeout: 5000});
  near(await color(fixture, '#far'), palette.primary, 'Element past the first batch');

  // Defaults the site leaves to the browser follow a dark palette.
  assert.equal(await fixture.evaluate(() => getComputedStyle(document.documentElement).colorScheme), 'dark', 'Native controls and scrollbars use dark styling');
  near(toHex(await fixture.locator('#check').evaluate(el => getComputedStyle(el).accentColor)), palette.primary, 'Checkbox accent color');
  assert(distance(await color(fixture, '#select'), '#ffffff') > 100, 'Select field follows the palette');
  near(toHex(await fixture.locator('#selectable').evaluate(el => getComputedStyle(el, '::selection').backgroundColor)), palette.primary, 'Selection color');

  // Same-site frames are recolored; cross-site frames are left alone without errors.
  near(toHex(await fixture.frameLocator('#same').locator('#fbtn').evaluate(el => getComputedStyle(el).backgroundColor)), palette.primary, 'Same-site frame');
  near(toHex(await fixture.frameLocator('#inline').locator('#fbtn').evaluate(el => getComputedStyle(el).backgroundColor)), palette.primary, 'Frame written in place');
  assert.equal(await fixture.frameLocator('#cross').locator('#fbtn').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(37, 99, 235)', 'Cross-site frame is untouched');
  // A frame added after the palette was applied is recolored when it loads.
  await fixture.frameLocator('#lateframe').locator('#fbtn').waitFor();
  await fixture.waitForFunction(() => {
    const doc = (document.getElementById('lateframe') as HTMLIFrameElement).contentDocument;
    return doc && getComputedStyle(doc.getElementById('fbtn')!).backgroundColor !== 'rgb(37, 99, 235)';
  }, null, {timeout: 5000});
  near(toHex(await fixture.frameLocator('#lateframe').locator('#fbtn').evaluate(el => getComputedStyle(el).backgroundColor)), palette.primary, 'Frame added later');

  // Inline colors a script sets later are recolored; other inline changes leave the recoloring alone.
  await fixture.evaluate(() => { const el = document.getElementById('dynamic')!; el.style.background = '#2563eb'; el.style.color = '#fff'; });
  await fixture.waitForTimeout(500);
  near(await color(fixture, '#dynamic'), palette.primary, 'Inline color set by a script');
  const header = await color(fixture, '#header');
  await fixture.evaluate(() => { document.getElementById('header')!.style.letterSpacing = '0px'; });
  await fixture.waitForTimeout(500);
  assert.equal(await color(fixture, '#header'), header, 'A non-color inline change keeps the recolored header');
  await fixture.evaluate(() => { document.getElementById('header')!.style.removeProperty('letter-spacing'); });
  await fixture.screenshot({path: `${out}/after.png`});

  // Editing a hex value applies it; the editor shows the contrast it creates.
  await dock.getByRole('button', {name: 'Primary color'}).click();
  const editor = dock.getByRole('dialog', {name: 'Primary color'});
  await editor.getByLabel('Primary hex value').fill('#7c3aed');
  await editor.getByLabel('Primary hex value').press('Enter');
  await fixture.waitForTimeout(400);
  near(await color(fixture, '#btn'), '#7c3aed', 'Edited primary');
  assert.match(await editor.locator('.facts').innerText(), /Text on primary\s+\d+\.\d:1/);
  // Nearby shades: the middle one is the current color; another applies.
  const shades = editor.getByRole('group', {name: 'Nearby shades'}).getByRole('button');
  assert.equal(await shades.count(), 7);
  await shades.nth(5).click();
  await fixture.waitForTimeout(400);
  assert(lightness(await color(fixture, '#btn')) > lightness('#7c3aed'), 'A lighter nearby shade applies');
  // While a color is dragged, before it's let go, the hex value, the shades and the contrast follow it.
  const hexField = editor.getByLabel('Primary hex value');
  const readout = async () => ({hex: await hexField.inputValue(), shade: await shades.nth(3).getAttribute('aria-label'), shades: await shades.evaluateAll(list => list.map(el => getComputedStyle(el).backgroundColor)), facts: await editor.locator('.facts').innerText()});
  const pressed = await readout();
  for (const [name, x, y] of [['Hue', 0.35, 0.5], ['Saturation and brightness', 0.4, 0.1]] as const) {
    const track = (await editor.getByRole('slider', {name}).boundingBox())!;
    const start = await readout();
    await fixture.mouse.move(track.x + track.width * 0.5, track.y + track.height * 0.5);
    await fixture.mouse.down();
    await fixture.mouse.move(track.x + track.width * x, track.y + track.height * y, {steps: 4});
    await fixture.waitForTimeout(100);
    const held = await readout();
    assert.match(held.hex, /^#[0-9a-f]{6}$/);
    assert.notEqual(held.hex, start.hex, `${name}: the hex value follows the drag`);
    assert.equal(held.shade, `Current primary ${held.hex}`, `${name}: the middle shade is the dragged color`);
    assert.notDeepEqual(held.shades, start.shades, `${name}: the shades follow the drag`);
    assert.notEqual(held.facts, start.facts, `${name}: the contrast follows the drag`);
    await fixture.mouse.up();
    assert.deepEqual(await readout(), held, `${name}: letting go keeps what was shown`);
    await fixture.waitForTimeout(400);
    near(await color(fixture, '#btn'), held.hex, `${name}: the page shows the color in the hex field`);
    await dock.getByRole('button', {name: 'Undo'}).click();
    await fixture.waitForTimeout(400);
  }
  assert.deepEqual(await readout(), pressed, 'Undo brings back the hex value, shades and contrast');
  // Undo goes back through edits; redo returns.
  await dock.getByRole('button', {name: 'Undo'}).click();
  await fixture.waitForTimeout(400);
  near(await color(fixture, '#btn'), '#7c3aed', 'Undo restores the typed color');
  await dock.getByRole('button', {name: 'Undo'}).click();
  await fixture.waitForTimeout(400);
  near(await color(fixture, '#btn'), palette.primary, 'Undo again restores the palette');
  await dock.getByRole('button', {name: 'Redo'}).click();
  await fixture.waitForTimeout(400);
  near(await color(fixture, '#btn'), '#7c3aed', 'Redo');
  await dock.getByRole('button', {name: 'Undo'}).click();
  await fixture.waitForTimeout(400);
  await fixture.keyboard.press('Escape');

  // Hovering a palette previews it on the page; moving away returns to the chosen one.
  await dock.getByRole('button', {name: /^Browse palettes/}).click();
  const blueHour = quickPickPresets.find(p => p.id === 'blue-hour')!.colors;
  await dock.getByRole('button', {name: 'Apply Blue hour'}).hover();
  await bodyIs(fixture, blueHour.background);
  near(await color(fixture, '#btn'), blueHour.primary, 'Hover preview recolors the page');
  assert.match(await dock.getByRole('button', {name: /^Browse palettes/}).innerText(), /Blue hour/, 'The dock names the previewed palette');
  await fixture.mouse.move(450, 40);
  await bodyIs(fixture, palette.background);
  // Filters narrow the library; dark presets show their dark variants.
  await dock.getByRole('group', {name: 'Theme'}).getByRole('button', {name: 'Dark'}).click();
  await dock.getByRole('searchbox', {name: 'Search palettes'}).fill('Sanzo Wada 2');
  assert(await dock.getByRole('button', {name: 'Apply Sanzo Wada 2', exact: true}).isVisible(), 'Search finds a preset');
  await dock.getByRole('searchbox', {name: 'Search palettes'}).fill('');
  await dock.getByRole('group', {name: 'Theme'}).getByRole('button', {name: 'Any'}).click();
  await fixture.keyboard.press('Escape');

  // The dock's own colors are never recolored.
  assert.equal(await dock.getByRole('button', {name: 'Primary color'}).evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(205, 163, 123)', 'Dock swatch keeps the palette color');
  await dock.getByRole('button', {name: /^Browse palettes/}).click();
  assert.equal(await dock.getByRole('button', {name: 'Blue', exact: true}).locator('i').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(10, 132, 255)', 'Dock filter colors are untouched');
  await fixture.keyboard.press('Escape');

  // Holding compare shows the original page; letting go returns the palette.
  const compare = dock.getByRole('button', {name: 'Hold to see original colors'});
  const box = (await compare.boundingBox())!;
  await fixture.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await fixture.mouse.down();
  await bodyIs(fixture, '#ffffff');
  await fixture.mouse.up();
  await bodyIs(fixture, palette.background);

  // Shuffle keeps locked colors; arrow keys step through the presets.
  await dock.getByRole('button', {name: 'Background color'}).click();
  await dock.getByRole('switch', {name: 'Lock'}).click();
  await fixture.keyboard.press('Escape');
  await dock.getByRole('button', {name: 'Shuffle unlocked colors'}).click();
  await fixture.waitForTimeout(400);
  near(await color(fixture, 'body'), palette.background, 'Locked background survives a shuffle');
  assert.match(await dock.getByRole('button', {name: /^Browse palettes/}).innerText(), /Custom palette/);
  await dock.getByRole('button', {name: 'Undo'}).click();
  await dock.getByRole('button', {name: 'Background color'}).click();
  await dock.getByRole('switch', {name: 'Lock'}).click();
  await fixture.keyboard.press('Escape');
  await dock.getByRole('button', {name: /^Browse palettes/}).focus();
  await fixture.keyboard.press('ArrowRight');
  const sixth = presets[5];
  await dock.getByRole('button', {name: `Browse palettes, current: ${sixth.name}`}).waitFor();
  await fixture.keyboard.press('ArrowLeft');
  await dock.getByRole('button', {name: 'Browse palettes, current: After hours'}).waitFor();
  await bodyIs(fixture, palette.background);

  // Fonts: a pair applies to headings and text; site fonts restore them.
  await dock.getByRole('button', {name: 'Fonts'}).click();
  await dock.getByRole('button', {name: /^Playfair Display/}).click();
  await fixture.waitForFunction(() => getComputedStyle(document.querySelector('h1')!).fontFamily.includes('Playfair Display') && document.fonts.check('16px "Playfair Display"'), null, {timeout: 5000});
  assert.match(await fixture.locator('#card').evaluate(el => getComputedStyle(el).fontFamily), /Lora/, 'Body text uses the pair');
  await dock.getByRole('button', {name: /^Site fonts/}).click();
  await fixture.waitForFunction(() => !getComputedStyle(document.querySelector('h1')!).fontFamily.includes('Playfair'), null, {timeout: 5000});
  await fixture.keyboard.press('Escape');

  // Saving adds the palette to Saved, shared with every tab.
  await dock.getByRole('button', {name: 'Save and export'}).click();
  const saveDialog = dock.getByRole('dialog', {name: 'Save and export'});
  assert.equal(await saveDialog.getByLabel('Palette name').inputValue(), 'After hours');
  await saveDialog.getByLabel('Palette name').fill('Evening test');
  await saveDialog.getByRole('button', {name: 'Save palette'}).click();
  await saveDialog.getByRole('button', {name: 'Saved'}).waitFor();
  // Export: the app's formats and this page's changed variables.
  await saveDialog.getByRole('tab', {name: 'Tailwind'}).click();
  assert.match(await saveDialog.locator('pre').innerText(), /@theme \{[\s\S]*--color-primary: #cda37b/);
  await saveDialog.getByRole('tab', {name: 'AI prompt'}).click();
  assert.match(await saveDialog.locator('pre').innerText(), /Apply this theme to the existing UI/);
  await saveDialog.getByRole('tab', {name: 'This page'}).click();
  await saveDialog.getByRole('button', {name: 'Copy'}).click();
  await saveDialog.getByRole('button', {name: 'Copied'}).waitFor();
  const css = await fixture.evaluate(() => navigator.clipboard.readText());
  assert.match(css, /--color-primary: #cda37b/);
  assert.match(css, /--brand: #cda37b/);
  assert.match(css, /--surface: /);
  await fixture.keyboard.press('Escape');
  await dock.getByRole('button', {name: /^Browse palettes/}).click();
  await dock.getByRole('tab', {name: /^Saved/}).click();
  assert(await dock.getByRole('button', {name: 'Apply Evening test'}).isVisible(), 'Saved palette is listed');
  await dock.getByRole('button', {name: 'Remove Evening test'}).click();
  await dock.getByText('No saved palettes yet.').waitFor();
  await fixture.keyboard.press('Escape');

  // Picking the button as Accent moves the blue family to accent.
  await dock.getByRole('button', {name: 'Accent color'}).click();
  await dock.getByRole('button', {name: 'Click an element to use Accent'}).click();
  await fixture.locator('div[data-hexmix-ui]').first().waitFor({state: 'attached'});
  assert(!(await dock.getByRole('toolbar').isVisible()), 'The dock steps aside while picking');
  await fixture.click('#btn');
  await fixture.waitForTimeout(300);
  await fixture.mouse.move(1, 1);
  near(await color(fixture, '#btn'), palette.accent, 'Picked button uses accent');
  near(await color(fixture, '#late'), palette.accent, 'Same color elsewhere follows the pick');
  assert.equal(await fixture.locator('div[data-hexmix-ui]').count(), 0, 'Picker UI is removed');
  await dock.getByRole('toolbar').waitFor();
  await fixture.screenshot({path: `${out}/picked.png`});

  // Picks persist for the site; hiding and showing the dock keeps them, clearing removes them.
  await clickIcon(context, await tabOf(context, site.url));
  await dock.getByRole('toolbar').waitFor({state: 'hidden'});
  near(await color(fixture, '#btn'), palette.accent, 'Hiding the dock keeps the page as it is');
  await clickIcon(context, await tabOf(context, site.url));
  await dock.getByRole('toolbar').waitFor();
  await dock.getByRole('button', {name: 'Accent color'}).click();
  await dock.getByRole('button', {name: 'Clear picked elements'}).click();
  await fixture.waitForTimeout(300);
  near(await color(fixture, '#btn'), palette.primary, 'Clearing picks');
  await fixture.keyboard.press('Escape');

  // The site switching its own theme starts over from the new theme.
  await fixture.evaluate(() => document.documentElement.classList.add('dark'));
  await fixture.waitForTimeout(700);
  near(await color(fixture, 'body'), palette.background, 'Page background after the site switches to dark', 6);
  near(await color(fixture, 'h1', 'color'), palette.text, 'Text after the site switches to dark', 6);
  await fixture.evaluate(() => document.documentElement.classList.remove('dark'));
  await fixture.waitForTimeout(700);
  near(await color(fixture, 'body'), palette.background, 'Page background after switching back', 6);

  // Closing restores the original page and removes the dock.
  await dock.getByRole('button', {name: 'Restore original colors and close'}).click();
  await dock.waitFor({state: 'detached'});
  await bodyIs(fixture, before.body);
  assert.equal(await color(fixture, 'body'), before.body);
  assert.equal(await color(fixture, '#btn'), before.btn);
  assert.equal(await color(fixture, '#cdn', 'color'), before.cdn);
  assert.equal(await fixture.locator('[data-hexmix-sheet]').count(), 0, 'Fetched sheet copy is removed');
  assert.equal(await fixture.locator('#header').getAttribute('style'), 'background:#27272a;color:#fafafa;padding:16px');
  assert.equal(await fixture.evaluate(() => getComputedStyle(document.documentElement).colorScheme), 'normal', 'Color scheme is restored');
  assert.equal(await fixture.locator('x-card .inner').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(37, 99, 235)', 'Shadow root is restored');
  assert.equal(await fixture.locator('meta[name="theme-color"]').getAttribute('content'), '#2563eb', 'Theme color is restored');
  assert.equal(await fixture.locator('meta[name="theme-color"]').count(), 1);
  assert.equal(await fixture.frameLocator('#same').locator('#fbtn').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(37, 99, 235)', 'Frame is restored');
  assert.equal(await fixture.frameLocator('#lateframe').locator('#fbtn').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(37, 99, 235)', 'Frame added later is restored');
  assert.equal(await fixture.locator('#dynamic').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(37, 99, 235)', 'Restoring keeps the color the script set');

  // Pages Chrome blocks get a popup with a plain message instead of the dock.
  const blocked = await context.newPage();
  await blocked.goto('chrome://version');
  await blocked.bringToFront();
  const blockedId = await (await serviceWorker(context)).evaluate(async () => (await chrome.tabs.query({active: true, lastFocusedWindow: true}))[0].id);
  await clickIcon(context, blockedId);
  assert.match(await (await serviceWorker(context)).evaluate(id => chrome.action.getPopup({tabId: id}), blockedId), /blocked\.html$/);
  const message = await context.newPage();
  await message.goto(`chrome-extension://${id}/blocked.html`);
  assert.equal(await message.locator('p').innerText(), 'Hexmix can’t recolor this page.');
  await message.close();

  // Pictures: SVG files, flat graphics, responsive sources, CSS pictures, sprites, embedded
  // documents, favicons, pictures from other sites, photos, video, canvas and shadow roots.
  const pics = await context.newPage();
  pics.on('pageerror', e => errors.push(e.message));
  await pics.goto(`${site.url}/images`);
  const originalSrc = await pics.locator('#logo').getAttribute('src');
  await openDock(context, pics);
  const picsDock = dockOf(pics);
  await bodyIs(pics, palette.background);
  const recolored = (selector: string) => pics.waitForFunction(s => {
    const el = document.querySelector(s) as HTMLImageElement;
    return !!el && getComputedStyle(el).content.includes('blob:');
  }, selector, {timeout: 8000});
  // An SVG logo: brand fills, its stylesheet, gradients and the black it draws by default all follow the palette.
  await recolored('#logo');
  near(await pixelOf(pics, '#logo', 0.1, 0.5), palette.primary, 'SVG fill');
  const styled = await pixelOf(pics, '#logo', 0.5, 0.5);
  assert(distance(styled, '#f5c05a') > 30, `SVG stylesheet fill changes: ${styled}`);
  const implicit = await pixelOf(pics, '#logo', 0.7, 0.5);
  assert(distance(implicit, '#000000') > 30, `SVG default black follows the palette: ${implicit}`);
  // The mask still cuts its hole: the masked pixel is transparent, so it shows the page.
  const masked = await pics.locator('#logo').evaluate(async (el: HTMLImageElement) => { const img = new Image(); img.src = getComputedStyle(el).content.match(/url\("([^"]+)/)![1]; await img.decode(); const c = Object.assign(document.createElement('canvas'), {width: 100, height: 40}).getContext('2d')!; c.drawImage(img, 0, 0, 100, 40); return c.getImageData(90, 20, 1, 1).data[3]; });
  assert.equal(masked, 0, 'SVG mask keeps its shape');
  // A flat PNG: its blue becomes primary, its white the background, edges blend between, transparency stays.
  await recolored('#flat');
  near(await pixelOf(pics, '#flat', 0.2, 0.5), palette.primary, 'Flat PNG brand color', 6);
  near(await pixelOf(pics, '#flat', 0.9, 0.5), palette.background, 'Flat PNG white', 6);
  // An image map, like a weather map with clickable regions, keeps the colors that tell its regions apart.
  near(await pixelOf(pics, '#imagemap', 0.9, 0.5), '#ffffff', 'An image map keeps its white', 6);
  assert.equal(await pics.locator('#imagemap').evaluate(el => getComputedStyle(el).content), 'normal', 'An image map keeps its own picture');
  // So does a large picture in many hues, like a climate map, whose zones would merge in a palette's few colors.
  await pics.locator('#zones').scrollIntoViewIfNeeded();
  await pics.waitForTimeout(1500);
  assert.equal(await pics.locator('#zones').evaluate(el => getComputedStyle(el).content), 'normal', 'A many-hued map keeps its own picture');
  near(await pixelOf(pics, '#zones', 0.5, 0.1), '#ffffff', 'A many-hued map keeps its white', 6);
  // A photo on a wide plain backdrop is a photo, not a flat graphic.
  await pics.locator('#backdropphoto').scrollIntoViewIfNeeded();
  await pics.waitForTimeout(1500);
  assert.equal(await pics.locator('#backdropphoto').evaluate(el => getComputedStyle(el).content), 'normal', 'A photo on a plain backdrop keeps its own picture');
  // So does a banner with product photos on a flat color.
  await pics.locator('#salebanner').scrollIntoViewIfNeeded();
  await pics.waitForTimeout(1500);
  assert.equal(await pics.locator('#salebanner').evaluate(el => getComputedStyle(el).content), 'normal', 'A banner made of photos keeps its own picture');
  assert.equal(await pics.locator('#flat').evaluate(async (el: HTMLImageElement) => { const img = new Image(); img.src = getComputedStyle(el).content.match(/url\("([^"]+)/)![1]; await img.decode(); const c = Object.assign(document.createElement('canvas'), {width: 64, height: 64}).getContext('2d')!; c.drawImage(img, 0, 0); return c.getImageData(1, 1, 1, 1).data[3]; }), 0, 'Transparent pixels stay transparent');
  // Responsive images: the picture the browser chose is recolored, and the page's own addresses stay,
  // so its scripts still read them.
  await recolored('#pic');
  await recolored('#srcset');
  assert.equal(await pics.locator('picture source').first().getAttribute('srcset'), '/img/flat.png?a 1x, /img/flat.png?b 2x', 'Picture sources keep their addresses');
  assert.equal(await pics.evaluate(() => (document.getElementById('logo') as HTMLImageElement).src), `${site.url}/img/logo.svg`, 'Scripts read the page’s own address');
  // A narrower window picks another source, which is recolored in turn.
  // Thin lines in a logo stay clear of its background.
  await recolored('#ring');
  const ringBack = await pixelOf(pics, '#ring', 0.5, 0.5), ringGray = await pixelOf(pics, '#ring', 0.5, 2.5 / 160), ringCore = await pixelOf(pics, '#ring', 15.5 / 160, 150.5 / 160);
  assert(ratio(ringBack, ringCore) >= ratio(ringBack, ringGray), `A line's light core stays further from the background than its gray edge: ${ringCore}, ${ringGray} on ${ringBack}`);
  // A shaded icon is recolored; a photo cut out on a see-through background is not.
  await recolored('#shaded');
  assert(distance(await pixelOf(pics, '#shaded', 0.5, 0.5), '#4483eb') > 20, 'The shaded icon changes color');
  assert.equal(await pics.locator('#cutout').evaluate(el => getComputedStyle(el).content), 'normal', 'A cut-out photo is not recolored as a graphic');
  // An animated graphic is recolored frame by frame and still animates.
  await recolored('#animated');
  near(await pixelOf(pics, '#animated', 0.2, 0.5), palette.primary, 'Animated graphic, first frame', 6);
  const frames = await pics.locator('#animated').evaluate(async el => {
    const url = getComputedStyle(el).content.match(/url\("([^"]+)/)![1];
    const blob = await (await fetch(url)).blob();
    const decoder = new ImageDecoder({data: blob.stream(), type: 'image/png'});
    await decoder.completed;
    const track = decoder.tracks.selectedTrack!;
    const {image} = await decoder.decode({frameIndex: 1});
    const c = new OffscreenCanvas(64, 64).getContext('2d')!;
    c.drawImage(image, 0, 0);
    const [r, g, b] = c.getImageData(50, 32, 1, 1).data;
    return {count: track.frameCount, loops: track.repetitionCount, duration: image.duration, second: '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('')};
  });
  assert.equal(frames.count, 2, 'Both frames are kept');
  assert.equal(frames.loops, Infinity, 'The animation still loops');
  assert.equal(frames.duration, 200_000, 'Frame timing is kept');
  near(frames.second, palette.primary, 'Animated graphic, second frame', 6);
  // A picture for dense screens, with no set size, keeps its size.
  await recolored('#dense2x');
  assert.deepEqual(await pics.locator('#dense2x').evaluate(el => [el.getBoundingClientRect().width, el.getBoundingClientRect().height]), [32, 32], 'A 2x picture keeps its size');
  near(await pixelOf(pics, '#dense2x', 0.2, 0.5), palette.primary, '2x picture', 6);
  // An icon from an icon stack keeps its fragment, so only that icon shows.
  await recolored('#stack');
  assert.match(await pics.locator('#stack').evaluate(el => getComputedStyle(el).content), /^url\("blob:[^"]+#mark"\)$/, 'The stack icon keeps its fragment');
  near(await pixelOf(pics, '#stack', 0.5, 0.5), palette.primary, 'Stack icon', 6);
  await pics.waitForFunction(() => /blob:[^")]+#mark/.test(getComputedStyle(document.getElementById('stackbg')!).backgroundImage), null, {timeout: 8000});
  // A 1-pixel-wide gradient strip is recolored too.
  await pics.waitForFunction(() => getComputedStyle(document.getElementById('strip')!).backgroundImage.includes('blob:'), null, {timeout: 8000});
  // An image the page draws from CSS content is recolored from that picture, not its src.
  await recolored('#dense');
  near(await pixelOf(pics, '#dense', 0.2, 0.5), palette.primary, 'Image drawn from CSS content', 6);
  // CSS content can offer pictures for several screen densities; the one this screen uses is recolored, at its size.
  await recolored('#denseset');
  near(await pixelOf(pics, '#denseset', 0.2, 0.5), palette.primary, 'Image drawn from a CSS image set', 6);
  // Zooming to 200% switches the image set to its 2x picture, which is recolored in turn.
  const oneX = await pics.locator('#denseset').evaluate(el => getComputedStyle(el).content);
  const cdp = await context.newCDPSession(pics);
  await cdp.send('Emulation.setDeviceMetricsOverride', {width: 450, height: 450, deviceScaleFactor: 2, mobile: false});
  await pics.waitForFunction(old => { const c = getComputedStyle(document.getElementById('denseset')!).content; return c.includes('blob:') && c !== old; }, oneX, {timeout: 8000})
    .catch(() => { throw new Error('An image set’s picture for a denser screen is not recolored'); });
  await cdp.send('Emulation.clearDeviceMetricsOverride');
  // The picture is the same whether it's set on the image or is the first choice of a recolored image set.
  await pics.waitForFunction(old => devicePixelRatio === 1 && getComputedStyle(document.getElementById('denseset')!).content.replace(/^image-set\((url\("[^"]*"\)) 1dppx.*$/, '$1') === old, oneX, {timeout: 8000})
    .catch(() => { throw new Error('An image set’s 1x picture does not come back'); });
  // A narrow window switches a picture element to its narrow source, which is recolored in turn.
  await recolored('#artdir');
  const wide = await pics.locator('#artdir').evaluate(el => getComputedStyle(el).content);
  await pics.setViewportSize({width: 500, height: 900});
  await pics.waitForFunction(old => { const c = getComputedStyle(document.getElementById('artdir')!).content; return c.includes('blob:') && c !== old; }, wide, {timeout: 8000})
    .catch(() => { throw new Error('A picture element’s source for a narrow window is not recolored'); });
  await pics.setViewportSize({width: 900, height: 900});
  await pics.waitForFunction(old => getComputedStyle(document.getElementById('artdir')!).content === old, wide, {timeout: 8000})
    .catch(() => { throw new Error('A picture element’s wide source does not come back'); });
  await cdp.detach();
  // A product photo on a plain background, saved as JPEG, stays a photo.
  await pics.waitForTimeout(1000);
  assert.equal(await pics.locator('#product').evaluate(el => getComputedStyle(el).content), 'normal', 'A product photo on a plain background is not recolored as a graphic');
  assert.equal(await pics.locator('#grayphotos').evaluate(el => getComputedStyle(el).content), 'normal', 'Black-and-white photos in a flat design are not recolored as a graphic');
  assert.equal(await pics.locator('#cover').evaluate(el => getComputedStyle(el).content), 'normal', 'Album art saved as a photo is not recolored as a graphic');
  await recolored('#jpeglogo').catch(() => { throw new Error('A flat logo saved as JPEG is not recolored'); });
  // A banner with a soft glow is a picture; a flat one of the same size is a graphic.
  assert.equal(await pics.locator('#banner').evaluate(el => getComputedStyle(el).content), 'normal', 'An ad banner with a soft glow is not recolored as a graphic');
  await recolored('#flatbanner').catch(() => { throw new Error('A flat banner saved as PNG is not recolored'); });
  // A picture from a blob: URL the page let go of once it loaded is read from the image itself.
  await recolored('#revoked').catch(() => { throw new Error('A picture from a revoked blob: URL is not recolored'); });
  near(await pixelOf(pics, '#revoked', 0.1, 0.5), palette.primary, 'Revoked blob picture', 6);
  // A page that switches an image's CSS picture, like a theme toggle, gets the new picture recolored.
  await recolored('#themed');
  const dayCopy = await pics.locator('#themed').evaluate(el => getComputedStyle(el).content);
  await pics.locator('#themed').evaluate(el => el.classList.add('night'));
  await pics.waitForFunction(old => { const c = getComputedStyle(document.querySelector('#themed')!).content; return c !== old && c.includes('blob:'); }, dayCopy, {timeout: 8000})
    .catch(() => { throw new Error('An image whose CSS picture changed still shows the old copy'); });
  await recolored('#denseonly');
  assert.deepEqual(await pics.locator('#denseonly').evaluate(el => [el.getBoundingClientRect().width, el.getBoundingClientRect().height]), [32, 32], 'A 2x CSS picture keeps its size');
  near(await pixelOf(pics, '#denseonly', 0.2, 0.5), palette.primary, '2x CSS picture', 6);
  // A graphic wider than the largest redraw is recolored at a smaller size.
  await recolored('#wide');
  near(await pixelOf(pics, '#wide', 0.2, 0.5), palette.primary, 'Very wide graphic', 6);
  near(await pixelOf(pics, '#wide', 0.8, 0.5), palette.background, 'Very wide graphic background', 6);
  // Without a set size, it keeps its own size rather than the smaller copy's.
  await pics.waitForFunction(() => getComputedStyle(document.getElementById('wideauto')!).content.includes('blob:'), null, {timeout: 8000});
  assert.deepEqual(await pics.locator('#wideauto').evaluate(el => [el.getBoundingClientRect().width, el.getBoundingClientRect().height]), [5000, 40], 'A very wide graphic keeps its size');
  await recolored('#art');
  near(await pixelOf(pics, '#art', 0.2, 0.5), palette.primary, 'Wide art-directed source', 6);
  await pics.setViewportSize({width: 600, height: 900});
  await pics.waitForFunction(() => { const img = document.getElementById('art') as HTMLImageElement; return img.currentSrc.includes('narrow') && getComputedStyle(img).content.includes('blob:'); }, null, {timeout: 8000});
  await pics.waitForTimeout(200);
  // A picture of a single color is recolored too.
  near(await pixelOf(pics, '#art', 0.5, 0.5), palette.background, 'Narrow art-directed source', 6);
  await pics.setViewportSize({width: 900, height: 900});
  await pics.waitForFunction(() => (document.getElementById('art') as HTMLImageElement).currentSrc.includes('wide'), null, {timeout: 8000});
  // A photo is left alone until photos are turned on.
  await pics.waitForTimeout(500);
  assert.equal(await pics.locator('#photo').getAttribute('src'), '/img/photo.png', 'Photo keeps its pixels');
  assert.doesNotMatch(await pics.locator('#photo').evaluate(el => getComputedStyle(el).filter), /hexmix/, 'Photo is not toned by default');
  // CSS pictures: a background, image-set() and ::before content.
  await pics.waitForFunction(() => getComputedStyle(document.getElementById('cssbg')!).backgroundImage.includes('blob:'), null, {timeout: 8000});
  await pics.waitForFunction(() => getComputedStyle(document.getElementById('sheetbg')!).backgroundImage.includes('blob:'), null, {timeout: 8000});
  await pics.waitForFunction(() => getComputedStyle(document.getElementById('before')!, '::before').content.includes('blob:'), null, {timeout: 8000});
  // Text on a recolored CSS picture is readable on it.
  await pics.waitForTimeout(400);
  const heroAverage = await pics.evaluate(async () => {
    const url = getComputedStyle(document.querySelector('.hero')!).backgroundImage.match(/url\("?([^")]+)/)![1];
    const img = new Image(); img.src = url; await img.decode();
    const c = Object.assign(document.createElement('canvas'), {width: 64, height: 64}).getContext('2d')!;
    c.drawImage(img, 0, 0);
    const d = c.getImageData(0, 0, 64, 64).data; let r = 0, g = 0, b = 0, n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3]) { r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
    return '#' + [r, g, b].map(v => Math.round(v / n).toString(16).padStart(2, '0')).join('');
  });
  const heroText = await color(pics, '#onhero', 'color');
  assert(ratio(heroText, heroAverage) >= 4.4, `Text on a recolored CSS picture is readable: ${heroText} on ${heroAverage}`);
  // An element added later that uses a rule whose picture wasn't needed before is recolored.
  await pics.evaluate(() => document.querySelector('main')!.append(Object.assign(document.createElement('div'), {id: 'laterbg', className: 'later-bg'})));
  // An SVG picture set with xlink:href is recolored, and so is the one the page swaps in.
  const xlinkOf = () => pics.evaluate(() => document.querySelector('#svgpic image')!.getAttributeNS('http://www.w3.org/1999/xlink', 'href')!);
  await pics.waitForFunction(() => document.querySelector('#svgpic image')!.getAttributeNS('http://www.w3.org/1999/xlink', 'href')!.startsWith('blob:'), null, {timeout: 8000});
  const firstCopy = await xlinkOf();
  await pics.evaluate(() => document.querySelector('#svgpic image')!.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', '/img/white.png?xlink'));
  await pics.waitForFunction(first => { const href = document.querySelector('#svgpic image')!.getAttributeNS('http://www.w3.org/1999/xlink', 'href')!; return href.startsWith('blob:') && href !== first; }, firstCopy, {timeout: 8000});
  // A ::before icon whose rule matches only once the page adds a class.
  await pics.evaluate(() => document.getElementById('menu')!.classList.add('open'));
  await pics.waitForFunction(() => getComputedStyle(document.getElementById('menu')!, '::before').backgroundImage.includes('blob:'), null, {timeout: 8000});
  await pics.waitForFunction(() => getComputedStyle(document.getElementById('laterbg')!).backgroundImage.includes('blob:'), null, {timeout: 8000});
  // A rule for elements not on this page isn't downloaded.
  assert.match(await pics.evaluate(() => [...document.styleSheets[0].cssRules].map(r => r.cssText).join('\n')), /img\/never\.png/, 'Unused rule keeps its picture');
  // An icon drawn from a sprite file, an SVG document in <object>, a favicon and a picture in a shadow root.
  await pics.waitForFunction(() => document.querySelector('#sprite use')!.getAttribute('href')!.startsWith('#hexmix'), null, {timeout: 8000});
  const spriteFill = await pics.evaluate(() => getComputedStyle(document.querySelector(document.querySelector('#sprite use')!.getAttribute('href')! + ' circle')!).fill);
  near(toHex(spriteFill), palette.primary, 'Sprite icon');
  await pics.waitForFunction(() => document.getElementById('obj')!.getAttribute('data')!.startsWith('blob:'), null, {timeout: 8000});
  await pics.waitForFunction(() => document.querySelector('link[rel=icon]')!.getAttribute('href')!.startsWith('blob:'), null, {timeout: 8000});
  await pics.waitForFunction(() => getComputedStyle(document.querySelector('x-pictures')!.shadowRoot!.getElementById('inner')!).content.includes('blob:'), null, {timeout: 8000});
  // A logo the page draws as a white silhouette takes the palette color white maps to.
  await pics.waitForFunction(() => getComputedStyle(document.getElementById('silhouette')!).filter.includes('hexmix-fill-'), null, {timeout: 8000});
  const fillId = (await pics.locator('#silhouette').evaluate(el => getComputedStyle(el).filter)).match(/hexmix-fill-([0-9a-f]{6})/)![1];
  near(`#${fillId}`, palette.background, 'Silhouette color follows white', 12);
  assert.match(await pics.locator('#silhouette').evaluate(el => getComputedStyle(el).filter), /drop-shadow/, 'Silhouette keeps its shadow');
  // On a bar that stays dark, a white silhouette stays light enough to see.
  await pics.waitForFunction(() => getComputedStyle(document.getElementById('darksilhouette')!).filter.includes('hexmix-fill-'), null, {timeout: 8000});
  const darkFill = '#' + (await pics.locator('#darksilhouette').evaluate(el => getComputedStyle(el).filter)).match(/hexmix-fill-([0-9a-f]{6})/)![1];
  const darkBar = await color(pics, '#darkbar');
  assert(ratio(darkFill, darkBar) >= 3, `A white silhouette stays visible on a dark bar: ${darkFill} on ${darkBar}`);
  // A picture far down the page is recolored once it comes near.
  assert.equal(await pics.locator('#lazy').getAttribute('src'), '/img/flat.png?lazy', 'Far picture waits');
  await pics.locator('#lazy').scrollIntoViewIfNeeded();
  await recolored('#lazy');
  await pics.evaluate(() => scrollTo(0, 0));
  // A picture the page swaps later is recolored again, and its new picture is the one restored.
  await recolored('#swapped');
  const swapCopy = await pics.locator('#swapped').evaluate(el => getComputedStyle(el).content);
  await pics.evaluate(() => document.getElementById('swapped')!.setAttribute('src', '/img/logo.svg?second'));
  await pics.waitForFunction(first => { const img = document.getElementById('swapped') as HTMLImageElement; const c = getComputedStyle(img).content; return img.currentSrc.includes('second') && c.includes('blob:') && c !== first; }, swapCopy, {timeout: 8000})
    .catch(() => { throw new Error('An image given a new picture still shows the copy of the old one'); });
  await pics.waitForTimeout(300);
  near(await pixelOf(pics, '#swapped', 0.1, 0.5), palette.primary, 'Swapped picture is recolored');
  // A picture on a site the extension may not read is named in the notice.
  await picsDock.getByText('Some colors come from another site and may not change.').waitFor({timeout: 8000});
  assert.equal(await pics.locator('#blockedimg').getAttribute('src'), `${blockedURL}/img/flat.png`, 'Unreadable picture is left alone');
  // Another palette recolors the pictures again.
  await picsDock.getByRole('button', {name: /^Browse palettes/}).click();
  await picsDock.getByRole('button', {name: 'Apply Blue hour'}).click();
  await pics.keyboard.press('Escape');
  await bodyIs(pics, blueHour.background);
  await pics.waitForFunction(async ([expected]) => {
    const img = document.getElementById('flat') as HTMLImageElement;
    const probe = new Image(); probe.src = getComputedStyle(img).content.match(/url\("([^"]+)/)![1]; await probe.decode();
    const c = Object.assign(document.createElement('canvas'), {width: 64, height: 64}).getContext('2d')!;
    c.drawImage(probe, 0, 0);
    const [r, g, b] = c.getImageData(12, 32, 1, 1).data;
    const [x, y, z] = [1, 3, 5].map(i => parseInt(expected.slice(i, i + 2), 16));
    return Math.max(Math.abs(r - x), Math.abs(g - y), Math.abs(b - z)) <= 6;
  }, [blueHour.primary], {timeout: 8000});
  // Photos, video, canvas and pictures that can't be read are toned when photos are turned on.
  const photosButton = picsDock.getByRole('button', {name: 'Recolor photos and video'});
  assert.equal(await photosButton.getAttribute('aria-pressed'), 'false');
  await photosButton.click();
  assert.equal(await photosButton.getAttribute('aria-pressed'), 'true');
  for (const selector of ['#photo', '#video', '#canvas', '#blockedimg', '#huge', '#cutout'])
    await pics.waitForFunction(s => getComputedStyle(document.querySelector(s)!).filter.includes('hexmix-photo'), selector, {timeout: 8000})
      .catch(async e => { throw new Error(`${selector} is not toned: ${await pics.evaluate(() => ['#photo', '#video', '#canvas', '#blockedimg'].map(s => s + ' ' + getComputedStyle(document.querySelector(s)!).filter).join(' | '))}`, {cause: e}); });
  assert.doesNotMatch(await pics.locator('#flat').evaluate(el => getComputedStyle(el).filter), /hexmix/, 'Recolored graphics are not toned');
  // The toned photo really changes on screen.
  const photoBox = (await pics.locator('#photo').boundingBox())!;
  const shot = await pics.screenshot({clip: {x: photoBox.x + 40, y: photoBox.y + 30, width: 1, height: 1}});
  const tonedPixel = await pics.evaluate(async b64 => { const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode(); const c = Object.assign(document.createElement('canvas'), {width: 1, height: 1}).getContext('2d')!; c.drawImage(img, 0, 0); return [...c.getImageData(0, 0, 1, 1).data.slice(0, 3)]; }, shot.toString('base64'));
  const originalPixel = await pixelOf(pics, '#photo', 40 / 96, 30 / 64);
  assert(distance('#' + tonedPixel.map(v => v.toString(16).padStart(2, '0')).join(''), originalPixel) > 12, `Toned photo differs on screen: ${tonedPixel} vs ${originalPixel}`);
  await pics.screenshot({path: `${out}/images-photos.png`});
  // A copy of a toned photo is toned, and loses the tone with the photo.
  await pics.evaluate(() => document.getElementById('photo')!.after(Object.assign(document.getElementById('photo')!.cloneNode(true) as Element, {id: 'photocopy'})));
  await pics.waitForFunction(() => getComputedStyle(document.getElementById('photocopy')!).filter.includes('hexmix-photo'), null, {timeout: 8000});
  await photosButton.click();
  await pics.waitForFunction(() => !getComputedStyle(document.getElementById('photo')!).filter.includes('hexmix'), null, {timeout: 5000});
  assert.equal(await pics.locator('#photocopy').evaluate(el => getComputedStyle(el).filter), 'none', 'The copied photo loses its tone');
  // Picking a color from a picture, through the dock's free slot, gives that color's family a role of its own.
  const picked = await freeRole(picsDock);
  await picsDock.getByRole('button', {name: 'Give an element its own color'}).click();
  await pics.locator('div[data-hexmix-ui]').first().waitFor({state: 'attached'});
  const logoBox = (await pics.locator('#logo').boundingBox())!;
  await pics.mouse.click(logoBox.x + 10, logoBox.y + 20);
  await pics.waitForFunction(async ([expected]) => {
    const img = document.getElementById('logo') as HTMLImageElement;
    const probe = new Image(); probe.src = getComputedStyle(img).content.match(/url\("([^"]+)/)?.[1] ?? ''; try { await probe.decode(); } catch { return false; }
    const c = Object.assign(document.createElement('canvas'), {width: 100, height: 40}).getContext('2d')!;
    c.drawImage(probe, 0, 0, 100, 40);
    const [r, g, b] = c.getImageData(10, 20, 1, 1).data;
    const [x, y, z] = [1, 3, 5].map(i => parseInt(expected.slice(i, i + 2), 16));
    return Math.max(Math.abs(r - x), Math.abs(g - y), Math.abs(b - z)) <= 6;
  }, [blueHour[picked.role]], {timeout: 8000});
  await picsDock.getByRole('toolbar').waitFor();
  // The picked color has a swatch now. Clearing the pick takes the swatch away and closes its editor.
  await picsDock.getByRole('button', {name: `${picked.label} color`}).click();
  await picsDock.getByRole('button', {name: 'Clear picked elements'}).click();
  await picsDock.getByRole('button', {name: `${picked.label} color`}).waitFor({state: 'detached'});
  await picsDock.getByRole('dialog').waitFor({state: 'detached'});
  // Picking from a CSS picture follows its size, position and repeat: 110px in is 4px into the third blue tile.
  await picsDock.getByRole('button', {name: 'Give an element its own color'}).click();
  await pics.locator('div[data-hexmix-ui]').first().waitFor({state: 'attached'});
  const tileBox = (await pics.locator('#tiled').boundingBox())!;
  await pics.mouse.click(tileBox.x + 110, tileBox.y + 10);
  await pics.waitForFunction(async ([expected]) => {
    const url = getComputedStyle(document.getElementById('tiled')!).backgroundImage.match(/url\("([^"]+)/)?.[1];
    if (!url?.startsWith('blob:')) return false;
    const probe = new Image(); probe.src = url; try { await probe.decode(); } catch { return false; }
    const c = Object.assign(document.createElement('canvas'), {width: 64, height: 64}).getContext('2d')!;
    c.drawImage(probe, 0, 0);
    const [r, g, b] = c.getImageData(10, 20, 1, 1).data;
    const [x, y, z] = [1, 3, 5].map(i => parseInt(expected.slice(i, i + 2), 16));
    return Math.max(Math.abs(r - x), Math.abs(g - y), Math.abs(b - z)) <= 6;
  }, [blueHour[picked.role]], {timeout: 8000});
  await picsDock.getByRole('toolbar').waitFor();
  await picsDock.getByRole('button', {name: `${picked.label} color`}).click();
  await picsDock.getByRole('button', {name: 'Clear picked elements'}).click();
  await picsDock.getByRole('button', {name: `${picked.label} color`}).waitFor({state: 'detached'});
  await pics.keyboard.press('Escape');
  await pics.screenshot({path: `${out}/images.png`});
  // A page copying a changed element, as carousels do, gets a copy that is recolored and restored like its own.
  await pics.evaluate(() => document.getElementById('logo')!.after(Object.assign(document.getElementById('logo')!.cloneNode(true) as Element, {id: 'logocopy'})));
  await pics.waitForFunction(() => getComputedStyle(document.getElementById('logocopy')!).content.includes('blob:'), null, {timeout: 8000});
  // A copy made just before closing, before the extension sees it.
  await pics.evaluate(() => document.getElementById('logo')!.after(Object.assign(document.getElementById('logo')!.cloneNode(true) as Element, {id: 'lastcopy'})));
  // Closing puts every picture back.
  await picsDock.getByRole('button', {name: 'Restore original colors and close'}).click();
  await picsDock.waitFor({state: 'detached'});
  assert.equal(await pics.locator('#logo').getAttribute('src'), originalSrc);
  assert.equal(await pics.locator('picture source').first().getAttribute('srcset'), '/img/flat.png?a 1x, /img/flat.png?b 2x');
  assert.equal(await pics.locator('#logo').evaluate(el => getComputedStyle(el).content), 'normal', 'Images are drawn from their own pictures again');
  assert.match(await pics.locator('#dense').evaluate(el => getComputedStyle(el).content), /img\/flat\.png\?dense/, 'The page’s own CSS content comes back');
  for (const id of ['#logocopy', '#photocopy', '#lastcopy']) {
    assert.equal(await pics.locator(id).evaluate(el => getComputedStyle(el).content), 'normal', `${id} is drawn from its own picture`);
    assert.equal(await pics.locator(id).evaluate(el => getComputedStyle(el).filter), 'none', `${id} loses the photo tone`);
  }
  assert.equal(await pics.locator('#pic').getAttribute('src'), '/img/flat.png?c');
  assert.equal(await pics.locator('#swapped').getAttribute('src'), '/img/logo.svg?second', 'The page’s own later picture is restored');
  assert.equal(await pics.locator('#sprite use').getAttribute('href'), '/img/sprite.svg#dot');
  assert.equal(await pics.locator('#obj').getAttribute('data'), '/img/logo.svg?obj');
  assert.equal(await pics.locator('link[rel=icon]').getAttribute('href'), '/img/flat.png?icon');
  assert.equal(await pics.evaluate(() => document.querySelector('x-pictures')!.shadowRoot!.getElementById('inner')!.getAttribute('src')), '/img/logo.svg?shadow');
  assert.equal(await pics.locator('svg[data-hexmix-ui]').count(), 0, 'Sprite and filter holders are removed');
  assert.equal(await pics.locator('#silhouette').evaluate(el => getComputedStyle(el).filter), 'brightness(0) invert(1) drop-shadow(rgb(0, 0, 0) 0px 0px 1px)', 'Silhouette filter is restored');
  assert.doesNotMatch(await pics.evaluate(() => getComputedStyle(document.getElementById('cssbg')!).backgroundImage), /blob:/, 'CSS picture is restored');
  assert.doesNotMatch(await pics.evaluate(() => getComputedStyle(document.getElementById('menu')!, '::before').backgroundImage), /blob:/, 'The ::before picture is restored');
  assert.equal(await pics.evaluate(() => document.querySelector('#svgpic image')!.getAttributeNS('http://www.w3.org/1999/xlink', 'href')), '/img/white.png?xlink', 'The page’s swapped SVG picture is restored');
  await pics.close();

  // On a gray page, the logo's own colors still take the palette's brand colors.
  {
    const gray = await context.newPage();
    gray.on('pageerror', e => errors.push(e.message));
    await gray.goto(`${site.url}/neutral`);
    await openDock(context, gray);
    await gray.waitForFunction(() => getComputedStyle(document.getElementById('logo')!).content.includes('blob:'), null, {timeout: 8000});
    near(await pixelOf(gray, '#logo', 0.2, 0.5), blueHour.primary, 'Logo on a gray page', 12);
    // A theme class switches an image's CSS picture to one another element already shows.
    await gray.waitForFunction(() => getComputedStyle(document.getElementById('mark')!).content.includes('blob:'), null, {timeout: 8000});
    const dayMark = await gray.locator('#mark').evaluate(el => getComputedStyle(el).content);
    await gray.evaluate(() => document.body.classList.add('night'));
    await gray.waitForFunction(old => { const c = getComputedStyle(document.getElementById('mark')!).content; return c.includes('blob:') && c !== old; }, dayMark, {timeout: 8000})
      .catch(() => { throw new Error('An image whose CSS picture a theme class changed still shows the old copy'); });
    await dockOf(gray).getByRole('button', {name: 'Restore original colors and close'}).click();
    await dockOf(gray).waitFor({state: 'detached'});
    await gray.close();
  }
  // A page held in place by an open dialog keeps its white background as the page's, though a dark band covers
  // most of the window.
  {
    const locked = await context.newPage();
    locked.on('pageerror', e => errors.push(e.message));
    await locked.goto(`${site.url}/locked`);
    await openDock(context, locked);
    await locked.waitForFunction(() => getComputedStyle(document.body).backgroundColor !== 'rgb(255, 255, 255)', null, {timeout: 8000});
    near(await color(locked, 'body'), blueHour.background, 'A page held in place by a dialog', 6);
    // The backdrop dimming the page behind the dialog stays a see-through black.
    assert.equal(await locked.locator('#backdrop').evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0.4)', 'A dialog backdrop stays dark');
    await dockOf(locked).getByRole('button', {name: 'Restore original colors and close'}).click();
    await dockOf(locked).waitFor({state: 'detached'});
    await locked.close();
  }
  // See-through text and a field's placeholder stay readable, though neither is solid text in the page.
  {
    const faint = await context.newPage();
    faint.on('pageerror', e => errors.push(e.message));
    await faint.goto(`${site.url}/faint`);
    await openDock(context, faint);
    await faint.waitForFunction(() => getComputedStyle(document.body).backgroundColor !== 'rgb(255, 255, 255)', null, {timeout: 8000});
    await faint.waitForTimeout(500);
    const seen = (selector: string, layer?: string) => faint.locator(selector).evaluate((el, layer) => {
      const c = Object.assign(document.createElement('canvas'), {width: 1, height: 1}).getContext('2d')!, boxes: Element[] = [];
      const read = () => '#' + [...c.getImageData(0, 0, 1, 1).data].slice(0, 3).map(v => v.toString(16).padStart(2, '0')).join('');
      for (let box: Element | null = el; box; box = box.parentElement) boxes.unshift(box);
      for (const box of boxes) { c.fillStyle = getComputedStyle(box).backgroundColor; c.fillRect(0, 0, 1, 1); }
      const surface = read();
      c.fillStyle = getComputedStyle(el, layer).color; c.fillRect(0, 0, 1, 1);
      return [read(), surface];
    }, layer);
    for (const [selector, layer] of [['#caption'], ['#field', '::placeholder'], ['#faintfield', '::placeholder']]) {
      const [text, surface] = await seen(selector, layer);
      assert(ratio(text, surface) >= 4.4, `Faint text stays readable: ${selector} ${text} on ${surface}`);
    }
    const ends = await faint.locator('#gradient').evaluate(el => getComputedStyle(el).backgroundImage.match(/rgb\([^)]*\)/g)!.map(c => '#' + c.match(/\d+/g)!.map(v => Number(v).toString(16).padStart(2, '0')).join('')));
    const onGradient = await color(faint, '#ongradient', 'color');
    for (const end of ends) assert(ratio(onGradient, end) >= 4.4, `Text on a gradient is readable at both ends: ${onGradient} on ${ends}`);
    await dockOf(faint).getByRole('button', {name: 'Restore original colors and close'}).click();
    await dockOf(faint).waitFor({state: 'detached'});
    await faint.close();
  }
  // A gradient under a canvas is a backdrop and is recolored. One drawn over it was made for the picture and stays.
  {
    const charts = await context.newPage();
    charts.on('pageerror', e => errors.push(e.message));
    await charts.goto(`${site.url}/canvas`);
    await openDock(context, charts);
    await charts.waitForFunction(() => getComputedStyle(document.body).backgroundColor !== 'rgb(255, 255, 255)', null, {timeout: 8000});
    await charts.waitForTimeout(500);
    const image = (id: string) => charts.locator(id).evaluate(el => getComputedStyle(el).backgroundImage);
    assert.doesNotMatch(await image('#undercanvas'), /rgb\(255, 165, 119\)/, 'A gradient drawn under a canvas is recolored');
    assert.match(await image('#overcanvas'), /rgb\(255, 165, 119\)/, 'A gradient drawn over a canvas keeps its colors');
    await dockOf(charts).getByRole('button', {name: 'Restore original colors and close'}).click();
    await dockOf(charts).waitFor({state: 'detached'});
    await charts.close();
  }
  // A headline on a layer drawn over a video stays readable on that layer.
  {
    const hero = await context.newPage();
    hero.on('pageerror', e => errors.push(e.message));
    await hero.goto(`${site.url}/videohero`);
    await openDock(context, hero);
    await hero.waitForFunction(() => getComputedStyle(document.body).backgroundColor !== 'rgb(0, 0, 0)', null, {timeout: 8000});
    await hero.waitForTimeout(500);
    const head = await color(hero, '#videohead', 'color'), page = await color(hero, 'body');
    assert(ratio(head, page) >= 3, `A headline on a layer over a video stays readable: ${head} on ${page}`);
    await dockOf(hero).getByRole('button', {name: 'Restore original colors and close'}).click();
    await dockOf(hero).waitFor({state: 'detached'});
    await hero.close();
  }
  // A button whose color family is led by a large pale tint of it takes the palette's color for it,
  // not one as much darker as the button is than the tint.
  {
    const pale = await context.newPage();
    pale.on('pageerror', e => errors.push(e.message));
    await pale.goto(`${site.url}/paleled`);
    await openDock(context, pale);
    await pale.waitForFunction(() => getComputedStyle(document.getElementById('paleledbutton')!).backgroundColor !== 'rgb(22, 106, 234)', null, {timeout: 8000});
    near(await color(pale, '#paleledbutton'), '#82a4d3', 'A button in a family led by a pale tint', 12);
    await dockOf(pale).getByRole('button', {name: 'Restore original colors and close'}).click();
    await dockOf(pale).waitFor({state: 'detached'});
    await pale.close();
  }
  // A field's floating label, laid over the field's box rather than inside it, stays readable on the box.
  {
    const field = await context.newPage();
    field.on('pageerror', e => errors.push(e.message));
    await field.goto(`${site.url}/fieldlabel`);
    await openDock(context, field);
    await field.waitForFunction(() => getComputedStyle(document.body).backgroundColor !== 'rgb(0, 0, 0)', null, {timeout: 8000});
    await field.waitForTimeout(500);
    const label = await color(field, '#floatlabel', 'color');
    const box = await field.locator('#floatlabel').evaluate(el => getComputedStyle(el.previousElementSibling!).backgroundColor);
    assert(ratio(label, toHex(box)) >= 3, `A floating label stays readable on its field: ${label} on ${box}`);
    await dockOf(field).getByRole('button', {name: 'Restore original colors and close'}).click();
    await dockOf(field).waitFor({state: 'detached'});
    await field.close();
  }
  // Text a web component draws on its own dark bar stays readable on that bar, not on the page under it.
  {
    const shadow = await context.newPage();
    shadow.on('pageerror', e => errors.push(e.message));
    await shadow.goto(`${site.url}/shadownav`);
    await openDock(context, shadow);
    await shadow.waitForFunction(() => getComputedStyle(document.body).backgroundColor !== 'rgb(255, 255, 255)', null, {timeout: 8000});
    await shadow.waitForTimeout(500);
    const [label, bar] = [await color(shadow, '#shadowlabel', 'color'), await color(shadow, 'top-nav nav')];
    assert(ratio(label, bar) >= 4.5, `Text in a web component stays readable on its bar: ${label} on ${bar}`);
    await dockOf(shadow).getByRole('button', {name: 'Restore original colors and close'}).click();
    await dockOf(shadow).waitFor({state: 'detached'});
    await shadow.close();
  }
  // Text on a carousel's photo keeps its colors on the next palette, after the carousel has slid.
  {
    const slides = await context.newPage();
    slides.on('pageerror', e => errors.push(e.message));
    await slides.goto(`${site.url}/carousel`);
    await openDock(context, slides);
    await slides.waitForFunction(() => getComputedStyle(document.body).backgroundColor !== 'rgb(255, 255, 255)', null, {timeout: 8000});
    await slides.waitForTimeout(500);
    await slides.locator('#track').evaluate(el => { (el as HTMLElement).style.transform = 'translateX(-300px)'; });
    await dockOf(slides).getByRole('button', {name: /^Browse palettes/}).click();
    await dockOf(slides).getByRole('button', {name: 'Apply Garden party'}).click();
    await slides.waitForTimeout(800);
    assert.equal(await slides.locator('#nextslide').evaluate(el => getComputedStyle(el).color), 'rgb(255, 255, 255)', 'Text on the slide now shown keeps its colors on the next palette');
    // Later pages open with the last palette used.
    await dockOf(slides).getByRole('button', {name: 'Apply Blue hour'}).click();
    await slides.waitForTimeout(300);
    await dockOf(slides).getByRole('button', {name: 'Restore original colors and close'}).click();
    await dockOf(slides).waitFor({state: 'detached'});
    await slides.close();
  }
  // A large pale panel tinted with the brand's hue stays a surface on a dark palette, not a bright block.
  {
    const panels = await context.newPage();
    panels.on('pageerror', e => errors.push(e.message));
    await panels.goto(`${site.url}/palepanel`);
    await openDock(context, panels);
    await dockOf(panels).getByRole('button', {name: /^Browse palettes/}).click();
    await dockOf(panels).getByRole('button', {name: 'Apply After hours'}).click();
    await bodyIs(panels, palette.background);
    await panels.waitForTimeout(500);
    const [panel, card, page] = [await color(panels, '#palepanel'), await color(panels, '#panelcard'), await color(panels, 'body')];
    assert(lightness(panel) < 255 && distance(panel, page) < 60, `A large pale panel stays near the page on a dark palette: ${panel} on ${page}`);
    assert(distance(panel, card) > 4, `The panel stays apart from the cards it holds: ${panel} and ${card}`);
    // Later pages open with the last palette used.
    await dockOf(panels).getByRole('button', {name: 'Apply Blue hour'}).click();
    await panels.waitForTimeout(300);
    await dockOf(panels).getByRole('button', {name: 'Restore original colors and close'}).click();
    await dockOf(panels).waitFor({state: 'detached'});
    await panels.close();
  }
  // A page tinted a little, like a newspaper's salmon pink, takes the palette's background instead of turning inside out.
  {
    const tinted = await context.newPage();
    tinted.on('pageerror', e => errors.push(e.message));
    await tinted.goto(`${site.url}/tinted`);
    await openDock(context, tinted);
    await dockOf(tinted).getByRole('button', {name: /^Browse palettes/}).click();
    await dockOf(tinted).getByRole('button', {name: 'Apply After hours'}).click();
    await tinted.waitForTimeout(1500);
    const [page, box, text] = [await color(tinted, 'body'), await color(tinted, '#tintedbox'), await color(tinted, '#tintedtext', 'color')];
    assert(distance(page, palette.background) < 4, `A tinted page takes the palette's background: ${page}`);
    assert(lightness(box) < 300 && distance(box, page) < 60, `A panel on a tinted page stays near the page: ${box} on ${page}`);
    assert(ratio(text, page) >= 4.5, `Text on a tinted page stays readable: ${text} on ${page}`);
    // Later pages open with the last palette used.
    await dockOf(tinted).getByRole('button', {name: 'Apply Blue hour'}).click();
    await tinted.waitForTimeout(300);
    await dockOf(tinted).getByRole('button', {name: 'Restore original colors and close'}).click();
    await dockOf(tinted).waitFor({state: 'detached'});
    await tinted.close();
  }
  // On a light palette, sliders, progress bars and checkboxes keep light tracks and boxes: Chrome
  // draws those dark when the accent color is light next to white.
  {
    const controls = await context.newPage();
    controls.on('pageerror', e => errors.push(e.message));
    await controls.goto(`${site.url}/controls`);
    await openDock(context, controls);
    await dockOf(controls).getByRole('button', {name: /^Browse palettes/}).click();
    await dockOf(controls).getByRole('button', {name: 'Apply Garden party'}).click();
    await controls.waitForTimeout(1500);
    for (const sel of ['#rng', '#prog', '#check']) {
      const accent = await color(controls, sel, 'accent-color');
      assert(ratio(accent, '#ffffff') >= 3.7, `A control's accent is dark enough for light tracks on a light palette: ${sel} ${accent}`);
    }
    // The keyboard focus ring takes the palette's accent instead of the browser's blue.
    await controls.locator('#rng').focus();
    await controls.keyboard.press('ArrowRight');
    const [ring, accent] = [await color(controls, '#rng', 'outline-color'), await color(controls, '#rng', 'accent-color')];
    assert(distance(ring, accent) < 4, `The focus ring takes the palette's accent: ${ring}, accent ${accent}`);
    await dockOf(controls).getByRole('button', {name: 'Apply Blue hour'}).click();
    await controls.waitForTimeout(300);
    await dockOf(controls).getByRole('button', {name: 'Restore original colors and close'}).click();
    await dockOf(controls).waitFor({state: 'detached'});
    await controls.close();
  }
  // A small pale yellow tag and highlight stay light tints like their sibling tags, not dark blocks.
  {
    const tags = await context.newPage();
    tags.on('pageerror', e => errors.push(e.message));
    await tags.goto(`${site.url}/badges`);
    await openDock(context, tags);
    await dockOf(tags).getByRole('button', {name: /^Browse palettes/}).click();
    await dockOf(tags).getByRole('button', {name: 'Apply After hours'}).click();
    await bodyIs(tags, palette.background);
    await tags.waitForTimeout(1000);
    const ok = await color(tags, '#okbadge');
    for (const sel of ['#warnbadge', '#hit']) {
      const bg = await color(tags, sel);
      assert(lightness(bg) > 600, `A small pale tint stays light like its siblings: ${sel} ${bg}, beside ${ok}`);
      assert(ratio(await color(tags, sel, 'color'), bg) >= 4.5, `Its text stays readable: ${sel}`);
    }
    // A pale tinted border is a quiet line near the page, as a gray border is, not a bright outline.
    const edge = await color(tags, '#outlined', 'border-top-color');
    assert(lightness(edge) < 300 && distance(edge, palette.background) < 60, `A pale border stays a quiet line: ${edge}`);
    // A selected row in a sidebar is a surface too, not a bright bar in a dark menu.
    const row = await color(tags, '#navsel');
    assert(lightness(row) < 300, `A pale selected menu row becomes a dark surface: ${row}`);
    assert(ratio(await color(tags, '#navsel', 'color'), row) >= 4.5, 'The selected row text stays readable');
    // A wide pale callout across the article is a panel, not a tag: it turns into a dark surface.
    const callout = await color(tags, '#callout');
    assert(lightness(callout) < 300 && distance(callout, palette.background) < 40, `A wide pale callout becomes a surface near the page: ${callout}`);
    assert(ratio(await color(tags, '#callout', 'color'), callout) >= 4.5, 'The callout text stays readable');
    await dockOf(tags).getByRole('button', {name: 'Apply Blue hour'}).click();
    await tags.waitForTimeout(300);
    await dockOf(tags).getByRole('button', {name: 'Restore original colors and close'}).click();
    await dockOf(tags).waitFor({state: 'detached'});
    await tags.close();
  }
  // On a navy or deep purple page, a panel a shade lighter stays a surface near the page instead of becoming a brand-colored block.
  for (const route of ['/navy', '/purple']) {
    const navy = await context.newPage();
    navy.on('pageerror', e => errors.push(e.message));
    await navy.goto(`${site.url}${route}`);
    await openDock(context, navy);
    await dockOf(navy).getByRole('button', {name: /^Browse palettes/}).click();
    await dockOf(navy).getByRole('button', {name: 'Apply After hours'}).click();
    await navy.waitForTimeout(1500);
    const [page, panel, button] = [await color(navy, 'body'), await color(navy, '#navypanel'), await color(navy, '#navybutton')];
    assert(distance(page, palette.background) < 4, `A ${route.slice(1)} page takes the palette's background: ${page}`);
    assert(distance(panel, page) < 40, `A panel a shade off a ${route.slice(1)} page stays near the page: ${panel} on ${page}`);
    assert(distance(button, page) > 80, `The page's brand button still stands out: ${button} on ${page}`);
    // Later pages open with the last palette used.
    await dockOf(navy).getByRole('button', {name: 'Apply Blue hour'}).click();
    await navy.waitForTimeout(300);
    await dockOf(navy).getByRole('button', {name: 'Restore original colors and close'}).click();
    await dockOf(navy).waitFor({state: 'detached'});
    await navy.close();
  }
  // A link underlined with a gradient drawn as its background is on the page, not on the underline's color.
  {
    const under = await context.newPage();
    under.on('pageerror', e => errors.push(e.message));
    await under.goto(`${site.url}/underline`);
    await openDock(context, under);
    await dockOf(under).getByRole('button', {name: /^Browse palettes/}).click();
    await dockOf(under).getByRole('button', {name: 'Apply After hours'}).click();
    await bodyIs(under, palette.background);
    await under.waitForTimeout(500);
    const [link, page] = [await color(under, '#underlink', 'color'), await color(under, 'body')];
    assert(ratio(link, page) >= 4.5, `A link with a gradient underline stays readable: ${link} on ${page}`);
    // Later pages open with the last palette used.
    await dockOf(under).getByRole('button', {name: 'Apply Blue hour'}).click();
    await under.waitForTimeout(300);
    await dockOf(under).getByRole('button', {name: 'Restore original colors and close'}).click();
    await dockOf(under).waitFor({state: 'detached'});
    await under.close();
  }
  // So does a pale banner floating over a long page, though it covers little of the page.
  {
    const banner = await context.newPage();
    banner.on('pageerror', e => errors.push(e.message));
    await banner.goto(`${site.url}/floatbanner`);
    await openDock(context, banner);
    await dockOf(banner).getByRole('button', {name: /^Browse palettes/}).click();
    await dockOf(banner).getByRole('button', {name: 'Apply After hours'}).click();
    await bodyIs(banner, palette.background);
    await banner.waitForTimeout(500);
    const [floating, page] = [await color(banner, '#floatbanner'), await color(banner, 'body')];
    assert(distance(floating, page) < 60, `A pale floating banner stays near the page on a dark palette: ${floating} on ${page}`);
    // Later pages open with the last palette used.
    await dockOf(banner).getByRole('button', {name: 'Apply Blue hour'}).click();
    await banner.waitForTimeout(300);
    await dockOf(banner).getByRole('button', {name: 'Restore original colors and close'}).click();
    await dockOf(banner).waitFor({state: 'detached'});
    await banner.close();
  }
  // Text under a banner that covers it, like a cookie notice, is fitted to its own surface, not the banner.
  {
    const covered = await context.newPage();
    covered.on('pageerror', e => errors.push(e.message));
    await covered.goto(`${site.url}/coverednav`);
    await openDock(context, covered);
    await covered.waitForFunction(() => getComputedStyle(document.body).backgroundColor !== 'rgb(255, 255, 255)', null, {timeout: 8000});
    await covered.waitForTimeout(500);
    await covered.locator('#cookiebanner').evaluate(el => el.remove());
    await covered.waitForTimeout(500);
    const [label, page] = [await color(covered, '#coveredlabel', 'color'), await color(covered, 'body')];
    assert(ratio(label, page) >= 4.5, `Text a banner covered stays readable once the banner closes: ${label} on ${page}`);
    await dockOf(covered).getByRole('button', {name: 'Restore original colors and close'}).click();
    await dockOf(covered).waitFor({state: 'detached'});
    await covered.close();
  }
  // An image that draws nothing, like a lazy one with no source yet, doesn't keep text's colors as if it were a photo.
  {
    const ghost = await context.newPage();
    ghost.on('pageerror', e => errors.push(e.message));
    await ghost.goto(`${site.url}/ghostimage`);
    await openDock(context, ghost);
    await ghost.waitForFunction(() => getComputedStyle(document.body).backgroundColor !== 'rgb(255, 255, 255)', null, {timeout: 8000});
    await ghost.waitForTimeout(300);
    const [text, page] = [await color(ghost, '#ghosttext', 'color'), await color(ghost, 'body')];
    assert(ratio(text, page) >= 4.5 && text !== '#000000', `Text over an image that draws nothing follows the palette: ${text} on ${page}`);
    await dockOf(ghost).getByRole('button', {name: 'Restore original colors and close'}).click();
    await dockOf(ghost).waitFor({state: 'detached'});
    await ghost.close();
  }
  // A filled button whose color maps close to the page's keeps standing out from the page.
  {
    const third = await context.newPage();
    third.on('pageerror', e => errors.push(e.message));
    await third.goto(`${site.url}/thirdbutton`);
    await openDock(context, third);
    await third.waitForFunction(() => getComputedStyle(document.getElementById('thirdbutton')!).backgroundColor !== 'rgb(22, 106, 234)', null, {timeout: 8000});
    await third.waitForTimeout(300);
    const [button, label, page] = [await color(third, '#thirdbutton'), await color(third, '#thirdbutton', 'color'), await color(third, 'body')];
    assert(ratio(button, page) >= 2.5 && ratio(label, button) >= 4.5, `A button stands out from the page, with a readable label: ${label} on ${button} on ${page}`);
    await dockOf(third).getByRole('button', {name: 'Restore original colors and close'}).click();
    await dockOf(third).waitFor({state: 'detached'});
    await third.close();
  }
  // On a page that allows no recolored copies, graphics are toned like photos when photos are on.
  {
    const strict = await context.newPage();
    strict.on('pageerror', e => errors.push(e.message));
    await strict.goto(`${site.url}/csp-images`);
    await openDock(context, strict);
    const dock = dockOf(strict);
    await dock.getByRole('button', {name: 'Recolor photos and video'}).click();
    await strict.waitForFunction(() => getComputedStyle(document.getElementById('logo')!).filter.includes('hexmix-photo'), null, {timeout: 8000});
    assert.equal(await strict.locator('#logo').evaluate(el => getComputedStyle(el).content), 'normal', 'No blocked copy is shown');
    assert.doesNotMatch(await strict.locator('#bg').evaluate(el => getComputedStyle(el).backgroundImage), /blob:|data:/, 'No blocked CSS copy is shown');
    await dock.getByRole('button', {name: 'Recolor photos and video'}).click();
    await dock.getByRole('button', {name: 'Restore original colors and close'}).click();
    await dock.waitFor({state: 'detached'});
    assert.equal(await strict.locator('#logo').evaluate(el => getComputedStyle(el).filter), 'none');
    await strict.close();
  }
  // A page that allows data: pictures but not blob: ones gets data: copies, in CSS too.
  {
    const strict = await context.newPage();
    strict.on('pageerror', e => errors.push(e.message));
    await strict.goto(`${site.url}/csp-images-data`);
    await openDock(context, strict);
    await strict.waitForFunction(() => getComputedStyle(document.getElementById('logo')!).content.includes('data:image/svg'), null, {timeout: 8000});
    await strict.waitForFunction(() => getComputedStyle(document.getElementById('bg')!).backgroundImage.includes('data:image/png'), null, {timeout: 8000});
    await dockOf(strict).getByRole('button', {name: 'Restore original colors and close'}).click();
    await dockOf(strict).waitFor({state: 'detached'});
    await strict.close();
  }
  // A page that refuses blob: documents in <object> gets the recolored SVG as a data: URL instead,
  // and one that refuses both keeps its own document rather than an empty frame.
  for (const [path, expected] of [['/csp-data', 'data:'], ['/csp-none', 'original']] as const) {
    const strict = await context.newPage();
    strict.on('pageerror', e => errors.push(e.message));
    await strict.goto(`${site.url}${path}`);
    await openDock(context, strict);
    await strict.waitForFunction(() => getComputedStyle(document.getElementById('logo')!).content.includes('blob:'), null, {timeout: 8000});
    if (expected === 'data:') {
      await strict.waitForFunction(() => document.getElementById('obj')!.getAttribute('data')!.startsWith('data:image/svg'), null, {timeout: 8000})
        .catch(async e => { throw new Error(`object shows ${(await strict.locator('#obj').getAttribute('data'))?.slice(0, 40)}`, {cause: e}); });
    } else {
      await strict.waitForFunction(() => document.getElementById('obj')!.getAttribute('data') === '/img/logo.svg?cspobj', null, {timeout: 8000});
      await strict.waitForTimeout(1000);
      assert.equal(await strict.locator('#obj').getAttribute('data'), '/img/logo.svg?cspobj', 'A page refusing both kinds keeps its own document');
    }
    await dockOf(strict).getByRole('button', {name: 'Restore original colors and close'}).click();
    await dockOf(strict).waitFor({state: 'detached'});
    assert.equal(await strict.locator('#obj').getAttribute('data'), '/img/logo.svg?cspobj', `${path} restores its document`);
    await strict.close();
  }

  // The dock offers a swatch for each color the page has, and no more.
  {
    const few = await context.newPage();
    few.on('pageerror', e => errors.push(e.message));
    await few.goto(`${site.url}/fewcolors`);
    await openDock(context, few);
    const fewDock = dockOf(few);
    await bodyIs(few, blueHour.background);
    await fewDock.getByRole('button', {name: 'Primary color'}).waitFor();
    assert.deepEqual(await swatchesOf(fewDock), ['Text', 'Background', 'Primary'], 'A page with one brand color gets three swatches');
    near(await color(few, '#bluebutton'), blueHour.primary, 'The page\'s brand color takes the primary color');
    // A faint color in another hue follows the brand color instead of taking a role that would change only it.
    const faint = await color(few, '#faintlink', 'color');
    assert(distance(faint, blueHour.accent) > 24 && distance(faint, blueHour.secondary) > 24, `A faint link takes neither unused color: ${faint}`);
    await few.screenshot({path: `${out}/few-colors.png`});
    // Pointing at a swatch outlines what it colors: the links, the button, and the chart's squares as one box.
    const outlines = () => few.locator('div[data-hexmix-ui]').evaluateAll(els => els.filter(el => (el as HTMLElement).style.outlineStyle === 'solid').map(el => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); }));
    await fewDock.getByRole('button', {name: 'Primary color'}).hover();
    await few.waitForFunction(() => document.querySelectorAll('div[data-hexmix-ui]').length >= 4, null, {timeout: 3000});
    const boxes = await outlines();
    const rectOf = async (selector: string) => { const r = (await few.locator(selector).boundingBox())!; return [r.x, r.y, r.width, r.height].map(Math.round); };
    assert.equal(boxes.length, 4, `The two links, the button and the chart are outlined: ${JSON.stringify(boxes)}`);
    for (const selector of ['#bluelink', '#faintlink', '#bluebutton', '#chart']) {
      const rect = await rectOf(selector);
      assert(boxes.some(box => box.every((value, i) => Math.abs(value - rect[i]) <= 1)), `${selector} is outlined, its row of small squares once: ${JSON.stringify(boxes)}`);
    }
    await few.screenshot({path: `${out}/few-colors-outlined.png`});
    await fewDock.getByRole('button', {name: 'Text color'}).hover();
    await few.waitForFunction(() => !document.querySelector('div[data-hexmix-ui]'), null, {timeout: 3000});
    // The swatches stay while the original colors are shown.
    const eye = (await fewDock.getByRole('button', {name: 'Hold to see original colors'}).boundingBox())!;
    await few.mouse.move(eye.x + eye.width / 2, eye.y + eye.height / 2);
    await few.mouse.down();
    await bodyIs(few, '#ffffff');
    assert.deepEqual(await swatchesOf(fewDock), ['Text', 'Background', 'Primary'], 'Comparing keeps the swatches');
    await few.mouse.up();
    await bodyIs(few, blueHour.background);
    // The free slot gives a picked element the first color the page doesn't use.
    await fewDock.getByRole('button', {name: 'Give an element its own color'}).click();
    await few.locator('div[data-hexmix-ui]').first().waitFor({state: 'attached'});
    await few.click('#graycard');
    await fewDock.getByRole('button', {name: 'Accent color'}).waitFor();
    assert.deepEqual(await swatchesOf(fewDock), ['Text', 'Background', 'Primary', 'Accent'], 'A picked element gets a swatch');
    near(await color(few, '#graycard'), blueHour.accent, 'The picked card takes the accent color');
    assert(await fewDock.getByRole('button', {name: 'Give an element its own color'}).isVisible(), 'The slot stays while a color is unused');
    await few.screenshot({path: `${out}/few-colors-picked.png`});
    await fewDock.getByRole('button', {name: 'Accent color'}).click();
    await fewDock.getByRole('button', {name: 'Clear picked elements'}).click();
    await fewDock.getByRole('button', {name: 'Accent color'}).waitFor({state: 'detached'});
    assert(distance(await color(few, '#graycard'), blueHour.accent) > 24, 'Clearing the pick returns the card to a gray');
    await fewDock.getByRole('button', {name: 'Restore original colors and close'}).click();
    await fewDock.waitFor({state: 'detached'});
    assert.equal(await few.locator('div[data-hexmix-ui]').count(), 0, 'Closing leaves no outlines');
    await few.close();

    // A page with no color of its own gets only text and background, and the browser's defaults stay gray too.
    const gray = await context.newPage();
    await gray.goto(`${site.url}/grayonly`);
    await openDock(context, gray);
    await bodyIs(gray, blueHour.background);
    await dockOf(gray).getByRole('button', {name: 'Give an element its own color'}).waitFor();
    assert.deepEqual(await swatchesOf(dockOf(gray)), ['Text', 'Background'], 'A gray page gets two swatches');
    const selection = toHex(await gray.locator('p').evaluate(el => getComputedStyle(el, '::selection').backgroundColor));
    assert(distance(selection, blueHour.primary) > 24, `Selected text on a gray page isn't given a brand color: ${selection}`);
    await gray.screenshot({path: `${out}/gray-only.png`});
    await dockOf(gray).getByRole('button', {name: 'Restore original colors and close'}).click();
    await gray.close();
  }

  {
    const stored = await (await serviceWorker(context)).evaluate(() => chrome.storage.local.get(null));
    const lesson = await context.newPage();
    lesson.on('pageerror', e => errors.push(e.message));
    await lesson.goto(`${site.url}/animated`);
    await openDock(context, lesson);
    const dock = dockOf(lesson);
    await lesson.waitForFunction(() => getComputedStyle(document.getElementById('go')!).backgroundColor !== 'rgb(37, 99, 235)');
    await lesson.waitForTimeout(600);

    // Shapes a drawing adds are recolored before they're drawn, so its own colors never flash.
    await lesson.evaluate(() => { (window as any).drawn = []; });
    await lesson.waitForTimeout(1000);
    const drawn: string[] = await lesson.evaluate(() => (window as any).drawn);
    assert(drawn.length > 4, `The drawing keeps moving: ${drawn.length} frames`);
    assert.deepEqual(drawn.filter(fill => fill === 'rgb(37, 99, 235)'), [], 'An animated drawing never shows its own colors');

    const arrived: string[] = await lesson.evaluate(() => (window as any).arrive());
    assert(!arrived.includes('rgb(37, 99, 235)'), `A drawing that arrives at once never shows its own colors: ${arrived}`);

    // The page keeps up with a color as it's dragged.
    await dock.getByRole('button', {name: 'Primary color'}).click();
    // The slider is pressed where it ends up, once its panel has opened.
    await dock.evaluate(host => Promise.allSettled(host.shadowRoot!.getAnimations().map(animation => animation.finished)));
    const hue = (await dock.getByRole('slider', {name: 'Hue'}).boundingBox())!;
    const at = (part: number) => lesson.mouse.move(hue.x + hue.width * part, hue.y + hue.height / 2);
    await at(0.1);
    await lesson.mouse.down();
    await at(0.12);
    await lesson.waitForTimeout(700);
    await lesson.evaluate(() => {
      const seen = ((window as any).seen = new Set<string>());
      const gaps: number[] = ((window as any).gaps = []);
      let last = performance.now();
      const look = (time: number) => {
        seen.add(getComputedStyle(document.getElementById('go')!).backgroundColor);
        gaps.push(time - last);
        last = time;
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    const steps = 60;
    for (let i = 1; i <= steps; i++) { await at(0.12 + (0.6 * i) / steps); await lesson.waitForTimeout(16); }
    const followed: number = await lesson.evaluate(() => (window as any).seen.size);
    assert(followed >= steps / 2, `The page follows a drag: ${followed} colors shown for ${steps} steps`);
    // Redoing the whole page for each step holds up one frame in ten for 100 ms here, which the hand feels as lag.
    const gap: number = await lesson.evaluate(() => { const gaps = (window as any).gaps.sort((a: number, b: number) => a - b); return gaps[Math.floor(gaps.length * 0.9)]; });
    assert(gap <= 60, `A drag doesn't hold up the page: ${Math.round(gap)} ms between frames`);
    const swatch = async () => toHex(await dock.getByRole('button', {name: 'Primary color'}).evaluate(el => getComputedStyle(el).backgroundColor));
    // Pictures follow too, before the drag ends.
    await lesson.waitForTimeout(150);
    near(await color(lesson, '#go'), await swatch(), 'A button follows the drag', 6);
    near(await pixelOf(lesson, '#mark', 0.5, 0.5), await swatch(), 'A picture follows the drag', 6);
    await lesson.screenshot({path: `${out}/drag.png`});
    await lesson.mouse.up();
    await lesson.waitForTimeout(800);

    // Once it ends, the page is exactly as if the color had been chosen in one step.
    const colors = () => lesson.evaluate(() => [...document.querySelectorAll('body, body *:not(script)')].filter(el => !el.closest('hexmix-dock, #character')).map(el => {
      const style = getComputedStyle(el);
      return `${el.localName} ${style.color} ${style.backgroundColor} ${style.borderBottomColor}`;
    }));
    const dragged = await colors();
    await dock.getByRole('button', {name: 'Undo'}).click();
    await lesson.waitForTimeout(600);
    assert.notDeepEqual(await colors(), dragged, 'Undo takes back the whole drag');
    await dock.getByRole('button', {name: 'Redo'}).click();
    await lesson.waitForTimeout(600);
    assert.deepEqual(await colors(), dragged, 'A drag ends in the same colors as choosing its last one');
    await lesson.keyboard.press('Escape');

    // The buttons stay put as the palette's name changes, so a second click on Shuffle is on Shuffle.
    for (const width of [1440, 900, 600, 390]) {
      await lesson.setViewportSize({width, height: 800});
      await dock.getByRole('button', {name: /^Browse palettes/}).focus();
      const places = new Set<number>();
      const names = new Set<string>();
      for (const key of ['ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowRight', ' ', 'ArrowRight']) {
        // Space presses the focused button, so Shuffle is clicked instead.
        if (key === ' ') await dock.getByRole('button', {name: 'Shuffle colors'}).click();
        else await lesson.keyboard.press(key);
        await lesson.waitForTimeout(100);
        places.add(Math.round((await dock.getByRole('button', {name: 'Shuffle colors'}).boundingBox())!.x));
        names.add((await dock.getByRole('button', {name: /^Browse palettes/}).getAttribute('aria-label'))!);
        await dock.getByRole('button', {name: /^Browse palettes/}).focus();
      }
      assert(names.size > 3 && names.has('Browse palettes, current: Custom palette'), `Names change at ${width}px: ${[...names]}`);
      assert.equal(places.size, 1, `Shuffle stays put at ${width}px: ${[...places]}`);
    }
    // Closing while palettes are still being applied doesn't let a waiting one onto the page.
    await dock.getByRole('button', {name: /^Browse palettes/}).focus();
    for (let i = 0; i < 4; i++) await lesson.keyboard.press('ArrowRight');
    await dock.getByRole('button', {name: 'Restore original colors and close'}).click();
    await dock.waitFor({state: 'detached'});
    await lesson.waitForTimeout(500);
    assert.equal(await color(lesson, '#go'), '#2563eb', 'Original colors after a drag');
    assert.equal(await lesson.locator('[data-hexmix-ui]').count(), 0, 'Nothing is left on the page');
    await lesson.close();
    // The next page opens with the last palette used, so it's put back.
    await (await serviceWorker(context)).evaluate(stored => chrome.storage.local.set(stored), stored);
  }

  // The dock's interface, on a plain page, at mobile and desktop sizes.
  const plain = await context.newPage();
  plain.on('pageerror', e => errors.push(e.message));
  await plain.goto(`${site.url}/blank`);
  await openDock(context, plain);
  const plainDock = dockOf(plain);
  // The dock opens with the last palette used anywhere: Blue hour, from the pictures page.
  await bodyIs(plain, blueHour.background);
  await audit(plain, 'closed');
  // The bar fits at every width, not only the policy's sizes.
  for (let width = 320; width <= 900; width += 20) {
    await plain.setViewportSize({width, height: 700});
    const spill = await plain.locator('hexmix-dock').evaluate(host => [...host.shadowRoot!.querySelectorAll('.dock, .dock button')].filter(el => { const r = el.getBoundingClientRect(); return r.width && (r.left < 0 || r.right > innerWidth); }).map(el => el.getAttribute('aria-label')));
    assert.deepEqual(spill, [], `The dock's buttons fit at ${width}px`);
  }
  await plain.setViewportSize({width: 900, height: 900});
  await plainDock.getByRole('button', {name: /^Browse palettes/}).click();
  await audit(plain, 'browse');
  await plain.keyboard.press('Escape');
  await plainDock.getByRole('button', {name: 'Primary color'}).click();
  await audit(plain, 'edit');
  await plain.keyboard.press('Escape');
  await plainDock.getByRole('button', {name: 'Fonts'}).click();
  await audit(plain, 'fonts');
  await plain.keyboard.press('Escape');
  await plainDock.getByRole('button', {name: 'Save and export'}).click();
  await audit(plain, 'save');
  await plain.keyboard.press('Escape');

  {
  // Layouts. The bar on the page tucks away into five dots, and comes back.
  await plain.setViewportSize({width: 1440, height: 900});
  const layoutOf = async () => (await (await serviceWorker(context)).evaluate(() => chrome.storage.local.get('layout'))).layout;
  await plainDock.getByRole('button', {name: 'Hide'}).click();
  await plainDock.getByRole('button', {name: 'Show Hexmix'}).waitFor();
  assert.equal(await plainDock.getByRole('button', {name: 'Fonts'}).count(), 0, 'A hidden bar shows only its dots');
  await bodyIs(plain, blueHour.background);
  await audit(plain, 'hidden');
  await plain.keyboard.press('Escape');
  await plainDock.getByRole('button', {name: 'Fonts'}).waitFor();
  // Each color travels between its swatch and its dot, and turning back midway carries on from where it is.
  const travel = (first: string, second: string) => plainDock.evaluate(async (host, [first, second]) => {
    const shadow = host.shadowRoot!, press = async (selector: string) => { (shadow.querySelector(selector) as HTMLElement).click(); await new Promise(done => setTimeout(done)); };
    const places = () => [...shadow.querySelectorAll('.swatches .swatch:not(.slot), .pip-dots i')].map(el => { const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2, r.width]; });
    const hold = (at: number) => shadow.getAnimations().forEach(animation => { animation.pause(); animation.currentTime = at; });
    const apart = (a: number[][], b: number[][]) => Math.max(...a.flatMap((place, i) => place.map((n, k) => Math.abs(n - b[i][k]))));
    shadow.getAnimations().forEach(animation => animation.finish());
    const start = places();
    await press(first); hold(0);
    const leaving = apart(start, places());
    hold(90);
    const midway = places();
    await press(second); hold(0);
    const turning = apart(midway, places());
    shadow.getAnimations().forEach(animation => animation.finish());
    return {leaving, turning, ending: apart(start, places()), moved: apart(start, midway)};
  }, [first, second]);
  const travelled = await travel('.tuck', '.pip-dots');
  assert(travelled.moved > 20 && travelled.leaving < 1 && travelled.turning < 1 && travelled.ending < 1, `Colors move between the bar and its dots without jumping: ${JSON.stringify(travelled)}`);
  // With reduced motion everything changes at once, and a closed panel leaves nothing behind.
  await plain.emulateMedia({reducedMotion: 'reduce'});
  const calm = await plainDock.evaluate(async host => {
    const shadow = host.shadowRoot!, moving = [];
    for (const selector of ['.tuck', '.pip-dots', '.name', '.name']) { (shadow.querySelector(selector) as HTMLElement).click(); await new Promise(done => setTimeout(done, 30)); moving.push(shadow.getAnimations().length); }
    return {moving, panels: shadow.querySelectorAll('.panel').length};
  });
  assert.deepEqual(calm, {moving: [0, 0, 0, 0], panels: 0}, 'Reduced motion turns movement off');
  await plain.emulateMedia({reducedMotion: 'no-preference'});
  await plainDock.getByRole('button', {name: 'Fonts'}).click();
  await plain.keyboard.press('Escape');
  await plain.waitForFunction(() => !document.querySelector('hexmix-dock')!.shadowRoot!.querySelector('.panel'));
  await plain.keyboard.press('Escape');
  await plainDock.getByRole('button', {name: 'Show Hexmix'}).click();
  // On a wide page the bar offers the palettes next to the current one.
  await plain.setViewportSize({width: 1440, height: 900});
  const tile = plainDock.getByRole('group', {name: 'Nearby palettes'}).getByRole('button', {name: /^Use /}).first();
  const tileLabel = await tile.getAttribute('aria-label');
  const tilePalette = presets.find(p => `Use ${p.name}` === tileLabel)!;
  await tile.click();
  await bodyIs(plain, tilePalette.colors.background);
  await plain.setViewportSize({width: 900, height: 900});
  assert.equal(await plainDock.getByRole('group', {name: 'Nearby palettes'}).isVisible(), false, 'A narrower page has no room for nearby palettes');
  await plainDock.getByRole('button', {name: 'Layout'}).click();
  assert.equal(await plainDock.getByRole('menuitemradio', {name: 'Filmstrip'}).getAttribute('aria-checked'), 'true');
  await audit(plain, 'layout');

  // The edge rail stands at the side of the page, and moves to the other side.
  await plain.setViewportSize({width: 1440, height: 900});
  await plainDock.getByRole('menuitemradio', {name: 'Edge rail'}).click();
  const railBox = async () => (await plainDock.getByRole('toolbar', {name: 'Hexmix'}).boundingBox())!;
  await plain.waitForFunction(() => { const r = document.querySelector('hexmix-dock')!.shadowRoot!.querySelector('.dock')!.getBoundingClientRect(); return r.height > r.width * 4; });
  assert.equal(await layoutOf(), 'rail');
  let rail = await railBox();
  assert(rail.width <= 48 && rail.x + rail.width > 1440 - 64, `The rail is a narrow column at the right edge: ${JSON.stringify(rail)}`);
  await plain.screenshot({path: `${out}/rail.png`});
  await plainDock.getByRole('button', {name: /^Browse palettes/}).click();
  await plainDock.getByRole('button', {name: 'Apply Garden party'}).click();
  const gardenParty = presets.find(p => p.name === 'Garden party')!.colors;
  await bodyIs(plain, gardenParty.background);
  const listBox = (await plainDock.getByRole('dialog', {name: 'Palettes'}).boundingBox())!;
  assert(listBox.width <= 280 && listBox.x + listBox.width <= rail.x, 'Palettes are a narrow list beside the rail');
  await plain.screenshot({path: `${out}/rail-browse.png`});
  await plain.keyboard.press('Escape');
  await plainDock.getByRole('button', {name: /^Move Hexmix/}).focus();
  await plain.keyboard.press('ArrowLeft');
  await plain.waitForFunction(() => document.querySelector('hexmix-dock')!.shadowRoot!.querySelector('.dock')!.getBoundingClientRect().left < 64);
  await plain.keyboard.press('ArrowRight');
  await plain.waitForFunction(() => document.querySelector('hexmix-dock')!.shadowRoot!.querySelector('.dock')!.getBoundingClientRect().right > 1440 - 64);
  // Escape tucks the rail away; a short window gets the bar instead.
  await plainDock.getByRole('button', {name: 'Shuffle colors'}).focus();
  await plain.keyboard.press('Escape');
  const pip = (await plainDock.getByRole('button', {name: 'Show Hexmix'}).boundingBox())!;
  assert(pip.width <= 28 && pip.height > pip.width, 'The hidden rail is a small tab');
  await plainDock.getByRole('button', {name: 'Show Hexmix'}).click();
  await plain.setViewportSize({width: 900, height: 500});
  await plain.waitForFunction(() => { const r = document.querySelector('hexmix-dock')!.shadowRoot!.querySelector('.dock')!.getBoundingClientRect(); return r.width > r.height * 4; });
  await plain.setViewportSize({width: 1440, height: 900});

  // Hexmix's own window: the controls leave the page and the colors stay.
  const windows = async () => (await serviceWorker(context)).evaluate(async () => (await chrome.windows.getAll()).map((w: any) => w.type));
  const opening = context.waitForEvent('page');
  await plainDock.getByRole('button', {name: 'Layout'}).click();
  await plainDock.getByRole('menuitemradio', {name: 'Pop-out window'}).click();
  const panel = await opening;
  panel.on('pageerror', e => errors.push(e.message));
  await panel.setViewportSize({width: 336, height: 872});
  await panel.getByRole('toolbar', {name: 'Hexmix'}).waitFor();
  await plain.waitForFunction(() => !document.querySelector('hexmix-dock'));
  assert.equal(await layoutOf(), 'window');
  assert.deepEqual((await windows()).sort(), ['normal', 'popup']);
  await bodyIs(plain, gardenParty.background);
  assert.equal(await panel.locator('.win-name span').first().textContent(), 'Garden party');
  await panel.getByRole('button', {name: 'Apply Blue hour'}).click();
  await bodyIs(plain, blueHour.background);
  await panel.getByRole('button', {name: 'Undo'}).click();
  await bodyIs(plain, gardenParty.background);
  await panel.getByRole('button', {name: 'Next palette'}).click();
  await bodyIs(plain, blueHour.background);
  assert.equal(await panel.getByRole('button', {name: 'Background color'}).locator('.hex').textContent(), blueHour.background);
  const panelFits = async (state: string) => {
    const overflow = await panel.evaluate(() => [...document.querySelectorAll('button, input, .panel')].filter(el => { const r = el.getBoundingClientRect(); return r.width && (r.left < 0 || r.right > innerWidth); }).map(el => el.getAttribute('aria-label') ?? el.className));
    assert.deepEqual(overflow, [], `Hexmix's window fits its controls (${state})`);
    assert.deepEqual(await panel.evaluate(() => [...document.querySelectorAll('button.icon')].filter(b => !b.textContent?.trim() && !b.closest('[title]') && b.getBoundingClientRect().width).map(b => b.getAttribute('aria-label'))), [], `Icon buttons in Hexmix's window have tooltips (${state})`);
    await panel.screenshot({path: `${out}/window-${state}.png`});
  };
  await panelFits('browse');
  await panel.getByRole('button', {name: 'Primary color'}).click();
  await panel.getByRole('textbox', {name: 'Primary hex value'}).fill('#ff0000');
  await panel.keyboard.press('Enter');
  await plain.waitForFunction(() => getComputedStyle(document.querySelector('button, a') ?? document.body).backgroundColor !== '', null);
  await panelFits('edit');
  await panel.getByRole('button', {name: 'Fonts'}).click();
  await panelFits('fonts');
  await panel.getByRole('button', {name: 'Save and export'}).click();
  await panel.getByRole('tab', {name: 'This page'}).click();
  await panel.waitForFunction(() => /#ff0000/i.test(document.querySelector('pre')?.textContent ?? ''));
  await panelFits('save');
  await panel.getByRole('button', {name: 'Layout'}).click();
  assert.equal(await panel.getByRole('menuitemradio', {name: 'Pop-out window'}).getAttribute('aria-checked'), 'true');
  await panelFits('layout');
  await panel.keyboard.press('Escape');
  // A page that loads in the tab is recolored, and the window follows it.
  await plain.goto(`${site.url}/blank?again`);
  await bodyIs(plain, blueHour.background);
  await panel.getByRole('toolbar', {name: 'Hexmix'}).waitFor();
  // The toolbar icon brings the window forward instead of opening a second one.
  await clickIcon(context, await tabOf(context, plain.url()));
  assert.deepEqual((await windows()).sort(), ['normal', 'popup']);
  // Closing the window gives the page its own colors back.
  await panel.close();
  await bodyIs(plain, '#ffffff');
  assert.deepEqual(await windows(), ['normal']);
  // The toolbar icon opens the window when that is the layout, and it can move back to the page.
  const reopening = context.waitForEvent('page');
  await clickIcon(context, await tabOf(context, plain.url()));
  const panel2 = await reopening;
  panel2.on('pageerror', e => errors.push(e.message));
  await panel2.setViewportSize({width: 336, height: 872});
  await bodyIs(plain, blueHour.background);
  assert.equal(await dockOf(plain).count(), 0, 'The page has no controls on it while Hexmix has its window');
  await panel2.getByRole('button', {name: 'Layout'}).click();
  const closing = panel2.waitForEvent('close');
  await panel2.getByRole('menuitemradio', {name: 'Filmstrip'}).click().catch(() => {});
  await closing;
  await dockOf(plain).getByRole('toolbar', {name: 'Hexmix'}).waitFor();
  await bodyIs(plain, blueHour.background);
  assert.deepEqual(await windows(), ['normal']);
  await dockOf(plain).getByRole('button', {name: 'Restore original colors and close'}).click();
  await bodyIs(plain, '#ffffff');
  }

  assert.deepEqual(errors, []);
  await context.close();

  // With access to the blocking site, its sheet is fetched by the extension and rewritten,
  // so hover rules there follow the palette and the dock shows no notice.
  const allowed = await launch(['http://127.0.0.1/*', 'http://localhost/*', 'http://blocked.localhost/*']);
  const page2 = await allowed.context.newPage();
  page2.on('pageerror', e => errors.push(e.message));
  await page2.goto(site.url);
  await openDock(allowed.context, page2);
  const dock2 = dockOf(page2);
  await dock2.getByRole('button', {name: /^Browse palettes/}).click();
  await dock2.getByRole('button', {name: 'Apply After hours'}).click();
  await bodyIs(page2, palette.background);
  await page2.waitForTimeout(400);
  assert.equal(await dock2.getByText('Some colors come from').count(), 0, 'No blocked-styles notice');
  assert.equal(await page2.locator('[data-hexmix-sheet]').count(), 2, 'Both cross-origin sheets are fetched');
  assert(!(await page2.locator('#grad').getAttribute('style')), 'Fetched sheet needs no inline overrides');
  assert(!(await page2.locator('#grad').evaluate(el => getComputedStyle(el).backgroundImage)).includes('rgb(37, 99, 235)'), 'Fetched gradient is rewritten');
  // With access, the cross-site frame is recolored too.
  near(toHex(await page2.frameLocator('#cross').locator('#fbtn').evaluate(el => getComputedStyle(el).backgroundColor)), palette.primary, 'Cross-site frame with access');
  // A signed-in picture on the site's own picture server is downloaded with the site's cookies and recolored.
  const signedIn = await allowed.context.newPage();
  signedIn.on('pageerror', e => errors.push(e.message));
  await signedIn.goto(`${blockedURL}/signed-in`);
  await signedIn.waitForFunction(() => (document.getElementById('avatar') as HTMLImageElement).naturalWidth > 0);
  await openDock(allowed.context, signedIn);
  await signedIn.waitForFunction(() => getComputedStyle(document.getElementById('avatar')!).content.includes('blob:'), null, {timeout: 8000});
  near(await pixelOf(signedIn, '#avatar', 0.2, 0.5), palette.primary, 'Signed-in picture', 6);
  // A picture whose server checks that requests come from the site's pages is downloaded as the page downloads it.
  assert(await signedIn.evaluate(() => (document.getElementById('guarded') as HTMLImageElement).naturalWidth > 0), 'The page shows the guarded picture');
  await signedIn.waitForFunction(() => getComputedStyle(document.getElementById('guarded')!).content.includes('blob:'), null, {timeout: 8000})
    .catch(() => { throw new Error('A picture from a server that refuses other sites is not recolored'); });
  await dockOf(signedIn).getByRole('button', {name: 'Restore original colors and close'}).click();
  await signedIn.close();

  // Keeping the palette, with its fonts, on the site recolors it on every load without the dock.
  await dock2.getByRole('button', {name: 'Fonts'}).click();
  await dock2.getByRole('button', {name: /^Playfair Display/}).click();
  await page2.keyboard.press('Escape');
  await dock2.getByRole('button', {name: 'Save and export'}).click();
  const host = new URL(site.url).host;
  const keep = dock2.locator(`iframe[title="Keep on ${host}"]`).contentFrame().getByRole('switch', {name: `Keep on ${host}`});
  // The frame can still be settling when it's first clicked; a click it missed is made again.
  for (let attempt = 0; attempt < 3 && (await keep.getAttribute('aria-checked')) !== 'true'; attempt++) {
    await keep.click();
    for (let waited = 0; waited < 3000 && (await keep.getAttribute('aria-checked')) !== 'true'; waited += 100) await page2.waitForTimeout(100);
  }
  assert.equal(await keep.getAttribute('aria-checked'), 'true', 'Keep switch turns on');
  await page2.reload();
  await page2.waitForFunction(() => getComputedStyle(document.body).backgroundColor !== 'rgb(255, 255, 255)', null, {timeout: 10000});
  near(await color(page2, 'body'), palette.background, 'Kept palette after reload');
  await page2.waitForFunction(() => getComputedStyle(document.querySelector('h1')!).fontFamily.includes('Playfair Display'), null, {timeout: 5000});
  assert.equal(await dockOf(page2).count(), 0, 'Kept sites open without the dock');
  await openDock(allowed.context, page2);
  await dockOf(page2).getByRole('button', {name: 'Save and export'}).click();
  const keep2 = dockOf(page2).locator(`iframe[title="Keep on ${host}"]`).contentFrame().getByRole('switch', {name: `Keep on ${host}`});
  await page2.waitForTimeout(300);
  assert.equal(await keep2.getAttribute('aria-checked'), 'true');
  await keep2.click();
  await page2.waitForTimeout(300);
  assert.equal(await keep2.getAttribute('aria-checked'), 'false', 'Keep switch turns off');
  await page2.reload();
  await page2.waitForTimeout(1500);
  assert.equal(await color(page2, 'body'), '#ffffff', 'Original colors after unkeeping');
  await allowed.context.close();

  assert.deepEqual(errors, []);
  console.log(`Extension check passed. Screenshots: ${out}/`);
} finally {
  await context.close().catch(() => {});
  servers.forEach(s => s.close());
}
