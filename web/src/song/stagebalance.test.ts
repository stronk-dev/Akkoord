import { test } from 'node:test';
import assert from 'node:assert/strict';
import { type Section } from './parse.ts';
import { stageFit } from './stage.ts';

test('a short intro leaves room for the first half of a long verse on a 1440 monitor', () => {
  const sections: Section[] = [1, 16].map((n, i) => ({
    name: i ? 'Couplet' : 'Intro',
    lines: Array.from({length:n}, (_, k) => ({
      kind:'pair' as const, chords:'D       A', lyric:'Bij de vuurtoren brandt nog een lamp ' + k
    }))
  }));
  const f = stageFit(sections,
    {width:1440, height:844, margin:18, gutter:32, headRows:3.2, headExtra:108, stripWidth:450},
    {minFont:12, readable:20, maxFont:46, step:1, columns:[1,2,3], charWidth:.608, lineHeight:1.2}, false);
  assert.equal(f.pages, 1);
  assert.equal(f.columns, 2);
  assert.ok(f.font >= 20);
  const verse = f.placed.filter(p => f.blocks[p.block].seq === 1);
  assert.deepEqual(verse.map(p => p.col), [0, 1]);
  assert.ok(verse.every(p => f.blocks[p.block].rows >= 12), 'both columns hold at least six pairs');
});
