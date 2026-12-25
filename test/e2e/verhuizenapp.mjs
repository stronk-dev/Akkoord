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
// V16, direct hand-off: De Vuurvliegjes move with nothing carried by hand.
//   The new admin enters the old server's address (Rechtstreeks ontvangen: its key is pinned), the old
//   admin enters the new server's address in the move's card (Rechtstreeks versturen) and taps Versturen:
//   the verhuisbrief and the bundle arrive; the new admin still types the verhuiscode. Back: the
//   ontvangstbewijs (the old admin types the ontvangstcode), then the vrijgave (Vrijgave toepassen).
//   The band's follower by e-mail gets one last mail with the new public page; the address is deleted.
// W93: the band page was public on the old server; after the move its old /p link, feed and calendar
//   point to the new server's resolver (the page arrived switched off there: "not public yet", a feed
//   stays a feed), and once the band switches its page on there they open the new page and feed.
// Shots of every new screen at 390 and 1440, light and dark.
// usage: node test/e2e/verhuizenapp.mjs <base> <invite> <akkoord binary> <db> <addr> <mail dir>   (see runner.mjs)
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { page, check, finish, sleep } from './cdp.mjs';
import { parseEml } from './eml.mjs';

const [BASE, INV, BIN, DB, ADDR, MAILDIR] = process.argv.slice(2);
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
// Wait on the node side (a database) until fn() is truthy.
async function poll(fn, ms) {
  const end = Date.now() + ms;
  for (;;) { const v = fn(); if (v || Date.now() > end) return v; await sleep(200) }
}
function mails() {
  let names = [];
  try { names = readdirSync(MAILDIR).filter(n => n.endsWith('.eml') && !n.startsWith('.')).sort() } catch { }
  return names.map(n => ({ name: n, ...parseEml(readFileSync(join(MAILDIR, n), 'utf8')) }));
}
async function mailTo(addr, has, ms = 30000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const m = mails().filter(m => m.to.toLowerCase().includes(addr) && has(m));
    if (m.length) return m[m.length - 1];
    await sleep(250);
  }
  return null;
}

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
  // W93: the band's public page is on here, so fans hold /p/… links.
  sql(DB, `UPDATE accounts SET probation_off=unixepoch() WHERE id=${me.account}`);
  const pon = await call(A, 'PUT', `/api/b/${slug}/band/page`, { public: { on: true, bio: true, gigs: true } });
  const pubSlug = sql(DB, `SELECT coalesce(public_slug,'') FROM band_pages WHERE workspace_id=${ws} AND public_on=1`);
  check(pon.status === 200 && pubSlug && (await fetch(`${BASE}/p/${pubSlug}`)).status === 200, 'setup (W93): the band page is public on the old server', { status: pon.status, pubSlug });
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
  // W93: the tick promises only what happens: old links point on, the page shows once switched on there.
  const tick = await A.ev(`const i=document.getElementById('mvRedirect');return i&&{on:i.checked,text:i.closest('label').textContent.trim()}`);
  check(tick?.on && /naar het nieuwe adres/.test(tick.text) && /pas te zien als jullie hem op de nieuwe server aanzetten/.test(tick.text), 'M1 (W93): the redirect tick says the page shows there only once switched on', tick);
  await shots(A, 'm1-vragen', `/b/${slug}/band/instellingen#verhuizen`, `return !!document.getElementById('mvAsk')`);
  // S95: the moment follows the member's language; the chosen moment also reads in words beside the field.
  const atWords = p => p.ev(`const i=document.getElementById('mvAt');i.value='2027-02-06T20:30';i.dispatchEvent(new Event('input',{bubbles:true}));const o=document.getElementById('mvAtWords');return {lang:document.documentElement.lang,words:o?.textContent.trim()??null,beside:!!o&&i.closest('.mvField')?.contains(o)}`);
  const aw = await atWords(A);
  check(aw.lang === 'nl' && aw.words === 'zaterdag 6 februari 2027 om 20:30' && aw.beside, `S95: Verhuizen's moment in words beside the field ("${aw.words}")`, aw);
  await A.ev(`document.cookie='ak_lang=de; path=/'`);
  await A.go(`/b/${slug}/liedjes`); // a full load (the same URL with a hash would not reload)
  await A.go(`/b/${slug}/band/instellingen#verhuizen`);
  await A.until(`return document.documentElement.lang==='de'&&!!document.getElementById('mvAt')`, 10000);
  const awDe = await atWords(A);
  check(awDe.lang === 'de' && awDe.words === 'Samstag, 6. Februar 2027 um 20:30', `S95 de: the moment in German words ("${awDe.words}")`, awDe);
  await shots(A, 'm1-vragen-de', `/b/${slug}/band/instellingen#verhuizen`, `return !!document.getElementById('mvAt')&&!!document.getElementById('mvAtWords')?.textContent`);
  await A.ev(`document.cookie='ak_lang=; path=/; max-age=0'`);
  await A.go(`/b/${slug}/liedjes`); // a full load (the same URL with a hash would not reload)
  await A.go(`/b/${slug}/band/instellingen#verhuizen`);
  await A.until(`return document.documentElement.lang==='nl'&&!!document.getElementById('mvAsk')`, 10000);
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
  // M74: the terms start their own line, so the capital of "Oude openbare links" never sits mid-line after a "·".
  check(await A.ev(`const t=document.querySelector('#admMoves [data-req] .mvaTerms')?.textContent||'',p=document.querySelector('#admMoves [data-req] .mvaTerms')?.previousElementSibling?.textContent||'';return /^Oude openbare links .* · .*gewist op deze server$/.test(t.trim())&&!/Oude openbare links/.test(p)`),
    'M51: the request card puts the move terms on a line of their own', await A.ev(`return [...document.querySelectorAll('#admMoves [data-req] p.small')].map(p=>p.textContent)`));
  await A.click('#admMoves [data-key]');
  const key = await A.until(`return document.querySelector('#admMoves [id^=mvaKey]')?.textContent`, 8000);
  const newKey = sql(NEWDB, `SELECT id FROM fed_keys WHERE retired_at IS NULL ORDER BY created DESC LIMIT 1`);
  check(key && key.includes(newKey), 'M3: one tap checks the new server\'s key', { key, newKey });
  // M51: the new server runs an older version (as its key check would find): the card says to
  // update it first, a move now is not fenced, both lids read why, and a second check clears it.
  const rid = sql(DB, `SELECT id FROM band_move_requests WHERE workspace_id=${ws}`);
  sql(DB, `UPDATE band_move_requests SET target_update='there', target_version='v2026.11.01' WHERE id=${rid}`);
  await A.go('/beheer?tab=bands');
  const upd = await A.until(`return document.getElementById('mvaUpdate${rid}')?.textContent`, 8000);
  check(/oudere versie/.test(upd ?? '') && upd.includes(`localhost:${NEWPORT}`) && await A.ev(`return !!document.querySelector('#admMoves [data-key]')`), 'M51: the card says to update the new server first and offers the check again', upd);
  await shots(A, 'beheer-bijwerken', '/beheer?tab=bands', `return !!document.getElementById('mvaUpdate${rid}')`);
  await twice(A, '#admMoves [data-now]');
  const blocked = await A.until(`return document.getElementById('mvaErr${rid}')?.textContent`, 10000);
  check(/oudere versie/.test(blocked ?? '') && sql(DB, `SELECT status FROM workspaces WHERE id=${ws}`) === 'active', 'M51: the move waits for the update; the band is not read-only', blocked);
  const told = sql(DB, `SELECT count(*) FROM messages WHERE body LIKE '%kon nog niet beginnen%'`);
  check(told === '1', 'M51: the lids read once why the move waits', told);
  await F.go(`/b/${slug}/band/instellingen#verhuizen`);
  const lidWhy = await F.until(`return document.getElementById('mvErr')?.textContent`, 8000);
  check(/oudere versie/.test(lidWhy ?? ''), 'M51: the move pane says the new server is updated first', lidWhy);
  await shots(F, 'm3-wacht', `/b/${slug}/band/instellingen#verhuizen`, `return !!document.getElementById('mvErr')`);
  await A.go('/beheer?tab=bands');
  await A.until(`return !!document.querySelector('#admMoves [data-key]')`, 8000);
  await A.click('#admMoves [data-key]');
  check(await A.until(`return !document.getElementById('mvaUpdate${rid}')&&!!document.getElementById('mvaKey${rid}')`, 8000), 'M51: after the update the key check finds the same version');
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

  // ---------- W93: a fan's old /p link and feed follow the band ----------
  const res = `${NEW}/verhuisd/${moveId}`;
  const oldPage = await fetch(`${BASE}/p/${pubSlug}`, { redirect: 'manual' });
  check(oldPage.status === 302 && oldPage.headers.get('location') === `${res}/page/0`, 'W93: the old public page points to the new server, though the page arrived switched off there', { status: oldPage.status, to: oldPage.headers.get('location') });
  const oldFeed = await fetch(`${BASE}/p/${pubSlug}/feed.rss`, { redirect: 'manual' });
  check(oldFeed.status === 302 && oldFeed.headers.get('location') === `${res}/feed/0`, 'W93: the old feed keeps its kind', oldFeed.headers.get('location'));
  const oldCal = await fetch(`${BASE}/p/${pubSlug}/agenda.ics`, { redirect: 'manual' });
  check(oldCal.status === 302 && oldCal.headers.get('location') === `${res}/agenda/0`, 'W93: the old calendar keeps its kind', oldCal.headers.get('location'));
  const shut = await fetch(`${BASE}/p/${pubSlug}`);
  check(shut.status === 200 && /niet openbaar/i.test(await shut.text()), 'W93: followed through, the fan reads that the page is not public there yet', shut.status);
  const shutFeed = await fetch(`${res}/feed/0`);
  const shutFeedText = await shutFeed.text();
  check(shutFeed.status === 200 && /xml/.test(shutFeed.headers.get('content-type') ?? '') && (shutFeedText.match(/<item>/g) ?? []).length === 1, 'W93: a feed reader gets a feed with one item, never a page', shutFeed.headers.get('content-type'));
  sql(NEWDB, `UPDATE accounts SET probation_off=unixepoch() WHERE id=(SELECT account_id FROM members WHERE display_name='Ruben' AND account_id IS NOT NULL LIMIT 1)`);
  const ron = await call(R, 'PUT', `/api/b/${tslug}/band/page`, { public: { on: true, bio: true, gigs: true } });
  const newPub = sql(NEWDB, `SELECT coalesce(public_slug,'') FROM band_pages WHERE workspace_id=(SELECT id FROM workspaces WHERE slug='${tslug}') AND public_on=1`);
  const open = await fetch(`${BASE}/p/${pubSlug}`);
  check(ron.status === 200 && newPub && open.status === 200 && open.url === `${NEW}/p/${newPub}`, 'W93: once the band is public there, the old link opens its new public page', { on: ron.status, url: open.url });
  const feedOn = await fetch(`${BASE}/p/${pubSlug}/feed.rss`);
  check(feedOn.status === 200 && feedOn.url === `${NEW}/p/${newPub}/feed.rss`, 'W93: and the old feed its new feed', feedOn.url);

  // ---------- V16: De Vuurvliegjes move directly ----------
  // The old server's mail (as mail.mjs does it in Beheer), for the followers' last mail.
  let mst = (await call(A, 'GET', '/api/admin/mail')).j;
  await call(A, 'PUT', '/api/admin/mail', { rev: mst.rev, host: 'smtp.voorbeeld.nl', port: 587, mode: 'starttls', user: 'akkoord', password: 'e2e-geheim', from: 'akkoord@voorbeeld.nl', from_name: 'Akkoord' });
  check((await call(A, 'POST', '/api/admin/mail/test', { to: 'beheer@voorbeeld.nl' })).j?.ok, 'V16: the old server sends mail (a fake sink)');
  const vinv = execFileSync(BIN, ['invite', '-new-workspace', 'De Vuurvliegjes', '-data', DB, '-base-url', BASE], { encoding: 'utf8' }).trim();
  const V = await page(BASE);
  await V.join(vinv, 'Vera');
  const vme = await V.ev(`return await (await fetch('/api/me')).json()`);
  const vslug = vme.workspace.slug, vws = vme.workspace.id;
  sql(DB, `UPDATE accounts SET probation_off=unixepoch() WHERE id=${vme.account}`);
  const pub = await call(V, 'PUT', `/api/b/${vslug}/band/page`, { public: { on: true, bio: true, gigs: true } });
  check(pub.status === 200, 'V16: De Vuurvliegjes have a public page', pub.status);
  sql(DB, `INSERT INTO mail_follows(workspace_id,address,lookup,lang,added_at,asked_at,verified_at) VALUES (${vws},'fan@voorbeeld.nl',randomblob(32),'nl',unixepoch(),unixepoch(),unixepoch())`);
  const vask = await call(V, 'POST', `/api/b/${vslug}/band/verhuizen`, { target: NEW.replace('http://', ''), at: Math.floor(Date.now() / 1000), public_redirect: false });
  check(vask.status === 200, 'V16: Vera (the one lid) asks to move, without public redirects', vask.status);

  // The new admin expects a band from the old server: the key is pinned.
  await M.go('/beheer?tab=bands');
  await M.until(`return !!document.getElementById('mvdExpect')`, 10000);
  await M.ev(`document.getElementById('mvaIn').open=true`);
  await M.type('#mvdOrigin', BASE.replace('http://', ''));
  await M.click('#mvdExpect button');
  const oldKey = sql(DB, `SELECT id FROM fed_keys WHERE retired_at IS NULL ORDER BY created DESC LIMIT 1`);
  const waiting = await M.until(`return document.querySelector('[data-expected]')?.textContent`, 8000);
  check(waiting && waiting.includes(oldKey) && /Wacht op de verhuisbrief/.test(waiting), 'V16: the new admin waits for the old server, its key pinned', waiting);
  await shots(M, 'direct-verwacht', '/beheer?tab=bands', `return !!document.querySelector('[data-expected]')`);

  // The old admin moves now and enters the new server's address in the move's card.
  await A.go('/beheer?tab=bands');
  await A.until(`return !!document.querySelector('#admMoves [data-req] [data-now]')`, 10000);
  await twice(A, '#admMoves [data-req] [data-now]');
  const vmove = await poll(() => sql(DB, `SELECT coalesce(move,'') FROM band_move_requests WHERE workspace_id=${vws}`), 15000);
  const vcard = `[data-move-card="${vmove}"]`;
  await A.until(`return !!document.querySelector('${vcard} .mvdLink')`, 15000);
  const vcode = await A.ev(`return document.querySelector('${vcard} .mvaCode b')?.textContent`);
  check(vmove && vcode, 'V16: fenced and packed; the card offers Rechtstreeks versturen', { vmove, vcode: !!vcode });
  await A.ev(`document.querySelector('${vcard} .mvdLink').open=true`);
  await shots(A, 'direct-adres', null);
  await A.ev(`document.querySelector('${vcard} .mvdLink').open=true`);
  await A.type(`[data-link-origin="${vmove}"]`, NEW.replace('http://', ''));
  await A.click(`[data-link="${vmove}"]`);
  const linked = await A.until(`return document.querySelector('${vcard} .mvdLinked')?.textContent`, 8000);
  check(linked && linked.includes(newKey), 'V16: the old admin\'s link pins the new server\'s key', linked);
  await A.click(`[data-send="${vmove}"]`);
  const sent = await A.until(`const s=document.querySelector('${vcard} [data-send-state]');return s&&s.dataset.sendState!=='sending'&&s.textContent`, 30000);
  check(/Verstuurd naar .*verhuisbrief, bundel/.test(sent ?? ''), 'V16: Versturen: the verhuisbrief and the bundle went directly', sent);
  await shots(A, 'direct-verstuurd', '/beheer?tab=bands', `return !!document.querySelector('${vcard} [data-send-state=sent]')||!!document.querySelector('${vcard} .mvdLinked')`);
  check(sql(NEWDB, `SELECT count(*) FROM band_moves WHERE move='${vmove}'`) === '0', 'V16: nothing is received before the new admin types the code');

  // The new admin types the verhuiscode.
  await M.go('/beheer?tab=bands');
  await M.until(`return !!document.querySelector('[data-exp-receive]')`, 10000);
  await shots(M, 'direct-binnen', '/beheer?tab=bands', `return !!document.querySelector('[data-exp-receive]')`);
  await M.type('[data-exp-code]', vcode);
  await M.click('[data-exp-receive]');
  const vseat = await M.until(`return [...document.querySelectorAll('${vcard} .mvaSeatList li')].find(l=>l.textContent.includes('Vera'))?.querySelector('[data-seat]')?.dataset.seat`, 20000);
  check(vseat && sql(NEWDB, `SELECT state FROM band_moves WHERE move='${vmove}'`) === 'received', 'V16: received with the verhuiscode, from what arrived directly');
  await M.click(`[data-seat="${vseat}"]`);
  const vclaim = await M.until(`return document.querySelector('${vcard} .mvaLink')?.textContent`, 8000);
  const VR = await page(NEW, { browserContextId: V.ctx });
  await VR.join(vclaim, '');
  const vtslug = await VR.ev(`return (await (await fetch('/api/me')).json()).workspace.slug`);
  const klopt = await call(VR, 'POST', `/api/b/${vtslug}/band/verhuizen/klopt`, {});
  const vrcode = klopt.j?.code;
  check(vrcode, 'V16: Vera says Klopt; the ontvangstcode', klopt.status);

  // The new admin sends the ontvangstbewijs; the old admin types the ontvangstcode.
  await M.go('/beheer?tab=bands');
  await M.until(`return !!document.querySelector('[data-send="${vmove}"]')`, 10000);
  await M.click(`[data-send="${vmove}"]`);
  check(await M.until(`return document.querySelector('${vcard} [data-send-state=sent]')?.textContent`, 20000), 'V16: the ontvangstbewijs went directly');
  await A.go('/beheer?tab=bands');
  await A.until(`return !!document.querySelector('${vcard} [data-inbox=ontvangstbewijs]')`, 10000);
  await shots(A, 'direct-ontvangstbewijs', '/beheer?tab=bands', `return !!document.querySelector('${vcard} [data-inbox=ontvangstbewijs]')`);
  await A.type(`${vcard} [data-inbox-code=ontvangstbewijs]`, vcode); // the wrong code first
  await A.click(`${vcard} [data-apply=ontvangstbewijs]`);
  await sleep(800);
  check(sql(DB, `SELECT state FROM band_moves WHERE move='${vmove}'`) === 'fenced', 'V16: the verhuiscode is not the ontvangstcode; nothing changed');
  await A.type(`${vcard} [data-inbox-code=ontvangstbewijs]`, vrcode);
  await A.click(`${vcard} [data-apply=ontvangstbewijs]`);
  check(await poll(() => sql(DB, `SELECT state FROM band_moves WHERE move='${vmove}'`) === 'released', 8000), 'V16: released with the ontvangstcode');

  // M51: the follower's last mail waits until the band page is public on the new server.
  await sleep(2500);
  check(!mails().some(m => m.to.toLowerCase().includes('fan@voorbeeld.nl') && /is verhuisd/.test(m.subject || '')) && sql(DB, `SELECT count(*) FROM mail_follow_moved`) === '1', 'M51: no last mail while the new page is not public yet');

  // The old admin sends the vrijgave; the new admin applies it.
  await A.go('/beheer?tab=bands');
  await A.until(`return !!document.querySelector('[data-send="${vmove}"]')`, 10000);
  await A.click(`[data-send="${vmove}"]`);
  check(await A.until(`return document.querySelector('${vcard} [data-send-state=sent]')?.textContent.includes('vrijgave')`, 20000), 'V16: the vrijgave went directly');
  await M.go('/beheer?tab=bands');
  await M.until(`return !!document.querySelector('${vcard} [data-apply=vrijgave]')`, 10000);
  await shots(M, 'direct-vrijgave', '/beheer?tab=bands', `return !!document.querySelector('${vcard} [data-apply=vrijgave]')`);
  await M.click(`${vcard} [data-apply=vrijgave]`);
  await sleep(800);
  check(sql(NEWDB, `SELECT state FROM band_moves WHERE move='${vmove}'`) === 'home', 'V16: Vrijgave toepassen: De Vuurvliegjes live on the new server');
  // The mail's link: "not public yet" until the band switches its page on there, then the page.
  const want = `${NEW}/verhuisd/${vmove}/page/0`;
  const before = await fetch(want, { redirect: 'manual' });
  check(before.status === 200 && /openbaar/i.test(await before.text()), 'V16: the last mail\'s link says the page is not public yet', before.status);
  // M51: the move pane tells the lids that followers wait for the page.
  await VR.go(`/b/${vtslug}/band/instellingen#verhuizen`);
  const wait = await VR.until(`return document.getElementById('mvPageWait')?.textContent`, 8000);
  check(/volg/i.test(wait ?? ''), 'M51: the move pane says followers on the old server wait for the band page', wait);
  await shots(VR, 'm10-volgers-wachten', `/b/${vtslug}/band/instellingen#verhuizen`, `return !!document.getElementById('mvPageWait')`);
  const on = await call(VR, 'PUT', `/api/b/${vtslug}/band/page`, { public: { on: true, bio: true } });
  sql(NEWDB, `UPDATE accounts SET probation_off=unixepoch() WHERE id=(SELECT account_id FROM members WHERE display_name='Vera' LIMIT 1)`);
  const on2 = on.status === 200 ? on : await call(VR, 'PUT', `/api/b/${vtslug}/band/page`, { public: { on: true, bio: true } });
  const after = await fetch(want, { redirect: 'manual' });
  check(on2.status === 200 && after.status === 302 && /\/p\//.test(after.headers.get('location') ?? ''), 'V16: once the band is public there, the link opens its public page', { on: on2.status, status: after.status, to: after.headers.get('location') });
  // M51: the new server told the old one (one signed request); now the last mail goes.
  check(await poll(() => sql(DB, `SELECT coalesce(peer_public_at,0) FROM band_moves WHERE move='${vmove}'`) !== '0', 10000), 'M51: the old server knows the new page is public');
  // The follower's last mail, then the address is gone.
  const lastMail = await mailTo('fan@voorbeeld.nl', m => /is verhuisd/.test(m.subject || ''), 30000);
  check(lastMail && lastMail.subject === 'De Vuurvliegjes is verhuisd' && lastMail.text.includes('De Vuurvliegjes is verhuisd · volg ze opnieuw op het nieuwe adres') && lastMail.text.includes(want) && /volg-weg/.test(lastMail.text),
    'V16 (S91): the follower gets one last mail with the new server\'s address, also without public redirects, and the unsubscribe', lastMail?.subject);
  check(sql(DB, `SELECT coalesce(target_origin,'') FROM band_tombstones WHERE move='${vmove}'`) === '', 'S91: without the tick the old public pages name no server');
  check(sql(DB, `SELECT count(*) FROM mail_follows WHERE address='fan@voorbeeld.nl'`) === '0' && sql(DB, `SELECT count(*) FROM mail_follow_moved`) === '0', 'V16: the address is deleted on the old server');
  check(sql(NEWDB, `SELECT count(*) FROM mail_follows`) === '0', 'V16: addresses never travel');

} catch (e) {
  check(false, 'script error', String(e?.stack || e));
} finally {
  if (newServer) try { process.kill(-newServer.pid, 'SIGKILL') } catch { /* gone */ }
  finish();
}
