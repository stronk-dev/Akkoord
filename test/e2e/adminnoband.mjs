// Browser test of a server admin in no band (DESIGN §6.4): an operator who
// plays in no band on the server, or whose last band ended, still runs it.
//   - Olaf stops following his only band and is made admin with the CLI.
//   - Vandaag (the no-band start page) has the Beheer lock in the top bar at
//     390 and 1440, and a Beheer row that says a band request waits.
//   - One tap opens Beheer; the attention line opens the request; Goedkeuren
//     approves it (the start code is ready for the founder).
//   - /beheer loads directly; the band routes still refuse him (403), and a
//     band page in the app falls back to Vandaag.
//   - Pleinen: with a band on the server, the form picks that band.
// usage: node test/e2e/adminnoband.mjs <baseURL> <invite> <direct1> <akkoord binary> <db>   (see runner.mjs)
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { page as newPage, check, finish } from './cdp.mjs';
const [BASE, INV, D1, BIN, DB] = process.argv.slice(2);
const page = () => newPage(BASE);
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const sql = q => execFileSync('sqlite3', ['-cmd', '.timeout 5000', DB, q], { encoding: 'utf8' }).trim();
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const status = (p, url) => p.ev(`return (await fetch(${JSON.stringify(url)})).status`);
const path = `return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')`;
const SHOTS = process.env.E2E_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const shot = async (p, name) => { if (SHOTS) await p.shot(`${SHOTS}/adminnoband-${name}.png`) };
const fits = (p, w) => p.ev(`return document.documentElement.scrollWidth<=${w}`);

try {
  const A = await page(), O = await page();
  await A.join(INV, 'Anna');
  await O.join(D1, 'Olaf');

  // ---- setup: Olaf stops following his only band, then the CLI makes him admin ----
  const oid = (await call(O, 'GET', '/api/me')).j.id;
  const oacct = (await call(O, 'GET', '/api/me')).j.account;
  // Both role changes reload an open band workspace. Keep this session on
  // a same-origin page without a live subscription until leaving completes.
  await O.send('Page.navigate', {url:BASE+'/healthz'});
  if(!await O.until("return location.pathname==='/healthz' && document.readyState==='complete'"))throw Error('setup navigation');
  check((await call(A, 'PUT', `/api/members/${oid}/tier`, { tier: 'aanhang' })).status < 300, 'setup: Olaf is aanhang');
  check((await call(O, 'POST', '/api/band/leave')).status === 200, 'setup: left the last band');
  await O.go('/');
  check((await call(O, 'GET', '/api/me')).j?.tier === 'geen', 'setup: Olaf follows no band any more');
  cli('grant', '-account', String(oacct));
  // A founder's band request waits (the request form itself is admin.mjs's).
  sql(`INSERT INTO band_requests(status_hash, name, band_name, note, created_at, expires_at) VALUES (randomblob(16), 'Lotte', 'De Nieuwe', 'Ik speel bas en wil een band beginnen.', unixepoch(), unixepoch()+14*86400)`);

  const me = (await call(O, 'GET', '/api/me')).j;
  check(me?.tier === 'geen' && me?.admin === true, 'Olaf: in no band and admin', me);

  // ---- the API: admin routes answer, band routes refuse ----
  for (const p of ['/api/admin', '/api/admin/requests', '/api/admin/bands', '/api/admin/accounts', '/api/admin/pleinen'])
    check(await status(O, p) === 200, `no band: ${p} answers`);
  for (const p of ['/api/songs', '/api/members', '/api/setlists', '/api/b/wolven/songs'])
    check(await status(O, p) === 403, `no band: band route ${p} still refuses (403)`);
  check(await status(O, '/beheer') === 200, 'no band: /beheer is served');

  // ---- Vandaag → Beheer in one tap, at 390 and 1440 ----
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await O.size(w, h);
    await O.go('/');
    check(await O.until(`return document.getElementById('vToday')?.classList.contains('active')`), `${w}: in no band, / opens Vandaag`, await O.ev(path));
    const lock = await O.until(`const b=document.getElementById('admBtn');if(!b||b.hidden)return null;const r=b.getBoundingClientRect();return r.width>0&&r.top>=0&&r.bottom<=innerHeight&&r.right<=innerWidth&&{w:r.width,h:r.height}`, 10000);
    check(!!lock && lock.w >= (w < 700 ? 44 : 22), `${w}: the Beheer lock is in the top bar, on screen`, lock);
    check(await O.until(`return /1 bandaanvraag/.test(document.querySelector('#wBeheer [data-role=admin]')?.textContent||'')`, 10000), `${w}: Vandaag's Beheer row says the band request waits`,
      await O.ev(`return document.getElementById('wBeheer')?.textContent||document.querySelector('#vToday')?.textContent.slice(0,300)`));
    await shot(O, `vandaag-${w}`);
    await O.click('#admBtn');
    check(await O.until(`return document.getElementById('vAdmin').classList.contains('active')&&document.getElementById('admH')?.textContent.includes('Beheer')`, 10000), `${w}: one tap on the lock opens Beheer`, await O.ev(path));
    check(await O.ev(path) === '/beheer', `${w}: the URL is /beheer`, await O.ev(path));
    check(await O.until(`return !!document.querySelector('#admAttention [data-attn=requests]')`, 10000), `${w}: Beheer's attention line names the band request`);
    check(await fits(O, w), `${w}: Beheer fits the width`);
    await shot(O, `beheer-${w}`);
  }

  // ---- handling the request: attention line → the request → Goedkeuren ----
  await O.click('#admAttention [data-attn=requests]');
  const req = await O.until(`const c=document.querySelector('#admReqs [data-req]');return c&&c.textContent`, 10000);
  check(req && req.includes('De Nieuwe') && req.includes('Ik speel bas'), 'the request opens with its note', req);
  await O.ev(`document.querySelector('#admReqs [data-approve]').click()`);
  check(await O.until(`return !document.querySelector('#admReqs [data-approve]')`, 10000), 'Goedkeuren: the request is handled');
  check(sql(`SELECT state FROM band_requests WHERE band_name='De Nieuwe'`) === 'approved', 'the request is approved in the database', sql(`SELECT state FROM band_requests`));
  check(/Olaf/.test(sql(`SELECT group_concat(actor_name) FROM admin_log WHERE action LIKE '%request%'`)), 'the decision is logged under Olaf\'s name', sql(`SELECT group_concat(actor_name || ':' || action) FROM admin_log`));

  // ---- a hard load of /beheer, and a band page falls back ----
  await O.go('/beheer');
  check(await O.until(`return document.getElementById('vAdmin').classList.contains('active')&&!!document.getElementById('admH')`, 10000), '/beheer loads directly in no band');
  await O.go('/liedjes');
  check(await O.until(`return document.getElementById('vToday')?.classList.contains('active')`), 'a band page (Liedjes) falls back to Vandaag', await O.ev(path));

  // ---- Pleinen: the form picks an individual moderator ----
  await O.go('/beheer?tab=moderatie&view=pleinen');
  check(await O.until(`const s=document.querySelector('#admPlein [name=owner]');return s&&s.selectedOptions[0]?.textContent==='Anna · Wolven'`, 10000), 'Pleinen: the moderator picker names the musician and band', await O.ev(`return document.getElementById('admPlein')?.textContent.slice(0,200)`));
} catch (e) {
  check(false, 'exception: ' + (e?.stack || e));
}
await finish();
