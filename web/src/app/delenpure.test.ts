import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { useLanguage, type Dict } from './i18n.ts';
import { dateLine, setLine, listLine, takeLine, shareText, shortDay, clockTime, roundText, roundResult, personalText, plainText, voteLine, againText, inviteLine } from './delenpure.ts';

const cat = (l: string): Dict => JSON.parse(readFileSync(new URL(`../../i18n/${l}.json`, import.meta.url), 'utf8'));
const LOC = { nl: 'nl-NL', en: 'en-GB', de: 'de-DE', fr: 'fr-FR' } as const;

test('a rehearsal ask reads as one line for the group chat: kind, weekday and day, time, place, Kun je?', () => {
  useLanguage('nl', null);
  const line = dateLine({ kind: 'repetitie', day: '2026-12-24', part: 'avond', start: '19:30', place: 'Oefenhok Noord', state: 'voorstel' }, '2026-12-20', 'nl-NL');
  assert.equal(line, 'Repetitie do 24 dec · 19:30 · Oefenhok Noord · Kun je?');
  assert.ok(!/\d{4}-\d{2}-\d{2}/.test(line), 'never an ISO date');
});

test('a confirmed date asks Kom je?, a past one asks nothing, a called-off one says so', () => {
  useLanguage('nl', null);
  const e = { kind: 'optreden', day: '2027-01-16', part: 'avond', start: '20:30', place: 'De Kroeg', state: 'bevestigd' };
  assert.match(dateLine(e, '2027-01-01', 'nl-NL'), /^Optreden za 16 jan · 20:30 · De Kroeg · Kom je\?$/);
  assert.equal(dateLine(e, '2027-01-17', 'nl-NL'), 'Optreden za 16 jan · 20:30 · De Kroeg');
  assert.match(dateLine({ ...e, state: 'geschrapt' }, '2027-01-01', 'nl-NL'), /gaat niet door$/);
  assert.match(dateLine({ ...e, start: undefined }, '2027-01-01', 'nl-NL'), /· avond ·/);
});

test('the line follows the sharer\'s language with the day and time in its locale', () => {
  for (const l of ['en', 'de', 'fr'] as const) {
    const c = cat(l);
    useLanguage(l, c);
    const line = dateLine({ kind: 'repetitie', day: '2026-12-24', part: 'avond', start: '19:30', place: 'Oefenhok Noord', state: 'optie' }, '2026-12-20', LOC[l]);
    assert.ok(line.startsWith(c['agenda.rehearsal'] + ' '), line);
    assert.ok(line.includes(shortDay('2026-12-24', LOC[l])) && line.includes(clockTime('19:30', LOC[l])), line);
    assert.ok(line.endsWith(c['delen.canYou']), line);
  }
  useLanguage('nl', null);
});

test('a set, a werklijst and a take: titles, days and counts, never song text', () => {
  useLanguage('nl', null);
  assert.equal(setLine({ name: 'Winterset', date: '2027-01-16', place: 'De Kroeg', songs: 12, minutes: 48 }, 'nl-NL'), 'Setlijst Winterset · za 16 jan · De Kroeg · 12 liedjes, 48 min');
  assert.equal(setLine({ name: 'Oefenset', songs: 1 }, 'nl-NL'), 'Setlijst Oefenset · 1 liedje');
  assert.equal(listLine({ name: 'Lars', songs: 8, day: '2027-01-16', place: 'De Kroeg' }, 'nl-NL'), 'Werklijst voor Lars · 8 liedjes · voor za 16 jan, De Kroeg');
  assert.equal(listLine({ songs: 3 }, 'nl-NL'), 'Werklijst · 3 liedjes');
  assert.equal(takeLine({ title: 'Kadelicht', day: '2027-01-14' }, 'nl-NL'), 'Take Kadelicht · do 14 jan · Luister even');
  assert.equal(shareText('Werklijst · 3 liedjes', 'https://akkoord.voorbeeld/b/band/oefenen'), 'Werklijst · 3 liedjes → https://akkoord.voorbeeld/b/band/oefenen');
});

const ROUND = { title: 'Repetitie januari', deadline: '2026-12-27', options: [
  { day: '2027-01-10', part: 'middag', letter: 'A' }, { day: '2027-01-11', part: 'avond', letter: 'B' }, { day: '2027-01-16', part: 'avond', letter: 'C' }, { day: '2027-01-24', part: 'middag', letter: 'D' }] };

test('Datum prikken: the round text for the group app, golden in Dutch', () => {
  useLanguage('nl', null);
  assert.equal(roundText(ROUND, 'https://akkoord.example/prik/abc', 'nl-NL'), [
    'Repetitie januari, welke dagen kun je?',
    'A zo 10 jan middag',
    'B ma 11 jan avond',
    'C za 16 jan avond',
    'D zo 24 jan middag',
    'Graag vóór zo 27 dec. Geen antwoord telt niet mee.',
    'Invullen kan ook hier → https://akkoord.example/prik/abc'].join('\n'));
  assert.equal(roundResult(ROUND.options[0], 5, 6, 'nl-NL'), 'Het wordt zo 10 jan, middag. 5 van 6 kunnen.');
});

test('Datum prikken: the round text in en, de and fr carries the letters, the silence line and the link, never an ISO date', () => {
  for (const l of ['en', 'de', 'fr'] as const) {
    const c = cat(l);
    useLanguage(l, c);
    const text = roundText(ROUND, 'https://akkoord.example/prik/abc', LOC[l]);
    const lines = text.split('\n');
    assert.equal(lines.length, 7, text);
    assert.ok(lines[1].startsWith('A ' + shortDay('2027-01-10', LOC[l])), text);
    assert.ok(lines[5].endsWith(c['prik.silence']), text);
    assert.ok(lines[6].endsWith('→ https://akkoord.example/prik/abc'), text);
    assert.ok(!/\d{4}-\d{2}-\d{2}/.test(text), text);
  }
  useLanguage('nl', null);
});

test('Datum prikken: a personal link names the member; only text has no link and asks for the letters', () => {
  useLanguage('nl', null);
  const two = { ...ROUND, options: ROUND.options.slice(0, 2) };
  assert.equal(personalText(two, 'Noor', 'https://akkoord.example/prik/xyz', 'nl-NL'), [
    'Hey Noor, kun je op deze dagen? (Repetitie januari)', 'A zo 10 jan middag', 'B ma 11 jan avond',
    'Graag vóór zo 27 dec.', 'Vul het hier in → https://akkoord.example/prik/xyz'].join('\n'));
  const plain = plainText(two, '', 'nl-NL');
  assert.equal(plain, ['Hey, wie kan er op deze dagen? (Repetitie januari)', 'A zo 10 jan middag', 'B ma 11 jan avond',
    'Graag vóór zo 27 dec. Geen antwoord telt niet mee.', 'Antwoord gewoon hier met de letters, bijvoorbeeld ‘A en C’.'].join('\n'));
  assert.ok(!/https?:/.test(plain), 'only text carries no link');
  assert.ok(plainText(two, 'Pim', 'nl-NL').startsWith('Hey Pim, kun je op deze dagen?'));
  // The silence line is for the group; a message to one person reads cold with it (S43).
  assert.ok(!plainText(two, 'Pim', 'nl-NL').includes('Geen antwoord telt niet mee.'));
});

test('Datum prikken without a deadline: no Graag vóór line; the group text keeps the silence line, the personal one has neither', () => {
  useLanguage('nl', null);
  const open = { ...ROUND, deadline: '', options: ROUND.options.slice(0, 2) };
  assert.equal(roundText(open, 'https://akkoord.example/prik/abc', 'nl-NL'), ['Repetitie januari, welke dagen kun je?', 'A zo 10 jan middag', 'B ma 11 jan avond',
    'Geen antwoord telt niet mee.', 'Invullen kan ook hier → https://akkoord.example/prik/abc'].join('\n'));
  assert.equal(personalText(open, 'Noor', 'https://akkoord.example/prik/xyz', 'nl-NL'), ['Hey Noor, kun je op deze dagen? (Repetitie januari)', 'A zo 10 jan middag', 'B ma 11 jan avond',
    'Vul het hier in → https://akkoord.example/prik/xyz'].join('\n'));
  assert.equal(plainText(open, '', 'nl-NL'), ['Hey, wie kan er op deze dagen? (Repetitie januari)', 'A zo 10 jan middag', 'B ma 11 jan avond',
    'Geen antwoord telt niet mee.', 'Antwoord gewoon hier met de letters, bijvoorbeeld ‘A en C’.'].join('\n'));
});

test('G22: an open song proposal reads as a question with its vote link, in every language', () => {
  useLanguage('nl', null);
  assert.equal(voteLine({ kind: 'add', title: 'Kadelicht', artist: 'De Golven' }), 'Kadelicht (De Golven) erbij? Stem hier');
  assert.equal(voteLine({ kind: 'add', title: 'Kadelicht' }), 'Kadelicht erbij? Stem hier');
  assert.equal(voteLine({ kind: 'drop', title: 'Kadelicht', artist: 'De Golven' }), 'Kadelicht eruit? Stem hier');
  for (const l of ['en', 'de', 'fr'] as const) {
    useLanguage(l, cat(l));
    for (const k of ['add', 'drop']) {
      const line = voteLine({ kind: k, title: 'Kadelicht', artist: 'De Golven' });
      assert.ok(line.includes('Kadelicht') && !/\{|erbij|eruit|Stem hier/.test(line), `${l} ${k}: ${line}`);
    }
  }
});

// Opnieuw delen (G19): the re-paste names who is still missing (first names
// only, nothing else about them) and lists only the dates still shared, with
// their own letters; nobody missing hides that line. Never sent by Akkoord.
test('Opnieuw delen: the re-paste, golden in Dutch, names who is missing and the open dates with their letters', () => {
  useLanguage('nl', null);
  const left = { ...ROUND, options: [ROUND.options[0], ROUND.options[3]] };
  assert.equal(againText(left, ['Noor', 'Finn'], 'https://akkoord.example/prik/abc', 'nl-NL'), [
    'Nog 2 te gaan: Noor, Finn.',
    'Open: A zo 10 jan middag, D zo 24 jan middag.',
    'Vóór zo 27 dec → https://akkoord.example/prik/abc'].join('\n'));
  assert.equal(againText(left, ['Noor'], 'https://akkoord.example/prik/abc', 'nl-NL').split('\n')[0], 'Nog 1 te gaan: Noor.');
});

test('Opnieuw delen: nobody missing hides the line; without a deadline the link line asks to fill in', () => {
  useLanguage('nl', null);
  const left = { ...ROUND, deadline: '', options: [ROUND.options[1]] };
  assert.equal(againText(left, [], 'https://akkoord.example/prik/abc', 'nl-NL'), [
    'Open: B ma 11 jan avond.',
    'Invullen kan ook hier → https://akkoord.example/prik/abc'].join('\n'));
});

test('Opnieuw delen in en, de and fr: the names, the letters and the link, never an ISO date', () => {
  for (const l of ['en', 'de', 'fr'] as const) {
    const c = cat(l);
    useLanguage(l, c);
    const text = againText({ ...ROUND, options: [ROUND.options[0], ROUND.options[2]] }, ['Noor', 'Finn'], 'https://akkoord.example/prik/abc', LOC[l]);
    const lines = text.split('\n');
    assert.equal(lines.length, 3, text);
    assert.ok(lines[0].includes('Noor, Finn') && lines[0].includes('2'), text);
    assert.ok(lines[1].includes('A ' + shortDay('2027-01-10', LOC[l])) && lines[1].includes('C ' + shortDay('2027-01-16', LOC[l])), text);
    assert.ok(lines[2].includes(shortDay('2026-12-27', LOC[l])) && lines[2].endsWith('→ https://akkoord.example/prik/abc'), text);
    assert.ok(!/\d{4}-\d{2}-\d{2}/.test(text), text);
  }
  useLanguage('nl', null);
});

test('the invite reads as one line: the band and what to do; a personal link greets its person (A2 FT-3)', () => {
  useLanguage('nl', null);
  assert.equal(shareText(inviteLine('De Wolven'), 'https://x/i/abc'), 'Je bent uitgenodigd voor De Wolven in Akkoord. Tik op de link en vul je naam in → https://x/i/abc');
  assert.equal(inviteLine('De Wolven', 'Lotte'), 'Lotte, dit is je eigen uitnodiging voor De Wolven in Akkoord. Tik op de link en doe mee');
  for (const l of ['en', 'de', 'fr'] as const) {
    useLanguage(l, cat(l));
    assert.ok(inviteLine('De Wolven').includes('De Wolven') && inviteLine('De Wolven', 'Lotte').startsWith('Lotte'), l);
  }
  useLanguage('nl', null);
});
