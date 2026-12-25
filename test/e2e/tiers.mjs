// Browser test of membership tiers (docs/DESIGN.md §10 Tiers): invite an
// aanhang (in at once); the setting "Nieuwe leden en invallers" (default: wie
// uitnodigt, beslist; switched on in Bandinstellingen); invite an invaller who
// waits for a second lid, who approves; invite a lid that the second lid rejects; change a tier; the
// aanhang view (slim rail, Agenda with setlist titles, no lyrics in the DOM or
// in any response); the invaller view (no "Alleen leden" channel); phone.
// E93: an invaller made aanhang keeps her own note under Ik, also in no band.
// usage: node test/e2e/tiers.mjs <baseURL> <invite>   (see run.sh)
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, INV] = process.argv.slice(2);
const page = () => newPage(BASE);
const SECRET = ['vlinderkoorts', 'maanlichtdans', 'zilverspoor'];
const SONG = 'Title: Nachtvlucht\nKey: C\n\n[Couplet]\nC        G\nvlinderkoorts in de stille straat\nAm       F\nmaanlichtdans tot de ochtend gaat\n\n[Refrein]\nzilverspoor\n';
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
// Leden's rows carry no controls (U81): the row opens the member's card, which has the tier chip.
const pickTier = async (P, id, t) => {
  await P.until(`return !!document.querySelector('#bLeden [data-person="${id}"]')`);
  await P.ev(`document.querySelector('#bLeden [data-person="${id}"]').click()`);
  await P.until(`return !!document.querySelector('#inspB [data-tier-seg="${id}"] [data-tier="${t}"]')`);
  await P.ev(`document.querySelector('#inspB [data-tier-seg="${id}"] [data-tier="${t}"]').click()`);
};
const day = n => { const d = new Date(Date.now() + n * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` };
const path = `return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')`;
// A tier change reloads that member's open page (tiers.ts): a read in that
// moment loses its page, so it is asked again.
const steady = async f => { for (let i = 0; ; i++) { try { return await f() } catch (e) { if (i > 20 || !/navigated|closed|context/i.test(e.message)) throw e; await sleep(300) } } };
const tierOf = p => steady(async () => (await call(p, 'GET', '/api/me')).j?.tier);
// Every /api response the page reads, recorded before the app starts.
const SPY = `(()=>{if(window.__net)return;const f=window.fetch;window.__net=[];window.fetch=async(...a)=>{const r=await f(...a);try{const u=String(a[0]&&a[0].url||a[0]);if(u.includes('/api/'))r.clone().text().then(t=>window.__net.push([u,r.status,t])).catch(()=>{})}catch{}return r}})()`;
const leak = p => p.ev(`const w=${JSON.stringify(SECRET)};const hit=s=>w.find(x=>String(s).toLowerCase().includes(x));
  const dom=hit(document.documentElement.outerHTML+document.body.innerText);const net=(window.__net||[]).filter(n=>hit(n[2])).map(n=>n[0]);
  const ls=Object.keys(localStorage).filter(k=>hit(localStorage.getItem(k)));return {dom:dom||'',net,ls}`);
const forbidden = p => p.ev(`return (window.__net||[]).filter(n=>n[1]===403).map(n=>n[0])`);
const railShown = p => p.ev(`return [...document.querySelectorAll('nav.rail a[data-nav]')].filter(a=>getComputedStyle(a).display!=='none').map(a=>a.dataset.nav)`);
// S93 shots: one page at 390 and 1440, light and dark (E2E_SHOTS only).
const looks = async (p, name) => {
  if (!process.env.E2E_SHOTS) return;
  for (const dark of [false, true]) for (const [w, h] of [[390, 844], [1440, 900]]) {
    await p.size(w, h); await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] }); await sleep(400);
    await p.shot(`${process.env.E2E_SHOTS}/s93-${name}-${w}-${dark ? 'dark' : 'light'}.png`);
  }
  await p.send('Emulation.setEmulatedMedia', { features: [] });
};

// invite: the lid A picks a tier in Band → Leden and makes a link; who joins
// with it asks with a name; the approver compares the number and lets them in.
async function invite(A, approver, P, tier, name) {
  await A.send('Page.bringToFront');
  await A.go('/band/leden');
  await A.until(`return !!document.querySelector('input[name=invTier][value=${tier}]')`);
  await A.ev(`document.querySelector('input[name=invTier][value=${tier}]').click()`);
  await A.ev(`document.querySelector('#bMsg')&&(document.querySelector('#bMsg').hidden=true)`);
  await A.click('[data-b=inv]');
  const link = await A.until(`const m=document.getElementById('bMsg');return !m.hidden&&m.querySelector('a')?.getAttribute('href')`);
  const txt = await A.ev(`return document.getElementById('bMsg').innerHTML`);
  await P.send('Page.bringToFront');
  await P.go(link);
  await P.until(`return !document.querySelector('#inbName').hidden`);
  const ban = await P.ev(`return document.getElementById('inbT').textContent`);
  // E74 shots: the aanhang line in Dutch, then in English (the ak_lang cookie), then back.
  if (process.env.E2E_SHOTS && tier === 'aanhang') for (const lang of ['nl', 'en']) {
    if (lang === 'en') { await P.ev(`document.cookie='ak_lang=en;path=/'`); await P.go(link); await P.until(`return document.documentElement.lang==='en'&&!document.querySelector('#inbName').hidden`) }
    for (const [w, h] of [[390, 844], [1440, 900]]) { await P.size(w, h); await sleep(300); await P.shot(`${process.env.E2E_SHOTS}/e74-invite-aanhang-${lang}-${w}.png`) }
    if (lang === 'en') { await P.ev(`document.cookie='ak_lang=;path=/;max-age=0'`); await P.go(link); await P.until(`return document.documentElement.lang==='nl'&&!document.querySelector('#inbName').hidden`) }
  }
  // A2 FT-3: the invite leaves with Delen (share sheet, ready line) and a QR, beside Kopiëren.
  const share = await A.ev(`const m=document.getElementById('bMsg');return !!m.querySelector('[data-share-invite]')&&!!m.querySelector('[data-invite-qr]')&&!!m.querySelector('[data-copy-link]')`);
  await P.type('#inbName', name); await P.age16(); await P.click('#inbA .pri');
  const pin = await P.until(`return document.querySelector('#inbT .plate')?.textContent`);
  // A2 FT-1: the lids hear of a request at once, in the bell, not only at the day's reminder.
  const told = !!await approver.until(`const r=await (await fetch('/api/notices')).json();return r.some(n=>n.kind==='aanvraag'&&n.subject===${JSON.stringify(name)}&&!n.day)`, 8000);
  await approver.send('Page.bringToFront');
  await approver.go('/band/leden');
  const grant = await approver.until(`const g=[...document.querySelectorAll('#requests .grant')].find(g=>g.querySelector('.plate')?.textContent===${JSON.stringify(pin)});return g&&g.textContent`);
  await approver.ev(`[...document.querySelectorAll('#requests .grant')].find(g=>g.querySelector('.plate')?.textContent===${JSON.stringify(pin)}).querySelector('[data-allow]').click()`);
  await P.send('Page.bringToFront');
  await P.until(`return document.getElementById('who')?.textContent.includes(${JSON.stringify(name)})`, 9000);
  return { txt, grant, ban, share, told, pin };
}

const agreement = 'Iedereen geeft toestemming voor het delen van een opname. <stemmen>';
async function welcome(p, tier, width) {
  await p.size(width,width===390?844:900);
  check(await p.until(`const s=document.querySelector('#jdAgreement');
    return s?.offsetWidth&&s.querySelector('h3').textContent==='Dit spraken we af'&&
      s.innerText.includes(${JSON.stringify(agreement)})&&!s.innerText.includes('concept')&&
      s.scrollWidth<=s.clientWidth+1&&s.querySelector('a').getAttribute('href').endsWith('/band/leden#afspraken')`),
    tier+': only the accepted agreement is in the welcome at '+width);
  if(process.env.E2E_SHOTS)await p.shot(`${process.env.E2E_SHOTS}/rules-${tier}-${width}.png`);
  check(await p.ev(`return !JSON.stringify([localStorage,sessionStorage]).includes('Iedereen geeft toestemming')`),tier+': no agreement text in browser storage');
  await p.click('#jdAgreement a');
  check(await p.until(`return location.hash==='#afspraken'&&document.querySelector('#agCurrent pre')?.textContent===${JSON.stringify(agreement)}`),tier+': can find the agreement under Leden');
  await p.go('/vandaag');
  check(await p.until(`return document.querySelector('#vToday.active .tkop')&&!document.querySelector('#jdAgreement')`),
    tier+': the next visit has no repeated welcome');
}

// Overleg's composers and topic page (Nieuw kanaal, Nieuwe ruimte, Onderwerpen)
// open only for whoever can use them; anyone else lands on the Inbox with the
// address replaced. /afscheid is a former member's page only: anyone else lands
// on Vandaag.
const OVERLEG_SEL = { '/overleg/nieuw': '#tNew', '/overleg/ruimte/nieuw': '#tNewSp', '/overleg/onderwerpen': '#bTalk' };
async function overlegPaths(P, who, open) {
  for (const [to, sel] of Object.entries(OVERLEG_SEL)) {
    await P.go(to);
    const ok = open.includes(to)
      ? await P.until(`return ${JSON.stringify(to)}===location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')&&!!document.querySelector('#vTalk.active ${sel}')`)
      : await P.until(`return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')==='/overleg/inbox'&&!!document.querySelector('#vTalk.active #talkIndex')&&!document.querySelector('#vTalk ${sel}')`);
    check(ok, `${who}: ${to} ${open.includes(to) ? 'opens' : 'lands on the Inbox'}`, await P.ev(`return location.pathname+' '+(document.querySelector('#vTalk .tkmain')?.innerText||'').slice(0,120)`));
  }
}
async function afscheidPath(P, who) {
  await P.go('/afscheid');
  check(await P.until(`return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')==='/vandaag'&&document.getElementById('vToday').classList.contains('active')&&!document.getElementById('vBye')?.classList.contains('active')`),
    `${who}: /afscheid lands on Vandaag`, await P.ev(`return location.pathname+' '+(document.querySelector('main .active,section.active')?.innerText||'').slice(0,120)`));
}

// S90 review shots: 390 and 1440, light and dark, only with E2E_SHOTS.
const s90shots = async (P, name, sel) => {
  if (!process.env.E2E_SHOTS) return;
  for (const w of [390, 1440]) for (const theme of ['light', 'dark']) {
    await P.size(w, w === 390 ? 844 : 1000);
    await P.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
    await P.ev(`document.querySelector(${JSON.stringify(sel)})?.scrollIntoView({block:'center'})`);
    await new Promise(r => setTimeout(r, 400));
    await P.shot(`${process.env.E2E_SHOTS}/s90-${name}-${w}-${theme}.png`);
  }
  await P.send('Emulation.setEmulatedMedia', { features: [] });
  await P.send('Emulation.clearDeviceMetricsOverride');
};
// W32 review shots: the aanhang gig row at 390 and 1440, light and dark, only with E2E_SHOTS.
const w32shots = async (P, name, sel) => {
  if (!process.env.E2E_SHOTS) return;
  for (const w of [390, 1440]) for (const theme of ['light', 'dark']) {
    await P.size(w, w === 390 ? 844 : 1000);
    await P.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
    await P.ev(`document.querySelector(${JSON.stringify(sel)})?.scrollIntoView({block:'center'})`);
    await new Promise(r => setTimeout(r, 400));
    await P.shot(`${process.env.E2E_SHOTS}/w32-${name}-${w}-${theme}.png`);
  }
  await P.send('Emulation.setEmulatedMedia', { features: [] });
  await P.size(1280, 860);
};
try {
  const A = await page(), B = await page(), G = await page(), V = await page(), W = await page();
  await G.send('Page.addScriptToEvaluateOnNewDocument', { source: SPY });
  await A.join(INV, 'Anna');
  // The band's material, with lyric words that must never reach aanhang.
  const song = (await call(A, 'POST', '/api/songs', { body: SONG })).j;
  const sl = (await call(A, 'POST', '/api/setlists', { name: 'Zomertour', items: [{ song: song.id, note: 'vlinderkoorts intro' }] })).j;
  const gig = (await call(A, 'POST', '/api/planner/events', { day: day(10), part: 'avond', kind: 'optreden', place: 'Paradiso', note: 'maanlichtdans als toegift', setlist: sl.id,
    details: { soundcheck: '18:30', doors: '20:00', address: 'Weteringschans 6' } })).j;
  // W32: the band shares the gig with its aanhang (a scene event), so Kom je? is theirs to answer.
  await call(A, 'PUT', `/api/scene/events/${gig.id}`, { visibility: 'aanhang', kind: 'gig' });
  await call(A, 'POST', '/api/planner/events', { day: day(8), part: 'avond', kind: 'repetitie', place: 'Oefenhok', note: 'zilverspoor oefenen' });
  const chans = (await call(A, 'GET', '/api/convs?kind=channel')).j;
  const alg = chans.find(c => c.title === 'Algemeen'), aan = chans.find(c => c.title === 'Aanhang');
  await call(A, 'POST', `/api/convs/${alg.id}/messages`, { text: 'de tekst: vlinderkoorts in de stille straat' });
  await call(A, 'POST', `/api/convs/${alg.id}/messages`, { card: { kind: 'song', id: song.id } });
  await call(A, 'POST', `/api/convs/${aan.id}/messages`, { text: 'Welkom bij de aanhang!' });
  await call(A, 'POST', '/api/convs', { kind: 'channel', title: 'Bestuur', audience: 'internal' });

  check((await call(A,'PUT','/api/afspraken',{base:0,body:agreement})).j?.current?.version===1,'the only member agreed on the first version');
  // ---- invite an aanhang: in at once ----
  const g = await invite(A, A, G, 'aanhang', 'Groupie');
  check(/als <b>aanhang<\/b>|als aanhang/i.test(g.txt), 'invite aanhang: the link says what it grants', g.txt);
  check(/wil erbij als aanhang/.test(g.grant), 'invite aanhang: the request names the tier', g.grant);
  // C16: aanhang is the inner circle; the invite says who that is, never "fan".
  check(/kring rond de band: partners, familie en goede vrienden/.test(g.ban) && !/\bfans?\b/i.test(g.ban), 'invite aanhang: the banner explains aanhang as the inner circle', g.ban);
  check(await tierOf(G) === 'aanhang', 'invite aanhang: in at once, as aanhang');
  check(g.share, 'invite (A2 FT-3): the new link offers Delen, a QR and Kopiëren');
  check(g.told, 'join request (A2 FT-1): the lid has the request in the bell at once, before deciding');
  // A2 FT-3: the QR for the rehearsal room, drawn here; Klaar closes it.
  {
    await A.send('Page.bringToFront');
    await A.go('/band/leden');
    await A.until(`return !!document.querySelector('[data-b=inv]')`);
    await A.ev(`document.querySelector('input[name=invTier][value=lid]').click();document.querySelector('#bMsg')&&(document.querySelector('#bMsg').hidden=true)`);
    await A.click('[data-b=inv]');
    await A.until(`const m=document.getElementById('bMsg');return !m.hidden&&!!m.querySelector('[data-invite-qr]')`);
    await A.click('#bMsg [data-invite-qr]');
    const qr = await A.until(`const d=document.querySelector('dialog.invqrdlg[open]');return d&&!!d.querySelector('.invqr svg')&&d.querySelector('h2').textContent`, 6000);
    check(/^Uitnodiging voor /.test(qr || ''), 'invite QR: a dialog with the code and the band', qr);
    if (process.env.E2E_SHOTS) for (const dark of [false, true]) for (const [w, h] of [[390, 844], [1440, 900]]) {
      await A.size(w, h); await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] }); await sleep(400);
      await A.shot(`${process.env.E2E_SHOTS}/w95-invite-qr-${w}-${dark ? 'dark' : 'light'}.png`);
    }
    await A.send('Emulation.setEmulatedMedia', { features: [] });
    await A.click('dialog.invqrdlg [data-close]');
    check(await A.until(`return !document.querySelector('dialog.invqrdlg')`), 'invite QR: Klaar closes it');
    if (process.env.E2E_SHOTS) for (const dark of [false, true]) for (const [w, h] of [[390, 844], [1440, 900]]) {
      await A.size(w, h); await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] }); await sleep(400);
      await A.ev(`document.getElementById('bMsg')?.scrollIntoView({block:'center'})`);
      await A.shot(`${process.env.E2E_SHOTS}/w95-invite-made-${w}-${dark ? 'dark' : 'light'}.png`);
    }
    await A.send('Emulation.setEmulatedMedia', { features: [] });
    await A.size(1280, 860);
  }
  // A2 FT-9: an old invite link from the chat says what happened and who to ask; signed out it offers Inloggen.
  {
    const E = await page();
    await E.go('/i/oude-link-uit-de-groepsapp-12');
    const gone = await E.until(`const t=document.getElementById('inbGone')?.textContent;return t&&[t,document.getElementById('inbLogin')?.textContent,document.getElementById('inbGoneAccount')?.textContent]`, 8000);
    check(!!gone && /werkt niet meer/.test(gone[0]) && /Vraag wie je de link stuurde/.test(gone[0]) && gone[1] === 'Log in' && /Log dan in/.test(gone[2] || ''), 'old invite link: what happened, who to ask, Inloggen', gone);
    if (process.env.E2E_SHOTS) for (const dark of [false, true]) for (const [w, h] of [[390, 844], [1440, 900]]) {
      await E.size(w, h); await E.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] }); await sleep(400);
      await E.shot(`${process.env.E2E_SHOTS}/w95-invite-gone-${w}-${dark ? 'dark' : 'light'}.png`);
    }
    await E.click('#inbLogin');
    check(await E.until(`return !!document.querySelector('#loginCard[open]')`, 6000), 'old invite link: Inloggen opens the sign-in');
    await E.close?.();
    await G.go('/i/oude-link-uit-de-groepsapp-12');
    const signedIn = await G.until(`return document.getElementById('inbGone')&&document.getElementById('inbGoneGo')?.textContent`, 8000);
    check(signedIn === 'Naar je band', 'old invite link, signed in: the way to your band', signedIn);
  }
  check(await G.ev(`return !document.querySelector('#jdAgreement')`),'no band rules on a supporter welcome');

  // ---- the aanhang view ----
  await G.send('Page.bringToFront');
  await G.size(1280, 860);
  await G.go('/liedjes');
  check(await G.until(`${path}.startsWith('/overleg')&&document.getElementById('vTalk').classList.contains('active')`), 'aanhang: Liedjes leads to Overleg', await G.ev(path));
  const rail = await railShown(G);
  check(JSON.stringify(rail) === JSON.stringify(['vandaag', 'opnames', 'overleg', 'scene', 'agenda', 'ik']), 'aanhang: rail is Vandaag, Opnames, Overleg, Scene, Agenda, Ik', rail);
  check(await G.until(`const t=[...document.querySelectorAll('#vTalk .tkside .tch')].map(a=>a.textContent.trim());const ch=t.filter(x=>x!=='Inbox');return ch.length===1&&ch[0].includes('Aanhang')`), 'aanhang: only the Aanhang channel',
    await G.ev(`return [...document.querySelectorAll('#vTalk .tkside .tch')].map(a=>a.textContent.trim())`));
  check(await G.until(`return document.getElementById('vTalk').textContent.includes('Welkom bij de aanhang')`), 'aanhang: reads the Aanhang channel');
  check(!(await G.ev(`return !!document.querySelector('#vTalk .cvshare')`)), 'aanhang: no "Delen…" for cards');
  // Scene (UX §4n): aanhang without a Muzikantkaart get Luisteren and Spelen; Pleinen, Prikbord,
  // Muzikanten and the band directory are for musicians.
  await G.click('nav.rail a[data-nav=scene]');
  const scTabs = `return [...document.querySelectorAll('#scTabs a')].filter(a=>!a.hidden).map(a=>a.dataset.tab||'').join(',')`;
  check(await G.until(`return document.getElementById('vScene').classList.contains('active')&&!!document.getElementById('scListening')`) && (await G.ev(path)) === '/scene' && (await G.ev(scTabs)) === 'luisteren,agenda', 'aanhang: Scene opens on Luisteren with Spelen next to it', [await G.ev(path), await G.ev(scTabs)]);
  const fanBand=(await call(G,'GET','/api/me')).j.workspace.id;
  check(await G.until(`const el=document.querySelector('#scListening [data-stop-auto]');return !!el?.offsetWidth&&el.textContent.includes('Niet meer volgen')&&document.querySelector('[data-listen=volg]').innerText.includes('iets uitbrengen')`,2200),'joining creates one reminder and a band-specific empty queue');
  await G.go('/scene/bands/'+fanBand);
  check(await G.until(`return document.querySelector('#tCardFollow')?.innerText.includes('Je volgt')&&document.querySelector('#tCardFollow button')?.textContent.includes('Niet meer volgen')`,2500),'the band page offers an explicit opt-out');
  for (const to of ['/scene/prikbord', '/scene/muzikanten', '/scene/pleinen', '/overleg/pleinen', '/scene/bands', '/overleg/banden']) {
    await G.go(to);
    check(await G.until(`${path}==='/scene'&&!!document.getElementById('scListening')`), `aanhang: ${to} lands on Luisteren`, await G.ev(path));
  }
  // The server refuses them too (tiers.go musicianRoutes, store.PleinReader), not only the app.
  const refusedApi = [];
  for (const p of ['/api/prikbord', '/api/prikbord/mine', '/api/muzikanten', '/api/directory']) { const r = await call(G, 'GET', p); if (r.status !== 403) refusedApi.push([p, r.status]) }
  const pl = await call(G, 'GET', '/api/pleinen');
  check(!refusedApi.length && (pl.j?.pleinen ?? []).length === 0, 'aanhang without a Muzikantkaart: the API refuses Prikbord, Muzikanten and the band directory, and lists no plein', { refusedApi, pleinen: pl.status });
  check((await call(G, 'GET', '/api/me/muzikantkaart')).status === 200, 'aanhang: the Muzikantkaart editor stays open (the way in)');
  await G.go('/agenda');
  check(await G.until(`return document.getElementById('vAgenda').classList.contains('active')&&document.querySelector('#gigsNext .gig')?.textContent.includes('Paradiso')`), 'agenda: the gig');
  check(await G.ev(`const t=document.getElementById('vAgenda').textContent;return t.includes('Nachtvlucht')&&t.includes('Zomertour')&&!t.includes('Oefenhok')`), 'agenda: setlist titles, no rehearsal',
    await G.ev(`return document.getElementById('vAgenda').textContent`));
  // W32 (A1 3E): the gig whole for aanhang: address, doors, In je agenda and Kom je?; never the soundcheck or the note.
  {
    const row = `document.querySelector('#gigsNext [data-gig="${gig.id}"]')`;
    check(await G.until(`const r=${row};return !!r&&r.querySelector('[data-gig-where]')?.textContent.includes('Weteringschans 6')&&r.querySelector('[data-gig-doors]')?.textContent.includes('Deuren 20:00')`),
      'W32: the gig row shows the address and the doors', await G.ev(`return ${row}?.innerText`));
    check(await G.ev(`const t=${row}.innerText;return !t.includes('18:30')&&!t.includes('maanlichtdans')`), 'W32: no soundcheck or planner note on the row', await G.ev(`return ${row}?.innerText`));
    const href = await G.ev(`return ${row}.querySelector('a[data-gig-ics]')?.getAttribute('href')`);
    check(/^\/api\/b\/[a-z0-9-]+\/planner\/events\/\d+\/ics$/.test(href || ''), 'W32: In je agenda links the gig alone', href);
    const ics = href ? await G.ev(`const r=await fetch(${JSON.stringify(href)});return {s:r.status,ct:r.headers.get('content-type'),t:(await r.text()).replace(/\\r\\n /g,'')}`) : {};
    check(ics.s === 200 && /text\/calendar/.test(ics.ct) && ics.t.includes('LOCATION:Paradiso') && ics.t.includes('Weteringschans 6') && ics.t.includes('Deuren 20:00') &&
      !/maanlichtdans|vlinderkoorts|Zomertour/.test(ics.t) && (ics.t.match(/BEGIN:VEVENT/g) || []).length === 1, 'W32: the .ics holds that gig with place, address and doors, no note or set', ics);
    check(await G.until(`return ${row}.querySelector('[data-gig-come]')?.textContent.includes('Ik kom')`), 'W32: Kom je? with Ik kom on a gig the band shared with the aanhang', await G.ev(`return ${row}?.innerText`));
    await G.click(`#gigsNext [data-gig="${gig.id}"] [data-gig-come]`);
    check(await G.until(`const r=${row};return r?.querySelector('[data-gig-coming]')?.textContent.includes('Je gaat')&&!!r.querySelector('[data-gig-uncome]')`), 'W32: after Ik kom the row says Je gaat, with Toch niet');
    const mine = ((await call(G, 'GET', `/api/planner?from=${day(0)}&to=${day(30)}`)).j?.events ?? []).find(e => e.id === gig.id)?.rsvp?.mine;
    check(mine === 'going', 'W32: the answer is the scene RSVP as publiek', mine);
    await w32shots(G, 'aanhang-gig', `#gigsNext [data-gig="${gig.id}"]`);
    await G.click(`#gigsNext [data-gig="${gig.id}"] [data-gig-uncome]`);
    check(await G.until(`return !!${row}?.querySelector('[data-gig-come]')`), 'W32: Toch niet takes it back');
    const fit = await G.ev(`const r=${row}.getBoundingClientRect();return [...${row}.querySelectorAll('[data-gig-ics],[data-gig-come],[data-gig-uncome],[data-gig-watch]')].filter(b=>b.offsetWidth).every(b=>{const x=b.getBoundingClientRect();return x.height>=44&&x.right<=r.right+1})&&document.scrollingElement.scrollWidth<=innerWidth+1`);
    check(fit, 'W32: the gig row\'s taps are 44 px and fit');
    await G.size(390, 844);
    check(await G.until(`return document.scrollingElement.scrollWidth<=innerWidth+1&&[...${row}.querySelectorAll('[data-gig-ics],[data-gig-come],[data-gig-uncome],[data-gig-watch]')].filter(b=>b.offsetWidth).every(b=>{const x=b.getBoundingClientRect();return x.height>=44&&x.right<=innerWidth+1})`), 'W32: at 390 the row fits, taps 44 px');
    await G.size(1280, 860);
  }
  await G.go('/planner');
  check(await G.until(`${path}==='/agenda'`), 'aanhang: the planner is Agenda');
  await G.go('/setlijsten/' + sl.id);
  check(await G.until(`${path}.startsWith('/overleg')`), 'aanhang: a setlist link leads to Overleg');
  await overlegPaths(G, 'aanhang', []);
  await afscheidPath(G, 'aanhang');
  await G.go('/opnames');
  check(await G.until(`return document.getElementById('vRec').classList.contains('active')&&!!document.querySelector('#vRec .rl-top')`), 'aanhang: Opnames opens');
  check(await G.ev(`const b=document.getElementById('rNew');return !b||getComputedStyle(b).display==='none'`), 'aanhang: no "Opname toevoegen"');
  await G.go('/ik/profiel');
  check(await G.until(`return document.getElementById('vIk').classList.contains('active')&&document.getElementById('prName')?.offsetWidth>0&&!document.querySelector('#ikProfile [data-row=jij-roles],#prRoles')`), 'aanhang: Jij in {band} without roles');
  await G.go('/ik');
  check(await G.until(`const b=[...document.querySelectorAll('#ovBands .ovband')];return b.length===1&&/aanhang/.test(b[0].textContent)&&/Aanhang van/.test(document.querySelector('#ikOverview .tkctx').textContent)`), 'aanhang: Ik → Overzicht names the band as aanhang');
  check(await G.until(`return document.querySelector('#ovBands [data-aanhang-follow]')?.textContent.includes('Niet meer volgen')`,2500),'Ik separates unfollowing from leaving the band');
  await G.click('#noticeBtn');
  const auto='.ntl [data-auto-stop]';
  check(await G.until(`return document.querySelectorAll('${auto}').length===1&&document.querySelector('${auto}').closest('li').textContent.includes('Je volgt')`,2500),'one bell notice with a private opt-out');
  if(await G.ev(`return !!document.querySelector('${auto}')`)){
    await G.click(auto);
    check(await G.until(`return !document.querySelector('${auto}')`)&&await tierOf(G)==='aanhang','unfollowing leaves the tier unchanged');
    await G.go('/scene');
    check(await G.ev(`return !document.querySelector('#scListening [data-stop-auto]')`),'no second reminder after opting out');
  }
  // Search (⌘K) by a lyric word finds nothing of the songs.
  check((await forbidden(G)).length === 0, 'aanhang: the app asks for nothing it may not have', await forbidden(G));
  const sr = await call(G, 'GET', '/api/search?q=vlinder');
  check(sr.status === 200 && !(sr.j.groups || []).some(x => x.kind === 'song'), 'aanhang: search by lyric finds no song', sr.j);
  for (const p of [`/api/songs/${song.id}`, '/api/songs', `/api/setlists/${sl.id}`, '/api/sheets', '/api/practice']) {
    const r = await call(G, 'GET', p);
    check(r.status === 403, `aanhang: ${p} refused`, r.status);
  }
  let lk = await leak(G);
  check(!lk.dom && !lk.net.length && !lk.ls.length, 'aanhang: no lyric in the DOM, the network or storage', lk);
  // ---- aanhang see only who plays (G26 Q2): never another aanhang, a tier or a seat ----
  {
    const X = await page();
    await invite(A, A, X, 'aanhang', 'Xandra');
    check(await tierOf(X) === 'aanhang', 'second aanhang: Xandra is in');
    const ms = await call(G, 'GET', '/api/members');
    const raw = JSON.stringify(ms.j);
    check(ms.status === 200 && ms.j.map(m => m.name).join(',') === 'Anna' && !/Xandra|Groupie|"tier"|"seat"|"coach"|"joined"/.test(raw),
      'aanhang: the member list is who plays (Anna), without the other aanhang, tiers or seats', raw);
    const all = await call(A, 'GET', '/api/members');
    check(all.j.some(m => m.name === 'Xandra' && m.tier === 'aanhang'), 'a lid still sees the aanhang with their tier');
    const aanPeople = await call(G, 'GET', `/api/convs/${aan.id}/people`);
    check(!JSON.stringify(aanPeople.j).includes('Xandra'), 'aanhang: the Aanhang channel names no other aanhang', aanPeople.j);
    await G.go('/agenda');
    check(await G.until(`return document.getElementById('vAgenda').textContent.includes('wie er speelt')`), 'aanhang: the Agenda says they see who plays');
    await s90shots(G, 'aanhang-agenda', '#vAgenda');
    check((await call(X, 'POST', '/api/band/leave')).status === 200, 'second aanhang leaves again');
    await X.closeTab?.();
  }

  // ---- a second lid: a one-lid band lets the lid decide alone ----
  const bas = await invite(A, A, B, 'lid', 'Bas');
  check(!bas.ban.includes('kring rond de band'), 'invite lid: no aanhang line', bas.ban);
  check(await tierOf(B) === 'lid', 'invite lid in a one-lid band: in at once');

  await welcome(B,'lid',1440);
  check((await call(A,'PUT','/api/afspraken',{base:1,body:'Nieuw concept'})).j?.draft?.version===2,'next draft needs a second vote');

  // ---- a personal invite (DESIGN §6.1, E16): a name makes it single use, in at once, Toch weigeren for 24 h ----
  {
    const P = await page();
    await A.send('Page.bringToFront');
    await A.size(390, 844);
    await A.go('/band/leden');
    await A.until(`return !!document.querySelector('input[name=invTier][value=invaller]')&&!!document.getElementById('invFor')`);
    await A.ev(`document.querySelector('input[name=invTier][value=invaller]').click();document.querySelector('#bMsg')&&(document.querySelector('#bMsg').hidden=true)`);
    await A.type('#invFor', 'Pien');
    await A.click('[data-b=inv]');
    const plink = await A.until(`const m=document.getElementById('bMsg');return !m.hidden&&m.textContent.includes('Voor Pien')&&m.querySelector('a')?.getAttribute('href')`);
    check(!!plink && await A.ev(`const t=document.getElementById('bMsg').textContent;return t.includes('Eén keer te gebruiken, geldig tot')&&t.includes('24 uur')&&document.getElementById('invFor').value===''`), 'personal invite: the message says for whom, once, and the 24 hours; the name field clears', await A.ev(`return document.getElementById('bMsg').textContent`));
    if (process.env.E2E_SHOTS) await A.shot(`${process.env.E2E_SHOTS}/personal-made-390.png`);
    check(await A.until(`return [...document.querySelectorAll('#activeLinks [data-link]')].some(l=>l.textContent.includes('Persoonlijke uitnodiging · Pien'))`), 'personal invite: listed under Links with the name');
    await P.send('Page.bringToFront');
    await P.size(390, 844);
    await P.go(plink);
    check(await P.until(`return document.getElementById('inbPersonal')?.textContent.includes('Persoonlijke uitnodiging voor Pien')&&document.getElementById('inbName').value==='Pien'`), 'personal invite: the page names Pien and fills in the name');
    await P.age16(); await P.click('#inbA .pri');
    check(await P.until(`return document.getElementById('who')?.textContent.includes('Pien')&&!document.querySelector('#inbT .plate')`, 9000), 'personal invite: Pien is in at once, no check number');
    check(await tierOf(P) === 'invaller', 'personal invite: as invaller');
    check(!((await call(A, 'GET', '/api/requests')).j ?? []).length, 'personal invite: nothing waits under Aanvragen');
    check((await call(A, 'GET', '/api/invites/' + plink.slice(3))).status === 404, 'personal invite: spent after one use, the link no longer opens');
    // Bas, the other lid, was not online: the bell tells him, Net binnen offers Toch weigeren.
    await B.send('Page.bringToFront');
    await B.size(390, 844);
    await B.go('/band/leden');
    await B.click('#noticeBtn');
    const bell = `[...document.querySelectorAll('#inspB [data-n]')].find(b=>b.textContent.includes('Pien is binnen als invaller'))`;
    check(await B.until(`const n=${bell};return n&&n.textContent.includes('persoonlijke link van Anna voor Pien')&&n.textContent.includes('Toch weigeren kan tot')`), 'Bas: the bell says who came in, as what, whose link, until when', await B.ev(`return document.getElementById('inspB').textContent.slice(0,600)`));
    await B.ev(`${bell}.click()`);
    check(await B.until(`${path}==='/band/leden'`), 'Bas: the notice opens Band → Leden');
    check(await B.until(`const g=document.querySelector('#joined [data-joined]');return !document.getElementById('joined').hidden&&g&&g.textContent.includes('Pien is binnen als invaller')&&!!g.querySelector('[data-refuse]')`), 'Bas: Net binnen under Wacht op jullie, with Toch weigeren');
    if (process.env.E2E_SHOTS) await B.shot(`${process.env.E2E_SHOTS}/personal-joined-390.png`);
    // Two taps (arm, then confirm), as for every removal.
    const armed = await B.until(`const b=document.querySelector('#joined [data-refuse]');if(!b)return false;if(!b.dataset.armed)b.click();return b.dataset.armed&&b.textContent.includes('Echt weigeren')`);
    check(!!armed, 'Toch weigeren: the first tap asks "Echt weigeren?"', await B.ev(`return document.getElementById('joined').outerHTML.slice(0,600)`));
    await B.click('#joined [data-refuse][data-armed]');
    check(await B.until(`return document.getElementById('toast').textContent.includes('Pien is toch geweigerd')`), 'Toch weigeren: "Pien is toch geweigerd"',
      [await B.ev(`return document.getElementById('toast').textContent`), await call(B, 'GET', '/api/personal-joins')]);
    check(await B.until(`return document.getElementById('joined').hidden`), 'Toch weigeren: Net binnen is empty again');
    // M20 (leader, 25 Dec 2026): a refused person stays signed in, to no band, and is told so once.
    const pme = await steady(async () => { const r = await call(P, 'GET', '/api/me'); return r.status === 200 && r.j?.refused && r.j.tier === 'geen' ? 'out' : JSON.stringify([r.status, r.j?.tier, !!r.j?.refused]) });
    check(pme === 'out' && (await call(P, 'GET', '/api/songs')).status === 403, 'Toch weigeren: Pien is out of the band, still signed in and told', pme);
    check((await call(B, 'POST', '/api/personal-joins/1/refuse')).status === 409, 'Toch weigeren: refusing a member who did not come in that way is refused');
    check((await call(G, 'GET', '/api/personal-joins')).status === 403, 'Toch weigeren: aanhang cannot list or refuse');
    await B.size(1440, 900); await A.size(1440, 900);
  }

  // ---- a coach (E97, DESIGN §10.2 "Coach"): an invaller who reads and comments; no votes, money, roles or line-up ----
  {
    const C = await page();
    await C.send('Page.addScriptToEvaluateOnNewDocument', { source: SPY });
    await A.send('Page.bringToFront');
    await A.size(390, 844);
    await A.go('/band/leden');
    await A.until(`return !!document.querySelector('input[name=invTier][value=coach]')&&!!document.getElementById('invFor')`);
    check(await A.ev(`return document.querySelector('input[name=invTier][value=coach]').closest('label')?.textContent.includes('Coach')`), 'coach: Uitnodigen als offers Coach');
    await A.ev(`document.querySelector('input[name=invTier][value=coach]').click();document.querySelector('#bMsg')&&(document.querySelector('#bMsg').hidden=true)`);
    await A.type('#invFor', 'Ruud');
    await A.click('[data-b=inv]');
    const clink = await A.until(`const m=document.getElementById('bMsg');return !m.hidden&&m.textContent.includes('Voor Ruud')&&m.querySelector('a')?.getAttribute('href')`);
    check(!!clink, 'coach: a personal coach link', await A.ev(`return document.getElementById('bMsg').textContent`));
    await C.send('Page.bringToFront');
    await C.size(390, 844);
    await C.go(clink);
    check(await C.until(`return document.getElementById('inbName')?.value==='Ruud'&&document.getElementById('inbT')?.textContent.includes('als coach')`), 'coach: the invite page says "als coach"', await C.ev(`return document.getElementById('inbT')?.textContent`));
    await C.age16(); await C.click('#inbA .pri');
    check(await C.until(`return document.getElementById('who')?.textContent.includes('Ruud')`, 9000), 'coach: Ruud is in at once');
    const cme = (await call(C, 'GET', '/api/me')).j;
    check(cme?.tier === 'invaller' && cme.coach === true && JSON.stringify(cme.may) === '["muziek","lesbrief"]', 'coach: an invaller with the coach label, may muziek and lesbrief', cme && { tier: cme.tier, coach: cme.coach, may: cme.may });
    for (const w of [390, 1440]) {
      await C.size(w, w === 390 ? 844 : 900);
      await C.go('/liedjes/' + song.id);
      check(await C.until(`return document.getElementById('vSongs').textContent.includes('vlinderkoorts')`), 'coach: reads the lyrics at ' + w);
      await C.go('/setlijsten/' + sl.id);
      check(await C.until(`return location.pathname.includes('/setlijsten/')&&document.body.innerText.includes('Zomertour')`), 'coach: reads the setlist at ' + w);
      check(await C.until(`return !!document.querySelector('#vSets.active #lOptions [data-a=lesbrief]')`), 'coach: the set offers Lesbrief (a coach makes one) at ' + w);
      await C.go('/vandaag');
      check(await C.until(`return document.body.dataset.ready==='1'&&!!document.querySelector('#vToday.active .tkop')`), 'coach: Vandaag opens at ' + w);
      // W57: the head names a coach as coach, never as an invaller (S81's tierLabel).
      check(await C.until(`const t=document.querySelector('#vToday.active .tkop')?.textContent||'';return t.includes('· Coach bij Tierband')&&!t.includes('Invaller')`), 'coach: Vandaag\'s head reads Coach bij, not Invaller in, at ' + w,
        await C.ev(`return document.querySelector('#vToday.active .tkop')?.textContent.replace(/\\s+/g,' ').trim().slice(0,160)`));
      if (process.env.E2E_SHOTS) for (const theme of ['light', 'dark']) { await C.ev(`document.documentElement.dataset.theme='${theme}';scrollTo(0,0)`); await sleep(200); await C.shot(`${process.env.E2E_SHOTS}/w57-coach-vandaag-${w}-${theme}.png`) }
      await C.ev(`delete document.documentElement.dataset.theme`);
      if (w === 390) {
        await C.go('/ik');
        check(await C.until(`const t=document.querySelector('#vIk .tkop,#vIk')?.textContent||'';return t.includes('Coach bij')&&!t.includes('Invaller in')`), 'coach: Ik\'s head reads Coach bij, not Invaller in',
          await C.ev(`return (document.querySelector('#vIk .tkop')||document.body).textContent.replace(/\\s+/g,' ').trim().slice(0,160)`));
      }
      await C.go('/band');
      check(await C.until(`return document.getElementById('vBand')?.classList.contains('active')`) && await C.ev(`return !document.querySelector('#bTabs a[data-tab=pot]:not([hidden]),#bSecs a[data-tab=pot]')`), 'coach: Band has no Pot at ' + w,
        await C.ev(`return [...document.querySelectorAll('#bTabs a,#bSecs a')].map(a=>a.dataset.tab).join(',')`));
      await C.go('/band/pot');
      check(await C.until(`return document.getElementById('bPotCoach')?.offsetWidth>0`), 'coach: an old Pot link explains a coach sees no money at ' + w);
      await C.go('/ik/profiel');
      check(await C.until(`return document.getElementById('prRolesCoach')?.offsetWidth>0&&!document.querySelector('#prRoles')`), 'coach: no role picker, one line why at ' + w);
      await sleep(800);
      const asks = await forbidden(C);
      check(!asks.length, 'coach: the app asks for nothing a coach may not have at ' + w, asks);
      if (process.env.E2E_SHOTS) await C.shot(`${process.env.E2E_SHOTS}/coach-${w}.png`);
    }
    const vote = await call(C, 'POST', `/api/convs/${alg.id}/vote`, { choice: 'ja' });
    const pot = await call(C, 'GET', '/api/pot');
    const roles = await call(C, 'PUT', '/api/planner/roles', { roles: ['drums'] });
    check(vote.status === 403 && pot.status === 403 && roles.status === 403 && vote.j?.coach === true, 'coach: the server refuses a vote, the pot and roles', [vote.status, pot.status, roles.status]);
    // S93 (G26 Q4): a coach is never asked about a date and never counts.
    {
      const open = (await call(C, 'GET', `/api/planner/open?today=${day(0)}`)).j;
      check(open?.count === 0 && !open.asks?.length, 'S93 coach: the planner badge asks nothing', open);
      const agOpen = (await call(C, 'GET', `/api/me/agenda?open=${day(0)}`)).j;
      check(Array.isArray(agOpen) && !agOpen.length, 'S93 coach: Ik → Mijn agenda has no Nog jouw antwoord', agOpen);
      const ag = (await call(C, 'GET', `/api/me/agenda?from=${day(0)}&to=${day(30)}`)).j ?? [];
      check(ag.length >= 2 && ag.every(e => !e.waits && !e.asked), 'S93 coach: the band dates are listed, none asks him or counts for a clash', ag.map(e => [e.day, e.kind, e.waits, e.asked]));
      await call(C, 'PUT', '/api/planner/availability', { day: gig.day, part: 'avond', answer: 'kan' });
      const pl = (await call(A, 'GET', `/api/planner?from=${day(0)}&to=${day(30)}`)).j;
      check(pl && !pl.members.some(m => m.id === cme.id) && !pl.availability.some(a => a.member === cme.id) && pl.events.every(e => !(e.asked ?? []).includes(cme.id)),
        'S93 coach: not in the planner, his answer does not count, no date waits for him', pl && { members: pl.members.map(m => m.name), asked: pl.events.map(e => e.asked) });
      await C.go('/vandaag');
      await C.until(`return document.body.dataset.ready==='1'`);
      await sleep(600);
      check(await C.ev(`return document.getElementById('planBadge').hidden&&document.getElementById('gigBadge').hidden`), 'S93 coach: no badge on Planner or Agenda');
      check(await C.ev(`return !document.body.innerText.includes('Nog jouw antwoord')&&!document.querySelector('#vToday [data-ask],#vToday .kom')`), 'S93 coach: Vandaag and Begin hier ask nothing',
        await C.ev(`return document.querySelector('#vToday')?.innerText.slice(0,400)`));
      await looks(C, 'coach-vandaag');
      // A2 BC-26: the Coaching row opens the band's next date, plan and set first, and asks nothing a coach may not have.
      const crow = await C.until(`const a=document.querySelector('#tCoach a.trow[data-coach]');return a&&{href:a.getAttribute('href'),take:!!document.querySelector('#tCoach [data-coach-take]')}`);
      check(/^\/b\/[^/]+\/afspraak\/\d+$/.test(crow?.href ?? ''), 'BC-26 coach: the Coaching row opens the next date\'s page', crow);
      await C.ev(`window.__net=[]`);
      await C.ev(`document.querySelector('#tCoach a.trow[data-coach]').click()`);
      check(await C.until(`return document.getElementById('vAfspraak')?.classList.contains('active')&&/\\/afspraak\\/\\d+/.test(location.pathname)&&document.getElementById('vAfspraak').innerText.length>40`, 9000), 'BC-26 coach: the date page opens', await C.ev(`return location.pathname`));
      await sleep(800);
      const dateAsks = await forbidden(C);
      check(!dateAsks.length, 'BC-26 coach: the date page asks for nothing a coach may not have', dateAsks);
      await looks(C, 'm41-coach-date');
      await C.go('/ik/agenda');
      check(await C.until(`return !!document.querySelector('#ikAgenda #agWeeks .agWeek')`) && await C.ev(`return !document.querySelector('#agOpen a')&&!document.querySelector('#ikAgenda .clash,#ikAgenda .agclash')`),
        'S93 coach: Ik → Mijn agenda lists the dates without Nog jouw antwoord or a clash', await C.ev(`return document.getElementById('ikAgenda')?.innerText.slice(0,400)`));
      await looks(C, 'coach-agenda');
      await C.go(`/planner/${gig.day.slice(0, 7)}`);
      check(await C.until(`return !!document.querySelector('.pday[data-day="${gig.day}"]')`) && await C.ev(`return !document.querySelector('.plrow.asks,#plAsk:not([hidden]) a,#plHead [data-a=confirmAll],#plHead [data-a=range]')`), 'S93 coach: the planner asks him nothing (no Alles klopt nog or Meerdere dagen)');
      await looks(C, 'coach-planner');
      await C.size(390, 844);
    }
    // Anna sees the label in Leden and on the card.
    const rid = cme.id;
    await A.send('Page.bringToFront');
    await A.go('/band/leden');
    check(await A.until(`return document.querySelector('#bLeden [data-tier-of="${rid}"]')?.dataset.value==='coach'`), 'coach: Leden says Coach');
    await A.ev(`document.querySelector('#bLeden [data-person="${rid}"]').click()`);
    const cseg = await A.until(`const s=document.querySelector('#inspB [data-tier-seg="${rid}"]');return s&&s.getClientRects().length&&{fit:s.getBoundingClientRect().right<=innerWidth+1,value:s.dataset.value,n:s.querySelectorAll('[data-tier]').length}`);
    check(cseg && cseg.fit && cseg.value === 'coach' && cseg.n === 4, 'coach: the card\'s Soort lid shows Coach and fits at 390', cseg);
    await A.ev(`document.getElementById('inspX')?.click()`);
    // Bas refuses him after all, so the four-eyes checks below start from an empty Net binnen.
    const cj = ((await call(B, 'GET', '/api/personal-joins')).j ?? []).find(j => j.name === 'Ruud');
    check(cj && (await call(B, 'POST', `/api/personal-joins/${cj.member}/refuse`)).status < 300 && await steady(async () => { const r = await call(C, 'GET', '/api/me'); return r.status === 200 && !!r.j?.refused && r.j.tier === 'geen' }) === true, 'coach: Toch weigeren works for a coach too (still signed in, to no band)');
    await A.size(1440, 900);
  }

  // ---- the setting: Band → Instellingen → Toegang → Nieuwe leden en invallers ----
  await A.send('Page.bringToFront');
  await A.size(1440, 900);
  await A.go('/band/instellingen#nieuweLeden');
  const set0 = await A.until(`const f=document.getElementById('secondLid');return f&&{off:f.querySelector('input[value="0"]').checked,text:f.textContent}`);
  check(set0 && set0.off && set0.text.includes('Wie uitnodigt, beslist') && set0.text.includes('overgenomen account'), 'setting: default is "Wie uitnodigt, beslist", each choice explained', set0);
  await A.ev(`document.getElementById('nieuweLeden').scrollIntoView()`);
  if (process.env.SHOTS) await A.shot(process.env.SHOTS + '/secondlid-1440.png');
  await A.ev(`document.querySelector('#secondLid input[value="1"]').click()`);
  check(await A.until(`return document.getElementById('toast').textContent.includes('tweede lid keurt voortaan')`), 'setting: switching on is immediate');
  check((await call(B, 'GET', '/api/band')).j?.second_lid === true, 'setting: on for the band');

  // ---- a personal invite with four eyes on (DESIGN §6.1): no number check, but an invaller still waits for a
  // lid other than its maker, and there is no Toch weigeren window to show ----
  {
    const Q = await page();
    await A.send('Page.bringToFront');
    await A.go('/band/leden');
    await A.until(`return !!document.querySelector('input[name=invTier][value=invaller]')&&!!document.getElementById('invFor')`);
    await A.ev(`document.querySelector('input[name=invTier][value=invaller]').click();document.querySelector('#bMsg')&&(document.querySelector('#bMsg').hidden=true)`);
    await A.type('#invFor', 'Quinn');
    await A.click('[data-b=inv]');
    const qlink = await A.until(`const m=document.getElementById('bMsg');return !m.hidden&&m.textContent.includes('Voor Quinn')&&m.querySelector('a')?.getAttribute('href')`);
    check(!!qlink && await A.ev(`return document.getElementById('bMsg').textContent.includes('Daarna keurt een tweede lid Quinn goed')`), 'four eyes: the personal link says a second lid approves Quinn', await A.ev(`return document.getElementById('bMsg').textContent`));
    await Q.send('Page.bringToFront');
    await Q.go(qlink);
    await Q.until(`return document.getElementById('inbName')?.value==='Quinn'`);
    await Q.age16(); await Q.click('#inbA .pri');
    check(await Q.until(`const r=await fetch('/api/me');return r.status===200&&!document.querySelector('#inbT .plate')`, 9000) && await tierOf(Q) === 'wacht', 'four eyes: Quinn gets no check number but waits for a second lid (wacht)',
      await Q.ev(`return [location.pathname, document.querySelector('.view.active')?.id, document.getElementById('inbT')?.textContent?.slice(0,160), document.getElementById('inbMsg')?.textContent]`));
    await Q.go('/liedjes');
    check(await Q.until(`return document.getElementById('vWait').classList.contains('active')&&document.getElementById('waitTitle')?.textContent==='Wacht op goedkeuring'`), 'four eyes: Quinn sees "Wacht op goedkeuring"');
    await B.send('Page.bringToFront');
    await B.go('/band/leden');
    check(await B.until(`const g=[...document.querySelectorAll('#approvals [data-approval]')].find(g=>g.textContent.includes('Quinn'));return g&&!!g.querySelector('[data-tapprove]')`), 'four eyes: Bas decides Quinn under Wacht op goedkeuring');
    check(await B.ev(`return document.getElementById('joined').hidden`) && !((await call(B, 'GET', '/api/personal-joins')).j ?? []).length, 'four eyes: no Net binnen and no Toch weigeren window while Quinn waits');
    const qa = ((await call(B, 'GET', '/api/approvals')).j ?? []).find(a => a.name === 'Quinn');
    check(qa && (await call(B, 'POST', '/api/approvals/' + qa.id, { approve: false })).status === 204 && await steady(async () => (await call(Q, 'GET', '/api/me')).status) !== 200, 'four eyes: Bas rejects, Quinn is out');
  }

  // ---- invite an invaller: waits for a second lid, who approves ----
  await invite(A, A, V, 'invaller', 'Vera').catch(() => {});
  await V.send('Page.bringToFront');
  check(await tierOf(V) === 'wacht', 'invite invaller: waits for a second lid');
  await V.go('/liedjes');
  check(await V.until(`return document.getElementById('vWait').classList.contains('active')&&document.getElementById('waitTitle')?.textContent==='Wacht op goedkeuring'`), 'invaller waiting: sees "Wacht op goedkeuring"');
  check(JSON.stringify(await railShown(V)) === '["ik"]', 'invaller waiting: only Ik in the rail', await railShown(V));
  // The waiting page asks nothing of the band it waits for (UX J8, Vandaag
  // "Waiting"): no member list, Overleg counts or Opnames badge, so no 403.
  await V.send('Page.addScriptToEvaluateOnNewDocument', { source: SPY });
  await V.go('/vandaag');
  await V.until(`return document.getElementById('vWait').classList.contains('active')&&document.body.dataset.ready==='1'`);
  await sleep(2500);
  const waitAsks = await forbidden(V);
  check(!waitAsks.length, 'invaller waiting: Vandaag asks the band for nothing it refuses', waitAsks);
  // Back to Liedjes: an open Vandaag would take the welcome at approval.
  await V.go('/liedjes');
  await V.until(`return document.getElementById('vWait').classList.contains('active')`);
  await A.send('Page.bringToFront');
  await A.go('/band/leden');
  check(await A.until(`const g=document.querySelector('#approvals [data-approval]');return g&&g.textContent.includes('Vera')&&!g.querySelector('[data-tapprove]')&&!!g.querySelector('[data-treject]')`), 'approval: the asker cannot approve, only withdraw');
  await B.send('Page.bringToFront');
  await B.go('/liedjes');
  check(await B.until(`return document.getElementById('requestBadge').textContent==='1'`), 'approval: the second lid sees a badge on Band');
  await B.click('#noticeBtn');
  check(await B.until(`return document.getElementById('inspB').textContent.includes('Vera')&&document.getElementById('inspB').textContent.includes('keur je het goed')`), 'approval: a notice in the bell');
  await B.ev(`[...document.querySelectorAll('#inspB [data-n]')].find(b=>b.textContent.includes('Vera')).click()`);
  check(await B.until(`${path}==='/band/leden'&&!!document.querySelector('#approvals [data-tapprove]')`), 'approval: the notice opens Leden with Goedkeuren');
  // Vera keeps the waiting page open (a fresh tab, in front: hidden tabs rest
  // their live stream and look again on return); Bas approves from his tab.
  let VT = await V.newTab();
  await VT.go('/liedjes');
  await B.click('#approvals [data-tapprove]');
  check(await B.until(`return !document.querySelector('#approvals [data-approval]')`), 'approval: approved, the request is gone');
  check(await VT.until(`return document.body.dataset.tier==='invaller'&&!document.getElementById('vWait').classList.contains('active')`, 15000), 'approval: the waiting page opens as invaller',
    await VT.ev(`return [document.body.dataset.tier, document.querySelector('.view.active')?.id]`));

  await VT.go('/vandaag');
  await welcome(VT,'invaller',390);
  // ---- the invaller view: songs, no internal channel ----
  await V.go('/overleg');
  check(await V.until(`const t=[...document.querySelectorAll('#vTalk .tkside .tch')].map(a=>a.textContent);return t.some(x=>x.includes('Algemeen'))&&!t.some(x=>x.includes('Bestuur'))`), 'invaller: Algemeen, not the internal channel',
    await V.ev(`return [...document.querySelectorAll('#vTalk .tkside .tch')].map(a=>a.textContent.trim())`));
  check(await A.ev(`return (await (await fetch('/api/convs?kind=channel')).json()).some(c=>c.title==='Bestuur')`), 'lid: sees the internal channel');
  // An invaller keeps Nieuw kanaal and Onderwerpen; Nieuwe ruimte is the band's business (may beheer).
  await overlegPaths(V, 'invaller', ['/overleg/nieuw', '/overleg/onderwerpen']);
  await afscheidPath(V, 'invaller');
  await overlegPaths(A, 'lid', Object.keys(OVERLEG_SEL));
  await V.go('/liedjes/' + song.id);
  check(await V.until(`return document.getElementById('vSongs').textContent.includes('vlinderkoorts')`), 'invaller: reads the lyrics');
  // E85 (P61): Anna's own margin note and private pen stroke stay hers. The invaller and the
  // aanhang receive neither, nor that they exist; the invaller's own stay hers as well.
  {
    const rev = (await call(A, 'GET', `/api/songs/${song.id}`)).j.rev;
    const n = await call(A, 'POST', `/api/margin/${song.id}`, { row: song.id, rev_id: rev, from: 3, to: 3, whole: true, text: 'annas-eigen-geheugensteun' });
    const pr = await call(A, 'PUT', `/api/ink/${song.id}/private`, { base: 0, strokes: [{ id: 'annapriv', tool: 'pen', w: 0.1, s: 'Couplet', o: 0, k: '', p: [[1, 1], [4, 1]] }] });
    check(n.status === 200 && pr.status === 200, 'E85: Anna keeps an own note and a private stroke', [n.status, pr.status]);
    const vi = await call(V, 'GET', `/api/ink/${song.id}`), vm = await call(V, 'GET', `/api/margin/${song.id}`);
    check(vi.status === 200 && !JSON.stringify(vi.j).includes('annapriv') && !JSON.stringify(vi.j).includes('"private"') && vm.status === 200 && vm.j.length === 0,
      'E85 invaller: no private stroke or own note of another in the responses', { ink: vi.j, margin: vm.j });
    check((await call(V, 'PUT', `/api/margin/${song.id}/${n.j?.id}`, { base: 1, row: song.id, rev_id: rev, from: 3, to: 3, text: 'x' })).status === 404 &&
      (await call(V, 'DELETE', `/api/margin/${song.id}/${n.j?.id}`)).status === 404, 'E85 invaller: a guessed note id is not found');
    await V.go('/liedjes/' + song.id);
    await V.until(`return document.getElementById('vSongs').textContent.includes('vlinderkoorts')`);
    check(await V.ev(`return !document.body.innerHTML.includes('annas-eigen-geheugensteun')&&!document.querySelector('[data-own],path[data-id=annapriv]')`), 'E85 invaller: nothing of it on her sheet');
    const vr = await call(V, 'POST', `/api/margin/${song.id}`, { row: song.id, rev_id: rev, from: 3, to: 3, whole: true, text: 'veras-eigen' });
    check(vr.status === 200 && !(await call(A, 'GET', `/api/margin/${song.id}`)).j.some(x => x.text === 'veras-eigen'), 'E85 invaller: her own note is hers, Anna does not receive it');
    const ga = await call(G, 'GET', `/api/margin/${song.id}`), gi = await call(G, 'GET', `/api/ink/${song.id}`);
    check(ga.status === 403 && gi.status === 403, 'E85 aanhang: no own notes or ink at all', [ga.status, gi.status]);
  }
  check(!(await railShown(V)).includes('agenda'), 'invaller: the full rail (planner, not Agenda)');

  // ---- S93 (G26 Q4): an invaller is asked only about the dates in her line-up (or up to her end date) ----
  const veraId = (await call(V, 'GET', '/api/me')).j.id;
  {
    const none = (await call(V, 'GET', `/api/planner/open?today=${day(0)}`)).j;
    check(none?.count === 0, 'S93 invaller: no line-up, no end date, nothing asks her', none);
    const me0 = (await call(A, 'GET', '/api/me')).j.id;
    check((await call(A, 'PUT', `/api/planner/events/${gig.id}/lineup`, { slots: [{ role: 'zang', member: me0 }, { role: 'bas', member: veraId }] })).status === 200, 'S93: Anna puts Vera in the gig\'s line-up');
    const one = (await call(V, 'GET', `/api/planner/open?today=${day(0)}`)).j;
    check(one?.count === 1 && one.asks[0].event === gig.id, 'S93 invaller: the badge asks only the gig she plays', one);
    const agOpen = (await call(V, 'GET', `/api/me/agenda?open=${day(0)}`)).j ?? [];
    check(agOpen.length === 1 && agOpen[0].id === gig.id, 'S93 invaller: Ik → Mijn agenda asks only the gig', agOpen);
    const ag = (await call(V, 'GET', `/api/me/agenda?from=${day(0)}&to=${day(30)}`)).j ?? [];
    check(ag.filter(e => e.asked).map(e => e.id).join() === String(gig.id) && ag.some(e => e.kind === 'repetitie' && !e.asked && !e.waits), 'S93 invaller: only the gig counts for clashes, the rehearsal neither asks nor counts', ag.map(e => [e.day, e.kind, e.waits, e.asked]));
    const pl = (await call(A, 'GET', `/api/planner?from=${day(0)}&to=${day(30)}`)).j;
    check(pl.events.every(e => (e.asked ?? []).includes(veraId) === (e.id === gig.id)), 'S93: the planner waits for Vera only on the gig', pl.events.map(e => [e.day, e.asked]));
    await V.go('/vandaag');
    await V.until(`return document.body.dataset.ready==='1'`);
    check(await V.until(`return document.getElementById('planBadge').textContent==='1'||document.getElementById('gigBadge').textContent==='1'`), 'S93 invaller: the badge says 1',
      await V.ev(`return [document.getElementById('planBadge').textContent,document.getElementById('gigBadge').textContent]`));
    await looks(V, 'invaller-vandaag');
    await V.go('/ik/agenda');
    check(await V.until(`const a=[...document.querySelectorAll('#agOpen a[data-askday]')];return a.length===1&&a[0].dataset.askday==='${gig.day}'`), 'S93 invaller: Ik → Mijn agenda shows one Nog jouw antwoord, the gig',
      await V.ev(`return document.getElementById('agOpen')?.innerText`));
    await looks(V, 'invaller-agenda');
    await V.go(`/planner/${gig.day.slice(0, 7)}`);
    await V.until(`return !!document.querySelector('.pday[data-day="${gig.day}"]')`);
    await looks(V, 'invaller-planner');
    await V.send('Emulation.clearDeviceMetricsOverride');
    // Back to the standing line-up, as the rest of this script expects.
    check((await call(A, 'PUT', `/api/planner/events/${gig.id}/lineup`, { slots: null })).status === 200, 'S93: the gig follows the standing line-up again');
  }
  // ---- the invaller's gig sheet (U49): the gig pack first, her leerlijst, no band management ----
  check((await call(A, 'POST', '/api/leerlijsten', { member: veraId, song: song.id })).status === 204, 'gig sheet: the lid puts the set\'s song on Vera\'s leerlijst');
  await V.go('/agenda');
  check(await V.until(`const r=document.querySelector('#agList [data-gig="${gig.id}"]');return r&&!r.classList.contains('agother')&&r.querySelector('.aglearn')?.textContent.includes('1 te gaan')&&document.querySelector('#agList .agother')?.textContent.includes('Oefenhok')`), 'upcoming: the stand-in’s set comes before the other band dates, with her own learning progress');
  await V.click(`#agList [data-gig="${gig.id}"] .agset`);
  check(await V.until(`const chart=document.querySelector('#lItems a.t');
    return location.pathname.endsWith('/setlijsten/${sl.id}') && new URLSearchParams(location.search).get('event')==='${gig.id}' &&
      chart && new URL(chart.href).searchParams.get('event')==='${gig.id}' && new URL(chart.href).searchParams.get('set')==='${sl.id}'`),
    'upcoming: the set keeps the selected gig on the chart link');
  // Put the target beyond the three readiness rings. Each earlier gig
  // includes the same song, but its set must not become the trainer source.
  const earlier = (await call(A, 'POST', '/api/setlists', { name:'Voorprogramma', items:[{song:song.id,bpm:89}] })).j;
  for (const n of [2,3,4]) {
    const made = await call(A,'POST','/api/planner/events',{day:day(n),part:'avond',kind:'optreden',setlist:earlier.id});
    check(made.status===201, 'earlier gig '+n);
  }
  const rings = (await call(V,'GET','/api/practice?today='+day(0))).j.gigs;
  // One set per gig (M18): the later two earlier gigs link their own copy of Voorprogramma.
  check(rings.length===3&&rings.every(r=>r.setlist!==sl.id)&&rings.some(r=>r.setlist===earlier.id),'the requested set is outside the readiness rings', rings);
  const gigUrl = `/planner/${gig.day.slice(0, 7)}?event=${gig.id}`;
  const sheet = `const c=document.querySelector('.plev[data-ev="${gig.id}"]');if(!c||!c.querySelector('.pltimes'))return false;
    const at=s=>{const e=c.querySelector(s);return e?[...c.querySelectorAll('*')].indexOf(e):-1};const t=c.textContent;
    return {moves:!!c.querySelector('.plmoves'),edit:!!c.querySelector('[data-a=edit]'),del:!!c.querySelector('[data-a=del]'),inval:!!c.querySelector('[data-inval]'),vis:!!c.querySelector('[data-scene]'),
      session:!!c.querySelector('[data-afspraak]'),learn:c.querySelector('a.pllearn')?.textContent.trim()||'',href:c.querySelector('a.pllearn')?.getAttribute('href')||'',
      first:at('.pltimes')>=0&&at('.pltimes')<at('.plactions')&&at('a[href^="/setlijsten/"]')<at('.plactions')&&at('a.pllearn')<at('.plactions'),soundcheck:t.includes('Soundcheck 18:30')&&t.includes('Weteringschans 6')}`;
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await V.size(w, h);
    await V.go(gigUrl);
    const v = await V.until(sheet, 15000);
    check(v && !v.moves && !v.edit && !v.del && !v.inval && !v.vis && v.session, `gig sheet ${w}: on the band's gig an invaller sees no Schrappen, Terug naar optie, Bewerken, Verwijderen, Zichtbaarheid or Invaller zoeken`, v);
    check(v && v.learn.includes('Leren voor dit optreden · 1 te gaan') && v.href === `/oefenen?voor=setlist:${sl.id}&event=${gig.id}#prLearnG`, `gig sheet ${w}: Leren voor dit optreden · 1 te gaan, to Mijn leerlijst`, v);
    check(v && v.first && v.soundcheck, `gig sheet ${w}: times, address, setlist and leerlijst before the actions`, v);
  }
  await V.click(`.plev[data-ev="${gig.id}"] a.pllearn`);
  check(await V.until(`${path}==='/oefenen'&&document.getElementById('prLearnLeft')?.textContent==='0 van 1 afgevinkt'&&!!document.querySelector('#prLearnG li[data-learn]')`, 10000), 'gig sheet: the link opens the band\'s songs in her one list on Oefenen');
  check(await V.until(`return !!document.querySelector('#prLearnG.fresh [data-train-set="${sl.id}"]') &&
    !!document.querySelector('#prLearnG [data-lesson]:not([href*="settempo=89"])') && document.querySelector('#prWissel').hidden`),
    'the fourth gig opens the assigned list and keeps its own set for practice',
    await V.ev(`return {fresh:!!document.querySelector('#prLearnG.fresh'),train:[...document.querySelectorAll('#prLearnG [data-train-set]')].map(b=>b.dataset.trainSet),lessons:[...document.querySelectorAll('#prLearnG [data-lesson]')].map(a=>a.getAttribute('href')),wissel:document.querySelector('#prWissel')?.hidden,date:!!document.querySelector('#prDate'),url:location.pathname+location.search}`));
  check((await call(V, 'PUT', `/api/planner/events/${gig.id}/state`, { state: 'geschrapt', rev: gig.rev })).status === 403, 'gig sheet: the server refuses Schrappen to an invaller');
  check((await call(V, 'DELETE', `/api/planner/events/${gig.id}`)).status === 403, 'gig sheet: the server refuses Verwijderen to an invaller');
  check((await call(V, 'PUT', `/api/scene/events/${gig.id}`, { visibility: 'aanhang', rev: gig.rev })).status === 403, 'gig sheet: the server refuses Zichtbaarheid to an invaller');
  // U92: on a phone Band opens on a section list. An invaller's rows are the tabs she has (no Spullen),
  // and the Pot line is her own balance, as her Pot shows; never the band's cash or anyone else's figure.
  await V.size(390, 844);
  await V.go('/band');
  const vs = await V.until(`const n=document.getElementById('bSecs');const pot=n?.querySelector('[data-sum=pot]')?.textContent||'';
    return n?.offsetWidth&&/^Jij /.test(pot)?{rows:[...n.querySelectorAll('a.secrow')].map(r=>r.dataset.tab).join(),pot}:null`, 10000);
  check(vs && vs.rows === 'leden,bandpagina,pot,podium,instellingen' && !/kas/i.test(vs.pot), 'phone: an invaller\'s Band list has her tabs, the Pot line is her own balance', vs);
  await V.size(1440, 900);
  // A rehearsal Vera proposes herself is hers to edit, move (the decision on top of the sheet, U51) and delete (not to share).
  const own = (await call(V, 'POST', '/api/planner/events', { day: day(12), part: 'avond', kind: 'repetitie', state: 'voorstel', place: 'Oefenhok' })).j;
  await V.go(`/planner/${own.day.slice(0, 7)}?event=${own.id}`);
  const o = await V.until(`const c=document.querySelector('.plev[data-ev="${own.id}"]');return c&&{moves:!!document.querySelector('.pldecide[data-decide="${own.id}"] .plmoves [data-to=optie]'),edit:!!c.querySelector('[data-a=edit]'),del:!!c.querySelector('[data-a=del]'),vis:!!c.querySelector('[data-scene]')}`, 15000);
  check(o && o.moves && o.edit && o.del && !o.vis, 'gig sheet: on her own proposal Vera has Optie nemen, Bewerken and Verwijderen, not Zichtbaarheid', o);
  check((await call(V, 'PUT', `/api/planner/events/${own.id}/state`, { state: 'optie', rev: own.rev })).status === 200, 'gig sheet: the server lets Vera move her own proposal');
  await A.send('Page.bringToFront');
  await A.go(gigUrl);
  const a = await A.until(`const c=document.querySelector('.plev[data-ev="${gig.id}"]');return c&&{moves:!!c.querySelector('.plmoves [data-to=geschrapt]'),edit:!!c.querySelector('[data-a=edit]'),del:!!c.querySelector('[data-a=del]'),learn:!!c.querySelector('a.pllearn')}`, 15000);
  check(a && a.moves && a.edit && a.del && !a.learn, 'gig sheet: the lid keeps Schrappen, Bewerken and Verwijderen (no leerlijst of her own)', a);

  // ---- the invaller rule as one list (tierrules.go, band leader 20 Dec 2026) ----
  // Vera books the shared rehearsal room for her own rehearsal; the band name,
  // the band's calendar link and the room's rent and shares stay with the lids.
  const me = (await call(V, 'GET', '/api/me')).j;
  check(JSON.stringify(me.may) === '["muziek","stemmen","geld","bezetting","oefenruimte"]', 'rule: /api/me tells the invaller muziek, stemmen, geld, bezetting and oefenruimte', me.may);
  const room = (await call(A, 'POST', '/api/rooms', { name: 'De Kelder', rent: 30000 })).j;
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await V.size(w, h);
    await V.go(`/planner/${own.day.slice(0, 7)}?event=${own.id}`);
    await V.until(`return !!document.querySelector('.plev[data-ev="${own.id}"]')`, 15000);
    if (w === 1440) {
      check(await V.until(`return document.querySelector('.plev[data-ev="${own.id}"] a.plroom')?.offsetWidth>0`), '1440: Oefenruimterooster on the invaller\'s rehearsal');
      await V.click(`.plev[data-ev="${own.id}"] a.plroom`);
    } else {
      await V.until(`return document.querySelector('#inspB .plkom [data-a=manage]')?.offsetWidth>0`, 10000);
      await V.click('#inspB .plkom [data-a=manage]');
      const items = await V.until(`const m=document.querySelector('.pop.ctx.sheet');return m&&[...m.querySelectorAll('[role=menuitem]')].map(x=>x.textContent.trim())`);
      check(items && items.some(x => x.includes('Oefenruimterooster')), '390: Oefenruimterooster in the ⋯ sheet of the rehearsal', items);
      await V.ev(`[...document.querySelectorAll('.pop.ctx.sheet [role=menuitem]')].find(x=>x.textContent.includes('Oefenruimterooster')).click()`);
    }
    const f = await V.until(`const r=document.querySelector('#afRooms [data-room="${room.id}"]');const b=r?.querySelector('form.roomBook');return r && (b || r.querySelector('[data-r=unbook]'))?{day:b?b.querySelector('[name=day]').value:location.pathname.endsWith('/afspraak/${own.id}')?'${own.day}':'', shares:!!r.querySelector('.roomShares'),rent:!!r.querySelector('.roomRent'),code:!!r.querySelector('[data-r=code]'),add:!!document.getElementById('roomNew'),money:/30[.,]00|300/.test(r.textContent),wide:document.documentElement.scrollWidth<=innerWidth+1}:null`, 15000);
    check(f && f.day === own.day && !f.shares && !f.rent && !f.code && !f.add && !f.money && f.wide, `${w}: the rehearsal offers booking or removal on her day; no rent, shares, code or Ruimte toevoegen`, f);
    if (w === 1440) {
      await V.ev(`const b=document.querySelector('#afRooms form.roomBook');b.querySelector('[name=start]').value='19:30';b.querySelector('[name=until]').value='22:00';b.querySelector('[name=note]').value='Oefenen voor zaterdag';b.requestSubmit()`);
      check(await V.until(`return [...document.querySelectorAll('#afRooms .potbook li')].some(li=>li.textContent.includes('19:30')&&li.querySelector('[data-r=unbook]'))`, 10000), '1440: Inplannen: her slot in the room\'s agenda, hers to remove');
    }
  }
  const rv = (await call(V, 'GET', `/api/rooms/${room.id}?from=${own.day}&to=${own.day}`)).j;
  check(rv.rent === 0 && rv.bands.every(b => b.share === 0) && rv.bookings.length === 1, 'rule: the server sends the invaller no rent or shares; the booking is there', rv);
  check((await call(A, 'GET', `/api/rooms/${room.id}`)).j.rent === 30000, 'rule: the lid still sees the rent');
  for (const [m, u, b, what] of [['PATCH', '/api/band', { name: 'Overgenomen' }, 'the band name'], ['POST', '/api/planner/feed', null, 'the band calendar link'], ['PUT', `/api/rooms/${room.id}`, { name: 'X', rent: 1 }, 'the rent'], ['POST', '/api/rooms', { name: 'Eigen hok' }, 'a new room']])
    check((await call(V, m, u, b)).status === 403, `rule: the server refuses ${what} to an invaller`);
  await V.size(1440, 900);
  await V.go('/band/instellingen');
  check(await V.until(`return !!document.querySelector('[data-row=bandnaam]')&&!document.querySelector('[data-unfold=bandnaam]')&&!document.getElementById('bNameIn')`, 10000), 'rule: Bandinstellingen shows the band name without an editor');
  await V.go(`/planner/${own.day.slice(0, 7)}`);
  check(await V.until(`const b=document.querySelector('[data-a=feed]');return !!b&&b.hidden`, 10000), 'rule: no Link voor deze band in the planner');

  // ---- invite a lid, rejected by the second lid ----
  await invite(A, A, W, 'lid', 'Wim').catch(() => {});
  check(await tierOf(W) === 'wacht', 'invite lid let in by the inviter: waits');
  await B.send('Page.bringToFront');
  await B.go('/band/leden');
  await B.until(`return !!document.querySelector('#approvals [data-treject]')`);
  await B.click('#approvals [data-treject]'); await sleep(150);
  await B.click('#approvals [data-treject]'); // armed: confirm
  check(await B.until(`return !document.querySelector('#approvals [data-approval]')`), 'reject: the request is gone');
  check(await W.until(`return (await fetch('/api/me')).status!==200`), 'reject: the joiner is out of the band');

  // ---- change a tier: raise waits for the other lid, lowering is immediate ----
  await A.send('Page.bringToFront');
  await A.go('/band/leden');
  const gid = (await call(G, 'GET', '/api/me')).j.id, vid = (await call(V, 'GET', '/api/me')).j.id;
  check(!(await A.ev(`return !!document.querySelector('#bLeden .members [data-tier]')`)), 'change tier: no tier buttons on the rows');
  await pickTier(A, gid, 'invaller');
  check(await A.until(`return document.getElementById('toast').textContent.includes('zodra een ander lid')`), 'change tier: a raise waits for another lid');
  check(await tierOf(G) === 'aanhang', 'change tier: still aanhang meanwhile');
  await B.send('Page.bringToFront');
  await B.go('/band/leden');
  await B.until(`return !!document.querySelector('#approvals [data-tapprove]')`);
  // Only test restricted traffic up to the approval. From that moment on,
  // Groupie is allowed to warm the song cache, even on an idle tab.
  lk = await leak(G);
  check(!lk.dom && !lk.net.length && !lk.ls.length, 'aanhang awaiting approval: no lyric in markup, responses or storage', lk);
  await B.click('#approvals [data-tapprove]');
  let gt; for (let i = 0; i < 30 && gt !== 'invaller'; i++) { gt = await tierOf(G); if (gt !== 'invaller') await sleep(200) }
  check(gt === 'invaller', 'change tier: approved, Groupie is invaller', gt);
  await A.send('Page.bringToFront');
  await A.go('/band/leden');
  await A.until(`return document.querySelector('[data-tier-of="${vid}"]')?.dataset.value==='invaller'`);
  await VT.closeTab(); VT = await V.newTab();
  await VT.go('/liedjes/' + song.id); // Vera reads the song, in front, while Anna lowers her
  await pickTier(A, vid, 'aanhang');
  check(await A.until(`return document.getElementById('toast').textContent.includes('is nu aanhang')`), 'change tier: lowering is immediate');
  check(await A.until(`return [...document.querySelectorAll('#bLeden .members li')].find(l=>l.textContent.includes('Vera'))?.querySelector('[data-tier-of]')?.dataset.value==='aanhang'`), 'change tier: Leden shows the new tier');
  check(await VT.until(`return document.body.dataset.tier==='aanhang'`, 15000), 'change tier: Vera\'s open page reloads as aanhang');
  check(await VT.until(`${path}.startsWith('/overleg')`) && !(await VT.ev(`return document.body.innerText.toLowerCase().includes('vlinderkoorts')`)), 'change tier: the lowered member no longer sees the song');
  // Pills: the band page marks invallers and aanhang.
  await A.go('/band');
  check(await A.until(`const c=[...document.querySelectorAll('#bGallery .mcard')];return c.find(x=>x.textContent.includes('Vera'))?.querySelector('.tierpill')?.textContent==='Aanhang'&&c.find(x=>x.textContent.includes('Groupie'))?.querySelector('.tierpill')?.textContent==='Invaller'&&!c.find(x=>x.textContent.includes('Anna'))?.querySelector('.tierpill')`), 'pills: tiers on the band page');

  // Two different outstanding changes will go through on the same vote.
  const J = await page();
  await invite(A,A,J,'invaller','Jolien');
  check(await tierOf(J)==='wacht','pending join waits for the second member');
  await A.go('/band/leden');
  await A.until(`return document.querySelector('[data-tier-of="${gid}"]')?.dataset.value==='invaller'`);
  await pickTier(A, gid, 'lid');
  check(await A.until(`return document.querySelectorAll('#approvals [data-approval]').length===2`) && await tierOf(G)==='invaller','promotion and join are both pending');

  // ---- switching the setting off needs the other lid ----
  await A.size(1440, 900);
  await A.go('/band/instellingen#nieuweLeden');
  await A.until(`return !!document.querySelector('#secondLid input[value="0"]')`);
  await A.ev(`document.querySelector('#secondLid input[value="0"]').click()`);
  check(await A.until(`return document.getElementById('toast').textContent.includes('Zodra een ander lid')`), 'setting off: asks the other lid');
  check(await A.until(`const r=document.getElementById('oneLidReq');return !r.hidden&&!r.querySelector('[data-tapprove]')&&!!r.querySelector('[data-treject]')&&document.querySelector('#secondLid input[value="1"]').checked`), 'setting off: still on; the asker can only withdraw');
  check((await call(A, 'GET', '/api/band')).j?.second_lid === true, 'setting off: still on until approved');
  await B.send('Page.bringToFront');
  await B.go('/liedjes');
  await B.click('#noticeBtn');
  check(await B.until(`return document.getElementById('inspB').textContent.includes('één lid weer genoeg')`), 'setting off: a notice in the other lid\'s bell', await B.ev(`return document.getElementById('inspB').textContent.slice(0,600)`));
  await B.ev(`[...document.querySelectorAll('#inspB [data-n]')].find(b=>b.textContent.includes('één lid weer genoeg')).click()`);
  check(await B.until(`${path}==='/band/instellingen'&&!!document.querySelector('#oneLidReq [data-tapprove]')`), 'setting off: the notice opens Band → Instellingen → Toegang with Goedkeuren');
  // Push and e-mail carry the same request: its query before the #toegang anchor, so the page reveals it (S81).
  const oneNote = ((await call(B, 'GET', '/api/notices')).j ?? []).find(n => n.kind === 'approval' && n.one_lid);
  check(/\/band\/instellingen\?vraag=\d+#toegang$/.test(oneNote?.alert?.path ?? ''), 'setting off: the push and mail link puts ?vraag before #toegang', oneNote?.alert);
  await B.go('/liedjes');
  await B.go(oneNote?.alert?.path ?? '/band/instellingen');
  check(await B.until(`return !!document.querySelector('#oneLidReq [data-approval][data-revealed]')`), 'setting off: the push link reveals the request on Toegang', await B.ev(`return location.href`));
  if (process.env.E2E_SHOTS) for (const [w, h] of [[390, 844], [1440, 900]]) for (const dark of [false, true]) {
    await B.size(w, h); await B.ev(`document.documentElement.dataset.theme=${JSON.stringify(dark ? 'dark' : 'light')}`);
    await B.ev(`document.querySelector('#oneLidReq [data-approval]').scrollIntoView({block:'center'})`); await new Promise(r => setTimeout(r, 300));
    await B.shot(`${process.env.E2E_SHOTS}/s81-approval-${w}-${dark ? 'dark' : 'light'}.png`);
  }
  await B.ev(`delete document.documentElement.dataset.theme`); await B.size(1440, 900);
  await B.size(390, 844);
  await B.go('/band/instellingen#nieuweLeden');
  await B.until(`return !!document.querySelector('#oneLidReq [data-tapprove]')`);
  await B.ev(`document.getElementById('nieuweLeden').scrollIntoView()`);
  const fit = await B.ev(`const f=document.getElementById('secondLid');return f.getBoundingClientRect().right<=innerWidth+1&&document.scrollingElement.scrollWidth<=innerWidth+1`);
  check(fit, 'setting: fits on a phone');
  if (process.env.SHOTS) await B.shot(process.env.SHOTS + '/secondlid-390.png');
  check(await B.until(`const x=document.querySelector('#oneLidReq [data-pending-tiers]');return x?.textContent.includes('Jolien · nieuw als invaller')&&x.textContent.includes('Groupie · van invaller naar lid')&&x.getBoundingClientRect().right<=innerWidth+1`),'decision names both pending changes on mobile');
  await B.click('#oneLidReq [data-tapprove]');
  check(await B.until(`return document.getElementById('toast').textContent.includes('wie uitnodigt, beslist weer')`), 'setting off: the other lid approves');
  check(await B.until(`return document.getElementById('oneLidReq').hidden&&document.querySelector('#secondLid input[value="0"]').checked`), 'setting off: Toegang shows one lid deciding');
  check((await call(A, 'GET', '/api/band')).j?.second_lid === false, 'setting off: off for the band');
  check(await tierOf(J)==='invaller' && await tierOf(G)==='lid','one decision admits the joiner and promotes the existing player');
  await B.go('/band/leden');
  check(await B.until(`const a=await (await fetch('/api/approvals')).json();return !a.length && document.querySelector('#approvals')?.hidden && document.querySelector('[data-tier-of="${gid}"]')?.dataset.value==='lid'`),'approval queue clears and the new role is visible');
  await J.go('/liedjes/'+song.id);
  check(await J.until(`return document.body.dataset.tier==='invaller' && document.getElementById('vSongs')?.textContent.includes('vlinderkoorts')`),'admitted musician can open the band song');
  await B.size(1280, 860);

  // ---- phone ----
  // Vera is the restricted account now. Start a fresh trace after the
  // downgrade so it cannot include her earlier, authorised song response.
  await V.send('Page.addScriptToEvaluateOnNewDocument', { source: SPY });
  await V.size(390, 844);
  // Bringing the hidden song tab forward triggers its membership check and
  // a reload. Wait for the downgrade before navigating away from that tab.
  await V.send('Page.bringToFront');
  check(await V.until(`return document.body?.dataset.tier==='aanhang' && document.body.dataset.ready==='1'
    && !document.body.innerText.toLowerCase().includes('vlinderkoorts')`, 15000), 'phone: the returning song tab drops the previous role and lyrics');
  await V.go('/agenda');
  const phone = await V.until(`const r=[...document.querySelectorAll('nav.rail a[data-nav]')].filter(a=>getComputedStyle(a).display!=='none');const rail=document.querySelector('nav.rail').getBoundingClientRect();
    return document.querySelector('#gigsNext .gig')&&{n:r.length,fit:r.every(a=>{const b=a.getBoundingClientRect();return b.left>=rail.left-1&&b.right<=rail.right+1&&b.width>40}),more:getComputedStyle(document.getElementById('railMore')).display,wide:document.scrollingElement.scrollWidth<=innerWidth+1}`);
  check(phone && phone.n === 5 && phone.fit && phone.more === 'none' && phone.wide, 'phone: aanhang bar of five (Vandaag, Agenda, Opnames, Overleg, Scene), no Meer, Agenda fits', phone);
  await A.size(390, 844);
  await A.go('/band/leden');
  const leden = await A.until(`const s=[...document.querySelectorAll('#bLeden [data-tier-of]')];return s.length>=3&&{fit:s.every(x=>x.getBoundingClientRect().right<=innerWidth+1),wide:document.scrollingElement.scrollWidth<=innerWidth+1,radios:document.querySelectorAll('input[name=invTier]').length}`);
  check(leden && leden.fit && leden.wide && leden.radios === 4, 'phone: Leden tier words fit', leden);
  await A.ev(`document.querySelector('#bLeden [data-person="${gid}"]').click()`);
  const seg = await A.until(`const s=document.querySelector('#inspB [data-tier-seg="${gid}"]');return s&&s.getClientRects().length&&{fit:s.getBoundingClientRect().right<=innerWidth+1,n:s.querySelectorAll('[data-tier]').length}`);
  check(seg && seg.fit && seg.n === 4, 'phone: the card\'s tier chip fits', seg);
  await A.ev(`document.getElementById('inspX')?.click()`);
  check(await tierOf(V)==='aanhang' && await V.ev('return window.__net?.length>0'), 'phone: trace captured the downgraded session');
  check((await call(V, 'GET', `/api/songs/${song.id}`)).status===403, 'phone: demotion revokes API access to the previously opened song');
  // E93: made aanhang, her own note went with her: under Ik by title and section, never a lyric; not Anna's.
  const vk = (await call(V, 'GET', '/api/me/aantekeningen')).j || [];
  check(vk.length === 1 && vk[0].kanttekeningen.some(n => n.text === 'veras-eigen' && n.title === 'Nachtvlucht') && !vk[0].back, 'E93 aanhang: her own note is kept for her', vk);
  check(!((await call(A, 'GET', '/api/me/aantekeningen')).j || []).length && !(await call(A, 'GET', `/api/margin/${song.id}`)).j.some(x => x.text === 'veras-eigen'), 'E93: the band does not receive it');
  await V.go('/ik/aantekeningen');
  check(await V.until(`const t=document.getElementById('ikNotes')?.innerText||'';return t.includes('veras-eigen')&&t.includes('Nachtvlucht')`), 'E93 aanhang at 390: Ik → Eigen aantekeningen shows it');
  lk = await leak(V);
  check(!lk.dom && !lk.net.length && !lk.ls.length, 'aanhang session: no lyric anywhere it went', lk);
  // Someone in no band any more (or only on a crew seat) has their own Gesprekken only.
  check((await call(V, 'POST', '/api/band/leave')).status < 300 && await tierOf(V) === 'geen', 'geen: Vera leaves her only band');
  check(((await call(V, 'GET', '/api/me/aantekeningen')).j || []).some(k => k.kanttekeningen.some(n => n.text === 'veras-eigen')), 'E93 geen: in no band, her notes are still hers');
  await V.size(1280, 860);
  await overlegPaths(V, 'geen', []);
  finish();
  const mainPlayer=(await call(A,'GET','/api/me')).j.id;
  const slots=[{member:mainPlayer,role:'gitaar'},{member:mainPlayer,role:'zang',own_part:true},{member:gid,role:'drums'}];
  check((await call(A,'PUT','/api/planner/lineup',{slots})).status===200,'two members, three roles');
  for(const [member,answer] of [[A,'kan'],[G,'misschien']]){
    check((await call(member,'PUT','/api/planner/availability',{day:gig.day,part:'avond',answer})).status<300,'answer for the gig');
  }
  await A.go('/agenda');
  for(const w of [390,1440]){
    await A.size(w,w===390?844:900);
    check(await A.until(`const r=document.querySelector('#agList [data-gig="${gig.id}"] .agline');
      return r?.querySelectorAll('.agmark').length===2 && r.querySelectorAll('.agmark.yes svg').length===2 && r.querySelectorAll('.agmark.maybe').length===1 && r.innerText.includes('+ 1?') && !r.innerText.includes('Mist:') && r.scrollWidth<=r.clientWidth+1`,3000),'Komend groups players and counts a tentative drummer at '+w);
  }
} catch (e) { finish(e) }
