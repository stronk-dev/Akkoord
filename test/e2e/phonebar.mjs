// Browser test of the phone bar and the chat landing (U50, UX §4ae):
//   - Bram (lid) sees "3 nieuwe berichten in Algemeen" in Te doen; the row
//     opens Algemeen at the first unread message, and reading clears it;
//   - at 390 the Overleg tab lands in the channel with unread messages, the
//     back button shows the channel list (/overleg/kanalen), and with nothing
//     unread the tab lands in the channel used last;
//   - the bottom bar per tier: lid Vandaag, Liedjes, Planner, Overleg + Meer;
//     invaller Vandaag, Liedjes, Oefenen (leerlijst count), Planner + Meer,
//     with a dot on Meer for unread chat; aanhang Vandaag, Overleg, Agenda,
//     Opnames + Meer (Scene, Ik). Setlijsten is two taps away under Meer;
//   - at 1440 the rail keeps every tab and has no Meer.
// usage: node test/e2e/phonebar.mjs <baseURL> <newBand> <direct1> <direct2> <direct3> <db>
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, NEW, D1, D2, D3, DB] = process.argv.slice(2);
const sql = q => execFileSync('sqlite3', [DB, q], { encoding: 'utf8' }).trim();
const SHOTS = process.env.E2E_SHOTS || process.env.SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const shot = async (p, name) => { if (SHOTS) { await sleep(300); await p.shot(`${SHOTS}/phonebar-${name}.png`) } };
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const path = `return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')`;
// The tabs shown, left to right (CSS order may differ from the DOM's).
const bar = p => p.ev(`return [...document.querySelectorAll('nav.rail a[data-nav],#railMore')].filter(a=>getComputedStyle(a).display!=='none').sort((a,b)=>a.getBoundingClientRect().left-b.getBoundingClientRect().left).map(a=>a.dataset.nav||'meer')`);
const menuItems = async p => { await p.click('#railMore'); await p.until(`return document.querySelectorAll('[role=menu] [role=menuitem]').length>0`); const r = await p.ev(`return [...document.querySelectorAll('[role=menu] [role=menuitem]')].map(b=>(b.querySelector('.mi-l')??b).textContent.trim())`); await p.ev(`document.querySelector('[role=menu]')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`); await p.until(`return !document.querySelector('[role=menu] [role=menuitem]')`); return r };
const ready = p => p.until(`return document.getElementById('vToday').classList.contains('active')&&!!document.querySelector('#vToday .tkop')`, 9000);

try {
  const B = await newPage(BASE), A = await newPage(BASE), V = await newPage(BASE), J = await newPage(BASE);
  for (const p of [B, A, V, J]) await p.size(1440, 900);
  await B.join(NEW, 'Bram');
  await A.join(D1, 'Anna');
  await V.join(D2, 'Vera');
  await J.join(D3, 'Joris');
  sql(`UPDATE members SET tier = 'invaller' WHERE display_name = 'Vera'`);
  sql(`UPDATE members SET tier = 'aanhang' WHERE display_name = 'Joris'`);
  const chans = (await call(B, 'GET', '/api/convs?kind=channel')).j ?? [];
  const alg = chans.find(c => c.title === 'Algemeen')?.id, kroeg = chans.find(c => c.title === 'Kroeg')?.id;
  check(alg && kroeg, 'setup: Algemeen and Kroeg', chans);
  // Bram has read Algemeen before: one message, opened and seen.
  check((await call(A, 'POST', `/api/convs/${alg}/messages`, { text: 'Welkom in Algemeen' })).status === 201, 'setup: Anna says welcome');
  await B.go(`/overleg/${alg}`);
  check(await B.until(`return document.querySelectorAll('#tConv li[data-c]').length>=1`), 'setup: Bram reads Algemeen');
  check(await B.until(`const r=await (await fetch('/api/convs/counts')).json();return !r.channels['${alg}']`), 'setup: Algemeen is read');
  await B.go('/liedjes'); // away from the channel, so new messages stay unread
  await B.until(`return document.getElementById('vSongs').classList.contains('active')`);
  for (const text of ['Zaterdag om acht?', 'Ik neem de kabels mee', 'Wie heeft de setlijst?'])
    check((await call(A, 'POST', `/api/convs/${alg}/messages`, { text })).status === 201, `setup: Anna writes “${text}”`);

  // ---- the chat row on Vandaag: tap → Algemeen at the first unread ----
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await B.size(w, h);
    await B.go('/');
    check(await ready(B), `lid ${w}: / opens Vandaag`);
    const row = await B.until(`const r=[...document.querySelectorAll('#jdChat .trow[data-kind=chat]')][0];if(!r)return false;const b=r.getBoundingClientRect();return {text:r.textContent,href:r.getAttribute('href'),fits:b.width>0&&b.right<=innerWidth+1}`);
    check(row && row.text.includes('3 nieuwe berichten in Algemeen') && row.href.endsWith(`/overleg/${alg}`) && row.fits, `lid ${w}: Te doen has “3 nieuwe berichten in Algemeen”`, row);
    await shot(B, `vandaag-chat-${w}`);
  }
  // 390: one tap from the start page.
  await B.click('#jdChat .trow[data-kind=chat]');
  check(await B.until(`return location.pathname.endsWith('/overleg/${alg}')&&!!document.querySelector('#tConv .cvnew')`), 'lid 390: the row opens Algemeen with the Nieuw marker', await B.ev(path));
  check(await B.until(`const n=document.querySelector('#tConv .cvnew');if(!n)return false;const r=n.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight`), 'lid 390: the first unread message is in view');
  await shot(B, 'chat-open-390');
  await sleep(800); // marked read
  await B.go('/');
  await ready(B);
  check(await B.until(`return !document.querySelector('#jdChat .trow[data-kind=chat]')`), 'lid: reading Algemeen clears the row');

  // ---- the bottom bar per tier ----
  await B.size(390, 844); await sleep(300);
  const lid = await bar(B);
  check(JSON.stringify(lid) === JSON.stringify(['vandaag', 'liedjes', 'planner', 'overleg', 'meer']), 'lid 390: Vandaag, Liedjes, Planner, Overleg, Meer', lid);
  const lidMenu = await menuItems(B);
  check(['Setlijsten', 'Grepen', 'Oefenen', 'Opnames', 'Band', 'Ik'].every(x => lidMenu.some(m => m.startsWith(x))) && !lidMenu.some(m => /^(Agenda|Liedjes|Planner|Overleg)/.test(m)), 'lid 390: Meer has Setlijsten, Grepen, Oefenen, Opnames, Band and Ik, nothing from the bar', lidMenu);
  await B.click('#railMore');
  await B.until(`return document.querySelectorAll('[role=menu] [role=menuitem]').length>0`);
  await B.ev(`[...document.querySelectorAll('[role=menu] [role=menuitem]')].find(b=>b.textContent.trim().startsWith('Setlijsten')).click()`);
  check(await B.until(`return location.pathname.endsWith('/setlijsten')&&document.getElementById('railMore').classList.contains('on')`), 'lid 390: Meer → Setlijsten in two taps, Meer lit');
  await B.go('/planner');
  check(await B.until(`return document.querySelector('nav.rail a[data-nav=planner]').classList.contains('on')&&!document.getElementById('railMore').classList.contains('on')`), 'lid 390: Planner lit in the bar, Meer not');

  // ---- Overleg at 390: unread first, the list one tap back, else the last used ----
  check((await call(A, 'POST', `/api/convs/${kroeg}/messages`, { text: 'Wie gaat er mee na afloop?' })).status === 201, 'setup: Anna writes in Kroeg');
  await B.go('/liedjes');
  await B.until(`return document.getElementById('vSongs').classList.contains('active')`);
  await B.click('nav.rail a[data-nav=overleg]');
  check(await B.until(`return location.pathname.endsWith('/overleg/${kroeg}')&&!!document.querySelector('#tConv')`), 'lid 390: the Overleg tab lands in Kroeg (unread)', await B.ev(path));
  await B.click('#vTalk .tkmain .tkback');
  check(await B.until(`const s=document.querySelector('#vTalk .tkside');return location.pathname.endsWith('/overleg/kanalen')&&s&&s.offsetWidth>0&&s.querySelectorAll('.tch').length>=2`), 'lid 390: back shows the channel list', await B.ev(path));
  await shot(B, 'overleg-list-390');
  await B.click(`#vTalk .tkside a[data-conv="${alg}"]`);
  check(await B.until(`return location.pathname.endsWith('/overleg/${alg}')`), 'lid 390: Algemeen from the list');
  await sleep(400);
  await B.go('/liedjes');
  await B.until(`return document.getElementById('vSongs').classList.contains('active')`);
  await B.click('nav.rail a[data-nav=overleg]');
  check(await B.until(`return location.pathname.endsWith('/overleg/${alg}')`), 'lid 390: nothing unread, the tab lands in the channel used last (Algemeen)', await B.ev(path));
  await shot(B, 'overleg-landing-390');

  // ---- invaller: Oefenen with the leerlijst count; unread chat lights Meer ----
  const vera = ((await call(B, 'GET', '/api/members')).j ?? []).find(m => m.name === 'Vera' || m.display_name === 'Vera');
  const song = (await call(B, 'POST', '/api/songs', { body: 'Title: Avondrood\n\n[Couplet]\nC G\nde zon zakt achter de stille dijk\n' })).j?.id;
  check(vera && song && [200, 201, 204].includes((await call(B, 'POST', '/api/leerlijsten', { member: vera.id, song })).status), 'setup: Avondrood on Vera’s leerlijst');
  await V.size(390, 844);
  await V.go('/');
  await ready(V);
  const inv = await bar(V);
  check(JSON.stringify(inv) === JSON.stringify(['vandaag', 'liedjes', 'oefenen', 'planner', 'meer']), 'invaller 390: Vandaag, Liedjes, Oefenen, Planner, Meer', inv);
  check(await V.until(`const b=document.getElementById('learnBadge');return !b.hidden&&b.textContent==='1'&&getComputedStyle(b).display!=='none'`), 'invaller 390: Oefenen counts 1 song to learn');
  check((await call(A, 'POST', `/api/convs/${alg}/messages`, { text: 'Vera, lukt zaterdag?' })).status === 201, 'setup: Anna writes to the band');
  check(await V.until(`return document.getElementById('railMore').classList.contains('unread')`, 9000), 'invaller 390: unread chat puts a dot on Meer');
  const invMenu = await menuItems(V);
  check(invMenu.some(m => m.startsWith('Overleg')) && invMenu.some(m => m.startsWith('Setlijsten')), 'invaller 390: Overleg and Setlijsten under Meer', invMenu);
  await shot(V, 'invaller-bar-390');
  await V.size(1440, 900); await sleep(200);
  check(await V.ev(`return getComputedStyle(document.getElementById('learnBadge')).display==='none'`), 'invaller 1440: the rail stays as it was (no new badge)');

  // ---- aanhang: Vandaag, Overleg, Agenda, Opnames, Meer (Scene, Ik) ----
  await J.size(390, 844);
  await J.go('/');
  await J.until(`return document.body.dataset.tier==='aanhang'&&document.body.dataset.ready==='1'`, 9000);
  await sleep(300);
  const fan = await bar(J);
  check(JSON.stringify(fan) === JSON.stringify(['vandaag', 'overleg', 'agenda', 'opnames', 'meer']), 'aanhang 390: Vandaag, Overleg, Agenda, Opnames, Meer', fan);
  const fanMenu = await menuItems(J);
  check(fanMenu.length === 2 && fanMenu[0].startsWith('Scene') && fanMenu[1].startsWith('Ik'), 'aanhang 390: Meer has Scene and Ik only', fanMenu);
  check(await J.ev(`return document.documentElement.scrollWidth<=392`), 'aanhang 390: no sideways scroll');
  await shot(J, 'aanhang-bar-390');

  // ---- desktop: every tab in the rail, no Meer ----
  await B.size(1440, 900); await sleep(300);
  const desk = await bar(B);
  check(['vandaag', 'liedjes', 'setlijsten', 'grepen', 'oefenen', 'planner', 'sessies', 'opnames', 'overleg', 'scene', 'band', 'ik'].every(x => desk.includes(x)) && !desk.includes('meer'), 'lid 1440: the rail keeps every tab, no Meer', desk);
  await shot(B, 'rail-1440');
  finish();
} catch (e) { finish(e) }
