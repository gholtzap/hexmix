import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApplier } from '../extension/src/dock/applier.ts';
import { initialPalette } from '../src/lib/palette.ts';

test('Closing while palettes are still being applied leaves the page with its own colors', async () => {
  const tick = () => new Promise(resolve => setTimeout(resolve, 5));
  let page: string | null = null;
  // Like the page's own engine: each step takes a while, and steps run in the order they were asked for.
  let queue: Promise<unknown> = Promise.resolve();
  const step = <T,>(work: () => T) => { const next = queue.then(tick).then(work); queue = next; return next; };
  const status = { applied: true, picks: 0, otherSites: [], origin: '', photos: false, roles: [] };
  const applier = createApplier({
    apply: palette => step(() => { page = palette.primary; return status; }),
    follow: palette => step(() => { page = palette.primary; }),
    reset: () => step(() => { page = null; return { ...status, applied: false }; }),
    setFonts: () => step(() => {}),
    setPhotos: () => step(() => status),
  }, () => {}, error => { throw error; }, () => {});
  const look = (primary: string) => ({ palette: { ...initialPalette, primary }, fonts: null, photos: false });

  applier.request(look('#111111'));
  await tick();
  applier.request(look('#222222'));
  await applier.close();
  // Longer than everything that was waiting would take.
  await new Promise(resolve => setTimeout(resolve, 120));
  assert.equal(page, null, 'A palette that was waiting is not applied after closing');
});
