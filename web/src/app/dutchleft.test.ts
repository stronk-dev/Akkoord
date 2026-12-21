import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { scan, areaOf, sources, changes, remainder } from '../../../test/dutchleft.mjs';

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
