// Conversions the color editor needs: hue/saturation/value for the picker, evenly spaced
// lightness steps for nearby shades, and simple mixes for thumbnails.
import { fromOklch, hex, mix, parseColor, toOklch } from "../color.ts";

export type HSV = { h: number; s: number; v: number };

export function hexToHsv(value: string): HSV {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: (h * 60 + 360) % 360, s: max ? d / max : 0, v: max };
}

export function hsvToHex({ h, s, v }: HSV): string {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    return Math.round((v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255);
  };
  return hex({ r: f(5), g: f(3), b: f(1), a: 1 });
}

/** Seven shades around a color, evenly spaced in perceived lightness; the middle one is the color itself. */
export function nearbyShades(value: string): string[] {
  const color = parseColor(value);
  if (!color) return [];
  const lch = toOklch(color);
  return [-0.15, -0.1, -0.05, 0, 0.05, 0.1, 0.15].map((step) =>
    step === 0 ? value : hex(fromOklch({ ...lch, l: Math.min(0.97, Math.max(0.08, lch.l + step)) })),
  );
}

/** A color part of the way from one color to another. */
export function mixHex(from: string, to: string, amount: number): string {
  const a = parseColor(from), b = parseColor(to);
  return a && b ? hex(mix(a, b, amount)) : from;
}

/** Normalizes typed hex: accepts three or six digits, with or without #. */
export function readHex(input: string): string | null {
  const value = input.trim().replace(/^#?/, "#").toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(value)) return value;
  if (/^#[0-9a-f]{3}$/.test(value)) return "#" + [...value.slice(1)].map((c) => c + c).join("");
  return null;
}
