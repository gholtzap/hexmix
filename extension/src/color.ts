// Color parsing and OKLab math for the recoloring engine.

export type RGBA = { r: number; g: number; b: number; a: number };
export type OKLCH = { l: number; c: number; h: number };

let context: CanvasRenderingContext2D | undefined;
const cache = new Map<string, RGBA | null>();
const sentinel = "#010203";

/** Parses any CSS color into sRGB. Returns null for values the browser rejects. */
export function parseColor(value: string): RGBA | null {
  const known = cache.get(value);
  if (known !== undefined) return known;
  const key = value.trim().toLowerCase();
  if (cache.has(key)) return cache.get(key)!;
  let result: RGBA | null = null;
  const rgb = key.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/);
  if (rgb) {
    const alpha = rgb[4] === undefined ? 1 : rgb[4].endsWith("%") ? parseFloat(rgb[4]) / 100 : parseFloat(rgb[4]);
    result = { r: +rgb[1], g: +rgb[2], b: +rgb[3], a: alpha };
  } else if (!key.includes("var(") && key !== "transparent" && key !== "currentcolor") {
    context ??= Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true })!;
    context.fillStyle = sentinel;
    context.fillStyle = key;
    const accepted = context.fillStyle !== sentinel || key === sentinel;
    if (accepted) {
      context.clearRect(0, 0, 1, 1);
      context.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
      result = a === 0 ? { r: 0, g: 0, b: 0, a: 0 } : { r, g, b, a: a / 255 };
    }
  }
  cache.set(key, result);
  return result;
}

const byte = Array.from({ length: 256 }, (_, v) => v.toString(16).padStart(2, "0"));
const digits = (v: number) => byte[(v = Math.round(v))] ?? v.toString(16).padStart(2, "0");
export const hex = ({ r, g, b }: RGBA) => "#" + digits(r) + digits(g) + digits(b);

export function format(color: RGBA) {
  return color.a >= 0.999 ? hex(color) : `rgb(${Math.round(color.r)} ${Math.round(color.g)} ${Math.round(color.b)} / ${+color.a.toFixed(3)})`;
}

const toLinear = (v: number) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const fromLinear = (v: number) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

export function toOklab({ r, g, b }: RGBA) {
  const R = toLinear(r), G = toLinear(g), B = toLinear(b);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return {
    L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}

export function fromOklab({ L, a, b }: { L: number; a: number; b: number }, alpha = 1): RGBA {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const clamp = (v: number) => Math.min(255, Math.max(0, fromLinear(v)));
  return {
    r: clamp(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    g: clamp(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    b: clamp(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
    a: alpha,
  };
}

export function toOklch(color: RGBA): OKLCH {
  const { L, a, b } = toOklab(color);
  return { l: L, c: Math.hypot(a, b), h: ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360 };
}

export function fromOklch({ l, c, h }: OKLCH, alpha = 1) {
  const rad = (h * Math.PI) / 180;
  return fromOklab({ L: l, a: c * Math.cos(rad), b: c * Math.sin(rad) }, alpha);
}

export function mix(from: RGBA, to: RGBA, t: number, alpha = 1) {
  const a = toOklab(from), b = toOklab(to);
  return fromOklab({ L: a.L + (b.L - a.L) * t, a: a.a + (b.a - a.a) * t, b: a.b + (b.b - a.b) * t }, alpha);
}

export const hueDistance = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));

/** Converts a shadcn-style "H S% L%" custom property value to RGB. */
export function hslTriplet(value: string): RGBA | null {
  const match = value.trim().match(/^(-?[\d.]+)(?:deg)?\s+([\d.]+)%\s+([\d.]+)%$/);
  return match ? parseColor(`hsl(${match[1]} ${match[2]}% ${match[3]}%)`) : null;
}

export function toHslTriplet({ r, g, b }: RGBA) {
  const [R, G, B] = [r / 255, g / 255, b / 255];
  const max = Math.max(R, G, B), min = Math.min(R, G, B), l = (max + min) / 2, d = max - min;
  let h = 0, s = 0;
  if (d) {
    s = d / (1 - Math.abs(2 * l - 1));
    h = max === R ? ((G - B) / d) % 6 : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
    h = (h * 60 + 360) % 360;
  }
  return `${+h.toFixed(1)} ${+(s * 100).toFixed(1)}% ${+(l * 100).toFixed(1)}%`;
}
