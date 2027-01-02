// The recoloring score. Each number is worked out from screenshots and the page itself, so the same
// page and the same build give the same numbers. See docs/recolor-score.md.
import type {CDPSession, Page} from 'playwright';
import type {Palette} from '../../src/lib/palette.ts';
import {decode, type Bitmap} from './png.mts';
import type {Box, Control, TextItem, Tools} from './score-page-tools.mts';

declare global { interface Window { __score: Tools } }

// Two tinted palettes, one light and one dark, in colors pages don't use, so that a color left
// behind can't pass for one of theirs.
export const palettes: Record<'light' | 'dark', Palette> = {
  light: {text: '#2b1a3f', background: '#f3e9d8', primary: '#0b7a6f', secondary: '#f2b872', accent: '#c2367a'},
  dark: {text: '#e6f2d9', background: '#1d2a3a', primary: '#ff9466', secondary: '#37536b', accent: '#8fd6c4'},
};
export const limits = {same: 2, readable: 4.5, edge: 1.2, palette: 0.02, maxHeight: 5000};

export type Miss = {name: string; pixels: number; x: number; y: number};
export type Look = {missed: number; unreadable: string[]; lost: string[]; offPalette: number; moved: number};
export type Score = {
  missed: number; misses: Miss[]; unreadable: number; lost: number; offPalette: number;
  damage: {moved: number; errors: number; unrestored: number}; work: {elements: number; writes: number};
  excluded: number; pass: Record<string, boolean>; looks: Record<string, Look>;
};
export type Shots = Record<string, Bitmap>;

/** What a page under test can do: take on a palette, and go back to its own colors. Each resolves once the page is still. */
export type Subject = {apply(palette: Palette): Promise<void>; reset(): Promise<void>};

const linear = Float64Array.from({length: 256}, (_, v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
const light = (r: number, g: number, b: number) => 0.2126 * linear[r] + 0.7152 * linear[g] + 0.0722 * linear[b];
const ratio = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
const at = (shot: Bitmap, i: number) => light(shot.data[i * 3], shot.data[i * 3 + 1], shot.data[i * 3 + 2]);
const differs = (a: Bitmap, b: Bitmap, i: number, by = limits.same) => Math.abs(a.data[i * 3] - b.data[i * 3]) > by || Math.abs(a.data[i * 3 + 1] - b.data[i * 3 + 1]) > by || Math.abs(a.data[i * 3 + 2] - b.data[i * 3 + 2]) > by;

function oklab(r: number, g: number, b: number): [number, number, number] {
  const [R, G, B] = [linear[r], linear[g], linear[b]];
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B), m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B), s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s];
}

/** How far a color is from the palette: from the nearest blend of two of its colors, or of one of them with black or white. */
export function paletteDistance(palette: Palette) {
  const points = [...Object.values(palette), '#000000', '#ffffff'].map((c) => oklab(...rgb(c)));
  const known = new Map<number, number>();
  return (r: number, g: number, b: number) => {
    const key = (r << 16) | (g << 8) | b;
    let best = known.get(key);
    if (best !== undefined) return best;
    const p = oklab(r, g, b);
    best = Infinity;
    for (let i = 0; i < points.length; i++) for (let j = i + 1; j < points.length; j++) {
      const from = points[i], along = points[j].map((v, k) => v - from[k]);
      const t = Math.min(1, Math.max(0, along.reduce((sum, v, k) => sum + v * (p[k] - from[k]), 0) / along.reduce((sum, v) => sum + v * v, 0)));
      best = Math.min(best, Math.hypot(...along.map((v, k) => p[k] - from[k] - v * t)));
    }
    known.set(key, best);
    return best;
  };
}

function inside(box: Box, shot: Bitmap): Box {
  return [Math.max(0, box[0]), Math.max(0, box[1]), Math.min(shot.width, box[2]), Math.min(shot.height, box[3])];
}
function* pixels(box: Box, shot: Bitmap) {
  const [left, top, right, bottom] = inside(box, shot);
  for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) yield y * shot.width + x;
}

/** Contrast of a text with the pixels behind its letters: nine tenths of them have at least this much. */
function textContrast(ink: number[], behind: Bitmap, {color: [r, g, b, a], on}: Pick<TextItem, 'color' | 'on'>, painted: Bitmap) {
  const seen = (shot: Bitmap, i: number) => [0, 1, 2].map((c) => shot.data[i * 3 + c]);
  const values = ink.map((i) => {
    const under = seen(behind, i), surface = light(under[0], under[1], under[2]);
    // Letters filled with a picture or gradient have no color of their own; the painted one stands for it. Their
    // soft edges are part background, so the clearest pixel nearby is the letter's.
    if (a < 0.02 || on === 'drawn') {
      let most = 1;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const j = i + dy * painted.width + dx; if (j >= 0 && j < painted.width * painted.height) { const [x, y, z] = seen(painted, j); most = Math.max(most, ratio(light(x, y, z), surface)); } }
      return most;
    }
    // Through a text faded together with its box, what's behind the box shows. Through a text faded alone, the box does.
    const mixed = [r, g, b].map((v, c) => {
      if (!on) return Math.round(v * a + under[c] * (1 - a));
      const box = on.solid * on.shows, back = (under[c] - on.color[c] * box) / (1 - box), own = Math.min(1, a / on.shows);
      return Math.round(Math.min(255, Math.max(0, v * a + under[c] * (1 - own) + back * own * (1 - on.shows))));
    });
    return ratio(light(mixed[0], mixed[1], mixed[2]), surface);
  }).sort((x, y) => x - y);
  return values[Math.floor(values.length * 0.1)];
}

/** How clearly a box stands out from what's around it, on its clearest side. */
function edgeContrast(box: Box, shot: Bitmap, excluded: Uint8Array) {
  const [left, top, right, bottom] = box, width = right - left, height = bottom - top;
  const sides: [number, number, number, number, number][] = [[left, top, 1, 0, width], [left, bottom - 1, 1, 0, width], [left, top, 0, 1, height], [right - 1, top, 0, 1, height]];
  let best = 1;
  sides.forEach(([x, y, dx, dy, length], side) => {
    // The direction out of the box on this side.
    const out = side === 0 ? [0, -1] : side === 1 ? [0, 1] : side === 2 ? [-1, 0] : [1, 0];
    const values: number[] = [];
    for (let n = 0; n < 15; n++) {
      const along = Math.round(length * (0.2 + 0.6 * (n / 14))), px = x + dx * along, py = y + dy * along;
      const look = (depth: number) => { const X = px + out[0] * depth, Y = py + out[1] * depth; return X < 0 || Y < 0 || X >= shot.width || Y >= shot.height ? -1 : Y * shot.width + X; };
      const outer = look(3);
      if (outer < 0 || excluded[outer]) continue;
      let most = 1;
      for (const depth of [1, 0, -1, -2, -3]) { const i = look(depth); if (i >= 0 && !excluded[i]) most = Math.max(most, ratio(at(shot, i), at(shot, outer))); }
      values.push(most);
    }
    if (values.length >= 5) best = Math.max(best, values.sort((a, b) => a - b)[values.length >> 1]);
  });
  return best;
}

/** Puts texts whose boxes overlap in different groups, so each can be hidden without the others. One that overlaps none is in no group. */
function overlapping(texts: TextItem[]) {
  const meet = (a: Box, b: Box) => Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > 1 && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > 1;
  const groups: TextItem[][] = [], touched = texts.filter((text) => texts.some((other) => other !== text && text.boxes.some((a) => other.boxes.some((b) => meet(a, b)))));
  for (const text of touched) {
    const free = groups.find((group) => !group.some((other) => text.boxes.some((a) => other.boxes.some((b) => meet(a, b)))));
    if (free) free.push(text); else groups.push([text]);
  }
  return groups;
}

export async function scorePage(page: Page, cdp: CDPSession, subject: Subject, errors: string[], rest: () => Promise<void>): Promise<{score: Score; shots: Shots}> {
  const height = Math.min(limits.maxHeight, await page.evaluate(() => window.__score.height()));
  const shoot = async (): Promise<Bitmap> => {
    await page.evaluate(() => window.__score.still());
    const {data} = await cdp.send('Page.captureScreenshot', {format: 'png', optimizeForSpeed: true});
    return decode(Buffer.from(data, 'base64'));
  };
  // The page is measured in a window as tall as it is, and used in an ordinary one. Changing the window
  // makes responsive pictures load again, so each change waits for them.
  const resize = async (tall: boolean) => {
    await page.setViewportSize({width: 1280, height: tall ? height : 800});
    await page.evaluate(async () => { await window.__real.idle(); await Promise.allSettled([...document.images].map((img) => img.decode())); await window.__real.idle(); });
  };
  const layout = () => page.evaluate(() => window.__score.boxes().join());
  // How a browser rounds a layer that starts between two pixels depends on what was drawn before, so the
  // page is also drawn from nothing when it's compared with itself.
  const redrawn = async () => {
    await page.evaluate(() => window.__score.redraw());
    await page.evaluate(() => window.__real.settle());
    return shoot();
  };
  const textless = async () => {
    await page.evaluate(() => window.__score.hideText(true));
    const shot = await shoot();
    await page.evaluate(() => window.__score.hideText(false));
    return shot;
  };

  /** The page without the dialogs over it and the dark layers behind them: as it is, and without its text. What was under one is measured here. */
  const uncovered = async (shot: Bitmap, behind: Bitmap) => {
    if (!await page.evaluate(() => window.__score.hideVeils(true))) return {shot, behind};
    const clear = {shot: await shoot(), behind: await textless()};
    await page.evaluate(() => window.__score.hideVeils(false));
    return clear;
  };

  // The page as it is: its text, its controls, and where its photos show.
  // Recoloring comes between two changes of the window's height, with time to answer them and a scroll through
  // the page, and a scene may only then take its final size. The original goes through the same until its layout
  // stays as it is.
  await resize(true);
  for (let before = '', now = await layout(), tries = 0; now !== before && tries < 10; tries++) {
    await resize(false);
    await rest();
    await resize(true);
    [before, now] = [now, await layout()];
  }
  const original = await shoot(), originalBehind = await textless();
  const texts = await page.evaluate((h) => window.__score.texts(h), height), controls = await page.evaluate((h) => window.__score.controls(h), height);
  const clear = await uncovered(original, originalBehind);
  // Texts in the same place are hidden in turn, to tell whose letters are seen. One under a picture or a panel has none.
  const without = new Map<number, Bitmap>();
  for (const group of overlapping(texts)) {
    await page.evaluate((ids) => window.__score.hideOnly(ids), group.map((text) => text.id));
    const shot = await shoot();
    for (const text of group) without.set(text.id, shot);
  }
  await page.evaluate(() => window.__score.hideOnly([]));
  const boxes = await page.evaluate(() => window.__score.boxes());
  await page.evaluate(() => window.__score.markPhotos());
  const flat: Bitmap[] = [];
  for (const shade of ['black', 'white'] as const) { await page.evaluate((s) => window.__score.photos(s), shade); flat.push(await textless()); }
  await page.evaluate(() => window.__score.photos(null));
  const total = original.width * original.height, excluded = new Uint8Array(total);
  for (let i = 0; i < total; i++) if (differs(flat[0], flat[1], i)) excluded[i] = 1;
  const emoji = new Uint8Array(total);
  for (const text of texts) for (const box of text.emoji) for (const i of pixels(box, original)) excluded[i] = emoji[i] = 1;
  // A drawing with photo around at least half of it was made for the photo, and is left as it is.
  const photo = excluded.slice();
  for (const box of await page.evaluate((h) => window.__score.drawings(h), height)) {
    const [left, top, right, bottom] = inside(box, original);
    let around = 0, onPhoto = 0;
    const look = (x: number, y: number) => { if (x < 0 || y < 0 || x >= original.width || y >= original.height) return; around++; onPhoto += photo[y * original.width + x]; };
    for (let x = left; x < right; x++) { look(x, top - 3); look(x, bottom + 2); }
    for (let y = top; y < bottom; y++) { look(left - 3, y); look(right + 2, y); }
    // A shape's edge can fall a pixel outside its rounded box.
    if (around && onPhoto >= around / 2) for (const i of pixels([left - 1, top - 1, right + 1, bottom + 1], original)) excluded[i] = 1;
  }

  // Where each text's letters are. Text on a photo needn't change color, as the photo doesn't, but must stay readable.
  const inks = new Map<number, {text: TextItem; ink: number[]; before: number}>(), ends: number[] = [];
  for (const text of texts) {
    const ink: number[] = [], onPhoto: number[] = [];
    for (const box of text.boxes) for (const i of pixels(box, original)) if (!emoji[i] && differs(original, without.get(text.id) ?? originalBehind, i, 24)) (excluded[i] ? onPhoto : ink).push(i);
    const most = onPhoto.length > ink.length ? onPhoto : ink, {shot, behind} = text.veiled ? clear : {shot: original, behind: originalBehind};
    // Text has one color, so text that is mostly on a photo is on it up to its last letter.
    if (most === onPhoto) ends.push(...ink);
    if (most.length >= 6) inks.set(text.id, {text, ink: most, before: textContrast(most, behind, text, shot)});
  }
  for (const i of ends) excluded[i] = 1;
  const edges = controls.map((control) => ({control, before: edgeContrast(control.box, control.veiled ? clear.behind : originalBehind, excluded)})).filter((c) => c.before >= limits.edge);

  const workBefore = await page.evaluate(() => window.__score.work());
  const shots: Shots = {original}, looks: Record<string, Look> = {}, allowed: Record<string, Uint8Array> = {}, bares: Record<string, Bitmap> = {};
  for (const [name, palette] of Object.entries(palettes)) {
    await resize(false);
    await subject.apply(palette);
    await resize(true);
    const shot = shots[name] = await shoot(), behind = await textless(), bare = await uncovered(shot, behind);
    bares[name] = bare.shot;
    const now = new Map((await page.evaluate((h) => window.__score.texts(h), height)).map((t) => [t.id, t]));
    const after = await page.evaluate(() => window.__score.boxes());
    let moved = 0;
    for (let i = 0; i < boxes.length; i += 4) if ([0, 1, 2, 3].some((k) => Math.abs(boxes[i + k] - after[i + k]) > 0.5)) moved++;
    const unreadable: string[] = [], exempt = allowed[name] = new Uint8Array(total);
    for (const [id, {text, ink, before}] of inks) {
      const goal = Math.min(limits.readable, before), item = now.get(id), color = item?.color;
      const seen = text.veiled ? bare : {shot, behind}, contrast = item ? textContrast(ink, seen.behind, item, seen.shot) : 1;
      // The engine compares whole colors, so a rounding step either way is the same contrast.
      if (contrast < goal - 0.05) unreadable.push(`${text.name} ${before.toFixed(2)} -> ${contrast.toFixed(2)} at ${text.boxes[0]?.slice(0, 2)}`);
      // Black or white is right where neither of the palette's own text colors can be read.
      if (color && [0, 255].some((v) => color.slice(0, 3).every((c) => c === v)) && [palette.text, palette.background].every((c) => textContrast(ink, seen.behind, {color: [...rgb(c), 1]}, seen.shot) < goal - 0.05)) for (const box of text.boxes) for (const i of pixels(box, shot)) if (differs(original, originalBehind, i)) exempt[i] = 1;
    }
    const lost = edges.flatMap(({control, before}) => { const contrast = edgeContrast(control.box, control.veiled ? bare.behind : behind, excluded); return contrast < limits.edge ? [`${control.name} ${before.toFixed(2)} -> ${contrast.toFixed(2)} at ${control.box}`] : []; });
    const distance = paletteDistance(palette);
    let sum = 0, counted = 0;
    for (let i = 0; i < total; i++) if (!excluded[i]) { sum += distance(shot.data[i * 3], shot.data[i * 3 + 1], shot.data[i * 3 + 2]); counted++; }
    looks[name] = {missed: 0, unreadable, lost, offPalette: counted ? Math.round(sum / counted * 1e5) / 1e5 : 0, moved};
  }

  // A pixel is missed when it is as it was under both palettes, which then give it the same color.
  const rim = rimOf(original, photo), missed = new Uint8Array(total);
  const same = (i: number, before: Bitmap, light: Bitmap, dark: Bitmap) => !differs(before, light, i) && !differs(before, dark, i) && !differs(light, dark, i, 1);
  let count = 0, out = 0;
  const dimmed: number[] = [];
  for (let i = 0; i < total; i++) {
    if (excluded[i] || rim[i]) { out++; continue; }
    if (!same(i, original, shots.light, shots.dark) || allowed.light[i] || allowed.dark[i]) continue;
    missed[i] = 1;
    if (!same(i, clear.shot, bares.light, bares.dark)) dimmed.push(i);
  }
  // The dark layer behind a dialog leaves little of any change under it, so what lies there is compared with the dialog taken away.
  const through = await page.evaluate((points) => window.__score.throughVeil(points), dimmed.map((i) => [i % original.width, Math.floor(i / original.width)] as [number, number]));
  dimmed.forEach((i, n) => { if (through[n]) missed[i] = 0; });
  // Where colors that did change meet, one pixel can land on the color it had. Nothing on a page is drawn with a pixel that touches no other.
  const lone = (i: number) => ![-1, 0, 1].some((dy) => [-1, 0, 1].some((dx) => (dx || dy) && missed[i + dy * original.width + dx]));
  for (const i of [...missed.keys()].filter((i) => missed[i] && lone(i))) missed[i] = 0;
  for (const pixel of missed) count += pixel;
  const misses = await locate(page, missed, original);

  await resize(false);
  await subject.reset();
  await resize(true);
  const restored = shots.restored = await shoot();
  let unrestored = 0;
  for (let i = 0; i < total; i++) if (differs(original, restored, i)) unrestored++;
  const work = await page.evaluate(() => window.__score.work());
  shots.redrawn = await redrawn();
  const all = Object.values(looks), most = (values: number[]) => Math.max(...values);
  const score = {
    missed: count, misses, unreadable: all.reduce((n, l) => n + l.unreadable.length, 0), lost: all.reduce((n, l) => n + l.lost.length, 0), offPalette: most(all.map((l) => l.offPalette)),
    damage: {moved: most(all.map((l) => l.moved)), errors: errors.length, unrestored}, work: {elements: work.elements - workBefore.elements, writes: work.writes - workBefore.writes},
    excluded: Math.round(out / total * 1e4) / 1e4, looks, pass: {} as Record<string, boolean>,
  };
  score.pass = {missed: !score.missed, unreadable: !score.unreadable, lost: !score.lost, offPalette: score.offPalette <= limits.palette, damage: !score.damage.moved && !score.damage.errors && !unrestored};
  const overlay = shots.missed = {...shots.dark, data: shots.dark.data.slice()};
  for (let i = 0; i < total; i++) { const k = i * 3; if (missed[i]) { overlay.data[k] = 255; overlay.data[k + 1] = 0; overlay.data[k + 2] = 255; } else if (excluded[i]) for (let c = 0; c < 3; c++) overlay.data[k + c] = 128 + (overlay.data[k + c] >> 2); }
  return {score, shots};
}

/**
 * Some pages change by themselves as time passes. Given what the page looks like at the end when nothing
 * recolors it, only pixels that differ from that too, also once both are drawn from nothing, were left behind by the subject.
 */
export function forgiveDrift({score, shots}: {score: Score; shots: Shots}, untouched: Shots) {
  const {original, restored, redrawn} = shots;
  const left = (a: Bitmap, b: Bitmap, i: number) => a.data.length !== b.data.length || differs(a, b, i);
  let unrestored = 0;
  for (let i = 0; i < original.width * original.height; i++) if (differs(original, restored, i) && left(untouched.restored, restored, i) && left(untouched.redrawn, redrawn, i)) unrestored++;
  score.damage.unrestored = unrestored;
  score.pass.damage = !score.damage.moved && !score.damage.errors && !unrestored;
}

/** Groups the missed pixels by the element they're drawn by, largest first. */
/** The strip, up to 4 pixels wide, left between a photo or a canvas and the end of its box, in exactly the color the picture ends in. */
function rimOf(shot: Bitmap, photo: Uint8Array) {
  const {width, height, data} = shot, rim = new Uint8Array(width * height), widest = 4;
  const like = (a: number, b: number) => data[a * 3] === data[b * 3] && data[a * 3 + 1] === data[b * 3 + 1] && data[a * 3 + 2] === data[b * 3 + 2];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    if (!photo[i]) continue;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      let n = 0;
      const next = (k: number) => { const u = x + dx * k, v = y + dy * k; return u < 0 || v < 0 || u >= width || v >= height ? -1 : v * width + u; };
      while (n <= widest && next(n + 1) >= 0 && !photo[next(n + 1)] && like(i, next(n + 1))) n++;
      if (n <= widest) for (let k = 1; k <= n; k++) rim[next(k)] = 1;
    }
  }
  return rim;
}

async function locate(page: Page, missed: Uint8Array, shot: Bitmap): Promise<Miss[]> {
  const cells = new Map<string, {pixels: number; x: number; y: number}>();
  for (let i = 0; i < missed.length; i++) if (missed[i]) {
    const x = i % shot.width, y = Math.floor(i / shot.width), key = `${x >> 4},${y >> 4}`, cell = cells.get(key);
    if (cell) cell.pixels++; else cells.set(key, {pixels: 1, x, y});
  }
  const found = new Map<string, Miss>();
  for (const cell of [...cells.values()].sort((a, b) => b.pixels - a.pixels).slice(0, 300)) {
    const name = await page.evaluate(([x, y]) => window.__score.describe(x, y), [cell.x, cell.y]);
    const miss = found.get(name);
    if (miss) miss.pixels += cell.pixels; else found.set(name, {name, ...cell});
  }
  return [...found.values()].sort((a, b) => b.pixels - a.pixels).slice(0, 12);
}
