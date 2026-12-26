// Browser test of the start page (UX §4ad, Vandaag): `/` opens it for
// everyone signed in, tailored per role from one route and one set of parts.
//   - Bram is lid of De Wolven and of Koperkapel: one Straks across both
//     bands, Beslissen per band (the tab's first), Voor jou apart; a vote
//     answered in place; a Koperkapel row switches band first. The page is
//     weighted tiles under a day ribbon (UX §4ag): no overlap, no holes, at
//     most one solid tile, the ribbon 14 days wide at 1440 and 7 at 390; live
//     tiles flip now and then, never with reduced motion.
//   - Vera is invaller in De Wolven: no lid rows; the line on top offers her tour (I20 F18).
//   - Leren voor for every band (W33, a dep in a second band): Bram's De
//     Wolven leerlijst shows on Vandaag while Koperkapel's tab is open, names
//     De Wolven and opens its Oefenen there.
//   - Joris follows De Wolven as aanhang: Optredens with the song count, a
//     Kom je? answered in place, never lyrics or rehearsals; then he joins
//     Koperkapel and gets the mixed page.
//   - Kees (admin) gets the Beheer line once something waits; Vera
//     (bemiddelaar) the Bemiddeling line; nobody else.
//   - Muziek maken (U96, the Spoor, UX §4ao) is on Band → Overzicht, not on
//     Vandaag (P0-24): Bram's six stations with the band's songs (Avondrood on
//     Instuderen by itself: it is on the set of a gig to come), his next step
//     one tap to its home, every station and song one tap; a ghost line for
//     Koperkapel's founder Kees; Vera's three stations; nothing for aanhang;
//     wide at 1440 and 390, light and dark; the traveller and the breathing
//     off with reduced motion.
// At 1440 and 390 (E2E_SHOTS for screenshots); on phones Vandaag is the first bottom tab.
// usage: node test/e2e/vandaag.mjs <baseURL> <newWolven> <newKoperkapel> <directW1> <directW2> <directK1> <directK2> <bin> <db>
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
import { MAKE_WAV } from './listenshots.mjs';
const [BASE, NEW_W, NEW_K, DW1, DW2, DK1, DK2, BIN, DB] = process.argv.slice(2);
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const sql = q => execFileSync('sqlite3', ['-cmd', '.timeout 5000', DB, q], { encoding: 'utf8' }).trim();
const acct = name => /^(\d+)\s/m.exec(cli('list', '-q', name).split('\n').slice(1).find(l => l.includes(name)) ?? '')?.[1];
const SHOTS = process.env.E2E_SHOTS || process.env.SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const DAY = n => iso(new Date(Date.now() + n * 864e5));
const path = `return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')`;
const toast = (p, re) => p.until(`const t=document.getElementById('toast');return t&&${re}.test(t.textContent)&&t.textContent`);
const railShown = p => p.ev(`return [...document.querySelectorAll('nav.rail a[data-nav]')].filter(a=>getComputedStyle(a).display!=='none').map(a=>a.dataset.nav)`);
const ready = p => p.until(`return document.getElementById('vToday').classList.contains('active')&&!!document.querySelector('#vToday .tkop')`, 9000);
async function both(p, name, sel) {
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await p.size(w, h); await sleep(300);
    if (w === 390) check(await p.ev(`return document.documentElement.scrollWidth<=392&&document.getElementById('vToday').scrollWidth<=document.getElementById('vToday').clientWidth+1`), `${name}: no sideways scroll at 390`);
    if (sel) check(await p.ev(`const e=document.querySelector(${JSON.stringify(sel)});if(!e)return false;const r=e.getBoundingClientRect();return r.width>0&&r.right<=innerWidth+1`), `${name}: ${sel} fits at ${w}`);
    if (SHOTS) await p.shot(`${SHOTS}/vandaag-${name}-${w}-light.png`); // S68: these are light; the name says so
  }
  await p.size(1280, 900); await sleep(200);
}
/** The tiling (UX §4ag) at 1440 and 390: no overlap, the master first and
 * top-left, at most one solid tile and only when it is the master and Nu. */
async function tiling(p, name) {
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await p.size(w, h); await sleep(300);
    const r = await p.ev(`const ts=[...document.querySelectorAll('#jdTiles>[data-w]')].map(e=>({w:e.dataset.w,u:e.dataset.u,m:e.hasAttribute('data-master'),r:e.getBoundingClientRect(),bg:getComputedStyle(e).backgroundColor}));
      const over=ts.some((a,i)=>ts.some((b,j)=>j>i&&a.r.left<b.r.right-1&&b.r.left<a.r.right-1&&a.r.top<b.r.bottom-1&&b.r.top<a.r.bottom-1));
      const m=ts.find(t=>t.m), first=ts.filter(t=>t.w!=='quick').sort((a,b)=>a.r.top-b.r.top||a.r.left-b.r.left)[0];
      const solid=ts.filter(t=>t.bg==='rgb(195, 54, 32)');
      return {n:ts.length,over,master:m?.w,first:first?.w,solid:solid.map(t=>t.w),ok:!over&&m&&first&&m.w===first.w&&solid.every(t=>t.m&&t.u==='1')&&solid.length<=1}`);
    check(r?.ok, `${name}: tiles at ${w}: no overlap, the master first, at most one solid tile`, r);
    if (w === 1440) { const t = await tallLists(p); check(t.length === 0, `${name}: at 1440 no list tile leaves a tall empty area (S37)`, t);
      if (t.length) console.log('FAIL   tiles ' + name + ': ' + await p.ev(`return [...document.querySelectorAll('#jdTiles>[data-w]')].map(e=>e.dataset.w+(e.dataset.u)+(e.hasAttribute('data-mine')?'*':'')+' '+e.style.getPropertyValue('--dc').replace(/ /g,'')+' '+e.style.getPropertyValue('--dr').replace(/ /g,'')).join(', ')`)) }
    // What waits for you comes first (UX §4af, J44): in view without scrolling; on a phone every
    // tile of yours above every other one but Nu; at 1440 nothing quiet above one of yours; a line
    // whose step waits shows that step.
    const y = await p.ev(`for(let a=document.getElementById('vToday');a;a=a.parentElement)a.scrollTop=0;scrollTo(0,0);
      let fold=innerHeight;for(let a=document.getElementById('jdTiles').parentElement;a&&a!==document.body;a=a.parentElement){const s=getComputedStyle(a);if(/(auto|scroll)/.test(s.overflowY))fold=Math.min(fold,a.getBoundingClientRect().bottom)}
      const ts=[...document.querySelectorAll('#jdTiles>[data-w]')].filter(e=>e.getClientRects().length).map(e=>({w:e.dataset.w,u:e.dataset.u,mine:e.hasAttribute('data-mine'),top:Math.round(e.getBoundingClientRect().top)}));
      const mine=ts.filter(t=>t.mine),rest=ts.filter(t=>!t.mine&&t.u!=='1'&&t.w!=='quick'),quiet=rest.filter(t=>t.u==='4');
      const go=document.querySelector('#wLoop[data-mine] .lpview:not([hidden]) .lpcall');
      return {fold:Math.round(fold),ts,first:mine.length?Math.min(...mine.map(t=>t.top)):null,
        phoneOk:mine.every(m=>rest.every(o=>o.top>m.top)),deskOk:mine.every(m=>quiet.every(o=>o.top>=m.top-1)),call:go?Math.round(go.getBoundingClientRect().top):null}`);
    check(y.first === null || y.first + 40 < y.fold, `${name}: at ${w} the first tile of yours is in view without scrolling`, y);
    check(w < 701 ? y.phoneOk : y.deskOk, `${name}: at ${w} ${w < 701 ? 'your tiles come before the rest (but Nu)' : 'nothing quiet above a tile of yours'}`, y.ts);
    if (y.call !== null) check(y.call + 24 < y.fold, `${name}: at ${w} the line's waiting step is in view without scrolling`, y);
  }
  await p.size(1280, 900); await sleep(200);
}
/** S37: a list tile (Te doen, Voor jou) at 1440 is not stretched past what
 * it holds: never more than one grid row (96 px) and a third of the tile
 * empty under its last row. A tall list may keep one spare row (the tiling
 * counts whole rows); a short one stretched to its neighbour may not. */
const tallLists = p => p.ev(`return [...document.querySelectorAll('#jdTiles>.tlist[data-w]')].filter(e=>e.getClientRects().length).map(e=>{
  const r=e.getBoundingClientRect(),pb=parseFloat(getComputedStyle(e).paddingBottom)||0;
  const last=Math.max(...[...e.children].filter(c=>c.getClientRects().length&&!c.classList.contains('tmenu')).map(c=>c.getBoundingClientRect().bottom));
  return {w:e.dataset.w,h:Math.round(r.height),empty:Math.round(r.bottom-pb-last)}}).filter(t=>t.empty>96&&t.empty*3>t.h)`);
/** A stranger asks to join with a lid invite of band (slug): a Beslissen row for its lids. */
async function ask(by, slug, name) {
  const link = (await call(by, 'POST', `/api/b/${slug}/invites`)).j;
  const P = await newPage(BASE);
  await P.go(link.path);
  await P.until(`return !document.querySelector('#inbName').hidden`);
  await P.type('#inbName', name); await P.age16(); await P.click('#inbA .pri');
  check(await by.until(`const r=await (await fetch('/api/b/${slug}/requests')).json();return r.some(x=>x.name===${JSON.stringify(name)})`), `setup: ${name} asks to join ${slug}`);
}

try {
  const B = await newPage(BASE), K = await newPage(BASE), V = await newPage(BASE), J = await newPage(BASE);
  for (const p of [B, K, V, J]) await p.size(1280, 900);
  await B.join(NEW_W, 'Bram');
  await K.join(NEW_K, 'Kees');
  await V.join(DW1, 'Vera');
  await J.join(DW2, 'Joris');
  await K.go('/vandaag');
  check(await K.until(`return document.querySelector('#tStraks a[href$="/planner"]')?.textContent.includes('Agenda')`), 'when no appointment exists Straks offers Agenda');
  await K.click('#tStraks a[href$="/planner"]');
  check(await K.until(`return location.pathname.endsWith('/planner')&&!!document.querySelector('#vPlan.active #plGrid .pday')`),'the empty agenda action opens the planning month');
  // Bram also plays in Koperkapel.
  await B.go(DK1.replace(BASE, ''));
  await B.until(`return document.getElementById('inbT')?.textContent.includes('Meedoen als')`);
  await B.age16(); await B.click('#inbA .pri');
  check(await B.until(`return location.pathname.startsWith('/b/koperkapel/')`), 'setup: Bram is in Koperkapel too');
  sql(`UPDATE members SET tier = 'invaller' WHERE display_name = 'Vera'`);
  sql(`UPDATE members SET tier = 'aanhang' WHERE display_name = 'Joris'`);

  // The week: a gig of De Wolven with a set of one song, a Koperkapel rehearsal.
  const song = (await call(B, 'POST', '/api/b/de-wolven/songs', { body: 'Title: Avondrood\n\n[Couplet]\nC G\nde zon zakt achter de stille dijk\n' })).j.id;
  const set = (await call(B, 'POST', '/api/b/de-wolven/setlists', { name: 'Winter', items: [{ song }] })).j.id;
  const gig = (await call(B, 'POST', '/api/b/de-wolven/planner/events', { day: DAY(2), part: 'avond', kind: 'optreden', state: 'bevestigd', place: 'Café De Ruif', start: '21:30', setlist: set })).j;
  check(!!gig?.id, 'setup: the gig', gig);
  check((await call(K, 'POST', '/api/b/koperkapel/planner/events', { day: DAY(4), part: 'avond', kind: 'repetitie', state: 'bevestigd', place: 'Oefenhok' })).status === 201, 'setup: a Koperkapel rehearsal');
  // A proposed rehearsal in ten days that Bram has not answered: past the phone's ribbon, inside the desktop's.
  check((await call(K, 'POST', '/api/b/koperkapel/planner/events', { day: DAY(10), part: 'avond', kind: 'repetitie', state: 'voorstel', place: 'Zolder' })).status === 201, 'setup: a Koperkapel proposal in ten days');
  const vote = (await call(B, 'POST', '/api/b/de-wolven/threads', { kind: 'drop', song, title: 'Avondrood eraf?' })).j;
  check(!!vote?.id, 'setup: a proposal to vote on', vote);
  await ask(B, 'de-wolven', 'Lotte');
  await ask(K, 'koperkapel', 'Pim');

  // ---- `/` is the start page; the URL reads /vandaag ----
  await B.go('/b/de-wolven/');
  check(await ready(B) && await B.ev(path) === '/vandaag', 'lid: / opens Vandaag', await B.ev(path));
  check(await B.until(`const t=document.querySelector('#tStraks');return t&&t.textContent.includes('Café De Ruif')`), 'lid: Straks has the gig');
  // S68: in the dark theme the whole page is dark, the content beside the rail as much as the rail, however
  // the member got there: the system setting (also switched while Vandaag is open), Ik → Instellingen → Thema
  // (then back to Vandaag in the app, and after a reload), and Licht there over a dark system.
  {
    const scheme = v => B.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: v }] });
    const shade = `const lum=c=>{const m=(c.match(/[\\d.]+/g)||[]).map(Number);return m.length<3||(m.length>3&&m[3]<.5)?null:(.2126*m[0]+.7152*m[1]+.0722*m[2])/255};
      const up=e=>{for(;e;e=e.parentElement){const l=lum(getComputedStyle(e).backgroundColor);if(l!==null)return {l:+l.toFixed(2),e:e.id||e.tagName.toLowerCase()+(e.className&&typeof e.className==='string'?'.'+e.className.split(' ')[0]:'')}}return {l:lum(getComputedStyle(document.documentElement).backgroundColor)??1,e:'html'}};
      const at=(x,y)=>up(document.elementFromPoint(x,y));
      const m=document.querySelector('main').getBoundingClientRect(),railEl=[...document.querySelectorAll('nav.rail')].find(n=>n.offsetWidth>0);
      const y=m.top+Math.min(m.height-20,400);
      const pts={mainLeft:at(m.left+6,y),mainRight:at(m.right-24,y),mainTop:at(m.left+m.width/2,m.top+6),body:{l:+lum(getComputedStyle(document.body).backgroundColor).toFixed(2),e:'body'}};
      if(railEl)pts.rail=up(railEl);
      const ls=Object.values(pts).map(p=>p.l);return {dark:ls.every(l=>l<.2),light:ls.every(l=>l>.8),pts}`;
    const page = async (want, how, tag) => {
      for (const [w, h] of [[1440, 900], [390, 844]]) {
        await B.size(w, h); await sleep(300);
        const r = await B.ev(`await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));${shade}`);
        check(r?.[want], `S68: Vandaag is ${want} all over at ${w} (${how})`, r);
        if (SHOTS && tag) await B.shot(`${SHOTS}/s68-${tag}-${w}-${want}.png`);
      }
    };
    await scheme('dark'); await page('dark', 'system dark at load', 'system');
    await scheme('light'); await page('light', 'system light', 'system');
    await scheme('dark'); await page('dark', 'system switched to dark while Vandaag is open');
    await scheme('light');
    await B.size(1440, 900); await B.go('/b/de-wolven/ik/instellingen');
    await B.until(`return document.querySelector('[data-set=theme][data-v=dark]')?.offsetWidth>0`);
    await B.click('[data-set=theme][data-v=dark]');
    check(await B.until(`return document.documentElement.dataset.theme==='dark'`), 'S68: Ik → Instellingen → Thema Donker sets the dark theme');
    await B.click('nav.rail a[data-nav=vandaag]'); await ready(B);
    await page('dark', 'Thema Donker in Instellingen, then Vandaag in the app');
    await B.go('/b/de-wolven/'); await ready(B);
    await page('dark', 'Thema Donker in Instellingen, after a reload', 'thema');
    await B.size(1440, 900); await B.go('/b/de-wolven/ik/instellingen');
    await B.until(`return document.querySelector('[data-set=theme][data-v=light]')?.offsetWidth>0`);
    await B.click('[data-set=theme][data-v=light]'); await scheme('dark');
    await B.click('nav.rail a[data-nav=vandaag]'); await ready(B);
    await page('light', 'Thema Licht in Instellingen over a dark system', 'thema');
    await B.size(1440, 900); await B.go('/b/de-wolven/ik/instellingen');
    await B.until(`return document.querySelector('[data-set=theme][data-v=auto]')?.offsetWidth>0`);
    await B.click('[data-set=theme][data-v=auto]'); await scheme('light');
    check(await B.until(`return !document.documentElement.dataset.theme`), 'S68: Thema back to Automatisch');
    await B.go('/b/de-wolven/'); await ready(B); await B.size(1280, 900); await sleep(200);
  }
  // I09: Kom je? has one home, the day sheet; Vandaag asks it once, as a line in Straks, and Begin hier not again.
  const kom = await B.until(`const b=document.querySelector('#tStraks #tKom');return b?{slug:b.dataset.slug,ev:b.dataset.kom,text:b.textContent}:null`);
  check(!!kom && /Kom je\?/.test(kom.text), 'lid: Straks has one Kom je? line', kom);
  check(await B.ev(`return !document.querySelector('#vToday [data-kind=begin_planner]')`), 'lid: Begin hier does not ask Kom je? a second time');
  // The leader, 23 Dec (S49): the Kom je? line carries Kan and Kan niet, as the push does; one tap answers,
  // a toast offers Ongedaan maken; the line itself still opens the day sheet.
  const komAns = await B.ev(`const b=[...document.querySelectorAll('#tStraks [data-kom-ans]')];return b.map(x=>x.dataset.komAns+':'+x.textContent.trim()+':'+(x.getBoundingClientRect().height>=44))`);
  check(komAns?.join() === 'kan:Kan:true,niet:Kan niet:true', 'lid: the Kom je? line carries Kan and Kan niet (44 px)', komAns);
  const komAt = await B.ev(`const b=document.querySelector('#tStraks [data-kom-ans=niet]');return b?{day:b.dataset.day,part:b.dataset.part}:null`);
  const answered = () => sql(`SELECT count(*) FROM availability a JOIN workspaces w ON w.id=a.workspace_id WHERE w.slug='${kom?.slug}' AND a.day='${komAt?.day}' AND a.part='${komAt?.part}' AND a.answer='niet'`);
  if (SHOTS) { for (const [w, h] of [[390, 844], [1440, 900]]) for (const dark of [false, true]) {
    await B.size(w, h); await B.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] }); await sleep(300);
    await B.ev(`document.querySelector('#tStraks #tKom')?.scrollIntoView({block:'center'})`); await sleep(150);
    await B.shot(`${SHOTS}/s49-straks-kan-${w}-${dark ? 'dark' : 'light'}.png`);
  } await B.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] }); await B.size(1280, 900); await sleep(300); }
  check(await B.ev(`const b=document.querySelector('#tStraks [data-kom-ans=niet]');if(!b)return false;b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return (hit===b||b.contains(hit))&&document.documentElement.scrollWidth<=innerWidth+1`), 'lid: Kan niet on the Kom je? line is in reach and tappable');
  if (komAt) {
    await B.click('#tStraks [data-kom-ans=niet]');
    check(await B.until(`return /Ongedaan/.test(document.getElementById('toast')?.textContent||'')&&!document.querySelector('#tStraks [data-kom-ans][data-day="${komAt.day}"]')`, 6000) && answered() === '1',
      'lid: Kan niet on the Kom je? line answers in place, the line moves on, a toast offers Ongedaan maken', [answered(), await B.ev(`return document.getElementById('toast')?.textContent`)]);
    await B.ev(`[...document.querySelectorAll('#toast button')].find(b=>/Ongedaan/.test(b.textContent))?.click()`);
    check(await B.until(`return !!document.querySelector('#tStraks [data-kom-ans=niet][data-day="${komAt.day}"]')`, 6000) && answered() === '0', 'lid: Ongedaan maken opens the question again', answered());
  }
  if (kom?.slug === 'de-wolven') {
    await B.click('#tStraks #tKom');
    check(await B.until(`return !!document.querySelector('#inspB .plkom[data-ev="${kom.ev}"] [data-ans]')&&location.pathname.endsWith('/vandaag')`), 'lid: the Kom je? line opens the day sheet over Vandaag');
    await B.click('#inspX'); await sleep(300);
  }
  // One owner per event (U83): the ribbon has the coming week, Straks what is next with its actions.
  // The rehearsal in four days is on the ribbon only; the proposal in ten days is a Daarna row on a phone
  // (its ribbon stops at 7 days), marked as waiting for Bram, and not at 1440 (its ribbon has 14).
  check(await B.ev(`return ![...document.querySelectorAll('#tStraks .tnrow')].some(r=>/Oefenhok/.test(r.textContent))`), 'lid: Daarna does not repeat the rehearsal on the ribbon', await B.ev(`return document.getElementById('tStraks').textContent`));
  const daarna = async w => { await B.size(w, w > 700 ? 900 : 844); await sleep(300); return B.ev(`return [...document.querySelectorAll('#tStraks .tnrow')].filter(r=>r.getClientRects().length).map(r=>r.textContent.replace(/\\s+/g,' ').trim())`) };
  const d390 = await daarna(390), d1440 = await daarna(1440);
  check(d390.length === 1 && /Repetitie/.test(d390[0]) && /voorstel · nog jouw antwoord/.test(d390[0]) && /Koperkapel/.test(d390[0]), 'lid (390): Daarna has the proposal past the ribbon, with its date block, marked "voorstel · nog jouw antwoord"', d390);
  check(d1440.length === 0 && await B.ev(`return !![...document.querySelectorAll('#jdRibbon .rd')][10]?.querySelector('.mk-ask')`), 'lid (1440): no Daarna rows; the proposal is on the 14-day ribbon as an ask', d1440);
  // Snel holds actions, never a place the navigation in view already has (U83, D4/D5).
  const snel = () => B.ev(`return [...document.querySelectorAll('#wSnel [data-q]')].filter(b=>b.getClientRects().length).map(b=>b.dataset.q)`);
  const bar = () => B.ev(`return [...document.querySelectorAll('nav.rail a[href]')].filter(a=>a.getClientRects().length).map(a=>a.getAttribute('href').replace(/^\\/b\\/[^/]+/,''))`);
  check(JSON.stringify(await snel()) === '["record","night"]', 'lid (1440): Snel keeps only actions (Opnemen, Avond vastleggen); the rail has Agenda and Oefenen', await snel());
  await B.size(390, 844); await sleep(400);
  const s390 = await snel(), b390 = await bar(), hrefs = await B.ev(`return Object.fromEntries([...document.querySelectorAll('#wSnel [data-q]')].map(b=>[b.dataset.q,b.getAttribute('href')]))`);
  check(s390.includes('record') && s390.every(q => q === 'record' || !b390.includes(hrefs[q])), 'lid (390): Snel has Opnemen and nothing the phone bar holds', { s390, b390 });
  // Controls above the fold, page only (U76's measure): logged for the report.
  const fold = w => B.ev(`const v=document.getElementById('vToday');const c=[...v.querySelectorAll('a[href],button,input,select,textarea')].filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&getComputedStyle(e).visibility!=='hidden'&&!e.closest('[hidden],.tback')});return {above:c.filter(e=>e.getBoundingClientRect().top<innerHeight).length,total:c.length,w:${w}}`);
  console.log('controls', JSON.stringify(await fold(390)));
  await B.size(1440, 900); await sleep(300);
  console.log('controls', JSON.stringify(await fold(1440)));
  await B.size(1280, 900); await sleep(200);
  check(await B.ev(`return document.querySelector('.tkctx').textContent.includes('De Wolven en Koperkapel')`), 'lid: the Kop names both bands');
  const groups = await B.ev(`return [...document.querySelectorAll('#jdDecide .tgroup')].map(h=>h.textContent)`);
  check(groups[0] === 'De Wolven' && groups[1] === 'Koperkapel', 'lid: Beslissen per band, the tab’s first', groups);
  check(await B.ev(`return !!document.querySelector('#jdAccount [data-kind=recovery]')&&!document.querySelector('#jdTodo [data-kind=recovery]')`), 'lid: the account’s chores are Voor jou, apart from Te doen');
  const asks = await B.ev(`return [...document.querySelectorAll('#jdDecide .trow[data-kind=request]')].map(r=>r.textContent).join('|')`);
  check(asks.includes('Lotte wil erbij') && asks.includes('Pim wil erbij'), 'lid: the join requests of both bands are listed', asks);
  check(await B.ev(`return !document.getElementById('vToday').textContent.includes('Recente activiteit')&&!document.getElementById('jdStart')`), 'lid: no Recente activiteit, no start checkbox');
  await both(B, 'lid', '#tStraks');
  await tiling(B, 'lid');

  // ---- Muziek maken (U96): the loop as a line, the band's songs on it ----
  const loopOf = (p, id = 'wLoop') => p.ev(`const t=document.getElementById(${JSON.stringify(id)});if(!t)return null;const v=t.querySelector('.lpview:not([hidden])')||t,st=[...v.querySelectorAll('.lpst')];
    return {mode:t.dataset.mode,band:t.dataset.band,u:t.dataset.u,tiles:document.querySelectorAll('[id^=wLoop]').length,bands:[...t.querySelectorAll('.lpband')].map(b=>b.textContent.trim()),pressed:t.querySelector('.lpband[aria-pressed=true]')?.textContent.trim(),
      steps:st.map(s=>s.dataset.step),hrefs:Object.fromEntries(st.map(s=>[s.dataset.step,s.querySelector('.lpname').getAttribute('href')])),
      dots:st.every(s=>s.querySelector('a.lpdot')?.getAttribute('href')===s.querySelector('.lpname').getAttribute('href')),dim:v.querySelectorAll('.lpdot.dim').length,
      next:v.querySelector('.lpgo')?.getAttribute('href'),title:v.querySelector('.lpct b')?.textContent,key:v.querySelector('.lpct small')?.textContent,
      chips:[...v.querySelectorAll('.lpchip')].map(c=>c.textContent.trim()),you:v.querySelector('.lpst.you')?.dataset.step,text:v.textContent,head:t.querySelector('.lphead')?.textContent}`);
  // Muziek maken left Vandaag for Band → Overzicht (P0-24): the band's state, not a daily step.
  await B.go('/b/de-wolven/'); await ready(B);
  check(await B.ev(`return !document.querySelector('[id^=wLoop],[data-w=loop]')`), 'loop (lid): Muziek maken is not on Vandaag');
  const bandReady = p => p.until(`return document.getElementById('vBand')?.classList.contains('active')&&!!document.getElementById('wLoop')`, 9000);
  await B.go('/b/de-wolven/band'); await bandReady(B);
  check(await B.until(`return !!document.getElementById('wLoop')`), 'loop (lid): Muziek maken is on Band → Overzicht');
  // I09: Klaar voor lives on the gig page; Band → Overzicht keeps one line pointing there (#bReady), above the loop.
  check(await B.ev(`const k=document.getElementById('bReady')?.getBoundingClientRect(),l=document.getElementById('wLoop').getBoundingClientRect();return !k||l.top>=k.bottom-1`), 'loop (lid): under the Klaar voor line');
  const L = await loopOf(B);
  check(L?.mode === 'full' && L.steps.join() === 'kiezen,uitzoeken,oefenen,klaar,spelen,terug', 'loop (lid): six stations in loop order', L);
  check(L.dots && /\/overleg\/onderwerpen$/.test(L.hrefs.kiezen) && /\/liedjes\?status=uitzoeken$/.test(L.hrefs.uitzoeken) && /\/oefenen$/.test(L.hrefs.oefenen)
    && /\/liedjes\?status=klaar$/.test(L.hrefs.klaar) && L.hrefs.spelen.endsWith(`/setlijsten/${set}`) && /\/opnames/.test(L.hrefs.terug), 'loop (lid): every station (dot and name) links to its home', L.hrefs);
  // Nothing else on the band page holds the vote: Jouw volgende stap is the vote.
  check(/^Stem over 1 voorstel$/.test(L.title) && L.next?.endsWith(`/overleg/${vote.id}`) && L.you === 'kiezen' && L.key === 'Jouw volgende stap', 'loop (lid): Jouw volgende stap is the vote', L);
  // Avondrood is on the set of the gig to come: its status worked itself out to Instuderen (P0-24).
  check(L.chips.includes('Avondrood') && !L.text.includes('zon zakt'), 'loop (lid): the band’s song on its station, never song text', L.chips);
  check(await B.ev(`return !!document.querySelector('#wLoop .lpst[data-step=oefenen] .lpchip')&&[...document.querySelectorAll('#wLoop .lpst[data-step=oefenen] .lpchip')].some(c=>c.textContent.includes('Avondrood'))`), 'loop (lid): Avondrood on Instuderen without anyone setting it (on the set of a gig to come)');
  // Layout: the full width; across at 1440, down at 390; nothing sideways.
  const geo = () => B.ev(`const t=document.getElementById('wLoop'),g=document.querySelector('#vBand .bpane, #vBand')?.getBoundingClientRect?.()??document.body.getBoundingClientRect(),r=t.getBoundingClientRect(),d=[...t.querySelectorAll('.lpdot')].map(x=>x.getBoundingClientRect());
    return {full:r.width>=Math.min(g.width, innerWidth)*0.6,row:d.every(x=>Math.abs(x.top-d[0].top)<2),col:d.every((x,i)=>!i||x.top>d[i-1].top+10),fit:r.right<=innerWidth+1&&t.scrollWidth<=t.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth+2,h:Math.round(r.height)}`);
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await B.size(w, h); await sleep(400);
    const gm = await geo();
    check(gm.full && gm.fit && (w > 700 ? gm.row : gm.col), `loop (lid, ${w}): wide, ${w > 700 ? 'stations across' : 'stations down'}, nothing sideways`, gm);
    for (const scheme of ['light', 'dark']) {
      await B.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] }); await sleep(250);
      // On a phone the pill is drawn by ::before inside a 44 px hit box (targets.mjs).
      const c = await B.ev(`const t=document.getElementById('wLoop'),ch=t.querySelector('.lpchip'),cb=getComputedStyle(ch).backgroundColor,bg=/^rgba\\(0, 0, 0, 0\\)$/.test(cb)?getComputedStyle(ch,'::before').backgroundColor:cb,fg=getComputedStyle(ch).color;const L=s=>{const [r,g,b]=s.match(/\\d+/g).map(Number);return (0.2126*r+0.7152*g+0.0722*b)/255};return {bg:L(bg),fg:L(fg)}`);
      check(scheme === 'dark' ? c.bg < .3 && c.fg > .6 : c.bg > .7 && c.fg < .4, `loop (${w}, ${scheme}): chips follow the colour scheme`, c);
      if (SHOTS) { await B.ev(`document.getElementById('wLoop').scrollIntoView({block:'start'})`); await sleep(150); await B.shot(`${SHOTS}/band-loop-${scheme}-${w}.png`) }
    }
    await B.send('Emulation.setEmulatedMedia', { features: [] });
  }
  await B.size(1280, 900); await sleep(200);
  check(await B.ev(`return getComputedStyle(document.querySelector('#wLoop .lptrav')).animationName==='lptravel'&&getComputedStyle(document.querySelector('#wLoop .lpst.you .lpdot'),'::after').animationName==='lpbreathe'`), 'loop: the traveller and the waiting station move (motion on)');
  check(L.tiles === 1 && !L.bands.length && L.band === 'de-wolven', 'loop (band page): one line, the band of the page, no band switcher', L);
  // Kees founded Koperkapel: its ghost line explains the loop on its band page.
  await K.go('/b/koperkapel/band'); await bandReady(K);
  const KL = await loopOf(K);
  check(KL?.mode === 'ghost' && KL.dim === 6 && KL.key === 'Zo werkt de lus' && !KL.next, 'loop (founder, empty band): the ghost line', KL);
  await K.size(1440, 900); await sleep(200); if (SHOTS) await K.shot(`${SHOTS}/band-loop-ghost-1440-light.png`);
  await K.size(390, 844); await sleep(200); check(await K.ev(`const r=document.getElementById('wLoop').getBoundingClientRect();return r.width>0&&r.right<=innerWidth+1&&document.documentElement.scrollWidth<=392`), 'loop-ghost: fits at 390');
  if (SHOTS) await K.shot(`${SHOTS}/band-loop-ghost-390-light.png`);
  await K.size(1280, 900);
  // One tap each: Klaar opens Liedjes on Klaar; the next step opens the vote; a song chip opens the song.
  await B.click('#wLoop .lpst[data-step=klaar] .lpname');
  check(await B.until(`return /\\/liedjes(\\/\\d+)?$/.test(location.pathname)&&!location.search.includes('status')&&!!document.querySelector('#sFilter [data-f=klaar].on')`), 'loop: Klaar opens Liedjes filtered on Klaar (1 tap)', await B.ev(`return location.href`));
  await B.go('/b/de-wolven/band'); await bandReady(B); await B.until(`return !!document.querySelector('#wLoop .lpgo')`);
  await B.click('#wLoop .lpgo');
  check(await B.until(`return location.pathname.endsWith('/overleg/${vote.id}')`), 'loop: Jouw volgende stap opens the vote (1 tap)', await B.ev(`return location.pathname`));
  await B.go('/b/de-wolven/band'); await bandReady(B); await B.until(`return !!document.querySelector('#wLoop .lpchip')`);
  await B.ev(`[...document.querySelectorAll('#wLoop .lpchip')].find(c=>c.textContent.includes('Avondrood')).click()`);
  check(await B.until(`return location.pathname.endsWith('/liedjes/${song}')`), 'loop: a song chip opens the song (1 tap)', await B.ev(`return location.pathname`));
  await B.go('/b/de-wolven/'); await ready(B); await B.until(`return !!document.getElementById('jdRibbon')`);
  // The ribbon: the gig in two days (filled) and Koperkapel's rehearsal (outline), in words at 1440.
  await B.size(1440, 900); await sleep(300);
  check(await B.ev(`const d=[...document.querySelectorAll('#jdRibbon .rd')].filter(x=>getComputedStyle(x).display!=='none');const a=i=>d[i].querySelector('a.rev');return d.length===14&&d[2].querySelector('.mk-gig')&&a(2).querySelector('.rt').textContent==='21:30'&&/Optreden 21:30/.test(a(2).title)&&d[4].querySelector('.mk-reh')&&/Koperkapel/.test(a(4).getAttribute('aria-label'))`), 'lid: the ribbon, 14 days, the gig and the rehearsal with their shapes and times, in words for screen readers');
  // A word in a day cell shows whole or not at all: never cut, never broken over lines.
  check(await B.ev(`return [...document.querySelectorAll('#jdRibbon .rev')].every(a=>{const r=a.querySelector('.rl');const k=a.querySelector('.kw');return r.getClientRects().length===1&&r.getBoundingClientRect().height<20&&(!k.offsetHeight||k.scrollWidth<=k.clientWidth+1)})`), 'lid: ribbon words fit whole on one line or are left out', await B.ev(`return [...document.querySelectorAll('#jdRibbon .rev')].map(a=>a.innerText.replace(/\\n/g,'/')).join(' | ')`));
  check(await B.ev(`return getComputedStyle(document.getElementById('jdRibbonNext')).display==='none'`), 'lid: no summary line at 1440');
  await B.size(390, 844); await sleep(300);
  check(await B.ev(`const d=[...document.querySelectorAll('#jdRibbon .rd')].filter(x=>getComputedStyle(x).display!=='none');const n=document.getElementById('jdRibbonNext');return d.length===7&&getComputedStyle(n).display!=='none'&&/optreden 21:30 · Café De Ruif/.test(n.textContent)`), 'lid: 7 days at 390 and the summary line says when and where', await B.ev(`return document.getElementById('jdRibbonNext').textContent`));
  check(await B.ev(`return [...document.querySelectorAll('#jdRibbon a.rev')].every(a=>a.getAttribute('aria-label'))`), 'lid: each ribbon event names itself in words');
  // Visual review (S49): ribbon at 390 and 1440, light and dark.
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
  if (SHOTS) for (const [w, h] of [[390, 844], [1440, 900]]) for (const dark of [false, true]) {
    await B.size(w, h); await B.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] }); await sleep(300);
    await B.ev(`document.querySelector('#jdRibbon')?.scrollIntoView({block:'center'})`); await sleep(150);
    await B.shot(`${SHOTS}/s49-ribbon-${w}-${dark ? 'dark' : 'light'}.png`);
  }
  if (SHOTS) { await B.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] }); await B.size(390, 844); await sleep(300) }
  await B.size(1280, 900);
  // Motion: a live tile flips to its second face now and then, and back.
  await B.go('/b/de-wolven/'); await ready(B);
  check(await B.until(`return document.querySelector('#vToday .jdwrap')?.dataset.motion==='on'&&!!document.querySelector('.tile.tflip')`), 'motion: on, with a tile that has a second face');
  await B.ev(`window.__flips=0;new MutationObserver(m=>m.forEach(x=>{if(x.target.classList?.contains('flipped'))window.__flips++})).observe(document.getElementById('jdTiles'),{attributes:true,subtree:true,attributeFilter:['class']})`);
  await B.ev(`document.activeElement?.blur()`);
  check(await B.until(`const t=document.querySelector('.tile.flipped');return !!t&&[...t.querySelectorAll('.trow,.tnrow,button,.tmore')].every(e=>getComputedStyle(e).visibility==='visible')`, 14000), 'motion: a tile flipped its head to the second face; its rows and buttons stay in reach');
  check(await B.until(`return !document.querySelector('.tile.flipped')`, 8000), 'motion: and flipped back');
  // One decision, one membership request and one direct message at the same
  // time. The message has its own count and still opens the original thread.
  const bram=(await call(B,'GET','/api/b/de-wolven/me')).j.id;
  const dm=(await call(V,'POST',`/api/b/de-wolven/members/${bram}/gesprek`,{})).j.conv;
  const taskCount=async()=> (await call(B,'GET','/api/b/de-wolven/me/overzicht')).j.todo_count;
  const before=await taskCount();
  for(const text of ['Gaan de standaards mee?','Ik neem er twee mee.'])
    check((await call(V,'POST',`/api/b/de-wolven/convs/${dm}/messages`,{text})).status===201,'player sends a direct message');
  await B.go('/b/de-wolven/vandaag');
  check(await B.until(`const chat=document.querySelector('#jdChat');return chat?.innerText.includes('Wie schreef me')&&
    chat.querySelector('.tv')?.textContent.includes('2 nieuwe berichten')&&chat.querySelector('a[data-kind=gesprek]')?.href.endsWith('/overleg/${dm}')&&
    !document.querySelector('#jdTodo [data-kind=gesprek],#jdAccount [data-kind=gesprek]')&&
    !!document.querySelector('#jdDecide [data-vote="${vote.id}"]')&&!!document.querySelector('#jdDecide [data-kind=request]')`),
    'messages, a vote and a membership decision coexist in their own places');
  check(await taskCount()===before,'two private messages do not add a task to Ik');
  await B.click('#jdChat [data-kind=gesprek]');
  check(await B.until(`return location.pathname.endsWith('/overleg/${dm}')&&document.querySelector('#vTalk .tkmain')?.textContent.includes('twee mee')`),'the message row opens the conversation');
  // E70: Wie schreef me stays on for everyone with new messages; each person can switch it off (its ⋯ menu),
  // the page foot keeps the way back, the server leaves it out too (the phone and the laptop agree).
  const menuItem = re => `[...document.querySelectorAll('.pop.ctx [role=menuitem]')].find(b=>${re}.test(b.textContent))`;
  // Leave the conversation first: a message that arrives while it is open on screen is read at once (by design).
  await B.go('/b/de-wolven/vandaag'); await ready(B);
  check((await call(V,'POST',`/api/b/de-wolven/convs/${dm}/messages`,{text:'Nog een vraag over donderdag.'})).status===201,'player sends another message');
  await B.go('/b/de-wolven/vandaag'); await ready(B);
  check(await B.until(`const b=document.querySelector('#jdChat #jdChatMenu');if(!b)return false;const r=b.getBoundingClientRect();return r.width>=24&&r.height>=24&&b.getAttribute('aria-haspopup')==='menu'`, 15000), 'chat tile: on with a new message, its ⋯ menu in reach'); // Vandaag reloads a provider that missed its deadline (late) on a busy server
  for (const [w, h] of [[1440, 900], [390, 844]]) for (const dark of [false, true]) {
    await B.size(w, h); await B.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] }); await sleep(250);
    check(await B.ev(`const t=document.getElementById('jdChat'),b=document.getElementById('jdChatMenu');const a=t.getBoundingClientRect(),r=b.getBoundingClientRect();return r.right<=a.right+1&&r.top>=a.top-1&&r.left>=a.left`), `chat tile: ⋯ sits inside the tile at ${w}`);
    if (SHOTS) { await B.ev(`document.getElementById('jdChat').scrollIntoView({block:'center'})`); await sleep(150); await B.shot(`${SHOTS}/e70-tile-${w}-${dark ? 'dark' : 'light'}.png`) }
  }
  await B.send('Emulation.setEmulatedMedia', { features: [] }); await B.size(1280, 900); await sleep(200);
  await B.click('#jdChatMenu');
  check(await B.until(`return !!${menuItem('/Uitzetten op Vandaag/')}`), 'chat tile: ⋯ offers Uitzetten op Vandaag');
  await B.ev(`${menuItem('/Uitzetten op Vandaag/')}.click()`);
  check(await B.until(`return !document.querySelector('#jdChat')&&/Wie schreef me staat uit/.test(document.getElementById('jdHidden')?.textContent||'')&&!!document.querySelector('#jdHidden [data-unhide=chat]')`), 'chat tile: gone at once, the page foot says it is off with Weer aanzetten');
  check(await B.until(`const r=await (await fetch('/api/me/start')).json();return Array.isArray(r.widgets)&&!r.widgets.some(w=>w.id==='chat')`, 8000), 'chat tile: the server leaves it out too, so another device agrees');
  for (const [w, h] of [[1440, 900], [390, 844]]) for (const dark of [false, true]) {
    await B.size(w, h); await B.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] }); await sleep(250);
    // The last item of the page (the foot line) can be scrolled to and tapped, above the phone bar.
    check(await B.ev(`const b=document.querySelector('#jdHidden [data-unhide=chat]');for(let a=b.parentElement;a;a=a.parentElement)a.scrollTop=a.scrollHeight;scrollTo(0,document.documentElement.scrollHeight);const r=b.getBoundingClientRect();const t=document.getElementById('toast'),ts=t&&getComputedStyle(t),tb=t&&t.getClientRects().length&&ts.visibility!=='hidden'&&+ts.opacity>0?t.getBoundingClientRect():null;const clear=!tb||tb.bottom<=r.top||tb.top>=r.bottom||tb.right<=r.left||tb.left>=r.right;const bar=[...document.querySelectorAll('nav.rail')].find(n=>getComputedStyle(n).position==='fixed'&&n.getBoundingClientRect().top>innerHeight/2);const lim=bar?bar.getBoundingClientRect().top:innerHeight;const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return r.height>=24&&r.top>=0&&r.bottom<=lim+1&&clear&&(hit===b||b.contains(hit))`), `chat tile off: Weer aanzetten in reach at the page's end, clear of the toast and tappable at ${w} ${dark ? 'dark' : 'light'}`);
    if (SHOTS) { await sleep(150); await B.shot(`${SHOTS}/e70-off-${w}-${dark ? 'dark' : 'light'}.png`) }
  }
  await B.send('Emulation.setEmulatedMedia', { features: [] }); await B.size(1280, 900); await sleep(200);
  check((await call(V,'POST',`/api/b/de-wolven/convs/${dm}/messages`,{text:'En de kabels?'})).status===201,'player sends a third message');
  await B.go('/b/de-wolven/vandaag'); await ready(B);
  check(await B.until(`return !!document.getElementById('jdHidden')`) && !(await B.ev(`return !!document.querySelector('#jdChat')`)), 'chat tile off: a new message does not bring it back');
  await B.click('#jdHidden [data-unhide=chat]');
  check(await B.until(`return !!document.querySelector('#jdChat')&&!document.getElementById('jdHidden')`), 'chat tile: Weer aanzetten shows it again with the new message');
  check(await B.until(`const r=await (await fetch('/api/me/start')).json();return (r.widgets||[]).some(w=>w.id==='chat')`, 8000), 'chat tile: the server has it back too');
  // F24: every hideable tile carries the same ⋯ in its corner (Wie schreef me's pattern); the others none.
  const startNow = async () => (await call(B, 'GET', '/api/me/start')).j?.widgets ?? [];
  const tileMenus = () => B.ev(`return [...document.querySelectorAll('#jdTiles>[data-w]')].map(t=>{const b=t.querySelector(':scope>.tmenu');const a=t.getBoundingClientRect(),r=b?.getBoundingClientRect();
    return {w:t.dataset.w,menu:!!b,shown:!!t.getClientRects().length,label:b?.getAttribute('aria-label')||'',popup:b?.getAttribute('aria-haspopup')||'',inside:!r||(r.width>=24&&r.height>=24&&r.right<=a.right+1&&r.top>=a.top-1&&r.left>=a.left&&r.bottom<=a.bottom+1)}})`);
  {
    const ws = await startNow(), hide = new Set(ws.filter(w => w.hideable).map(w => w.id));
    check(hide.size >= 3, 'tiles: Bram sees several hideable tiles', ws.map(w => w.id + (w.hideable ? '*' : '')));
    for (const [w, h] of [[1440, 900], [390, 844]]) for (const dark of [false, true]) {
      await B.size(w, h); await B.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] }); await sleep(250);
      const ms = await tileMenus();
      if (w === 1440 && !dark) { const t = await tallLists(B); check(t.length === 0, 'tiles: at 1440 Te doen and Voor jou leave no tall empty area (S37)', t) }
      check(ms.length >= 3 && ms.every(m => m.menu === hide.has(m.w)), `tiles: a ⋯ on every hideable tile and on no other at ${w}`, ms.map(m => m.w + (m.menu ? '⋯' : '')));
      check(ms.filter(m => m.menu).every(m => m.popup === 'menu' && /^Meer bij /.test(m.label) && (m.inside || !m.shown)), `tiles: each ⋯ names its tile, opens a menu and sits inside the tile at ${w} ${dark ? 'dark' : 'light'}`, ms.filter(m => m.menu));
      // Two views: the first tile with a ⋯ at the top, then the last one (Snel or Voor jou near the page's end).
      if (SHOTS) for (const [k, sel] of [['a', 'first'], ['b', 'last']]) {
        await B.ev(`const ts=[...document.querySelectorAll('#jdTiles>[data-w]>.tmenu')].filter(b=>b.getClientRects().length);const t=ts${sel === 'first' ? '[0]' : '.at(-1)'}?.parentElement;if(t){t.scrollIntoView({block:'start'});scrollBy(0,-80)}`);
        await sleep(150); await B.shot(`${SHOTS}/f24-tiles-${w}-${dark ? 'dark' : 'light'}-${k}.png`);
      }
    }
    // S37: the same tiles at 1280 (the desk tiling), checked and, with shots, in both themes.
    await B.size(1280, 900); await sleep(250);
    { const t = await tallLists(B); check(t.length === 0, 'tiles: at 1280 no list tile leaves a tall empty area (S37)', t) }
    if (SHOTS) for (const dark of [false, true]) {
      await B.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] }); await sleep(200);
      await B.ev(`const t=document.querySelector('#jdTiles>[data-w=todo]')||document.querySelector('#jdTiles>[data-w]');t.scrollIntoView({block:'start'});scrollBy(0,-80)`);
      await sleep(150); await B.shot(`${SHOTS}/f24-tiles-1280-${dark ? 'dark' : 'light'}.png`);
    }
    await B.send('Emulation.setEmulatedMedia', { features: [] }); await B.size(1280, 900); await sleep(200);
    // Two calm tiles off, one after the other: each leaves at once; the foot counts them and gives each back.
    const seen = new Set((await tileMenus()).filter(m => m.shown).map(m => m.w));
    const calm = ws.filter(w => w.hideable && w.u !== 1 && w.id !== 'chat' && seen.has(w.id)).map(w => w.id);
    const pick = [...(calm.includes('quick') ? ['quick'] : []), ...calm.filter(x => x !== 'quick')].slice(0, 2);
    check(pick.length === 2, 'tiles: two calm hideable tiles to switch off', calm);
    const names = [];
    for (const id of pick) {
      names.push(await B.ev(`return document.querySelector('#jdTiles>[data-w=${id}]>.tmenu').getAttribute('aria-label').replace(/^Meer bij /,'')`));
      await B.ev(`document.querySelector('#jdTiles>[data-w=${id}]>.tmenu').click()`);
      check(await B.until(`return !!${menuItem('/Uitzetten op Vandaag/')}`), `tiles: ${id}'s ⋯ offers Uitzetten op Vandaag`);
      await B.ev(`${menuItem('/Uitzetten op Vandaag/')}.click()`);
      check(await B.until(`return !document.querySelector('#jdTiles>[data-w=${id}]')`), `tiles: ${id} leaves at once`);
    }
    check(await B.until(`return /2 tegels staan uit/.test(document.getElementById('jdHidden')?.textContent||'')&&!!document.querySelector('#jdHidden [data-unhide-menu]')`), 'tiles: the foot says two tiles are off, with Weer aanzetten');
    check(await B.until(`const r=await (await fetch('/api/me/start')).json();return !(r.widgets||[]).some(w=>${JSON.stringify(pick)}.includes(w.id))`, 8000), 'tiles: the server leaves both out too');
    for (const [w, h] of [[1440, 900], [390, 844]]) for (const dark of [false, true]) {
      await B.size(w, h); await B.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] }); await sleep(250);
      check(await B.ev(`const b=document.querySelector('#jdHidden [data-unhide-menu]');for(let a=b.parentElement;a;a=a.parentElement)a.scrollTop=a.scrollHeight;scrollTo(0,document.documentElement.scrollHeight);const r=b.getBoundingClientRect();const t=document.getElementById('toast'),ts=t&&getComputedStyle(t),tb=t&&t.getClientRects().length&&ts.visibility!=='hidden'&&+ts.opacity>0?t.getBoundingClientRect():null;const clear=!tb||tb.bottom<=r.top||tb.top>=r.bottom||tb.right<=r.left||tb.left>=r.right;const bar=[...document.querySelectorAll('nav.rail')].find(n=>getComputedStyle(n).position==='fixed'&&n.getBoundingClientRect().top>innerHeight/2);const lim=bar?bar.getBoundingClientRect().top:innerHeight;const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return r.height>=24&&r.top>=0&&r.bottom<=lim+1&&clear&&(hit===b||b.contains(hit))`), `tiles off: Weer aanzetten in reach at the page's end, clear of the toast and tappable at ${w} ${dark ? 'dark' : 'light'}`);
      if (SHOTS) { await sleep(150); await B.shot(`${SHOTS}/f24-off-${w}-${dark ? 'dark' : 'light'}.png`) }
      await B.click('#jdHidden [data-unhide-menu]');
      // The menu lists each tile, nothing else (S43: no Alles weer aanzetten); its last item is in reach and tappable.
      check(await B.until(`const its=[...document.querySelectorAll('.pop [role=menuitem]')];return its.length===2&&${JSON.stringify(names)}.every(n=>its.some(b=>b.textContent.includes(n)))&&!document.querySelector('.pop')?.textContent.includes('Alles weer aanzetten')`), `tiles off: the foot's menu lists just the two tiles at ${w}`);
      check(await B.ev(`const b=[...document.querySelectorAll('.pop [role=menuitem]')].at(-1);b.scrollIntoView({block:'nearest'});const r=b.getBoundingClientRect();const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return r.top>=0&&r.bottom<=innerHeight+1&&(hit===b||b.contains(hit))`), `tiles off: the menu's last item is in reach and tappable at ${w} ${dark ? 'dark' : 'light'}`);
      if (SHOTS) { await sleep(150); await B.shot(`${SHOTS}/f24-offmenu-${w}-${dark ? 'dark' : 'light'}.png`) }
      await B.ev(`document.querySelector('.pop [role=menuitem]')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
      check(await B.until(`return !document.querySelector('.pop [role=menuitem]')`), `tiles off: Escape closes the foot's menu at ${w}`);
    }
    await B.send('Emulation.setEmulatedMedia', { features: [] }); await B.size(1280, 900); await sleep(200);
    await B.click('#jdHidden [data-unhide-menu]');
    const first = menuItem('/' + names[0].replace(/[.*+?^${}()|[\]\\\/]/g, '\\$&') + '/');
    await B.until(`return !!${first}`);
    await B.ev(`${first}.click()`);
    check(await B.until(`return !!document.querySelector('#jdTiles>[data-w=${pick[0]}]')&&new RegExp(${JSON.stringify(names[1] + ' staat uit')}).test(document.getElementById('jdHidden')?.textContent||'')&&!!document.querySelector('#jdHidden [data-unhide=${pick[1]}]')`), 'tiles: one back from the foot menu; the foot names the other');
    await B.click(`#jdHidden [data-unhide=${pick[1]}]`);
    check(await B.until(`return !!document.querySelector('#jdTiles>[data-w=${pick[1]}]')&&!document.getElementById('jdHidden')`), 'tiles: Weer aanzetten brings the last one back, the foot line goes');
    check(await B.until(`const r=await (await fetch('/api/me/start')).json();return ${JSON.stringify(pick)}.every(id=>(r.widgets||[]).some(w=>w.id===id))`, 8000), 'tiles: the server has both back');
    // A hidden tile that is Nu still shows, says so, and its ⋯ gives it back: a rehearsal tomorrow makes Straks Nu
    // (removed again right after).
    const tomorrow = (await call(B, 'POST', '/api/b/de-wolven/planner/events', { day: DAY(1), part: 'avond', kind: 'repetitie', state: 'bevestigd', place: 'Het Hok', start: '20:00' })).j;
    check(!!tomorrow?.id, 'setup: a rehearsal tomorrow', tomorrow);
    await B.go('/b/de-wolven/vandaag'); await ready(B);
    const nu = (await startNow()).find(w => w.hideable && w.u === 1);
    check(!!nu, 'tiles: a hideable tile at Nu (Straks, a rehearsal tomorrow)', (await startNow()).map(w => w.id + ':' + w.u));
    if (nu) {
      await B.ev(`document.querySelector('#jdTiles>[data-w=${nu.id}]>.tmenu').click()`);
      await B.until(`return !!${menuItem('/Uitzetten op Vandaag/')}`); await B.ev(`${menuItem('/Uitzetten op Vandaag/')}.click()`);
      check(await B.until(`const t=document.querySelector('#jdTiles>[data-w=${nu.id}]');return !!t&&/Je had dit uitgezet/.test(t.textContent)&&!!document.querySelector('#jdHidden')`, 8000), `tiles: ${nu.id} hidden but Nu still shows and says so`);
      check(await toast(B, /blijft staan zolang het dringend is/), `tiles: switching off ${nu.id} at Nu says it stays while urgent`);
      if (SHOTS) for (const [w, h] of [[1440, 900], [390, 844]]) for (const dark of [false, true]) {
        await B.size(w, h); await B.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] }); await sleep(250);
        await B.ev(`const t=document.querySelector('#jdTiles>[data-w=${nu.id}]');t.scrollIntoView({block:'start'});scrollBy(0,-80)`); await sleep(150);
        await B.shot(`${SHOTS}/f24-nu-${w}-${dark ? 'dark' : 'light'}.png`);
      }
      if (SHOTS) { await B.send('Emulation.setEmulatedMedia', { features: [] }); await B.size(1280, 900); await sleep(200) }
      await B.ev(`document.querySelector('#jdTiles>[data-w=${nu.id}]>.tmenu').click()`);
      check(await B.until(`return !!${menuItem('/Weer aanzetten/')}&&!${menuItem('/Uitzetten op Vandaag/')}`), `tiles: ${nu.id}'s ⋯ then offers Weer aanzetten`);
      await B.ev(`${menuItem('/Weer aanzetten/')}.click()`);
      check(await B.until(`const t=document.querySelector('#jdTiles>[data-w=${nu.id}]');return !!t&&!/Je had dit uitgezet/.test(t.textContent)&&!document.getElementById('jdHidden')`), `tiles: ${nu.id} back on`);
    }
    if (tomorrow?.id) check((await call(B, 'DELETE', `/api/b/de-wolven/planner/events/${tomorrow.id}`)).status < 300, 'setup: the rehearsal tomorrow removed again');
  }
  // Reduced motion: no flips, no spring.
  await B.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await B.go('/b/de-wolven/'); await ready(B);
  check(await B.until(`return document.querySelector('#vToday .jdwrap')?.dataset.motion==='off'`), 'reduced motion: motion off');
  await B.ev(`window.__flips=0;window.__anims=0;new MutationObserver(m=>m.forEach(x=>{if(x.target.classList?.contains('flipped'))window.__flips++})).observe(document.getElementById('jdTiles'),{attributes:true,subtree:true,attributeFilter:['class']});const a=Element.prototype.animate;Element.prototype.animate=function(...x){if(this.closest?.('#jdTiles'))window.__anims++;return a.apply(this,x)}`);
  await sleep(12000);
  check(await B.ev(`return window.__flips===0&&window.__anims===0`), 'reduced motion: no tile flipped or moved in 12 s');
  // A widget changes band (the vote below goes, the page relayouts): still no animation.
  // A vote in place.
  await B.ev(`document.querySelector('#jdDecide .trow[data-vote="${vote.id}"] [data-v=ja]').click()`);
  check(await toast(B, /stem is bewaard/), 'lid: Ja voted in place');
  check(await B.until(`return !document.querySelector('#jdDecide .trow[data-vote="${vote.id}"]')`), 'lid: the vote row is gone');
  check(await B.ev(`return window.__anims===0`), 'reduced motion: the relayout did not animate');
  await B.go('/b/de-wolven/band'); await bandReady(B); await B.until(`return !!document.getElementById('wLoop')`);
  check(await B.ev(`const t=document.querySelector('#wLoop .lptrav');return (!t||getComputedStyle(t).display==='none')&&[...document.querySelectorAll('#wLoop *')].every(e=>getComputedStyle(e).animationName==='none'&&getComputedStyle(e,'::after').animationName==='none')`), 'reduced motion: the loop has no traveller and nothing breathes');
  await B.go('/b/de-wolven/'); await ready(B); await B.until(`return !!document.querySelector('#jdDecide .trow[data-switch=koperkapel][data-kind=request]')`);
  await B.send('Emulation.setEmulatedMedia', { features: [] });
  // A Koperkapel row switches band first.
  await B.ev(`document.querySelector('#jdDecide .trow[data-switch=koperkapel][data-kind=request]').click()`);
  check(await B.until(`return location.pathname==='/b/koperkapel/band/leden'`), 'lid: a Koperkapel row opens its home in Koperkapel', await B.ev(`return location.pathname`));
  check(await B.until(`return document.getElementById('toast').textContent.includes('Naar Koperkapel')`), 'lid: the toast says Naar Koperkapel');
  // The logo leads back to the start page.
  await B.click('#logo');
  check(await B.until(`return location.pathname==='/b/koperkapel/vandaag'&&!!document.querySelector('#vToday .tkop')`), 'lid: the logo opens Vandaag');
  // Phone: Vandaag is the first bottom tab.
  await B.size(390, 844); await sleep(300);
  check((await railShown(B))[0] === 'vandaag', 'phone: Vandaag is the first bottom tab', await railShown(B));
  check(await B.ev(`const r=[...document.querySelectorAll('nav.rail a[data-nav],#railMore')].filter(a=>getComputedStyle(a).display!=='none');const n=document.querySelector('nav.rail').getBoundingClientRect();return r.every(a=>{const b=a.getBoundingClientRect();return b.left>=n.left-1&&b.right<=n.right+1})`), 'phone: the bottom tabs fit');
  await B.size(1280, 900);

  // ---- invaller: no lid rows ----
  await V.go('/');
  check(await ready(V) && await V.ev(path) === '/vandaag', 'invaller: / opens Vandaag');
  check(await V.ev(`return document.querySelector('.tkctx').textContent.includes('Invaller in De Wolven')`), 'invaller: the Kop says Invaller in De Wolven');
  check(await V.ev(`return !document.querySelector('#jdDecide,[data-kind=request],[data-kind=approval]')`), 'invaller: no Beslissen');
  // The line that offers the tour (I20 F18): in the Kop, the invaller's own sentence, never on its own wider than the page.
  check(await V.until(`const l=document.querySelector('#vToday.active .tkop #tourLine .tlText');return !!l&&l.textContent.startsWith('Invallen voor De Wolven?')&&document.documentElement.scrollWidth<=innerWidth+2`, 8000),
    'invaller: the line in the Kop says Invallen voor De Wolven? and offers the tour', await V.ev(`return document.querySelector('#tourLine')?.textContent`));
  check(await V.until(`return !!document.querySelector('#tStraks')&&document.querySelector('#tStraks').textContent.includes('Café De Ruif')`), 'invaller: Straks has the gig');
  check(await V.ev(`return !document.querySelector('[id^=wLoop]')`), 'invaller: no Muziek maken on Vandaag');
  await V.go('/b/de-wolven/band'); await bandReady(V);
  const VL = await loopOf(V);
  check(VL?.mode === 'invaller' && VL.steps.join() === 'oefenen,spelen,terug' && VL.hrefs.spelen.endsWith(`/setlijsten/${set}`) && !/Stem|partij/.test(VL.text), 'loop (invaller): three stations, Oefenen, Spelen and Terugluisteren; no vote or part', VL);
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await V.size(w, h); await sleep(300);
    check(await V.ev(`const r=document.getElementById('wLoop').getBoundingClientRect();return r.width>0&&r.right<=innerWidth+1&&document.documentElement.scrollWidth<=innerWidth+2`), `loop-invaller: fits at ${w}`);
    if (SHOTS) await V.shot(`${SHOTS}/band-loop-invaller-${w}-light.png`);
  }
  await V.size(1280, 900);
  await V.go('/'); await ready(V);
  await tiling(V, 'invaller');
  // Her leerlijst on Vandaag (J44): the line of the loop is on Band → Overzicht now (P0-24), so the
  // leerlijst carries no step of it, and no loop tile stands beside it.
  const vera = sql(`SELECT m.id FROM members m JOIN workspaces w ON w.id=m.workspace_id WHERE m.display_name='Vera' AND w.slug='de-wolven'`);
  check((await call(B, 'POST', '/api/b/de-wolven/leerlijsten', { member: +vera })).status === 200, 'setup: a leerlijst for Vera from the gig\'s set');
  await V.go('/');
  check(await ready(V) && await V.until(`return !!document.querySelector('#tLeren .tmain')`) && await V.ev(`return !document.querySelector('#tLeren[data-spoor]')&&!document.querySelector('#wLoop')`), 'invaller: her leerlijst on Vandaag, no Spoor step and no loop tile beside it',
    await V.ev(`return document.querySelector('#tLeren')?.outerHTML.slice(0,300)`));
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await V.size(w, h); await sleep(300);
    check(await V.ev(`scrollTo(0,0);const r=document.querySelector('#tLeren .tmain').getBoundingClientRect();return r.top>=0&&r.top+40<innerHeight-70`), `invaller: at ${w} the leerlijst (her step) is in view without scrolling`);
  }
  await V.size(1280, 900);
  await tiling(V, 'invaller-leerlijst');
  await call(B, 'DELETE', `/api/b/de-wolven/leerlijsten/${vera}`);

  // W33: Leren voor for every band, not only the tab's. Bram's De Wolven list, seen with Koperkapel's tab open.
  const bramW = sql(`SELECT m.id FROM members m JOIN workspaces w ON w.id=m.workspace_id WHERE m.display_name='Bram' AND w.slug='de-wolven'`);
  check((await call(B, 'POST', '/api/b/de-wolven/leerlijsten', { member: +bramW })).status === 200, 'setup: a De Wolven leerlijst for Bram');
  await B.go('/b/koperkapel/vandaag');
  check(await ready(B) && await B.until(`return !!document.querySelector('#tLeren .tmain')`, 8000), 'another band: Leren voor shows with Koperkapel\'s tab open', await B.ev(`return [...document.querySelectorAll('#jdTiles>[data-w]')].map(e=>e.dataset.w)`));
  const lt = await B.ev(`const a=document.querySelector('#tLeren .tmain');return {t:a.textContent.replace(/\\s+/g,' '),href:new URL(a.href).pathname+new URL(a.href).search,band:a.hasAttribute('data-band-link')}`);
  check(/De Wolven/.test(lt.t) && /Avondrood/.test(lt.t) && lt.href === '/b/de-wolven/oefenen?lijst=1' && lt.band, 'the tile names De Wolven, its song, and opens De Wolven\'s Oefenen', lt);
  for (const [w, h] of [[1440, 900], [390, 844]]) for (const dark of [false, true]) {
    await B.size(w, h); await B.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] }); await sleep(300);
    check(await B.ev(`const r=document.querySelector('#tLeren').getBoundingClientRect();return r.width>0&&r.right<=innerWidth+1&&document.documentElement.scrollWidth<=innerWidth+2`), `another band's Leren voor fits at ${w} (${dark ? 'dark' : 'light'})`);
    // At 390 the tile is as tall as its count and lines (integ-91: it kept the master's four rows, an empty accent under them).
    if (w === 390) { const gap = await B.ev(`const t=document.querySelector('#tLeren'), r=t.getBoundingClientRect();return Math.round(r.bottom-Math.max(...[...t.querySelectorAll('.tmain *')].filter(e=>e.getClientRects().length&&!e.children.length).map(e=>e.getBoundingClientRect().bottom)))`);
      check(gap <= 40, `another band's Leren voor at 390 ends under its last line (${dark ? 'dark' : 'light'})`, gap) }
    if (SHOTS) { await B.ev(`document.querySelector('#tLeren').scrollIntoView({block:'center'})`); await sleep(150); await B.shot(`${SHOTS}/w33-leren-other-band-${w}-${dark ? 'dark' : 'light'}.png`) }
  }
  await B.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await B.size(1280, 900); await sleep(200);
  await B.click('#tLeren .tmain');
  check(await B.until(`return location.pathname==='/b/de-wolven/oefenen'`, 8000), 'the tile opens Oefenen in De Wolven', await B.ev(`return location.pathname`));
  await call(B, 'DELETE', `/api/b/de-wolven/leerlijsten/${bramW}`);

  // The day of the gig, from three hours before: Straks and its Setlijst come first for Bram, above
  // his vote and the line (J44, UX §4af). Outside that window his vote leads.
  sql(`UPDATE events SET day=date('now','localtime'), start=CASE WHEN time('now','localtime') >= '22:59' THEN '23:59' ELSE strftime('%H:%M','now','localtime','+1 hour') END WHERE id=${gig.id}`);
  await B.go('/');
  check(await ready(B) && await B.until(`return !!document.querySelector('#tStraks[data-mine] [data-setlist]')`), 'gig day: Straks is yours, with its Setlijst');
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await B.size(w, h); await sleep(300);
    const g = await B.ev(`scrollTo(0,0);const ts=[...document.querySelectorAll('#jdTiles>[data-w]')].filter(e=>e.getClientRects().length&&e.dataset.w!=='quick').sort((a,b)=>a.getBoundingClientRect().top-b.getBoundingClientRect().top||a.getBoundingClientRect().left-b.getBoundingClientRect().left);
      const s=document.querySelector('#tStraks [data-setlist]').getBoundingClientRect();return {first:ts[0]?.dataset.w,set:Math.round(s.bottom),fold:innerHeight-(innerWidth<701?70:0)}`);
    check(g.first === 'straks' && g.set < g.fold, `gig day: at ${w} Straks leads and its Setlijst is in view`, g);
  }
  await B.click('#tStraks [data-setlist]');
  check(await B.until(`const chart=document.querySelector('#lItems a.t');
    return location.pathname.endsWith('/setlijsten/${set}') && new URLSearchParams(location.search).get('event')==='${gig.id}' &&
      chart && new URL(chart.href).searchParams.get('event')==='${gig.id}' && new URL(chart.href).searchParams.get('set')==='${set}'`),
    'Straks carries the appointment into the set and its chart');
  // S60: once the gig has begun Straks says since when and asks no Kom je? (nor Begin hier); after its
  // window it leaves Straks for the next date. Pinned to the runner's clock both ways, on the same day.
  const clock = sql(`SELECT strftime('%H:%M','now','localtime')`), today = sql(`SELECT date('now','localtime')`);
  const begun = clock >= '01:00' ? sql(`SELECT strftime('%H:%M','now','localtime','-60 minutes')`) : null;
  const over = clock >= '04:10' ? sql(`SELECT strftime('%H:%M','now','localtime','-245 minutes')`) : null;
  const straksNow = () => B.ev(`const s=await (await fetch('/api/me/start')).json(),w=s.widgets.find(x=>x.id==='straks'),t=document.querySelector('#tStraks');
    return {r:w?.r,ids:(w?.data?.next??[]).map(e=>e.id),waits:!!(w?.data?.next??[]).find(e=>e.id===${gig.id})?.waits,kop:s.summary?.text,
      text:(t?.textContent??'').replace(/\\s+/g,' ').trim(),line:t?.querySelector('.tl')?.textContent??'',kom:!!t?.querySelector('#tKom[data-kom="${gig.id}"]'),ans:t?.querySelectorAll('[data-kom-ans][data-day="'+${JSON.stringify(today)}+'"]').length??0,
      begin:[...document.querySelectorAll('#vToday [data-kind=begin_planner]')].length,ready:!!t?.querySelector('#tReady')}`);
  // S63: nothing else asks about the date once it has begun either: the bar badge and its list
  // (planner/open), the Agenda's open asks (me/agenda?open), Herinner, and Klaar voor on Straks.
  const asksNow = async () => {
    const band = (await call(B, 'GET', `/api/b/de-wolven/planner/open?today=${today}`)).j, mine = (await call(B, 'GET', `/api/me/agenda?open=${today}`)).j;
    const count = (await call(B, 'GET', `/api/planner/open?today=${today}`)).j.count; // the tab's band, as the badge reads it
    const shown = `const b=[...document.querySelectorAll('#gigBadge,#planBadge')].find(x=>x.parentElement?.getClientRects().length);return b?(b.hidden?0:+b.textContent):null`;
    const badge = (await B.until(`const v=(()=>{${shown}})();return v===${count}&&{v}`, 4000))?.v ?? await B.ev(shown);
    return { band: band.asks.some(a => a.event === gig.id), count, mine: mine.some(a => a.id === gig.id), badge };
  };
  // Bram is De Wolven's only lid, and the band's only lid is never asked (E95): Joris is a lid for
  // these checks, so the gig asks Bram before its start.
  sql(`UPDATE members SET tier = 'lid' WHERE display_name = 'Joris'`);
  if (begun) {
    await B.go('/'); await ready(B); await B.until(`return !!document.querySelector('#tStraks')`);
    await B.size(1440, 900); await sleep(300);
    const a0 = await asksNow(), s0 = await straksNow();
    check(a0.band && a0.mine && a0.badge === a0.count && s0.ready, 'before the start: the gig is asked (badge, Agenda) and Straks points to Klaar voor vandaag?', { a0, ready: s0.ready });
    check(sql(`SELECT count(*) FROM availability a JOIN members m ON m.id=a.member_id JOIN workspaces w ON w.id=m.workspace_id WHERE w.slug='de-wolven' AND m.display_name='Bram' AND a.day='${today}' AND a.part='avond'`) === '0', 'gig under way: Bram has not answered the gig (the date would ask him)');
    sql(`UPDATE events SET start='${begun}' WHERE id=${gig.id}`);
    await B.go('/'); await ready(B); await B.until(`return !!document.querySelector('#tStraks')`);
    for (const [w, h] of [[390, 844], [1440, 900]]) {
      await B.size(w, h); await sleep(300);
      const s = await straksNow();
      check(s.r === 0 && s.ids[0] === gig.id && s.waits === false && new RegExp('Bezig sinds ' + begun).test(s.text) && !s.kom && !s.ans && !s.begin && !/nog jouw antwoord/.test(s.line),
        `gig under way: at ${w} Straks leads with Bezig sinds ${begun}, without Kom je? or Kan / Kan niet`, s);
      check(new RegExp('^Sinds ' + begun + ' speel je met De Wolven').test(s.kop || ''), `gig under way: at ${w} the Kop says since when`, s.kop);
      const a = await asksNow();
      check(!a.band && !a.mine && a.badge === a.count && !s.ready, `gig under way: at ${w} no badge, Agenda ask or Klaar voor counts the gig (S63)`, { a, ready: s.ready });
      if (SHOTS) for (const dark of [false, true]) {
        await B.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] }); await B.ev(`scrollTo(0,0)`); await sleep(300);
        await B.shot(`${SHOTS}/s60-straks-bezig-${w}-${dark ? 'dark' : 'light'}.png`);
      }
    }
  }
  if (begun) {
    const h = await call(B, 'POST', '/api/b/de-wolven/reminders', { event: gig.id, day: today, part: 'avond' });
    check(h.status === 404, 'gig under way: Herinner for it is refused, nobody is reminded after the start (S63)', h);
  }
  if (over) {
    sql(`UPDATE events SET start='${over}' WHERE id=${gig.id}`);
    await B.go('/'); await ready(B); await B.until(`return !!document.querySelector('#tStraks')`);
    for (const [w, h] of [[390, 844], [1440, 900]]) {
      await B.size(w, h); await sleep(300);
      const s = await straksNow();
      check(!s.ids.includes(gig.id) && s.r !== 0 && !s.kom && !s.ans && !/Bezig/.test(s.text), `gig over: at ${w} the gig has left Straks for the next date`, s);
      if (SHOTS) for (const dark of [false, true]) {
        await B.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] }); await B.ev(`scrollTo(0,0)`); await sleep(300);
        await B.shot(`${SHOTS}/s60-straks-erna-${w}-${dark ? 'dark' : 'light'}.png`);
      }
    }
  }
  sql(`UPDATE members SET tier = 'aanhang' WHERE display_name = 'Joris'`);
  if (SHOTS) await B.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  if (!begun || !over) console.log(`S60: ${clock} on the runner, under way ${!!begun}, over ${!!over}`);
  await B.size(1280, 900);
  sql(`UPDATE events SET day='${DAY(2)}', start='21:30' WHERE id=${gig.id}`);

  // ---- aanhang: Optredens, Kom je?, never lyrics ----
  const cur = (await call(B, 'GET', `/api/b/de-wolven/scene/events/${gig.id}`)).j?.event;
  check((await call(B, 'PUT', `/api/b/de-wolven/scene/events/${gig.id}`, { rev: cur?.rev, scene_rev: cur?.scene_rev, day: DAY(2), part: 'avond', start: '21:30', visibility: 'aanhang', kind: 'gig', region: 'utrecht' })).status === 200, 'setup: the gig is shared with aanhang');
  await J.go('/');
  check(await ready(J) && await J.ev(path) === '/vandaag', 'aanhang: / opens Vandaag');
  check(await J.until(`const t=document.querySelector('#tGigs');return t&&t.textContent.includes('Café De Ruif')&&t.textContent.includes('1 liedje')`), 'aanhang: Optredens with the place and the song count');
  check(await J.ev(`const t=document.getElementById('vToday').textContent;return !t.includes('zon zakt')&&!t.includes('Avondrood')&&!document.querySelector('#tStraks,#tOefenen,#jdCatchup,#jdWrapUp')`), 'aanhang: no lyrics, titles, Straks, Oefenen, Gemist or Afronden');
  check(await J.ev(`return document.querySelector('.tkctx').textContent.includes('Aanhang van De Wolven')`), 'aanhang: the Kop says Aanhang van De Wolven');
  check(await J.ev(`return !document.querySelector('[id^=wLoop]')`), 'aanhang: no Muziek maken');
  check((await railShown(J)).includes('vandaag'), 'aanhang: Vandaag in the rail');
  await both(J, 'aanhang', '#tGigs');
  await tiling(J, 'aanhang');
  check(await J.ev(`return ![...document.querySelectorAll('#jdRibbon .rd')].some(d=>/repetitie/i.test(d.textContent))&&!!document.querySelector('#jdRibbon .mk-gig')`), 'aanhang: the ribbon has the gig, never a rehearsal');
  check(await J.until(`return !!document.querySelector('#jdTodo .trow[data-rsvp="${gig.id}"]')`), 'aanhang: Kom je? in Te doen');
  // A1 #11: Optredens opens the gig by the rule Straks uses; for aanhang that is the gig on their Agenda (no date page).
  const gigHref = await J.ev(`return document.querySelector('#tGigs a.tmain')?.getAttribute('href')`);
  check(gigHref === `/b/de-wolven/agenda?event=${gig.id}&dag=${DAY(2)}`, 'aanhang: Optredens opens the gig on their Agenda (bandDatePath)', gigHref);
  // A2 BC-27: worded for the audience; Nee is kept on the server, so another device does not ask again.
  const komQ = await J.ev(`return document.querySelector('#jdTodo .trow[data-rsvp="${gig.id}"] b')?.textContent`);
  check(/^Kom je kijken .+\?$/.test(komQ ?? ''), 'aanhang: the question is Kom je kijken {dag}?, not the members\' Kom je?', komQ);
  await J.ev(`document.querySelector('#jdTodo .trow[data-rsvp="${gig.id}"] [data-r=nee]').click()`);
  check(await toast(J, /komt niet/), 'aanhang: Nee answered in place');
  check(await J.until(`return !document.querySelector('#jdTodo .trow[data-rsvp="${gig.id}"]')`), 'aanhang: after Nee the Kom je kijken? row is gone');
  check(sql(`SELECT count(*) FROM event_rsvp_declines WHERE event_id=${gig.id}`) === '1' && sql(`SELECT count(*) FROM event_rsvps WHERE event_id=${gig.id}`) === '0', 'aanhang: Nee is stored on the server and takes no seat');
  await J.ev(`localStorage.clear()`); await J.go('/');
  check(await ready(J) && await J.until(`return !!document.querySelector('#tGigs')`) && await J.ev(`return !document.querySelector('#jdTodo .trow[data-rsvp="${gig.id}"]')`), 'aanhang: on a fresh device (storage cleared) Kom je kijken? stays answered');
  if (SHOTS) for (const [w, h] of [[390, 844], [1440, 900]]) for (const dark of [false, true]) {
    await J.size(w, h); await J.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
    await sleep(300); await J.shot(`${SHOTS}/m41-aanhang-nee-${w}-${dark ? 'dark' : 'light'}.png`);
  }
  await J.size(1280, 900); await J.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  sql(`DELETE FROM event_rsvp_declines WHERE event_id=${gig.id}`);
  await J.go('/');
  check(await ready(J) && await J.until(`return !!document.querySelector('#jdTodo .trow[data-rsvp="${gig.id}"]')`), 'setup: the question is back once the decline is gone');
  if (SHOTS) for (const [w, h] of [[390, 844], [1440, 900]]) for (const dark of [false, true]) {
    await J.size(w, h); await J.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
    await sleep(300); await J.ev(`document.querySelector('#jdTodo .trow[data-rsvp="${gig.id}"]')?.scrollIntoView({block:'center'})`); await J.shot(`${SHOTS}/m41-aanhang-kom-${w}-${dark ? 'dark' : 'light'}.png`);
  }
  await J.size(1280, 900); await J.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await J.ev(`document.querySelector('#jdTodo .trow[data-rsvp="${gig.id}"] [data-r=ja]').click()`);
  check(await toast(J, /op de lijst/), 'aanhang: Ja answered in place');
  check(sql(`SELECT status FROM event_rsvps WHERE event_id=${gig.id}`) === 'going', 'aanhang: the RSVP is stored');
  check(await J.until(`return !document.querySelector('#jdTodo .trow[data-rsvp="${gig.id}"]')`), 'aanhang: the Kom je? row is gone');

  // ---- mixed: Joris also plays in Koperkapel ----
  await J.go(DK2.replace(BASE, ''));
  await J.until(`return document.getElementById('inbT')?.textContent.includes('Meedoen als')`);
  await J.age16(); await J.click('#inbA .pri');
  check(await J.until(`return location.pathname.startsWith('/b/koperkapel/')`), 'setup: Joris joins Koperkapel');
  await J.go('/b/koperkapel/');
  check(await ready(J), 'mixed: / opens Vandaag');
  check(await J.until(`return !!document.querySelector('#tStraks')&&!!document.querySelector('#tGigs')`), 'mixed: Straks (Koperkapel) and Optredens (De Wolven)');
  check(await J.ev(`return !document.getElementById('vToday').textContent.includes('zon zakt')&&!document.querySelector('[data-switch=de-wolven][data-vote],#jdDecide [data-switch=de-wolven]')`), 'mixed: nothing of De Wolven an aanhang may not see');
  await both(J, 'mixed', '#tStraks');

  // ---- role lines: admin always (E57), bemiddelaar only when something waits ----
  cli('grant', '-account', acct('Kees'));
  writeFileSync(DB + '.stamp', ''); // a fresh backup (runner: -backup-stamp), so nothing waits for the admin
  await K.go('/b/koperkapel/'); await ready(K);
  check(await K.until(`const r=document.querySelector('#wBeheer .troles [data-role=admin]');return !!r&&r.dataset.calm==='1'&&r.textContent.includes('Niets wacht op je')&&r.getAttribute('href').endsWith('/beheer')`, 9000),
    'admin: the Beheer tile stays on a quiet day and says nothing waits', await K.ev(`return document.getElementById('wBeheer')?.textContent||'no tile'`));
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await K.size(w, h); await sleep(250);
    const fit = await K.ev(`const t=document.getElementById('wBeheer');if(!t)return null;const r=t.getBoundingClientRect(),a=t.querySelector('[data-role=admin]').getBoundingClientRect();return {w:r.width,right:r.right,vw:innerWidth,rowH:a.height,rowRight:a.right}`);
    check(!!fit && fit.w > 0 && fit.right <= fit.vw + 1 && fit.rowRight <= fit.vw + 1 && fit.rowH >= 44, `admin: the quiet Beheer tile fits at ${w}, its row a 44 px target`, fit);
    if (SHOTS) await K.shot(`${SHOTS}/vandaag-admin-calm-${w}.png`);
  }
  await K.size(1440, 900);
  await K.click('#wBeheer [data-role=admin]');
  check(await K.until(`return document.getElementById('vAdmin')?.classList.contains('active')||!!document.querySelector('#reauth,dialog[open]')`, 9000), 'admin: the tile opens Beheer in one tap');
  check((await call(V, 'POST', '/api/b/de-wolven/problems', { note: 'De speler stopt' })).status === 200, 'setup: a problem report');
  await K.go('/');
  await K.go('/b/koperkapel/'); await ready(K);
  check(await K.until(`const r=document.querySelector('.troles [data-role=admin]');return r&&r.textContent.includes('1 probleem')&&r.getAttribute('href').startsWith('/beheer?tab=bewaken&view=problemen')`, 9000), 'admin: one Beheer line, opening the waiting report (S86)', await K.ev(`return document.querySelector('.troles')?.textContent`));
  cli('mediator', '-account', acct('Vera'));
  sql(`INSERT INTO evening_requests(status_hash,kind,day,start,end_time,name,phone,created_at,expires_at) VALUES (randomblob(32),'feest','${DAY(40)}','20:00','23:00','Olga','0600000000',strftime('%s','now'),strftime('%s','now')+86400*60)`);
  await V.go('/');
  check(await V.until(`const r=document.querySelector('.troles [data-role=mediator]');return r&&r.textContent.includes('1 aanvraag')&&r.getAttribute('href')==='/bemiddeling'`, 9000), 'bemiddelaar: one Bemiddeling line');
  check(await V.ev(`return !document.querySelector('.troles [data-role=admin]')`), 'bemiddelaar: no Beheer line');
  await B.go('/b/de-wolven/');
  await ready(B);
  check(await B.ev(`return !document.querySelector('.troles')`), 'lid: no role lines');
  await both(V, 'roles', '.troles');

  // ---- S97 P1: Wie antwoordt nog. Noor (R1) asks weekly "who has not answered for Saturday?" ----
  // Straks names who the next gig still waits for, only for who may manage it (a lid, or the invaller
  // who planned it); one tap opens the day sheet with Geen antwoord and the remind faces.
  const memberOf = name => sql(`SELECT m.id FROM members m JOIN workspaces w ON w.id=m.workspace_id WHERE m.display_name='${name}' AND w.slug='de-wolven'`);
  const veraId = memberOf('Vera'), bramId = memberOf('Bram');
  check((await call(B, 'PUT', `/api/b/de-wolven/planner/events/${gig.id}/lineup`, { slots: [{ role: 'gitaar', member: +bramId }, { role: 'bas', member: +veraId }] })).status < 300, 'setup: Vera plays bass at the gig');
  sql(`DELETE FROM availability WHERE member_id=${veraId} AND day='${DAY(2)}'`);
  await B.size(390, 844);
  await B.go('/b/de-wolven/'); await ready(B);
  const waitLine = () => B.until(`const a=document.querySelector('#tStraks #tWaiting');return a?{t:a.textContent.replace(/\\s+/g,' ').trim(),h:a.getAttribute('href')}:null`, 9000);
  const wait = await waitLine();
  check(!!wait && /^(Za|Zo|Ma|Di|Wo|Do|Vr|Vandaag|Morgen)\b[^·]*· 1 nog geen antwoord/.test(wait.t) && /Vera/.test(wait.t) && wait.h.endsWith(`/afspraak/${gig.id}?kom=1`), 'lid (manager): Straks says who has not answered for the gig, linked to its Kom je?', wait);
  if (SHOTS) for (const [w, h] of [[390, 844], [1440, 900]]) for (const dark of [false, true]) {
    await B.size(w, h); await B.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] }); await sleep(300);
    await B.ev(`document.querySelector('#tStraks #tWaiting')?.scrollIntoView({block:'center'})`); await sleep(150);
    await B.shot(`${SHOTS}/s97-wie-antwoordt-${w}-${dark ? 'dark' : 'light'}.png`);
  }
  await B.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await B.size(390, 844); await sleep(300);
  check(await B.ev(`const a=document.querySelector('#tStraks #tWaiting');a.scrollIntoView({block:'center'});const r=a.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return r.height>=44&&(hit===a||a.contains(hit))&&document.documentElement.scrollWidth<=innerWidth+1`), 'lid (390): the line is a 44 px target in reach');
  await B.click('#tStraks #tWaiting');
  check(await B.until(`const w=document.querySelector('#inspB .plwho');return !!w&&!!w.querySelector('dt.a-geen')&&w.innerHTML.includes('Vera')&&location.pathname.endsWith('/vandaag')`, 9000), 'lid: one tap opens the day sheet over Vandaag with Geen antwoord: Vera');
  if (SHOTS) await B.shot(`${SHOTS}/s97-wie-antwoordt-sheet-390.png`);
  await B.click('#inspX'); await sleep(300);
  await V.go('/b/de-wolven/'); await ready(V); await sleep(800);
  check(await V.until(`return !!document.querySelector('#tStraks')`) && !(await V.ev(`return !!document.querySelector('#tWaiting')`)), 'invaller who did not plan the gig: no Wie antwoordt nog');
  check((await call(V, 'PUT', '/api/b/de-wolven/planner/availability', { day: DAY(2), part: 'avond', answer: 'kan' })).status < 300, 'setup: Vera answers');
  await B.go('/b/de-wolven/'); await ready(B); await B.until(`return !!document.querySelector('#tStraks')`); await sleep(500);
  check(!(await B.ev(`return !!document.querySelector('#tWaiting')`)), 'lid: once everyone answered, the line is gone (nothing to chase)');

  // ---- W23: the regelaar's week (A1 2B). Noor (R1) opens Vandaag weekly: per date of the coming week she
  // may manage, one line while it needs her: who has not answered (with Herinner, the planner's own, once a
  // day), or a proposal everyone answered (with Bevestigen), also for her other band, in place.
  const reh = (await call(B, 'POST', '/api/b/de-wolven/planner/events', { day: DAY(3), part: 'avond', kind: 'repetitie', state: 'bevestigd', start: '19:30', place: 'Oefenhok' })).j;
  const kprop = (await call(K, 'POST', '/api/b/koperkapel/planner/events', { day: DAY(5), part: 'avond', kind: 'repetitie', state: 'voorstel', start: '20:00', place: 'Zolder' })).j;
  check(!!reh?.id && !!kprop?.id, 'setup W23: a rehearsal this week and a Koperkapel proposal', { reh, kprop });
  // Bram is De Wolven's only lid (his own date counts as covered, E95): Vera in its line-up is who it waits for.
  check((await call(B, 'PUT', `/api/b/de-wolven/planner/events/${reh.id}/lineup`, { slots: [{ role: 'gitaar', member: +bramId }, { role: 'bas', member: +veraId }] })).status < 300, 'setup W23: Vera plays bass at the rehearsal');
  for (const p of [K, B, J]) await call(p, 'PUT', '/api/b/koperkapel/planner/availability', { day: DAY(5), part: 'avond', answer: 'kan' });
  const regel = id => B.until(`const r=document.querySelector('#tStraks [data-regel="${id}"]');return r?{t:r.textContent.replace(/\\s+/g,' ').trim(),remind:!!r.querySelector('[data-regel-remind]'),done:!!r.querySelector('.tregeldone'),confirm:!!r.querySelector('[data-regel-confirm]'),h:r.querySelector('a')?.getAttribute('href')}:null`, 9000);
  await B.size(390, 844);
  await B.go('/b/de-wolven/'); await ready(B);
  let rl = await regel(reh.id);
  check(!!rl && /^(Ma|Di|Wo|Do|Vr|Za|Zo|Vandaag|Morgen) 19:30 · 1 nog geen antwoord/.test(rl.t) && /Repetitie/.test(rl.t) && /Vera/.test(rl.t) && rl.done && !rl.remind, 'W23: a new rehearsal: its line says who has not answered and that the band was asked today (planning asks once)', rl);
  sql(`UPDATE reminder_days SET day='${DAY(-1)}'`);
  await B.go('/b/de-wolven/'); await ready(B);
  rl = await regel(reh.id);
  check(!!rl?.remind && rl.h.endsWith(`/afspraak/${reh.id}?kom=1`), 'W23: the next day the line offers Herinner and opens Kom je?', rl);
  const kl = await regel(kprop.id);
  check(!!kl?.confirm && /^Voorstel .*iedereen kan/.test(kl.t) && kl.h.startsWith('/b/koperkapel/'), 'W23: the other band\'s proposal everyone answered: Voorstel … iedereen kan · Bevestigen', kl);
  check(await B.ev(`const r=[...document.querySelectorAll('#tStraks .tregel')];return r.length>0&&r.every(x=>{const b=x.getBoundingClientRect();return b.height>=44&&b.right<=innerWidth+1})&&[...document.querySelectorAll('#tStraks .tregel button')].every(b=>b.getBoundingClientRect().height>=44)&&document.documentElement.scrollWidth<=innerWidth+1`), 'W23 (390): every line and button is a 44 px target, nothing sideways');
  if (SHOTS) for (const [w, h] of [[390, 844], [1440, 900]]) for (const dark of [false, true]) {
    await B.size(w, h); await B.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] }); await sleep(300);
    await B.ev(`document.querySelector('#tStraks .tregel')?.scrollIntoView({block:'center'})`); await sleep(150);
    await B.shot(`${SHOTS}/w23-regel-${w}-${dark ? 'dark' : 'light'}.png`);
  }
  await B.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await B.size(390, 844); await sleep(300);
  await B.click(`#tStraks [data-regel-remind="${reh.id}"]`);
  check(await B.until(`return document.querySelector('#tStraks [data-regel-remind="${reh.id}"]')?.textContent.includes('Vandaag herinnerd')`), 'W23: Herinner in place; the button says it went');
  check(sql(`SELECT day FROM reminder_days WHERE question='slot:${DAY(3)}:avond'`) === DAY(0), 'W23: the band\'s reminder for that day part went today');
  await B.click(`#tStraks [data-regel-confirm="${kprop.id}"]`);
  check(await B.until(`return !document.querySelector('#tStraks [data-regel="${kprop.id}"]')`, 9000) && sql(`SELECT state FROM events WHERE id=${kprop.id}`) === 'bevestigd', 'W23: Bevestigen in place, in Koperkapel; the line goes');
  check(await B.ev(`return location.pathname.startsWith('/b/de-wolven/')`), 'W23: confirming another band\'s date keeps you in your tab band');
  await V.go('/b/de-wolven/'); await ready(V); await sleep(800);
  check(!(await V.ev(`return !!document.querySelector('#tStraks .tregel')`)), 'W23: an invaller who planned none of these dates gets no regelaar lines');
  await B.size(1280, 900);
  // A musician with no band can release a demo straight from Vandaag.
  sql("UPDATE accounts SET probation_off=unixepoch() WHERE id IN (SELECT account_id FROM members WHERE display_name='Bram')");
  const solo=await newPage(BASE);
  const invite=(await call(B,'POST','/api/me/uitnodigingen',{note:'voor Mila'})).j;
  await solo.send('Page.navigate',{url:BASE+'/healthz'});
  if(!invite?.token||!await solo.until(`return location.pathname==='/healthz'`))throw Error('missing musician invite');
  const joined=await call(solo,'POST','/api/join',{token:invite.token,name:'Mila',age16:true});
  if(joined.status>=300)throw Error('musician invite failed '+joined.status);
  for(const w of [390,1440]){
    await solo.size(w,w===390?844:900);
    await solo.go('/');
    check(await ready(solo)&&await solo.until(`const first=document.querySelector('#jdTiles [data-w]'),b=first?.querySelector('[data-demo]');
      if(!b)return false;const r=b.getBoundingClientRect();return first.id==='tDemo'&&b.textContent.includes('Iets uitbrengen')
        &&r.top>=0&&r.bottom<=innerHeight&&r.height>=44&&b.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))
        &&!document.querySelector('#bandBtn .bmark')`),'first visible tile releases a demo without a band at '+w);
    if(SHOTS)await solo.shot(SHOTS+'/vandaag-demo-'+w+'.png');
    await solo.click('#tDemo [data-demo]');
    check(await solo.until(`return document.querySelectorAll('#releaseStart [data-source]').length===3`),'file, own recording and video at '+w);
    // A musician invite stores a private card. Opening or saving a draft
    // must not show it, even after the checkbox was ticked and cancelled.
    if(w===390){
      await solo.click('#releaseStart [data-source=file]');
      await solo.ev(`${MAKE_WAV}
        const i=document.querySelector('#releaseStart input[type=file]'),dt=new DataTransfer();
        dt.items.add(new File([b],'Zondagmiddag.wav',{type:'audio/wav'}));
        i.files=dt.files;i.dispatchEvent(new Event('change',{bubbles:true}))`);
      check(await solo.until(`return document.querySelector('#rsProgress')?.textContent==='Geüpload'`,15000),'the private upload finishes');
    }else{
      check(await solo.until(`return document.querySelector('#releaseStart [data-resume]')?.innerText.includes('Zondagmiddag')`),'the saved demo can be resumed');
      await solo.click('#releaseStart [data-resume]');
    }
    const cardOn=async()=> (await call(solo,'GET','/api/me/muzikantkaart')).j.card.on;
    check(await solo.until(`return !!document.querySelector('#relDlg[open] [name=showCard]:not(:checked)')&&document.querySelector('#relSave').disabled`)
      &&!await cardOn(),'a hidden card needs explicit consent at '+w);
    await solo.click('#relDlg [name=showCard]');
    check(await solo.until(`return !!document.querySelector('#relSave:enabled')`)&&!await cardOn(),'consent alone changes no visibility at '+w);
    if(w===390){
      await solo.click('#relDlg [data-rel=no]');
      check(await solo.until(`return !document.querySelector('#relDlg[open]')`)&&!await cardOn(),'closing leaves the musician card private');
    }else{
      await solo.click('#relSave');
      check(await solo.until(`return document.querySelector('#relDone[open] h3')?.textContent.includes('Zondagmiddag')`,10000)&&await cardOn(),'publishing enables the card only after fresh consent');
    }
    await solo.go('/ik/opnames');
    check(await solo.until(`return !!document.querySelector('#ikOpnames [data-release-start]')`),'same entry from Mijn opnames');
  }
  // One word per meaning (W44): Vandaag, Agenda → Geweest and the shell show
  // no "Sessie" in their text, tips or labels, at both widths and both themes.
  const sessieShown = p => p.ev(`const bits=[document.body.innerText,document.title,...[...document.querySelectorAll('[title],[aria-label],[data-tip],[placeholder]')].flatMap(e=>['title','aria-label','data-tip','placeholder'].map(a=>e.getAttribute(a)||''))];
    return bits.filter(t=>/sessie/i.test(t)).map(t=>t.slice(0,80))`);
  for (const [w, h] of [[390, 844], [1440, 900]]) for (const theme of ['light', 'dark']) {
    await B.size(w, h);
    await B.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
    await B.go('/b/de-wolven/'); await ready(B);
    const today = await sessieShown(B);
    check(today.length === 0, `W44: Vandaag shows no Sessie at ${w} ${theme}`, today);
    if (SHOTS) await B.shot(`${SHOTS}/w44-vandaag-${w}-${theme}.png`);
    await B.go('/b/de-wolven/agenda/geweest');
    const past = await B.until(`return document.getElementById('vAgenda')?.classList.contains('active')&&!!document.getElementById('gw')`, 9000) && await sessieShown(B);
    check(Array.isArray(past) && past.length === 0, `W44: Agenda → Geweest shows no Sessie at ${w} ${theme}`, past);
    if (SHOTS) await B.shot(`${SHOTS}/w44-geweest-${w}-${theme}.png`);
  }
  finish();
} catch (e) { finish(e) }
