// W38: the server sends search labels as i18n keys (store.Label); the client
// renders them in the reader's language. Days are formatted, names stay.
import test from 'node:test';
import assert from 'node:assert/strict';
import { labelText, factsText, lineSel, ACTIONS } from './searchlabel.ts';

const nl: Record<string, string> = {
  'search.inText': 'in de tekst: {line}', 'search.key': 'Toonsoort {key}', 'songs.stKlaar': 'Klaar',
  'search.songCount_one': '{n} liedje', 'search.songCount_other': '{n} liedjes', 'search.rehearsalOn': 'repetitie van {day}',
};
const en: Record<string, string> = {
  'search.inText': 'in the lyrics: {line}', 'search.key': 'Key {key}', 'songs.stKlaar': 'Ready',
  'search.songCount_one': '{n} song', 'search.songCount_other': '{n} songs', 'search.rehearsalOn': 'rehearsal of {day}',
};
const fill = (s: string, p: Record<string, string | number> = {}) => s.replace(/\{(\w+)\}/g, (m, k) => k in p ? String(p[k]) : m);
const deps = (cat: Record<string, string>) => ({
  t: (k: string, p?: Record<string, string | number>) => fill(cat[k] ?? k, p),
  tn: (k: string, n: number, p: Record<string, string | number> = {}) => fill(cat[k + (n === 1 ? '_one' : '_other')] ?? k, { n, ...p }),
  day: (iso: string) => 'D(' + iso + ')',
});

test('a key renders in the reader’s language with its arguments', () => {
  const l = { k: 'search.inText', a: { line: 'de goot zingt met ons mee' } };
  assert.equal(labelText(l, deps(nl)), 'in de tekst: de goot zingt met ons mee');
  assert.equal(labelText(l, deps(en)), 'in the lyrics: de goot zingt met ons mee');
});

test('a literal stays as written; an ISO day is formatted, as a literal or an argument', () => {
  assert.equal(labelText({ t: 'De Wolven' }, deps(en)), 'De Wolven');
  assert.equal(labelText({ t: '2026-12-12' }, deps(en)), 'D(2026-12-12)');
  assert.equal(labelText({ k: 'search.rehearsalOn', a: { day: '2026-12-12' } }, deps(en)), 'rehearsal of D(2026-12-12)');
});

test('a plural key takes n', () => {
  assert.equal(labelText({ k: 'search.songCount', n: 1 }, deps(en)), '1 song');
  assert.equal(labelText({ k: 'search.songCount', n: 4 }, deps(nl)), '4 liedjes');
});

test('facts join with a middle dot and skip empties', () => {
  assert.equal(factsText([{ t: 'De Wolven' }, { k: 'search.key', a: { key: 'Am' } }, { t: '' }, { k: 'songs.stKlaar' }], deps(en)), 'De Wolven · Key Am · Ready');
  assert.equal(factsText(undefined, deps(en)), '');
});

test('the landed line: its own row, a chord line over its lyric, or the lyric under its chords', () => {
  assert.equal(lineSel(9), '#pages [data-r="9"],#pages .ak-cl[data-ln="9"],#pages .ak-cl[data-ln="8"]+.ak-ly');
});

test('palette actions: Nieuw liedje and Opname starten, for a full member of a band that takes changes', () => {
  const ids = (full: boolean, writable: boolean) => ACTIONS.filter(a => a.may({ full, writable })).map(a => a.href);
  assert.deepEqual(ids(true, true), ['/liedjes?toevoegen=1', '/opnames?microfoon=1']);
  assert.deepEqual(ids(false, true), []);
  assert.deepEqual(ids(true, false), []);
  for (const a of ACTIONS) assert.ok(a.title && a.sub && a.words, a.href);
});
