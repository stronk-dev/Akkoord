// Browser test of Invaller zoeken, the invallerlijst and the jam-oproep
// (DESIGN §10.11, UX §4x). Kees (Koperkapel) switches on "Beschikbaar als
// invaller: basgitaar" in Ik → Muzikantkaart. Sanne (Uilen) is on the list
// too, but her band plays that night. Lars (De Wolven) taps Invaller zoeken
// on a gig in the planner: only Kees is asked, the band sees nothing until
// he taps Kan, then "Kees · basgitaar" (never his band). Lars picks him: a
// 1-on-1 opens, Kees hears it. Then Lars hosts an open jam without a
// drummer and taps Oproep: drums; Dirk (Vossen) answers Ik speel mee and is
// signed up. Mia (Vossen) carries an old "jonger dan 16" mark, which no
// longer locks anything (minimum age 16, U12).
// SHOTS=<dir>: screenshots at 1440 and 390 of the switches, the request
// form, the question card, the band's results, the chooser and the jam call.
// usage: node test/e2e/invaller.mjs <baseURL> <newWolven> <newKoperkapel> <newUilen> <newVossen> <directVossen> <bin> <db>
import { execFileSync } from 'node:child_process';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, NEW_W, NEW_K, NEW_U, NEW_V, DIR_V, BIN, DB] = process.argv.slice(2);
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const sql = q => execFileSync('sqlite3', [DB, q], { encoding: 'utf8' }).trim();
const acct = name => /^(\d+)\s/m.exec(cli('list', '-q', name).split('\n').slice(1).find(l => l.includes(name)) ?? '')?.[1];
const SHOTS = process.env.SHOTS || process.env.E2E_SHOTS; // the remote runner sets E2E_SHOTS
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
// The Pot only offers events in the selected year. Keep the two gigs and
// the later jam together even on a run near New Year's Eve.
const first = new Date();
first.setDate(first.getDate() + 10);
if (first.getMonth() === 11 && first.getDate() >= 30) first.setDate(32);
const date = offset => iso(new Date(first.getFullYear(), first.getMonth(), first.getDate() + offset));
const DAY = date(0), DAY2 = date(1), JAM = date(2);
const toast = (p, re) => p.until(`const t=document.getElementById('toast');return t&&${re}.test(t.textContent)&&t.textContent`);
const visible = p => p.send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(Document.prototype,'hidden',{get:()=>false});Object.defineProperty(Document.prototype,'visibilityState',{get:()=>'visible'})` });
async function shots(p, name, el) {
  if (!SHOTS) return;
  for (const [w, h] of [[1440, 1000], [390, 844]]) {
    await p.size(w, h); await sleep(300);
    if (el) await p.ev(`const e=document.querySelector(${JSON.stringify(el)});if(e){e.scrollIntoView({block:'start'});let s=e.parentElement;while(s&&s.scrollHeight<=s.clientHeight+1)s=s.parentElement;(s||document.scrollingElement).scrollBy(0,-72)}`);
    await sleep(150);
    await p.shot(`${SHOTS}/invaller-${name}-${w}.png`);
  }
  await p.size(1280, 900); await sleep(200);
}
const openDay = async (p, day) => {
  await p.go('/planner/' + day.slice(0, 7));
  await p.until(`return !!document.querySelector('.pday[data-day="${day}"] .dn')`);
  await p.click(`.pday[data-day="${day}"] .dn`);
};

try {
  const L = await newPage(BASE), K = await newPage(BASE), S = await newPage(BASE), D = await newPage(BASE), M = await newPage(BASE);
  for (const p of [L, K, S, D, M]) { await visible(p); await p.size(1280, 900) }
  await L.join(NEW_W, 'Lars');
  await K.join(NEW_K, 'Kees');
  await S.join(NEW_U, 'Sanne');
  await D.join(NEW_V, 'Dirk');
  await M.join(DIR_V, 'Mia');
  for (const n of ['Lars', 'Kees', 'Sanne', 'Dirk', 'Mia']) cli('trust', '-account', acct(n), '-lift-probation');
  sql(`UPDATE workspaces SET created_at = created_at - 15*86400`);
  sql(`UPDATE members SET minor = 1 WHERE display_name = 'Mia'`);

  // ---------- Kees: the invallerlijst in Ik → Muzikantkaart ----------
  await call(K, 'PUT', '/api/me/muzikantkaart', { on: false, name: 'Kees', instruments: ['bas'], region: 'utrecht', genres: [] });
  await K.go('/ik/muzikantkaart');
  check(await K.until(`return !!document.getElementById('ivList')`), 'Muzikantkaart: the Invallerlijst section');
  check(await K.ev(`return document.querySelector('#ivList .ivlead').textContent.includes('Standaard staat alles uit')`), 'list: off by default, says so');
  check(await K.ev(`const s=document.querySelector('[data-inst=basgitaar]');return s&&!s.checked&&s.getAttribute('role')==='switch'`), 'list: "bas" on the card suggests a basgitaar switch, off');
  check(await K.ev(`return document.getElementById('ivLast').disabled`), 'last-minute: disabled until an instrument is on');
  check(await K.ev(`return document.getElementById('ivRegion').value==='utrecht'`), 'region: the card\'s, from the one list');
  await K.ev(`document.querySelector('[data-inst=basgitaar]').click()`);
  check(await toast(K, /invallerlijst voor basgitaar/), 'switch on: "Je staat op de invallerlijst voor basgitaar"');
  check(await K.until(`return document.querySelector('[data-inst=basgitaar]')?.checked&&!document.getElementById('ivLast').disabled`), 'switch stays on; last-minute can be ticked now');
  const ko = (await call(K, 'GET', '/api/me/invaller')).j.optin;
  check(ko.instruments.join() === 'basgitaar' && !ko.last_minute && ko.region === 'utrecht', 'saved: basgitaar, no last-minute, Utrecht', ko);
  await K.ev(`const s=document.getElementById('ivAdd');s.value='contrabas';s.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await K.until(`return !!document.querySelector('[data-inst=contrabas]')&&!document.querySelector('[data-inst=contrabas]').checked`), 'Ander instrument: adds a switch, off');
  check(await K.ev(`const names=[...document.querySelectorAll('#ivList .ivinst')];return names.length>0 && names.every(x=>getComputedStyle(x).color===getComputedStyle(x.parentElement).color && x.closest('label').querySelector('[role=switch]'))`), 'instrument names inherit the switch label colour');
  await shots(K, 'switches', '#ivList');

  // Mia (an old "jonger dan 16" mark): nothing is locked any more.
  await M.go('/ik/muzikantkaart');
  check(await M.until(`return !!document.getElementById('ivList')`) && await M.ev(`return !document.getElementById('ivRefused')`), 'old mark: the list is not locked', await M.ev(`return document.getElementById('ivOptIn')?.textContent.slice(0,200)`));
  check((await call(M, 'GET', '/api/me/invaller')).j?.can?.ok === true, 'old mark: the API allows it too');

  // Sanne is on the list, but her band plays that night; Dirk plays drums.
  check((await call(S, 'PUT', '/api/me/invaller', { instruments: ['basgitaar'], region: 'utrecht', last_minute: true })).status === 200, 'Sanne: on the list (API)');
  check((await call(S, 'POST', '/api/planner/events', { day: DAY, part: 'avond', kind: 'optreden', state: 'bevestigd' })).status === 201, 'Sanne: Uilen plays that night');
  check((await call(D, 'PUT', '/api/me/invaller', { instruments: ['drums'], region: 'utrecht' })).status === 200, 'Dirk: drums on the list (API)');

  // ---------- Lars: Invaller zoeken on the gig ----------
  const tune = (await call(L, 'POST', '/api/songs', { body: 'Title: Kadelicht\nKey: G\n\n[Intro]\nG C\n' })).j;
  const set = (await call(L, 'POST', '/api/setlists', { name: 'Avondmuziek', items: [{song: tune.id}] })).j;
  const ev = (await call(L, 'POST', '/api/planner/events', { day: DAY, setlist: set.id,
    details: {load_in:'17:30', soundcheck:'18:00', set_start:'20:30', curfew:'23:30', contact:'Achterdeur'}, part: 'avond', kind: 'optreden', start: '20:30', place: 'De Vorst', state: 'bevestigd' })).j;
  check((await call(L, 'PUT', '/api/planner/required', { roles: ['zang', 'bas'] })).status < 300, 'setup: the band needs zang and bas');
  await openDay(L, DAY);
  check(await L.until(`return !!document.querySelector('[data-inval="${ev.id}"] [data-iv=open]')`), 'planner: "Invaller zoeken" on the confirmed gig', await L.ev(`return document.getElementById('inspB')?.textContent.slice(0,300)`));
  await L.ev(`document.querySelector('[data-inval="${ev.id}"] [data-iv=open]').click()`);
  check(await L.until(`return !!document.querySelector('form.ivform')`), 'the request form opens in place');
  check(await L.ev(`return document.querySelector('form.ivform .ivhow').textContent.includes('nooit wie bezet is')`), 'form: says the band never sees who is busy');
  check(await L.ev(`return document.querySelector('form.ivform [name=region]').options.length>30`), 'form: the region list');
  await L.ev(`const s=document.querySelector('form.ivform [name=region]');s.value='utrecht'`);
  check(await L.ev(`return document.querySelector('[data-chip=basgitaar]').getAttribute('aria-pressed')==='true'&&document.querySelector('[data-chip=zang]').getAttribute('aria-pressed')==='true'`), 'form: the roles the day misses (zang, bas) are picked already');
  await L.ev(`document.querySelector('[data-chip=zang]').click()`);
  await L.ev(`document.querySelector('form.ivform [name=note]').value='Covers, twee sets'`);
  check(await L.ev(`const f=document.querySelector('form.ivform');return f.elements.fee.value===''`), 'an offer starts blank');
  await L.ev(`document.querySelector('form.ivform').elements.fee.value='125,50'`);
  await shots(L, 'form', '[data-inval]');
  await L.ev(`document.querySelector('form.ivform').requestSubmit()`);
  check(await toast(L, /Gevraagd/), 'asked: "Gevraagd. Wie kan, zie je hier"');
  check(await L.until(`const r=document.querySelector('[data-inval="${ev.id}"] .ivreq');return r&&r.textContent.includes('basgitaar')&&r.textContent.includes('Wie kan, verschijnt hier')`), 'the slot: basgitaar, waiting, nobody shown');
  const asked = sql(`SELECT group_concat(m.display_name) FROM invaller_asks k JOIN members m ON m.account_id = k.account_id`);
  check(asked === 'Kees', 'asked: only Kees (Sanne is busy in her own band)', asked);
  const bandView = JSON.stringify((await call(L, 'GET', `/api/planner/events/${ev.id}/invaller`)).j.requests);
  check(!/bezet|Uilen|Koperkapel|Sanne|Kees/.test(bandView), 'the band: no "bezet", no band, no names before a Kan', bandView);

  // Gevraagd worden has its own place (Scene → Voor jou): the card page only points there (P0-30).
  for (const w of [1440, 390]) {
    await K.size(w, w === 390 ? 844 : 900);
    await K.go('/ik/muzikantkaart');
    check(await K.until(`const p=document.getElementById('mkAsked');return !!p&&!p.hidden&&p.textContent.includes('Een band vraagt of je kunt invallen')&&!!p.querySelector('a[href="/scene"]')&&p.querySelector('a').offsetHeight>=44`, 8000),
      `${w}: Muzikantkaart points to the waiting question in Voor jou`, await K.ev(`return document.getElementById('mkAsked')?.outerHTML.slice(0,300)`));
  }
  await shots(K, 'asked', '#mkAsked');
  // ---------- Kees: the question ----------
  await K.size(390, 844);
  await K.click('#noticeBtn');
  check(await K.until(`return [...document.querySelectorAll('#inspB .ntl li')].some(l=>l.textContent.includes('Kan jij op')&&l.textContent.includes('De Wolven'))`), 'Kees: "Kan jij op …? De Wolven zoekt een invaller" in the bell');
  await K.ev(`[...document.querySelectorAll('#inspB .ntl li button')].find(b=>b.textContent.includes('Kan jij op')).click()`);
  check(await K.until(`return location.pathname.endsWith('/scene')&&!!document.querySelector('#ivQs .ivq')`), 'the bell opens the question card');
  check(await K.ev(`const q=document.querySelector('#ivQs .ivq');return q.querySelector('h3').textContent.startsWith('Kan jij op')&&q.textContent.includes('basgitaar')&&q.textContent.includes('De Vorst')&&q.textContent.includes('Covers, twee sets')&&q.textContent.includes('Niets zeggen telt als nee')`), 'card: when, what, where, the note, silence is no', await K.ev(`return document.querySelector('#ivQs')?.textContent.replace(/\\s+/g,' ')`));
  check(await K.ev(`const q=document.querySelector('#ivQs .ivq'), s=q.textContent;
    return ['17:30','18:00','20:30','23:30','Nummers op de setlijst: 1','125,50'].every(x=>s.includes(x))
      && !/Kadelicht|Avondmuziek|Achterdeur/.test(s) && q.querySelector('[data-iv=niet]').offsetWidth>0
      && q.querySelector('[data-iv=kan]').offsetWidth>0 && q.scrollWidth<=q.clientWidth && q.offsetHeight<innerHeight`),
    '390: times, count, offer and both answers on one card, no private song or contact details');
  await shots(K, 'question', '#ivQuestions');
  await K.ev(`document.querySelector('#ivQs [data-iv=kan]').click()`);
  check(await toast(K, /ziet nu dat je kunt/), 'Kan: "De Wolven ziet nu dat je kunt"');
  check(await K.until(`return document.querySelector('#ivQs .ivstate.kan')?.textContent.includes('Je zei Kan')`), 'card: "Je zei Kan"');

  // ---------- Lars: the results, and picking ----------
  await L.go('/scene');
  check(await L.until(`const row=document.querySelector('#scCalls a[href*="event=${ev.id}&vraag="]');return row&&row.textContent.includes('Kees kan')&&!row.textContent.includes('Koperkapel')`), 'Voor jou: the call names the available person without revealing his band');
  await L.click(`#scCalls a[href*="event=${ev.id}&vraag="]`);
  check(await L.until(`return [...document.querySelectorAll('[data-inval="${ev.id}"] .ivp b')].some(b=>b.textContent==='Kees · basgitaar')`, 8000), 'the band sees "Kees · basgitaar"');
  check(!(await L.ev(`return document.querySelector('[data-inval="${ev.id}"]').textContent.includes('Koperkapel')`)), 'never his band');
  await shots(L, 'results', '[data-inval]');
  await L.ev(`document.querySelector('[data-inval="${ev.id}"] [data-iv=pick]').click()`);
  check(await L.until(`return !!document.querySelector('#ivPick .pairpick input:checked')`), 'Kiezen: the chooser');
  check(await L.ev(`return document.querySelector('#ivPick .pairpick input:checked').value==='pair'&&document.querySelector('#ivPick').textContent.includes('Met onze bands')`), 'chooser: "Alleen wij tweeën" by default, "Met onze bands" offered');
  await shots(L, 'chooser');
  await L.ev(`const f=document.getElementById('ivPick');f.elements.text.value='Top Kees, je speelt mee! Setlijst volgt.';f.requestSubmit()`);
  check(await L.until(`return /\\/overleg\\/\\d+$/.test(location.pathname)&&document.body.textContent.includes('Top Kees, je speelt mee!')`, 10000), 'Lars lands in the 1-on-1 with his message', await L.ev(`return location.pathname`));
  // A2 BC-19: one next step after Kiezen, Kees's own brief for the date, with his name and the offered fee filled in; no account invitation yet.
  check(await L.until(`const d=document.querySelector('#pbDlg[open]');return !!d&&d.querySelector('#pbName')?.value==='Kees'&&d.querySelector('#pbFee')?.value==='125,50'`, 8000), 'BC-19: Kiezen opens Kees\'s brief with his name and the offered fee',
    await L.ev(`const d=document.querySelector('#pbDlg');return d&&[d.querySelector('#pbName')?.value,d.querySelector('#pbFee')?.value]`));
  check(await L.ev(`return !document.querySelector('#trialInvite')`), 'BC-19: no date invitation pops up next to it (an account only when he comes back)');
  await shots(L, 'm41-brief', '#pbDlg');
  await L.ev(`document.querySelector('#pbDlg [data-b=share]').click()`);
  check(await L.until(`return !!document.querySelector('#pbDlg #pbResult:not([hidden])')`), 'BC-19: the brief is made from that sheet');
  await L.ev(`document.querySelector('#pbDlg')?.close()`);
  check(sql(`SELECT state FROM invaller_requests WHERE kind='invaller'`) === 'found', 'the request closed (found)');
  check(JSON.stringify((await call(K, 'GET', '/api/gesprekken')).j ?? '').includes('Lars · De Wolven'), 'Kees: the 1-on-1 is under his Gesprekken');
  await K.go('/scene');
  check(await K.until(`return document.querySelector('#ivQs .ivq')?.textContent.includes('De Wolven koos jou')`), 'Kees: "De Wolven koos jou" on the card');
  const kn = (await call(K, 'GET', '/api/notices')).j.filter(n => n.kind === 'scene-inval');
  check(kn[0]?.what === 'picked', 'Kees: the bell says he was picked', kn);
  await openDay(L, DAY);
  check(await L.until(`const r=document.querySelector('[data-inval="${ev.id}"] .ivreq');return r&&r.querySelector('.ivpill.found')&&r.textContent.includes('Gekozen door Lars')&&!!r.querySelector('[data-iv=conv]')`), 'the slot: Gevonden, "Gekozen door Lars", Naar het gesprek');
  // A2 BC-19: the part stands by name on the date, and the picked row offers one next step; the account invitation waits under "Speelt Kees vaker mee?".
  check(await L.until(`const r=[...document.querySelectorAll('.plslot[data-state=invaller]')].find(x=>x.querySelector('.plsn')?.textContent.trim()==='Kees');return !!r`), 'BC-19: the Bezetting names Kees on the bas part',
    await L.ev(`return [...document.querySelectorAll('.plslot')].map(x=>x.dataset.state+':'+x.querySelector('.plsn')?.textContent.trim())`));
  check(await L.ev(`const r=document.querySelector('[data-inval="${ev.id}"] .ivp');return !!r.querySelector('.acts [data-iv=brief].pri')&&!r.querySelector('.acts [data-iv=invite]')&&!!r.querySelector('details.ivlater [data-iv=invite]')&&r.querySelector('details.ivlater summary').textContent.includes('Speelt Kees vaker mee?')`),
    'BC-19: the picked row: Brief first, the invitation only under Speelt Kees vaker mee?');
  await shots(L, 'm41-picked', '[data-inval]');
  await L.ev(`const d=document.querySelector('[data-inval="${ev.id}"] details.ivlater');d.open=true;d.querySelector('[data-iv=invite]').click()`);
  check(await L.until(`return !!document.querySelector('#trialInvite[open] [data-create]')`), 'BC-19: when Kees comes back, the date invitation is one tap away');
  await L.click('#trialInvite [data-create]');
  const link = await L.until(`return document.querySelector('#trialInvite[open] #trialResult input')?.value`);
  check(link && link.includes('/i/'), 'the date invitation is made for private delivery');
  check(await L.ev(`return document.querySelector('#trialInvite[open] #trialCare')?.textContent.includes('alleen voor Kees')`), 'the date invitation is personal: only for Kees, works once (DESIGN §6.1)');
  await L.ev(`document.querySelector('#trialInvite')?.close()`);

  // ---------- the jam-oproep ----------
  const jam = (await call(L, 'POST', '/api/planner/events', { day: JAM, part: 'avond', kind: 'optreden', start: '20:00', state: 'bevestigd' })).j;
  check((await call(L, 'PUT', `/api/scene/events/${jam.id}`, { visibility: 'hub', kind: 'jam', region: 'utrecht', instruments: { drums: 1, gitaar: 0, zang: 0 }, rules: 'Eén nummer per keer.' })).status === 200, 'setup: an open jam on the scene');
  await L.go(`/scene/${jam.id}`);
  check(await L.until(`return !!document.querySelector('#scCall [data-sc=call][data-inst=drums]')`), 'the host: "Oproep: drums"');
  await shots(L, 'jamcall', '#scCall');
  await L.ev(`document.querySelector('#scCall [data-sc=call][data-inst=drums]').click()`);
  check(await toast(L, /Oproep verstuurd: drums/), 'Oproep sent');
  check(await L.until(`return !!document.querySelector('#scCall button[aria-disabled=true][data-tip]:not([disabled])')&&document.querySelector('#scCall').textContent.includes('drums gedaan')`), 'one call per instrument: "Oproep: drums gedaan"');
  await D.go('/scene');
  check(await D.until(`const q=document.querySelector('#ivQs .ivq');return q&&q.textContent.includes('Jam-oproep')&&q.querySelector('h3').textContent.startsWith('Speel je mee')&&q.textContent.includes('Eén nummer per keer.')`), 'Dirk: the jam card, with the house rules');
  await shots(D, 'jamquestion', '#ivQuestions');
  await D.ev(`document.querySelector('#ivQs [data-iv=kan]').click()`);
  check(await toast(D, /aangemeld om mee te spelen/), 'Ik speel mee: signed up');
  const mine = (await call(D, 'GET', `/api/scene/events/${jam.id}`)).j.mine;
  check(mine?.category === 'meespelen' && mine.instrument === 'drums' && mine.status === 'going', 'Dirk: meespelen, drums, going', mine);
  await L.go(`/scene/${jam.id}`);
  check(await L.until(`return [...document.querySelectorAll('#scRsvps li')].some(l=>l.textContent.includes('Dirk')&&l.textContent.includes('drums'))`), 'the host sees Dirk in Aanmeldingen');

  // ---------- privacy: the export, and a closed request leaves nothing ----------
  check(sql(`SELECT count(*) FROM invaller_asks k JOIN invaller_requests q ON q.id = k.request_id WHERE q.kind='invaller' AND k.picked = 0`) === '0', 'only the picked ask is kept');

  // ---------- Vragen om in te vallen, straight from Kees's card (U65) ----------
  // Journey: Lars, Scene (1) → Muzikanten (2) → Vragen om in te vallen on Kees's card (3) → Vragen (4):
  // the soonest gig, his instrument and region are filled in already; another date is one tap more.
  const ev2 = (await call(L, 'POST', '/api/planner/events', { day: DAY2, part: 'avond', kind: 'optreden', start: '21:00', place: 'Het Hok', state: 'bevestigd' })).j;
  check((await call(K, 'PUT', '/api/me/muzikantkaart', { on: true, name: 'Kees', instruments: ['bas'], region: 'utrecht', genres: ['funk'], levels: { bas: { step: 'podium', line: 'strak in de pocket' } } })).status === 200, 'Kees: card on, with a level for bas');
  const kc = (await call(K, 'GET', '/api/me/muzikantkaart')).j.card.id;
  await L.go('/scene/muzikanten');
  check(await L.until(`return !!document.querySelector('#mkList [data-mk=inval][data-card="${kc}"]')`), 'a lid sees "Vragen om in te vallen" on the card');
  check(await L.ev(`return document.querySelector('#mkList .mkcard[data-card="${kc}"] .mkdots i.on')!==null`), 'the card shows the level as dots next to the instrument');
  await L.click(`#mkList [data-mk=inval][data-card="${kc}"]`);
  check(await L.until(`const f=document.getElementById('mpInvalForm');return f&&f.querySelector('[data-chip=basgitaar]')?.getAttribute('aria-pressed')==='true'&&f.elements.region.value==='utrecht'&&f.elements.event.value==='${ev.id}'&&!!f.elements.event.querySelector('option[value="${ev2.id}"]')`), 'the request is filled in: the soonest gig, basgitaar, Utrecht; later gigs to choose',
    await L.ev(`return document.getElementById('mpInvalForm')?.textContent.replace(/\\s+/g,' ').slice(0,300)`));
  check(await L.ev(`return document.getElementById('mpInvalForm').textContent.includes('Kees als eerste')&&document.getElementById('mpInvalForm').textContent.includes('nooit wie bezet is')`), 'it says Kees goes first, and that nobody sees who is busy');
  await L.ev(`document.getElementById('mpInvalForm').elements.event.value='${ev2.id}'`); // the gig at Het Hok (one tap: the date)
  await shots(L, 'cardask', '#mpInvalForm');
  await L.ev(`document.getElementById('mpInvalForm').requestSubmit()`);
  check(await toast(L, /Gevraagd/), 'asked from the card');
  check(await L.until(`return location.pathname.replace(/^\\/b\\/[^/]+/,'').startsWith('/planner')&&location.search.includes('event=${ev2.id}')`), 'on to the gig in the planner, where the answers come');
  const asked2 = sql(`SELECT group_concat(m.display_name) FROM invaller_asks k JOIN invaller_requests q ON q.id = k.request_id JOIN members m ON m.account_id = k.account_id WHERE q.event_id = ${ev2.id}`);
  check(asked2.split(',').includes('Kees'), 'Kees is asked', asked2);
  // An invaller of a band sees no ask button (asking is a lid's).
  await K.go('/scene/muzikanten');
  check(await K.until(`return !!document.querySelector('#mkList .mkcard')`) && await K.ev(`return !document.querySelector('#mkList [data-mk=inval][data-card="${kc}"]')`), 'not on your own card');
  // The unanswered second date can go to Gezocht in one tap. The offer stays private.
  await openDay(L, DAY2);
  const post = `[data-inval="${ev2.id}"] [data-iv=post]`;
  check(await L.until(`return !!document.querySelector('${post}')`), 'Prikbord fallback when nobody has said Kan');
  await L.ev(`document.querySelector('${post}').click()`);
  check(await L.until(`const p=document.querySelector('#pkPost');return location.pathname.includes('/scene/prikbord/')&&p?.textContent.includes('Invaller gezocht')&&!p.textContent.includes('Het Hok')`), 'one tap opens the Gezocht without the private venue');

  // ---------- Vrij voor invalwerk (E94): Kees marks days, Lars finds him by date ----------
  // Journey (Kees, 390): avatar → Ik → Muzikantkaart → Van/Tot → Toevoegen. Lars (1440): Scene → Muzikanten → Vrij op.
  const F1 = date(4), F2 = date(5), F3 = date(6);
  const cardOf = async p => (await call(p, 'GET', '/api/muzikanten')).j.find(c => c.id === kc);
  check(!(await cardOf(L)).free, 'off by default: no free days on Kees\'s card');
  await K.size(390, 844);
  await K.go('/ik/muzikantkaart');
  check(await K.until(`return !!document.getElementById('ivFreeForm')&&!document.getElementById('ivFreeAdd').disabled&&!!document.getElementById('ivFreeEmpty')`), 'Kees (390): Vrij voor invalwerk under the list, empty, ready');
  await K.ev(`document.getElementById('ivFree').scrollIntoView({block:'center'})`);
  await sleep(200);
  check(await K.ev(`const f=document.getElementById('ivFreeForm');return [...f.querySelectorAll('input,button')].every(e=>{const r=e.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1&&r.height>=44})&&document.documentElement.scrollWidth<=innerWidth+1`), '390: the date fields and Toevoegen fit, 44 px high');
  await K.ev(`const f=document.getElementById('ivFreeForm');f.elements.from.value='${F1}';f.elements.to.value='${F3}';f.requestSubmit()`);
  check(await toast(K, /Bewaard/), 'Toevoegen: saved');
  check(await K.until(`return document.querySelectorAll('#ivFreeList li').length===1`), 'one row: the range');
  check((await call(K, 'POST', '/api/planner/events', { day: F2, part: 'avond', kind: 'repetitie', state: 'optie' })).status === 201, 'Koperkapel plans something on the middle day');
  await K.go('/ik/muzikantkaart');
  check(await K.until(`const r=document.querySelector('#ivFreeList li');return r&&r.textContent.includes('1 dag bezet')&&!r.textContent.includes('Koperkapel')`), 'Kees: "1 dag bezet: die zien bands niet", never the band',
    await K.ev(`return document.getElementById('ivFree')?.textContent.replace(/\\s+/g,' ')`));
  await shots(K, 'vrij', '#ivFree');
  const seen = (await cardOf(L)).free ?? [];
  check(seen.join() === [F1, F3].join(), 'Lars gets only the marked days still free', seen);
  for (const w of [1440, 390]) {
    await L.size(w, w === 390 ? 844 : 1000);
    await L.go('/scene/muzikanten');
    check(await L.until(`const c=document.querySelector('#mkList .mkcard[data-card="${kc}"] .mkfree');return c&&c.dataset.free==='${F1},${F3}'&&c.textContent.includes('Vrij voor invalwerk')`), `${w}: Kees\'s card says when he is free for dep work`);
    check(!(await L.ev(`return /bezet|Koperkapel/.test(document.querySelector('#mkList .mkcard[data-card="${kc}"]').textContent)`)), `${w}: never bezet or his band`);
    const pickDay = d => L.ev(`const i=document.querySelector('#mkViews [name=free]');i.value='${d}';i.dispatchEvent(new Event('change',{bubbles:true}))`);
    check(await L.until(`const i=document.querySelector('#mkViews [name=free]'),r=i?.getBoundingClientRect();return r&&r.right<=innerWidth+1&&r.height>=44&&document.documentElement.scrollWidth<=innerWidth+1`), `${w}: the Vrij op filter fits`);
    await pickDay(F1);
    check(await L.until(`return !!document.querySelector('#mkList .mkcard[data-card="${kc}"]')`), `${w}: Vrij op the first day: Kees is there`);
    if (w === 1440) await shots(L, 'vrijop', '#mkViews');
    await pickDay(F2);
    check(await L.until(`return !document.querySelector('#mkList .mkcard[data-card="${kc}"]')`), `${w}: Vrij op the booked day: Kees is not`);
  }
  await L.go('/scene/muzikanten');
  check(await L.until(`const i=document.querySelector('#mkViews [name=free]');return i&&i.value===''&&!!document.querySelector('#mkList .mkcard[data-card="${kc}"]')`), 'the date is not kept as a saved filter');
  // Asking from his page: the gig on a free day is picked and marked.
  const evF = (await call(L, 'POST', '/api/planner/events', { day: F3, part: 'avond', kind: 'optreden', start: '21:00', state: 'bevestigd' })).j;
  await L.size(1440, 1000);
  await L.go(`/scene/muzikanten/${kc}`);
  check(await L.until(`return document.querySelector('#mpPage .mkfree')?.dataset.free==='${F1},${F3}'`), 'his page shows the same days');
  await L.click('#mpInval');
  check(await L.until(`const s=document.querySelector('#mpInvalForm [name=event]');return s&&s.value==='${evF.id}'&&s.selectedOptions[0].textContent.includes('vrij voor invalwerk')`), 'Vragen om in te vallen: the gig on his free day is picked and marked',
    await L.ev(`return document.querySelector('#mpInvalForm [name=event]')?.textContent`));
  await L.ev(`document.querySelector('#mpInvalForm [type=button]').click()`);
  // Removable at once.
  await K.ev(`document.querySelector('#ivFreeList [data-free-del]').click()`);
  check(await toast(K, /Weggehaald/), 'Kees removes the range at once');
  check(await K.until(`return !!document.getElementById('ivFreeEmpty')`), 'the list is empty again');
  check(!(await cardOf(L)).free, 'Lars no longer sees any day');

  // Accept the first, paid offer: the personal date link admits Kees at once (DESIGN §6.1, E16),
  // no request and no number check; the band's lids may still refuse for 24 hours.
  const info = (await call(K, 'GET', '/api/invites/'+link.split('/i/')[1])).j;
  check(info?.for === 'Kees' && info?.approval === false, 'the date link is personal for Kees', info);
  const joinedK = await call(K, 'POST', '/api/join', {token: link.split('/i/')[1], name:'Kees', age16:true});
  check(joinedK.status===200 && !(await call(L, 'GET', '/api/requests')).j?.length, 'the invited account is in at once, nothing waits for a number check', joinedK.status);
  check(((await call(L, 'GET', '/api/personal-joins')).j ?? []).some(j => j.name==='Kees' && j.for==='Kees' && j.tier==='invaller'), 'Lars sees Kees under Net binnen, with Toch weigeren');
  check((await call(K, 'POST', '/api/join', {token: link.split('/i/')[1], name:'Kees', age16:true})).status===404, 'the personal link is spent after one use');
  await L.go(`/band/pot?gage=${ev.id}&jaar=${DAY.slice(0,4)}`);
  check(await L.until(`const f=document.querySelector('#potForm'), field=[...(f?.querySelectorAll('[data-fee]')??[])].find(el=>el.value==='125,50');
    return f?.elements.event.value==='${ev.id}'&&f?.elements.split.value==='fixed'&&field?.closest('li').textContent.includes('Kees')
      &&field.closest('li').querySelector('[name=part]').checked&&!f.elements.amount.value`), 'the proposed fixed fee belongs to the right gig and player, no automatic booking');
  await shots(L, 'proposal', '#potForm');
  check(await L.ev(`const f=document.querySelector('#potForm');f.elements.event.value='${ev2.id}';f.elements.event.dispatchEvent(new Event('change',{bubbles:true}));
    return f.elements.event.value==='${ev2.id}'&&f.elements.split.value==='equal'&&[...f.querySelectorAll('[data-fee]')].every(el=>!el.value)`), 'changing to an unpaid date leaves no fee filled in');

  // ---------- Invalwerk (E92): Kees's own jobs, fee and paid; nobody else sees them ----------
  // Journey 1440: Ik (1) → the Invalwerk row of Overzicht (2) → Betaald (3). The gig came by itself, with the offered fee.
  const fits = p => p.ev(`return document.documentElement.scrollWidth<=innerWidth+1&&document.getElementById('ikDeps').scrollWidth<=document.getElementById('ikDeps').clientWidth+1`);
  await K.size(1440, 900);
  await K.go('/ik');
  check(await K.until(`const d=document.getElementById('ovDeps');return d&&d.textContent.includes('Invalwerk')&&d.textContent.includes('nog één invalbeurt te gaan')`, 10000), 'Ik → Overzicht: the Invalwerk row, one job to come',
    await K.ev(`return document.getElementById('ovDeps')?.textContent.replace(/\\s+/g,' ')`));
  await K.click('#ovDeps');
  const kRow = `#dpComing .dprow`;
  check(await K.until(`const r=document.querySelector('${kRow}');return location.pathname.endsWith('/ik/invalwerk')&&r&&r.textContent.includes('De Wolven')&&r.textContent.includes('De Vorst')&&r.textContent.includes('€ 125,50')&&r.textContent.includes('via Akkoord')`, 10000),
    'the gig of De Wolven is there by itself: date, band, place, the offered € 125,50, via Akkoord', await K.ev(`return document.getElementById('ikDeps')?.textContent.replace(/\\s+/g,' ').slice(0,400)`));
  check(await K.ev(`return !document.querySelector('#ikDeps a[href^="http"]')&&!/iban|tikkie|betaalverzoek/i.test(document.getElementById('ikDeps').textContent)&&document.getElementById('ikDeps').textContent.includes('geen band of beheerder ziet dit')`), 'no payment link; it says only Kees sees it');
  check(await fits(K), '1440: Invalwerk fits');
  await shots(K, 'invalwerk', '#ikDeps');
  await K.click(`${kRow} [data-dp=paid]`);
  check(await K.until(`return !!document.querySelector('#dpPaid .dprow [data-dp=paid][aria-pressed=true]')&&!document.querySelector('#dpComing')`), 'Betaald: one tap, the job moves under Betaald');
  // His own amount: the band's figure stays as a hint.
  await K.click('#dpPaid .dprow [data-dp=edit]');
  await K.until(`return !!document.querySelector('#dpForm [name=fee]')`);
  await K.ev(`const f=document.getElementById('dpForm');f.elements.fee.value='140';f.elements.note.value='Plus reiskosten';f.requestSubmit()`);
  check(await K.until(`const r=document.querySelector('#dpPaid .dprow');return r&&r.textContent.includes('€ 140,00')&&r.textContent.includes('de band noteerde € 125,50')&&r.textContent.includes('Plus reiskosten')`), 'his own amount and note; the band\'s figure as a hint');

  // Journey 390: avatar (1) → Ik (2) → the Invalwerk row (3) → Invalbeurt toevoegen (4) → Opslaan (5): a job of a band off Akkoord.
  await K.size(390, 844);
  await K.go('/ik');
  check(await K.until(`const r=document.querySelector('#ikSecs a[data-tab=invalwerk]');return r?.offsetWidth>0&&r`), '390: Invalwerk is a row of the section list');
  check(await K.ev(`return !document.getElementById('ovDeps')?.offsetWidth`), '390: no second Invalwerk row under the list');
  await K.ev(`document.querySelector('#ikSecs a[data-tab=invalwerk]').click()`);
  check(await K.until(`return location.pathname.endsWith('/ik/invalwerk')&&document.getElementById('ikBack').offsetWidth>0&&!!document.querySelector('#ikDeps [data-dp=new]')`), '390: the row opens Invalwerk with "‹ Ik"');
  await K.click('#ikDeps [data-dp=new]');
  await K.until(`return !!document.querySelector('#dpForm [name=day]')`);
  await K.ev(`const f=document.getElementById('dpForm');f.elements.day.value='${date(-40)}';f.elements.band.value='Partyband Polder';f.elements.place.value='Zeist';f.elements.fee.value='180';f.requestSubmit()`);
  check(await K.until(`const r=document.querySelector('#dpOpen .dprow');return r&&r.textContent.includes('Partyband Polder')&&r.textContent.includes('€ 180,00')&&r.textContent.includes('zelf toegevoegd')
    &&document.getElementById('dpOpenSum').textContent.includes('€ 180,00')&&document.getElementById('dpOpenSum').textContent.includes('Partyband Polder')`), '390: the job off Akkoord, still to receive, in the summary');
  check(await fits(K), '390: Invalwerk fits');
  await shots(K, 'invalwerk-own', '#ikDeps');
  await K.size(1280, 900);

  // Nobody else: Lars (a lid of De Wolven) has no Invalwerk and nothing of Kees's.
  check(((await call(L, 'GET', '/api/me/invalwerk')).j?.jobs ?? [1]).length === 0, 'Lars: his own Invalwerk is empty; he never sees Kees\'s');
  const keesJob = (await call(K, 'GET', '/api/me/invalwerk')).j.jobs.find(j => j.band === 'Partyband Polder');
  check((await call(L, 'PUT', `/api/me/invalwerk/${keesJob.id}`, { paid: true })).status === 404, 'Lars cannot change Kees\'s job');
  const pot = JSON.stringify((await call(L, 'GET', `/api/pot?year=${DAY.slice(0,4)}`)).j);
  check(!pot.includes('Partyband') && !pot.includes('reiskosten'), 'the band\'s Pot holds nothing of Kees\'s ledger');
  finish();
} catch (e) { finish(e) }
