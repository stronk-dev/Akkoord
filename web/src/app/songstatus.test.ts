import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { useLanguage } from './i18n.ts';
import { statusLine, statusExtras, autoHint, whyWords, isManual, ruleWords, KLAAR_AFTER } from './songstatus.ts';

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

test('Klaar after rehearsals says its count, the band rule, and a lid sets the number (M24)', () => {
  assert.equal(statusLine({ kind: 'rehearsals', day: '2026-11-17', count: 3, need: 3 }), 'Vanzelf: 3× gespeeld op repetities, laatst di 17 nov');
  assert.equal(ruleWords(3), 'Klaar zodra jullie hem op een optreden of op 3 repetities speelden, Instuderen zolang hij op een set of op het programma van een repetitie staat.');
  assert.match(ruleWords(0), /^Klaar zodra jullie hem op een optreden speelden,/);
  const f = { kind: 'set' as const, day: '2026-12-30', count: 1, need: 3 };
  assert.equal(statusExtras(f, name, () => {})[0].hint, ruleWords(3), 'the line says the band rule');
  assert.equal(statusExtras(f, name, () => {}).length, 1, 'no setting without a lid');
  let picked = -1;
  const x = statusExtras(f, name, () => {}, n => { picked = n });
  const set = x.find(e => e.action === 'klaar-after')!;
  assert.equal(set.label, 'Klaar na 3 repetities');
  assert.deepEqual(set.sub!.map(o => o.label), ['Na 2 repetities', 'Na 3 repetities', 'Na 4 repetities', 'Na 5 repetities', 'Alleen na een optreden']);
  assert.deepEqual(set.sub!.map(o => !!o.on), KLAAR_AFTER.map(n => n === 3));
  set.sub![4].run!();
  assert.equal(picked, 0);
  assert.equal(statusExtras({ ...f, need: 0 }, name, () => {}, () => {}).find(e => e.action === 'klaar-after')!.label, 'Klaar alleen na een optreden');
  // A manual status says what Automatisch would give, with the rehearsal count.
  assert.equal(autoHint({ kind: 'manual', auto: 'klaar', from: 'rehearsals', from_day: '2026-11-17', count: 4, need: 3 }, name), 'Wordt Klaar: 4× gespeeld op repetities, laatst di 17 nov');
});

test('the words exist in every language', () => {
  for (const lang of ['en', 'de', 'fr'] as const) {
    const cat = JSON.parse(readFileSync(new URL(`../../i18n/${lang}.json`, import.meta.url), 'utf8'));
    try {
      useLanguage(lang, cat);
      assert.notEqual(whyWords('none'), 'nog op geen set of programma en niet gespeeld', lang);
      assert.ok(!/\{|\}/.test(statusLine({ kind: 'gig', day: '2026-10-10' })), lang);
      assert.ok(!/\{|\}/.test(statusLine({ kind: 'rehearsals', day: '2026-11-17', count: 3 }) + ruleWords(3)), lang);
    } finally { useLanguage('nl', null) }
  }
});
