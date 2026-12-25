// Browser test of the one page for "bestaat niet / niet meer / niet voor jou"
// (UX §4an) and of old links without a band:
// - an unknown address under /b/{band}/ shows the gone page (never a silent
//   Liedjes), keeps the address, and leads back to Vandaag; at 390 too;
// - an unknown address outside a band answers 404 with the app (an unknown
//   API path and a missing static file stay plain) and shows the same page,
//   signed in and signed out (no Inloggen dialog over it);
// - a deleted setlist, one that never existed and another band's read the
//   same for someone outside that band (no leak), with Naar Setlijsten;
// - someone in both bands gets "Openen in <band>" and lands on the object;
// - a song, a conversation, a rehearsal, a planner appointment and a
//   session that are gone all use the same page with their own list;
// - old links without /b/{band} to a setlist, a recording and a conversation
//   open in the band that has them; for someone outside it they stay in
//   their own band and show the gone page.
// usage: node test/e2e/gone.mjs <base> <inviteWolven> <inviteKoperkapel> <inviteWolven2>
import { mkdirSync } from 'node:fs';
import { page, check, finish, sleep } from './cdp.mjs';

const [BASE, INV1, INV2, INV1B] = process.argv.slice(2);
const SHOTS = process.env.E2E_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const shot = async (p, name) => { if (SHOTS) { await sleep(300); await p.shot(`${SHOTS}/gone-${name}.png`) } };
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const path = p => p.ev(`return location.pathname+location.search`);
// The gone page as drawn: shown, title, reason, way back, the other band's offer, and what else is lit.
const gone = p => p.until(`const v=document.getElementById('vGone');if(!v?.classList.contains('active'))return false;
  const b=document.getElementById('goneBack'),o=document.getElementById('goneOther');
  return {title:document.getElementById('goneH').textContent.trim(),why:document.getElementById('goneWhy').textContent,
    asked:document.getElementById('goneAsked').textContent,back:b?.getAttribute('href'),backLabel:b?.textContent.trim(),
    other:o?{href:o.getAttribute('href'),label:o.textContent.trim()}:null,
    others:[...document.querySelectorAll('main .view.active')].map(e=>e.id).filter(id=>id!=='vGone'),
    backOnScreen:(()=>{const r=b.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight&&r.width>0})()}`, 8000);

try {
  const A = await page(BASE), X = await page(BASE);
  await A.join(INV1, 'Anna');
  await A.go(INV2.replace(BASE, ''));
  await A.until(`return !!document.querySelector('#inbA .pri')`, 15000);
  await A.age16(); await A.click('#inbA .pri');
  check(await A.until(`return location.pathname.startsWith('/b/koperkapel/')&&document.body.dataset.ready==='1'`, 15000), 'Anna is in Wolven and Koperkapel', await path(A));
  await X.join(INV1B, 'Xander');
  check(/^\/b\/wolven\//.test(await path(X)), 'Xander is only in Wolven', await path(X));

  // Koperkapel's objects, made by Anna.
  const kset = (await call(A, 'POST', '/api/b/koperkapel/setlists', { name: 'Kerstset', items: [] })).j;
  const ksong = (await call(A, 'POST', '/api/b/koperkapel/songs', { body: 'Title: Koperen maan\n\n[Couplet]\nC G\nla la la\n' })).j;
  const kconv = (await call(A, 'POST', '/api/b/koperkapel/convs', { kind: 'topic', title: 'Repetitieruimte', text: 'Wie regelt de sleutel?' })).j;
  const kcid = kconv?.conv?.id ?? kconv?.id;
  const krec = (await call(A, 'POST', '/api/b/koperkapel/recordings', { name: 'Proefopname', day: '2027-01-10', size: 100 })).j;
  check(kset?.id && ksong?.id && kcid && krec?.id, 'setup: a setlist, song, conversation and recording in Koperkapel', { kset, ksong, kcid, krec });
  // A Wolven setlist that is deleted again.
  const wset = (await call(A, 'POST', '/api/b/wolven/setlists', { name: 'Weg', items: [] })).j;
  check((await call(A, 'DELETE', `/api/b/wolven/setlists/${wset.id}`)).status === 204, 'setup: a Wolven setlist, deleted');

  // ---------- an unknown address ----------
  await A.go('/b/wolven/band/bestaatniet');
  let g = await gone(A);
  check(g && g.title === 'Deze pagina bestaat niet', 'unknown path: the gone page, not Liedjes', g);
  check(g && g.others.length === 0 && !(await A.ev(`return document.getElementById('vSongs').classList.contains('active')`)), 'unknown path: no other view underneath', g?.others);
  check(await path(A) === '/b/wolven/band/bestaatniet' && g?.asked === '/band/bestaatniet', 'unknown path: the address stays and is named', { path: await path(A), asked: g?.asked });
  check(g && g.back === '/vandaag' && g.backLabel.includes('Naar Vandaag'), 'unknown path: one way back, to Vandaag', g);
  check(!(await A.ev(`return !!document.querySelector('nav.rail [data-nav].on')`)), 'unknown path: no tab is lit as if it were Liedjes');
  await shot(A, 'unknown-1440');
  await A.click('#goneBack');
  check(await A.until(`return location.pathname==='/b/wolven/vandaag'&&document.getElementById('vToday').classList.contains('active')`), 'unknown path: Naar Vandaag opens Vandaag', await path(A));
  await A.go('/b/wolven/liedjes/abc');
  g = await gone(A);
  check(g && g.title === 'Deze pagina bestaat niet', 'a mistyped object address is a page that does not exist', g);
  await A.size(390, 844);
  await A.go('/b/wolven/setlijstjes');
  g = await gone(A);
  check(g && g.title === 'Deze pagina bestaat niet' && g.backOnScreen, 'unknown path at 390: the page and its way back on screen', g);
  await shot(A, 'unknown-390');
  await A.size(1440, 900);

  // ---------- an unknown address outside a band: the server answers 404 with the app ----------
  const raw = (p, u, accept) => p.ev(`const r=await fetch(${JSON.stringify(u)},{headers:{Accept:${JSON.stringify(accept)}}});const b=await r.text();return {status:r.status,type:r.headers.get('content-type'),shell:b.includes('id="vGone"'),json:/^\\s*\\{/.test(b)}`);
  const HTML = 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8';
  let r = await raw(A, '/bestaat-niet', HTML);
  check(r.status === 404 && /^text\/html/.test(r.type) && r.shell, 'top-level unknown address: 404 with the app, not a plain text 404', r);
  r = await raw(A, '/api/bestaat-niet', HTML);
  check(r.status === 404 && !r.shell, 'unknown API path: still a plain 404, no app', r);
  r = await raw(A, '/bestaat-niet.js', '*/*');
  check(r.status === 404 && !r.shell, 'a missing static file: still a plain 404', r);
  await A.go('/bestaat-niet');
  g = await gone(A);
  check(g && g.title === 'Deze pagina bestaat niet' && g.back === '/vandaag' && g.others.length === 0, 'top-level unknown address signed in: the gone page with Naar Vandaag', g);
  check(/\/bestaat-niet$/.test(await path(A)) && g?.asked === '/bestaat-niet', 'top-level unknown address: the address stays and is named', { path: await path(A), asked: g?.asked });
  await shot(A, 'toplevel-1440');
  await A.click('#goneBack');
  check(await A.until(`return /\\/vandaag$/.test(location.pathname)&&document.getElementById('vToday').classList.contains('active')`), 'top-level unknown address: Naar Vandaag opens Vandaag', await path(A));
  const S = await page(BASE);
  await S.size(390, 844);
  await S.go('/bestaat-niet');
  g = await gone(S);
  check(g && g.title === 'Deze pagina bestaat niet' && g.backOnScreen, 'top-level unknown address signed out: the gone page, its way back on screen at 390', g);
  check(!(await S.ev(`const d=document.getElementById('loginCard');return !!(d&&d.open)`)) && !(await S.ev(`return document.getElementById('vSkel').classList.contains('active')`)), 'signed out: no Inloggen dialog or skeleton over a page that does not exist');
  await shot(S, 'toplevel-signedout-390');
  await S.click('#goneBack');
  check(await S.until(`const d=document.getElementById('loginCard');return /\\/vandaag$/.test(location.pathname)&&!!d&&d.open`), 'signed out: Naar Vandaag asks to sign in', await path(S));

  // ---------- a deleted setlist, a missing one and another band's: the same for an outsider ----------
  await X.go(`/b/wolven/setlijsten/${wset.id}`);
  const deleted = await gone(X);
  check(deleted && deleted.title === 'Deze setlijst kun je niet openen' && deleted.back === '/setlijsten' && !deleted.other, 'deleted setlist: the gone page with Naar Setlijsten', deleted);
  check(deleted && /bestaat niet \(meer\), of je hebt er geen toegang toe/.test(deleted.why), 'deleted setlist: one reason for gone, never existed and not for you', deleted?.why);
  await shot(X, 'setlist-1440');
  await X.go('/b/wolven/setlijsten/987654');
  const missing = await gone(X);
  await X.go(`/b/wolven/setlijsten/${kset.id}`);
  const foreign = await gone(X);
  const same = (a, b) => a && b && a.title === b.title && a.why === b.why && a.back === b.back && !a.other && !b.other;
  check(same(deleted, missing) && same(deleted, foreign), 'deleted, never existed and another band\'s setlist look the same (no leak)', { deleted, missing, foreign });
  await X.click('#goneBack');
  check(await X.until(`return location.pathname==='/b/wolven/setlijsten'&&document.getElementById('vSets').classList.contains('active')`), 'Naar Setlijsten opens the list', await path(X));
  await X.go(`/b/wolven/liedjes/${ksong.id}`);
  g = await gone(X);
  check(g && g.title === 'Dit liedje kun je niet openen' && g.back === '/liedjes' && !g.other, 'another band\'s song: the same page, Naar Liedjes', g);

  // ---------- O27: another band's song under Opnames (/opnames/liedje/{id}) ----------
  // A link from the other band's chat: the gone page, never a working-looking
  // Liedje panel whose Werklijst queues an add the server refuses.
  const theme = async (p, dark) => p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
  const syncs = [];
  await X.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__o27=[];{const f=window.fetch;window.fetch=function(u){if(String(u).includes('/practice/work'))window.__o27.push(String(u));return f.apply(this,arguments)}}` });
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await X.size(w, h);
    await X.go(`/b/wolven/opnames/liedje/${ksong.id}`);
    g = await gone(X);
    const pane = await X.ev(`return {pane:!!document.querySelector('#rSongPane'),work:!!document.querySelector('#vRec.active .rsp-work'),rec:document.getElementById('vRec').classList.contains('active')}`);
    check(g && g.title === 'Dit liedje kun je niet openen' && !g.other && g.backOnScreen, `another band's song under Opnames at ${w}: the gone page, its way back on screen`, g);
    check(g && g.others.length === 0 && !pane.rec && !pane.work, `another band's song under Opnames at ${w}: no Liedje panel, no Werklijst`, pane);
    check(await path(X) === `/b/wolven/opnames/liedje/${ksong.id}` && g?.asked === `/opnames/liedje/${ksong.id}`, `another band's song under Opnames at ${w}: the address stays and is named`, { path: await path(X), asked: g?.asked });
    for (const dark of [false, true]) { await theme(X, dark); await shot(X, `opnamesliedje-${w}-${dark ? 'dark' : 'light'}`) }
    await theme(X, false);
    syncs.push(...(await X.ev(`return window.__o27||[]`) ?? []));
  }
  check(syncs.length === 0, 'another band\'s song under Opnames: no werklijst request', syncs);
  await X.click('#goneBack');
  check(await X.until(`return location.pathname==='/b/wolven/liedjes'&&document.getElementById('vSongs').classList.contains('active')`), 'another band\'s song under Opnames: Naar Liedjes opens the list (390)', await path(X));
  await X.size(1440, 900);
  // A number that was never a song reads the same.
  await X.go('/b/wolven/opnames/liedje/987654');
  const never = await gone(X);
  check(never && never.title === 'Dit liedje kun je niet openen' && never.why === g?.why, 'a song id that never existed under Opnames: the same page', never);
  // Own band unchanged: the song's takes panel with its Werklijst.
  const wsong = (await call(X, 'POST', '/api/b/wolven/songs', { body: 'Title: Eigen lied\n\n[Couplet]\nC G\nla la la\n' })).j;
  await X.go(`/b/wolven/opnames/liedje/${wsong?.id}`);
  const own = await X.until(`const p=document.querySelector('#vRec.active #rSongPane');return p&&{song:p.dataset.song,title:p.querySelector('h2')?.textContent,work:!!p.querySelector('.rsp-work')}`, 10000);
  check(own && own.song === String(wsong?.id) && own.title === 'Eigen lied' && own.work && !(await X.ev(`return document.getElementById('vGone').classList.contains('active')`)), 'own band\'s song under Opnames: the Liedje panel with Werklijst, unchanged', own);
  for (const [w, h] of [[1440, 900], [390, 844]]) for (const dark of [false, true]) {
    await X.size(w, h); await theme(X, dark); await sleep(200);
    await shot(X, `opnamesliedje-own-${w}-${dark ? 'dark' : 'light'}`);
  }
  await theme(X, false); await X.size(1440, 900);
  // Someone in both bands: open it in the band that has it.
  await A.go(`/b/wolven/opnames/liedje/${ksong.id}`);
  g = await gone(A);
  const there = await A.until(`const o=document.getElementById('goneOther');return o&&{href:o.getAttribute('href'),label:o.textContent.trim()}`);
  check(there && there.href === `/b/koperkapel/opnames/liedje/${ksong.id}` && there.label === 'Openen in Koperkapel', 'member of both, song under Opnames: "Openen in Koperkapel"', there);
  for (const [w, h] of [[1440, 900], [390, 844]]) for (const dark of [false, true]) {
    await A.size(w, h); await theme(A, dark); await sleep(200);
    await shot(A, `opnamesliedje-other-${w}-${dark ? 'dark' : 'light'}`);
  }
  await theme(A, false); await A.size(1440, 900);
  await A.click('#goneOther');
  check(await A.until(`return location.pathname==='/b/koperkapel/opnames/liedje/${ksong.id}'&&!!document.querySelector('#vRec.active #rSongPane[data-song="${ksong.id}"]')`, 10000), 'Openen in Koperkapel lands on the song\'s takes', await path(A));

  // ---------- in both bands: open it there ----------
  await A.go(`/b/wolven/setlijsten/${kset.id}`);
  g = await gone(A);
  const offer = await A.until(`const o=document.getElementById('goneOther');return o&&{href:o.getAttribute('href'),label:o.textContent.trim(),why:document.getElementById('goneWhy').textContent}`);
  check(offer && offer.href === `/b/koperkapel/setlijsten/${kset.id}` && offer.label === 'Openen in Koperkapel' && offer.why.includes('Koperkapel'), 'member of both: "Openen in Koperkapel"', offer);
  await shot(A, 'otherband-1440');
  await A.click('#goneOther');
  check(await A.until(`return location.pathname==='/b/koperkapel/setlijsten/${kset.id}'&&document.getElementById('vSets').classList.contains('has-set')`, 10000), 'Openen in Koperkapel lands on the setlist', await path(A));

  // ---------- the other kinds use the same page ----------
  for (const [url, title, back] of [
    ['/b/wolven/overleg/987654', 'Dit gesprek kun je niet openen', '/overleg'],
    ['/b/wolven/planner?event=987654', 'Deze afspraak kun je niet openen', '/planner'],
    ['/b/wolven/opnames/sessie/987654', 'Deze avond kun je niet openen', '/agenda/geweest'],
  ]) {
    await A.go(url);
    g = await gone(A);
    check(g && g.title === title && g.back === back, `gone: ${url.replace('/b/wolven', '')}`, g);
  }
  // K27 (20 Dec): /repetitie/{id} is the date page, which says so itself.
  await A.go('/b/wolven/repetitie/987654');
  check(await A.until(`return location.pathname.endsWith('/afspraak/987654')&&document.getElementById('vAfspraak')?.textContent.includes('bestaat niet')`), 'gone: /repetitie/987654 opens the date page, which says it does not exist');

  // ---------- old links without a band ----------
  await A.go('/b/wolven/vandaag'); // the band this device used last
  for (const [bare, want] of [
    [`/setlijsten/${kset.id}`, `/b/koperkapel/setlijsten/${kset.id}`],
    [`/opnames/${krec.id}`, `/b/koperkapel/opnames/${krec.id}`],
    [`/overleg/${kcid}`, '/b/koperkapel/overleg/'],
  ]) {
    await A.go('/b/wolven/vandaag');
    await A.go(bare);
    const at = await A.until(`return location.pathname.startsWith(${JSON.stringify(want)})&&location.pathname`, 10000);
    check(at, `bare link ${bare.replace(/\d+/, 'N')}: opens in the band that has it`, await path(A));
  }
  await X.go(`/setlijsten/${kset.id}`);
  check(await X.until(`return location.pathname==='/b/wolven/setlijsten/${kset.id}'`), 'bare link for an outsider: stays in their own band', await path(X));
  g = await gone(X);
  check(g && g.title === 'Deze setlijst kun je niet openen' && !g.other, 'bare link for an outsider: the gone page, nothing about the other band', g);
  finish();
} catch (e) {
  finish(e);
}
