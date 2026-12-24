import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rangeOf, vanTot, setEdge, nudge, spanPct, MIN_RANGE } from './lanes.ts';

test('a drag makes a stretch in either direction, inside the take, to a tenth', () => {
  assert.deepEqual(rangeOf(48.04, 64.27, 221), { at: 48, end: 64.3 });
  assert.deepEqual(rangeOf(64.27, 48.04, 221), { at: 48, end: 64.3 });
  assert.deepEqual(rangeOf(-3, 10, 221), { at: 0, end: 10 });
  assert.deepEqual(rangeOf(210, 260, 221), { at: 210, end: 221 });
});

test('anything shorter than half a second is a moment, not a stretch', () => {
  assert.equal(rangeOf(12, 12.3, 221), null);
  assert.deepEqual(rangeOf(12, 12 + MIN_RANGE, 221), { at: 12, end: 12.5 });
});

test('Van then Tot: the stretch between them; Tot too soon still gives half a second', () => {
  assert.deepEqual(vanTot(72, 80.04, 221), { at: 72, end: 80 });
  assert.deepEqual(vanTot(72, 72.1, 221), { at: 72, end: 72.5 });
  assert.deepEqual(vanTot(220.9, 221, 221), { at: 220.5, end: 221 });
  assert.deepEqual(vanTot(80, 72, 221), { at: 72, end: 80 }, 'scrubbed back before Tot');
});

test('a grip moves its own end and never crosses the other', () => {
  const r = { at: 48, end: 64 };
  assert.deepEqual(setEdge(r, 'at', 50.04, 221), { at: 50, end: 64 });
  assert.deepEqual(setEdge(r, 'at', 70, 221), { at: 63.5, end: 64 });
  assert.deepEqual(setEdge(r, 'end', 40, 221), { at: 48, end: 48.5 });
  assert.deepEqual(setEdge(r, 'end', 300, 221), { at: 48, end: 221 });
  assert.deepEqual(setEdge(r, 'at', -2, 221), { at: 0, end: 64 });
});

test('± moves an end by half a second', () => {
  const r = { at: 48, end: 64 };
  assert.deepEqual(nudge(r, 'at', -1, 221), { at: 47.5, end: 64 });
  assert.deepEqual(nudge(r, 'end', 1, 221), { at: 48, end: 64.5 });
  assert.deepEqual(nudge({ at: 0, end: 4 }, 'at', -1, 221), { at: 0, end: 4 });
  assert.deepEqual(nudge({ at: 10, end: 10.5 }, 'end', -1, 221), { at: 10, end: 10.5 });
});

test('a stretch is drawn clipped to the zoomed window', () => {
  assert.deepEqual(spanPct(50, 60, 0, 100), { left: 50, width: 10 });
  assert.deepEqual(spanPct(40, 60, 50, 100), { left: 0, width: 20 });
  assert.equal(spanPct(10, 20, 50, 100), null);
});

// W29 (G25 B7): the reference lanes in the dock. A remark on the original is stored at the
// original's own time with the link's provider and id (`ref` anchor), never a URL.
import { refKey, refOn, atPlayhead } from './lanes.ts';

test('a reference link names its provider and id; only YouTube and a Spotify track have the original clock', () => {
  assert.equal(refKey({ kind: 'youtube', id: 'dQw4w9WgXcQ', start: 12, url: 'https://youtu.be/dQw4w9WgXcQ?t=12' }), 'yt:dQw4w9WgXcQ');
  assert.equal(refKey({ kind: 'spotify', type: 'track', id: '4uLU6hMCjMI75M1A2tKUQC', url: '' }), 'sp:4uLU6hMCjMI75M1A2tKUQC');
  assert.equal(refKey({ kind: 'spotify', type: 'album', id: '1ATL5GLyefJaxhQzSPVrLX', url: '' }), '', 'an album plays many songs on one clock');
  assert.equal(refKey({ kind: 'youtube', id: 'bad id!', start: 0, url: '' }), '', 'only ids the server accepts');
});

test('a lane shows only the open remarks said on that link', () => {
  const items = [
    { id: 1, state: 'open', anchor: { kind: 'ref', link: 'yt:A', at: 130, end: 138 } },
    { id: 2, state: 'noplace', anchor: { kind: 'ref', link: 'yt:A', at: 40 } },
    { id: 3, state: 'open', anchor: { kind: 'ref', link: 'sp:B', at: 130 } },
    { id: 4, state: 'done', anchor: { kind: 'ref', link: 'yt:A', at: 10 } },
    { id: 5, state: 'open', anchor: { kind: 'take', rec: 9, at: 10 } },
    { id: 6, state: 'open', deleted: true, anchor: { kind: 'ref', link: 'yt:A', at: 12 } },
    { id: 7, state: 'talk' },
  ];
  assert.deepEqual(refOn(items, 'yt:A').map(r => r.id), [2, 1], 'time order, on YouTube only');
  assert.deepEqual(refOn(items, 'sp:B').map(r => r.id), [3]);
  assert.deepEqual(refOn(items, ''), []);
});

test('the remark under the playhead: inside a stretch, or a few seconds after a moment', () => {
  const rs = [{ id: 1, anchor: { kind: 'ref', link: 'yt:A', at: 40 } }, { id: 2, anchor: { kind: 'ref', link: 'yt:A', at: 130, end: 138 } }];
  assert.equal(atPlayhead(rs, 39)?.id, undefined);
  assert.equal(atPlayhead(rs, 41.5)?.id, 1);
  assert.equal(atPlayhead(rs, 44)?.id, undefined);
  assert.equal(atPlayhead(rs, 137)?.id, 2);
  assert.equal(atPlayhead(rs, 139)?.id, undefined);
});

// ---------- role lanes (G25 B8) ----------
import { roleLanes, roleNames } from './lanes.ts';

const cms = [
  { id: 1, at: 10 }, { id: 2, at: 20, role: 'Zang 2' }, { id: 3, at: 30, role: 'drums' },
  { id: 4, at: 40, role: 'Drums' }, { id: 5, at: 50, role: 'Sax' }, { id: 6, at: 60, role: '' },
];

test('remarks without a part stay on Hele band; one lane per part that has remarks, one per part whatever its case', () => {
  const r = roleLanes(cms, { mine: [], names: [], wide: true, open: false });
  assert.deepEqual(r.whole.map(c => c.id), [1, 6]);
  assert.deepEqual(r.lanes.map(l => [l.role, l.items.map(c => c.id)]), [['Zang 2', [2]], ['drums', [3, 4]], ['Sax', [5]]]);
  assert.ok(r.lanes.every(l => l.open));
  assert.equal(r.folded, 0);
});

test('on a phone only my own part is open; the others fold to thin strips and are counted', () => {
  const r = roleLanes(cms, { mine: ['Sax'], names: [], wide: false, open: false });
  assert.deepEqual(r.lanes.map(l => [l.role, l.open]), [['Sax', true], ['Zang 2', false], ['drums', false]]);
  assert.equal(r.folded, 2);
  const all = roleLanes(cms, { mine: ['Sax'], names: [], wide: false, open: true });
  assert.ok(all.lanes.every(l => l.open));
  assert.equal(all.folded, 0);
});

test('the part being written gets its lane, open, even before it has a remark; the Bezetting order follows my own', () => {
  const r = roleLanes(cms.slice(0, 2), { mine: [], names: ['Bas', 'Zang 2'], wide: false, open: false, draft: 'Bas' });
  assert.deepEqual(r.lanes.map(l => [l.role, l.open, l.items.length]), [['Bas', true, 0], ['Zang 2', false, 1]]);
});

test('the chip lists the song\'s parts once, keeping the band\'s own words, and never a skipped part', () => {
  const parts = [
    { label: 'Zang 2', state: 'assigned' }, { label: 'zang 2', state: 'open' }, { label: 'Sax', state: 'open' },
    { label: 'Fluit', state: 'skip' }, { label: ' ', state: 'open' },
  ];
  assert.deepEqual(roleNames(parts), ['Zang 2', 'Sax']);
});
