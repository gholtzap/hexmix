import { readPalette, roles } from '../../src/lib/palette.ts';

/** The colors in an address as five hex values, whichever way the link writes them. */
export function linkColors(href: string | URL): string | undefined {
  const palette = readPalette(new URL(href).search);
  return palette ? roles.map(role => palette[role].slice(1)).join('-') : undefined;
}
