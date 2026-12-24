import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { scan, areaOf, sources, changes, remainder, ALLOW, appFiles } from '../../../test/dutchleft.mjs';

test('Dutch source candidates include hints and controls once per line, excluding translation keys and shell fallbacks', () => {
  const found = scan(`// Geen commentaar
<button title="Liedje bewerken" aria-label="Liedje bewerken">Opslaan</button>
<input placeholder="Opname zoeken">
toast('Geen liedjes gevonden')
t('songs.bewerken')
notify('Please save your changes')`);
  assert.deepEqual(found.map(hit => [hit.line, hit.kind, hit.text]), [
    [2, 'attribute', 'Liedje bewerken'], [2, 'markup', 'Opslaan'],
    [3, 'attribute', 'Opname zoeken'], [4, 'literal', 'Geen liedjes gevonden'],
  ]);
  assert.deepEqual(scan('<button data-i18n="songs.save">Opslaan</button>', true), []);
  assert.equal(areaOf('web/src/app/planner.ts'), 'Agenda');
  assert.equal(areaOf('web/src/app/recstudio.ts'), 'Opnames');
  assert.equal(areaOf('web/src/app/songmeta.ts'), 'Liedjes');
});

test('a short Dutch toast or tip passed to a helper is a candidate, an element id or English word is not', () => {
  const found = scan(`actToast('Streep weg', [{ label: uiText('uiLiedjes.terugzetten') }], 4000);
\`<span>\${btn('hl', 'marker', 'Markeerstift')}</span>\`
toast('Verwijderd.')
el('Sheet').hidden = true; el('Seek').onclick = go
btn('ptr', 'pointer', PTR_TIP); toast('Saved.')`);
  assert.deepEqual(found.map(hit => [hit.line, hit.kind, hit.text]), [
    [1, 'argument', 'Streep weg'], [2, 'argument', 'Markeerstift'], [3, 'argument', 'Verwijderd.'],
  ]);
});

// W63: fragments around a count or a joined sentence slipped past the common
// words (de, uit, volgt) and the one-word filter.
test('a Dutch fragment joined around a count or a value is a candidate', () => {
  const found = scan(`\${c.waiting === 1 ? 'de gewijzigde regel vraagt' : 'de gewijzigde regels vragen'}
const label = n ? n + (n === 1 ? ' opname' : ' opnames') : '';
tip + (label ? ' uit ' + label : '')
.join('–') || 'Tijd volgt', start
vraag: 'Vraag via de bandpagina' }
const pad = 'de-DE', sep = ' · ', unit = ' bpm', key = ' en '.trim()`);
  assert.deepEqual(found.map(hit => hit.text), ['de gewijzigde regel vraagt', 'de gewijzigde regels vragen', 'opname', 'opnames', 'uit', 'Tijd volgt', 'Vraag via de bandpagina', 'en']);
});

// E74: the older Spotify words (a past participle, a sentence naming a
// website) and the sheet notes outside web/src/app slipped past the scan.
test('a Dutch result word or a sentence that names a website is a candidate, and the sheet notes are scanned', () => {
  const found = scan(`gekoppeld: ['Spotify gekoppeld.', 'sing'],
toast('Spotify ontkoppeld.', 4000);
note: 'De lijsten blijven staan. Dat doe je op spotify.com bij Apps.' });`);
  assert.deepEqual(found.map(hit => hit.text), ['Spotify gekoppeld.', 'Spotify ontkoppeld.', 'De lijsten blijven staan. Dat doe je op spotify.com bij Apps.']);
  assert.ok(appFiles().includes('web/src/song/reading.ts'));
});

test('search words, music terms and fixtures on the allowlist are not candidates', () => {
  assert.deepEqual(scan(`{ title: t('x'), words: 'de band laten rusten stoppen wekken pauze' }`), []);
  assert.ok(ALLOW.size > 0);
  for (const text of ALLOW) assert.deepEqual(scan(`toast('${text}')`), [], text);
});

test('one file cannot hide an increase elsewhere, including in a new file', () => {
  assert.deepEqual(changes({ Ik: { left: 3, changed: 1 } }, { Ik: { changed: 2, fresh: 2 } }), [
    { area: 'Ik', file: 'left', delta: -3 }, { area: 'Ik', file: 'changed', delta: 1 },
    { area: 'Ik', file: 'fresh', delta: 2 },
  ]);
});

test('a dynamic label still exposes its Dutch prefix before a name or count', () => {
  const hints = scan('`Speelt ${name} ${t("song.hint")}`\n`De server maakt ${n} takes`');
  assert.deepEqual(hints.filter(hit => hit.kind === 'template').map(hit => hit.text), ['Speelt', 'De server maakt']);
});

test('measure distinct untranslated labels, respecting legitimate shared spellings and translated sentences', () => {
  assert.deepEqual(remainder(['  Opslaan ', 'Opslaan', 'Je ne sais pas', 'Band', 'Tijdstip', 'Opname toevoegen'],
    { when: 'Tijdstip', group: 'Band' }, { what: 'Je ne sais pas', group: 'Band', when: 'Heure' }),
    ['Opname toevoegen', 'Opslaan', 'Tijdstip']);
});

test('Dutch source candidates do not increase in any app file', () => {
  const baseline = JSON.parse(readFileSync(new URL('../../../test/dutchleft.json', import.meta.url), 'utf8'));
  const { counts } = sources();
  const diff = changes(baseline, counts);
  for (const [area, files] of Object.entries(counts)) {
    const total = Object.values(files as Record<string, number>).reduce((sum, n) => sum + n, 0);
    console.log(`${area}: ${total} Dutch candidates in ${Object.keys(files as object).length} files`);
  }
  for (const { area, file, delta } of diff) if (delta < 0) console.log(`${area} ${file}: ${delta}, lower test/dutchleft.json`);
  assert.deepEqual(diff.filter(change => change.delta > 0), [], 'Review node test/dutchleft.mjs --list and use the catalogue for new copy.');
});
