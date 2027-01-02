// Runs inside the page being scored. It reads the page and, between screenshots, hides its text or
// flattens its photos. It knows nothing of what Hexmix did: every decision here is made from the page.
export type Box = [left: number, top: number, right: number, bottom: number];
export type TextItem = {id: number; name: string; boxes: Box[]; color: [number, number, number, number]; emoji: Box[]; veiled: boolean; on?: Faded | 'drawn' | null};
/** The box a text is on when the two are faded together: its color, how solid that is, and how much of both shows. */
export type Faded = {color: [number, number, number]; solid: number; shows: number};
/** One that is `veiled` has a see-through box from elsewhere over it, like the dark layer behind a dialog. */
export type Control = {id: number; name: string; box: Box; veiled: boolean};
export type Tools = {
  markPhotos(): Promise<void>; photos(shade: 'black' | 'white' | null): Promise<void>; hideText(on: boolean): void; hideOnly(ids: number[]): void; hideVeils(on: boolean): boolean; still(): void; redraw(): void;
  texts(limit: number): TextItem[]; drawings(limit: number): Box[]; controls(limit: number): Control[]; boxes(): number[]; height(): number; work(): {elements: number; writes: number}; describe(x: number, y: number): string; throughVeil(points: [number, number][]): boolean[];
};

declare global { interface Window { __real: {idle(): Promise<void>; pass(ms: number): Promise<void>; settle(): Promise<void>} } }

/**
 * Time on the page is held still while the browser does work of its own, such as reading a file or
 * a picture, and moves on only once that is done. So each step of the page's time always finds the
 * same work finished, however busy the computer is. Runs before the page's clock is replaced.
 */
export function watchWork() {
  const later = window.setTimeout.bind(window), frame = window.requestAnimationFrame.bind(window);
  let working = 0, started = 0, handed: Promise<void> = Promise.resolve();
  const watch = (owner: any, name: string) => {
    const native = owner[name];
    owner[name] = function (...args: unknown[]) {
      const result = native.apply(this, args);
      working++; started++;
      // Results are handed over in the order the work began, not the order it happened to finish.
      const before = handed, ordered = result.then(async (value: unknown) => { await before; return value; }, async (error: unknown) => { await before; throw error; });
      const done = () => { working--; };
      handed = ordered.then(done, done);
      return ordered;
    };
  };
  watch(window, 'fetch'); watch(window, 'createImageBitmap');
  for (const name of ['text', 'blob', 'arrayBuffer', 'json']) watch(Response.prototype, name);
  for (const name of ['text', 'arrayBuffer']) watch(Blob.prototype, name);
  watch(OffscreenCanvas.prototype, 'convertToBlob'); watch(HTMLImageElement.prototype, 'decode');
  const pictures = new Set<HTMLImageElement>(), source = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')!;
  Object.defineProperty(HTMLImageElement.prototype, 'src', {...source, set(value) {
    started++;
    pictures.add(this);
    const done = () => { pictures.delete(this); };
    this.addEventListener('load', done, {once: true}); this.addEventListener('error', done, {once: true});
    source.set!.call(this, value);
  }});
  // Measuring changes the window's height, which makes the browser choose responsive pictures again. One
  // that comes back the same is no news to the page.
  const loaded = new WeakMap<HTMLImageElement, string>();
  document.addEventListener('load', (event) => {
    const img = event.target;
    if (!(img instanceof HTMLImageElement)) return;
    pictures.delete(img);
    if (loaded.get(img) === img.currentSrc) event.stopImmediatePropagation(); else loaded.set(img, img.currentSrc);
  }, true);
  const loading = () => pictures.size + Array.from(document.images).filter((img) => !img.complete).length;
  const channel = new MessageChannel(), turns: (() => void)[] = [];
  channel.port1.onmessage = () => turns.shift()?.();
  const turn = () => new Promise<void>((resolve) => { turns.push(resolve); channel.port2.postMessage(0); });
  /** Waits for the browser's own work, and the two frames in which it reports what came into view. */
  const idle = async () => {
    for (let quiet = 0, last = -1, tries = 0; quiet < 5 && tries < 2500; tries++) {
      // Work in progress gets a moment; a page with none only has its queue emptied.
      if (working || pictures.size) await new Promise((resolve) => later(resolve, 1)); else await turn();
      quiet = !working && !loading() && started === last ? quiet + 1 : 0;
      last = started;
    }
  };
  const frames = () => new Promise<void>((resolve) => { frame(() => frame(() => frame(() => resolve()))); });
  const pass = async (ms: number) => {
    await frames(); await idle();
    for (let at = 0; at < ms; at += 10) {
      // An error in one of the page's timers is the page's, and is counted there.
      try { await (window as any).__pwClock.controller.runFor(10); } catch (error) { reportError(error); }
      await idle();
    }
    await frames(); await idle();
  };
  window.__real = {
    async idle() { await idle(); await frames(); await idle(); },
    pass,
    async settle() {
      await document.fonts.ready;
      for (let i = 0, same = 0, before = ''; i < 60 && same < 4; i++) {
        await pass(250);
        const now = `${started} ${window.__score?.work().writes}`;
        same = now === before ? same + 1 : 0;
        before = now;
      }
    },
  };
}

export function installTools(checkedPhotos: string[] = []) {
  const all = () => {
    const roots: (Document | ShadowRoot)[] = [document], found: Element[] = [];
    for (const root of roots) for (const el of Array.from(root.querySelectorAll('*'))) { found.push(el); if (el.shadowRoot) roots.push(el.shadowRoot); }
    return {roots, found};
  };
  // Every element keeps the number it had on the original page.
  const ids = new Map<Element, number>(), elements: Element[] = [];
  const number = (el: Element) => { let id = ids.get(el); if (id === undefined) { id = elements.length; ids.set(el, id); elements.push(el); } return id; };
  all().found.forEach(number);

  // What Hexmix does to the page, counted. The page's own scripts are gone, so nothing else calls these.
  const count = {elements: 0, writes: 0};
  const nativeStyle = window.getComputedStyle.bind(window);
  window.getComputedStyle = ((el: Element, pseudo?: string) => { count.elements++; return nativeStyle(el, pseudo); }) as typeof window.getComputedStyle;
  for (const [proto, names] of [[CSSStyleDeclaration.prototype, ['setProperty', 'removeProperty']], [Element.prototype, ['setAttribute', 'removeAttribute']]] as const) {
    for (const name of names) {
      const native = (proto as any)[name];
      (proto as any)[name] = function (...args: unknown[]) { count.writes++; return native.apply(this, args); };
    }
  }

  const round = (r: DOMRect): Box => [Math.round(r.left + scrollX), Math.round(r.top + scrollY), Math.round(r.right + scrollX), Math.round(r.bottom + scrollY)];
  const name = (el: Element) => `${el.localName}${el.id ? `#${el.id}` : ''}${Array.from(el.classList).slice(0, 3).map((c) => `.${c}`).join('')}`.slice(0, 90);
  const canvas = new OffscreenCanvas(1, 1).getContext('2d', {willReadFrequently: true})!;
  const rgba = (value: string): [number, number, number, number] => {
    canvas.clearRect(0, 0, 1, 1); canvas.fillStyle = '#000'; canvas.fillStyle = value; canvas.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data; return [r, g, b, a / 255];
  };
  const nativeAttribute = (el: Element, key: string, value: string | null) => { count.writes--; if (value === null) el.removeAttribute(key); else el.setAttribute(key, value); };

  /** Adds rules to the page and its shadow roots without changing a node, and takes them out again. */
  const switchable = (css: () => string) => {
    let sheet: CSSStyleSheet | null = null;
    return (on: boolean) => {
      if (on && !sheet) { sheet = new CSSStyleSheet(); sheet.replaceSync(css()); }
      for (const root of all().roots) root.adoptedStyleSheets = on ? [...root.adoptedStyleSheets, sheet!] : root.adoptedStyleSheets.filter((s) => s !== sheet);
      if (!on) sheet = null;
    };
  };
  const strong = ':not(#a#b#c#d)';
  // An inline !important color or gradient outweighs any rule, so the gradient is given no size instead.
  const vanish = 'background-size:0 0!important;background-repeat:no-repeat!important;background-color:transparent!important';
  const any = [`*${strong}`, `*${strong}::before`, `*${strong}::after`, `*${strong}::marker`, `*${strong}::placeholder`].join(',');
  const hide = switchable(() => `${any}{-webkit-text-fill-color:transparent!important;-webkit-text-stroke-width:0!important;text-shadow:none!important;text-decoration-line:none!important;text-emphasis-style:none!important}
    text${strong},text *${strong}{fill-opacity:0!important;stroke-opacity:0!important}
    [data-score-lettered]${strong}{${vanish}}
    [data-score-struck~=before]${strong}::before,[data-score-struck~=after]${strong}::after{visibility:hidden!important}`);

  // Hides the text of some elements and not of those inside them, which would otherwise take the color on.
  const unseen = '[data-score-unseen]', lettered = '[data-score-lettered]';
  const hideMarked = switchable(() => `${unseen}${strong}>*{-webkit-text-fill-color:currentcolor!important}
    ${unseen}${strong}${strong},${unseen}${strong}${strong}::placeholder{-webkit-text-fill-color:transparent!important;-webkit-text-stroke-width:0!important;text-shadow:none!important;text-decoration-line:none!important}
    ${unseen}${lettered}${strong},${lettered}${strong}:has(${unseen}){${vanish}}`);
  let marked: Element[] = [];

  // Photos. A picture is a photo when its 24 commonest colors, of 32,768, leave out a tenth of it or
  // more, or, for a photo on a plain backdrop, when they leave out a quarter of what isn't backdrop.
  // A black-and-white one has too few of those colors to tell, so its 256 grays are counted instead: it's a photo
  // when the 24 commonest leave out half of it and its tones change gradually, where a line drawing's jump.
  // A JPEG always is. So is a picture that didn't load, where the browser draws its own icon.
  // One at least 200 pixels each way in another format made for photos is content too, like a book cover or a
  // video's thumbnail, however few its colors. An SVG drawing isn't one unless it holds a picture. What a canvas drew wasn't saved, so all of its
  // box counts as a photo.
  const kinds = new Map<string, Promise<{photo: boolean; width: number; height: number}>>();
  const kind = (url: string) => {
    let known = kinds.get(url);
    if (!known) kinds.set(url, (known = (async () => {
      const none = {photo: false, width: 0, height: 0};
      try {
        const blob = await (await fetch(url)).blob();
        if (/svg/.test(blob.type) || url.startsWith('data:image/svg')) return {...none, photo: /<image[\s>]/.test(await blob.text())};
        const bitmap = await createImageBitmap(blob), {width, height} = bitmap, head = new Uint8Array(await blob.slice(0, 64).arrayBuffer());
        const letters = String.fromCharCode(...head), lossy = head[0] === 0xff && head[1] === 0xd8 || /^....ftyp(avif|avis|heic|heix|mif1)/s.test(letters) || /^RIFF....WEBPVP8 /s.test(letters) || /^RIFF....WEBPVP8X/s.test(letters) && !(await blob.slice(0, 4096).text()).includes('VP8L');
        // A JPEG is a photo at any size. Image servers send one in a newer format and keep its name.
        const jpeg = head[0] === 0xff && head[1] === 0xd8 || /\.jpe?g(?![a-z\d])/i.test(url);
        if (jpeg || lossy && Math.min(width, height) >= 200) return {photo: true, width, height};
        const w = Math.min(200, width), h = Math.min(200, height), c = new OffscreenCanvas(w, h).getContext('2d')!;
        c.imageSmoothingEnabled = false; c.drawImage(bitmap, 0, 0, w, h);
        const data = c.getImageData(0, 0, w, h).data, bins = new Map<number, number>();
        const grays = new Array<number>(256).fill(0), toneAt = (i: number) => Math.round((data[i] + data[i + 1] + data[i + 2]) / 3);
        let solid = 0, gray = 0, pairs = 0, gradual = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] < 128) continue;
          if (Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]) <= 16) gray++;
          grays[toneAt(i)]++;
          if ((i / 4) % w < w - 1 && data[i + 7] >= 128) { pairs++; if (Math.abs(toneAt(i) - toneAt(i + 4)) < 24) gradual++; }
        }
        for (let i = 0; i < data.length; i += 4) { if (data[i + 3] < 128) continue; solid++; const key = (data[i] >> 3) << 10 | (data[i + 1] >> 3) << 5 | data[i + 2] >> 3; bins.set(key, (bins.get(key) ?? 0) + 1); }
        const sorted = [...bins.values()].sort((a, b) => b - a), top = sorted.slice(0, 24).reduce((sum, n) => sum + n, 0), rest = solid - (sorted[0] ?? 0);
        const toned = gray >= solid * 0.95 && gradual >= pairs * 0.4 && grays.sort((a, b) => b - a).slice(24).reduce((sum, n) => sum + n, 0) >= solid * 0.5;
        return {photo: solid > 0 && (toned || top < solid * 0.9 || rest > solid * 0.03 && solid - top > rest * 0.25), width, height};
      } catch { return none; }
    })()));
    return known;
  };
  const urlIn = /url\((?:"([^"]*)"|'([^']*)'|([^)]*))\)/g;
  const backgrounds: {id: number; pseudo: string; value: string}[] = [];
  const always = 'video,canvas,embed,object,iframe';
  const markPhotos = async () => {
    for (const el of all().found) {
      const id = number(el);
      // A picture with links laid over its parts is a map or a chart: its colors mean something, so they aren't the page's to change.
      if (el instanceof HTMLImageElement && (el.useMap || checkedPhotos.some((url) => el.currentSrc.startsWith(url))) || el instanceof HTMLImageElement && el.currentSrc && (await kind(el.currentSrc)).photo || el instanceof HTMLImageElement && el.complete && !el.naturalWidth && el.currentSrc || el.matches(always) || el instanceof SVGImageElement) nativeAttribute(el, 'data-score-photo', '');
      for (const pseudo of ['', '::before', '::after']) {
        const value = nativeStyle(el, pseudo || undefined).backgroundImage;
        if (!value.includes('url(')) continue;
        let photo = false;
        const urls = [...value.matchAll(urlIn)].map((m) => m[1] ?? m[2] ?? m[3]);
        for (const url of urls) if ((await kind(url)).photo) photo = true;
        if (!photo) continue;
        const info = new Map<string, {photo: boolean; width: number; height: number}>();
        for (const url of urls) info.set(url, await kind(url));
        nativeAttribute(el, 'data-score-id', String(id));
        backgrounds.push({id, pseudo, value: value.replace(urlIn, (whole, a, b, c) => { const at = info.get(a ?? b ?? c)!; return at.photo ? `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='${at.width}' height='${at.height}'%3E%3Crect width='100%25' height='100%25' fill='SHADE'/%3E%3C/svg%3E")` : whole; })});
      }
    }
  };
  const loaded: HTMLImageElement[] = [];
  let shade: 'black' | 'white' = 'black';
  const flatten = switchable(() => `[data-score-photo]${strong}{filter:brightness(0)${shade === 'white' ? ' invert(1)' : ''}!important}
    canvas[data-score-photo]${strong}{background:#000!important}
    ${backgrounds.map((b) => `[data-score-id="${b.id}"]${strong}${b.pseudo}{background-image:${b.value.replaceAll('SHADE', shade)}!important}`).join('\n')}`);

  const shown = (el: Element, r: DOMRect, limit: number) => r.width >= 1 && r.height >= 1 && r.left + scrollX < innerWidth && r.right + scrollX > 0 && r.top + scrollY < limit && r.bottom + scrollY > 0 && el.checkVisibility({opacityProperty: true, visibilityProperty: true} as any);
  const pictograph = /\p{Extended_Pictographic}|\p{Regional_Indicator}/u;
  /** Whether a solid box from elsewhere on the page, like a dialog, lies over all of an element on the first screen. What shows there isn't the element's own edge. */
  const buried = (el: Element, r: DOMRect) => {
    const root = el.getRootNode() as Document | ShadowRoot;
    for (const top of root.elementsFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2)) {
      if (top === el || el.contains(top) || top.contains(el)) return false;
      const over = top.getBoundingClientRect();
      if (over.left <= r.left && over.top <= r.top && over.right >= r.right && over.bottom >= r.bottom && rgba(nativeStyle(top).backgroundColor)[3] * opacity(top) >= 0.99) return true;
    }
    return false;
  };
  const opacity = (el: Element) => { let value = 1; for (let n: Element | null = el; n; n = n.parentElement ?? ((n.getRootNode() as ShadowRoot).host ?? null)) value *= +nativeStyle(n).opacity; return value; };

  const hittable = switchable(() => `*${strong}{pointer-events:auto!important}`);
  const swatch = Object.assign(document.createElement('canvas'), {width: 1, height: 1}).getContext('2d', {willReadFrequently: true})!;
  /** A text's color after the filters on the boxes it's in, as the browser works them out. */
  const filtered = (color: [number, number, number, number], el: Element) => {
    for (let box: Element | null = el; box; box = box.parentElement ?? (box.getRootNode() as ShadowRoot).host ?? null) {
      const filter = nativeStyle(box).filter.match(/\b(?:brightness|contrast|saturate|grayscale|invert|sepia|hue-rotate)\([^)]*\)/g)?.join(' ');
      if (!filter) continue;
      swatch.filter = filter;
      swatch.fillStyle = `rgb(${color[0]} ${color[1]} ${color[2]})`;
      swatch.fillRect(0, 0, 1, 1);
      const [r, g, b] = swatch.getImageData(0, 0, 1, 1).data;
      color = [r, g, b, color[3]];
    }
    return color;
  };
  /** The color of the box a text is on, when the two are faded together, like a see-through button. What's behind it shows through both alike. */
  const fadedWith = (el: Element): Faded | 'drawn' | null => {
    for (let n: Element | null = el; n; n = n.parentElement ?? ((n.getRootNode() as ShadowRoot).host ?? null)) {
      const style = nativeStyle(n), [r, g, b, a] = rgba(style.backgroundColor);
      // Over a gradient, the box's color at each letter isn't known, so the drawn letter is measured.
      if (style.backgroundImage !== 'none') return opacity(n) < 0.99 && !style.backgroundImage.includes('url(') ? 'drawn' : null;
      if (a > 0) return opacity(n) < 0.99 ? {color: [r, g, b], solid: a, shows: opacity(n)} : null;
    }
    return null;
  };
  const veil = 'data-score-veil';
  /** The boxes from elsewhere on the page drawn over the middle of an element, from the top down. */
  const over = (el: Element, [left, top, right, bottom]: Box) => {
    const found: {node: Element; solid: number; drawn: boolean}[] = [];
    for (const node of (el.getRootNode() as Document | ShadowRoot).elementsFromPoint((left + right) / 2 - scrollX, (top + bottom) / 2 - scrollY)) {
      if (node.contains(el) || el.contains(node)) break;
      const style = nativeStyle(node), solid = rgba(style.backgroundColor)[3] * opacity(node), drawn = style.backgroundImage !== 'none';
      if (solid || drawn) found.push({node, solid, drawn});
    }
    return found;
  };
  /**
   * Which of these have a see-through layer over them, like the dark one behind a dialog. Everything that belongs
   * to the layer, such as the dialog, is marked, to be measured without. What is part of it can only be measured with it.
   */
  const markVeiled = (items: {id: number; box?: Box; veiled: boolean}[]) => {
    const covered = items.filter((item) => item.box).map((item) => ({item, el: elements[item.id], boxes: over(elements[item.id], item.box!)})).filter((c) => c.boxes.length);
    for (const {el, boxes} of covered) if (boxes.every((b) => !b.drawn && b.solid <= 0.98)) for (let {node} of boxes) {
      while (node.parentElement && !node.parentElement.contains(el)) node = node.parentElement;
      if (!node.hasAttribute(veil)) nativeAttribute(node, veil, '');
    }
    const part = `[${veil}]`;
    for (const {item, el, boxes} of covered) item.veiled = !el.closest(part) && boxes.every((b) => b.node.closest(part));
  };
  const hideVeils = switchable(() => `[${veil}]${strong},[${veil}]${strong} *{visibility:hidden!important}`);

  // A background cut to the shape of the letters is part of the text, and is hidden with it.
  for (const el of all().found) if (/^text(, text)*$/.test(nativeStyle(el).backgroundClip)) nativeAttribute(el, 'data-score-lettered', '');

  // A change of the window's height can start the page's animations again. With no length they're at
  // their end at once. Those that follow scrolling are left as they are.
  for (const a of all().roots.flatMap((root) => root.getAnimations())) if (a.timeline && a.timeline !== document.timeline) nativeAttribute((a.effect as KeyframeEffect).target!, 'data-score-scrolled', '');
  const timed = ['', '::before', '::after'].map((layer) => `*${strong}:not([data-score-scrolled])${layer}`).join(',');
  switchable(() => `${any}{caret-color:transparent!important;transition:none!important}${timed}{animation-duration:0s!important;animation-delay:0s!important}`)(true);
  /** Ends every animation, or holds it at its start when it has no end. */
  const still = () => {
    // Ending one can start the next, as when a child follows its parent's color. One that follows
    // scrolling is already still.
    for (let i = 0; i < 30; i++) {
      const moving = all().roots.flatMap((root) => root.getAnimations()).filter((a) => a.timeline === document.timeline && (a.playState === 'running' || a.pending));
      if (!moving.length) break;
      for (const a of moving) { try { a.finish(); } catch { a.pause(); a.currentTime = 0; } }
    }
  };

  return {
    markPhotos,
    async photos(next) {
      flatten(false);
      if (next) {
        shade = next;
        // Loaded beforehand, the flat pictures are there as soon as the page asks for them.
        const flats = new Set(backgrounds.flatMap((b) => [...b.value.replaceAll('SHADE', shade).matchAll(urlIn)].map((m) => m[1] ?? m[2] ?? m[3])));
        await Promise.all([...flats].map((url) => { const img = new Image(); loaded.push(img); img.src = url; return img.decode().catch(() => {}); }));
        flatten(true);
        await window.__real.idle();
      } else for (const el of all().found) { nativeAttribute(el, 'data-score-photo', null); nativeAttribute(el, 'data-score-id', null); }
    },
    hideText: hide,
    /** Hides just the text of these elements, or shows it again when there are none. */
    hideOnly(ids) {
      if (marked.length) hideMarked(false);
      for (const el of marked) nativeAttribute(el, 'data-score-unseen', null);
      marked = ids.map((id) => elements[id]);
      for (const el of marked) nativeAttribute(el, 'data-score-unseen', '');
      if (marked.length) hideMarked(true);
    },
    /** Takes the boxes marked as lying over others off the page, and puts them back. Gives back whether there are any. */
    hideVeils(on) { const any = all().roots.some((root) => root.querySelector(`[${veil}]`)); if (any) hideVeils(on); return any; },
    still,
    texts(limit) {
      still();
      hittable(true);
      const out: TextItem[] = [];
      for (const el of all().found) {
        if (/^(script|style|title|noscript|option)$/.test(el.localName) || el.closest('svg')) continue;
        const nodes = Array.from(el.childNodes).filter((n) => n.nodeType === 3 && n.textContent!.trim()) as Text[];
        const field = el instanceof HTMLInputElement && !/^(checkbox|radio|range|color|image|file|hidden)$/.test(el.type) || el instanceof HTMLTextAreaElement;
        // A ::before or ::after box can draw an emoji. It has no box to ask for, so its element's is taken, as tall as the emoji.
        const layer = ['::before', '::after'].map((layer) => nativeStyle(el, layer)).find((look) => pictograph.test(look.content)), drawn = !!layer, tall = drawn ? parseFloat(layer.fontSize) * 0.75 : 0;
        if (!nodes.length && !field && !drawn || !shown(el, el.getBoundingClientRect(), limit)) continue;
        const boxes: Box[] = [], emoji: Box[] = drawn ? [round(el.getBoundingClientRect())].map(([left, top, right, bottom]) => [left - 2, Math.min(top - 2, Math.floor((top + bottom) / 2 - tall)), right + 2, Math.max(bottom + 2, Math.ceil((top + bottom) / 2 + tall))]) : [], range = document.createRange();
        for (const node of nodes) {
          range.selectNodeContents(node);
          for (const r of Array.from(range.getClientRects())) if (r.width >= 1 && r.height >= 1) boxes.push(round(r));
          let at = 0;
          if (pictograph.test(node.data)) for (const ch of node.data) { if (pictograph.test(ch)) { range.setStart(node, at); range.setEnd(node, at + ch.length); for (const r of Array.from(range.getClientRects())) { const b = round(r); emoji.push([b[0] - 2, b[1] - 2, b[2] + 2, b[3] + 2]); } } at += ch.length; }
        }
        if (field) boxes.push(round(el.getBoundingClientRect()));
        const empty = field && !(el as HTMLInputElement).value;
        const style = empty ? nativeStyle(el, '::placeholder') : nativeStyle(el), color = rgba(style.webkitTextFillColor || style.color);
        color[3] *= opacity(el) * (empty ? +style.opacity : 1);
        // A line through a price can be a thin box instead of a text decoration. It's part of the text all the same.
        const middle = el.getBoundingClientRect(), struck = (['before', 'after'] as const).filter((layer) => {
          const l = nativeStyle(el, `::${layer}`), top = parseFloat(l.top), thick = parseFloat(l.height) + parseFloat(l.borderTopWidth) + parseFloat(l.borderBottomWidth);
          return l.content !== 'none' && l.position === 'absolute' && thick > 0 && thick <= 2 && parseFloat(l.width) >= middle.width * 0.5 && top > middle.height * 0.25 && top < middle.height * 0.75;
        });
        if (struck.length) nativeAttribute(el, 'data-score-struck', struck.join(' '));
        out.push({id: number(el), name: name(el), boxes, color: filtered(color, el), emoji, veiled: false, on: fadedWith(el)});
      }
      markVeiled(out.map((text) => Object.assign(text, {box: text.boxes[0]})));
      hittable(false);
      return out;
    },
    /** Logos, icons and see-through boxes with an outline: what can be drawn on a photo beside text. */
    drawings(limit) {
      still();
      return all().found.flatMap((el) => {
        const r = el.getBoundingClientRect();
        if (el.parentElement?.closest('svg') || !shown(el, r, limit)) return [];
        const s = nativeStyle(el);
        if (el.matches('svg,img') || s.backgroundImage.includes('url(') || s.backgroundImage !== 'none' && Math.max(r.width, r.height) <= 48 || rgba(s.backgroundColor)[3] < 0.5 && parseFloat(s.borderTopWidth) > 0) return [round(r)];
        // A ::before or ::after box can draw an icon too. Placed inside its element, its box is known.
        return ['::before', '::after'].flatMap((layer) => {
          const l = nativeStyle(el, layer), [x, y, width, height] = [l.left, l.top, l.width, l.height].map(parseFloat);
          if (l.content === 'none' || l.display === 'none' || !l.backgroundImage.includes('url(') || l.position !== 'absolute' || s.position === 'static' || !(width > 0 && height > 0)) return [];
          const moved = new DOMMatrixReadOnly(l.transform === 'none' ? '' : l.transform);
          const left = r.left + parseFloat(s.borderLeftWidth) + x + parseFloat(l.marginLeft) + moved.e, top = r.top + parseFloat(s.borderTopWidth) + y + parseFloat(l.marginTop) + moved.f;
          return [round(new DOMRect(left, top, width, height))];
        });
      });
    },
    controls(limit) {
      still();
      hittable(true);
      const out: Control[] = [], seen = new Set<string>();
      for (const el of all().found) {
        const r = el.getBoundingClientRect();
        // A video or a canvas is a picture, whatever color it's given while it loads.
        if (el.closest('svg') || el.matches('video,canvas') || r.width < 16 || r.height < 12 || !shown(el, r, limit)) continue;
        const control = el.matches('button,[role=button],input:not([type=hidden]),select,textarea,a[href]');
        // A card is a box with edges of its own, narrower than the page.
        if (!control && (r.width < 80 || r.height < 40 || r.width > innerWidth * 0.95)) continue;
        const s = nativeStyle(el);
        const edged = rgba(s.backgroundColor)[3] > 0 || s.backgroundImage !== 'none' || s.boxShadow !== 'none' || ['Top', 'Right', 'Bottom', 'Left'].some((side) => parseFloat((s as any)[`border${side}Width`]) > 0 && rgba((s as any)[`border${side}Color`])[3] > 0);
        if (!edged) continue;
        const box = round(r);
        if (seen.has(box.join()) || buried(el, r)) continue;
        seen.add(box.join());
        out.push({id: number(el), name: name(el), box, veiled: false});
      }
      markVeiled(out);
      hittable(false);
      return out;
    },
    boxes() {
      still();
      return elements.flatMap((el) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map((v) => Math.round(v * 10) / 10); });
    },
    // Whether the page shows at each point only through a see-through layer, with nothing of the layer's own drawn there.
    throughVeil: (points) => points.map(([x, y]) => {
      const top = document.elementFromPoint(x - scrollX, y - scrollY);
      if (!top?.closest(`[${veil}]`) || nativeStyle(top).backgroundImage !== 'none') return false;
      const solid = rgba(nativeStyle(top).backgroundColor)[3] * opacity(top);
      return solid > 0 && solid <= 0.98;
    }),
    redraw() {
      const root = document.documentElement, style = root.getAttribute('style');
      root.style.setProperty('display', 'none', 'important');
      root.getBoundingClientRect();
      nativeAttribute(root, 'style', style);
    },
    height: () => document.documentElement.scrollHeight,
    work: () => ({...count}),
    describe(x, y) {
      scrollTo(0, Math.max(0, y - innerHeight / 2));
      let el = document.elementFromPoint(x - scrollX, y - scrollY);
      while (el?.shadowRoot) { const inner = el.shadowRoot.elementFromPoint(x - scrollX, y - scrollY); if (!inner || inner === el) break; el = inner; }
      const path: string[] = [];
      for (let n = el; n && path.length < 3; n = n.parentElement) path.push(name(n));
      scrollTo(0, 0);
      return path.join(' < ');
    },
  } satisfies Tools as Tools;
}
