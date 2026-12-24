import { test } from 'node:test';
import assert from 'node:assert/strict';
import { byChoice, state, decisionLabel, applyLabel, anchors, filterThreads, cleanLink, turnout, tally, shortWhen, activity, fromShare, type Thread } from './threads.ts';

const th = (p: Partial<Thread>): Thread => ({ id: 1, kind: 'topic', title: 'x', created_by: 1, creator: 'A', created_at: 0, last_at: 0, messages: 0, unread: 0, ...p });

test('votes grouped per choice', () => {
  const g = byChoice([{ member: 1, name: 'Anna', choice: 'ja' }, { member: 2, name: 'Bas', choice: 'neutraal' }, { member: 3, name: 'Cor', choice: 'ja' }]);
  assert.deepEqual(g.ja.map(v => v.name), ['Anna', 'Cor']);
  assert.deepEqual(g.nee, []);
  assert.deepEqual(g.neutraal.map(v => v.name), ['Bas']);
  assert.deepEqual(byChoice(), { ja: [], nee: [], neutraal: [] });
});

test('proposal state and what applying does', () => {
  assert.equal(state(th({})), null);
  assert.equal(applyLabel(th({})), null);
  const add = th({ kind: 'add', result: 'open', votes: [], members: 3 });
  assert.equal(state(add), 'open');
  assert.equal(applyLabel(add), null);
  assert.equal(turnout({ ...add, votes: [{ member: 1, name: 'A', choice: 'ja' }] }), '1 van 3 gestemd');
  assert.equal(state({ ...add, result: 'verworpen' }), 'rejected');
  assert.equal(applyLabel({ ...add, result: 'verworpen' }), null);
  assert.equal(applyLabel({ ...add, result: 'aangenomen' }), 'Liedje aanmaken');
  assert.equal(applyLabel({ ...add, result: 'aangenomen', song: 4 }), 'Naar Uitzoeken');
  assert.equal(applyLabel(th({ kind: 'drop', song: 4, result: 'aangenomen' })), 'Naar Niet meer');
  // Closed: applied or not, never applicable again.
  assert.equal(state({ ...add, result: 'aangenomen', closed_at: 5, outcome: 'applied' }), 'applied');
  assert.equal(state({ ...add, result: 'aangenomen', closed_at: 5, outcome: 'closed' }), 'closed');
  assert.equal(applyLabel({ ...add, result: 'aangenomen', closed_at: 5, outcome: 'closed' }), null);
});

test('anchors become links', () => {
  const t = th({ song: 3, song_title: 'Zon', section: 'Brug', setlist: 2, setlist_name: 'Zaterdag', event: 9, event_day: '2026-12-20' });
  assert.deepEqual(anchors(t).map(a => [a.kind, a.label, a.href]), [
    ['song', 'Zon', '/liedjes/3'], ['section', 'Brug', '/liedjes/3?sectie=Brug'], ['setlist', 'Zaterdag', '/setlijsten/2'], ['event', 'Repetitie 20 dec', '/afspraak/9']]);
  assert.deepEqual(anchors(t, false).map(a => a.kind), ['section', 'setlist', 'event']);
  assert.deepEqual(anchors(th({})), []);
  // The song chip names the version (W70), and keeps a deleted one's name (W69).
  const v = anchors(th({ song: 3, song_title: 'Zon', version: 6, version_name: 'Akoestisch' }))[0];
  assert.deepEqual([v.label, v.version, v.gone, v.href], ['Zon', 'Akoestisch', undefined, '/liedjes/3?versie=6']);
  const g = anchors(th({ song: 3, song_title: 'Zon', version_name: 'Akoestisch', version_gone: true }))[0];
  assert.deepEqual([g.version, g.gone, g.href], ['Akoestisch', true, '/liedjes/3']);
});

test('list filters', () => {
  const ts = [th({ id: 1, unread: 2 }), th({ id: 2, kind: 'add', closed_at: 3 }), th({ id: 3, kind: 'drop' }), th({ id: 4 })];
  assert.deepEqual(filterThreads(ts, '').map(t => t.id), [1, 2, 3, 4]);
  assert.deepEqual(filterThreads(ts, 'ongelezen').map(t => t.id), [1]);
  assert.deepEqual(filterThreads(ts, 'voorstellen').map(t => t.id), [3, 2]); // open ones first
});

test('links: http(s) only', () => {
  assert.equal(cleanLink('  '), '');
  assert.equal(cleanLink(' https://example.com/x '), 'https://example.com/x');
  assert.equal(cleanLink('javascript:alert(1)'), null);
  assert.equal(cleanLink('geen link'), null);
});

test('a discussion about a gig or a rehearsal opens that appointment\'s page', () => {
  const event = {event:8,event_day:'2027-01-03'};
  assert.equal(anchors(th({...event,event_kind:'optreden'}))[0].href,'/afspraak/8');
  assert.equal(anchors(th(event))[0].href,'/afspraak/8');
});

test('a consent proposal is not a majority vote and remains in the proposal filter',()=>{
  const t=th({song:3,decision:{state:'pending',muted:false,target:{song:3},deadline:100,names:{},after:{key:'',label:'Zang',instrument:'zang',players:[],state:'open'}},votes:[{member:1,name:'Pim',choice:'nee'}]});
  assert.equal(state(t),'open');
  assert.equal(applyLabel(t),null);
  assert.equal(decisionLabel(t,99),'Bezwaar · in overleg');
  assert.equal(decisionLabel(t,100),'Wacht op de uitslag');
  const done=th({...t,closed_at:100,decision:{...t.decision!,state:'blocked'}});
  assert.equal(decisionLabel(done,101),'Gestopt na bezwaar');
  assert.equal(decisionLabel({...done,decision:{...done.decision!,method:'reject'}},101),'Afgewezen');
  assert.deepEqual(filterThreads([done,th({}),t],'voorstellen'),[t,done]);
  const changed=th({...done,decision:{...done.decision!,state:'applied',change:{kind:'key',before:'C',after:'Bb'}}});
  assert.equal(decisionLabel(changed),'Voorstel toegepast');
  assert.equal(decisionLabel({...done,decision:{...done.decision!,state:'applied'}}),'Bezetting bijgewerkt');
});

test('tally: words and counts per choice, plus who has not voted on an open proposal', () => {
  const t = th({ kind: 'add', members: 4, votes: [{ member: 1, name: 'Anna', choice: 'ja' }, { member: 2, name: 'Bas', choice: 'ja' }, { member: 3, name: 'Cor', choice: 'nee' }] });
  assert.deepEqual(tally(t).map(p => [p.key, p.n]), [['ja', 2], ['nee', 1], ['neutraal', 0], ['nog', 1]]);
  assert.deepEqual(tally({ ...t, closed_at: 5 }).map(p => p.key), ['ja', 'nee', 'neutraal']);
  assert.deepEqual(tally(th({ kind: 'drop', members: 3, votes: [] })).map(p => [p.key, p.n]), [['ja', 0], ['nee', 0], ['neutraal', 0], ['nog', 3]]);
});

test('shortWhen: time today, gisteren, weekday, then a date', () => {
  const now = new Date(2026, 11, 19, 15, 0).getTime();
  assert.equal(shortWhen(0, now), '');
  assert.equal(shortWhen(now - 30_000, now), 'net');
  assert.match(shortWhen(new Date(2026, 11, 19, 9, 5).getTime(), now), /^09[:.]05$/);
  assert.equal(shortWhen(new Date(2026, 11, 18, 23, 0).getTime(), now), 'gisteren');
  assert.match(shortWhen(new Date(2026, 11, 14, 12, 0).getTime(), now), /^ma/);
  assert.match(shortWhen(new Date(2026, 10, 2, 12, 0).getTime(), now), /^2 nov/);
});

test('activity: words, never a count', () => {
  const now = 1_000_000_000_000;
  assert.equal(activity(undefined, now), 'Nog stil');
  assert.equal(activity(now - 36e5, now), 'Vandaag actief');
  assert.equal(activity(now - 30 * 36e5, now), 'Gisteren actief');
  assert.equal(activity(now - 4 * 864e5, now), 'Deze week actief');
  assert.equal(activity(now - 20 * 864e5, now), 'Deze maand actief');
  assert.equal(activity(now - 90 * 864e5, now), 'Al een tijd stil');
});

test('a link shared from another app fills the Voorstellen form', () => {
  assert.deepEqual(fromShare({ text: 'Vlinder by De Rups on Spotify https://open.spotify.com/track/abc' }),
    { title: 'Vlinder', artist: 'De Rups', link: 'https://open.spotify.com/track/abc' });
  assert.deepEqual(fromShare({ title: 'Maanlicht - De Sterren', url: 'https://youtu.be/xyz' }),
    { title: 'Maanlicht', artist: 'De Sterren', link: 'https://youtu.be/xyz' });
  assert.deepEqual(fromShare({ text: 'https://open.spotify.com/track/abc' }), { title: '', artist: '', link: 'https://open.spotify.com/track/abc' });
  assert.equal(fromShare({ url: 'javascript:alert(1)', text: 'Zon' }).link, '');
});
