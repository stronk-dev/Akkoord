import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { HULP_PLACES, missingPlaces, placesFor, matches } from './hulppure.ts';
import { chapterOfHelp, helpIds } from './helppure.ts';
import { SENTENCE, lineModel } from './tourlinepure.ts';

const cat = (l: string) => JSON.parse(readFileSync(new URL(`../../i18n/${l}.json`, import.meta.url), 'utf8')) as Record<string, string>;
const nl = cat('nl');

test('Hulp → Hoe werkt … has every explanation of Hoe werkt dit? (I20 F18, design §5.2)', () => {
  assert.deepEqual(missingPlaces(), []);
  assert.equal(new Set(HULP_PLACES.map(p => p.id)).size, HULP_PLACES.length, 'each place once');
  for (const p of HULP_PLACES) {
    for (const k of p.name) assert.ok(nl[k], `${p.id}: name key ${k} in nl.json`);
    assert.ok(nl[`help.${p.id}.w`], `${p.id} has its explanation`);
    for (const l of ['en', 'de', 'fr']) assert.ok(cat(l)[`hulp.w.${p.id}`], `${l}: the words ${p.id} is found by`);
  }
});

test('place names follow the app (builder rule 5): Band → Geld, Ik → Mijn geld, not Pot or Wie betaalde wat', () => {
  const name = (id: string) => HULP_PLACES.find(p => p.id === id)!.name.map(k => nl[k]).join(' → ');
  assert.equal(name('bandPot'), 'Band → Geld');
  assert.equal(name('ikWbw'), 'Ik → Mijn geld');
  assert.equal(HULP_PLACES.find(p => p.id === 'bandPot')!.href, '/band/geld');
  assert.equal(HULP_PLACES.find(p => p.id === 'ikWbw')!.href, '/ik/geld');
  assert.equal(name('bandPodiumplan'), 'Band → Podiumplan');
});

test('each person sees the places they can go to', () => {
  const ids = (tier: string, admin = false) => placesFor(tier, admin).map(p => p.id);
  assert.ok(ids('lid').includes('bandPot') && !ids('lid').includes('beheerBackup') && !ids('lid').includes('opnamesAanhang'));
  assert.ok(ids('aanhang').includes('opnamesAanhang') && !ids('aanhang').includes('bandPot') && !ids('aanhang').includes('opnames'));
  assert.ok(ids('geen').includes('sceneVoorJou') && ids('geen').includes('ikKaart') && !ids('geen').includes('liedjes'));
  assert.ok(ids('geen', true).includes('beheerBackup'));
});

test('the search field: "pot" finds the money of the band, "podiumplan" the stage plan', () => {
  const hay = (id: string) => { const p = HULP_PLACES.find(x => x.id === id)!; return [p.name.map(k => nl[k]).join(' '), nl[`hulp.w.${id}`], nl[`help.${id}.w`]].join(' ') };
  assert.ok(matches('pot', hay('bandPot')));
  assert.ok(matches('podiumplan', hay('bandPodiumplan')));
  assert.ok(!matches('pot', hay('liedjes')));
  assert.ok(matches('Géld', hay('ikWbw')), 'accents and case do not matter');
});

test('Laat het zien knows the chapter of each explanation that has one', () => {
  assert.equal(chapterOfHelp('bandPot'), 10);
  assert.equal(chapterOfHelp('podium'), 6);
  assert.equal(chapterOfHelp('opnamesAanhang'), 17);
  assert.equal(chapterOfHelp('bandInstellingen'), undefined);
  for (const id of helpIds()) { const n = chapterOfHelp(id); assert.ok(n === undefined || (n >= 1 && n <= 21), id) }
});

const P = (o: Partial<Parameters<typeof lineModel>[1]> = {}) => ({ top: ['akkoord', 'liedjes'], done: new Set<string>(), resume: null, list: [{ id: 'akkoord' }, { id: 'liedjes' }, { id: 'hoognodige' }, { id: 'zonder-band' }, { id: 'avond' }], ...o });

test('the line on Vandaag: the sentence for the role, Alleen het hoognodige for a lid (design §5.1)', () => {
  const m = lineModel({ show: true, existing: false, persona: 'lid' }, P(), 'lid')!;
  assert.equal(m.sentence, 'tour.lineLid');
  assert.ok(m.essentials);
  assert.deepEqual(m.noband, []);
  const inv = lineModel({ show: true, existing: false, persona: 'invaller' }, P(), 'invaller')!;
  assert.equal(inv.sentence, 'tour.lineInvaller');
  assert.ok(!inv.essentials, 'only a lid gets Alleen het hoognodige');
  // A2 FT-4: the founder of an empty band has no date to answer and no set to print yet.
  assert.ok(!lineModel({ show: true, existing: false, persona: 'founder_empty' }, P(), 'lid')!.essentials, 'not for an empty band\'s founder');
  assert.ok(lineModel({ show: true, existing: false, persona: 'founder' }, P(), 'lid')!.essentials, 'a founder whose band has begun keeps it');
});

test('the line: an existing member reads "Nieuw: …"; × or all chapters Voor jou done: gone', () => {
  assert.equal(lineModel({ show: true, existing: true, persona: 'lid' }, P(), 'lid')!.sentence, 'tour.lineExisting');
  assert.equal(lineModel({ show: false, existing: false, persona: 'lid' }, P(), 'lid'), null);
  assert.equal(lineModel({ show: true, existing: false, persona: 'lid' }, P({ done: new Set(['akkoord', 'liedjes']) }), 'lid'), null);
  assert.equal(lineModel({ show: true, existing: false, persona: 'lid' }, P({ list: [] }), 'lid'), null, 'no chapter for this role: no line');
});

test('the line: a paused chapter is Verder; without a band two chapters', () => {
  const r = lineModel({ show: true, existing: false, persona: 'lid' }, P({ resume: { chapter: 'plannen', step: 2, shown: 3 } }), 'lid')!;
  assert.equal(r.sentence, 'tour.lineResumeSentence');
  assert.equal(r.resume?.shown, 3);
  assert.ok(!r.essentials);
  assert.deepEqual(lineModel({ show: true, existing: false, persona: 'noband' }, P(), 'geen')!.noband, ['zonder-band', 'avond']);
  assert.deepEqual(lineModel({ show: true, existing: false, persona: 'admin' }, P(), 'geen')!.noband, [], 'an admin without a band: the book');
});

test('every line sentence and the Hulp words are in the four languages', () => {
  const keys = [...Object.values(SENTENCE), 'tour.lineExisting', 'tour.lineResumeSentence', 'tour.lineGoOn', 'tour.lineEssentials', 'tour.lineHide', 'tour.lineHidden', 'tour.helpLink',
    'menu.help', 'menu.helpHint', 'hulp.title', 'hulp.places', 'hulp.search', 'hulp.go', 'hulp.pRepetitie', 'hulp.pOptreden', 'hulp.pAvond'];
  for (const l of ['nl', 'en', 'de', 'fr']) { const c = cat(l); for (const k of keys) assert.ok(c[k], `${l}: ${k}`) }
  assert.equal(nl['tour.lineHidden'], 'De rondleiding staat altijd bij Hulp, achter je avatar.');
});
