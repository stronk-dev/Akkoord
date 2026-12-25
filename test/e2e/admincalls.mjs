// Admin calls arrive and get answered (S86, DESIGN §6.4 *The server calls its
// admins*), the way the people involved meet them:
//   - Bas (a member, R2) reports a problem from Hulp; Anna (the admin, R19)
//     gets a notice that opens that report itself, as does Vandaag's Beheer
//     line; she answers in one line and marks it handled; Bas's bell carries
//     the answer and opens his report under Hulp → Jouw meldingen.
//   - A band on invite review makes a link and a job fails: each reaches the
//     admin's bell and opens its own place in Beheer; looking at the failed
//     jobs answers that notice.
//   - Kraaien's only lid deletes their account (R20): Beheer → Bands shows
//     *Geen lid meer* and Anna makes Dirk lid there, after confirming; the
//     band opens again and the log says who did it.
//   - The update helper's version field starts with the release the version
//     check found.
// Shots at 390 and 1440, light and dark, when E2E_SHOTS is set.
// usage: node test/e2e/admincalls.mjs <base> <Wolven setup> <Wolven direct> <Kraaien setup> <Kraaien direct> <akkoord binary> <db>   (see runner.mjs)
import { mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, INV, INV2, INV3, INV4, BIN, DB] = process.argv.slice(2);
const SHOTS = process.env.E2E_SHOTS;
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const sql = q => execFileSync('sqlite3', ['-cmd', '.timeout 5000', DB, q], { encoding: 'utf8' }).trim();
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const dialog = 'dialog.dlg[open]';
const notices = async p => (await call(p, 'GET', '/api/notices')).j ?? [];
async function waitNotice(p, pred, ms = 10000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(250)) {
    const n = (await notices(p)).find(pred);
    if (n) return n;
  }
  return null;
}
async function shots(p, name, focus) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const [w, h] of [[390, 844], [1440, 900]]) for (const dark of [false, true]) {
    await p.size(w, h);
    await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
    await sleep(300);
    if (focus) await p.ev(`document.querySelector(${JSON.stringify(focus)})?.scrollIntoView({block:'start'})`);
    await sleep(150);
    await p.shot(`${SHOTS}/s86-${name}-${w}-${dark ? 'dark' : 'light'}.png`);
  }
  await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await p.size(390, 844);
}
async function openBellItem(p, text) {
  await p.go('/liedjes');
  await p.until(`return !document.getElementById('noticeBtn')?.hidden`);
  await p.click('#noticeBtn');
  const sel = `[...document.querySelectorAll('#insp .ntl [data-n]')].find(b=>b.textContent.includes(${JSON.stringify(text)}))`;
  const ok = await p.until(`return !!${sel}`);
  if (ok) await p.ev(`${sel}.click()`);
  return ok;
}

try {
  const A = await newPage(BASE), B = await newPage(BASE), C = await newPage(BASE), D = await newPage(BASE);
  await A.join(INV, 'Anna');
  await B.join(INV2, 'Bas');
  await C.join(INV3, 'Cor');
  await D.join(INV4, 'Dirk');
  const acct = name => sql(`SELECT a.id FROM accounts a JOIN members m ON m.account_id=a.id WHERE m.display_name='${name}' LIMIT 1`);
  cli('grant', '-account', acct('Anna'));
  await A.size(390, 844); await B.size(390, 844);

  // ---- Bas reports a problem from Hulp ----
  await B.go('/hulp');
  await B.until(`return !!document.querySelector('[data-hulp=problem]')`);
  await B.click('[data-hulp=problem]');
  await B.until(`return !!document.getElementById('probNote')`);
  await B.type('#probNote', 'De knop Opslaan doet niets op mijn telefoon');
  await B.click('#probSend');
  const probID = await (async () => { for (let i = 0; i < 40; i++) { const v = sql('SELECT max(id) FROM problem_reports'); if (v) return v; await sleep(250) } return '' })();
  check(!!probID, 'Bas sends a problem report from Hulp', probID);

  // ---- the admin is told, and the notice opens that report ----
  const pn = await waitNotice(A, n => n.kind === 'scene-server' && n.what === 'problems' && !n.read);
  check(pn?.alert?.kind === 'beheer' && pn.alert.path === `/beheer?tab=bewaken&view=problemen&category=open&focus=admProbs&item=${probID}` && !/Opslaan/.test(JSON.stringify(pn.alert)),
    'admin: a problem report reaches the bell, without its words, pointing at that report', pn);
  check(await openBellItem(A, 'probleemmelding wacht'), 'admin: the bell names the waiting problem report');
  check(await A.until(`return location.search.includes('item=${probID}')&&document.getElementById('admProb-${probID}')?.classList.contains('admfocus')`, 10000),
    'admin: the notice opens that report itself, marked', await A.ev(`return location.pathname+location.search`));
  // Vandaag's Beheer line goes to the same report while it is the only thing
  // waiting. A fresh server has no backup yet (a serverpunt of its own), so
  // the backup job has just run (the operator's stamp), as on a kept server.
  writeFileSync(DB + '.stamp', '');
  let calm = false;
  for (let i = 0; i < 120 && !calm; i++) { const o = (await call(A, 'GET', '/api/admin')).j; calm = !!o && !o.attention?.no_backup && !o.attention?.stale_backup && !(o.attention?.disks || []).length && !o.attention?.failed_jobs && !(o.attention?.offline_machines || []).length; if (!calm) await sleep(500) }
  check(calm, 'setup: nothing but the report waits');
  await A.go('/vandaag');
  const line = await A.until(`const a=document.querySelector('#vToday [data-role=admin]');return a&&(a.getAttribute('href')||a.closest('a')?.getAttribute('href')||a.querySelector('a')?.getAttribute('href'))`, 10000);
  check(line === `/beheer?tab=bewaken&view=problemen&category=open&focus=admProbs&item=${probID}`, 'Vandaag: the Beheer line opens the one waiting report', line);

  // ---- Anna answers in one line and marks it handled ----
  await A.go(pn.alert.path);
  await A.until(`return !!document.querySelector('#admProb-${probID} form[data-reply] textarea')`);
  await shots(A, 'problem', `#admProb-${probID}`);
  check(await A.ev(`const f=document.querySelector('#admProb-${probID} form[data-reply]');return f.querySelector('[name=done]').checked&&/Bas/.test(f.textContent)`), 'admin: the answer form names Bas and marks the report handled by default');
  await A.type(`#admProb-${probID} form[data-reply] textarea`, 'Opgelost in de volgende versie. Dank je!');
  await A.click(`#admProb-${probID} form[data-reply] button[type=submit]`);
  check(await A.until(`const c=document.getElementById('admProb-${probID}');return c&&c.querySelector('.admquote')?.textContent.includes('Opgelost')&&/afgehandeld/.test(c.textContent)`, 10000),
    'admin: the answer shows on the report, and it is handled');
  check(sql(`SELECT count(*) FROM admin_log WHERE action='problem_reply_done' AND detail NOT LIKE '%Opgelost%' AND target NOT LIKE '%Opgelost%'`) === '1', 'the log records the answer, never its words');

  // ---- Bas's bell carries the answer and opens his report in Hulp ----
  const rn = await waitNotice(B, n => n.kind === 'scene-problem' && !n.read);
  check(rn?.excerpt?.includes('Opgelost') && rn.alert?.kind === 'talk' && !/Opgelost/.test(rn.alert.body || '') && rn.alert.path === `/hulp?melding=${probID}`,
    'reporter: the answer is in the bell; push and mail only say an answer came', rn);
  check(await openBellItem(B, 'antwoord op je probleemmelding'), 'reporter: the bell names the answer');
  check(await B.until(`const li=document.getElementById('hulpMine-${probID}');return location.pathname.endsWith('/hulp')&&li?.classList.contains('on')&&li.textContent.includes('Opgelost')&&li.textContent.includes('Afgehandeld')`, 10000),
    'reporter: the answer opens Jouw meldingen with the report, its state and the answer');
  await shots(B, 'mine', '#hulpMine');

  // ---- a held invite and a failed job reach the admin ----
  sql(`UPDATE workspaces SET invite_review=1 WHERE name='Wolven'`);
  check((await call(A, 'POST', '/api/invites')).j?.held === true, 'setup: a link of a band on invite review is held');
  const hn = await waitNotice(A, n => n.kind === 'scene-server' && n.what === 'held' && !n.read);
  check(hn?.alert?.path === '/beheer?tab=toelaten&view=uitnodigingen&focus=admHeld', 'admin: a held invite reaches the bell, pointing at the held links', hn);
  check(await openBellItem(A, 'uitnodiging wacht'), 'admin: the bell names the held invite');
  check(await A.until(`return location.search.includes('view=uitnodigingen')&&!!document.querySelector('#admHeld [data-held]')`, 10000), 'admin: the notice opens the held links');

  const ws = sql(`SELECT id FROM workspaces WHERE name='Wolven'`);
  sql(`INSERT INTO recordings(workspace_id,day,name,state,size,ext) VALUES(${ws},'2026-01-02','Take','draft',500,'wav')`);
  sql(`INSERT INTO jobs(workspace_id,recording_id,kind,spec_json,state,reason,created_at,updated_at) SELECT ${ws},max(id),'peaks','{}','failed','input',CAST(unixepoch('subsec')*1000 AS INTEGER),CAST(unixepoch('subsec')*1000 AS INTEGER) FROM recordings`);
  // The server sweeps after a kick or on its tick; the admin's own action kicks it now.
  await call(A, 'GET', '/api/admin');
  await call(A, 'PUT', '/api/admin/pauses/invites', { on: false, message: '' });
  const jn = await waitNotice(A, n => n.kind === 'scene-server' && n.what === 'jobs' && !n.read, 15000);
  check(jn?.alert?.path === '/beheer?tab=bewaken&view=taken&jobs=failed&focus=admRuns', 'admin: a failed job reaches the bell, pointing at the failed jobs', jn);
  check(await openBellItem(A, 'verwerking is mislukt'), 'admin: the bell names the failed job');
  check(await A.until(`return location.search.includes('jobs=failed')&&!!document.querySelector('#admJobs [data-view=failed][aria-current], #admJobs')`, 10000), 'admin: the notice opens the failed jobs');
  check(!!await (async () => { for (let i = 0; i < 40; i++) { if (!(await notices(A)).some(n => n.kind === 'scene-server' && n.what === 'jobs' && !n.read)) return true; await sleep(250) } return false })(),
    'admin: looking at the failed jobs answers the notice');

  // ---- Kraaien's only lid leaves: Lid aanwijzen in Beheer ----
  const kr = sql(`SELECT id FROM workspaces WHERE name='Kraaien'`);
  const dirk = sql(`SELECT id FROM members WHERE display_name='Dirk' AND workspace_id=${kr}`);
  sql(`UPDATE members SET tier='invaller' WHERE id=${dirk}`);
  const del = await call(C, 'POST', '/api/account/delete', { confirm: 'verwijderen', orphan_ok: true });
  check(del.status === 200 && sql(`SELECT status FROM workspaces WHERE id=${kr}`) === 'readonly', 'setup: Cor deletes their account; Kraaien goes read-only', del);
  await A.go(`/beheer?tab=bands&band=${kr}`);
  check(await A.until(`return !!document.querySelector('#admNoLid #admAppoint select')`, 10000) && await A.ev(`return [...document.querySelectorAll('#admAppoint option')].some(o=>o.textContent.includes('Dirk'))`),
    'admin: Beheer → Bands says the band has no lid and offers Dirk');
  await shots(A, 'nolid', '#admNoLid');
  await A.ev(`const s=document.querySelector('#admAppoint select');s.value=[...s.options].find(o=>o.textContent.includes('Dirk')).value`);
  await A.click('#admAppoint button[type=submit]');
  check(await A.until(`return document.querySelector('${dialog}')?.textContent.includes('Dirk')`), 'admin: Lid aanwijzen asks to confirm, naming Dirk and the band');
  await A.click(`${dialog} .pri`);
  check(await A.until(`return !document.getElementById('admNoLid')`, 10000) && sql(`SELECT tier FROM members WHERE id=${dirk}`) === 'lid' && sql(`SELECT status FROM workspaces WHERE id=${kr}`) === 'active',
    'admin: Dirk is lid, Kraaien is open again and the card is gone');
  check(sql(`SELECT count(*) FROM admin_log WHERE action='band_lid_appointed' AND target LIKE 'Kraaien%' AND detail LIKE 'Dirk%'`) === '1', 'the log records who made whom lid of which band');
  // Dirk is told in his bell (band leader's decision, 23 Dec 2026) and it opens Band.
  const ln = await waitNotice(D, n => n.kind === 'lid' && !n.read);
  check(ln?.home === 'Kraaien' && ln.alert?.kind === 'requests' && ln.alert.body === 'Je bent nu lid van Kraaien' && /\/band$/.test(ln.alert.path || ''),
    'Dirk: the bell says he is lid of Kraaien now; push and mail follow his own choices under Aanvragen', ln);
  await D.go('/liedjes');
  await D.until(`return !document.getElementById('noticeBtn')?.hidden`);
  await D.click('#noticeBtn');
  check(await D.until(`return [...document.querySelectorAll('#insp .ntl [data-n]')].some(b=>b.textContent.includes('Je bent nu lid van Kraaien'))`), 'Dirk: the bell names the band');
  await shots(D, 'bell');
  if (!await D.until(`return !!document.querySelector('#insp .ntl [data-n]')`, 2000)) await D.click('#noticeBtn');
  await D.ev(`[...document.querySelectorAll('#insp .ntl [data-n]')].find(b=>b.textContent.includes('Je bent nu lid van Kraaien'))?.click()`);
  check(await D.until(`return location.pathname.endsWith('/band')`, 10000), 'Dirk: the notice opens Band', await D.ev('return location.pathname'));
  await D.go('/band/leden');
  check(await D.until(`return !!document.querySelector('[data-b=inv]')`, 10000), 'Dirk can run the band again (invite)');

  // ---- the update helper's field starts with the found release ----
  cli('set', 'version_check', 'on');
  await call(A, 'POST', '/api/admin/version-check', {});
  sql(`INSERT INTO server_settings(key,value) VALUES('installation_update_helper',json_object('step','idle','running','v2031.01.01','problem','','tag','','compose','','Seen',unixepoch())) ON CONFLICT(key) DO UPDATE SET value=excluded.value`);
  execFileSync(BIN, ['admin', 'update', 'designate', '-data', DB], { input: JSON.stringify({ account: Number(acct('Anna')) }), encoding: 'utf8' });
  await A.go('/beheer?tab=bewaken&view=status');
  await A.until(`return !!document.querySelector('#admUpdates:not([hidden]) summary')`, 15000);
  if (!await A.ev(`return !!document.querySelector('#admUpdates details[open]')`)) await A.click('#admUpdates summary');
  const field = await A.until(`return document.querySelector('#admUpdates form[data-request] [name=version]')?.value`, 10000);
  check(field === 'v2099.01.01', 'update: the version field starts with the release the version check found', field);
  await shots(A, 'update', '#admUpdates');

  // ---- a module failing in the background calls once (W94, OPR-5, OPR-6) ----
  // Frameworks refused its token three times; the stored token does not open
  // under this server's provider.key either (a stand-in for a lost key).
  sql(`UPDATE fw_connector SET enabled=1, endpoint='https://fw.example/graphql', secret=x'01', failures=3, issue='auth' WHERE id=1`);
  await A.go('/beheer');
  check(await A.until(`const a=document.querySelector('#admAttention [data-attn=frameworks]');return !!a&&a.textContent.includes('Frameworks werkt niet')&&a.getAttribute('href').includes('focus=admFWBox')`, 15000),
    'Overzicht: Frameworks werkt niet, leading to its card', await A.ev(`return document.querySelector('#admAttention')?.textContent`));
  check(await A.ev(`const a=document.querySelector('#admAttention [data-attn=provider_key]');return !!a&&a.textContent.includes('provider.key')`), 'Overzicht: provider.key is nieuw');
  await shots(A, 'w94-modules', '#admAttention');
  // An admin change wakes the operator sweep (the poller does the same when
  // Frameworks fails a third time); the same access mode changes nothing.
  const kick = () => call(A, 'PUT', '/api/admin/access', { mode: sql(`SELECT value FROM server_settings WHERE key='access'`) === 'allowlist' ? 'allowlist' : 'open' });
  await kick();
  const fwN = await waitNotice(A, n => n.kind === 'scene-server' && n.what === 'frameworks' && !n.read, 15000);
  check(fwN?.alert?.body?.includes('Frameworks werkt niet') && fwN.alert.path.includes('admFWBox'), 'the bell: Frameworks werkt niet, opening its card', fwN);
  await kick();
  await sleep(1500);
  check((await notices(A)).filter(n => n.kind === 'scene-server' && n.what === 'frameworks').length === 1, 'still failing: no second notice');
  await A.go('/beheer?tab=inrichten&view=spotify&focus=admSpotify');
  check(await A.until(`const k=document.querySelector('[data-spa-key-lost]');return !!k&&k.textContent.includes('Frameworks')&&k.textContent.includes('restore-keys')`, 15000),
    'the Spotify card says provider.key is new, what it no longer opens and how to put it back', await A.ev(`return document.querySelector('#admSpotify')?.textContent`));
  await shots(A, 'w94-provider-key', '[data-spa-key-lost]');
  sql(`UPDATE fw_connector SET enabled=0, failures=0, issue='', secret=NULL WHERE id=1`);
  await kick();
  check(await A.until(`const n=await (await fetch('/api/notices')).json();return !n.some(x=>x.kind==='scene-server'&&(x.what==='frameworks'||x.what==='provider_key')&&!x.read)`, 15000), 'Frameworks off: both notices read as done');
} catch (e) {
  check(false, 'admincalls crashed: ' + (e?.stack || e));
}
finish();
