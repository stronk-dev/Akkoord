// Browser test of moving a band between two servers (docs/FEDERATION.md,
// phase 0), with two real server processes: A (the old one) and B (the new
// one). Both say federation:"off" in /.well-known/akkoord. A lid on A
// downloads the signed Verhuisbestand from Bandinstellingen; the admin of B
// receives it under Beheer → Federatie (signature checked), gets the new
// address and a start link; the band joins B and finds its song with its
// revisions; the lid enters "Verhuisd naar" on A; A's old band link then
// redirects to B for a visitor, while the member on A sees the notice.
// usage: node test/e2e/fedmove.mjs <A base> <A setup invite> <B base> <B setup invite>
// The runner starts B as a second server (job option peer, runner.mjs).
// Standalone: start A on :24400 and B on :24410 yourself and pass their
// `akkoord invite -new-workspace …` links.
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { page, check, finish, sleep } from './cdp.mjs';
const [A_BASE = 'http://127.0.0.1:24400', INV_A, B_BASE = 'http://127.0.0.1:24410', INV_B] = process.argv.slice(2);
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const wellKnown = async base => (await fetch(base + '/.well-known/akkoord')).json();

try {
  for (const [n, b] of [['A', A_BASE], ['B', B_BASE]]) {
    const d = await wellKnown(b);
    check(d.software === 'akkoord' && d.federation === 'off' && d.keys.length === 1 && d.protocols[0] === 'akkoord-fed/0', `${n}: /.well-known/akkoord says federation off, with its key`, d);
  }

  // ---- A: a band with a song and its history ----
  const A = await page(A_BASE);
  await A.join(INV_A, 'Anna');
  const song = await call(A, 'POST', '/api/songs', { body: 'Title: Verhuislied\n\n[Couplet]\nC\nla la' });
  const saved = await call(A, 'PUT', `/api/songs/${song.j.id}`, { body: 'Title: Verhuislied\n\n[Couplet]\nG\nla la la', base: song.j.rev, checkpoint: true });
  check(song.status === 201 && saved.status === 200, 'A: a song with two revisions', [song.status, saved.status]);
  const slug = await A.ev(`return (await (await fetch('/api/me')).json()).workspace.slug`);

  await A.go('/band/instellingen');
  const handle = await A.until(`return document.getElementById('mvHandle')?.textContent`);
  check(handle === `${slug}@${new URL(A_BASE).host}`, 'A: Bandinstellingen shows the band@domain name', handle);
  const zip = await A.ev(`const a=document.getElementById('mvBundle');const r=await fetch(a.href);const b=new Uint8Array(await r.arrayBuffer());let s='';for(const x of b)s+=String.fromCharCode(x);return {status:r.status,type:r.headers.get('content-type'),disp:r.headers.get('content-disposition'),b64:btoa(s)}`);
  check(zip.status === 200 && zip.type === 'application/zip' && /akkoord-verhuizing-/.test(zip.disp), 'A: the Verhuisbestand downloads as a zip', [zip.status, zip.type, zip.disp]);
  const dir = mkdtempSync(join(process.env.E2E_TMP || tmpdir(), 'fedmove-'));
  const file = join(dir, 'verhuizing.zip');
  writeFileSync(file, Buffer.from(zip.b64, 'base64'));

  // ---- B: the admin receives the band ----
  const B = await page(B_BASE);
  await B.join(INV_B, 'Beheerder');
  const offer = await call(B, 'POST', '/api/account/admin-offer', { accept: true });
  check(offer.status === 204 || offer.status === 200, 'B: the first lid becomes admin', offer);
  await B.go('/beheer');
  await B.until(`return !!document.querySelector('#admWrap [data-tab=federatie]')`);
  await B.ev(`document.querySelector('#admWrap [data-tab=federatie]').click()`);
  check(await B.until(`return document.getElementById('fedForm')&&!document.querySelector('#fedForm [name=on]').checked`), 'B: Beheer → Federatie, off by default');
  // A tampered file is refused first.
  const bad = join(dir, 'kapot.zip');
  writeFileSync(bad, Buffer.from(zip.b64, 'base64').map((x, i, a) => i === a.length - 200 ? x ^ 1 : x));
  const pick = async f => {
    const { root } = await B.send('DOM.getDocument', { depth: -1 });
    const { nodeId } = await B.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#fedFile' });
    await B.send('DOM.setFileInputFiles', { nodeId, files: [f] });
  };
  await pick(bad);
  await B.click('#fedImport');
  check(await B.until(`return document.querySelector('#fedImported [role=alert]')?.textContent`), 'B: a damaged file is refused');
  await pick(file);
  await B.click('#fedImport');
  const address = await B.until(`return document.getElementById('fedAddress')?.value`, 10000);
  const link = await B.ev(`return document.getElementById('fedLink')?.value`);
  check(address === `${B_BASE}/b/${slug}` && link?.startsWith(B_BASE + '/i/'), 'B: the band arrived; new address and a start link', [address, link, await B.ev(`return document.getElementById('fedImported')?.textContent`)]);

  // The band joins B and finds its song with both revisions.
  const N = await page(B_BASE);
  await N.join(link, 'Anna');
  const songs = await N.ev(`return (await (await fetch('/api/songs')).json()).map(s=>s.title)`);
  check(songs.includes('Verhuislied'), 'B: the band finds its song', songs);
  const id = await N.ev(`return (await (await fetch('/api/songs')).json()).find(s=>s.title==='Verhuislied').id`);
  const revs = await N.ev(`return (await (await fetch('/api/songs/${id}/revisions')).json()).length`);
  check(revs === 2, 'B: with its two revisions', revs);
  await N.go('/liedjes');
  check(await N.until(`return document.body.textContent.includes('Verhuislied')`), 'B: the song shows in Liedjes');

  // ---- A: Verhuisd naar ----
  await A.send('Page.bringToFront');
  await A.type('#mvTo', address);
  await A.click('#mvGo');
  await sleep(200);
  await A.click('#mvGo');
  check(await A.until(`return document.getElementById('mvDone')?.textContent.includes('Verhuisd naar')`), 'A: Verhuisd naar is recorded');
  check(await A.until(`const b=document.getElementById('bandMovedBar');return b&&!b.hidden&&b.textContent.includes(${JSON.stringify(address)})`), 'A: members see the notice');
  const write = await call(A, 'POST', '/api/songs', { body: 'Title: Nog een\n\n[Couplet]\nC\nla' });
  check(write.status === 403 && write.j?.moved, 'A: the moved band is read-only here', write);

  // ---- an old link on A redirects to B ----
  const res = await fetch(`${A_BASE}/b/${slug}/liedjes`, { redirect: 'manual' });
  check(res.status === 302 && res.headers.get('location') === `${address}/liedjes`, 'A: the old band link answers 302 to B', [res.status, res.headers.get('location')]);
  const V = await page(A_BASE);
  await V.send('Page.navigate', { url: `${A_BASE}/b/${slug}/liedjes` });
  const landed = await V.until(`return location.origin===${JSON.stringify(B_BASE)}&&location.pathname`, 8000);
  check(landed === `/b/${slug}/liedjes`, 'A: a visitor opening the old link lands on B', landed);
  check((await wellKnown(A_BASE)).federation === 'off', 'A: federation stays off (nothing was sent between servers)');
  finish();
} catch (e) { finish(e) }
