// Begin hier per role (UX §4ad, startbegin.go, beginhier.ts), at 390 and 1440.
//   - Anna starts De Wolven: Begin hier · oprichter, "0 van 6", six rows that
//     say what to do. On day 45 of the band, still without members, the list
//     is still there (no term).
//   - She plans a rehearsal, makes a setlist and sets her instruments: the rows
//     tick themselves off, "3 van 6", the ticked rows grey and struck through
//     at the bottom.
//   - Kees joins a band with one song: Begin hier · lid, with Zet er een liedje
//     in, of stel er een voor; Stel een datum voor is left out (Anna planned
//     one) and does not count.
//   - W33: Anna links a set to a rehearsal: Kees, new before his first
//     rehearsal, gets Bekijk de set voor de repetitie van {dag}; it opens that
//     set and ticks itself off.
//   - Zeg of je komt (I09: Kom je? lives only on the day sheet): the row opens
//     the day sheet over Vandaag, as Straks's Kom je? line does.
//   - Niet meer tonen with Ongedaan maken; hidden again, and on his second
//     device the list stays away. Hulp (/hulp, F18) brings it back.
//   - Hoe? on a row starts that row's chapter of the tour (F18 wires it).
//   - Ivo, invaller: Zorg dat je er weer in komt. As aanhang: Krijg een seintje.
//   - Ivo as coach (F21, design I20 §8.8): Begin hier · coach with the bands
//     he coaches (done once opened), and Reageer op een take of stuur een
//     lesbrief, each with Hoe? (chapter 19). The set row is left out without
//     a rehearsal set. Making a Lesbrief ticks the last row off: Klaar.
// usage: node test/e2e/beginhier.mjs <baseURL> <founder invite> <member invite> <member invite> <db>   (see runner.mjs)
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { page, check, finish, browserSend, sleep } from './cdp.mjs';

const [BASE, FOUNDER, KEES, IVO, DB] = process.argv.slice(2);
const SHOTS = process.env.E2E_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const sql = q => execFileSync('sqlite3', [DB, q], { encoding: 'utf8' }).trim();
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'X-Akkoord':'1','Content-Type':'application/json'}${body ? `,body:${JSON.stringify(JSON.stringify(body))}` : ''}});let j=null;try{j=await r.json()}catch{}return {status:r.status,j}`);
const day = n => { const d = new Date(Date.now() + n * 864e5); return d.toISOString().slice(0, 10) };
// The Begin hier tile of the tab's band, as the page shows it.
const list = p => p.ev(`const b=document.querySelector('#vToday.active #jdBegin');if(!b)return null;
  return {kind:b.dataset.list,head:b.querySelector('h3').textContent,count:b.querySelector('.bgcount')?.textContent,bar:!!b.querySelector('.bgbar i'),
    rows:[...b.querySelectorAll('a[data-kind]')].map(a=>a.dataset.kind+(a.hasAttribute('data-done')?'+':'')),text:b.textContent.replace(/\\s+/g,' '),
    small:[...b.querySelectorAll('a[data-kind]')].filter(a=>a.getBoundingClientRect().height<44).length,
    wide:b.scrollWidth>b.clientWidth+1}`);
const today = async p => { await p.go('/vandaag'); await p.until(`return !!document.querySelector('#vToday.active .tkop')`, 10000) };

try {
  // ---- Anna founds De Wolven (390) ----
  const A = await page(BASE);
  await A.size(390, 844);
  await A.join(FOUNDER, 'Anna');
  await today(A);
  let a = await A.until(`return document.querySelector('#vToday.active #jdBegin')&&document.querySelector('#jdBegin .bgcount')`, 10000) && await list(A);
  check(a?.kind === 'founder' && a.head === 'Begin hier · oprichter' && a.count === '0 van 6' && a.bar,
    'founder: Begin hier · oprichter, 0 van 6 with a bar', a);
  check(a?.rows.join() === 'begin_invite,begin_songs,roles,begin_plan,begin_setlist,begin_record', 'founder: the six rows of §8.2 in order (M47: Nodig je band uit first)', a?.rows);
  check(/Zet jullie liedjes erin/.test(a?.text) && /Nodig je band uit/.test(a?.text) && /Neem een repetitie op/.test(a?.text) && a.small === 0 && !a.wide,
    'founder: the rows say what to do, every row a 44 px target, nothing wider than the tile', a);
  if (SHOTS) await A.shot(`${SHOTS}/beginhier-founder-390.png`);

  // Day 45, still alone: the list stays (no term).
  sql(`UPDATE workspaces SET created_at=created_at-45*86400; UPDATE members SET created_at=created_at-45*86400; UPDATE accounts SET created_at=created_at-45*86400`);
  await today(A);
  a = await A.until(`return document.querySelector('#vToday.active #jdBegin .bgcount')`, 8000) && await list(A);
  check(a?.kind === 'founder' && a.count === '0 van 6', 'a founder on day 45 without members still sees the list', a);

  // Doing it ticks it off: a rehearsal, a setlist, her instruments.
  const song = await call(A, 'POST', '/api/songs', { body: 'Title: Riet langs de rivier\nKey: C\n\n[Intro]\nC G\n' });
  check(song.status === 201 || song.status === 200, 'a song', song.status);
  check((await call(A, 'POST', '/api/planner/events', { day: day(5), part: 'avond', kind: 'repetitie', start: '20:00', state: 'bevestigd' })).status === 201, 'a rehearsal planned');
  check((await call(A, 'POST', '/api/setlists', { name: 'Winter', items: [{ song: song.j.id }] })).status === 201, 'a setlist made');
  check((await call(A, 'PUT', '/api/planner/roles', { roles: ['gitaar'] })).status < 300, 'her instruments set');
  await A.size(1440, 900);
  await today(A);
  a = await A.until(`return document.querySelector('#vToday.active #jdBegin .bgcount')?.textContent==='3 van 6'`, 8000) && await list(A);
  check(a?.count === '3 van 6' && a.rows.join() === 'begin_invite,begin_songs,begin_record,roles+,begin_plan+,begin_setlist+',
    '3 van 6: the three done rows ticked at the bottom', a);
  check(await A.ev(`const d=document.querySelector('#jdBegin a[data-kind=roles] b'),o=document.querySelector('#jdBegin a[data-kind=begin_songs] b');
    const s=getComputedStyle(d);return s.textDecorationLine.includes('line-through')&&s.color!==getComputedStyle(o).color&&!getComputedStyle(o).textDecorationLine.includes('line-through')`),
    'a done row is grey and struck through, an open one is not');
  // Hoe? (F18): the row's chapter of the tour; the line on Vandaag is about learning, the tile about doing.
  check(await A.ev(`return !document.querySelector('#jdBegin [data-tour-start]')&&!!document.querySelector('#jdBegin a[data-kind=begin_songs]')?.parentElement.querySelector('[data-how]')`),
    'Begin hier has no Rondleiding button of its own; an open row has Hoe?', await A.ev(`return document.querySelector('#jdBegin')?.outerHTML.slice(0,400)`));
  if (SHOTS) await A.shot(`${SHOTS}/beginhier-founder-1440.png`);

  // ---- Kees joins a band with one song (390) ----
  const K = await page(BASE);
  await K.size(390, 844);
  await K.join(KEES, 'Kees');
  await today(K);
  let k = await K.until(`return document.querySelector('#vToday.active #jdBegin .bgcount')`, 10000) && await list(K);
  check(k?.kind === 'lid_few' && k.head === 'Begin hier · lid' && k.rows[0] === 'begin_add' && /Zet er een liedje in, of stel er een voor/.test(k.text),
    'lid in a band with few songs: Begin hier · lid opens with add or propose', k);
  check(k && !k.rows.includes('begin_date') && k.count === `0 van ${k.rows.length}` && k.rows.includes('recovery') && k.rows.includes('roles'),
    'Stel een datum voor is left out once Anna planned one, and does not count', k);
  if (SHOTS) await K.shot(`${SHOTS}/beginhier-lid-390.png`);
  // W33: the set row for the next rehearsal, not only for a gig.
  const winter = (await call(A, 'GET', '/api/setlists')).j.find(x => x.name === 'Winter');
  const first = (await call(A, 'POST', '/api/planner/events', { day: day(3), part: 'avond', kind: 'repetitie', start: '19:30', state: 'bevestigd', setlist: winter?.id })).j;
  check(first?.id && winter?.id, 'Anna plans a rehearsal with the Winter set', first);
  await today(K);
  const setRow = `#jdBegin a[data-kind=begin_set][href$="/setlijsten/${winter?.id}"]`;
  check(await K.until(`return !!document.querySelector('${setRow}')`, 8000), 'Kees: Begin hier has the set row for the rehearsal', (await list(K))?.rows);
  const sr = await K.ev(`const a=document.querySelector('${setRow}');return {t:a.textContent.replace(/\\s+/g,' '),h:Math.round(a.getBoundingClientRect().height),r:a.getBoundingClientRect().right<=innerWidth+1}`);
  check(/Bekijk de set voor de repetitie van/.test(sr.t) && /Winter/.test(sr.t) && sr.h >= 44 && sr.r, 'the row says it is the rehearsal\'s set, names it, 44 px, fits', sr);
  if (SHOTS) for (const [w, h] of [[390, 844], [1440, 900]]) for (const dark of [false, true]) {
    await K.size(w, h); await K.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] }); await sleep(300);
    await K.ev(`document.querySelector('#jdBegin')?.scrollIntoView({block:'center'})`); await sleep(150);
    await K.shot(`${SHOTS}/w33-begin-set-${w}-${dark ? 'dark' : 'light'}.png`);
  }
  await K.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] }); await K.size(390, 844); await sleep(200);
  await K.click(setRow);
  check(await K.until(`return location.pathname.endsWith('/setlijsten/${winter?.id}')`, 8000), 'the row opens the rehearsal\'s set', await K.ev(`return location.pathname`));
  // The set page tells the server it was opened once it has drawn (setlists.ts): wait for that, then Vandaag.
  await K.until(`const s=await (await fetch('/api/me/start')).json();return !!s.begin?.rows?.some(r=>r.kind==='begin_set'&&r.done)`, 8000);
  await today(K);
  check(await K.until(`return !!document.querySelector('#jdBegin a[data-kind=begin_set][data-done]')`, 8000), 'opening the set ticks the row off', (await list(K))?.rows);
  check((await call(A, 'DELETE', `/api/planner/events/${first.id}?rev=${first.rev}`)).status === 204, 'that rehearsal is removed again (the coach part wants none with a set)');
  await today(K);
  // Zeg of je komt: Anna's rehearsal asks his answer. Asked once on Vandaag (leader 23 Dec, S49): while Straks's
  // Kom je? line asks the same date, with Kan and Kan niet, Begin hier leaves its row out.
  check(!k?.rows.includes('begin_planner') && await K.ev(`return !!document.querySelector('#tStraks [data-kom-ans=kan][data-day="${day(5)}"]')`),
    'Kees: Straks asks Anna’s rehearsal with Kan and Kan niet, and Begin hier not a second time', k?.rows);
  // With Straks switched off, the row carries Kan and Kan niet, as the push does; the title still opens the day sheet.
  await K.click('#tStraks [data-tmenu]');
  await K.until(`return [...document.querySelectorAll('.pop.ctx [role=menuitem]')].some(b=>/Uitzetten op Vandaag/.test(b.textContent))`, 4000);
  await K.ev(`[...document.querySelectorAll('.pop.ctx [role=menuitem]')].find(b=>/Uitzetten op Vandaag/.test(b.textContent)).click()`);
  await K.until(`return !document.querySelector('#tStraks')&&!!document.querySelector('#jdBegin a[data-kind=begin_planner]')`, 8000);
  k = await list(K);
  check(k?.rows.includes('begin_planner') && /Zeg of je komt/.test(k.text), 'Kees: without Straks, the row Zeg of je komt for Anna’s rehearsal', k?.rows);
  const kanRow = await K.ev(`const r=document.querySelector('#jdBegin a[data-kind=begin_planner]')?.closest('.bgrow');if(!r)return null;const b=[...r.querySelectorAll('button[data-begin-ans]')];return {ans:b.map(x=>x.dataset.beginAns+':'+x.textContent.trim()),how:!!r.querySelector('[data-how]'),tall:b.every(x=>x.getBoundingClientRect().height>=44)}`);
  check(kanRow?.ans.join() === 'kan:Kan,niet:Kan niet' && !kanRow.how && kanRow.tall, 'the row carries Kan and Kan niet (44 px), no Hoe?', kanRow);
  // Visual review (S49): begin-kan at 390 and 1440, light and dark.
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  if (SHOTS) for (const [w, h] of [[390, 844], [1440, 900]]) for (const dark of [false, true]) {
    await K.size(w, h); await K.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] }); await sleep(300);
    await K.ev(`document.querySelector('#jdBegin')?.scrollIntoView({block:'center'})`); await sleep(150);
    await K.shot(`${SHOTS}/s49-begin-kan-${w}-${dark ? 'dark' : 'light'}.png`);
  }
  if (SHOTS) { await K.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] }); await K.size(390, 844); await sleep(300) }
  check(await K.ev(`const b=document.querySelector('#jdBegin button[data-begin-ans=niet]');if(!b)return false;b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return (hit===b||b.contains(hit))&&r.right<=innerWidth&&document.documentElement.scrollWidth<=innerWidth+1`), 'Kan niet is in reach and tappable at 390, nothing runs off the page');
  await K.click('#jdBegin button[data-begin-ans=kan]');
  check(await K.until(`const r=document.querySelector('#jdBegin a[data-kind=begin_planner]')?.closest('.bgrow');return !!r&&r.classList.contains('done')&&!r.querySelector('[data-begin-ans]')`, 6000), 'Kan: the row is ticked off in place, without leaving Vandaag', await K.ev(`return [location.pathname, document.querySelector('#jdBegin a[data-kind=begin_planner]')?.closest('.bgrow')?.outerHTML]`));
  const mine = sql(`SELECT a.answer||' '||a.part FROM availability a JOIN members m ON m.id=a.member_id WHERE m.display_name='Kees' AND a.day='${day(5)}'`);
  check(mine === 'kan avond', 'Kan: the answer is in the planner, the same as the day sheet writes', mine);
  check(await K.ev(`return /Ongedaan/.test(document.getElementById('toast')?.textContent||'')`), 'Kan: a toast says it, with Ongedaan maken');
  await K.ev(`[...document.querySelectorAll('#toast button')].find(b=>/Ongedaan/.test(b.textContent))?.click()`);
  check(await K.until(`return !!document.querySelector('#jdBegin button[data-begin-ans=kan]')`, 6000), 'Ongedaan maken: the question is open again');
  await K.click('#jdBegin a[data-kind=begin_planner]');
  check(await K.until(`return !!document.querySelector('#insp:not([hidden]) #inspB .plkom [data-ans="kan"]')&&location.pathname.endsWith('/vandaag')&&!!document.querySelector('#vToday.active')`, 8000),
    'Zeg of je komt opens the day sheet over Vandaag, with Kom je? on top', await K.ev(`return [location.pathname, !!document.querySelector('#inspB .plkom')]`));
  if (SHOTS) await K.shot(`${SHOTS}/beginhier-kom-390.png`);
  await K.click('#inspX');
  await K.until(`return !!document.querySelector('#insp[hidden]')||!document.querySelector('#insp')`, 4000);
  // Straks back on: the date is asked there again, and the row leaves Begin hier.
  await K.click('#jdHidden [data-unhide]');
  check(await K.until(`return !!document.querySelector('#tStraks [data-kom-ans]')&&!document.querySelector('#jdBegin a[data-kind=begin_planner]')`, 8000), 'Straks back on: Kom je? there, not in Begin hier');

  // Niet meer tonen, Ongedaan maken.
  const hide = async p => {
    await p.click('#jdBegin [data-begin-menu]');
    await p.until(`return [...document.querySelectorAll('.pop.ctx [role=menuitem]')].some(b=>b.textContent.includes('Niet meer tonen'))`, 4000);
    await p.ev(`[...document.querySelectorAll('.pop.ctx [role=menuitem]')].find(b=>b.textContent.includes('Niet meer tonen')).click()`);
  };
  await hide(K);
  check(await K.until(`return !document.querySelector('#vToday.active #jdBegin')&&document.getElementById('toast')?.textContent.includes('Begin hier staat uit voor De Wolven. Terugzetten kan bij Hulp.')`, 6000),
    'Niet meer tonen: the tile goes, the toast names the band and Hulp', await K.ev(`return document.getElementById('toast')?.textContent`));
  await K.ev(`[...document.querySelectorAll('#toast button')].find(b=>b.textContent.includes('Ongedaan maken')).click()`);
  check(await K.until(`return !!document.querySelector('#vToday.active #jdBegin .bgcount')`, 6000), 'Ongedaan maken brings it back');
  await hide(K);
  check(await K.until(`return !document.querySelector('#vToday.active #jdBegin')`, 6000), 'hidden again');

  // His second device: the same account, its own storage.
  const D = await page(BASE);
  const { cookies } = await browserSend('Storage.getCookies', { browserContextId: K.ctx });
  await browserSend('Storage.setCookies', { cookies, browserContextId: D.ctx });
  await D.size(1440, 900);
  await today(D);
  check(await D.until(`return !!document.querySelector('#vToday.active [data-w]')`, 10000) && await D.ev(`return !document.querySelector('#jdBegin')`),
    'Niet meer tonen holds on a second device');
  // Hulp brings it back (/hulp, F18).
  await D.go('/hulp');
  check(await D.until(`const b=document.querySelector('#vHulp.active #hulpBegin:not([hidden]) [data-begin-again]');return b&&b.textContent.includes('De Wolven')&&b.offsetHeight>=44`, 10000),
    'Hulp offers Begin hier weer tonen for De Wolven', await D.ev(`return document.getElementById('hulpBegin')?.outerHTML.slice(0,300)`));
  check(await D.ev(`return !document.getElementById('ikBeginAgain')`), 'Ik no longer carries it: it moved to Hulp');
  await D.click('#hulpBegin [data-begin-again]');
  check(await D.until(`return document.getElementById('hulpBegin')?.hidden`, 6000), 'nothing hidden any more: the Hulp line goes');
  await today(K);
  check(await K.until(`return !!document.querySelector('#vToday.active #jdBegin .bgcount')`, 8000), 'Hulp brought the list back, also on the first device');

  // ---- Ivo: invaller, then aanhang ----
  const I = await page(BASE);
  await I.size(390, 844);
  await I.join(IVO, 'Ivo');
  sql(`UPDATE members SET tier='invaller' WHERE display_name='Ivo'`);
  await today(I);
  let i = await I.until(`return document.querySelector('#vToday.active #jdBegin .bgcount')`, 10000) && await list(I);
  check(i?.kind === 'invaller' && i.head === 'Begin hier · invaller' && i.rows.includes('recovery') && /Zorg dat je er weer in komt/.test(i.text) && i.count === `0 van ${i.rows.length}`,
    'invaller: Begin hier · invaller with Zorg dat je er weer in komt', i);
  sql(`UPDATE members SET tier='aanhang' WHERE display_name='Ivo'`);
  await I.size(1440, 900);
  await today(I);
  i = await I.until(`return document.querySelector('#vToday.active #jdBegin[data-list=aanhang] .bgcount')`, 10000) && await list(I);
  check(i?.kind === 'aanhang' && i.rows.includes('begin_notify') && /Krijg een seintje bij een nieuw optreden/.test(i.text),
    'aanhang: Begin hier with Krijg een seintje bij een nieuw optreden', i);

  // ---- Ivo as coach (F21) ----
  sql(`UPDATE members SET tier='invaller', coach=1 WHERE display_name='Ivo'`);
  await today(I);
  i = await I.until(`return document.querySelector('#vToday.active #jdBegin[data-list=coach] .bgcount')`, 10000) && await list(I);
  check(i?.kind === 'coach' && i.head === 'Begin hier · coach' && i.rows.join() === 'coach_react,coach_bands+' && i.count === '1 van 2' &&
    /Reageer op een take of stuur een lesbrief/.test(i.text) && /Open de bands die je coacht/.test(i.text) && i.small === 0 && !i.wide,
    'coach: Begin hier · coach, the bands opened, the set row left out without a rehearsal set', i);
  check(await I.ev(`return document.querySelector('#jdBegin a[data-kind=coach_react]')?.parentElement.querySelector('[data-how]')?.dataset.how==='19'`),
    'coach: Hoe? on the open row starts chapter 19 (Coachen)');
  const sets = await call(I, 'GET', '/api/setlists');
  const set = (sets.j?.items ?? sets.j ?? [])[0];
  check((await call(I, 'POST', `/api/setlists/${set?.id}/lesbrief`, {})).status === 201, 'the coach makes a Lesbrief of the band’s set');
  await today(I);
  i = await I.until(`return document.querySelector('#vToday.active #jdBegin[data-list=coach] .bgcount')`, 10000) && await list(I);
  check(i?.count === '2 van 2' && /Klaar/.test(i.text), 'the Lesbrief ticks the last row off: Klaar', i);
  finish();
} catch (e) { finish(e) }
