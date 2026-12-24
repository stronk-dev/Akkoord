import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// One word per concept in Agenda, the afspraak page and Band (W41, 23 Dec):
// an Afspraak is one date; the card that a band and an organiser (or two bands)
// confirm is the Voorwaarden; what the members vote on is the Bandregels;
// Ik → Agenda is Mijn agenda; a rehearsal's list of points is its Programma;
// the room a band rents is the Oefenruimte (Ruimte is the space two bands
// share); Plek is a seat in the band only; what a helper does at a gig is a Klus.
// Search words are never shown and may keep the old term so a search lands.

const LANGS = ['nl', 'en', 'de', 'fr'] as const;
type Dict = Record<string, string>;
const cat = (l: string): Dict => JSON.parse(readFileSync(new URL(`../../i18n/${l}.json`, import.meta.url), 'utf8'));
const glossary = (l: string): Dict => JSON.parse(readFileSync(new URL(`../../i18n/glossary/${l}.json`, import.meta.url), 'utf8'));
const src = (f: string) => readFileSync(new URL(`./${f}.ts`, import.meta.url), 'utf8')
  .split('\n').filter(line => !/^\s*(?:\/\/|\/\*|\*)/.test(line)).join('\n');
const nl = cat('nl');

/** The catalogue keys a module shows (search words left out). */
function keysOf(files: string[]): string[] {
  const out = new Set<string>();
  for (const f of files) {
    const code = src(f);
    const search = new Set([...code.matchAll(/keywords\(\s*'([\w.]+)'/g)].map(m => m[1]));
    for (const [, key] of code.matchAll(/\b(?:uiText|uiAttribute|labelText|titleText|msg|tr|t|tn)\(\s*'([A-Za-z]\w*\.[\w.]+)'/g)) {
      if (search.has(key)) continue;
      for (const k of [key, key + '_one', key + '_other']) if (k in nl) out.add(k);
    }
  }
  return [...out];
}

/** Each module's messages, in Dutch, never use the old word ({placeholders} are names, not words). */
function noOldWord(files: string[], old: RegExp, min: number, extra: string[] = []) {
  const keys = [...new Set([...keysOf(files), ...extra])];
  const bad = keys.filter(k => old.test(nl[k].replace(/\{\w+\}/g, ''))).map(k => `${k}: ${nl[k]}`);
  assert.deepEqual(bad, []);
  assert.ok(keys.length >= min, `the check reads the modules' messages (${keys.length})`);
}

test('the organiser or double-bill card is the Voorwaarden, never "Afspraken"', () => {
  for (const k of ['booking.title', 'booking.forget', 'bill.card', 'firstday.agreements', 'uiAgenda.afsprakenVanDeAvond', 'bill.title', 'prog.cardH']) {
    assert.match(nl[k], /Voorwaarden/, k);
  }
  noOldWord(['afspraken', 'booking', 'doublebill'], /\b[Aa]fspraken\b|afsprakenkaart/, 40,
    ['booking.scope', 'booking.access', 'booking.stale', 'booking.askedBy', 'vraag.gigMade', 'vraag.cardLead', 'vraag.rond', 'door.agreement', 'rail.bemiddelingTip', 'uiAgenda.deAvondGaatNietDoor', 'uiScene.deAfsprakenZijnNietMeer', 'uiScene.deAfsprakenZijnIntussenGewijzigd', 'prog.cardH']);
  // The evening request's state and the mediator's list name the card's state the same way.
  for (const f of ['avond', 'bemiddeling']) assert.match(src(f), /afspraken: uiText\('bill\.card'\)|\['afspraken', uiText\('bill\.card'\)\]/, `${f}.ts names the card state Voorwaarden`);
});

test('what the members vote on is the Bandregels', () => {
  noOldWord(['lineup'], /\b[Aa]fspraken\b/, 60, ['small.agreeAlone', 'small.agreeBoth']);
  assert.match(nl['uiAgenda.afsprakenOverDeNaamOpnames'], /^Bandregels/);
  // Band → Leden's jump link to them says Bandregels, not Afspraken (the dates' search group).
  assert.match(src('band'), /href="\/band\/leden#afspraken">\$\{titleText\('bandset\.rules'\)\}/);
});

test('Ik → Agenda is Mijn agenda', () => {
  assert.equal(nl['agenda.mine'], 'Mijn agenda');
  assert.equal(nl['firstday.myCalendar'], 'Ik → Mijn agenda');
  for (const k of ['menu.ikHint', 'rail.ikTip', 'tour.akkoord3Text', 'tour.akkoord3TextDesk', 'uiBand.agendaVanAlJeBands']) assert.match(nl[k], /Mijn agenda/, k);
  assert.ok(!Object.values(nl).some(v => /Ik → Agenda/.test(v)), 'no message points to Ik → Agenda');
  const ik = src('ik');
  assert.match(ik, /agenda: \(\) => t\('agenda\.mine'\)/, 'the Ik tab title');
  assert.match(ik, /tab: 'agenda', href: '\/ik\/agenda', icon: 'calendar', name: t\('agenda\.mine'\)/, 'the Ik overview row');
  const shell = readFileSync(new URL('../../app.html', import.meta.url), 'utf8');
  assert.match(shell, /<a href="\/ik\/agenda" data-tab="agenda" data-i18n="agenda\.mine"><span data-ic="calendar"><\/span> Mijn agenda<\/a>/);
  // The band's planning tab stays Agenda.
  assert.equal(nl['rail.agenda'], 'Agenda');
  assert.equal(nl['rail.planner'], 'Agenda');
});

test('a rehearsal\'s points are its Programma: no "Repetitieplan" or "agendapunt" anywhere', () => {
  for (const k of ['runband.plan', 'firstday.programme']) assert.equal(nl[k], 'Programma', k);
  assert.match(nl['firstday.inProgress'], /^Programma/);
  const bad = Object.entries(nl).filter(([, v]) => /[Rr]epetitieplan|agendapunt/.test(v)).map(([k, v]) => `${k}: ${v}`);
  assert.deepEqual(bad, []);
  noOldWord(['rehearsallog'], /\bagenda\b/i, 10);
});

test('the room a band rents is the Oefenruimte, never a bare "ruimte"', () => {
  for (const k of ['venue.find', 'venue.change', 'uiAgenda.ruimteHeeft']) assert.match(nl[k], /^Oefenruimte/, k);
  noOldWord(['needs', 'needstext', 'venue'], /(?<!oefen)ruimte/i, 60, ['tour.plannen4Text', 'socialMsg.missing']);
  // No Dutch literal for the room either: the needs block names a shared rehearsal room through the catalogue.
  for (const f of ['needs', 'needstext', 'venue']) assert.doesNotMatch(src(f).replace(/uiText\('[\w.]+'/g, ''), /['`][^'`\n]*(?<!oefen)ruimte/i, `${f}.ts writes a Dutch room word`);
});

test('Plek is a seat in the band only: a venue is a locatie, a point on the list a plaats', () => {
  assert.equal(nl['prik.place'], 'Locatie');
  for (const k of ['delen.tip', 'booking.scope']) assert.match(nl[k], /locatie/, k);
  noOldWord(['prik', 'agendatools', 'crewseats'], /\b[Pp]lek(ken)?\b/, 40, ['delen.tip', 'booking.scope', 'crewSeat.wait']);
});

test('what a helper does at a gig is a Klus, never a "taak"', () => {
  for (const k of ['uiBand.taken', 'uiBand.takenBijDitOptreden', 'tour.optreden2Title']) assert.match(nl[k], /^Klussen/, k);
  assert.equal(nl['myCrew.title'], 'Mijn klussen');
  assert.equal(nl['myCrew.path'], 'Ik → Mijn klussen');
  const crew = Object.keys(nl).filter(k => /^(crewSeat|myCrew|pub\.crew|crewLink)\./.test(k));
  noOldWord(['crew', 'crewseats', 'programma'], /\b[Tt]aa?k(en)?\b/, 80,
    [...crew, 'login.crewNote', 'tour.optreden2Text', 'ov.assigned_one', 'ov.assigned_other', 'firstday.reroll', 'firstday.tasks', 'firstday.dropTasks', 'firstday.editGig', 'help.optreden.z2', 'onehome.crewNone',
      'uiOverleg.deAanmeldingenVoorEenTaak', 'uiOverleg.jeHelptMeeBijEen', 'uiOverleg.jeBentNietIngedeeldVoor', 'uiOverleg.deAfsprakenVoorJeTaak', 'uiOverleg.jeTaakBijEenOptreden', 'uiOverleg.jeTaakIsGewijzigd']);
  // The helper's link page and Vandaag's line are written on the server.
  const go = (f: string) => readFileSync(new URL(`../../../internal/server/${f}.go`, import.meta.url), 'utf8');
  assert.doesNotMatch(go('crewlink'), /return "Taak"/);
  assert.doesNotMatch(go('start'), /"Taak bij het optreden|Mijn taken/);
});

test('the glossary carries each decided word, and the screens use its translation', () => {
  const uses: Record<string, string[]> = {
    Voorwaarden: ['bill.card', 'booking.title', 'firstday.agreements'],
    Bandregels: ['bandset.rules'],
    'Mijn agenda': ['agenda.mine'],
    Oefenruimte: ['venue.find', 'daypanel.room'],
  };
  // No glossary term for Programma (the server program in Beheer shares the
  // Dutch word) or Klussen (an invaller's paid dates are klussen in Ik →
  // Invalwerk, translated as jobs): their screens are checked by key.
  const own: Record<string, Record<string, string>> = {
    'runband.plan': { en: 'Programme', de: 'Programm', fr: 'Programme' },
    'firstday.programme': { en: 'Programme', de: 'Programm', fr: 'Programme' },
    'uiBand.taken': { en: 'Tasks', de: 'Aufgaben', fr: 'Tâches' },
    'myCrew.title': { en: 'My tasks', de: 'Meine Aufgaben', fr: 'Mes tâches' },
  };
  for (const l of ['en', 'de', 'fr']) {
    const g = glossary(l), c = cat(l);
    for (const [k, by] of Object.entries(own)) assert.equal(c[k], by[l], `${l} ${k}`);
    assert.ok(!('Repetitieplan' in g), `${l}: the glossary names no Repetitieplan`);
    for (const [term, keys] of Object.entries(uses)) {
      assert.ok(g[term], `${l}: the glossary names ${term}`);
      for (const k of keys) assert.ok(c[k].toLowerCase().includes(g[term].toLowerCase()), `${l} ${k} uses ${g[term]}: ${c[k]}`);
    }
  }
});

test('the four languages keep the decided words\' meaning: no "appointments" for the card or the rules', () => {
  const keys = ['uiAgenda.afsprakenOverDeNaamOpnames', 'uiAgenda.nogGeenAfsprakenDieGelden', 'uiAgenda.deAvondGaatNietDoor', 'uiScene.deAfsprakenZijnNietMeer', 'uiScene.deAfsprakenZijnIntussenGewijzigd', 'uiOverleg.jeHelptMeeBijEen', 'uiOverleg.deAfsprakenVoorJeTaak'];
  const wrong: Record<string, RegExp> = { en: /appointment/i, de: /\bTermin/, fr: /rendez-vous|nomination/i };
  for (const l of ['en', 'de', 'fr'] as const) {
    const c = cat(l);
    for (const k of keys) assert.doesNotMatch(c[k], wrong[l], `${l} ${k}: ${c[k]}`);
  }
  for (const l of LANGS) assert.ok(cat(l)['bill.card']);
});
