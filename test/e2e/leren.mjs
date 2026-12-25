// Browser test of the invaller's learning journey (UX §4ae, "Wat moet ik
// leren voor do 24 dec?", daily, budget 2, visible):
//   - Anna (lid) puts a song on Vera's leerlijst from a setlist row, then
//     makes the whole list. The row and the song page say whose list it is
//     on, for lids only.
//   - Vera (invaller) gets one notice per assignment in her bell (push or
//     mail under "Vragen aan jou" when she allows it): who, how many, for
//     which gig, never a title. The notice opens Oefenen.
//   - On Oefenen the band's songs are the first group of her one list, with
//     the same tick as her own items, stored once (UX §4ap); on the start
//     page "Leren voor {gig}" is the first tile, above the fold at 390, and
//     only counts and links to that list.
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
  // No list yet is an answer, not an error: the pages that ask for it (the
  // phone badge, Liedjes' rows, the planner) get 200 with null, never a 404.
  const leerAsks = p => p.until(`const s=performance.getEntriesByType('resource').filter(e=>/\\/api\\/(b\\/[a-z0-9-]+\\/)?leerlijst$/.test(new URL(e.name).pathname)).map(e=>e.responseStatus);return s.length&&s`, 6000);
  for (const [p, who] of [[A, 'lid'], [V, 'invaller']]) {
    const seen = [];
    for (const u of ['/vandaag', '/liedjes', '/planner']) { await p.go(u); seen.push(...(await leerAsks(p) || [])) }
    check(seen.length > 0 && seen.every(s => s === 200), `${who} without a list: every leerlijst ask answers 200`, seen);
  }
  check((await call(V, 'GET', '/api/leerlijst')).j === null, 'without a list the answer is null');
  check(await V.ev(`return document.getElementById('learnBadge').hidden`), 'invaller without a list: no learn badge');

  // ---- Anna: Op de werklijst van… from the setlist row (right click / long press) ----
  await A.go(`/setlijsten/${sl.id}`);
  await A.until(`return !!document.querySelector('#lItems [data-i="0"] a.t')`);
  await A.ev(`const e=document.querySelector('#lItems [data-i="0"] a.t');const r=e.getBoundingClientRect();e.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+10,clientY:r.top+5}))`);
  check(await A.until(`return [...document.querySelectorAll('.pop.ctx [role=menuitem],.pop.ctx button')].some(b=>b.textContent.includes('Op de werklijst van'))`), 'lid: the setlist row has Op de werklijst van… (M54)');
  await A.ev(`[...document.querySelectorAll('.pop.ctx [role=menuitem],.pop.ctx button')].find(b=>b.textContent.includes('Op de werklijst van')).click()`);
  check(await A.until(`return !!document.querySelector('dialog.choose [data-choice="${vid}"]')`), 'lid: pick whose list');
  check(await A.ev(`return document.querySelector('dialog.choose [data-choice]')?.textContent.trim().startsWith('Mij (mijn eigen werklijst)')`), 'M54: mij comes first in Op de werklijst van…');
  await A.click(`dialog.choose [data-choice="${vid}"]`);
  check(await A.until(`return document.querySelector('#lItems [data-i="0"] .lrnof')?.textContent.includes('op de werklijst van Vera')`), 'lid: the setlist row says op de werklijst van Vera');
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
  check(await A.until(`const b=document.getElementById('sLearnOf');return b&&b.checkVisibility()&&b.textContent.includes('Vera')`), 'lid: the song page shows Leerlijst: Vera (W30: visible in the study row)');
  await V.go(`/liedjes/${songs[1]}`);
  await V.until(`return !!document.getElementById('sTitle')?.textContent`);
  await sleep(400);
  check(await V.ev(`return !document.getElementById('sLearnOf').checkVisibility()`), 'invaller: no Op de werklijst van… on the song page');
  // W30: the invaller studies from the same row (Bronnen, Werklijst), without the lid's chip.
  check(await V.ev(`return ['sRecBtn','sPractice'].every(id=>document.getElementById(id)?.checkVisibility())`), 'invaller: Bronnen and Werklijst are on the song page');
  check((await call(V, 'GET', '/api/leerlijsten/liedjes')).status === 403, 'invaller: whose list a song is on is for lids');

  // ---- Vera at 390: the bell (tap 1), the notice (tap 2) opens Oefenen with tick boxes ----
  await V.size(390, 844);
  await V.go('/');
  await ready(V);
  check(await V.until(`const b=document.getElementById('noticeBtn');return b&&!b.hidden&&/\\d/.test(b.textContent)`), 'trigger: the bell shows a new notice');
  await V.click('#noticeBtn');
  const nid = ns[0].id;
  check(await V.until(`return /Anna zette 2 liedjes op je werklijst voor het optreden van/.test(document.querySelector('.ntl [data-n="${nid}"]')?.textContent||'')`), 'tap 1: the bell says Anna zette 2 liedjes op je leerlijst voor het optreden van …');
  await V.click(`.ntl [data-n="${nid}"]`);
  check(await V.until(`${path}==='/oefenen'`), 'tap 2: the notice opens Oefenen');
  // One list, one tick (UX §4ap): the band's songs are the first group of her werklijst.
  check(await V.until(`return document.querySelectorAll('#prLearnG li[data-learn] [data-done]').length===2`), 'Oefenen: the band\'s songs as a group of her one list, a tick per song',
    await V.ev(`return document.getElementById('prLijst').textContent.slice(0,300)`));
  check(await V.ev(`return /^Voor .+ · van Anna$/.test(document.querySelector('#prLearnH').textContent.trim())`), 'Oefenen: in her words, Voor {gig} · van Anna',
    await V.ev(`return document.querySelector('#prLearnH')?.textContent`));
  check(await V.ev(`return document.querySelectorAll('#prLearnG li[data-learn] [data-lesson][href*="oefenmix="]').length===2`),
    'both assigned songs offer direct play-along practice');
  check(await V.ev(`return !document.getElementById('prLearn')&&!document.querySelector('[data-learn-tick]')`), 'Oefenen: no second leerlijst card, no second kind of tick');
  check(await V.ev(`const r=document.querySelector('#prLearnG [data-done]').getBoundingClientRect();return r.bottom<=innerHeight&&r.width>0`), 'Oefenen: the first tick above the fold at 390');
  check(await V.ev(`return !document.querySelector('#prLearnG [data-del]')&&!document.querySelector('#prLearnG [data-move]')`), 'Oefenen: the band\'s songs are ticked, not removed or reordered');
  await V.click(`#prLearnG li[data-learn] [data-done]`);
  check(await V.until(`return document.getElementById('prLearnLeft')?.textContent==='1 van 2 afgevinkt'`), 'tap 3: ticked on Oefenen, 1 van 2 afgevinkt');
  check(await V.until(`return (await (await fetch('/api/leerlijst')).json()).items.filter(i=>i.done).length===1`), 'Oefenen: the one tick is what the leerlijst counts');
  check(await V.until(`return (await (await fetch('/api/practice')).json()).work.filter(w=>w.learn&&w.done).length===1`), 'Oefenen: stored once, in the one list');
  // Her own item joins the same list under Mijn werklijst.
  check([200, 201].includes((await call(V, 'POST', '/api/practice/work', { song: songs[1], section: 'Couplet', note: 'tempo' })).status), 'setup: an own item, the couplet of Nachtbus');
  await V.go('/oefenen?lijst=1');
  check(await V.until(`return document.querySelectorAll('#prWork li[data-id]').length===1&&/Mijn werklijst/.test(document.querySelector('.prGroupH')?.textContent||'')`), 'Oefenen: her own items below, under Mijn werklijst');

  // ---- the setlist's Oefenen leads to the same group, the trainer one tap from it (UX §4ap) ----
  await V.go(`/setlijsten/${sl.id}`);
  await V.until(`return !!document.querySelector('[data-a="train"]')`);
  await V.ev(`document.querySelector('[data-a="train"]').click()`);
  check(await V.until(`${path}==='/oefenen'&&!!document.querySelector('#prLearnG.fresh [data-train-set="${sl.id}"]')`), 'setlist → Oefenen: the band\'s group for that gig, with Grepen oefenen',
    await V.ev(`return location.href`));
  await V.click(`#prLearnG [data-train-set="${sl.id}"]`);
  check(await V.until(`return document.getElementById('prBron')?.value==='setlist:${sl.id}'`), 'one tap: the trainer on the gig\'s set');

  // ---- the start page: one tile counts and points to the list (0 taps to see, 1 to Oefenen) ----
  await V.go('/');
  await ready(V);
  check(await V.until(`return !!document.querySelector('#tLeren')`), 'start: the Leren voor tile');
  check(await V.ev(`return document.querySelector('.tgrid > .tile')?.id==='tLeren'&&document.querySelector('#tLeren .tq').textContent.startsWith('Leren voor')`), 'start: Leren voor {gig} is the first tile');
  check(await V.ev(`const r=document.querySelector('#tLeren').getBoundingClientRect();return r.top>0&&r.top<innerHeight`), 'start: the tile is above the fold at 390',
    await V.ev(`return document.querySelector('#tLeren').getBoundingClientRect().toJSON()`));
  check(await V.ev(`const c=document.getElementById('jdCatchup');return !c||c.getBoundingClientRect().top>document.getElementById('tLeren').getBoundingClientRect().bottom`), 'start: above Geen nieuwe bandafspraken');
  check(await V.ev(`return document.documentElement.scrollWidth<=392`), 'start: no sideways scroll at 390');
  check(await V.ev(`return document.querySelector('#tLeren .tv').textContent==='1 liedje te gaan'&&!document.querySelector('#tLeren input')&&/ook 1 eigen oefening/.test(document.querySelector('#tLeren').textContent)`), 'start: only counts: what is left of the band\'s songs and her own, no tick box',
    await V.ev(`return document.querySelector('#tLeren').textContent`));
  check(await V.ev(`return !document.getElementById('tOefenen')`), 'start: one answer, no second Oefenen tile');
  await V.click('#tLeren a.tmain');
  check(await V.until(`${path}==='/oefenen'&&!!document.querySelector('#prLearnG li[data-learn] [data-done]')`), 'tap 1: the tile opens the one list');
  await V.click(`#prLearnG li[data-learn] [data-done]`);
  check(await V.until(`return document.getElementById('prLearnLeft')?.textContent==='alles afgevinkt'`), 'tap 2: the last song of the band ticked off');
  check(await V.until(`return (await (await fetch('/api/leerlijst')).json()).items.every(i=>i.done)`), 'start: the tick is saved');
  await V.size(1440, 900);
  await V.go('/');
  await ready(V);
  await sleep(300);
  check(await V.ev(`return !document.querySelector('#tLeren')&&!!document.getElementById('tOefenen')`), 'start: once all is ticked the tile steps aside, her own item has its Oefenen tile');
  finish();
} catch (e) { finish(e) }
