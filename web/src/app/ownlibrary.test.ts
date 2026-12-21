import { test } from 'node:test';
import assert from 'node:assert/strict';
import { libraryPage } from './ownlibrary.ts';

const recordings = Array.from({ length: 205 }, (_, i) => ({
  id: 1 + (i >> 1), upload: !!(i % 2), name: 'Ronde ' + i, day: '2025-07-14',
}));
const media = Array.from({ length: 103 }, (_, i) => ({ id: i + 1, name: 'Foto ' + i, day: '2024-07-14' }));
const all = { recordings, media };
const first = { query: '', page: 1, media: false };

test('all pages preserve mixed order and overlapping ids, with at most twelve players', () => {
  const pages = Array.from({ length: 18 }, (_, i) => libraryPage(all, { ...first, page: i + 1 }));
  assert.ok(pages.every(p => p.recordings.length <= 12 && !p.items.length && p.pages === 18));
  assert.deepEqual(pages.flatMap(p => p.recordings), recordings);
  const last = libraryPage(all, { ...first, page: 9, media: true });
  assert.equal(last.pages, 9);
  assert.deepEqual(last.items, media.slice(96));
  assert.deepEqual(last.recordings, []);
});

test('filter on the whole library, including the other kind, in Dutch and ISO dates', () => {
  for (const query of ['  foTO 102 ', '2024-07-14', '14 juli 2024']) {
    const p = libraryPage(all, { ...first, query });
    assert.ok(p.media && !p.recCount && p.itemCount);
    assert.ok(p.items.length <= 12);
  }
  const both = libraryPage(all, { ...first, query: '14 juli' });
  assert.equal(both.recCount, 205);
  assert.equal(both.itemCount, 103);
  const last = libraryPage(all, { ...first, media: true, query: 'ronde 204' });
  assert.deepEqual(last.recordings, recordings.slice(-1));
  assert.equal(libraryPage(all, { ...first, query: '<i>' }).total, 0);
});

test('removing the only match on a page lands on the previous page', () => {
  const p = libraryPage({ recordings: recordings.slice(0, -1), media }, { ...first, page: 18 });
  assert.equal(p.page, 17);
  assert.equal(p.recordings.length, 12);
});
