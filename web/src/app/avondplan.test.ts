import test from 'node:test';
import assert from 'node:assert/strict';
import { schedule, bandWish } from './avondplan.ts';
import type { EveningCard } from './afspraken.ts';
import { readFileSync } from 'node:fs';
import { useLanguage, tn } from './i18n.ts';

test('the run sheet includes active sets and production in overnight order, without private fields', () => {
  const c = {start:'20:00', end:'01:00', lines:[
    {label:'Laat', party:'band',set_start:'00:30',set_end:'01:00',confirmed_at:1,fee:25},
    {label:'Opbouw',party:'productie',set_start:'18:00',included:'Piano'},
    {label:'Vervallen',party:'band',cancelled_at:1}, {label:'Volgt',party:'band'},
    {label:'Vroeg',party:'band',set_start:'21:00'}, {label:'Organisator',party:'organisator'},
  ]} as EveningCard;
  const rows=schedule(c);
  assert.deepEqual(rows.map(r => r.label), ['Opbouw','Vroeg','Laat','Volgt']);
  assert.equal(rows[2].time, '00:30–01:00');
  assert.equal(rows[2].confirmed,true);
  assert.equal(rows[3].time,'Tijd volgt');
  assert.equal('fee' in rows[2],false);
  assert.equal(c.lines.length,6);
});

test('only a band wish prefills the form, never a generic referral', () => {
  assert.equal(bandWish('?via=uitagenda'), '');
  assert.equal(bandWish('?via=A&band=A%26B%0AClub'), 'A&B Club');
});

test('a set without a time and a reopened agreement read in the chosen language (W63)', () => {
  const en = JSON.parse(readFileSync(new URL('../../i18n/en.json', import.meta.url), 'utf8'));
  useLanguage('en', en);
  try {
    const rows = schedule({ start: '20:00', end: '23:00', lines: [{ label: 'Volgt', party: 'band' }] } as EveningCard);
    assert.equal(rows[0].time, 'Time to be confirmed');
    assert.match(tn('uiAgenda.reopened', 1), /^Was settled\. .*only the changed line needs confirming again\.$/);
    assert.match(tn('uiAgenda.reopened', 3), /only the 3 changed lines need/);
    assert.equal(tn('songs.sourcesUnit', 1) + ' / ' + tn('songs.sourcesUnit', 2), 'recording / recordings');
  } finally { useLanguage('nl', null) }
});
