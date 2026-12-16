// Browser test of social events and the open jam (DESIGN §7.0.2, UX §4n).
// De Wolven host a jam tonight; Sanne (Koperkapel) signs up on guitar and
// votes; Joris (De Wolven's aanhang) comes as publiek; the line-up shows;
// Kees (Koperkapel, not signed up) sees the region but no address; Sanne
// sees chords + scat and never the words, until the host shares the words
// of their own original (and then only that one); the host edits the time,
// address and text on the event page and Sanne hears it moved.
// usage: node test/e2e/jam.mjs <baseURL> <newWolven> <newKoperkapel> <directWolven> <directKoperkapel> <bin> <db>   (see run.sh)
import { execFileSync } from 'node:child_process';
import { page as newPage, check, finish } from './cdp.mjs';
const [BASE, NEW_W, NEW_K, DIR_W, DIR_K, BIN, DB] = process.argv.slice(2);
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const acct = name => /^(\d+)\s/m.exec(cli('list', '-q', name).split('\n').slice(1).find(l => l.includes(name)) ?? '')?.[1];
const page = () => newPage(BASE);
const W = 'de-wolven', K = 'koperkapel';
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const TODAY = iso(new Date()), MONTH = TODAY.slice(0, 7);
const ORIG = 'vlinderkoorts', ORIG2 = 'maanlichtdans', COVER = 'zilverspoor';
const SONG = `Title: Nachtvlucht\nKey: C\n\n[Couplet]\nC        G\n${ORIG} in de stille straat\nAm       F\n${ORIG2} tot de ochtend gaat\n`;
const SONG2 = `Title: Waterweg\nKey: G\n\n[Couplet]\nG        D\n${COVER} over het water\n`;
// Every /api response the page reads, recorded before the app starts.
const SPY = `(()=>{const f=window.fetch;window.__net=[];window.fetch=async(...a)=>{const r=await f(...a);try{const u=String(a[0]&&a[0].url||a[0]);if(u.includes('/api/'))r.clone().text().then(t=>window.__net.push([u,r.status,t])).catch(()=>{})}catch{}return r}})()`;
const leak = (p, words) => p.ev(`const w=${JSON.stringify(words)};const hit=s=>w.find(x=>String(s).toLowerCase().includes(x));
  return {dom:hit(document.documentElement.outerHTML)||'',net:(window.__net||[]).filter(n=>hit(n[2])).map(n=>n[0])}`);
const visible = p => p.send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(Document.prototype,'hidden',{get:()=>false});Object.defineProperty(Document.prototype,'visibilityState',{get:()=>'visible'})` });

try {
  const L = await page(), S = await page(), G = await page(), Kp = await page();
  for (const p of [L, S, G, Kp]) await visible(p);
  await S.send('Page.addScriptToEvaluateOnNewDocument', { source: SPY });
  await L.join(NEW_W, 'Lars');
  await S.join(NEW_K, 'Sanne');
  await G.join(DIR_W, 'Joris');
  await Kp.join(DIR_K, 'Kees');
  // Established musicians: a new account's probation (trust.mjs) would hold Sanne's signup for the host.
  for (const n of ['Sanne', 'Kees']) cli('trust', '-account', acct(n), '-lift-probation');
  // Joris is De Wolven's aanhang (lowering a tier is immediate).
  const gid = (await call(G, 'GET', '/api/me')).j.id;
  check((await call(L, 'PUT', `/api/members/${gid}/tier`, { tier: 'aanhang' })).status === 200, 'setup: Joris is aanhang');
  const orig = (await call(L, 'POST', '/api/songs', { body: SONG })).j;
  const cover = (await call(L, 'POST', '/api/songs', { body: SONG2 })).j;
  const ev = (await call(L, 'POST', '/api/planner/events', { day: TODAY, part: 'avond', kind: 'optreden', start: '20:30', place: 'Oefenhok' })).j;

  // ---------- the host band makes it a jam on the scene ----------
  await L.go(`/b/${W}/planner/${MONTH}`);
  await L.click(`.pday[data-day="${TODAY}"] .dn`);
  check(await L.until(`return !!document.querySelector('#inspB [data-scene="${ev.id}"]')`), 'planner: the event has a Scene link');
  await L.click(`#inspB [data-scene="${ev.id}"]`);
  check(await L.until(`return location.pathname.endsWith('/overleg/scene/${ev.id}')&&!!document.getElementById('scHost')`), 'Scene link opens the event page with the host form');
  await L.ev(`const f=document.getElementById('scHost');f.querySelector('[name=vis][value=hub]').click();f.querySelector('[name=kind]').value='jam';
    f.querySelector('[name=region]').value='Utrecht';f.querySelector('[name=address]').value='Kerkstraat 12';f.querySelector('[name=blurb]').value='Blues en funk, iedereen welkom';f.requestSubmit()`);
  check(await L.until(`return !!document.querySelector('#scHost [name=instruments]')&&document.getElementById('scTitle').textContent.includes('Open jam')`), 'host: saved as an open jam on the scene');
  await L.ev(`const f=document.getElementById('scHost');f.querySelector('[name=instruments]').value='gitaar:2, drums:1';f.querySelector('[name=rules]').value='Speel zacht als een ander soleert.';f.requestSubmit()`);
  check(await L.until(`return [...document.querySelectorAll('#scHost [name=instruments]')].some(i=>i.value.includes('gitaar:2'))`), 'host: instruments with places and house rules');
  // The pool: two songs of the band; one marked as their own original.
  for (const s of [orig, cover]) {
    await L.until(`const x=document.getElementById('scHostSong');if(!x||x.options.length<3)return false;x.value='${s.id}';x.form.requestSubmit();return true`);
    await L.until(`return document.querySelectorAll('#scPool [data-pool]').length===${s === orig ? 1 : 2}`);
  }
  check(await L.ev(`return document.querySelectorAll('#scPool [data-pool]').length`) === 2, 'host: two songs in the pool');
  await L.ev(`document.querySelector('#scPool [data-sc=orig]').click()`);
  check(await L.until(`return document.querySelector('#scPool [data-sc=orig]')?.checked`), 'host: the first is marked "eigen nummer"');

  // ---------- a musician of another band signs up on guitar ----------
  await S.go(`/b/${K}/overleg/scene`);
  check(await S.until(`return !!document.querySelector('#tScene')&&!!document.querySelector('#scList [data-ev="${ev.id}"]')`), 'Sanne: the scene agenda lists the jam');
  check(await S.ev(`return document.querySelector('#scList [data-ev="${ev.id}"]').textContent.includes('Utrecht')`), 'agenda: region shown');
  await S.click(`#scList [data-ev="${ev.id}"]`);
  await S.until(`return !!document.getElementById('scRsvp')`);
  check(!(await S.ev(`return document.getElementById('scEvent').textContent.includes('Kerkstraat')`)), 'Sanne before signing up: no address');
  await S.ev(`const f=document.getElementById('scRsvp');f.querySelector('[name=cat][value=meespelen]').click();f.querySelector('[name=instrument]').value='gitaar';
    f.querySelector('[name=rules]').checked=true;f.querySelector('[name=show]').checked=true;f.requestSubmit()`);
  check(await S.until(`return document.getElementById('scStatus')?.textContent.includes('Je bent aangemeld')`), 'Sanne: signed up on guitar');
  check(await S.until(`return document.getElementById('scAddress')?.textContent==='Kerkstraat 12'`), 'Sanne (accepted): sees the address');
  await S.until(`return document.querySelectorAll('#scPool [data-sc=vote]').length===2`);
  await S.ev(`document.querySelectorAll('#scPool [data-sc=vote]')[1].click()`);
  check(await S.until(`return document.querySelectorAll('#scPool [data-sc=vote]')[1]?.getAttribute('aria-pressed')==='true'`), 'Sanne: votes for a song');
  check(await S.until(`return document.getElementById('scLineup')?.textContent.includes('gitaar: Sanne · Koperkapel')`), 'line-up: Sanne on guitar', await S.ev(`return document.getElementById('scLineup')?.textContent`));
  check(await S.ev(`return document.querySelector('#scLineup tr th')?.textContent.includes('Waterweg')`), 'line-up: the voted song first');
  if (process.env.SHOTS) { await S.size(1280, 1400); await S.shot(`${process.env.SHOTS}/jam-sanne.png`); await L.size(1280, 1800); await L.go(`/b/${W}/overleg/scene/${ev.id}`); await L.shot(`${process.env.SHOTS}/jam-host.png`); await S.go(`/b/${K}/overleg/scene`); await S.shot(`${process.env.SHOTS}/jam-agenda.png`); await S.go(`/b/${K}/overleg/scene/${ev.id}`) }

  // ---------- chords and scat, never the words ----------
  await S.ev(`document.querySelectorAll('#scPool [data-sc=open]')[0].click()`);
  check(await S.until(`return !!document.querySelector('#scatView .pages .ak-page')`), 'Sanne: a pool song opens as a sheet (chords + scat)');
  check(await S.ev(`return document.querySelector('#scatView').textContent.includes('Nachtvlucht')`), 'scat sheet: the title');
  await S.ev(`document.getElementById('scatX').click()`);
  let l = await leak(S, [ORIG, ORIG2, COVER]);
  check(!l.dom && !l.net.length, 'no lyrics in the HTML or any JSON Sanne got', l);

  // ---------- aanhang: publiek ----------
  await G.go(`/b/${W}/overleg/scene`);
  check(await G.until(`return !!document.querySelector('#scList [data-ev="${ev.id}"]')`), 'Joris (aanhang): the agenda lists the jam');
  await G.go(`/b/${W}/overleg/scene/${ev.id}`);
  await G.until(`return !!document.getElementById('scRsvp')`);
  check(await G.ev(`return document.querySelector('#scRsvp [name=cat][value=meespelen]').disabled`), 'aanhang: meespelen is not offered');
  await G.ev(`const f=document.getElementById('scRsvp');f.querySelector('[name=cat][value=publiek]').click();f.requestSubmit()`);
  check(await G.until(`return document.getElementById('scStatus')?.textContent.includes('als publiek')`), 'Joris: comes as publiek');
  check(!(await G.ev(`return !!document.getElementById('scPool')`)), 'publiek: no song pool');
  const asPlayer = await call(G, 'PUT', `/api/scene/events/${ev.id}/rsvp`, { category: 'meespelen', instrument: 'drums', rules: true });
  check(asPlayer.status === 403, 'aanhang cannot sign up to play (server)', asPlayer.status);
  check(await S.until(`return document.getElementById('scCounts')?.textContent.includes('1 publiek')`, 8000), 'Sanne: the count shows publiek live');

  // ---------- a non-participant ----------
  await Kp.go(`/b/${K}/overleg/scene/${ev.id}`);
  await Kp.until(`return !!document.getElementById('scEvent')`);
  const kt = await Kp.ev(`return document.getElementById('scEvent').textContent`);
  const kj = JSON.stringify((await call(Kp, 'GET', `/api/scene/events/${ev.id}`)).j);
  check(kt.includes('Utrecht') && !kt.includes('Kerkstraat') && !kj.includes('Kerkstraat') && !kj.includes('Oefenhok'), 'Kees (not signed up): the region, no address', kt);
  check(!(await Kp.ev(`return !!document.getElementById('scPool')`)) && (await call(Kp, 'GET', `/api/scene/events/${ev.id}/pool/1`)).status === 403, 'Kees: no pool, no songs');

  // ---------- the host shares the words of their own original ----------
  await L.ev(`const f=document.getElementById('scHost');f.querySelector('[name=share_lyrics]').checked=true;f.requestSubmit()`);
  await L.until(`return document.querySelector('#scHost [name=share_lyrics]')?.checked`);
  await S.go(`/b/${K}/overleg/scene/${ev.id}`);
  await S.until(`return document.querySelectorAll('#scPool [data-sc=open]').length===2`);
  await S.ev(`document.querySelectorAll('#scPool [data-sc=open]')[0].click()`);
  check(await S.until(`return document.getElementById('scLyrics')?.textContent.includes('${ORIG}')`), 'shared original: Sanne sees its words');
  await S.ev(`document.querySelectorAll('#scPool [data-sc=open]')[1].click()`);
  check(await S.until(`return !!document.querySelector('#scatView .pages .ak-page')`), 'the other song stays scat');
  await S.ev(`document.getElementById('scatX').click()`);
  l = await leak(S, [COVER]);
  check(!l.dom && !l.net.length, 'the cover\'s words never reach Sanne', l);
  l = await leak(Kp, [ORIG, COVER]);
  check(!l.dom, 'Kees: no words at all', l);


  // ---------- the host edits it on the event page: time, place, text ----------
  // (16 Dec — the sweep: an event's
  // time was only in the planner.) Sanne, signed up, hears it moved.
  await L.send('Page.bringToFront');
  await L.go(`/b/${W}/overleg/scene/${ev.id}`);
  await L.until(`return !!document.querySelector('#scHost [name=start]')`);
  check(await L.ev(`const f=document.getElementById('scHost');return f.elements.day.value===${JSON.stringify(TODAY)}&&f.elements.start.value==='20:30'&&f.elements.part.value==='avond'`), 'host form: the date, day part and start of the event');
  await L.ev(`const f=document.getElementById('scHost');f.elements.start.value='21:15';f.elements.blurb.value='Blues, funk en soul';f.elements.address.value='Kerkstraat 14';f.requestSubmit()`);
  check(await L.until(`const t=document.querySelector('#scEvent .scfacts')?.textContent||'';return t.includes('21:15')&&t.includes('Blues, funk en soul')&&t.includes('Kerkstraat 14')`), 'host: the new time, text and address on the event page');
  const pe = (await call(L, 'GET', `/api/planner?from=${TODAY}&to=${TODAY}`)).j;
  check(JSON.stringify(pe ?? '').includes('21:15'), 'planner: the event moved there too');
  const sn = (await call(S, 'GET', '/api/notices')).j;
  check((sn?.notices ?? sn ?? []).some?.(n => n.kind === 'scene-event' && n.what === 'moved'), 'Sanne (signed up): a notice that it moved', sn);

  // ---------- Volgen: followed bands first, no counts ----------
  await S.click('#scFollow');
  check(await S.until(`return document.getElementById('scFollow')?.textContent.includes('Volgend')`), 'Sanne follows De Wolven');
  await S.go(`/b/${K}/overleg/scene`);
  check(await S.until(`return document.querySelector('#scList h3')?.textContent.includes('Bands die je volgt')`), 'agenda: followed bands first');
  check(!JSON.stringify((await call(L, 'GET', `/api/scene/events/${ev.id}`)).j).includes('follow_count'), 'the host sees no follower count');
  finish();
} catch (e) { finish(e) }
