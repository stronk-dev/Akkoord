// Browser test of the start page (UX §4ad, Vandaag): `/` opens it for
// everyone signed in, tailored per role from one route and one set of parts.
//   - Bram is lid of De Wolven and of Koperkapel: one Straks across both
//     bands, Te doen grouped Voor jou, then per band with Beslissen first; a
//     vote answered in place; a Koperkapel row switches band first.
//   - Vera is invaller in De Wolven: no lid rows.
//   - Joris follows De Wolven as aanhang: Optredens with the song count, a
//     Kom je? answered in place, never lyrics or rehearsals; then he joins
//     Koperkapel and gets the mixed page.
//   - Kees (admin) gets the Beheer line once something waits; Vera
//     (bemiddelaar) the Bemiddeling line; nobody else.
// At 1440 and 390 (E2E_SHOTS for screenshots); on phones Vandaag is the first bottom tab.
// usage: node test/e2e/vandaag.mjs <baseURL> <newWolven> <newKoperkapel> <directW1> <directW2> <directK1> <directK2> <bin> <db>
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, NEW_W, NEW_K, DW1, DW2, DK1, DK2, BIN, DB] = process.argv.slice(2);
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const sql = q => execFileSync('sqlite3', [DB, q], { encoding: 'utf8' }).trim();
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
    if (SHOTS) await p.shot(`${SHOTS}/vandaag-${name}-${w}.png`);
  }
  await p.size(1280, 900); await sleep(200);
}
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
  const vote = (await call(B, 'POST', '/api/b/de-wolven/threads', { kind: 'drop', song, title: 'Avondrood eraf?' })).j;
  check(!!vote?.id, 'setup: a proposal to vote on', vote);
  await ask(B, 'de-wolven', 'Lotte');
  await ask(K, 'koperkapel', 'Pim');

  // ---- `/` is the start page; the URL reads /vandaag ----
  await B.go('/b/de-wolven/');
  check(await ready(B) && await B.ev(path) === '/vandaag', 'lid: / opens Vandaag', await B.ev(path));
  check(await B.until(`const t=document.querySelector('#tStraks');return t&&t.textContent.includes('Café De Ruif')&&t.textContent.includes('Koperkapel')`), 'lid: Straks has the gig, then Koperkapel’s rehearsal');
  check(await B.ev(`return document.querySelector('.tkctx').textContent.includes('De Wolven en Koperkapel')`), 'lid: the Kop names both bands');
  const groups = await B.ev(`return [...document.querySelectorAll('#jdTodo .tgroup')].map(h=>h.textContent)`);
  check(groups[0] === 'Voor jou' && groups.indexOf('De Wolven · Beslissen') >= 0 && groups.indexOf('De Wolven · Beslissen') < groups.indexOf('Koperkapel · Beslissen'), 'lid: Te doen is Voor jou, then per band (the tab’s first), Beslissen on top', groups);
  const asks = await B.ev(`return [...document.querySelectorAll('#jdTodo .trow[data-kind=request]')].map(r=>r.textContent).join('|')`);
  check(asks.includes('Lotte wil erbij') && asks.includes('Pim wil erbij'), 'lid: the join requests of both bands are listed', asks);
  check(await B.ev(`return !document.getElementById('vToday').textContent.includes('Recente activiteit')&&!document.getElementById('jdStart')`), 'lid: no Recente activiteit, no start checkbox');
  await both(B, 'lid', '#tStraks');
  // A vote in place.
  await B.ev(`document.querySelector('#jdTodo .trow[data-vote="${vote.id}"] [data-v=ja]').click()`);
  check(await toast(B, /stem is bewaard/), 'lid: Ja voted in place');
  check(await B.until(`return !document.querySelector('#jdTodo .trow[data-vote="${vote.id}"]')`), 'lid: the vote row is gone');
  // A Koperkapel row switches band first.
  await B.ev(`document.querySelector('#jdTodo .trow[data-switch=koperkapel][data-kind=request]').click()`);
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
  check(await V.ev(`return !document.querySelector('#jdTodo .tgroup.decide,#jdTodo [data-kind=request],#jdTodo [data-kind=approval]')`), 'invaller: no Beslissen rows');
  check(await V.until(`return !!document.querySelector('#tStraks')&&document.querySelector('#tStraks').textContent.includes('Café De Ruif')`), 'invaller: Straks has the gig');

  // ---- aanhang: Optredens, Kom je?, never lyrics ----
  const cur = (await call(B, 'GET', `/api/b/de-wolven/scene/events/${gig.id}`)).j?.event;
  check((await call(B, 'PUT', `/api/b/de-wolven/scene/events/${gig.id}`, { rev: cur?.rev, scene_rev: cur?.scene_rev, day: DAY(2), part: 'avond', start: '21:30', visibility: 'aanhang', kind: 'gig', region: 'utrecht' })).status === 200, 'setup: the gig is shared with aanhang');
  await J.go('/');
  check(await ready(J) && await J.ev(path) === '/vandaag', 'aanhang: / opens Vandaag');
  check(await J.until(`const t=document.querySelector('#tGigs');return t&&t.textContent.includes('Café De Ruif')&&t.textContent.includes('1 liedje')`), 'aanhang: Optredens with the place and the song count');
  check(await J.ev(`const t=document.getElementById('vToday').textContent;return !t.includes('zon zakt')&&!t.includes('Avondrood')&&!document.querySelector('#tStraks,#tOefenen,#jdCatchup,#jdWrapUp')`), 'aanhang: no lyrics, titles, Straks, Oefenen, Gemist or Afronden');
  check(await J.ev(`return document.querySelector('.tkctx').textContent.includes('Aanhang van De Wolven')`), 'aanhang: the Kop says Aanhang van De Wolven');
  check((await railShown(J)).includes('vandaag'), 'aanhang: Vandaag in the rail');
  await both(J, 'aanhang', '#tGigs');
  check(await J.until(`return !!document.querySelector('#jdTodo .trow[data-rsvp="${gig.id}"]')`), 'aanhang: Kom je? in Te doen');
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
  check(await J.ev(`return !document.getElementById('vToday').textContent.includes('zon zakt')&&!document.querySelector('#jdTodo [data-switch=de-wolven][data-vote]')`), 'mixed: nothing of De Wolven an aanhang may not see');
  await both(J, 'mixed', '#tStraks');

  // ---- role lines: admin and bemiddelaar, only when something waits ----
  cli('grant', '-account', acct('Kees'));
  check((await call(V, 'POST', '/api/b/de-wolven/problems', { note: 'De speler stopt' })).status === 200, 'setup: a problem report');
  await K.go('/');
  check(await K.until(`const r=document.querySelector('.troles [data-role=admin]');return r&&r.textContent.includes('1 probleem')&&r.getAttribute('href')==='/beheer'`, 9000), 'admin: one Beheer line', await K.ev(`return document.querySelector('.troles')?.textContent`));
  cli('mediator', '-account', acct('Vera'));
  sql(`INSERT INTO evening_requests(status_hash,kind,day,start,end_time,name,phone,created_at,expires_at) VALUES (randomblob(32),'feest','${DAY(40)}','20:00','23:00','Olga','0600000000',strftime('%s','now'),strftime('%s','now')+86400*60)`);
  await V.go('/');
  check(await V.until(`const r=document.querySelector('.troles [data-role=mediator]');return r&&r.textContent.includes('1 aanvraag')&&r.getAttribute('href')==='/bemiddeling'`, 9000), 'bemiddelaar: one Bemiddeling line');
  check(await V.ev(`return !document.querySelector('.troles [data-role=admin]')`), 'bemiddelaar: no Beheer line');
  await B.go('/b/de-wolven/');
  await ready(B);
  check(await B.ev(`return !document.querySelector('.troles')`), 'lid: no role lines');
  await both(V, 'roles', '.troles');
  finish();
} catch (e) { finish(e) }
