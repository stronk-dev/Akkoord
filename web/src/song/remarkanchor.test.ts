import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { placeOf, reanchor, kantRows, sectionRow, kindsOf, type RemarkAnchor, type LineTime } from './remarkanchor.ts';
import { addKant } from './kant.ts';

// The golden cases are shared with the Go twin (internal/remark).
const golden = JSON.parse(readFileSync(new URL('../../../testdata/remarkanchor/cases.json', import.meta.url), 'utf8')) as {
  texts: Record<string, string[]>;
  kinds: Record<string, string[]>;
  cases: { name: string; old: string; new?: string; anchor: RemarkAnchor; lines?: LineTime[]; moved?: RemarkAnchor | null; place?: unknown }[];
};
const text = (k: string) => golden.texts[k].join('\n');

test('golden: line kinds', () => {
  for (const [k, want] of Object.entries(golden.kinds)) assert.deepEqual(kindsOf(text(k)), want, k);
});

for (const c of golden.cases) {
  test(`golden: ${c.name}`, () => {
    let a: RemarkAnchor | null = c.anchor, src = text(c.old);
    if (c.new !== undefined) {
      a = reanchor(src, text(c.new), c.anchor);
      assert.deepEqual(a, c.moved, 'moved');
      src = text(c.new);
    }
    if (a && 'place' in c) assert.deepEqual(placeOf(a, src, { lines: c.lines }), c.place, 'place');
  });
}

test('no anchor carries line text', () => {
  for (const c of golden.cases) for (const v of Object.values(c.anchor)) if (typeof v === 'string') assert.ok(['text', 'bars', 'take', 'ref', 'section', 'yt:abc123', 'Brug', 'Refrein'].includes(v), v);
});

test('Op het blad zetten widens a word to its line, from its chord line', () => {
  const src = text('song');
  const p = placeOf({ kind: 'text', rev: 1, row: 5, col: 10, row2: 5, col2: 14 }, src)!;
  const rows = kantRows(src, p)!;
  assert.deepEqual(rows, { from: 4, to: 4 });
  const out = addKant(src, rows.from, rows.to, 'langer aanhouden')!;
  assert.equal(out.text.split('\n')[6], '>> langer aanhouden');
});

test('an old section thread whose name is gone or doubled has no row', () => {
  assert.equal(sectionRow(text('song'), 'Couplet 1'), 3);
  assert.equal(sectionRow(text('song'), 'Refrein'), null);
  assert.equal(sectionRow(text('song'), 'Outro'), null);
});
