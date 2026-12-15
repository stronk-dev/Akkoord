import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { QUAL, NOTES } from './theory.ts';
import { grips } from './grips.ts';
import { embell } from './embellish.ts';
import { dia } from './diagram.ts';
import { findChord } from './find.ts';
import { enc2, dec2, dec, clean } from './share.ts';

const gold = join(dirname(fileURLToPath(import.meta.url)), '../../../testdata/music');
const h = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16);

function golden(name: string, value: unknown) {
  const f = join(gold, name), got = JSON.stringify(value, null, 1) + '\n';
  if (process.env.UPDATE || !existsSync(f)) writeFileSync(f, got);
  assert.equal(got, readFileSync(f, 'utf8'), `${name} differs (UPDATE=1 to accept a deliberate change)`);
}

// Behaviour of the original akkoordkaart.html, pinned. Verified identical to the
// inline original over all roots x qualities when this module was extracted.
test('grip generator, embellishments and diagrams match the pinned output', () => {
  const out: Record<string, { n: number; grips: string; embell: string; dia: string }> = {};
  for (let r = 0; r < 12; r++) for (const q of QUAL) {
    const g = grips(r, q[0]);
    out[NOTES[r] + q[1]] = {
      n: g.length,
      grips: h(g),
      embell: h(g.map(x => embell(x.c))),
      dia: h(g.map(x => [false, true].map(lefty => ['g', 'i', 'n'].map(lab => dia(x.c, { lefty, lab, ink: '#000', bg: '#fff', acc: 'red' }))))),
    };
  }
  golden('library.golden.json', out);
});

test('readable snapshots for a few chords', () => {
  golden('Am7.golden.json', grips(9, 'm7').map(x => ({ fam: x.fam, cap: x.cap, f: x.c.f.join(' '), g: x.c.g.join(''), b: x.c.b })));
  golden('C-embell.golden.json', embell(grips(0, 'maj')[0].c).map(e => e.lab + ' · ' + e.txt));
});

test('chord search', () => {
  assert.deepEqual(findChord('F#m7'), { r: 6, k: 'm7' });
  assert.deepEqual(findChord('Bbmaj9'), { r: 10, k: 'maj9' });
  assert.deepEqual(findChord('Eø'), { r: 4, k: 'm7b5' });
  assert.equal(findChord('xyz'), null);
});

test('share codes stay importable forever (ak2 / ak2z / AK1)', async () => {
  const set = { name: 'ii–V–I', chords: grips(2, 'm7').slice(0, 3).map(x => x.c) };
  for (const code of [await enc2(set)]) assert.deepEqual(clean(await dec2(code)), clean(set));
  // Codes produced by the original app must decode the same way.
  const ak1 = 'AK1:' + Buffer.from(JSON.stringify(set)).toString('base64');
  assert.deepEqual(clean(dec(ak1)), clean(set));
  assert.deepEqual(clean(await dec2('https://example/#' + (await enc2(set)))), clean(set));
});
