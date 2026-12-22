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
//   - Stil geworden (DESIGN §10.2f): Sanne showed no sign of life in Wolven for
//     six weeks; Piet answered a date by mail. Anna gets one quiet notice about
//     Sanne (no push, never to Sanne), it opens Sanne's card with Vraag hoe het
//     gaat, Invaller maken and Einddatum geven, and leaves once Sanne answers.
//     A whole-band pause tells nobody: the six weeks start when Wolven is
//     opened again. Sanne's own export names the day, never who was told.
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

  // ---- Stil geworden (DESIGN §10.2f): six weeks without a sign of life in Wolven ----
  // Sanne has not answered or opened anything in Wolven for three years. Piet neither opened it, but answered
  // a date by the link in a mail today: that counts. Anna (lid, using the band) gets one quiet notice.
  const wolven = sql(`SELECT workspace_id FROM members WHERE id=${anna.id}`);
  // The six weeks count only while the band is in use: after a whole-band pause (nobody opened Wolven for
  // three years), Anna opens it again. The clock starts from there, so a sweep tells her nothing yet.
  sql(`UPDATE members SET opened_at=${old} WHERE workspace_id=${wolven}; UPDATE workspaces SET used_at=${old}, used_since=NULL WHERE id=${wolven}`);
  await call(A, 'GET', '/api/me');
  check(Number(sql(`SELECT coalesce(used_since,0) FROM workspaces WHERE id=${wolven}`)) > old, 'Anna opening Wolven after the pause starts the clock again');
  await sleep(65000); // one minute sweep
  check(((await call(A, 'GET', '/api/notices')).j || []).every(n => n.kind !== 'stil'), 'back from a whole-band pause: no quiet notice');
  sql(`UPDATE workspaces SET used_since=${old} WHERE id=${wolven}`); // the band has been in use all along
  sql(`UPDATE members SET opened_at=${old}, created_at=${old} WHERE workspace_id=${wolven} AND id IN (${sanne.id},${piet.id});
    INSERT INTO availability(workspace_id, member_id, day, part, answer, updated_at, confirmed_at) VALUES (${wolven}, ${piet.id}, date('now','+9 days'), 'avond', 'kan', unixepoch(), unixepoch())`);
  const quiet = async p => ((await call(p, 'GET', '/api/notices')).j || []).filter(n => n.kind === 'stil');
  check(await A.until(`const r=await fetch('/api/notices');return (await r.json()).some(n=>n.kind==='stil')`, 75000), 'the sweep tells Anna within a minute');
  let qn = await quiet(A);
  const since = new Date(old * 1000);
  const sinceDay = `${since.getFullYear()}-${String(since.getMonth() + 1).padStart(2, '0')}-${String(since.getDate()).padStart(2, '0')}`;
  check(qn.length === 1 && qn[0].subject === 'Sanne' && qn[0].subject_id === sanne.id && qn[0].day === sinceDay && !qn[0].alert,
    'one notice, about Sanne only (Piet answered by mail), with the day, never pushed or mailed', qn);
  check(sql(`SELECT count(*) FROM notices WHERE kind='stil' AND member_id IN (${sanne.id},${piet.id})`) === '0', 'never to the quiet member, nor to a lid who did not use the band');
  await sleep(1500);
  check((await quiet(A)).length === 1 && sql(`SELECT count(*) FROM notices WHERE kind='stil'`) === '1', 'once per quiet spell');
  for (const w of [390, 1440]) {
    await A.size(w, w === 390 ? 844 : 900);
    await A.go('/liedjes');
    await A.until(`return !!document.getElementById('noticeBtn')`);
    await A.ev(`document.getElementById('noticeBtn').click()`);
    const item = `[...document.querySelectorAll('.ntl li button')].find(b=>b.textContent.includes('Sanne is stil geworden'))`;
    check(await A.until(`return !!${item}`, 10000), `${w}: the bell says "Sanne is stil geworden"`);
    check(await A.ev(`const t=${item}.textContent;return t.includes('niets beantwoord of geopend sinds')&&t.includes('Vraag hoe het gaat')&&!/\\d+ (leden|stil)/.test(t)`), `${w}: since when, ask how it goes, no count`);
    await shot(A, `stil-bell-${w}`);
    await A.ev(`${item}.click()`);
    check(await A.until(`return location.pathname.endsWith('/band/leden')&&!!document.querySelector('#inspB [data-card="${sanne.id}"] [data-quiet]')`, 10000), `${w}: the notice opens Sanne's card with Stil geworden`);
    check(await A.ev(`const b=document.querySelector('#inspB [data-quiet]');return b.textContent.includes('Alleen de leden zien dit')&&!!b.querySelector('[data-quiet-ask]')&&b.querySelector('[data-quiet-lower]')?.textContent.includes('Invaller maken')&&!!b.querySelector('[data-quiet-until]')`), `${w}: ask, Invaller maken, Einddatum geven`);
    check(await A.ev(`return document.activeElement?.matches('[data-quiet-ask]')`), `${w}: Vraag hoe het gaat has the focus`);
    check(await A.ev(`const r=document.querySelector('#inspB [data-quiet]').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1`) && await fits(A, w), `${w}: the box fits`);
    check(await A.ev(`return !location.search.includes('stil')&&!document.querySelector('#bLeden .members')?.textContent.includes('stil')`), `${w}: the list has no mark or count`);
    await shot(A, `stil-card-${w}`);
    await A.ev(`document.getElementById('inspX')?.click()`);
  }
  // The same card opened from the list: no box.
  await A.go('/band/leden');
  await A.until(`return !!document.querySelector('#bLeden .members [data-person="${sanne.id}"]')`);
  await A.ev(`document.querySelector('#bLeden .members [data-person="${sanne.id}"]').click()`);
  check(await A.until(`return !!document.querySelector('#inspB [data-card="${sanne.id}"]')`) && await A.ev(`return !document.querySelector('#inspB [data-quiet]')`), 'the card opened from Leden has no Stil geworden box');
  await A.ev(`document.getElementById('inspX')?.click()`);
  // Lower the tier, then an end date, from the box.
  const fromBell = async () => {
    await A.go('/liedjes'); await A.until(`return !!document.getElementById('noticeBtn')`);
    await A.ev(`document.getElementById('noticeBtn').click()`);
    const item = `[...document.querySelectorAll('.ntl li button')].find(b=>b.textContent.includes('Sanne is stil geworden'))`;
    await A.until(`return !!${item}`, 10000);
    await A.ev(`${item}.click()`);
    return A.until(`return !!document.querySelector('#inspB [data-quiet]')`, 10000);
  };
  check(await fromBell(), 'back to the card from the bell');
  await A.ev(`document.querySelector('#inspB [data-quiet-lower]').click()`);
  check(await A.until(`return document.querySelector('#inspB [data-tier-seg] .on')?.dataset.tier==='invaller'`, 8000) && sql(`SELECT tier FROM members WHERE id=${sanne.id}`) === 'invaller', 'Invaller maken: Sanne is invaller');
  check(await A.ev(`return document.querySelector('#inspB [data-quiet-lower]')?.textContent.includes('Aanhang maken')`), 'the box stays, now offering Aanhang maken');
  await A.ev(`document.querySelector('#inspB [data-quiet-until]').click()`);
  check(await A.until(`return !!document.querySelector('#inspB [data-until-form] #untilDate')`, 8000), 'Einddatum geven opens the last-day form');
  await shot(A, 'stil-until-390');
  await A.ev(`document.querySelector('[data-until-cancel]').click()`);
  check((await quiet(A)).length === 1, 'an invaller still counts: the notice stays');
  // Vraag hoe het gaat: a Bericht with Sanne.
  await A.ev(`document.querySelector('#inspB [data-quiet-ask]').click()`);
  check(await A.until(`return /^(\\/b\\/[^/]+)?\\/overleg\\/\\d+/.test(location.pathname)&&!!document.querySelector('#vTalk .tkdirect, #vTalk .cvf textarea')`, 10000), 'Vraag hoe het gaat opens a Bericht with Sanne', await A.ev('return location.pathname'));
  // Sanne answers a date by the link in a mail: she is back, the notice leaves the bell by itself.
  sql(`INSERT INTO availability(workspace_id, member_id, day, part, answer, updated_at, confirmed_at) VALUES (${wolven}, ${sanne.id}, date('now','+9 days'), 'avond', 'kan', unixepoch(), unixepoch())`);
  check((await quiet(A)).length === 0, 'Sanne answered: the notice is gone');
  sql(`DELETE FROM availability WHERE member_id=${sanne.id}`);
  // Sanne's own export says a quiet notice went out about her: the day only, never who got it.
  await S.go('/');
  const bands = await S.ev(`const b=new Uint8Array(await (await fetch('/api/account/export')).arrayBuffer());const v=new DataView(b.buffer);
    let e=b.length-22;while(e>0&&v.getUint32(e,true)!==0x06054b50)e--;let p=v.getUint32(e+16,true);
    for(let i=0;i<v.getUint16(e+10,true);i++){const m=v.getUint16(p+10,true),cs=v.getUint32(p+20,true),nl=v.getUint16(p+28,true),xl=v.getUint16(p+30,true),cl=v.getUint16(p+32,true),off=v.getUint32(p+42,true);
      const name=new TextDecoder().decode(b.subarray(p+46,p+46+nl));p+=46+nl+xl+cl;if(name!=='bands.json')continue;
      const s=off+30+v.getUint16(off+26,true)+v.getUint16(off+28,true);let d=b.subarray(s,s+cs);
      if(m===8)d=new Uint8Array(await new Response(new Blob([d]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
      return JSON.parse(new TextDecoder().decode(d))}return null`);
  const today = new Date(), todayDay = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const wrow = (bands || []).find(r => r.band === 'Wolven');
  check(wrow?.quiet_notices === todayDay && !JSON.stringify(wrow).includes('Anna'), 'her export: a quiet notice went out about her today, not to whom', wrow);
  check((bands || []).filter(r => r.band !== 'Wolven').every(r => !r.quiet_notices), 'no quiet notice in her own band', bands);
  await S.go('/privacy');
  await sleep(500);
  sql(`UPDATE sessions SET last_seen_at=${old}, seen=NULL WHERE account_id=${sanne.account}; UPDATE members SET opened_at=${old} WHERE account_id=${sanne.account}`);
  sql(`UPDATE members SET tier='lid' WHERE id=${sanne.id}`);
  await A.size(1440, 900);
  await A.go('/beheer?tab=mensen&view=accounts&category=inactive');
  await A.until(`return !!document.querySelector('#admIdleForm [name=months]')&&!!document.querySelector('#admAccts [data-acct]')`, 15000);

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
