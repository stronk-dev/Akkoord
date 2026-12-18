// Browser test of long-unused accounts in Beheer (DESIGN §6.4, Lang niet
// gebruikt):
//   - Sanne and Piet were last seen three years ago; Piet signed in with a
//     passkey today. Anna (admin) opens Mensen → Accounts → Lang niet
//     gebruikt: only Sanne is listed, with her last use and the band where
//     she is the last lid.
//   - The threshold is a setting there; at 48 months Sanne drops off the
//     list, and the privacy page names the number.
//   - Anna deletes Sanne with the typed word: Sanne is signed out, her song
//     keeps her name, her own band turns read-only and the Logboek says why.
// Phone (390) and desktop (1440) layouts of the list and the dialog.
// usage: node test/e2e/inactive.mjs <baseURL> <invite> <direct1> <direct2> <akkoord binary> <db>   (see runner.mjs)
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, INV, D1, D2, BIN, DB] = process.argv.slice(2);
const page = () => newPage(BASE);
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const sql = q => execFileSync('sqlite3', ['-cmd', '.timeout 5000', DB, q], { encoding: 'utf8' }).trim();
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const SHOTS = process.env.E2E_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const shot = async (p, name) => { if (SHOTS) { await sleep(250); await p.shot(`${SHOTS}/inactive-${name}.png`) } };
const fits = (p, w) => p.ev(`return document.documentElement.scrollWidth<=${w}`);
const card = name => `[...document.querySelectorAll('#admAccts [data-acct]')].find(c=>c.querySelector('h3')?.textContent.includes(${JSON.stringify(name)}))`;
const listed = p => p.ev(`return [...document.querySelectorAll('#admAccts [data-acct] h3')].map(h=>h.textContent.trim().split(/\\s/)[0]).sort().join(',')`);

try {
  const A = await page(), S = await page(), P = await page();
  await A.join(INV, 'Anna');
  await S.join(D1, 'Sanne');
  await P.join(D2, 'Piet');
  const me = async p => (await call(p, 'GET', '/api/me')).j;
  const anna = await me(A), sanne = await me(S), piet = await me(P);
  const song = (await call(S, 'POST', '/api/songs', { body: 'Title: Havenlicht\nKey: C\n\n[Couplet]\nC        G\nla la la la\n' })).j.id;
  // Sanne also started a band of her own, where she is the only lid.
  check((await call(S, 'POST', '/api/bands', { name: 'Stilte' })).status < 300, 'Sanne starts her own band');
  await S.go('/privacy'); // a page with no script: her device stays quiet from here
  await P.go('/privacy');
  cli('grant', '-account', String(anna.account));

  // Three years ago, for both (devices and what they wrote); Piet used a passkey today.
  const old = Math.floor(Date.now() / 1000) - 3 * 365 * 86400;
  for (const acct of [sanne.account, piet.account]) {
    sql(`UPDATE sessions SET created_at=${old}, last_seen_at=${old}, seen=NULL WHERE account_id=${acct}; UPDATE accounts SET created_at=${old} WHERE id=${acct}; `
      + `UPDATE revisions SET created_at=${old} WHERE author_id IN (SELECT id FROM members WHERE account_id=${acct}); `
      + `UPDATE messages SET created_at=${old}000 WHERE author_id IN (SELECT id FROM members WHERE account_id=${acct}); `
      + `UPDATE recordings SET created_at=${old} WHERE uploaded_by IN (SELECT id FROM members WHERE account_id=${acct})`);
  }
  sql(`INSERT INTO passkeys(account_id,cred_id,public_key,user_handle,alg,created_at,last_used_at) VALUES(${piet.account},x'0102',x'02',x'03',-7,${old},unixepoch())`);

  for (const w of [1440, 390]) {
    await A.size(w, w === 390 ? 844 : 900);
    await A.go('/beheer?tab=mensen&view=accounts&category=inactive');
    check(await A.until(`return !!document.getElementById('admIdle')&&!!document.querySelector('#admAccts')`, 15000), `${w}: Lang niet gebruikt explains the rule`);
    check(await A.ev(`const t=document.getElementById('admIdle').textContent;return t.includes('24 maanden')&&t.includes('verdwijnt niets vanzelf')&&t.includes('privacytekst')`), `${w}: 24 months, nothing automatic, the privacy text`);
    check(await listed(A) === 'Sanne', `${w}: only Sanne is listed`, await listed(A));
    check(await A.ev(`const c=${card('Sanne')};return c.querySelector('[data-last-active]')?.textContent.includes('laatst gebruikt')&&c.querySelector('[data-last-lid]')?.textContent.includes('Stilte')&&!!c.querySelector('[data-idle]')`), `${w}: her last use, the band she is last lid of, Verwijderen`);
    check(await fits(A, w), `${w}: the list fits`);
    await shot(A, `list-${w}`);
  }

  // ---- the threshold is a setting, and the privacy text follows it ----
  await A.size(1440, 900);
  await A.type('#admIdleForm [name=months]', '48');
  await A.ev(`document.querySelector('#admIdleForm button').click()`);
  check(await A.until(`return document.getElementById('admIdle')?.textContent.includes('48 maanden')`, 8000), 'set to 48 months');
  check(await A.until(`return !document.querySelector('#admAccts [data-acct]')`), 'at 48 months nobody is listed');
  const privacy = await A.ev(`return (await fetch('/privacy')).text()`);
  check(privacy.includes('48 maanden niet gebruikt') && !privacy.includes('{{'), 'the privacy page names 48 months');
  await A.type('#admIdleForm [name=months]', '24');
  await A.ev(`document.querySelector('#admIdleForm button').click()`);
  check(await A.until(`return !!document.querySelector('#admAccts [data-acct]')`, 8000), 'back at 24: Sanne is listed again');

  // ---- the server refuses an account used recently ----
  check((await call(A, 'POST', `/api/admin/accounts/${piet.account}/delete-inactive`, { confirm: 'verwijderen' })).status === 409, 'Piet was used today: refused');

  // ---- delete Sanne ----
  for (const w of [390, 1440]) {
    await A.size(w, w === 390 ? 844 : 900);
    await A.go('/beheer?tab=mensen&view=accounts&category=inactive');
    await A.until(`return !!(${card('Sanne')})`, 10000);
    await A.ev(`${card('Sanne')}.querySelector('[data-idle]').click()`);
    check(await A.until(`return !!document.querySelector('dialog.dlg[open] input[name=v]')`), `${w}: the dialog asks for the word`);
    check(await A.ev(`const d=document.querySelector('dialog.dlg[open]');return d.textContent.includes('Stilte')&&d.textContent.includes('alleen-lezen')&&d.getBoundingClientRect().width<=${w}`), `${w}: it names the band that turns read-only and fits`);
    await shot(A, `dialog-${w}`);
    if (w === 390) await A.ev(`document.querySelector('dialog.dlg[open] [type=button]').click()`);
  }
  await A.type('dialog.dlg[open] input[name=v]', 'verwijderen');
  await A.ev(`document.querySelector('dialog.dlg[open] .pri').click()`);
  check(await A.until(`return document.getElementById('toast')?.textContent.includes('logboek')`), 'deleted');
  check(await A.until(`return !document.querySelector('#admAccts [data-acct]')`, 8000), 'the list is empty');
  await S.go('/'); await P.go('/'); // back from the script-free privacy page (its CSP allows no fetch)
  check(await S.ev(`return (await fetch('/api/me')).status`) === 401, 'Sanne is signed out');
  check(await P.ev(`return (await fetch('/api/me')).status`) === 200, 'Piet is untouched');
  const kept = await call(A, 'GET', `/api/songs/${song}/revisions`);
  check(kept.j?.[0]?.author === 'Sanne', 'her song keeps her name', kept.j);
  check(sql(`SELECT status FROM workspaces WHERE name='Stilte'`) === 'readonly', 'her own band is read-only');
  await A.go('/beheer?tab=logboek');
  check(await A.until(`return document.getElementById('admLog')?.textContent.includes('lang niet gebruikt')`, 10000), 'Logboek: deleted as long unused');
} catch (e) {
  finish(e);
  process.exit(1);
}
finish();
