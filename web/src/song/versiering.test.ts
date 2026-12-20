import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dia } from '../music/diagram.ts';
import { parseSong, lineKinds } from './parse.ts';
import { chordStrip, type Grip } from './resolve.ts';
import { sheetStrip, ORN_LEGEND } from './strip.ts';
import { setOrn, toggleOrn, songOrn, ornNotes, ornKey, ornHow, ornTitle, ORN_MAX } from './versiering.ts';

const gold = join(dirname(fileURLToPath(import.meta.url)), '../../../testdata/versiering');
function golden(name: string, got: string) {
  const f = join(gold, name);
  if (process.env.UPDATE || !existsSync(f)) writeFileSync(f, got);
  assert.equal(got, readFileSync(f, 'utf8'), `${name} differs (UPDATE=1 to accept a deliberate change)`);
}

const body = 'Title: Rondje\nKey: Am\n\n[Refrein]\nAm      C\nla la la la\n';
const am: Grip = { n: 'Am', b: 1, f: [-1, 0, 2, 2, 1, 0], g: [0, 0, 2, 3, 1, 0] };

test('grip table lines carry versieringen after a "+"', () => {
  const s = parseSong('Am  x02210  + B3 G0\nC  + B1\n' + body);
  assert.deepEqual(s.grips, [{ name: 'Am', frets: [-1, 0, 2, 2, 1, 0] }]);
  assert.deepEqual(s.orn, { Am: [{ s: 4, f: 3 }, { s: 3, f: 0 }], C: [{ s: 4, f: 1 }] });
  assert.equal(s.title, 'Rondje');
  assert.equal(s.warnings.length, 0);
  assert.deepEqual(lineKinds('Am  + B3\n' + body).slice(0, 1), [{ kind: 'grip' }]);
  // Songs without suggestions parse as before: no orn field at all.
  assert.equal('orn' in parseSong(body), false);
  assert.deepEqual(ornNotes('+ B3, e0 E12 x9 B3'), [{ s: 4, f: 3 }, { s: 5, f: 0 }, { s: 0, f: 12 }]);
});

test('a "+" line is never the title, also without metadata', () => {
  const s = parseSong('Am  + B3\n' + body.replace('Title: Rondje\n', ''));
  assert.equal(s.title, '');
  assert.deepEqual(s.orn, { Am: [{ s: 4, f: 3 }] });
  const free = parseSong('Am  + B3\nNachtbus\n[Refrein]\nAm\nla\n');
  assert.equal(free.title, 'Nachtbus');
});

test('setOrn round-trips: insert, add, remove, and keeps a grip line', () => {
  let t = setOrn(body, 'Am', [{ s: 4, f: 3 }]);
  assert.equal(t, 'Title: Rondje\nKey: Am\nAm  + B3\n\n[Refrein]\nAm      C\nla la la la\n');
  t = toggleOrn(t, parseSong(t), 'Am', { s: 3, f: 0 });
  assert.match(t, /^Am {2}\+ B3 G0$/m);
  assert.deepEqual(parseSong(t).orn, { Am: [{ s: 4, f: 3 }, { s: 3, f: 0 }] });
  t = toggleOrn(t, parseSong(t), 'Am', { s: 4, f: 3 });
  t = toggleOrn(t, parseSong(t), 'Am', { s: 3, f: 0 });
  assert.equal(t, body);
  // On a grip line the "+" part is added and removed; the grip stays.
  const g = 'Am  x02210\n' + body;
  const with1 = setOrn(g, 'Am', [{ s: 4, f: 3 }]);
  assert.equal(with1.split('\n')[0], 'Am  x02210  + B3');
  assert.equal(setOrn(with1, 'Am', []), g);
  // A song with no metadata gets the line on top.
  assert.equal(setOrn('[Refrein]\nAm\nla\n', 'Am', [{ s: 4, f: 3 }]), 'Am  + B3\n[Refrein]\nAm\nla\n');
  // Lines in the song body are never touched.
  const inBody = '[Tab]\nAm  + B3\n';
  assert.equal(setOrn(inBody, 'Am', []), inBody);
});

test('songOrn: only notes that fit the grip shown, the rest are stale', () => {
  const s = parseSong('Am  + B3 E12\n' + body);
  const r = songOrn(s, 'Am', am);
  assert.deepEqual(r.fit.map(ornKey), ['4/3']);
  assert.equal(r.fit[0].g > 0, true);
  assert.deepEqual(r.stale, [{ s: 0, f: 12 }]);
  // A ukulele grip has no text versieringen.
  assert.deepEqual(songOrn(s, 'Am', { ...am, i: 'ukulele', f: [2, 0, 0, 0], g: [2, 0, 0, 0] }).fit, []);
});

test('the strip and the sheet draw a suggestion as a blue ring, with a legend', () => {
  const s = parseSong('Am  + B3\n' + body);
  const items = chordStrip(s, [{ ...am }]);
  const a = items.find(i => i.sym === 'Am')!, c = items.find(i => i.sym === 'C')!;
  assert.deepEqual(a.ghost?.map(ornKey), ['4/3']);
  assert.equal(c.ghost, undefined);
  const st = sheetStrip(items, { lefty: false, lab: 'g' }, 400, 40, 'pt');
  assert.equal((st.html.match(/stroke:#1f45c7/g) ?? []).length, 1);
  assert.match(st.html, /data-orn="1"/);
  assert.ok(st.html.includes(ORN_LEGEND));
  const plain = sheetStrip(chordStrip(parseSong(body), [{ ...am }]), { lefty: false, lab: 'g' }, 400, 40, 'pt');
  assert.ok(!plain.html.includes(ORN_LEGEND) && !plain.html.includes('#1f45c7'));
  assert.ok(st.height > plain.height);
  // The letter is repeated under a small diagram at a readable size (12 px on screen, 9 pt on paper).
  assert.match(st.html, /class="ak-hpc" style="font:700 max\(8pt,9pt\)[^"]*">\s*<div>h B3<\/div>/);
  const px = sheetStrip(items, { lefty: false, lab: 'g' }, 400, 55, 'px');
  assert.match(px.html, /max\(11px,12px\)/);
  assert.ok(px.height > sheetStrip(chordStrip(parseSong(body), [{ ...am }]), { lefty: false, lab: 'g' }, 400, 55, 'px').height + 12);
});

test('a chord carries at most two versieringen: parse keeps two, a third tick changes nothing', () => {
  assert.equal(ORN_MAX, 2);
  const s = parseSong('Am  x02210  + B3 G0 D4\n' + body);
  assert.deepEqual(s.orn, { Am: [{ s: 4, f: 3 }, { s: 3, f: 0 }] });
  const t = 'Am  x02210  + B3 G0\n' + body;
  assert.equal(toggleOrn(t, parseSong(t), 'Am', { s: 2, f: 4 }), t);
  // Turning one off still works, and then another fits.
  const one = toggleOrn(t, parseSong(t), 'Am', { s: 3, f: 0 });
  assert.equal(one.split('\n')[0], 'Am  x02210  + B3');
  assert.equal(toggleOrn(one, parseSong(one), 'Am', { s: 2, f: 4 }).split('\n')[0], 'Am  x02210  + B3 D4');
});

test('a versiering keeps the chord: rows name string and fret with h or p, never another chord', () => {
  const s = parseSong('Am  + B3 G0\n' + body);
  const { fit } = songOrn(s, 'Am', am);
  assert.deepEqual(fit.map(e => ornTitle(e)), ['h · B-snaar, fret 3', 'p · G-snaar, los']);
  assert.deepEqual(fit.map(ornHow), ['h', 'p']);
  for (const e of fit) assert.ok(!ornTitle(e).includes('Am') && !ornTitle(e).includes(e.lab));
});

test('the diagram marks each versiering as a hollow blue h or p on the chord (golden)', () => {
  const s = parseSong('Am  + B3 G0\n' + body);
  const { fit } = songOrn(s, 'Am', am);
  const look = { lefty: false, lab: 'g', ink: '#141210', bg: '#ffffff', acc: '#e2462c', sup: '#1f45c7' };
  const svg = dia({ ...am }, { ...look, ghost: fit });
  assert.deepEqual([...svg.matchAll(/data-hp="([hp])"/g)].map(m => m[1]), ['h', 'p']);
  // The grip itself is drawn exactly as without versieringen.
  assert.ok(svg.startsWith(dia({ ...am }, look).replace('</svg>', '')));
  golden('Am-B3h-G0p.golden.svg', svg + '\n');
  // The song text with the marks round-trips through the grip table syntax.
  golden('rondje.golden.txt', setOrn(setOrn(body, 'Am', fit), 'C', [{ s: 4, f: 3 }]));
});
