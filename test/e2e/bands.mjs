// Browser test of one person in several bands (docs/BANDS.md) and of signing
// in on another device by code (§15):
// - join a second band while signed in (same login, band chip, Alt+n);
// - two bands in two tabs of one browser: lists, service-worker buckets and
//   drafts stay per band; removed from a band, its cache goes (wipe on leave);
// - copying a song to another band of yours (rights notice once, origin);
// - linking two accounts of one person (koppelcode);
// - log in by typing a code (both directions), a wrong code, an expired code,
//   and the rate limit (last: it blocks this IP for the rest of the minute).
// usage: node test/e2e/bands.mjs <baseURL> <inviteBand1> <inviteBand2> <directBand2> <inviteBand1b> <db>   (see run.sh)
import { execFileSync } from 'node:child_process';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, INV1, INV2, DIRECT2, INV1B, DB] = process.argv.slice(2);
const page = opts => newPage(BASE, opts);
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const path = p => p.ev(`return location.pathname`);
const sql = q => execFileSync('sqlite3', [DB, q], { encoding: 'utf8' });

try {
  // ---------- join a second band while signed in ----------
  const A = await page();
  await A.join(INV1, 'Anna');
  check(/^\/b\/wolven\//.test(await A.until(`return location.pathname.startsWith('/b/wolven/')&&location.pathname`)), 'join: lands under /b/wolven/', await path(A));
  check(await A.until(`return document.querySelector('#bandBtn .bn')?.textContent==='Wolven'`), 'band chip shows the band');
  const me1 = (await call(A, 'GET', '/api/me')).j;
  await A.go(INV2.replace(BASE, ''));
  check(await A.until(`return document.getElementById('inbT').textContent.includes('Meedoen als')&&document.getElementById('inbT').textContent.includes('Wolven')`), 'signed-in invite: asks to join as yourself, keeps your band', await A.text('#inbT'));
  check(await A.ev(`return document.getElementById('inbName').value`) === 'Anna', 'signed-in invite: name prefilled');
  await A.click('#inbA .pri');
  check(await A.until(`return location.pathname.startsWith('/b/koperkapel/')&&document.querySelector('#bandBtn .bn')?.textContent==='Koperkapel'`), 'join: in the new band, chip follows', await path(A));
  const me2 = (await call(A, 'GET', '/api/me')).j;
  check(me2.account === me1.account && me2.bands.length === 2 && me2.id !== me1.id, 'join: same account, a member in each band', me2);
  check((await call(A, 'GET', '/api/account')).j.devices.length === 1, 'join: still one device (no second login)');
  // The band menu lists both; Alt+1 switches.
  await A.click('#bandBtn');
  check(await A.until(`return [...document.querySelectorAll('.pop.ctx [role=menuitem]')].map(b=>b.textContent).join('|').includes('Wolven')`), 'band menu lists my bands');
  await A.ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));document.querySelector('.pop.ctx')?.remove()`);
  await A.ev(`dispatchEvent(new KeyboardEvent('keydown',{code:'Digit1',key:'1',altKey:true,bubbles:true}))`);
  check(await A.until(`return location.pathname.startsWith('/b/wolven/')&&document.body.dataset.ready==='1'`, 8000), 'Alt+1: switches to the first band');

  // ---------- song copy between my bands ----------
  const s1 = (await call(A, 'POST', '/api/b/wolven/songs', { body: 'Title: Huilen naar de maan\nKey: Am\n\n[Couplet]\nAm      F\nhet bos is stil vannacht\n' })).j;
  await A.go(`/b/wolven/liedjes/${s1.id}`);
  await A.click('#sInfo');
  check(await A.until(`return !!document.querySelector('#inspB [data-a=copyto][data-to=koperkapel]')`), 'song: "Kopie naar Koperkapel" offered');
  await A.click('#inspB [data-a=copyto][data-to=koperkapel]');
  check(await A.until(`return document.querySelector('dialog.bandDlg')?.textContent.includes('zelf verantwoordelijk voor de rechten')`), 'song copy: rights notice');
  await A.ev(`document.querySelector('dialog.bandDlg form').requestSubmit()`);
  const copied = await A.until(`const l=await (await fetch('/api/b/koperkapel/songs')).json();return l.find(s=>s.title==='Huilen naar de maan')`);
  check(copied && copied.origin === 'Wolven' && copied.id !== s1.id, 'song copy: in the other band, origin kept', copied);
  await A.click('#inspB [data-a=copyto][data-to=koperkapel]');
  check(await A.until(`const l=await (await fetch('/api/b/koperkapel/songs')).json();return l.filter(s=>s.title==='Huilen naar de maan').length===2`) && !(await A.ev(`return !!document.querySelector('dialog.bandDlg')`)), 'song copy: the notice shows once');
  await A.go(`/b/koperkapel/liedjes/${copied.id}`);
  await A.click('#sInfo');
  check(await A.until(`return document.querySelector('#inspB .origin')?.textContent.includes('Gekopieerd uit Wolven')`), 'song copy: origin shown (no link)');

  // ---------- two bands in two tabs ----------
  const A2 = await page({ with: A });
  await A.go('/b/wolven/liedjes');
  await A2.go('/b/koperkapel/liedjes');
  await call(A2, 'POST', '/api/songs', { body: 'Title: Koperlied\n\n[Couplet]\nC\nalleen voor de kapel\n' });
  await A.go('/b/wolven/liedjes'); await A2.go('/b/koperkapel/liedjes');
  const list = p => p.ev(`return [...document.querySelectorAll('#sList li, #sList [data-id]')].map(x=>x.textContent).join('|')`);
  check(!(await list(A)).includes('Koperlied') && (await list(A2)).includes('Koperlied'), 'two tabs: each lists only its band', [await list(A), await list(A2)]);
  check(await A.ev(`return (await (await fetch('/api/me')).json()).workspace.slug`) === 'wolven' && await A2.ev(`return (await (await fetch('/api/me')).json()).workspace.slug`) === 'koperkapel', 'two tabs: each asks for its own band');
  // Service worker: one bucket per band, the other band's lyrics never in it.
  await A.until(`return !!navigator.serviceWorker.controller`, 8000) || (await A.go('/b/wolven/liedjes'));
  await A.ev(`await fetch('/api/songs');await fetch('/api/songs/${s1.id}')`);
  await A2.go('/b/koperkapel/liedjes');
  await A2.ev(`const l=await (await fetch('/api/songs')).json();for(const s of l) await fetch('/api/songs/'+s.id)`);
  const keys = await A.until(`const k=await caches.keys();return k.includes('akkoord-data-wolven')&&k.includes('akkoord-data-koperkapel')&&k`, 8000);
  check(keys, 'service worker: a cache per band', await A.ev(`return caches.keys()`));
  const leak = await A.ev(`const c=await caches.open('akkoord-data-wolven');let t='';for(const r of await c.keys()) t+=await (await c.match(r)).text();return t.includes('alleen voor de kapel')`);
  check(!leak, 'service worker: the Wolven bucket holds nothing of Koperkapel');
  // An offline draft in Koperkapel is kept under that band.
  await A2.ev(`localStorage.setItem('akkoord.songs.draft.koperkapel.999999',JSON.stringify({body:'x',base:1,t:Date.now()}))`);
  // Removed from Koperkapel (by Bert): the tab there wipes the band and moves on.
  const B = await page();
  await B.join(DIRECT2, 'Bert');
  const annaIn2 = (await call(B, 'GET', '/api/members')).j.find(m => m.name === 'Anna');
  check((await call(B, 'DELETE', `/api/members/${annaIn2.id}`)).status === 204, 'removal: Bert removes Anna from Koperkapel');
  await A2.send('Page.reload');
  check(await A2.until(`return location.pathname.startsWith('/b/wolven/')&&document.body.dataset.ready==='1'`, 10000), 'removed: the tab moves to a band you are still in', await path(A2));
  check(await A2.until(`const k=await caches.keys();return !k.includes('akkoord-data-koperkapel')&&k.includes('akkoord-data-wolven')`, 8000), 'removed: that band\'s cache is wiped, the other stays', await A2.ev(`return caches.keys()`));
  check(await A2.ev(`return !Object.keys(localStorage).some(k=>k.startsWith('akkoord.songs.draft.koperkapel.'))`), 'removed: that band\'s drafts are wiped');
  check((await call(A2, 'GET', '/api/b/koperkapel/songs')).status === 404, 'removed: the band\'s API is 404 for Anna');
  check((await call(A2, 'GET', '/api/bands')).j.length === 1, 'removed: one band left, still signed in');

  // ---------- link two accounts of one person ----------
  const C = await page(), D = await page();
  await C.join(INV1B, 'Carla');
  const inv = (await call(B, 'POST', '/api/invites')).j;
  await D.go(inv.path);
  await D.type('#inbName', 'Carla'); await D.click('#inbA .pri');
  // An approval invite: Bert lets her in.
  const req = await B.until(`const r=await (await fetch('/api/requests')).json();return r.find(x=>x.name==='Carla')`);
  await call(B, 'POST', `/api/requests/${req.id}`, { approve: true });
  check(await D.until(`return location.pathname.startsWith('/b/koperkapel/')&&document.body.dataset.ready==='1'`, 10000), 'link: Carla is also in Koperkapel, as another account', await path(D));
  await C.go('/ik/account');
  await C.until(`return !!document.querySelector('[data-b=linkMake]')`);
  await C.click('[data-b=linkMake]');
  const lcode = await C.until(`return document.querySelector('#linkMsg code')?.textContent`);
  await D.go('/ik/account');
  await D.until(`return !!document.querySelector('[data-b=linkUse]')`);
  await D.click('[data-b=linkUse]');
  await D.until(`return !!document.querySelector('dialog.bandDlg input')`);
  await D.type('dialog.bandDlg input', lcode);
  await D.ev(`document.querySelector('dialog.bandDlg form').requestSubmit()`);
  check(await D.until(`return document.getElementById('linkMsg')?.textContent.includes('Gekoppeld')`), 'link: done', await D.ev(`return [document.getElementById('linkMsg')?.textContent, document.getElementById('toast')?.textContent]`));
  const cm = (await call(C, 'GET', '/api/me')).j, dm = (await call(D, 'GET', '/api/me')).j;
  check(cm.account === dm.account && dm.bands.length === 2, 'link: one account, both bands on both devices', [cm, dm]);

  // ---------- log in on another device by typing a code ----------
  await A.go('/ik/account');
  await A.until(`return !!document.querySelector('[data-b=dev]')`);
  await A.click('[data-b=dev]');
  const code = await A.until(`return document.getElementById('devCode')?.textContent`);
  check(/^[2-9A-HJKMNP-TW-Z]{4}-[2-9A-HJKMNP-TW-Z]{4}$/.test(code), 'device code: short, grouped, unambiguous', code);
  const E = await page();
  await E.go('/');
  check(await E.until(`return !document.getElementById('loginCard')?.hidden&&!!document.getElementById('loginCode')`), 'signed out: the Inloggen card is there');
  await E.type('#loginCode', code.toLowerCase().replace('-', ' '));
  await E.ev(`document.getElementById('loginForm').requestSubmit()`);
  check(await E.until(`return location.pathname.startsWith('/b/')&&document.body.dataset.ready==='1'&&(await (await fetch('/api/me')).json()).name==='Anna'`, 10000), 'code login: typed lower case with a space, signed in as Anna', await path(E));
  // Used once.
  const F = await page();
  await F.go('/');
  await F.type('#loginCode', code); await F.ev(`document.getElementById('loginForm').requestSubmit()`);
  check(await F.until(`return document.getElementById('loginMsg')?.textContent.includes('klopt niet')`), 'code login: a used code is refused', await F.ev(`return document.getElementById('loginMsg')?.textContent`));
  // Expired.
  await A.click('[data-b=dev]');
  const code2 = await A.until(`const c=document.getElementById('devCode')?.textContent;return c!==${JSON.stringify(code)}&&c`);
  sql(`UPDATE invites SET expires_at=1 WHERE member_id IS NOT NULL AND expires_at>unixepoch()`);
  await F.type('#loginCode', code2); await F.ev(`document.getElementById('loginForm').requestSubmit()`);
  await sleep(400);
  check(await F.until(`return document.getElementById('loginMsg')?.textContent.includes('verlopen')`) && !(await call(F, 'GET', '/api/me')).j?.name, 'code login: an expired code is refused');

  // ---------- the other way round: this device shows a code ----------
  const G = await page();
  await G.go('/');
  await G.ev(`document.querySelector('#loginCard [data-l=pair]').click()`);
  const shown = await G.until(`return document.getElementById('pairCode')?.textContent`);
  check(/^[2-9A-Z]{4}-[2-9A-Z]{4}$/.test(shown) && await G.ev(`return !!document.querySelector('.pairQr svg path')`), 'pairing: code and QR shown', shown);
  await A.go('/ik/account');
  await A.until(`return !!document.querySelector('[data-b=approve]')`);
  await A.click('[data-b=approve]');
  await A.until(`return !!document.querySelector('dialog.bandDlg input')`);
  await A.type('dialog.bandDlg input', shown.toLowerCase());
  await A.ev(`document.querySelector('dialog.bandDlg form').requestSubmit()`);
  await G.send('Page.bringToFront');
  check(await G.until(`return location.pathname.startsWith('/b/')&&document.body.dataset.ready==='1'&&(await (await fetch('/api/me')).json()).name==='Anna'`, 12000), 'pairing: the waiting device is signed in as Anna', await path(G));
  check((await call(G, 'GET', '/api/bands')).j.length === 1, 'pairing: with all her bands');
  // A wrong approval code.
  await A.send('Page.bringToFront');
  await A.click('[data-b=approve]');
  await A.until(`return !!document.querySelector('dialog.bandDlg input')`);
  await A.type('dialog.bandDlg input', 'K7QM-3XPA');
  await A.ev(`document.querySelector('dialog.bandDlg form').requestSubmit()`);
  check(await A.until(`return [...document.querySelectorAll('.toast,#toast')].some(t=>t.textContent.includes('klopt niet'))`), 'pairing: a wrong code is refused');

  // ---------- the rate limit (last) ----------
  const H = await page();
  await H.go('/');
  let msg = '';
  for (let i = 0; i < 18 && !msg.includes('Te veel'); i++) {
    await H.type('#loginCode', 'K7QM-3XP' + 'ABCDEFGHJKMNPQRSTWXYZ'[i]);
    await H.ev(`document.getElementById('loginForm').requestSubmit()`);
    await sleep(120);
    msg = await H.ev(`return document.getElementById('loginMsg').textContent`);
  }
  check(msg.includes('Te veel pogingen'), 'code login: guessing hits the rate limit', msg);
  // The limit holds for this IP until the minute turns: wait it out for the tests after this one.
  await sleep(60000 - Date.now() % 60000 + 1500);
} catch (e) { finish(e) }
finish();
