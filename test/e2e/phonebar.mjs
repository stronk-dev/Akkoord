// Browser test of the phone bar and the chat landing (U50, U85, UX §3):
//   - Bram (lid) sees "3 nieuwe berichten in Algemeen" in Te doen; the row
//     opens Algemeen at the first unread message, and reading clears it;
//   - at 390 the Overleg tab always lands on the Inbox (U99c), the unread
//     conversation on top, the back button shows the channel list
//     (/overleg/kanalen), and with nothing unread the tab lands there too;
//   - the bottom bar by the loop (U85, SC16, E51) at 360 and 390: lid and
//     invaller Vandaag, Liedjes, Oefenen, Agenda, Overleg + Meer
//     (Terugluisteren: Opnames; Scene; Band; "Scene in de balk zetten"), the
//     invaller's leerlijst count on Oefenen; aanhang Vandaag, Agenda, Opnames,
//     Overleg, Scene and no Meer. The third slot never moves by itself
//     (Automatisch, S97 V1): someone who opened the Scene on most days of the
//     last four weeks keeps Oefenen under the thumb and Meer asks "Scene in de
//     balk zetten?" (no dot); one tap moves it and keeps Automatisch. A choice
//     wins: one tap under Meer or Ik → Instellingen swaps it, it holds after
//     a reload, Automatisch keeps what the bar shows, and with Oefenen under
//     Meer the leerlijst count becomes a dot on Meer;
//   - the top bar on a phone (SC16): mascot, band, faces, icons and avatar all
//     stay; the icons right of Samen stand edge to edge at 44 px each, the band
//     name takes the room, the logo is a link the keyboard reaches and the
//     faces are one 44 px button that opens "Nu in Akkoord". Agenda opens Komend (what is next, its set, Kom je?) with Maand
//     one tap away, and is lit on /planner; Setlijsten has its own place
//     under Meer (M32), never a tab of Agenda;
//   - the badge counts only what needs you: a day part waiting for your
//     answer, never someone else's change; answering in Agenda clears it;
//   - Ik is the avatar (the name row opens Ik), Grepen is on Oefenen;
//   - at 1440 the rail keeps every tab and has no Meer or Agenda.
// usage: node test/e2e/phonebar.mjs <baseURL> <newBand> <direct1> <direct2> <direct3> <db>
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, NEW, D1, D2, D3, DB] = process.argv.slice(2);
const sql = q => execFileSync('sqlite3', ['-cmd', '.timeout 5000', DB, q], { encoding: 'utf8' }).trim(); // wait out the server's own writes
const SHOTS = process.env.E2E_SHOTS || process.env.SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const shot = async (p, name) => { if (SHOTS) { await sleep(300); await p.shot(`${SHOTS}/phonebar-${name}.png`) } };
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const path = `return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')`;
// The tabs shown, left to right (CSS order may differ from the DOM's).
const bar = p => p.ev(`return [...document.querySelectorAll('nav.rail a[data-nav],#railMore')].filter(a=>getComputedStyle(a).display!=='none').sort((a,b)=>a.getBoundingClientRect().left-b.getBoundingClientRect().left).map(a=>a.dataset.nav||'meer')`);
const menuItems = async p => { await p.click('#railMore'); await p.until(`return document.querySelectorAll('[role=menu] [role=menuitem]').length>0`); const r = await p.ev(`return [...document.querySelectorAll('[role=menu] [role=menuitem]')].map(b=>(b.querySelector('.mi-l')??b).textContent.trim())`); await p.ev(`document.querySelector('[role=menu]')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`); await p.until(`return !document.querySelector('[role=menu] [role=menuitem]')`); return r };
// The top bar on a phone (SC16): the right-hand targets edge to edge, each 44 px; the mascot stays; the band name has the room.
const head = p => p.ev(`const vis=e=>!!e&&e.offsetWidth>0&&getComputedStyle(e).display!=='none';
  const right=['here','admBtn','srchBtn','noticeBtn','whoBtn'].map(id=>document.getElementById(id)).filter(vis).map(e=>e.getBoundingClientRect());
  const band=document.getElementById('bandBtn'),bn=band?.querySelector('.bn'),b=band?.getBoundingClientRect(),logo=document.getElementById('logo');
  return {gaps:right.slice(1).map((r,i)=>Math.round(r.left-right[i].right)),small:right.filter(r=>r.width<43.5||r.height<43.5).length,n:right.length,
    mascot:vis(logo.querySelector('akkoord-mascot')),logo:logo.getAttribute('role')+'/'+logo.tabIndex,logoBox:[Math.round(logo.offsetWidth),Math.round(logo.offsetHeight)],
    here:vis(document.getElementById('here')),samen:vis(document.getElementById('samen')),room:!!bn&&(bn.scrollWidth<=bn.clientWidth+1||right[0].left-b.right<=10),
    fits:document.documentElement.scrollWidth<=innerWidth+1&&right.every(r=>r.right<=innerWidth+1)}`);
const headOk = h => h.n >= 3 && h.small === 0 && h.gaps.every(g => g <= 1 && g >= -1) && h.mascot && h.logo === 'link/0' && h.logoBox[0] >= 44 && h.logoBox[1] >= 44 && h.room && h.fits;
const settings = p => p.ev(`return (await (await fetch('/api/me/settings')).json()).settings?.bar3??''`);
const ready = p => p.until(`return document.getElementById('vToday').classList.contains('active')&&!!document.querySelector('#vToday .tkop')`, 9000);

try {
  const B = await newPage(BASE), A = await newPage(BASE), V = await newPage(BASE), J = await newPage(BASE);
  // Four people with Akkoord open at once: every tab counts as visible (headless background tabs hide and soon stop
  // counting as here, live.ts), as in presence.mjs, so each sees the others in the top bar.
  const VISIBLE = `Object.defineProperty(Document.prototype,'hidden',{get:()=>false});Object.defineProperty(Document.prototype,'visibilityState',{get:()=>'visible'});`;
  for (const p of [B, A, V, J]) { await p.size(1440, 900); await p.send('Page.addScriptToEvaluateOnNewDocument', { source: VISIBLE }) }
  await B.join(NEW, 'Bram');
  await A.join(D1, 'Anna');
  await V.join(D2, 'Vera');
  await J.join(D3, 'Joris');
  // A plain invaller is asked up to her last day (S93, G26 Q4): Vera deps for the coming months.
  sql(`UPDATE members SET tier = 'invaller', invaller_until = date('now', '+90 days') WHERE display_name = 'Vera'`);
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
    check(row && row.text.includes('3 nieuwe berichten in Algemeen') && row.href.endsWith(`/overleg/${alg}`) && row.fits, `lid ${w}: Wie schreef me has “3 nieuwe berichten in Algemeen”`, row);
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
  const slotsFit = `return [...document.querySelectorAll('nav.rail a[data-nav],#railMore')].filter(a=>getComputedStyle(a).display!=='none').every(a=>{const r=a.getBoundingClientRect();return r.width>=56&&r.height>=44&&r.right<=innerWidth+1&&a.scrollWidth<=a.clientWidth+1})`;
  for (const w of [360, 390]) {
    await B.size(w, 844); await sleep(300);
    const lid = await bar(B);
    check(JSON.stringify(lid) === JSON.stringify(['vandaag', 'liedjes', 'oefenen', 'agenda', 'overleg', 'meer']), `lid ${w}: Vandaag, Liedjes, Oefenen, Agenda, Overleg, Meer (Oefenen holds the third slot, E51)`, lid);
    check(await B.ev(slotsFit), `lid ${w}: six slots fit, each at least 56×44, labels not cut`);
    check(await B.until(`return !document.getElementById('here').hidden`), `lid ${w}: bandmates online, their faces in the top bar`);
    const h = await head(B);
    check(headOk(h), `lid ${w}: the top bar keeps mascot, band, faces and icons; the icons stand edge to edge at 44 px, the band name has the room, nothing spills`, h);
    await shot(B, `head-lid-${w}`);
  }
  // The faces: one 44 px target that opens Nu in Akkoord.
  await B.click('#here');
  check(await B.until(`return document.querySelector('[role=menu] .ctxh')?.textContent==='Nu in Akkoord'&&document.querySelectorAll('[role=menu] .ctxi,[role=menu] [role=menuitem]').length>=2`), 'lid 390: tapping the faces opens Nu in Akkoord with each bandmate');
  await B.ev(`document.querySelector('[role=menu]')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  await B.until(`return !document.querySelector('[role=menu]')`);
  const lidMenu = await menuItems(B);
  check(JSON.stringify(lidMenu.map(m => m.split(' ')[0])) === JSON.stringify(['Setlijsten', 'Opnames', 'Scene', 'Band', 'Scene']) && lidMenu[4].startsWith('Scene in de balk zetten'), 'lid 390: Meer has Setlijsten (M32), Opnames, the Scene, Band and "Scene in de balk zetten" (Sessies lives in Agenda → Geweest; no Oefenen, Grepen, Planner or Ik)', lidMenu);
  await B.click('#railMore');
  check(await B.until(`return document.querySelector('[role=menu] .ctxh')?.textContent==='Terugluisteren'`), 'lid 390: Meer heads Opnames with Terugluisteren');
  await B.ev(`[...document.querySelectorAll('[role=menu] [role=menuitem]')].find(b=>b.textContent.trim().startsWith('Opnames')).click()`);
  check(await B.until(`return location.pathname.endsWith('/opnames')&&document.getElementById('railMore').classList.contains('on')`), 'lid 390: Meer → Opnames in two taps, Meer lit');
  // Setlijsten has its own place (M32): Meer → Setlijsten, Meer lit, Agenda not, no Agenda strip on the page.
  await B.click('#railMore');
  await B.until(`return !!document.querySelector('[role=menu] [role=menuitem]')`);
  await B.ev(`[...document.querySelectorAll('[role=menu] [role=menuitem]')].find(b=>b.textContent.trim().startsWith('Setlijsten')).click()`);
  check(await B.until(`return location.pathname.endsWith('/setlijsten')&&document.getElementById('vSets').classList.contains('active')&&document.getElementById('railMore').classList.contains('on')&&!document.querySelector('nav.rail a[data-nav=agenda]').classList.contains('on')&&!document.querySelector('#vSets .agseg')&&document.querySelector('#vSets .slh')?.offsetWidth>0&&document.querySelector('#vSets .slh').textContent==='Setlijsten'`), 'lid 390: Meer → Setlijsten in two taps, Meer lit, Agenda not, no Agenda strip; the page names itself');
  await shot(B, 'setlijsten-390');
  // Agenda: Komend first, Maand one tap away, no Setlijsten tab (M32); Agenda lit on both.
  await B.click('nav.rail a[data-nav=agenda]');
  check(await B.until(`return location.pathname.endsWith('/agenda')&&document.getElementById('vAgenda').classList.contains('active')&&!!document.querySelector('#vAgenda .agseg [data-agseg=komend][aria-selected=true]')&&document.querySelector('nav.rail a[data-nav=agenda]').classList.contains('on')`), 'lid 390: Agenda opens Komend, lit', await B.ev(path));
  await shot(B, 'agenda-komend-390');
  check(!await B.ev(`return !!document.querySelector('#vAgenda .agseg [data-agseg=sets],#vAgenda .agseg a[href$="/setlijsten"]')`), 'lid 390: the Agenda strip has no Setlijsten tab (M32)');
  await B.click('#vAgenda [data-agseg=maand]');
  check(await B.until(`return location.pathname.endsWith('/planner')&&document.querySelector('nav.rail a[data-nav=agenda]').classList.contains('on')&&!!document.querySelector('#plHead .agseg [data-agseg=maand][aria-selected=true]')`), 'lid 390: Maand (the Planner) from Agenda, Agenda lit');
  await shot(B, 'agenda-maand-390');
  // The badge: only what needs Bram. Anna plans a rehearsal (asks Bram), then answers it herself (not Bram's to-do).
  const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const ask = new Date(); ask.setDate(ask.getDate() + 3);
  const askDay = iso(ask);
  const ev = (await call(A, 'POST', '/api/planner/events', { day: askDay, part: 'avond', kind: 'repetitie', place: 'Oefenhok' })).j;
  check(ev?.id, 'setup: Anna plans a rehearsal', ev);
  check((await call(A, 'PUT', '/api/planner/availability', { day: askDay, part: 'avond', answer: 'kan' })).status === 204, 'setup: Anna answers it herself');
  await B.go('/liedjes');
  await B.until(`return document.getElementById('vSongs').classList.contains('active')`);
  check(await B.until(`const b=document.getElementById('gigBadge');return !b.hidden&&b.textContent==='1'&&getComputedStyle(b).display!=='none'`, 12000), 'lid 390: Agenda counts 1 day part waiting for Bram’s answer', await B.ev(`return document.getElementById('gigBadge').outerHTML`));
  await B.click('nav.rail a[data-nav=agenda]');
  check(await B.until(`return location.pathname.endsWith('/planner') && document.querySelector('#vPlan.active [data-agseg=maand][aria-selected=true]')?.offsetWidth>0`),
    'lid 390: Agenda remembers Maand after leaving, even when the answer badge appears');
  await B.click('#vPlan [data-agseg=komend]');
  // Kom je? is answered on the day sheet only (U99a): Komend's row says so and the line on top points there.
  const row = await B.until(`const r=document.querySelector('#agList [data-gig="${ev?.id}"]');if(!r)return false;const l=document.querySelector('#agAsks [data-askday="${askDay}"]');return l&&{text:r.textContent,buttons:r.querySelectorAll('[data-ans]').length,inView:l.getBoundingClientRect().bottom<=document.querySelector('nav.rail').getBoundingClientRect().top}`);
  check(row && row.text.includes('Repetitie') && row.text.includes('Oefenhok') && row.text.includes('Nog jouw antwoord') && row.buttons === 0 && row.inView, 'lid 390: Komend lists the rehearsal as "Nog jouw antwoord" without answer buttons; the line on top points to its day', row);
  check(await B.ev(`const r=document.querySelector('#agList [data-gig="${ev.id}"]');return r.querySelector('.agwhen').pathname.endsWith('/afspraak/${ev.id}')&&r.querySelector('.aganswer').search.includes('event=${ev.id}')`), 'Komend: separate links to the appointment and to its answer');
  await B.click(`#agAsks [data-askday="${askDay}"]`);
  check(await B.until(`const k=document.querySelector('#inspB .plkom[data-ev="${ev?.id}"]');return !!k&&k.textContent.includes('Kom je?')&&location.search.includes('event=${ev?.id}')`), 'lid 390: the line opens the day sheet on Kom je?');
  await B.click('#inspB .plkom [data-ans=kan]');
  check(await B.until(`return document.querySelector('#inspB .plkom [data-ans=kan]')?.getAttribute('aria-pressed')==='true'&&document.getElementById('gigBadge').hidden`), 'lid 390: Kan on the day sheet, the badge clears');
  await B.click('#inspX');
  // Ik is the avatar; Grepen is on Oefenen.
  await B.click('#whoBtn');
  await B.until(`return document.querySelectorAll('[role=menu] [role=menuitem]').length>0`);
  await B.ev(`document.querySelector('[role=menu] [role=menuitem]').click()`);
  check(await B.until(`return location.pathname.endsWith('/ik')&&document.getElementById('vIk').classList.contains('active')`), 'lid 390: the avatar’s name row opens Ik', await B.ev(path));
  // Oefenen in the bar, Grepen on it.
  await B.click('nav.rail a[data-nav=oefenen]');
  await B.until(`return !!document.getElementById('prGrips')`);
  await B.click('#prGrips');
  check(await B.until(`return location.pathname.endsWith('/grepen')&&document.getElementById('vGrepen').classList.contains('active')`), 'lid 390: Oefenen → Grepen', await B.ev(path));
  // One tap under Meer puts the Scene in the bar (SC16); the choice is the account's.
  await B.click('#railMore');
  await B.until(`return [...document.querySelectorAll('[role=menu] [role=menuitem]')].some(b=>b.textContent.includes('in de balk zetten'))`);
  await B.ev(`[...document.querySelectorAll('[role=menu] [role=menuitem]')].find(b=>b.textContent.includes('Scene in de balk zetten')).click()`);
  check(await B.until(`const a=[...document.querySelectorAll('nav.rail a[data-nav],#railMore')].filter(a=>getComputedStyle(a).display!=='none').sort((a,b)=>a.getBoundingClientRect().left-b.getBoundingClientRect().left).map(a=>a.dataset.nav||'meer');return a.join()==='vandaag,liedjes,scene,agenda,overleg,meer'`), 'lid 390: Meer → "Scene in de balk zetten" swaps the third slot in one tap', await bar(B));
  check(await B.until(`return (await (await fetch('/api/me/settings')).json()).settings?.bar3==='scene'`, 6000), 'lid: the choice is saved to the account (every device)', await settings(B));
  const swapped = await menuItems(B);
  check(swapped.some(m => m.startsWith('Oefenen in de balk zetten')) && swapped[0] === 'Setlijsten' && swapped[1].startsWith('Oefenen') && !swapped.some(m => /^Scene\b(?! in de balk)/.test(m)), 'lid 390: now Oefenen sits under Meer after Setlijsten (M32), with "Oefenen in de balk zetten"', swapped);
  await B.go('/liedjes'); await B.until(`return document.getElementById('vSongs').classList.contains('active')`); await sleep(300);
  check(JSON.stringify(await bar(B)) === JSON.stringify(['vandaag', 'liedjes', 'scene', 'agenda', 'overleg', 'meer']), 'lid 390: after a reload the Scene is still in the bar', await bar(B));
  await B.click('#railMore');
  await B.until(`return [...document.querySelectorAll('[role=menu] [role=menuitem]')].some(b=>b.textContent.includes('Oefenen in de balk zetten'))`);
  await B.ev(`[...document.querySelectorAll('[role=menu] [role=menuitem]')].find(b=>b.textContent.includes('Oefenen in de balk zetten')).click()`);
  check(await B.until(`return (await (await fetch('/api/me/settings')).json()).settings?.bar3==='oefenen'`, 6000) && JSON.stringify(await bar(B)) === JSON.stringify(['vandaag', 'liedjes', 'oefenen', 'agenda', 'overleg', 'meer']), 'lid 390: and back in one tap', await bar(B));

  // ---- Automatisch (E51, S97 V1): the third slot never moves by itself; Meer suggests ----
  // The account's settings on the server, as another device would save them (a live event makes this page pull).
  const putSettings = async (p, change) => { for (let i = 0; i < 4; i++) { const cur = (await call(p, 'GET', '/api/me/settings')).j; const r = await call(p, 'PUT', '/api/me/settings', { rev: cur.rev, settings: { ...cur.settings, ...change(cur.settings) } }); if (r.status === 200 || r.status === 204) return true; await sleep(300) } return false };
  const toastText = p => p.ev(`const t=document.getElementById('toast');return t&&!t.hidden&&getComputedStyle(t).display!=='none'?t.textContent:''`);
  const meer = async p => { await p.click('#railMore'); return p.until(`const m=document.querySelector('[role=menu]');return m&&[...m.querySelectorAll('[role=menuitem]')].map(b=>b.textContent.replace(/\\s+/g,' ').trim())`) };
  const closeMenu = p => p.ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  await A.size(390, 844);
  await A.go('/liedjes'); await A.until(`return document.getElementById('vSongs').classList.contains('active')`); await sleep(1500);
  check(JSON.stringify(await bar(A)) === JSON.stringify(['vandaag', 'liedjes', 'oefenen', 'agenda', 'overleg', 'meer']) && !(await toastText(A)).includes('in je balk'), 'Anna 390: a lid who never opened the Scene gets Oefenen, and nothing to read about it', [await bar(A), await toastText(A)]);
  // Anna used the Scene before E51 (its welcome is done): the bar stays as it is, nothing announces a move.
  check(await putSettings(A, () => ({ sceneWelcome: 'done', bar3Shown: undefined })), 'setup: Anna had used the Scene before');
  await sleep(2500);
  check(await A.ev(`return document.body.dataset.bar3==='oefenen'`) && !(await toastText(A)).includes('in je balk'), 'Anna 390: no move and no message about one (S97 V1)', [await bar(A), await toastText(A)]);
  const dotBefore = await A.ev(`return document.getElementById('railMore').classList.contains('unread')`);
  // Four weeks in which she opened the Scene on five days and Oefenen on one: the bar still does not move.
  const days = await A.ev(`const k=n=>{const d=new Date();d.setDate(d.getDate()-n);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')};return {scene:[1,3,6,9,12].map(k),oefenen:[2].map(k)}`);
  check(await putSettings(A, () => ({ bar3Days: days })), 'setup: Anna opened the Scene on five of the last days, Oefenen on one');
  await A.until(`return ((await (await fetch('/api/me/settings')).json()).settings?.bar3Days?.scene??[]).length===5`, 6000);
  await sleep(2500);
  check(await A.ev(`return document.body.dataset.bar3==='oefenen'`) && !(await toastText(A)).includes('in je balk'), 'Anna 390: the bar keeps Oefenen under her thumb, however often she opened the Scene (S97 V1)', [await bar(A), await toastText(A)]);
  check(await A.ev(`return document.getElementById('railMore').classList.contains('unread')`) === dotBefore, 'Anna 390: a suggestion is never news: Meer gets no dot for it');
  // Meer asks instead: "Scene in de balk zetten?", with why.
  const asked = await meer(A);
  check(asked?.some(m => m.startsWith('Scene in de balk zetten?') && m.includes('Je opent Scene vaker dan Oefenen')), 'Anna 390: Meer suggests "Scene in de balk zetten?" because she opens the Scene more often', asked);
  await shot(A, 'auto-suggest-390');
  await A.ev(`[...document.querySelectorAll('[role=menu] [role=menuitem]')].find(b=>b.textContent.includes('Scene in de balk zetten?')).click()`);
  check(await A.until(`return document.body.dataset.bar3==='scene'`) && await A.until(`const s=(await (await fetch('/api/me/settings')).json()).settings;return s.bar3Shown==='scene'&&!s.bar3`, 6000), 'Anna 390: one tap puts the Scene in the bar and keeps Automatisch', await A.ev(`return (await (await fetch('/api/me/settings')).json()).settings`));
  await A.go('/liedjes'); await A.until(`return document.getElementById('vSongs').classList.contains('active')`); await sleep(500);
  check(JSON.stringify(await bar(A)) === JSON.stringify(['vandaag', 'liedjes', 'scene', 'agenda', 'overleg', 'meer']), 'Anna 390: after a reload the Scene is in the third slot', await bar(A));
  await shot(A, 'auto-scene-390');
  // Opening Oefenen today counts for the suggestion, never moves the bar.
  await A.click('#railMore');
  await A.until(`return [...document.querySelectorAll('[role=menu] [role=menuitem]')].some(b=>b.textContent.trim().startsWith('Oefenen'))`);
  await A.ev(`[...document.querySelectorAll('[role=menu] [role=menuitem]')].find(b=>(b.querySelector('.mi-l')??b).textContent.trim().startsWith('Oefenen')&&!b.textContent.includes('balk')).click()`);
  check(await A.until(`return document.getElementById('vPrac').classList.contains('active')`), 'Anna 390: Meer → Oefenen');
  const today = await A.ev(`const d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')`);
  check(await A.until(`const s=(await (await fetch('/api/me/settings')).json()).settings;return (s.bar3Days?.oefenen??[]).includes('${today}')&&!s.bar3`, 6000) && await A.ev(`return document.body.dataset.bar3==='scene'`), 'Anna: today is noted on the account for Oefenen, and the bar stays as it is', await A.ev(`return (await (await fetch('/api/me/settings')).json()).settings`));
  // Ik → Instellingen says Automatisch and what it is now.
  await A.go('/ik/instellingen#weergave');
  check(await A.until(`return document.querySelector('[data-row="f-bar3"] .srv')?.textContent==='Automatisch (Scene)'`), 'Anna: Instellingen → In de balk op je telefoon reads "Automatisch (Scene)"', await A.ev(`return document.querySelector('[data-row="f-bar3"] .srv')?.textContent`));
  check(await A.ev(`return /vanzelf/.test(document.querySelector('[data-row="f-bar3"] .sred')?.textContent??'')`), 'Anna: the hint says Automatisch moves nothing by itself');
  await A.click('[data-unfold="f-bar3"]');
  check(await A.until(`return document.querySelector('[data-set=bar3][data-v=""]')?.classList.contains('on')`), 'Anna: Automatisch is on');
  await A.click('[data-set=bar3][data-v=oefenen]');
  check(await A.until(`return document.body.dataset.bar3==='oefenen'`) && await A.until(`return (await (await fetch('/api/me/settings')).json()).settings?.bar3==='oefenen'`, 6000), 'Anna: her own choice wins');
  await A.click('[data-set=bar3][data-v=""]');
  check(await A.until(`return (await (await fetch('/api/me/settings')).json()).settings?.bar3===''`, 6000) && await A.ev(`return document.body.dataset.bar3==='oefenen'`), 'Anna: back to Automatisch keeps Oefenen where it is (nothing moves)', await bar(A));
  await A.go('/liedjes'); await A.until(`return document.getElementById('vSongs').classList.contains('active')`); await sleep(300);
  const again = await meer(A);
  check(again?.some(m => m.startsWith('Scene in de balk zetten?')), 'Anna 390: Meer suggests the Scene again (she still opens it most)', again);
  await closeMenu(A);

  // ---- Overleg at 390: always the Inbox, unread on top, the list one tap back ----
  check((await call(A, 'POST', `/api/convs/${kroeg}/messages`, { text: 'Wie gaat er mee na afloop?' })).status === 201, 'setup: Anna writes in Kroeg');
  await B.go('/liedjes');
  await B.until(`return document.getElementById('vSongs').classList.contains('active')`);
  await B.click('nav.rail a[data-nav=overleg]');
  check(await B.until(`const r=document.querySelector('#talkIndex .jcard > a.tkix');return location.pathname.endsWith('/overleg/inbox')&&!!r&&r.classList.contains('unread')&&r.getAttribute('href').endsWith('/overleg/${kroeg}')`), 'lid 390: the Overleg tab lands on the Inbox, Kroeg (unread) on top', await B.ev(path));
  await B.click('#vTalk .tkmain .tkback');
  check(await B.until(`const s=document.querySelector('#vTalk .tkside');return location.pathname.endsWith('/overleg/kanalen')&&s&&s.offsetWidth>0&&s.querySelectorAll('.tch').length>=2`), 'lid 390: back shows the channel list', await B.ev(path));
  await shot(B, 'overleg-list-390');
  await B.click(`#vTalk .tkside a[data-conv="${alg}"]`);
  check(await B.until(`return location.pathname.endsWith('/overleg/${alg}')`), 'lid 390: Algemeen from the list');
  await sleep(400);
  await B.go('/liedjes');
  await B.until(`return document.getElementById('vSongs').classList.contains('active')`);
  await B.click('nav.rail a[data-nav=overleg]');
  check(await B.until(`return location.pathname.endsWith('/overleg/inbox')&&!!document.querySelector('#talkIndex a.tkix')`), 'lid 390: nothing unread, the tab lands on the Inbox again', await B.ev(path));
  await shot(B, 'overleg-landing-390');

  // ---- invaller: Oefenen with the leerlijst count; unread chat lights Meer ----
  const vera = ((await call(B, 'GET', '/api/members')).j ?? []).find(m => m.name === 'Vera' || m.display_name === 'Vera');
  const song = (await call(B, 'POST', '/api/songs', { body: 'Title: Avondrood\n\n[Couplet]\nC G\nde zon zakt achter de stille dijk\n' })).j?.id;
  check(vera && song && [200, 201, 204].includes((await call(B, 'POST', '/api/leerlijsten', { member: vera.id, song })).status), 'setup: Avondrood on Vera’s leerlijst');
  await V.size(390, 844);
  await V.go('/');
  await ready(V);
  const inv = await bar(V);
  check(JSON.stringify(inv) === JSON.stringify(['vandaag', 'liedjes', 'oefenen', 'agenda', 'overleg', 'meer']), 'invaller 390: Vandaag, Liedjes, Oefenen, Agenda, Overleg, Meer', inv);
  check(await V.until(`const b=document.getElementById('learnBadge');return !b.hidden&&b.textContent==='1'&&getComputedStyle(b).display!=='none'`), 'invaller 390: Oefenen counts 1 song to learn');
  check((await call(A, 'POST', `/api/convs/${alg}/messages`, { text: 'Vera, lukt zaterdag?' })).status === 201, 'setup: Anna writes to the band');
  check(await V.until(`return document.querySelector('nav.rail a[data-nav=overleg]').classList.contains('tkunread')`, 9000) && !(await V.ev(`return document.getElementById('railMore').classList.contains('unread')`)), 'invaller 390: unread chat shows on Overleg in the bar, not on Meer');
  check(await V.until(`const b=document.getElementById('gigBadge');return !b.hidden&&b.textContent==='1'`, 9000), 'invaller 390: Agenda counts the rehearsal waiting for her answer');
  const invMenu = await menuItems(V);
  check(JSON.stringify(invMenu.map(m => m.split(' ')[0])) === JSON.stringify(['Setlijsten', 'Opnames', 'Scene', 'Band', 'Scene']) && invMenu[4].startsWith('Scene in de balk zetten'), 'invaller 390: Meer has Setlijsten (M32), Opnames, Scene, Band and "Scene in de balk zetten"', invMenu);
  await shot(V, 'invaller-bar-390');
  // Invallers get the full presence list like a lid (store.Full in liveFor, internal/server/tiers.go); aanhang get who, not where.
  await V.send('Page.bringToFront');
  check(await V.until(`return !document.getElementById('here').hidden`, 10000), 'invaller: bandmates online, their faces in the top bar (invallers hear presence)');
  for (const w of [360, 390]) {
    await V.size(w, 844); await sleep(300);
    check(JSON.stringify(await bar(V)) === JSON.stringify(['vandaag', 'liedjes', 'oefenen', 'agenda', 'overleg', 'meer']) && await V.ev(slotsFit), `invaller ${w}: Oefenen in the third slot, six slots fit`, await bar(V));
    const h = await head(V);
    check(headOk(h) && (h.here || h.samen), `invaller ${w}: the top bar keeps everything, icons edge to edge at 44 px; who is here shows as the faces, or in the Samen menu where Samen takes their place below 601 px (app.html)`, h);
  }
  // Ik → Instellingen: the Scene in the bar instead; the leerlijst count becomes a dot on Meer.
  await V.go('/ik/instellingen#weergave');
  check(await V.until(`return !!document.querySelector('[data-unfold="f-bar3"]')`), 'invaller: Ik → Instellingen → Weergave has "In de balk op je telefoon"');
  await V.click('[data-unfold="f-bar3"]');
  check(await V.until(`return document.querySelector('[data-set=bar3][data-v=""]')?.classList.contains('on')&&document.querySelector('[data-row="f-bar3"] .srv')?.textContent==='Automatisch (Oefenen)'`), 'invaller: Automatisch by default, which is Oefenen');
  await V.click('[data-set=bar3][data-v=scene]');
  check(await V.until(`const a=[...document.querySelectorAll('nav.rail a[data-nav],#railMore')].filter(a=>getComputedStyle(a).display!=='none').sort((a,b)=>a.getBoundingClientRect().left-b.getBoundingClientRect().left).map(a=>a.dataset.nav||'meer');return a.join()==='vandaag,liedjes,scene,agenda,overleg,meer'`), 'invaller 390: Instellingen puts the Scene in the bar', await bar(V));
  check(await V.until(`return document.getElementById('railMore').classList.contains('unread')`), 'invaller 390: with Oefenen under Meer, the leerlijst count is a dot on Meer');
  const invSwap = await menuItems(V);
  check(invSwap[0] === 'Setlijsten' && invSwap[1] === 'Oefenen 1' && invSwap.some(m => m.startsWith('Oefenen in de balk zetten')), 'invaller 390: Meer lists Oefenen with its count, and "Oefenen in de balk zetten"', invSwap);
  await shot(V, 'invaller-scene-390');
  await V.click('#railMore');
  await V.until(`return [...document.querySelectorAll('[role=menu] [role=menuitem]')].some(b=>b.textContent.includes('Oefenen in de balk zetten'))`);
  await V.ev(`[...document.querySelectorAll('[role=menu] [role=menuitem]')].find(b=>b.textContent.includes('Oefenen in de balk zetten')).click()`);
  check(await V.until(`return !document.getElementById('railMore').classList.contains('unread')&&getComputedStyle(document.querySelector('nav.rail a[data-nav=oefenen]')).display!=='none'`), 'invaller 390: back in one tap, the count on Oefenen again');
  await V.size(1440, 900); await sleep(200);
  check(await V.ev(`return getComputedStyle(document.getElementById('learnBadge')).display==='none'`), 'invaller 1440: the rail stays as it was (no new badge)');

  // ---- aanhang: Vandaag, Overleg, Agenda, Opnames, Meer (Scene, Ik) ----
  await J.size(390, 844);
  await J.go('/');
  await J.until(`return document.body.dataset.tier==='aanhang'&&document.body.dataset.ready==='1'`, 9000);
  await sleep(300);
  const fan = await bar(J);
  check(JSON.stringify(fan) === JSON.stringify(['vandaag', 'agenda', 'opnames', 'overleg', 'scene']), 'aanhang 390: Vandaag, Agenda, Opnames, Overleg, Scene, no Meer', fan);
  await J.send('Page.bringToFront');
  check(await J.until(`return !document.getElementById('here').hidden`, 10000), 'aanhang: the faces show too (who is here, not where)');
  for (const w of [360, 390]) {
    await J.size(w, 844); await sleep(300);
    check(JSON.stringify(await bar(J)) === JSON.stringify(fan), `aanhang ${w}: the same bar, untouched by the third slot`, await bar(J));
    const h = await head(J);
    check(headOk(h) && h.here, `aanhang ${w}: the top bar keeps everything, icons edge to edge at 44 px`, h);
  }
  check(await J.ev(`return document.getElementById('gigBadge').hidden`), 'aanhang 390: no count on Agenda (nothing there needs a fan)');
  check(await J.ev(`return document.documentElement.scrollWidth<=392`), 'aanhang 390: no sideways scroll');
  await shot(J, 'aanhang-bar-390');

  // ---- desktop: every tab in the rail, no Meer ----
  await B.size(1440, 900); await sleep(300);
  const desk = await bar(B);
  check(!desk.includes('grepen') && ['vandaag', 'liedjes', 'setlijsten', 'oefenen', 'planner', 'opnames', 'overleg', 'scene', 'band', 'ik'].every(x => desk.includes(x)) && !desk.includes('meer') && !desk.includes('agenda'), 'lid 1440: the rail keeps every tab, no Meer, Agenda or Grepen (a tool of Oefenen)', desk);
  check(await B.until(`const b=document.getElementById('planBadge');return b.hidden`), 'lid 1440: no count on Agenda once Bram answered (changes by others never count)');
  await shot(B, 'rail-1440');
  check(JSON.stringify(desk.filter(x => x === 'oefenen' || x === 'scene')) === JSON.stringify(['oefenen', 'scene']), 'lid 1440: the third-slot choice leaves the rail alone (Oefenen and Scene both there)', desk);
  check(await B.ev(`return getComputedStyle(document.querySelector('#logo h1')).display!=='none'&&!!document.querySelector('#logo akkoord-mascot').offsetWidth`), 'lid 1440: the logo with its word mark, as before');
  await B.go('/liedjes'); await B.until(`return document.getElementById('vSongs').classList.contains('active')`);
  await B.ev(`const l=document.getElementById('logo');l.focus();l.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))`);
  check(await B.until(`return location.pathname.endsWith('/vandaag')`), 'lid 1440: the logo is a link the keyboard reaches: Enter opens Vandaag', await B.ev(path));
  finish();
} catch (e) { finish(e) }
