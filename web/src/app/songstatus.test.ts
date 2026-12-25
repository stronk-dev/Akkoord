import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { useLanguage } from './i18n.ts';
import { statusLine, statusExtras, autoHint, whyWords, isManual } from './songstatus.ts';

const name = (s: string) => ({ klaar: 'Klaar', oefenen: 'Instuderen', uitzoeken: 'Uitzoeken' }[s] ?? s);

test('a derived status says the fact it comes from, with a locale date', () => {
  assert.equal(statusLine({ kind: 'gig', day: '2026-10-10' }), 'Vanzelf: gespeeld op za 10 okt');
  assert.equal(statusLine({ kind: 'set', day: '2026-12-30' }), 'Vanzelf: op de set van wo 30 dec');
  // M23: a date without a set reads its rehearsal programme.
  assert.equal(statusLine({ kind: 'programma', day: '2026-12-30' }), 'Vanzelf: op het programma van wo 30 dec');
  assert.equal(statusLine({ kind: 'none' }), 'Vanzelf: nog op geen set of programma en niet gespeeld');
  assert.equal(statusLine(undefined), '');
});

test('a manual status shows as manual, with who and when, and the way back', () => {
  const f = { kind: 'manual' as const, by: 'Sanne', at: new Date('2026-12-03T12:00').getTime(), auto: 'klaar', from: 'gig' as const, from_day: '2026-10-10' };
  assert.ok(isManual(f));
  assert.equal(statusLine(f), 'Met de hand gezet door Sanne, 3 dec');
  assert.equal(autoHint(f, name), 'Wordt Klaar: gespeeld op za 10 okt');
  let ran = false;
  const x = statusExtras(f, name, () => { ran = true });
  assert.equal(x.length, 2);
  assert.equal(x[0].run, undefined, 'the source is a line to read');
  assert.equal(x[1].label, 'Weer vanzelf laten gaan');
  x[1].run!();
  assert.ok(ran);
  // Derived: only the line, no Automatisch.
  assert.equal(statusExtras({ kind: 'set', day: '2026-12-30' }, name, () => {}).length, 1);
  // Suggestie and Niet meer carry no source.
  assert.deepEqual(statusExtras(undefined, name, () => {}), []);
});

test('the words exist in every language', () => {
  for (const lang of ['en', 'de', 'fr'] as const) {
    const cat = JSON.parse(readFileSync(new URL(`../../i18n/${lang}.json`, import.meta.url), 'utf8'));
    try {
      useLanguage(lang, cat);
      assert.notEqual(whyWords('none'), 'nog op geen set of programma en niet gespeeld', lang);
      assert.ok(!/\{|\}/.test(statusLine({ kind: 'gig', day: '2026-10-10' })), lang);
    } finally { useLanguage('nl', null) }
  }
});
