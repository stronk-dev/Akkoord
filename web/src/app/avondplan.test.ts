import test from 'node:test';
import assert from 'node:assert/strict';
import { schedule, bandWish, prefillFields } from './avondplan.ts';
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

test('a band row on the run sheet carries what the band put there for the organiser: its page, stage plot and aanspreekpunt (W34)', () => {
  const c = {start:'20:00', end:'01:00', lines:[
    {id:7,label:'De Wolven',party:'band',set_start:'21:00',public_slug:'de-wolven',plot:true,contact:'Bram · 06 1234 5678'},
    {id:8,label:'Opbouw',party:'productie',set_start:'18:00',plot:true,contact:'x'},
    {id:9,label:'Stil',party:'band',set_start:'22:00'},
  ]} as EveningCard;
  const [prod, wolven, stil] = schedule(c);
  assert.deepEqual([wolven.line, wolven.slug, wolven.plot, wolven.contact], [7, 'de-wolven', true, 'Bram · 06 1234 5678']);
  assert.deepEqual([prod.slug, prod.plot, prod.contact], ['', false, ''], 'production rows never carry a band page, plot or contact');
  assert.deepEqual([stil.slug, stil.plot, stil.contact], ['', false, '']);
});

test('Nieuwe aanvraag fills the form from the last request but never its date or wishes (W34)', () => {
  const f = prefillFields({ kind:'feest', start:'21:00', end:'02:00', has_place:false, place:'De Hooiberg', town:'Zwolle', region:'ov', indoor:false, guests:80,
    present:['pa','podium'], style:'rock', bands:3, for_fun:true, budget:0, name:'Ilse', org:'Vereniging', phone:'06 1111 2222', day:'2027-01-01', wishes:'Queen' } as never);
  const m = new Map(f);
  assert.equal(m.get('town'), 'Zwolle');
  assert.equal(m.get('has_place'), '0');
  assert.equal(m.get('indoor'), false);
  assert.deepEqual(m.get('present'), ['pa','podium']);
  assert.equal(m.get('budget'), '');
  assert.equal(m.get('for_fun'), '1');
  assert.equal(m.has('day'), false);
  assert.equal(m.has('wishes'), false);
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
