// Browser test of the invaller's learning journey (UX §4ae, "Wat moet ik
// leren voor do 24 dec?", daily, budget 2, visible):
//   - Anna (lid) puts a song on Vera's leerlijst from a setlist row, then
//     makes the whole list. The row and the song page say whose list it is
//     on, for lids only.
//   - Vera (invaller) gets one notice per assignment in her bell (push or
//     mail under "Vragen aan jou" when she allows it): who, how many, for
//     which gig, never a title. The notice opens Oefenen.
//   - On Oefenen the leerlijst is on top with a tick box per song; on the
//     start page "Leren voor {gig}" is the first tile, above the fold at 390.
// Taps are logged per step from the natural trigger.
// usage: node test/e2e/leren.mjs <baseURL> <newBand> <direct1> <db>
import { execFileSync } from 'node:child_process';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, INV, D1, DB] = process.argv.slice(2);
const sql = q => execFileSync('sqlite3', [DB, q], { encoding: 'utf8' }).trim();
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const DAY = n => iso(new Date(Date.now() + n * 864e5));
const path = `return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')`;
const ready = p => p.until(`return document.getElementById('vToday').classList.contains('active')&&!!document.querySelector('#vToday .tkop')`, 9000);
const learnNotices = async p => ((await call(p, 'GET', '/api/notices')).j ?? []).filter(n => n.kind === 'leerlijst');

try {
  const A = await newPage(BASE), V = await newPage(BASE);
  for (const p of [A, V]) await p.size(1440, 900);
  await A.join(INV, 'Anna');
  await V.join(D1, 'Vera');
  sql(`UPDATE members SET tier = 'invaller' WHERE display_name = 'Vera'`);
  const vid = (await call(V, 'GET', '/api/me')).j.id;

  // The gig: "Live aan de kade" with two songs, in six days.
  const songs = [];
  for (const t of ['Zomerregen', 'Nachtbus naar huis']) songs.push((await call(A, 'POST', '/api/songs', { body: `Title: ${t}\nKey: G\n\n[Couplet]\nG        D\nla la la la\n` })).j.id);
  const sl = (await call(A, 'POST', '/api/setlists', { name: 'Live aan de kade', items: songs.map(song => ({ song })) })).j;
  check((await call(A, 'POST', '/api/planner/events', { day: DAY(6), part: 'avond', kind: 'optreden', state: 'bevestigd', place: 'De Kade', setlist: sl.id })).status === 201, 'setup: the gig with its setlist');
  check(!(await learnNotices(V)).length, 'before: nothing about a leerlijst in her bell');

  // ---- Anna: Op leerlijst van… from the setlist row (right click / long press) ----
  await A.go(`/setlijsten/${sl.id}`);
  await A.until(`return !!document.querySelector('#lItems [data-i="0"] a.t')`);
  await A.ev(`const e=document.querySelector('#lItems [data-i="0"] a.t');const r=e.getBoundingClientRect();e.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+10,clientY:r.top+5}))`);
  check(await A.until(`return [...document.querySelectorAll('.pop.ctx [role=menuitem],.pop.ctx button')].some(b=>b.textContent.includes('Op leerlijst van'))`), 'lid: the setlist row has Op leerlijst van…');
  await A.ev(`[...document.querySelectorAll('.pop.ctx [role=menuitem],.pop.ctx button')].find(b=>b.textContent.includes('Op leerlijst van')).click()`);
  check(await A.until(`return !!document.querySelector('dialog.choose [data-choice="${vid}"]')`), 'lid: pick whose list');
  await A.click(`dialog.choose [data-choice="${vid}"]`);
  check(await A.until(`return document.querySelector('#lItems [data-i="0"] .lrnof')?.textContent.includes('op leerlijst van Vera')`), 'lid: the setlist row says op leerlijst van Vera');
  check(await A.ev(`return !document.querySelector('#lItems [data-i="1"] .lrnof')`), 'lid: only on the song that is on it');
  let ns = await learnNotices(V);
  check(ns.length === 1 && ns[0].count === 1 && ns[0].by === 'Anna' && ns[0].alert?.kind === 'requests' && ns[0].alert.path.endsWith('/oefenen') && !/Zomerregen|Nachtbus/.test(ns[0].alert.body),
    'notice: one song, who and where it opens, never a title', ns);
  // The whole list in one action: one notice, replacing the first.
  check((await call(A, 'POST', '/api/leerlijsten', { member: vid })).status === 200, 'lid: makes the whole leerlijst');
  ns = await learnNotices(V);
  check(ns.length === 1 && ns[0].count === 2 && ns[0].day === DAY(6), 'notice: batched, one per assignment action, for the gig', ns);

  // ---- the song page: whose list, lids only ----
  await A.go(`/liedjes/${songs[1]}`);
  check(await A.until(`const b=document.getElementById('sLearnOf');return b&&!b.hidden&&b.textContent.includes('Vera')`), 'lid: the song page says Leerlijst: Vera');
  await V.go(`/liedjes/${songs[1]}`);
  await V.until(`return !!document.getElementById('sTitle')?.textContent`);
  await sleep(400);
  check(await V.ev(`return document.getElementById('sLearnOf').hidden`), 'invaller: no Op leerlijst van… on the song page');
  check((await call(V, 'GET', '/api/leerlijsten/liedjes')).status === 403, 'invaller: whose list a song is on is for lids');

  // ---- Vera at 390: the bell (tap 1), the notice (tap 2) opens Oefenen with tick boxes ----
  await V.size(390, 844);
  await V.go('/');
  await ready(V);
  check(await V.until(`const b=document.getElementById('noticeBtn');return b&&!b.hidden&&/\\d/.test(b.textContent)`), 'trigger: the bell shows a new notice');
  await V.click('#noticeBtn');
  const nid = ns[0].id;
  check(await V.until(`return /Anna zette 2 liedjes op je leerlijst voor het optreden van/.test(document.querySelector('.ntl [data-n="${nid}"]')?.textContent||'')`), 'tap 1: the bell says Anna zette 2 liedjes op je leerlijst voor het optreden van …');
  await V.click(`.ntl [data-n="${nid}"]`);
  check(await V.until(`${path}==='/oefenen'`), 'tap 2: the notice opens Oefenen');
  check(await V.until(`return document.querySelectorAll('#prLearn [data-learn-tick]').length===2`), 'Oefenen: Leren voor … with a tick box per song',
    await V.ev(`return document.getElementById('prLearn').textContent.slice(0,200)`));
  check(await V.ev(`return /Leren voor/.test(document.querySelector('#prLearn h3').textContent)`), 'Oefenen: in her words, Leren voor {gig}');
  check(await V.ev(`const r=document.querySelector('#prLearn [data-learn-tick]').getBoundingClientRect();return r.bottom<=innerHeight&&r.width>0`), 'Oefenen: the first tick box above the fold at 390');
  await V.click(`#prLearn [data-learn-tick="${songs[0]}"]`);
  check(await V.until(`return document.getElementById('prLearnLeft')?.textContent==='1 te gaan'`), 'tap 3: ticked on Oefenen, 1 te gaan');
  check(await V.until(`return (await (await fetch('/api/leerlijst')).json()).items.find(i=>i.song===${songs[0]})?.done===true`), 'Oefenen: the same private tick as on Leden');

  // ---- the start page: Leren voor {gig} first, above the fold at 390 (0 taps to see, 1 to tick) ----
  await V.go('/');
  await ready(V);
  check(await V.until(`return !!document.querySelector('#tLeren')`), 'start: the Leren voor tile');
  check(await V.ev(`return document.querySelector('.tgrid > .tile')?.id==='tLeren'&&document.querySelector('#tLeren .tq').textContent.startsWith('Leren voor')`), 'start: Leren voor {gig} is the first tile');
  check(await V.ev(`const r=document.querySelector('#tLeren [data-learn-tick]').getBoundingClientRect();return r.bottom<=innerHeight&&r.top>0`), 'start: the tick box is above the fold at 390',
    await V.ev(`return document.querySelector('#tLeren').getBoundingClientRect().toJSON()`));
  check(await V.ev(`const c=document.getElementById('jdCatchup');return !c||c.getBoundingClientRect().top>document.getElementById('tLeren').getBoundingClientRect().bottom`), 'start: above Geen nieuwe bandafspraken');
  check(await V.ev(`return document.documentElement.scrollWidth<=392`), 'start: no sideways scroll at 390');
  check(await V.ev(`return document.querySelector('#tLeren .tv').textContent==='1 liedje te gaan'&&document.querySelectorAll('#tLeren [data-learn-tick]').length===1`), 'start: what is left, one tick box');
  await V.click(`#tLeren [data-learn-tick="${songs[1]}"]`);
  check(await V.until(`return document.querySelector('#tLeren .tv')?.textContent==='Alles geleerd'`), 'tap 1: ticked on the start page, Alles geleerd');
  check(await V.until(`return (await (await fetch('/api/leerlijst')).json()).items.every(i=>i.done)`), 'start: the tick is saved');
  await V.size(1440, 900);
  await V.go('/');
  await ready(V);
  await sleep(300);
  check(await V.ev(`return !document.querySelector('#tLeren')`), 'start: once all is learned the tile steps aside');
  finish();
} catch (e) { finish(e) }
