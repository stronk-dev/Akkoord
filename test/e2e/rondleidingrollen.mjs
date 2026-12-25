// The tour's chapters per role (I20 F15, design §3 chapters 15–18, 20, 21
// and §4.11): each role finds exactly its own order in Voor jou; Invallen
// runs on Vera's real leerlijst, gig, song and set and never shows an
// example; Het hoognodige has letters of at least 18 px, a thick edge and one
// button per step (also the last: Klaar), and its Kan stays in the tour; Aanhang fills the gap of a
// shared recording with an example; Een avond organiseren walks the example
// evening as its host (the night list tried on the screen only) and, once
// the host has an evening of her own, the real one; Zonder band shows the
// card, the invallerlijst, the jams and the way into a band; Een server
// beheren never shows an example, and its first ring stands on Server
// inrichten itself (the Basis card), not on the Uitbreidingen below it.
// M71: with every read answering after 3.2 s (a slow phone) a chapter keeps
// all its steps; the plan no longer drops a control that comes late.
// Coachen (19, after E97): Dirk coaches De Wolven: his Voor jou starts with
// it; his bands on Vandaag, the set, a remark on a take tried on the screen,
// and the lesbrief. Invallen names Ik → Invalwerk. At 390 and 1440.
// usage: node test/e2e/rondleidingrollen.mjs <base> <invite (new band)> <direct>×5 <bin> <db>
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { page, check, finish } from './cdp.mjs';

const [BASE, INV, D1, D2, D3, D4, D5, BIN, DB] = process.argv.slice(2);
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const sql = q => execFileSync('sqlite3', ['-cmd', '.timeout 5000', DB, q], { encoding: 'utf8' }).trim();
const shots = process.env.E2E_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const nl = JSON.parse(readFileSync(new URL('../../web/i18n/nl.json', import.meta.url)));
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const DAY = n => iso(new Date(Date.now() + n * 864e5));
const tour = (p, q = '') => p.ev(`return (await fetch('/api/me/tour${q}')).json()`);
const present = sel => `return !!document.querySelector(${JSON.stringify(sel)})?.getClientRects().length`;
const shot = async (p, name) => { if (shots) await p.shot(`${shots}/rondleidingrollen-${name}.png`) };

/** Ik → Rondleiding: the chapter list; returns Voor jou in order. */
async function book(p, from = '/ik') {
  await p.go(from);
  if (from !== '/ik') await p.ev(`document.querySelector('#appTour')?.remove()`);
  // The book as a dialog: the line on Vandaag or [data-tour-start] opens it (Hulp shows the same list on its page, F18).
  if (from === '/ik') await p.until(present('#vIk.active'), 8000);
  await p.ev(`document.getElementById('probeStart')?.remove();const b=document.createElement('button');b.dataset.tourStart='';b.id='probeStart';document.body.append(b);b.click()`);
  await p.until(`return !!document.querySelector('dialog#tourBook[open]')`, 8000);
  return p.ev(`return [...document.querySelectorAll('#tourBook [data-list=voor-jou] [data-chapter]')].map(b=>b.dataset.chapter)`);
}
/** Start chapter id from the open list (it may sit in a folded domain). */
async function start(p, id) {
  await p.ev(`const b=document.querySelector('#tourBook [data-chapter=${id}]');b.closest('details')&&(b.closest('details').open=true);b.click()`);
}
/** Wait until step i of chapter id is drawn and placed; returns the card's count and text. */
async function step(p, id, i, ms = 12000) {
  // A wayfinder (390: the place is behind Meer) waits for the person's tap, never a timer (F22).
  const ok = await p.until(`const w=document.querySelector('#appTour[data-step="wayfinder"] [data-next]');if(w&&!w.disabled)w.click();
    const d=document.querySelector('#appTour[data-step="${id}.${i}"][data-ready]');if(!d)return false;
    const ring=d.querySelector('.tourRing');return !ring.hidden&&{count:d.querySelector('#tourCount').textContent,text:d.querySelector('#tourText').textContent,path:location.pathname}`, ms);
  // Not there: what is on screen instead (so the checks below report it and the run goes on).
  return ok || await p.ev(`const d=document.querySelector('#appTour');return {fail:true,step:d?.dataset.step,ready:d?.dataset.ready,count:d?.querySelector('#tourCount')?.textContent??'',text:d?.querySelector('#tourText')?.textContent??'',path:location.pathname}`);
}
const next = p => p.click('#appTour [data-next]');
const count = (ch, n, total) => nl['tour.cardCount'].replace('{chapter}', nl[ch]).replace('{n}', n).replace('{total}', total);
const noExample = p => p.ev(`return !document.querySelector('.vbchip,[data-vb],#vbStrip')&&!/\\b9007199254740\\d{3}\\b/.test(location.href)`);
/** The card's own buttons a person can see (Het hoognodige: one). */
const buttons = p => p.ev(`return [...document.querySelectorAll('#appTour button')].filter(b=>b.getClientRects().length&&getComputedStyle(b).display!=='none'&&getComputedStyle(b).visibility!=='hidden').map(b=>b.textContent.trim())`);

try {
  // ---------- setup: De Wolven, Anna founds it; five others come in ----------
  const A = await page(BASE);
  await A.size(1440, 900);
  await A.join(INV, 'Anna');
  const ppl = {};
  for (const [name, inv] of [['Vera', D1], ['Henk', D2], ['Joris', D3], ['Lina', D4], ['Olaf', D5]]) {
    ppl[name] = await page(BASE);
    await ppl[name].size(390, 844);
    await ppl[name].join(inv, name);
    ppl[name].id = (await call(ppl[name], 'GET', '/api/me')).j.id;
    ppl[name].acct = (await call(ppl[name], 'GET', '/api/me')).j.account;
  }
  const { Vera: V, Henk: H, Joris: J, Lina: L, Olaf: O } = ppl;
  // Role changes reload an open band workspace: park the pages first.
  for (const p of [V, J, L, O]) { await p.send('Page.navigate', { url: BASE + '/healthz' }); await p.until(`return location.pathname==='/healthz'&&document.readyState==='complete'`) }
  check((await call(A, 'PUT', `/api/members/${V.id}/tier`, { tier: 'invaller' })).status < 300, 'setup: Vera is invaller');
  for (const p of [J, L, O]) check((await call(A, 'PUT', `/api/members/${p.id}/tier`, { tier: 'aanhang' })).status < 300, 'setup: aanhang');
  for (const p of [L, O]) check((await call(p, 'POST', '/api/band/leave')).status === 200, 'setup: left the band');
  cli('grant', '-account', String(O.acct));
  sql('UPDATE accounts SET probation_off=unixepoch()');
  // Two songs, a set, a confirmed gig in six days with Vera's leerlijst (a rehearsal comes after her chapter).
  const songs = [];
  for (const t of ['Zomerregen', 'Nachtbus naar huis']) songs.push((await call(A, 'POST', '/api/songs', { body: `Title: ${t}\nKey: G\n\n[Couplet]\nG        D\nla la la la\n` })).j.id);
  const sl = (await call(A, 'POST', '/api/setlists', { name: 'Live aan de kade', items: songs.map(song => ({ song })) })).j;
  check((await call(A, 'POST', '/api/planner/events', { day: DAY(6), part: 'avond', kind: 'optreden', state: 'bevestigd', place: 'De Kade', setlist: sl.id })).status === 201, 'setup: the gig with its set');
  check((await call(A, 'POST', '/api/leerlijsten', { member: V.id })).status === 200, 'setup: Vera’s leerlijst for the gig');
  // Dirk coaches De Wolven (E97): Anna invites him as coach.
  const D = await page(BASE);
  await D.size(1440, 900);
  const coachLink = (await call(A, 'POST', '/api/invites', { tier: 'coach', for: 'Dirk' })).j?.path;
  check(!!coachLink, 'setup: an invite as coach');
  await D.join(BASE + coachLink, 'Dirk');
  check((await call(D, 'GET', '/api/me')).j?.coach === true, 'setup: Dirk is the band’s coach');
  ppl.Dirk = D;

  // ---------- Voor jou per role (§4.11): the server's order, and the list shows the chapters it has in that order ----------
  const want = { Vera: ['invallen'], Dirk: ['coachen', 'set', 'opnemen'], Joris: ['aanhang'], Lina: ['zonder-band', 'account'], Olaf: ['server', 'account'] };
  for (const [name, list] of Object.entries(want)) {
    const p = ppl[name];
    await p.go('/');
    const s = await tour(p);
    check(JSON.stringify(s.for_you) === JSON.stringify(list), `${name}: Voor jou is ${list.join(', ')}`, s.for_you);
    const shown = await book(p);
    // Jij en je account (F14) is a chapter for everyone, with or without a band: the list shows all of Voor jou.
    check(JSON.stringify(shown) === JSON.stringify(list), `${name}: the list shows Voor jou in that order`, shown);
    await p.ev(`document.querySelector('#tourBook')?.close()`);
  }
  check(JSON.stringify((await tour(L, '?place=scene')).for_you) === '["avond","zonder-band"]', 'Lina in Scene: Een avond organiseren first');
  const inScene = await book(L, '/scene/spelen');
  check(inScene[0] === 'avond', 'Lina opens the list on the Uitagenda: Een avond organiseren on top', inScene);
  await L.ev(`document.querySelector('#tourBook')?.close()`);
  check(!(await tour(H)).for_you.includes('hoognodige'), 'Henk (lid): Het hoognodige is not in his list until he chooses it');
  check(!(await tour(A)).for_you.some(x => ['invallen', 'aanhang', 'server'].includes(x)), 'Anna (founder): no role chapter of others');

  // ---------- 15 Invallen: Vera, 390 then 1440 ----------
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await V.size(w, h);
    const list = await book(V);
    check(list[0] === 'invallen', `${w}: Vera’s list starts with Invallen`, list);
    await start(V, 'invallen');
    let s = await step(V, 'invallen', 0);
    check(s.count === count('tour.chInvallen', 1, 4) && s.path.endsWith('/vandaag'), `${w} 15.1: on Vandaag, 1 of 4 (the step for an empty set is not counted)`, s);
    check(await V.until(`const r=document.querySelector('#appTour .tourRing').getBoundingClientRect(),t=document.querySelector('#tLeren').getBoundingClientRect();return t.left>=r.left-1&&t.right<=r.right+1&&t.top>=r.top-1`), `${w} 15.1: the ring is around Leren voor`);
    check(s.text.includes(nl['tour.inv1Lead']) && await noExample(V), `${w} 15.1: her real leerlijst, no example`);
    await shot(V, `inv-${w}-1`);
    await next(V);
    s = await step(V, 'invallen', 2);
    check(/\/afspraak\/\d+$/.test(s.path) && s.count === count('tour.chInvallen', 2, 4) && await noExample(V), `${w} 15.2: the gig’s own page, 2 of 4`, s);
    await next(V);
    s = await step(V, 'invallen', 3);
    check(new RegExp(`/liedjes/(${songs.join('|')})$`).test(s.path) && await V.ev(`return document.querySelector('#appTour').dataset.kind==='probeer'&&document.querySelector('#appTour [data-next]').textContent===${JSON.stringify(nl['tour.cardSkip'])}`),
      `${w} 15.3: a song of her leerlijst; a try step offers Sla over`, s);
    await V.click('#sLinks [data-play]');
    check(await V.until(`return document.querySelector('#tourTry').textContent===${JSON.stringify(nl['tour.inv3Done'])}&&document.querySelector('#appTour [data-next]').textContent===${JSON.stringify(nl['tour.next'])}`),
      `${w} 15.3: after Luisteren the card confirms and offers Volgende`);
    await next(V);
    s = await step(V, 'invallen', 4);
    check(s.path.endsWith('/setlijsten/' + sl.id) && s.count === count('tour.chInvallen', 4, 4) && await noExample(V), `${w} 15.4: the gig’s set, Podium and Meer, 4 of 4`, s);
    check(s.text.includes(`${nl['rail.ik']} → ${nl['dep.title']}`), `${w} 15.4: names Ik → Invalwerk, where she keeps what she got`, s.text);
    check(await V.ev(`return document.querySelector('#appTour [data-real]').textContent===${JSON.stringify(nl['tour.cardReal'].replace('{action}', nl['tour.invReal']))}`), `${w} 15.4: Nu echt: je leerlijst openen`);
    await shot(V, `inv-${w}-4`);
    if (w === 390) { await next(V); check(await V.until(`return !document.querySelector('#appTour')`), '390: Klaar ends the chapter') }
    else {
      await V.click('#appTour [data-real]');
      check(await V.until(`return !document.querySelector('#appTour')&&location.pathname.endsWith('/oefenen')`, 8000), '1440: Nu echt opens her leerlijst on Oefenen', await V.ev('return location.pathname'));
    }
  }
  check((await tour(V)).chapters.some(c => c.chapter === 'invallen' && c.done_at), 'Invallen is ticked in her account');

  // ---------- 19 Coachen: Dirk, 1440 then 390 (E97 on master) ----------
  // The band has its set and no recording yet: the take of 19.3 is the example, marked Voorbeeld.
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await D.size(w, h);
    const list = await book(D);
    check(list[0] === 'coachen', `${w}: Dirk’s list starts with Coachen`, list);
    await start(D, 'coachen');
    let s = await step(D, 'coachen', 0);
    check(s.count === count('tour.chCoachen', 1, 4) && s.path.endsWith('/vandaag') && s.text.includes(nl['tour.coach1Lead']), `${w} 19.1: Jouw bands on Vandaag, 1 of 4`, s);
    check(await D.until(`const r=document.querySelector('#appTour .tourRing').getBoundingClientRect(),t=document.querySelector('#vToday.active #tCoach')?.getBoundingClientRect();return !!t&&t.left>=r.left-1&&t.right<=r.right+1&&t.top>=r.top-1`),
      `${w} 19.1: the ring is around the tile Coaching`);
    // The take of 19.3 is an example (the band shared none), so the strip stays for the chapter; this step is real.
    check(await D.ev(`return !document.querySelector('.view.active .vbchip,.view.active [data-vb]')&&!/9007199254740\\d{3}/.test(location.href)`), `${w} 19.1: his real bands, no example on them`);
    await shot(D, `coach-${w}-1`);
    await next(D);
    s = await step(D, 'coachen', 1);
    check(s.path.endsWith('/setlijsten') && s.count === count('tour.chCoachen', 2, 4) && await D.ev(`return !document.querySelector('.view.active .vbchip,.view.active [data-vb]')`), `${w} 19.2: the band’s sets, its own set, no example, 2 of 4`, s);
    check(await D.until(`const r=document.querySelector('#appTour .tourRing').getBoundingClientRect(),t=document.querySelector('#vSets.active [data-id="${sl.id}"]')?.getBoundingClientRect();return !!t&&t.left>=r.left-1&&t.right<=r.right+1&&t.top>=r.top-1`),
      `${w} 19.2: the ring is around the set Live aan de kade`);
    await next(D);
    s = await step(D, 'coachen', 2);
    check(/\/opnames\/9007199254740\d{3}$/.test(s.path) && s.count === count('tour.chCoachen', 3, 4) && await D.ev(`return document.querySelector('#appTour').dataset.kind==='probeer'&&document.querySelector('#appTour [data-next]').textContent===${JSON.stringify(nl['tour.cardSkip'])}`),
      `${w} 19.3: no recording yet: the example take; a try step offers Sla over`, s);
    check(await D.until(`return !!document.querySelector('#vRec.active .vbchip')`), `${w} 19.3: the example take is marked Voorbeeld`);
    await D.click('#vRec.active #rCms [data-a=cmnew]');
    check(await D.until(`return !!document.querySelector('#vRec.active #rCms textarea')&&document.querySelector('#tourTry').textContent===${JSON.stringify(nl['tour.coach3Done'])}&&document.querySelector('#appTour [data-next]').textContent===${JSON.stringify(nl['tour.next'])}`),
      `${w} 19.3: Opmerking hier opens the remark at that moment; the card confirms and offers Volgende`);
    await shot(D, `coach-${w}-3`);
    await next(D);
    s = await step(D, 'coachen', 3);
    check(s.path.endsWith('/setlijsten/' + sl.id) && s.count === count('tour.chCoachen', 4, 4) && s.text.includes(nl['setlist.lesson']), `${w} 19.4: the set, the lesbrief named, 4 of 4`, s);
    // A coach makes the lesbrief himself (band leader's decision, 23 Dec 2026): the card says where, and Meer holds it.
    check(s.text.includes(nl['tour.coach4You'].replace('{meer}', nl['rail.more']).replace('{lesbrief}', nl['setlist.lesson'])) && !s.text.includes(nl['tour.coach4Lid'].split(' {')[0]),
      `${w} 19.4: the card says he makes it under Meer → Lesbrief`, s);
    check(await D.ev(`return !!document.querySelector('#vSets.active #lOptions [data-a=lesbrief]')`), `${w} 19.4: the set’s Meer offers him Lesbrief`);
    check(await D.ev(`return document.querySelector('#appTour [data-real]:not([hidden])')?.textContent===${JSON.stringify(nl['tour.cardReal'].replace('{action}', nl['tour.coachReal']))}`), `${w} 19.4: Nu echt: naar je bands`);
    await shot(D, `coach-${w}-4`);
    if (w === 1440) { await next(D); check(await D.until(`return !document.querySelector('#appTour')`), '1440: Klaar ends Coachen') }
    else {
      await D.click('#appTour [data-real]');
      check(await D.until(`return !document.querySelector('#appTour')&&location.pathname.endsWith('/vandaag')&&!!document.querySelector('#vToday.active #tCoach')&&!document.querySelector('.vbchip')`, 10000), '390: Nu echt opens his bands on Vandaag, no example left', await D.ev('return location.pathname'));
    }
  }
  check((await tour(D)).chapters.some(c => c.chapter === 'coachen' && c.done_at), 'Coachen is ticked in his account');

  // ---------- 16 Het hoognodige: Henk, 390 and 1440 ----------
  // One set per gig (M18): the gig holds the set, so the rehearsal links its own copy.
  const rehearsal = await call(A, 'POST', '/api/planner/events', { day: DAY(3), part: 'avond', kind: 'repetitie', state: 'voorstel', setlist: sl.id });
  check(rehearsal.status === 201 && rehearsal.j.setlist > 0, 'setup: a rehearsal proposed in three days');
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await H.size(w, h);
    await book(H);
    await start(H, 'hoognodige');
    let s = await step(H, 'hoognodige', 0);
    check(/\/afspraak\/\d+$/.test(s.path) && s.count === count('tour.chHoognodige', 1, 3), `${w} 16.1: the real rehearsal, 1 of 3`, s);
    const look = await H.ev(`const d=document.querySelector('#appTour');const small=[...d.querySelectorAll('.tourCard *, .tourStrip *')].filter(e=>e.getClientRects().length&&[...e.childNodes].some(n=>n.nodeType===3&&n.textContent.trim())).filter(e=>parseFloat(getComputedStyle(e).fontSize)<18).map(e=>e.tagName+':'+getComputedStyle(e).fontSize);
      return {simple:d.classList.contains('simple'),small,edge:parseFloat(getComputedStyle(d.querySelector('.tourRing')).borderTopWidth)}`);
    check(look.simple && !look.small.length && look.edge >= 8, `${w} 16: letters of at least 18 px and a thick edge`, look);
    check(JSON.stringify(await buttons(H)) === JSON.stringify([nl['tour.cardSkip']]), `${w} 16.1: one button (Sla over until he tries)`, await buttons(H));
    // Kom je?'s one home is the day sheet (I09): the line on the date page opens it; one button on the card all along.
    await H.click('#vAfspraak [data-b=kom] .afkomline');
    check(await H.until(`return !!document.querySelector('#insp:not([hidden]) #inspB .plkom [data-ans="kan"]')`, 6000), `${w} 16.1: the Kom je? line opens the day sheet`);
    check(JSON.stringify(await buttons(H)) === JSON.stringify([nl['tour.cardSkip']]), `${w} 16.1: with the sheet open, still one button`, await buttons(H));
    // A2 FT-4: on the band's real date the answer is saved, not thrown away (390 Kan, 1440 Kan niet: a second Kan would clear it).
    const ans = w === 390 ? 'kan' : 'niet';
    await H.click(`#inspB .plkom [data-ans="${ans}"]`);
    check(await H.until(`return document.querySelector('#tourTry').textContent===${JSON.stringify(nl['tour.ess1Done'])}`), `${w} 16.1: answered, the card says it is in`, await H.ev(`return document.querySelector('#tourTry')?.textContent`));
    const saved = await H.until(`const r=await (await fetch('/api/planner?from=${DAY(0)}&to=${DAY(10)}')).json();return (r.availability||[]).find(a=>a.member===${H.id}&&a.day==='${DAY(3)}')?.answer===${JSON.stringify(ans)}`, 6000);
    check(!!saved, `${w} 16.1: the answer is on the server at once (${ans})`);
    check(JSON.stringify(await buttons(H)) === JSON.stringify([nl['tour.next']]), `${w} 16.1: still one button`, await buttons(H));
    await shot(H, `ess-${w}-1`);
    if (shots) { await H.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] }); await shot(H, `ess-${w}-1-dark`); await H.send('Emulation.setEmulatedMedia', { features: [] }) }
    await next(H);
    s = await step(H, 'hoognodige', 1);
    check(s.path.endsWith('/setlijsten/' + rehearsal.j.setlist) && s.text.includes(nl['songs.print']), `${w} 16.2: the set of that date, with Afdrukken named`, s);
    await next(H);
    s = await step(H, 'hoognodige', 2);
    check(s.path.endsWith('/ik/agenda') && s.text.includes(nl['firstday.subscribe']), `${w} 16.3: In je eigen agenda`, s);
    check(JSON.stringify(await buttons(H)) === JSON.stringify([nl['tour.cardDone']]), `${w} 16.3: one button to the end, Klaar (no Nu echt, no next chapter)`, await buttons(H));
    await next(H);
    check(await H.until(`return !document.querySelector('#appTour')`), `${w} 16: Klaar ends it`);
  }
  const av = await call(H, 'GET', `/api/planner?from=${DAY(0)}&to=${DAY(10)}`);
  check((av.j?.availability ?? []).some(a => a.member === H.id && a.day === DAY(3) && a.answer === 'niet'), 'the answer from the tour stays after it ended (A2 FT-4)', av.j?.availability);
  check(JSON.stringify((await tour(H)).for_you) === '["hoognodige"]', 'Henk chose only the essentials: Voor jou is Het hoognodige');

  // ---------- 17 Aanhang: Joris, 390 ----------
  await J.size(390, 844);
  await book(J);
  await start(J, 'aanhang');
  let s = await step(J, 'aanhang', 0);
  check(s.path.endsWith('/vandaag') && s.text.includes(nl['firstday.imIn']), '17.1: the real gig on Vandaag, Ja, ik kom named', s);
  await next(J);
  s = await step(J, 'aanhang', 1);
  check(s.path.endsWith('/opnames') && await J.until(`return !!document.querySelector('#vRec.active .vbchip')`), '17.2: no shared recording yet: an example, marked Voorbeeld', s);
  await shot(J, 'fan-390-2');
  await next(J);
  s = await step(J, 'aanhang', 2);
  check(/\/overleg/.test(s.path) && s.count === count('tour.chAanhang', 3, 3), '17.3: Overleg (their channel, else their Inbox), 3 of 3', s);
  await next(J);
  check(await J.until(`return !document.querySelector('#appTour')`) && await J.until(`return !document.querySelector('.vbchip')`), '17: Klaar, and the example is gone');

  // ---------- 18 Een avond organiseren: Lina without a band, the example evening, 1440 ----------
  await L.size(1440, 900);
  await book(L, '/scene/spelen');
  await start(L, 'avond');
  s = await step(L, 'avond', 0);
  check(s.path.endsWith('/scene/spelen') && s.text.includes(nl['uiScene.eenAvondOrganiseren']), '18.1: the Uitagenda, Een avond organiseren', s);
  await next(L);
  s = await step(L, 'avond', 1);
  check(/\/scene\/9007199254740801$/.test(s.path) && await L.until(`return !!document.querySelector('#vScene.active .vbchip')&&!!document.querySelector('#scPublic')`), '18.2: the example evening as its host: Openbaar, marked Voorbeeld', s);
  await shot(L, 'avond-1440-2');
  await next(L);
  s = await step(L, 'avond', 2);
  check(await L.ev(`return document.querySelectorAll('#scRsvps li').length===7&&document.querySelectorAll('#scPool li').length===3`), '18.3: seven sign-ups by role and the pool', s);
  await next(L);
  s = await step(L, 'avond', 3);
  await L.ev(`const d=document.querySelector('#scNight');d.open=true`);
  const before = await L.ev(`return document.querySelector('#scNight .nightpair strong')?.textContent`);
  await L.click('#scNight [data-step="1"]');
  check(await L.until(`return document.querySelector('#tourTry').textContent===${JSON.stringify(nl['tour.avond4Done'])}&&document.querySelector('#scNight .nightpair strong')?.textContent!==${JSON.stringify(before)}`),
    '18.4: Volgende on the night list moves on, only on this screen', before);
  await next(L);
  s = await step(L, 'avond', 4);
  check(s.count === count('tour.chAvond', 5, 5) && await L.ev(`return document.querySelector('#scSamen h3').textContent.includes(${JSON.stringify(nl['chatlabels.play'])})`), '18.5: Nog eens spelen?, 5 of 5', s);
  await L.click('#appTour [data-real]');
  check(await L.until(`return !document.querySelector('#appTour')&&location.search.includes('organiseren=1')&&!document.querySelector('.vbchip')&&!document.body.textContent.includes('Open jam · Voorbeeld')`, 10000),
    '18: Nu echt opens the real form, no example left', await L.ev('return location.pathname+location.search'));
  // Her own evening: real wins.
  const night = await call(L, 'POST', '/api/scene/avonden', { visibility: 'hub', day: DAY(9), part: 'avond', start: '20:00', region: 'utrecht', venue: 'Café De Hoek', city: 'Zeist', kind: 'jam', blurb: 'Iedereen welkom', instruments: { gitaar: 2 }, public: true });
  check(night.status === 201, 'Lina makes her own evening', night);
  const st = await tour(L);
  check(st.host_event === night.j.id && st.for_you[0] === 'avond', 'a host: her evening, and Een avond organiseren first', st);
  await book(L, '/scene/spelen');
  await start(L, 'avond');
  await step(L, 'avond', 0);
  await next(L);
  s = await step(L, 'avond', 1);
  check(s.path.endsWith('/scene/' + night.j.id) && await noExample(L), '18.2 for a host: her real evening, no example', s);
  await L.click('#appTour [data-later]');
  check(await L.until(`return !document.querySelector('#appTour')`), 'Later verder');

  // ---------- 20 Zonder band: Lina, 390 ----------
  await L.size(390, 844);
  await book(L);
  await start(L, 'zonder-band');
  s = await step(L, 'zonder-band', 0);
  check(s.path.endsWith('/ik/muzikantkaart') && s.text.includes(nl['firstcard.show']), '20.1: her Muzikantkaart, Mijn Muzikantkaart laten zien', s);
  await next(L);
  s = await step(L, 'zonder-band', 1);
  check(s.text.includes(nl['firstsub.list']), '20.2: the Invallerlijst', s);
  await next(L);
  s = await step(L, 'zonder-band', 2);
  check(/\/scene/.test(s.path), '20.3: jams and the prikbord', s);
  await next(L);
  s = await step(L, 'zonder-band', 3);
  check(s.path.endsWith('/vandaag') && s.text.includes(nl['firstday.code']) && s.count === count('tour.chZonderBand', 4, 4), '20.4: Bij een band komen, Code invullen', s);
  await shot(L, 'zb-390-4');
  await next(L);
  check(await L.until(`return !document.querySelector('#appTour')`), '20: Klaar');

  // ---------- 21 Een server beheren: Olaf, 1440 then 390: never an example ----------
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await O.size(w, h);
    if (w === 1440) {
      await O.go('/beheer');
      check(await O.until(present('#vAdmin.active #admSetup'), 10000), 'Beheer’s Overzicht shows Server inrichten', await O.ev(`return [location.pathname+location.search,document.querySelector('#vAdmin')?.className,document.querySelector('#admWrap')?.textContent.slice(0,300)]`));
    }
    await book(O);
    await start(O, 'server');
    for (let i = 0; i < 5; i++) {
      s = await step(O, 'server', i);
      check(s.path?.endsWith('/beheer') && s.count === count('tour.chServer', i + 1, 5) && await noExample(O), `${w} 21.${i + 1}: Beheer, ${i + 1} of 5, no example`, s);
      // 21.1 · Server inrichten: the ring on its head and the Basis card, not on the Uitbreidingen below.
      if (i === 0) check(await O.until(`const r=document.querySelector('#appTour .tourRing');if(!r||r.hidden)return false;const a=r.getBoundingClientRect();
        const basis=document.querySelector('#admSetup [data-journey=basis]')?.getBoundingClientRect(),ext=document.querySelector('#admSetup [data-extensions]')?.getBoundingClientRect();
        const head=document.querySelector('#admSetup > details > summary')?.getBoundingClientRect(),row=document.querySelector('#admSetup [data-journey=basis] .admrow')?.getBoundingClientRect();
        // The ring on Server inrichten's head and the Basis card's own head ("3 van 5"), from the head down; never on the Uitbreidingen.
        return !!basis&&!!head&&!!row&&a.top<=head.top+1&&a.top>=head.top-12&&row.left>=a.left-1&&row.right<=a.right+1&&row.bottom<=a.bottom+1&&a.bottom<=basis.bottom+12&&(!ext||ext.top>=a.bottom-1)`, 6000),
        `${w} 21.1: the ring on Server inrichten’s head and its Basis card (3 van 5), not on the Uitbreidingen`, await O.ev(`const f=e=>{const r=e?.getBoundingClientRect();return r&&[r.left,r.top,r.width,r.height].map(Math.round)};return {ring:f(document.querySelector('#appTour .tourRing')),basis:f(document.querySelector('#admSetup [data-journey=basis]')),ext:f(document.querySelector('#admSetup [data-extensions]'))}`));
      if (i === 0 || i === 1) await shot(O, `srv-${w}-${i + 1}`);
      await next(O);
    }
    check(await O.until(`return !document.querySelector('#appTour')`), `${w} 21: Klaar`);
  }

  // ---------- M71: a slow phone. Every read of the app answers after 3.2 s, past the plan's 2.5 s
  // look: the chapter still counts all five steps (it once shrank, down to "1 van 1") ----------
  await O.size(390, 844);
  await book(O);
  await O.ev(`if(!window.__slowFetch){const f=window.fetch.bind(window);window.__slowFetch=1;window.fetch=async(u,o)=>{const p=String(u&&u.url||u);if(p.startsWith('/api/')&&(!o||!o.method||o.method==='GET'))await new Promise(r=>setTimeout(r,3200));return f(u,o)}}`);
  await start(O, 'server');
  s = await step(O, 'server', 0, 30000);
  check(s.path?.endsWith('/beheer') && s.count === count('tour.chServer', 1, 5), 'M71 390 slow reads: Een server beheren still counts 1 of 5', s);
  for (let i = 1; i < 5; i++) { await next(O); s = await step(O, 'server', i, 30000) }
  check(s.count === count('tour.chServer', 5, 5), 'M71 390 slow reads: the last step is 5 of 5, none dropped', s);
  await next(O);
  check(await O.until(`return !document.querySelector('#appTour')`, 15000), 'M71: Klaar');
  finish();
} catch (e) { finish(e) }
