import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { shareCodeIn, type SharedSnapshot } from './shared-link.ts';

test('saved views get short codes, and the longer codes in older links still open', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'shares-'));
  const before = process.env.SHARE_STORE_DIR;
  process.env.SHARE_STORE_DIR = directory;
  try {
    const { saveSnapshot, loadSnapshot } = await import('./snapshot-store.ts');
    const view: SharedSnapshot = { v: 1, href: '/avenlo', state: { v: 1, views: { '/avenlo': { panel: 'saved' } } } };
    const code = await saveSnapshot(view);
    assert.equal(code.length, 12);
    assert.equal(shareCodeIn(`/s/${code}`), code);
    assert.deepEqual(await loadSnapshot(code), view);
    const old = 'a1'.repeat(16);
    await rename(join(directory, `${code}.json`), join(directory, `${old}.json`));
    assert.deepEqual(await loadSnapshot(old), view);
    for (const wrong of ['', '../../../etc', 'short', 'g'.repeat(32), 'a'.repeat(13), `${code}/x`]) {
      assert.equal(await loadSnapshot(wrong), null);
      assert.equal(shareCodeIn(`/s/${wrong}`), undefined);
    }
  } finally {
    if (before === undefined) delete process.env.SHARE_STORE_DIR; else process.env.SHARE_STORE_DIR = before;
    await rm(directory, { recursive: true });
  }
});
