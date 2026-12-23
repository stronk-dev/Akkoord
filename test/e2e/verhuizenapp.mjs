// Browser test of Verhuizen in the app (V15, product V09 design §10): two
// server processes, each with its own database, folders, key and origin
// (127.0.0.1 and localhost, so one browser can be signed in on both, as a
// member who moved is). Nothing passes between them but the files the
// admins carry (this script hands them over through the pages, the way an
// admin downloads and uploads them), the codes people read out, and the one
// key check an admin taps (rule 5).
//   M1  Ruben asks in Band → Instellingen → Verhuizen; the lids see what goes and what stays;
//       Fenna (second lid) agrees;
//   M2  every member reads the bar with when and where;
//   M3  the old admin checks the new server's key and moves now: read-only, the lid reads the verhuiscode;
//   M5  the new admin receives (bundle, verhuisbrief, code; the old server's key checked) and gives
//       the band leader the first seat link;
//   M6  Ruben on the new server: Klopt alles? → Klopt, hier verder; the ontvangstcode;
//   M8  the old admin loads the ontvangstbewijs; the old server shows the Verhuisd page, the draft
//       on the device goes along with Meenemen and is saved on the new server as an ordinary revision;
//   M9  the new admin loads the vrijgave: the band lives there; Links opnieuw maken: the old scat
//       link is made again with one tap; the old token gives the calm page there and nothing here.
// Shots of every new screen at 390 and 1440, light and dark.
// usage: node test/e2e/verhuizenapp.mjs <base> <invite> <akkoord binary> <db> <addr>   (see runner.mjs)
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { page, check, finish, sleep } from './cdp.mjs';

const [BASE, INV, BIN, DB, ADDR] = process.argv.slice(2);
const SHOTS = process.env.E2E_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const [host, port] = ADDR.split(':');
const NEWPORT = +port + 17, NEW = `http://localhost:${NEWPORT}`;
const root = dirname(DB), newDir = join(root, 'nieuw-app'), NEWDB = join(newDir, 'db');
mkdirSync(newDir, { recursive: true });

const sql = (db, q) => execFileSync('sqlite3', [db, q], { encoding: 'utf8' }).trim();
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const bar = p => p.ev(`const b=document.getElementById('bandPausedBar');return b&&!b.hidden?b.textContent.trim():''`);
// An armed button: the first click asks, the second does it.
const twice = async (p, sel) => { await p.click(sel); await sleep(250); await p.click(sel) };
// A file an admin downloads from Beheer, as text (JSON) or base64 (the bundle).
const fetchFile = (p, move, name, b64) => p.ev(`const r=await fetch('/api/admin/moves/${move}/files/${name}');if(!r.ok)return null;
  ${b64 ? `const b=new Uint8Array(await r.arrayBuffer());let s='';for(let i=0;i<b.length;i+=8192)s+=String.fromCharCode(...b.subarray(i,i+8192));return btoa(s)` : 'return await r.text()'}`);
// Put a file into a file input, as picking it would.
const pick = (p, sel, name, data, b64) => p.ev(`const dt=new DataTransfer();
  const bytes=${b64 ? `Uint8Array.from(atob(${JSON.stringify(data)}),c=>c.charCodeAt(0))` : JSON.stringify(data)};
  dt.items.add(new File([bytes],${JSON.stringify(name)}));const i=document.querySelector(${JSON.stringify(sel)});i.files=dt.files;i.dispatchEvent(new Event('change',{bubbles:true}))`);
async function shots(p, name, path, wait) {
  if (!SHOTS) return;
  for (const theme of ['light', 'dark']) for (const [w, h] of [[390, 844], [1440, 900]]) {
    await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
    await p.size(w, h);
    if (path) { await p.go(path); if (wait) await p.until(wait, 8000) } else await sleep(300);
    await sleep(400);
    await p.shot(`${SHOTS}/verhuizenapp-${name}-${w}-${theme}.png`);
  }
  await p.send('Emulation.setEmulatedMedia', { features: [] });
  await p.size(1440, 900);
}
const pane = `return !!document.querySelector('#verhuizen #mvH')`;

let newServer;
try {
  // ---------- the old server: Ruben (lid, and this server's admin), Fenna (lid), a song and a scat link ----------
  const A = await page(BASE);
  await A.join(INV, 'Ruben');
  const me = await A.ev(`return await (await fetch('/api/me')).json()`);
  const slug = me.workspace.slug, ws = me.workspace.id;
  sql(DB, `UPDATE accounts SET admin_at=unixepoch() WHERE id=${me.account}`);
  const song = (await call(A, 'POST', `/api/b/${slug}/songs`, { body: 'Title: Lantaarnlicht\n\n[Couplet]\nC G\nla la la\n' })).j;
  const scat = (await call(A, 'POST', `/api/b/${slug}/songs/${song.id}/share`, {})).j;
  check(song?.id && scat?.token, 'setup: a song and a scat link', { song: song?.id, scat: !!scat?.token });
  const finv = execFileSync(BIN, ['invite', '-direct', '-workspace-id', String(ws), '-base-url', BASE, '-data', DB], { encoding: 'utf8' }).trim();
  const F = await page(BASE);
  await F.join(finv, 'Fenna');

  // ---------- the new server ----------
  newServer = spawn(BIN, ['-addr', `localhost:${NEWPORT}`, '-data', NEWDB, '-public-url', NEW], { detached: true, stdio: 'ignore' });
  let up = false;
  for (let i = 0; i < 100 && !up; i++) { try { up = (await fetch(`${NEW}/healthz`)).ok } catch { await sleep(100) } }
  check(up, 'the new server runs on its own port and origin', NEW);
  const minv = execFileSync(BIN, ['invite', '-new-workspace', 'Beheer', '-data', NEWDB, '-base-url', NEW], { encoding: 'utf8' }).trim();
  const M = await page(NEW);
  await M.join(minv, 'Mira');
  const macct = sql(NEWDB, `SELECT account_id FROM members WHERE display_name='Mira'`);
  sql(NEWDB, `UPDATE accounts SET admin_at=unixepoch() WHERE id=${macct}`);

  // ---------- M1: Ruben asks ----------
  await A.go(`/b/${slug}/band/instellingen#verhuizen`);
  const form = await A.until(`const f=document.getElementById('mvAsk');return f&&{go:[...document.querySelectorAll('#mvPreview [data-count]')].map(l=>l.dataset.count),lid:document.getElementById('verhuizen').textContent.includes('tweede lid')}`, 10000);
  check(form && form.go.includes('songs') && form.go.includes('people') && form.lid, 'M1: the lid sees what goes along and that a second lid agrees', form);
  await shots(A, 'm1-vragen', `/b/${slug}/band/instellingen#verhuizen`, `return !!document.getElementById('mvAsk')`);
  await A.type('#mvTarget', NEW.replace('http://', ''));
  await twice(A, '#mvGo');
  const asked = await A.until(`return document.getElementById('mvState')?.textContent.trim()`, 8000);
  check(/Ruben wil De Lantaarns/.test(asked ?? '') && asked.includes(`localhost:${NEWPORT}`), 'M1: asked; it waits for a second lid', asked);
  const msg = sql(DB, `SELECT body FROM messages WHERE body LIKE '%wil De Lantaarns%' LIMIT 1`);
  check(/Een tweede lid geeft akkoord/.test(msg ?? ''), 'M1: the lids read the request in their channel', msg);
  await F.go(`/b/${slug}/band/instellingen#verhuizen`);
  await F.until(`return !!document.getElementById('mvAgree')`, 8000);
  await shots(F, 'm1-akkoord', `/b/${slug}/band/instellingen#verhuizen`, `return !!document.getElementById('mvAgree')`);
  await twice(F, '#mvAgree');
  check(await F.until(`return /zodra de beheerder/.test(document.getElementById('mvState')?.textContent ?? '')`, 8000), 'M1: Fenna agreed; now the admin approves');

  // ---------- M2: the bar ----------
  await F.go(`/b/${slug}/liedjes`);
  const m2 = await F.until(`return document.getElementById('mvPlanned')?.textContent`, 8000);
  check(/verhuist .* naar localhost/.test(m2 ?? ''), 'M2: every member reads when and where', m2);
  await shots(F, 'm2-balk', `/b/${slug}/liedjes`, `return !!document.getElementById('mvPlanned')`);

  // ---------- M3: the old admin checks the key and moves now ----------
  await A.go('/beheer?tab=bands');
  await A.until(`return !!document.querySelector('#admMoves [data-key]')`, 10000);
  await shots(A, 'beheer-aanvraag', '/beheer?tab=bands', `return !!document.querySelector('#admMoves [data-key]')`);
  await A.click('#admMoves [data-key]');
  const key = await A.until(`return document.querySelector('#admMoves [id^=mvaKey]')?.textContent`, 8000);
  const newKey = sql(NEWDB, `SELECT id FROM fed_keys WHERE retired_at IS NULL ORDER BY created DESC LIMIT 1`);
  check(key && key.includes(newKey), 'M3: one tap checks the new server\'s key', { key, newKey });
  await twice(A, '#admMoves [data-now]');
  const moveId = await A.until(`return document.querySelector('#admMoves [data-move-card]')?.dataset.moveCard`, 15000);
  check(moveId, 'M3: fenced and packed; the move is in Beheer', moveId);
  const code = await A.until(`return document.querySelector('#admMoves .mvaCode b')?.textContent`, 4000);
  await shots(A, 'beheer-ingepakt', '/beheer?tab=bands', `return !!document.querySelector('#admMoves .mvaCode')`);
  await A.go(`/b/${slug}/band/instellingen#verhuizen`);
  const lidCode = await A.until(`return document.getElementById('mvCodeVal')?.textContent`, 8000);
  check(code && lidCode === code, 'M3: the lid reads the same verhuiscode as the admin', { code: !!code, same: lidCode === code });
  await shots(A, 'm3-code', `/b/${slug}/band/instellingen#verhuizen`, `return !!document.getElementById('mvCodeVal')`);
  const doc = (await call(A, 'GET', `/api/b/${slug}/songs/${song.id}`)).j;
  const refused = await call(A, 'PUT', `/api/b/${slug}/songs/${song.id}`, { body: doc.body + 'x\n', base: doc.rev });
  check(refused.status === 403 && refused.j?.reason === 'move', 'M3: read-only for the move', refused.status);
  // Ruben's edit waits on this device.
  const owner = `${me.workspace.id}.${me.id}`;
  await A.ev(`localStorage.setItem('akkoord.songs.draft.${slug}.${owner}.${song.id}',JSON.stringify({body:'Title: Lantaarnlicht\\n\\n[Couplet]\\nC G\\nmijn versie van de trein\\n',base:${doc.rev},t:Date.now()}))`);

  // ---------- M5: the new admin receives ----------
  const bundle = await fetchFile(A, moveId, 'bundle.zip', true), offer = await fetchFile(A, moveId, 'verhuisbrief.json');
  check(bundle && offer && !offer.includes('la la la'), 'M5: the old admin downloads the bundle and the verhuisbrief (no song text in it)');
  await M.go('/beheer?tab=bands');
  await M.until(`return !!document.getElementById('mvaReceive')`, 10000);
  const openIn = () => M.ev(`document.getElementById('mvaIn').open=true`);
  await openIn();
  await shots(M, 'beheer-ontvangen', null);
  await openIn();
  await pick(M, '#mvaBundle', 'bundle.zip', bundle, true);
  await pick(M, '#mvaOffer', 'verhuisbrief.json', offer);
  await M.click('#mvaCheckOld');
  const old = await M.until(`return document.getElementById('mvaOfferKey')?.textContent`, 8000);
  check(/dezelfde als in de verhuisbrief/.test(old ?? ''), 'M5: the old server\'s key matches the verhuisbrief', old);
  await M.type('#mvaCode', code);
  await M.click('#mvaGo');
  const seat = await M.until(`return [...document.querySelectorAll('.mvaSeatList li')].find(l=>l.textContent.includes('Ruben'))?.querySelector('[data-seat]')?.dataset.seat`, 20000);
  check(seat, 'M5: received; the first seat link for the band leader', seat || await M.ev(`return document.querySelector('.toast, #toast')?.textContent || document.getElementById('admMoves')?.textContent.slice(0, 400)`));
  await M.click(`[data-seat="${seat}"]`);
  const claim = await M.until(`return document.querySelector('.mvaLink')?.textContent`, 8000);
  check(claim?.startsWith(NEW + '/i/'), 'M5: a seat link on the new server', claim?.slice(0, 30));
  await shots(M, 'beheer-plek', null);

  // ---------- M6: Ruben, in the same browser, on the new server ----------
  const R = await page(NEW, { browserContextId: A.ctx });
  await R.join(claim, '');
  const tslug = await R.ev(`return (await (await fetch('/api/me')).json()).workspace.slug`);
  await R.go(`/b/${tslug}/liedjes`);
  check(await R.until(`return !!document.getElementById('mvBarCheck')`, 8000), 'M6: the bar leads the lid to Klopt alles?', await bar(R));
  await shots(R, 'm6-balk', `/b/${tslug}/liedjes`, `return !!document.getElementById('mvBarCheck')`);
  await R.click('#mvBarCheck');
  await R.until(`return !!document.getElementById('mvYes')`, 8000);
  await shots(R, 'm6-klopt', `/b/${tslug}/band/instellingen#verhuizen`, `return !!document.getElementById('mvYes')`);
  await R.click('#mvNo');
  await shots(R, 'm6-klopt-niet', null);
  await R.click('#mvNo');
  await twice(R, '#mvYes');
  const rcode = await R.until(`return document.getElementById('mvCodeVal')?.textContent`, 8000);
  check(rcode && rcode !== code, 'M7: the lid reads the ontvangstcode', !!rcode);
  await shots(R, 'm7-code', `/b/${tslug}/band/instellingen#verhuizen`, `return !!document.getElementById('mvCodeVal')`);

  // ---------- M8: the old admin releases ----------
  const receipt = await fetchFile(M, moveId, 'ontvangstbewijs.json');
  await A.go('/beheer?tab=bands');
  await A.until(`return !!document.getElementById('mvaStatement')`, 10000);
  await pick(A, '#mvaFile', 'ontvangstbewijs.json', receipt);
  await A.type('#mvaStCode', code); // the wrong code first
  await A.click('#mvaStatement .pri');
  await sleep(800);
  check(sql(DB, `SELECT state FROM band_moves WHERE move='${moveId}'`) === 'fenced', 'M8: the verhuiscode is not the ontvangstcode; nothing changed');
  await A.type('#mvaStCode', rcode);
  await A.click('#mvaStatement .pri');
  check(await A.until(`return document.querySelector('[data-move-card][data-state=released]')`, 8000) !== undefined && sql(DB, `SELECT state FROM band_moves WHERE move='${moveId}'`) === 'released', 'M8: released');

  // The Verhuisd page, and Meenemen.
  await A.go(`/b/${slug}/liedjes/${song.id}`);
  const moved = await A.until(`const v=document.getElementById('vGone');return v?.classList.contains('active')&&v.dataset.kind==='moved'&&!!document.querySelector('[data-carry]')`, 8000);
  check(moved, 'M8: the Verhuisd page lists the draft with Meenemen, Kopiëren and Bewaren als bestand');
  await shots(A, 'm8-verhuisd', `/b/${slug}/liedjes/${song.id}`, `return !!document.querySelector('[data-carry]')`);

  // ---------- M9: the new admin settles ----------
  const release = await fetchFile(A, moveId, 'vrijgave.json');
  await M.go('/beheer?tab=bands');
  await M.until(`return !!document.getElementById('mvaStatement')`, 10000);
  await pick(M, '#mvaFile', 'vrijgave.json', release);
  await M.click('#mvaStatement .pri');
  await sleep(800);
  check(sql(NEWDB, `SELECT state FROM band_moves WHERE move='${moveId}'`) === 'home', 'M9: the band lives on the new server');

  // Meenemen: the draft travels from the old tab to the new one and is saved there.
  await A.go(`/b/${slug}/liedjes/${song.id}`);
  await A.until(`return !!document.querySelector('[data-carry]')`, 8000);
  // A real tap: the browser lets a tap open a tab.
  await A.send('Runtime.evaluate', { expression: `document.querySelector('[data-carry]').click()`, userGesture: true });
  const carried = await A.until(`return document.querySelector('[data-carry]')?.textContent.includes('Meegenomen')`, 20000);
  check(carried, 'M8: Meenemen: the new server took the draft', await A.ev(`return document.querySelector('[data-carry]')?.textContent`));
  const tsong = sql(NEWDB, `SELECT id FROM songs WHERE workspace_id=(SELECT id FROM workspaces WHERE slug='${tslug}') AND title='Lantaarnlicht' AND version_of IS NULL`);
  const landed = await R.until(`const d=await (await fetch('/api/b/${tslug}/songs/${tsong}')).json();return d.body.includes('mijn versie van de trein')`, 15000);
  check(landed, 'M8: the carried draft is an ordinary revision on the new server (its base was the head)');

  // Links opnieuw maken.
  await R.go(`/b/${tslug}/liedjes`);
  const home = await R.until(`return document.getElementById('mvHome')?.textContent`, 8000);
  check(/opnieuw gedeeld te worden \(1\)/.test(home ?? ''), 'M9: the bar says one old link waits', home);
  await shots(R, 'm9-balk', `/b/${tslug}/liedjes`, `return !!document.getElementById('mvHome')`);
  await R.go(`/b/${tslug}/band/instellingen#verhuizen`);
  await R.until(`return !!document.querySelector('[data-reshare]')`, 8000);
  await shots(R, 'm9-links', `/b/${tslug}/band/instellingen#verhuizen`, `return !!document.querySelector('[data-reshare]')`);
  await R.click('[data-reshare]');
  const made = await R.until(`return document.querySelector('.mvNew')?.textContent`, 8000);
  check(made?.startsWith(NEW + '/s/'), 'M9: Opnieuw delen makes a new scat link here', made);
  await shots(R, 'm9-gedeeld', null);
  const fresh = await fetch(`${NEW}/api/s/${made.split('/s/')[1]}`);
  check(fresh.status === 200 && !(await fresh.text()).includes('la la la'), 'M9: the new link opens the scat, never the lyrics');
  check((await fetch(`${NEW}/api/s/${scat.token}`)).status === 404, 'the old token grants nothing on the new server');

  // The old link on the old server: the calm page.
  const P = await page(BASE);
  await P.send('Page.navigate', { url: `${BASE}/s/${scat.token}` });
  const calm = await P.until(`return document.readyState==='complete'&&document.body.textContent.includes('vraag de band om een nieuwe')`, 8000);
  check(calm, 'old scat link: "Deze link werkt niet meer, vraag de band om een nieuwe."');
  if (SHOTS) for (const theme of ['light', 'dark']) for (const [w, h] of [[390, 844], [1440, 900]]) {
    await P.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
    await P.size(w, h); await P.send('Page.reload', {}); await sleep(700);
    await P.shot(`${SHOTS}/verhuizenapp-oude-link-${w}-${theme}.png`);
  }
} catch (e) {
  check(false, 'script error', String(e?.stack || e));
} finally {
  if (newServer) try { process.kill(-newServer.pid, 'SIGKILL') } catch { /* gone */ }
  finish();
}
