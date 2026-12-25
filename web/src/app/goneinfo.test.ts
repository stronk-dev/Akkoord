import { test } from 'node:test';
import assert from 'node:assert/strict';
import { goneCopy, goneLine, isGone, bareObject, type GoneKind } from './goneinfo.ts';

const OBJECTS: GoneKind[] = ['song', 'setlist', 'event', 'rehearsal', 'session', 'recording', 'conv', 'space'];

test('every object kind names what was asked, gives one reason and its list', () => {
  for (const k of OBJECTS) {
    const c = goneCopy(k);
    assert.match(c.title, /kun je niet openen$/, k);
    assert.match(c.line, /bestaat niet \(meer\), of je hebt er geen toegang toe\./, k);
    assert.match(c.back, /^(\/[a-z]+)+$/, k);
    assert.match(c.backLabel, /^Naar /, k);
  }
  assert.equal(goneCopy('setlist').back, '/setlijsten');
  assert.equal(goneCopy('song').back, '/liedjes');
  assert.equal(goneCopy('rehearsal').back, '/planner');
});

test('gone, never existed and not for you read the same (no leak)', () => {
  // The copy depends only on the kind: there is no second variant to pick.
  assert.equal(goneCopy.length, 1);
  assert.equal(goneLine('recording'), 'Deze opname bestaat niet (meer), of je hebt er geen toegang toe.');
  assert.ok(!/privé opname|is verwijderd door|bestaat wel/.test(OBJECTS.map(k => goneCopy(k).line).join(' ')));
});

test('an unknown address is a page that does not exist, back to Vandaag', () => {
  const c = goneCopy('page');
  assert.equal(c.title, 'Deze pagina bestaat niet');
  assert.equal(c.back, '/vandaag');
});

test('isGone: 404, 403 and 410, never offline or a server error', () => {
  for (const s of [404, 403, 410]) assert.ok(isGone(s));
  for (const s of [0, 200, 400, 500, 502]) assert.ok(!isGone(s));
});

test('bare links: every object route maps to a kind the server resolves', () => {
  assert.deepEqual(bareObject('/liedjes/12'), { kind: 'song', id: 12 });
  assert.deepEqual(bareObject('/songs/12'), { kind: 'song', id: 12 });
  assert.deepEqual(bareObject('/setlijsten/4'), { kind: 'setlist', id: 4 });
  assert.deepEqual(bareObject('/repetitie/7'), { kind: 'event', id: 7 });
  assert.deepEqual(bareObject('/opnames/liedje/12'), { kind: 'song', id: 12 });
  assert.deepEqual(bareObject('/opnames/liedje/12/', '?take=3:4'), { kind: 'song', id: 12 });
  assert.deepEqual(bareObject('/opnames/31'), { kind: 'recording', id: 31 });
  assert.deepEqual(bareObject('/opnames/31/bewerken'), { kind: 'recording', id: 31 });
  assert.deepEqual(bareObject('/opnames/sessie/5'), { kind: 'batch', id: 5 });
  assert.deepEqual(bareObject('/opnames/sessie/n2027-01-10_avond_9'), { kind: 'event', id: 9 });
  assert.deepEqual(bareObject('/opnames/album/n2027-01-10__9'), { kind: 'event', id: 9 });
  assert.deepEqual(bareObject('/overleg/22'), { kind: 'conv', id: 22 });
  assert.deepEqual(bareObject('/overleg/ruimte/3'), { kind: 'space', id: 3 });
  assert.deepEqual(bareObject('/planner', '?event=8'), { kind: 'event', id: 8 });
  assert.deepEqual(bareObject('/planner/2027-01', '?event=8&dag=2027-01-10'), { kind: 'event', id: 8 });
  assert.deepEqual(bareObject('/overleg/onderwerpen', '?onderwerp=6'), { kind: 'conv', id: 6 });
});

test('bare links that name no object, or a session without an event, map to nothing', () => {
  for (const p of ['/liedjes', '/vandaag', '/opnames', '/opnames/sessie/n2027-01-10_avond_0', '/overleg/kanalen', '/scene/12', '/liedjes12', '/planner'])
    assert.equal(bareObject(p), null, p);
  assert.equal(bareObject('/planner', '?event=x'), null);
});
