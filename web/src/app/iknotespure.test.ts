import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asText, bySong, whereOf, type Kept } from './iknotespure.ts';

const kept: Kept = {
  id: 4, band: 'De Wolven', left_at: 1766400000, back: false,
  eigen_inkt: [{ song: 2, title: 'Haven', strokes: 3, updated_at: 5 }],
  kanttekeningen: [
    { song: 2, title: 'Haven', section: 'Refrein', nth: 2, whole: false, text: 'pas na de kick', updated_at: 6 },
    { song: 1, title: 'Avondrood', whole: true, text: 'rustig', updated_at: 7 },
  ],
};

test('where a note was: the section, which time, the whole section; top before any', () => {
  assert.equal(whereOf({ section: 'Refrein', nth: 2, whole: false }), 'Refrein · 2e keer');
  assert.equal(whereOf({ section: 'Couplet', nth: 1, whole: true }), 'Couplet · hele sectie');
  assert.equal(whereOf({ whole: false }), 'bovenaan');
});

test('notes by song title, each with its index in the list the server keeps', () => {
  const s = bySong(kept);
  assert.deepEqual(s.map(x => x.title), ['Avondrood', 'Haven']);
  assert.deepEqual(s[1].notes.map(([, i]) => i), [0]);
  assert.deepEqual(s[1].ink.map(([l, i]) => [l.strokes, i]), [[3, 0]]);
  assert.deepEqual(s[0].notes.map(([, i]) => i), [1]);
});

test('plain text: the band, then per song where and what; the pen as a count', () => {
  const txt = asText(kept);
  assert.match(txt, /^De Wolven · meegenomen op /);
  assert.ok(txt.includes('Haven\n  Refrein · 2e keer: pas na de kick\n  Privé-pen: 3 streken'));
  assert.ok(txt.includes('Avondrood\n  bovenaan · hele sectie: rustig'));
});

import { ownBySong, ownByNight, type OwnWords } from './iknotespure.ts';

const own: OwnWords = {
  songs: [
    { id: 9, song: 2, title: 'Haven', text: 'adem hier', at: 30 },
    { id: 8, song: 1, title: 'Avondrood', text: 'rustig', at: 20 },
    { id: 7, song: 2, title: 'Haven', text: 'capo 2', at: 10 },
  ],
  pad: [
    { id: 3, night: 'n2026-12-20_avond_5', day: '2026-12-20', part: 'avond', kind: 'repetitie', body: 'snaar kapot', at: 3 },
    { id: 2, night: 'n2026-12-20_avond_5', day: '2026-12-20', part: 'avond', kind: 'repetitie', body: 'capo vergeten', at: 2 },
    { id: 1, night: 'n2026-12-13_avond_0', day: '2026-12-13', part: 'avond', body: 'los', at: 1 },
  ],
};

test('Mijn notities (M54): own sheet notes by song, the newest song first, each song once', () => {
  assert.deepEqual(ownBySong(own).map(s => [s.song, s.title, s.notes.map(n => n.text)]), [[2, 'Haven', ['adem hier', 'capo 2']], [1, 'Avondrood', ['rustig']]]);
});

test('Mijn notities (M54): own kladblok lines by evening, newest evening first, lines in typing order', () => {
  assert.deepEqual(ownByNight(own).map(n => [n.night, n.lines.map(l => l.body)]), [['n2026-12-20_avond_5', ['capo vergeten', 'snaar kapot']], ['n2026-12-13_avond_0', ['los']]]);
});
