import { test } from 'node:test';
import assert from 'node:assert/strict';
import { biggestChange, silhouette, nextDated, layout, draw, legend, blockLabel, BPM_MIN, BPM_MAX, type CurveItem } from './setcurve.ts';

// Fictional band De Wolven: a gig set with a break, a transposed song, a capo, and one song without a tempo.
const SET: CurveItem[] = [
  { pos: 0, song: 1, title: 'Late tram', key: 'A', bpm: 128, sec: 212, status: 'klaar' },
  { pos: 1, song: 2, title: 'Wolvenhuil', key: 'Em', bpm: 142, sec: 185, status: 'klaar' },
  { pos: 2, song: 3, title: 'Sneeuw op de pier', key: 'F', bpm: 72, sec: 265, status: 'klaar' },
  { pos: 3, brk: true, note: 'Pauze 15 min' },
  { pos: 4, song: 4, title: 'Zoutwater', key: 'Cm', from: 'Bm', bpm: 110, sec: 220, status: 'oefenen' },
  { pos: 5, song: 5, title: 'Blauwe uur', key: 'Dm', bpm: null, sec: 280, status: 'klaar' },
  { pos: 6, song: 6, title: 'Dijkgraaf', key: 'E', bpm: 126, sec: 200, status: 'klaar', capo: 2 },
  { pos: 7, song: 7, title: 'Laatste ronde', key: 'A', bpm: 150, sec: 0, status: 'klaar' },
];

test('width is duration, height is tempo, a break takes a fixed gap', () => {
  for (const W of [358, 1000]) {
    const c = layout(SET, W);
    assert.equal(c.blocks.length, 7);
    const w = (n: number) => c.blocks[n].x1 - c.blocks[n].x0;
    assert.ok(w(2) > w(0) && w(0) > w(1), `${W}: longer songs are wider`);
    assert.ok(w(6) > 0 && w(6) < w(1), `${W}: a song without a length gets the minimum width`);
    assert.ok(c.blocks[1].y! < c.blocks[0].y! && c.blocks[0].y! < c.blocks[2].y!, `${W}: faster is higher`);
    assert.equal(c.breaks.length, 1);
    assert.ok(c.blocks[3].x0 - c.blocks[2].x1 > 10, `${W}: the break leaves a gap for the caesura`);
    assert.ok(Math.abs(c.blocks[6].x1 - (W - (c.desk ? 10 : 8))) < .01, `${W}: the set fills the width`);
  }
  const c = layout([{ pos: 0, song: 1, bpm: 20, sec: 60 }, { pos: 1, song: 2, bpm: 400, sec: 60 }], 400);
  assert.equal(c.blocks[0].y, c.bot, `below ${BPM_MIN} sits on the floor`);
  assert.equal(c.blocks[1].y, c.top, `above ${BPM_MAX} at the ceiling`);
});

test('jumps of 40 bpm or more are marked, never across a break or a song without a tempo', () => {
  const c = layout(SET, 1000);
  assert.deepEqual(c.jumps.map(j => [j.from, j.to]), [[142, 72]], 'Wolvenhuil → Sneeuw op de pier only');
  // 72 → (pause) → 110 is not a jump; 110 → ? → 126 neither; 126 → 150 is 24.
  const tight = layout([{ pos: 0, song: 1, bpm: 100, sec: 60 }, { pos: 1, song: 2, bpm: 140, sec: 60 }, { pos: 2, song: 3, bpm: 101, sec: 60 }], 400);
  assert.equal(tight.jumps.length, 1, 'exactly 40 counts, 39 does not');
});

test('a song without a tempo is drawn neutral, never at a guessed height', () => {
  const c = layout(SET, 1000), h = draw(c);
  const none = c.blocks.find(b => b.title === 'Blauwe uur')!;
  assert.equal(none.y, null);
  assert.equal(none.bpm, null);
  assert.equal((h.match(/class="vlnone"/g) ?? []).length, 1);
  assert.ok(h.includes('class="vlb none" href="/liedjes/5" data-pos="5" data-bpm=""'), 'its link says so');
  assert.ok(h.includes('>geen tempo</text>'));
  // The contour breaks around it and at the break: three runs.
  assert.equal((h.match(/class="vlline st-draw"/g) ?? []).length, 3);
});

test('key on top: shown key, the move on a wide screen, capo; links open the song', () => {
  const wide = draw(layout(SET, 1000)), phone = draw(layout(SET, 358));
  assert.ok(wide.includes('fill="var(--st-shift)">Bm→Cm</text>'), 'wide: Bm→Cm');
  assert.ok(phone.includes('fill="var(--st-shift)">Cm</text>') && !phone.includes('Bm→Cm'), 'phone: the shown key only');
  assert.ok(wide.includes('>capo 2</text>'));
  assert.equal((wide.match(/<a class="vlb/g) ?? []).length, 7, 'one link per song, none for the break');
  assert.ok(wide.includes('href="/liedjes/4" data-pos="4"'), 'the link goes where the row title goes');
  assert.ok(wide.includes('class="vljump"') && wide.includes('>142 → 72</text>'));
  assert.ok(wide.includes('class="vlbrk"') && wide.includes('>pauze</text>'));
  assert.equal(blockLabel(layout(SET, 1000).blocks[3]), '4. Zoutwater · Cm (van Bm) · 110 bpm · 3:40. Open het liedje');
  assert.equal(blockLabel(layout(SET, 1000).blocks[4]), '5. Blauwe uur · Dm · tempo onbekend · 4:40. Open het liedje');
});

test('the name in words tells the arc; legend; motion attribute', () => {
  const c = layout(SET, 1000);
  assert.equal(c.words, 'Het verloop van de set: 7 liedjes, ongeveer 23 min; tempo van 72 tot 150 bpm; een temposprong van 40 bpm of meer: Wolvenhuil naar Sneeuw op de pier, 142 naar 72; met een pauze; 1 zonder tempo.');
  const h = draw(c, 'on');
  assert.ok(h.includes(`role="img" aria-label="${c.words}"`));
  assert.ok(h.startsWith('<div class="verloop" data-motion="on" data-w="1000">'));
  assert.ok(draw(c).includes('data-motion="off"'));
  assert.ok(legend(c).includes('♩ 72–150') && legend(c).includes('hoogte = tempo') && legend(c).includes('tempo springt'));
  assert.ok(!legend(layout(SET, 358)).includes('hoogte = tempo'), 'phone: no reading help');
  const flat = layout([{ pos: 0, song: 1, sec: 60 }, { pos: 1, song: 2, sec: 90 }], 400);
  assert.equal(flat.words, 'Het verloop van de set: 2 liedjes, ongeveer 3 min; geen tempo bekend.');
  assert.ok(legend(flat).includes('nog geen tempo'));
  assert.ok(!/#[0-9a-f]{6}\b/i.test(draw(c)), 'colours are tokens only');
});

test('a break at the start or end divides nothing: no caesura', () => {
  const c = layout([{ pos: 0, brk: true }, { pos: 1, song: 1, bpm: 90, sec: 60 }, { pos: 2, song: 2, bpm: 95, sec: 60 }, { pos: 3, brk: true }], 400);
  assert.equal(c.breaks.length, 0);
  assert.equal(c.blocks[0].x0, 4);
});

test('the first upcoming date wins, preserving list order on ties', () => {
  const sets = ['', '2026-03-08', '2026-03-02', '2026-03-04', '2026-03-04'].map(date => ({ date }));
  assert.equal(nextDated(sets, '2026-03-04'), sets[3]);
  assert.equal(nextDated(sets, '2026-03-09'), undefined);
});

test('the row has one named outline, the preview opens exact positions and the editor still opens songs', () => {
  const items = [...SET, SET[0]].map((it, pos) => ({...it, pos}));
  assert.deepEqual(biggestChange(items), { a:'Wolvenhuil', from:142, to:72 });
  assert.equal(biggestChange(SET.slice(2,7)), undefined);
  assert.equal(biggestChange(SET.slice(0,2))?.to,142);
  const row = silhouette(items);
  assert.match(row, /role="img" aria-label=".*72.*150/);
  assert.equal((row.match(/<rect /g) ?? []).length, 8);
  assert.doesNotMatch(row, /href=/);
  assert.equal(silhouette([]), '');
  const curve = layout(items, 740);
  assert.match(draw(curve, 'off', 23), /href="\/setlijsten\/23#set-8"/);
  assert.match(draw(curve), /href="\/liedjes\/1"/);
  assert.equal((silhouette(Array(200).fill(SET[0])).match(/<rect /g) ?? []).length, 200);
});
