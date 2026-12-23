import test from 'node:test';
import assert from 'node:assert/strict';
import { agendaAnswerPath, nextAgendaAsk, commitmentPath, noticePath, opsPath, holdsYou } from './destinations.ts';

test('pick the exact destination before switching bands', () => {
  assert.equal(noticePath({kind:'scene-aanhang',follow_band:5}), '/scene/luisteren');
  assert.equal(noticePath({kind:'scene-digest'}), '/ik#week');
  assert.equal(noticePath({kind:'scene-event',what:'series',event:4}), '/scene/4#meespelen');
  assert.equal(noticePath({kind:'scene-event',what:'moved',event:4}), '/scene/4');
  assert.equal(noticePath({kind:'judge',night:'n2026-12-12_avond_0'}), '/opnames/sessie/n2026-12-12_avond_0?beoordelen=1');
  assert.equal(noticePath({kind:'takes',batch:12}), '/opnames/sessie/12');
  assert.equal(noticePath({kind:'comment',recording:3,t:0}), '/opnames/3?t=0');
  assert.equal(noticePath({kind:'approval',request:3}), '/band/leden?vraag=3');
  assert.equal(noticePath({kind:'plan', what:'ending', day:'2027-01-02'}), '/band/instellingen#plan');
  assert.equal(noticePath({kind:'invaller', what:'self', day:'2027-01-02'}), '/band/leden');
  // Stil geworden: that member's card in Leden, with the day they were last seen.
  assert.equal(noticePath({kind:'stil', subject_id:12, day:'2027-01-02'}), '/band/leden?lid=12&stil=2027-01-02');
  assert.equal(noticePath({kind:'stil'}), '/band/leden');
  // Mediation (A1 1D): the asked band answers on Vandaag; the mediator opens the request in Bemiddeling.
  assert.equal(noticePath({kind:'bemiddeling', what:'ask', request:4, day:'2027-02-06'}), '/vandaag');
  assert.equal(noticePath({kind:'scene-bemiddeling', what:'afgezegd', request:4}), '/bemiddeling?aanvraag=4');
  assert.equal(noticePath({kind:'scene-bemiddeling', what:'nieuw'}), '/bemiddeling');
  assert.equal(noticePath({kind:'release', what:'aanhang', page:'/scene/bands/2/r/9'}), '/scene/bands/2/r/9');
  assert.equal(noticePath({kind:'release', what:'aanhang'}), '/band/bandpagina#uitgaven');
  assert.equal(noticePath({kind:'scene-credit', page:'/scene/bands/4/r/5'}), '/scene/bands/4/r/5');
  assert.equal(noticePath({kind:'scene-live', page:'/live/72'}), '/live/72');
  for (const page of ['/live/0', '/live/6?key=abc', '//live/1', '/live/1/../2']) {
    assert.equal(noticePath({kind:'scene-live', page}), '/scene/muzikanten');
  }
  assert.equal(noticePath({kind:'scene-live', page:'/scene/bands/5/r/11'}), '/scene/bands/5/r/11');
  assert.equal(noticePath({kind:'scene-live', page:'/scene/muzikanten/3/r/8'}), '/scene/muzikanten/3/r/8');
  assert.equal(noticePath({kind:'scene-release', page:'/scene/muzikanten/3/r/8'}), '/scene/muzikanten/3/r/8');
  assert.equal(noticePath({kind:'scene-post', page:'/scene/muzikanten/3'}), '/scene/muzikanten/3');
  assert.equal(noticePath({kind:'reply', conv:7, message:3, page:'/scene/bands/2/bericht/7'}), '/scene/bands/2/bericht/7');
  assert.equal(noticePath({kind:'scene-inval',what:'kan',day:'2027-01-03',event:4,request:7}), '/planner/2027-01?event=4&vraag=7');
  assert.equal(noticePath({kind:'scene-inval',what:'ask',request:2}), '/scene?vraag=2');
  assert.equal(noticePath({kind:'event',day:'2027-01-02'}), '/planner/2027-01?dag=2027-01-02');
  assert.equal(noticePath({kind:'event',day:'2027-01-02',event:5}), '/afspraak/5');
  assert.equal(noticePath({kind:'scene-wbw',expense:4}), '/ik/geld?uitgave=4');
  // Verrekenen opens the band's Geld (the bell switches to that band first).
  assert.equal(noticePath({kind:'scene-wbw',what:'verrekenen'}), '/band/geld');
  assert.equal(noticePath({kind:'scene-wbw',what:'betaald'}), '/band/geld');
  // The server calls its admins: each notice opens the place that answers it, as the push does (opsAlert).
  assert.equal(noticePath({kind:'scene-server',what:'requests',count:2}), '/beheer?tab=toelaten&view=aanvragen&category=open&focus=admReqs');
  assert.equal(noticePath({kind:'scene-server',what:'spotify'}), '/beheer?tab=inrichten&view=spotify&focus=admSpotify');
  assert.equal(noticePath({kind:'scene-spotify',what:'ready'}), '/ik/instellingen#diensten');
  assert.equal(noticePath({kind:'scene-server',what:'reports'}), '/beheer?tab=moderatie&view=meldingen&category=open&focus=admReports');
  // Admin calls (S86): with one item waiting its id rides in the label and the notice opens it.
  assert.equal(noticePath({kind:'scene-server',what:'reports',band:'12',count:1}), '/beheer?tab=moderatie&view=meldingen&category=open&focus=admReports&item=12');
  assert.equal(noticePath({kind:'scene-server',what:'problems',band:'4',count:1}), '/beheer?tab=bewaken&view=problemen&category=open&focus=admProbs&item=4');
  assert.equal(noticePath({kind:'scene-server',what:'problems',count:3}), '/beheer?tab=bewaken&view=problemen&category=open&focus=admProbs');
  assert.equal(noticePath({kind:'scene-server',what:'plans',band:'9',count:1}), '/beheer?tab=plannen&focus=admPlanReqs&item=9');
  assert.equal(noticePath({kind:'scene-server',what:'held',count:2}), '/beheer?tab=toelaten&view=uitnodigingen&focus=admHeld');
  assert.equal(noticePath({kind:'scene-server',what:'jobs',count:1}), '/beheer?tab=bewaken&view=taken&jobs=failed&focus=admRuns');
  assert.equal(noticePath({kind:'scene-problem',page:'/hulp?melding=5'}), '/hulp?melding=5');
  assert.equal(noticePath({kind:'scene-problem',page:'https://elders'}), '/hulp');
  assert.equal(noticePath({kind:'lid'}), '/band');
  assert.equal(noticePath({kind:'scene-server',what:'backup_none'}), '/beheer?tab=bewaken&focus=admBackup');
  assert.equal(noticePath({kind:'scene-server',what:'disk',band:'recordings'}), '/beheer?tab=bewaken&focus=admDisk-recordings');
  assert.equal(noticePath({kind:'scene-server',what:'machine',band:'NAS'}), '/beheer?tab=machines&focus=admMachSummary');
  assert.equal(noticePath({kind:'reply',conv:1,message:3}), '/overleg/1#m3');
  assert.equal(noticePath({kind:'plein',what:'orphan',plein:5}), '/scene/plein/5');
  assert.equal(noticePath({kind:'plein',what:'offer',plein:5}), '/scene/plein/5');
  assert.equal(noticePath({kind:'plein',what:'offer'}), '/scene/pleinen');
  // A report waiting for a plein's moderators opens its Meldingen (pleinreports.ts).
  assert.equal(noticePath({kind:'plein',what:'report',plein:5}), '/scene/plein/5#meldingen');
  assert.equal(noticePath({kind:'reply',conv:7,message:3,page:'/scene/plein/5'}), '/scene/plein/5#m3');
  assert.equal(noticePath({kind:'mention',conv:7,page:'/scene/plein/5'}), '/scene/plein/5');
  assert.equal(noticePath({kind:'plein',what:'admin',plein:5}), '/beheer?tab=moderatie&view=pleinen');
  assert.equal(noticePath({kind:'leerlijst',day:'2027-01-02'}), '/oefenen');
  assert.equal(noticePath({kind:'fotos',night:'n2026-12-12_avond_5',what:'pub'}), '/opnames/album/n2026-12-12_avond_5');
  assert.equal(noticePath({kind:'fotos',night:'../x',what:'req'}), '/overleg');
});
test('personal commitments do not take a guest to a private planner', () => {
  const e = {id:42,day:'2027-12-01',part:'avond',kind:'jam',band:'Jazz',slug:'jazz'};
  assert.equal(commitmentPath(e), '/b/jazz/afspraak/42');
  assert.equal(commitmentPath({...e, tier:'aanhang'}), '/b/jazz/agenda?event=42&dag=2027-12-01');
  assert.equal(commitmentPath({...e, source:'scene'}), '/scene/42');
  assert.equal(commitmentPath({...e, source:'invaller',request:9}), '/scene?vraag=9');
});

test('volunteer and reminder notices reopen the specific decision', () => {
  assert.equal(noticePath({kind:'crew', what:'host:42', event:7, day:'2026-12-29'}), '/planner/2026-12?event=7&crew=42');
  assert.equal(noticePath({kind:'crew', what:'confirmed:42'}), '/ik?crew=42');
  assert.equal(noticePath({kind:'crew', what:'seat:3'}), '/band/leden#vastecrew');
  assert.equal(noticePath({kind:'crew', what:'asked:3'}), '/ik?crew=3');
  assert.equal(noticePath({kind:'crew', what:'accepted'}), '/ik?crew=0');
  assert.equal(noticePath({kind:'crew', what:'ended'}), '/ik');
  assert.equal(noticePath({kind:'reminder', conv:81, what:'vote'}), '/overleg/onderwerpen?onderwerp=81');
  assert.equal(noticePath({kind:'reminder', event:7, day:'2026-12-29', what:'avond'}), '/afspraak/7');
  assert.equal(noticePath({kind:'reminder', day:'2026-12-29', what:'avond'}), '/planner/2026-12');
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
test('every operator notice the server sends opens its place in Beheer, musician requests included', () => {
  // The whats of opsConditions (server/opsnotices.go); none may fall back to Overzicht.
  for (const what of ['spotify', 'musicians', 'requests', 'reports', 'backup_none', 'backup_stale', 'backup_sheet', 'disk', 'machine', 'version'])
    assert.notEqual(opsPath(what), '/beheer', what);
  assert.equal(opsPath('musicians'), '/beheer?tab=toelaten&view=aanvragen&category=open&focus=admReqs');
});
test('a take comment notice opens the take at that comment', () => {
  assert.equal(noticePath({kind:'comment',recording:3,t:12.5,message:44}), '/opnames/3?t=12.5#m44');
  assert.equal(noticePath({kind:'comment',recording:3,message:45}), '/opnames/3#m45');
});

test('Ik → Agenda: only a date that asks you, a Scene evening or a picked request holds you (G26 Q4)', () => {
  assert.equal(holdsYou({ asked: true }), true);
  assert.equal(holdsYou({}), false); // a coached band's rehearsal, a gig you are not booked for
  assert.equal(holdsYou({ source: 'scene' }), true);
  assert.equal(holdsYou({ source: 'invaller' }), true);
});
