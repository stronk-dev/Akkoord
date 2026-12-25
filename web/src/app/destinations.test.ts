// Notice landings moved to the server (store/noticepath.go, noticepath_test.go):
// one table for the bell, push, mail and search.
import test from 'node:test';
import assert from 'node:assert/strict';
import { agendaAnswerPath, nextAgendaAsk, commitmentPath, bandDatePath, holdsYou } from './destinations.ts';

test('personal commitments do not take a guest to a private planner', () => {
  const e = {id:42,day:'2027-12-01',part:'avond',kind:'jam',band:'Jazz',slug:'jazz'};
  assert.equal(commitmentPath(e), '/b/jazz/afspraak/42');
  assert.equal(commitmentPath({...e, tier:'aanhang'}), '/b/jazz/agenda?event=42&dag=2027-12-01');
  assert.equal(commitmentPath({...e, source:'scene'}), '/scene/42');
  assert.equal(commitmentPath({...e, source:'invaller',request:9}), '/scene?vraag=9');
});

test('every tile opens a band date by one rule (A1 #11): its page, or for aanhang that gig on the Agenda', () => {
  const g = {id:7,day:'2027-12-04',slug:'de-wolven'};
  assert.equal(bandDatePath(g), '/b/de-wolven/afspraak/7');
  assert.equal(bandDatePath({...g, tier:'aanhang'}), commitmentPath({...g, part:'avond', kind:'optreden', band:'De Wolven', tier:'aanhang'}));
  assert.equal(bandDatePath({...g, tier:'aanhang'}), '/b/de-wolven/agenda?event=7&dag=2027-12-04');
});


test('personal answers keep the band, exact event and day part, then wrap to earlier questions', () => {
  const a = { slug:'trio', band:'Trio', id:41, day:'2027-01-31', part:'middag', start:'14:00', kind:'repetitie' };
  const b = { ...a, id:42, part:'avond', start:'20:00' };
  const c = { ...b, id:43, slug:'jazz', band:'Jazz' };
  const d = { ...a, id:44, day:'2027-02-01' };
  assert.equal(agendaAnswerPath(c), '/b/jazz/planner/2027-01?event=43&antwoord=avond&van=mijnagenda');
  assert.equal(nextAgendaAsk([a, b, c, d], a), b);
  assert.equal(nextAgendaAsk([a, c, d], b), c);
  assert.equal(nextAgendaAsk([a, d], c), d);
  assert.equal(nextAgendaAsk([a], d), a);
  assert.equal(nextAgendaAsk([{ ...a, id: 45 }], a), undefined);
});

test('Ik → Agenda: only a date that asks you, a Scene evening or a picked request holds you (G26 Q4)', () => {
  assert.equal(holdsYou({ asked: true }), true);
  assert.equal(holdsYou({}), false); // a coached band's rehearsal, a gig you are not booked for
  assert.equal(holdsYou({ source: 'scene' }), true);
  assert.equal(holdsYou({ source: 'invaller' }), true);
});
