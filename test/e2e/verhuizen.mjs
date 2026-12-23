// Browser test of moving a band between two servers (V10, DESIGN §9f
// "Moving a band"): two server processes with their own database, folders,
// federation key and loopback origin; nothing passes between them but the
// files the operators carry (this script copies them, the way an admin
// would with scp or a USB stick). The command line runs every step:
//   offer → receive (verhuiscode) → accept → release (ontvangstcode) → settle.
// Member screens at 390 and 1440, light and dark:
//   - old, fenced: the read-only bar says a move is under way; a save is
//     refused with 403 readonly move and the draft stays on the device;
//     a chat message is refused too and Algemeen offers no composer (S47);
//   - new, received: the claimed member reads, the bar says the move is
//     nearly done; a save is refused;
//   - new, accepted: the bar says it waits for the old server;
//   - old, moved: the Verhuisd page names the new server, links there and
//     lists the draft still on this device (with Kopiëren);
//   - new, home: no bar, saving works;
//   - an old stage plan link on the old server: the calm moved page that
//     never names the new server; an old invite answers 410.
// The seat claim (V12) is stood in for by binding the account with sqlite3.
// usage: node test/e2e/verhuizen.mjs <base> <invite> <akkoord binary> <db> <addr>   (see runner.mjs)
import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { page, check, finish, sleep } from './cdp.mjs';

const [BASE, INV, BIN, DB, ADDR] = process.argv.slice(2);
const SHOTS = process.env.E2E_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const [host, port] = ADDR.split(':');
const NEWPORT = +port + 13, NEW = `http://${host}:${NEWPORT}`;
const root = dirname(DB), newDir = join(root, 'nieuw'), NEWDB = join(newDir, 'db');
const outA = join(root, 'oud-admin'), outB = join(root, 'nieuw-admin');
for (const d of [newDir, outA, outB]) mkdirSync(d, { recursive: true });

const sql = (db, q) => execFileSync('sqlite3', [db, q], { encoding: 'utf8' }).trim();
// One step of `akkoord move-band`; its JSON report.
const move = (cmd, db, args, origin) => {
  let out;
  try { out = execFileSync(BIN, ['move-band', cmd, '-data', db, ...(origin ? ['-public-url', origin] : []), ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) }
  catch (e) { out = String(e.stdout || '') ; console.log(String(e.stderr || '').slice(0, 400)) }
  try { return JSON.parse(out) } catch { return { status: 'unparsed', raw: out.slice(0, 300) } }
};
const carry = (from, to, ...names) => { for (const n of names) copyFileSync(join(from, n), join(to, n)) };
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const bar = p => p.ev(`const b=document.getElementById('bandPausedBar');return b&&!b.hidden?b.textContent.trim():''`);
// Four shots of one screen: 390 and 1440, light and dark.
async function shots(p, name, path) {
  if (!SHOTS) return;
  for (const theme of ['light', 'dark']) for (const [w, h] of [[390, 844], [1440, 900]]) {
    await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
    await p.size(w, h);
    if (path) await p.go(path); else await sleep(300);
    await sleep(400);
    await p.shot(`${SHOTS}/verhuizen-${name}-${w}-${theme}.png`);
  }
  await p.send('Emulation.setEmulatedMedia', { features: [] });
  await p.size(1440, 900);
}

let newServer;
try {
  // ---------- the old server: Ruben's band with a song ----------
  const A = await page(BASE);
  await A.join(INV, 'Ruben');
  const slug = await A.ev(`return (await (await fetch('/api/me')).json()).workspace.slug`);
  const song = (await call(A, 'POST', `/api/b/${slug}/songs`, { body: 'Title: Lantaarnlicht\n\n[Couplet]\nC G\nla la la\n' })).j;
  check(song?.id, 'setup: Ruben has a band with a song', song);
  const ws = sql(DB, `SELECT id FROM workspaces WHERE slug='${slug}'`);
  // An old stage plan link and an old invite, made before the move.
  const plot = 'oud-podiumplan-token-1234567890';
  sql(DB, `INSERT INTO stage_plot_links(token_hash, ref, workspace_id) VALUES (X'${createHash('sha256').update(plot).digest('hex')}', 'plot1', ${ws})`);
  const invite = execFileSync(BIN, ['invite', '-direct', '-workspace-id', ws, '-base-url', BASE, '-data', DB], { encoding: 'utf8' }).trim().split('/i/').pop(); // {band}/{code}

  // ---------- the new server: its own process, database, folders and origin ----------
  newServer = spawn(BIN, ['-addr', `${host}:${NEWPORT}`, '-data', NEWDB, '-public-url', NEW], { detached: true, stdio: 'ignore' });
  let up = false;
  for (let i = 0; i < 100 && !up; i++) { try { up = (await fetch(`${NEW}/healthz`)).ok } catch { await sleep(100) } }
  check(up, 'the new server runs on its own port', NEW);

  // ---------- offer: the old server fences the band ----------
  const off = move('offer', DB, ['-workspace-id', ws, '-target', NEW, '-out', outA], BASE);
  check(off.status === 'done' && off.code && off.code_kind === 'verhuiscode' && off.state === 'fenced', 'offer: fenced, the verhuiscode shown once', { ...off, code: off.code ? '(shown)' : '' });
  carry(outA, outB, 'bundle.zip', 'verhuisbrief.json');
  check(!readFileSync(join(outA, 'verhuisbrief.json'), 'utf8').includes('la la la'), 'the verhuisbrief carries digests, no song text');

  await A.go(`/b/${slug}/liedjes/${song.id}`);
  let b = await A.until(`const b=document.getElementById('bandPausedBar');return b&&!b.hidden?b.textContent.trim():''`, 8000);
  check(/Verhuizing bezig/.test(b), 'old, fenced: the bar says a move is under way', b);
  check(await A.until(`const e=document.getElementById('pEdit');return !!document.querySelector('html[data-band-ro]')&&(!e||!e.getClientRects().length)`, 4000), 'old, fenced: the read-only gate offers no Bewerken (S38, reason move)');
  const doc = (await call(A, 'GET', `/api/b/${slug}/songs/${song.id}`)).j;
  const refused = await call(A, 'PUT', `/api/b/${slug}/songs/${song.id}`, { body: 'Title: Lantaarnlicht\n\n[Couplet]\nC G\nmijn versie van de trein\n', base: doc.rev });
  check(refused.status === 403 && refused.j?.reason === 'move' && refused.j?.readonly, 'old, fenced: a save is 403 readonly move', refused);
  // The edit stays on this device, as the editor keeps it.
  const owner = await A.ev(`const m=await (await fetch('/api/me')).json();return m.workspace.id+'.'+m.id`);
  await A.ev(`localStorage.setItem('akkoord.songs.draft.${slug}.${owner}.${song.id}',JSON.stringify({body:'Title: Lantaarnlicht\\n\\n[Couplet]\\nC G\\nmijn versie van de trein\\n',base:${doc.rev},t:Date.now()}))`);
  await shots(A, 'oud-hek', `/b/${slug}/liedjes/${song.id}`);
  // S47 (leader, 23 Dec): a read-only band keeps talking, but not while it moves: a message there would be lost.
  const alg = (await call(A, 'GET', `/api/b/${slug}/convs`)).j?.find(c => c.title === 'Algemeen')?.id;
  const said = await call(A, 'POST', `/api/b/${slug}/convs/${alg}/messages`, { text: 'nog even hier' });
  check(alg && said.status === 403 && said.j?.reason === 'move', 'old, fenced: a chat message is 403 readonly move', said);
  await A.go(`/b/${slug}/overleg/${alg}`);
  await A.until(`return !!document.querySelector('#tConv .cvlist, #tConv [data-c], #tConv .cvempty')||document.body.textContent.includes('Algemeen')`, 8000);
  await sleep(600);
  check(!(await A.ev(`const f=document.querySelector('#tConv .cvf');return !!f&&f.getClientRects().length>0`)), 'old, fenced: Algemeen offers no composer (the band is moving)');
  check(!(await A.ev(`return [...document.querySelectorAll('[data-help]')].some(b=>b.getClientRects().length&&/eerste bericht/.test(b.textContent))`)), 'old, fenced: no "Schrijf het eerste bericht" either');
  await shots(A, 'oud-overleg', `/b/${slug}/overleg/${alg}`);

  // ---------- receive with the verhuiscode on the new server ----------
  const bad = move('receive', NEWDB, ['-offer', join(outB, 'verhuisbrief.json'), '-code', 'AAAA-BBBB-CCCC-DDDD-EEEE-FFFF', join(outB, 'bundle.zip')], NEW);
  check(bad.status !== 'done' && sql(NEWDB, `SELECT count(*) FROM band_moves`) === '0', 'receive: a wrong code is refused and changes nothing', bad.error);
  const rec = move('receive', NEWDB, ['-offer', join(outB, 'verhuisbrief.json'), '-code', off.code, join(outB, 'bundle.zip')], NEW);
  check(rec.status === 'done' && rec.state === 'received' && rec.workspace > 0, 'receive: a hidden, read-only band', rec);
  const tslug = sql(NEWDB, `SELECT slug FROM workspaces WHERE id=${rec.workspace}`);

  // Ruben's account on the new server, bound to his seat (V12's claim, stood in).
  const elders = execFileSync(BIN, ['invite', '-new-workspace', 'Elders', '-data', NEWDB, '-base-url', NEW], { encoding: 'utf8' }).trim();
  const B = await page(NEW);
  await B.join(elders, 'Ruben');
  const acct = sql(NEWDB, `SELECT account_id FROM members WHERE display_name='Ruben' AND workspace_id=(SELECT id FROM workspaces WHERE name='Elders')`);
  sql(NEWDB, `UPDATE members SET account_id=${acct} WHERE workspace_id=${rec.workspace} AND display_name='Ruben'`);
  const tsong = sql(NEWDB, `SELECT id FROM songs WHERE workspace_id=${rec.workspace} AND title='Lantaarnlicht' AND version_of IS NULL`);
  await B.go(`/b/${tslug}/liedjes/${tsong}`);
  b = await B.until(`const b=document.getElementById('bandPausedBar');return b&&!b.hidden?b.textContent.trim():''`, 8000);
  check(/bijna klaar/.test(b), 'new, received: the claimed member reads; the bar says it is nearly done', b);
  const tdoc = (await call(B, 'GET', `/api/b/${tslug}/songs/${tsong}`)).j;
  check(tdoc?.body?.includes('la la la'), 'new, received: the song arrived', tdoc?.title);
  const early = await call(B, 'PUT', `/api/b/${tslug}/songs/${tsong}`, { body: tdoc.body + '\nnog niet\n', base: tdoc.rev });
  check(early.status === 403 && early.j?.reason === 'move', 'new, received: writes wait for settle', early);
  await shots(B, 'nieuw-ontvangen', `/b/${tslug}/liedjes/${tsong}`);

  // ---------- accept (Klopt) ----------
  const acc = move('accept', NEWDB, ['-move', off.move, '-out', outB], NEW);
  check(acc.status === 'done' && acc.code_kind === 'ontvangstcode' && acc.state === 'accepted', 'accept: the receipt and the ontvangstcode', { ...acc, code: acc.code ? '(shown)' : '' });
  carry(outB, outA, 'ontvangstbewijs.json');
  await B.go(`/b/${tslug}/liedjes/${tsong}`);
  b = await bar(B);
  check(/Wacht op/.test(b) && b.includes(`${host}:${port}`), 'new, accepted: the bar says who must act', b);
  await shots(B, 'nieuw-geaccepteerd', `/b/${tslug}/liedjes/${tsong}`);

  // ---------- release on the old server, settle on the new ----------
  const wrong = move('release', DB, ['-receipt', join(outA, 'ontvangstbewijs.json'), '-code', off.code, '-out', outA]);
  check(wrong.status !== 'done' && sql(DB, `SELECT state FROM band_moves`) === 'fenced', 'release: the verhuiscode is not the ontvangstcode', wrong.error);
  const rel = move('release', DB, ['-receipt', join(outA, 'ontvangstbewijs.json'), '-code', acc.code, '-out', outA]);
  check(rel.status === 'done' && rel.state === 'released', 'release: the old server lets go', rel);
  carry(outA, outB, 'vrijgave.json');
  const set = move('settle', NEWDB, ['-release', join(outB, 'vrijgave.json')]);
  check(set.status === 'done' && set.state === 'home', 'settle: the band lives on the new server', set);

  // ---------- old: the Verhuisd page ----------
  await A.go(`/b/${slug}/liedjes/${song.id}`);
  const moved = await A.until(`const v=document.getElementById('vGone');if(!v?.classList.contains('active')||v.dataset.kind!=='moved')return false;
    return {title:document.getElementById('goneH').textContent.trim(),go:document.getElementById('movedGo')?.getAttribute('href'),
      drafts:[...document.querySelectorAll('#movedDrafts li')].map(l=>l.textContent.trim())}`, 8000);
  check(moved && moved.title.includes(`De Lantaarns is verhuisd naar ${host}:${NEWPORT}`), 'old, moved: the Verhuisd page names the new server', moved);
  check(moved && moved.go === NEW + '/', 'old, moved: one way there', moved?.go);
  check(moved && moved.drafts.length === 1 && moved.drafts[0].includes('Lantaarnlicht'), 'old, moved: the draft is still on this device', moved?.drafts);
  const gone = await call(A, 'PUT', `/api/b/${slug}/songs/${song.id}`, { body: 'x', base: doc.rev });
  check(gone.status === 410 && gone.j?.moved?.target === NEW && gone.j?.moved?.song > 0 && gone.j?.moved?.base > 0, 'old, moved: a late save is 410 with where and the bundle ids', gone);
  await shots(A, 'oud-verhuisd', `/b/${slug}/liedjes/${song.id}`);
  const resolve = await call(B, 'GET', `/api/verhuisd/${off.move}/song/${gone.j.moved.song}?base=${gone.j.moved.base}`);
  check(resolve.status === 200 && +resolve.j?.id === +tsong && !resolve.j?.stale, 'new: the old edit resolves to the song here, on its head', resolve);

  // ---------- new: home ----------
  await B.go(`/b/${tslug}/liedjes/${tsong}`);
  // No read-only bar; a lid may see the calm line about old links to make again (V15).
  const home = await B.ev(`const b=document.getElementById('bandPausedBar');return !b||b.hidden?'':b.dataset.state+' '+b.textContent.trim()`);
  check(home === '' || /^move .*opnieuw gedeeld/.test(home), 'new, home: no read-only bar', home);
  const saved = await call(B, 'PUT', `/api/b/${tslug}/songs/${tsong}`, { body: tdoc.body + '\nhier verder\n', base: tdoc.rev });
  check(saved.status === 200, 'new, home: saving works', saved.status);
  await shots(B, 'nieuw-thuis', `/b/${tslug}/liedjes/${tsong}`);

  // ---------- old links ----------
  const P = await page(BASE);
  await P.send('Page.navigate', { url: `${BASE}/podiumplan/${plot}` });
  const calm = await P.until(`return document.readyState==='complete'&&document.querySelector('h1')?{h:document.querySelector('h1').textContent,body:document.body.textContent,brand:!!document.querySelector('img[src="/brand/favicon.svg"]')}:false`, 8000);
  check(calm && calm.brand && /verhuisd/i.test(calm.h) && !calm.body.includes(String(NEWPORT)), 'an old stage plan link: the calm moved page, never naming the new server', calm);
  if (SHOTS) for (const theme of ['light', 'dark']) for (const [w, h] of [[390, 844], [1440, 900]]) {
    await P.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
    await P.size(w, h); await P.send('Page.reload', {}); await sleep(600);
    await P.shot(`${SHOTS}/verhuizen-oude-link-${w}-${theme}.png`);
  }
  const invRes = await fetch(`${BASE}/api/invites/${invite}`);
  const inv = { status: invRes.status, body: await invRes.text() };
  check(inv.status === 410 && !inv.body.includes(String(NEWPORT)), 'an old invite: 410, grants nothing, names nothing', inv);
  const onNew = await (await fetch(`${NEW}/api/invites/${invite}`)).status;
  check(onNew === 404, 'an old invite grants nothing on the new server', onNew);
} catch (e) {
  check(false, 'script error', String(e?.stack || e));
} finally {
  if (newServer) try { process.kill(-newServer.pid, 'SIGKILL') } catch { /* gone */ }
  finish();
}
