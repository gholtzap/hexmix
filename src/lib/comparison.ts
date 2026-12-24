import {readElementRoles,setElementRoles,type ElementRole} from './element-roles.ts';
import { fonts, type FontName } from './fonts.ts';
import { defaultDarkPalette, initialPalette, paletteQuery, readPalette, samePalette, isDarkPalette, type Palette, type PaletteMode } from './palette.ts';
import { previewCatalog, setFont } from './preview-catalog.ts';

export type Comparison = { a: Palette; b: Palette; preview: string; heading: FontName; body: FontName; nameA: string; nameB: string; mode: PaletteMode; customA?: true; customB?: true; unlinked?: true; elements?: ElementRole[] };

export function readComparison(search: string): Comparison {
  const query = new URLSearchParams(search);
  const a = readPalette(search, 'a') ?? readPalette(search) ?? defaultDarkPalette;
  const elements = readElementRoles(search);
  const font = (key: string): FontName => {
    const name = query.get(key);
    return name && Object.hasOwn(fonts, name) ? name as FontName : 'System';
  };
  const name = (key: string, fallback: string) => {
    const value = query.get(key)?.trim();
    return value && value.length <= 80 ? value : fallback;
  };
  return {
    a,
    ...(elements.length ? { elements } : {}),
    ...(query.get('linked') === '0' ? { unlinked: true as const } : {}),
    ...(query.get('customA') === '1' ? { customA: true as const } : {}),
    ...(query.get('customB') === '1' ? { customB: true as const } : {}),
    b: readPalette(search, 'b') ?? (samePalette(a, initialPalette) ? defaultDarkPalette : initialPalette),
    preview: previewCatalog.find(item => item.id === query.get('preview'))?.id ?? 'avenlo',
    heading: font('heading'),
    body: font('body'),
    nameA: name('nameA', 'Palette A'),
    nameB: name('nameB', 'Palette B'),
    mode: query.get('mode') === 'light' || query.get('mode') === 'dark' ? query.get('mode') as PaletteMode : isDarkPalette(a) ? 'dark' : 'light',
  };
}

export function comparisonHref(value: Comparison): string {
  const query = new URLSearchParams(`${paletteQuery(value.a, 'a')}&${paletteQuery(value.b, 'b')}`);
  if (value.preview !== 'avenlo') query.set('preview', value.preview);
  setElementRoles(query,value.elements??[]);
  // What a comparison has without being told is left out.
  setFont(query, 'heading', value.heading); setFont(query, 'body', value.body);
  if (value.nameA !== 'Palette A') query.set('nameA', value.nameA);
  if (value.nameB !== 'Palette B') query.set('nameB', value.nameB);
  if (value.mode !== (isDarkPalette(value.a) ? 'dark' : 'light')) query.set('mode', value.mode);
  if (value.unlinked) query.set('linked', '0');
  for (const key of ['customA', 'customB'] as const) if (value[key]) query.set(key, '1');
  return `/compare?${query}`;
}
