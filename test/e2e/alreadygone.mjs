// Browser test: deleting what is already gone (UX §4an, batch 68 O20).
// The server answers 404 for an id that is gone, never existed or is another
// band's. A lid deletes a song, a setlist, a collectie and a leerlijst that a
// bandmate (or another tab) removed a moment before, before that change
// reached this tab: the app takes the 404 as "already gone", drops it, says
// it is removed and keeps working (the collectie sync carries on).
// "Elsewhere" is a request with this tab's own client id, so the live echo
// that would otherwise refresh the page first is dropped, as for a change
// that has not arrived yet.
// usage: node test/e2e/alreadygone.mjs <baseURL> <newBand>
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, INV] = process.argv.slice(2);
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
// Removed elsewhere: the live stream drops events carrying this tab's client id.
const elsewhere = (p, path) => p.ev(`return (await fetch(${JSON.stringify(path)},{method:'DELETE',headers:{'X-Akkoord':'1','X-Akkoord-Client':window.__cid||''}})).status`);
const path = `return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')`;
const toast = p => p.ev(`return document.getElementById('toast')?.textContent||''`);

try {
  const A = await newPage(BASE);
  await A.size(1440, 900);
  // Remember the tab's client id (sent on every api() call).
  await A.send('Page.addScriptToEvaluateOnNewDocument', { source: `{const of=window.fetch;window.fetch=function(u,o){const c=o&&o.headers&&o.headers['X-Akkoord-Client'];if(c)window.__cid=c;return of.apply(this,arguments)}}` });
  await A.join(INV, 'Anna');
  const me = (await call(A, 'GET', '/api/me')).j;
  const song = (await call(A, 'POST', '/api/songs', { body: 'Title: Weggewaaid\n\n[Couplet]\nAm\nla la la\n' })).j;
  const keep = (await call(A, 'POST', '/api/songs', { body: 'Title: Blijvertje\n\n[Couplet]\nC\nla la\n' })).j;
  const sl = (await call(A, 'POST', '/api/setlists', { name: 'Oude set', items: [{ song: keep.id }] })).j;
  const grip = n => ({ n, b: 1, f: [-1, 0, 2, 2, 1, 0], g: [0, 0, 2, 3, 1, 0] });
  const gx = (await call(A, 'POST', '/api/sheets', { name: 'Collectie X', chords: [grip('Am')], personal: false })).j;
  const gy = (await call(A, 'POST', '/api/sheets', { name: 'Collectie Y', chords: [grip('Am')], personal: false })).j;
  const learn = (await call(A, 'POST', '/api/leerlijsten', { member: me.id, song: keep.id })).status;
  check(song?.id && keep?.id && sl?.id && gx?.id && gy?.id && learn === 204, 'setup: a song, a setlist, two collecties and a leerlijst', { song, sl, gx, gy, learn });

  // ---- a song ----
  await A.go(`/liedjes/${song.id}`);
  await A.until(`return document.getElementById('sTitle')?.textContent.includes('Weggewaaid')`);
  check(!!(await A.ev('return window.__cid')), 'setup: the tab\'s client id is known');
  check(await elsewhere(A, `/api/songs/${song.id}`) === 204, 'song: removed elsewhere first');
  await A.click('#sInfo'); await A.click('.pop [data-a=del]'); await A.click('#inspB [data-a=del]');
  check(await A.until(`return document.getElementById('toast')?.textContent.includes('Verwijderd.')`), 'song: the app says Verwijderd., not that it failed', await toast(A));
  check(await A.until(`${path}==='/liedjes'&&![...document.querySelectorAll('#vSongs a,#vSongs li')].some(e=>e.textContent.includes('Weggewaaid'))`), 'song: gone from the list and the page', await A.ev(path));

  // ---- a setlist ----
  await A.go(`/setlijsten/${sl.id}`);
  check(await A.until(`return !!document.querySelector('#vSets .objmore')&&document.getElementById('vSets').textContent.includes('Oude set')`), 'setlist: the page with its ⋯ menu');
  check(await elsewhere(A, `/api/setlists/${sl.id}`) === 204, 'setlist: removed elsewhere first');
  await A.click('#vSets .objmore');
  await A.until(`return [...document.querySelectorAll('.pop [role=menuitem]')].some(b=>b.textContent.trim().startsWith('Verwijderen'))`);
  await A.ev(`[...document.querySelectorAll('.pop [role=menuitem]')].find(b=>b.textContent.trim().startsWith('Verwijderen')).click()`);
  await A.until(`return !!document.querySelector('dialog.dlg[open] button.pri')`);
  await A.click('dialog.dlg[open] button.pri');
  check(await A.until(`return document.getElementById('toast')?.textContent.includes('Setlijst verwijderd.')`), 'setlist: the app says Setlijst verwijderd., not Verwijderen mislukt.', await toast(A));
  check(await A.until(`return !document.querySelector('#vSets')?.textContent.includes('Oude set')`), 'setlist: gone from the page');

  // ---- a collectie (the local-first sync) ----
  await A.go('/grepen');
  await A.click('[data-gtab=coll]');
  check(await A.until(`const n=[...document.querySelectorAll('#gSets option')].map(o=>o.textContent);return n.some(t=>t.startsWith('Collectie X'))&&n.some(t=>t.startsWith('Collectie Y'))`), 'collectie: both band collecties pulled', await A.setNames());
  const pick = name => A.ev(`const s=document.getElementById('gSets'),o=[...s.options].find(o=>o.textContent.startsWith(${JSON.stringify(name)}));s.value=o.value;s.dispatchEvent(new Event('change',{bubbles:true}))`);
  await pick('Collectie X');
  check(await elsewhere(A, `/api/sheets/${gx.id}`) === 204, 'collectie: removed elsewhere first');
  await A.click('#gDel'); await A.click('#gDel');
  check(await A.until(`return ![...document.querySelectorAll('#gSets option')].some(o=>o.textContent.startsWith('Collectie X'))`), 'collectie: gone here too', await A.setNames());
  await sleep(1200); // the delete reached the server's 404
  // The sync carries on: a grip added to Collectie Y reaches the band.
  await pick('Collectie Y');
  await A.click('[data-gtab=lib]');
  await A.click('#gGrid .gb'); await sleep(200);
  await A.ev(`const s=document.querySelector('#inspB [data-to="coll"]'),o=[...s.options].find(o=>o.textContent.startsWith('Collectie Y'));if(o)s.value=o.value`);
  await A.click('#inspB [data-a=addcoll]');
  check(await A.until(`const s=await (await fetch('/api/sheets')).json();return s.find(x=>x.id===${gy.id})?.chords.length===2`, 6000), 'collectie: the next change still syncs (the 404 did not block the queue)',
    await A.ev(`return (await (await fetch('/api/sheets')).json()).map(s=>[s.name,s.chords.length])`));

  // ---- a leerlijst ----
  await A.go('/band/leden#leerlijst');
  check(await A.until(`return !!document.querySelector('[data-learn-rm="${me.id}"]')`), 'leerlijst: the list is in Leden');
  check(await elsewhere(A, `/api/leerlijsten/${me.id}`) === 204, 'leerlijst: removed elsewhere first');
  await A.click(`[data-learn-rm="${me.id}"]`); await A.click(`[data-learn-rm="${me.id}"]`);
  check(await A.until(`return !document.querySelector('[data-learn-rm="${me.id}"]')`), 'leerlijst: the row goes, no stale "Weg?"',
    await A.ev(`return document.getElementById('bLearn')?.textContent`));

  // The server side of the same contract.
  check((await call(A, 'DELETE', `/api/songs/${song.id}`)).status === 404, 'api: a deleted song answers 404');
  check((await call(A, 'GET', '/api/songs/999999/files')).status === 404, 'api: files of a song that never existed answer 404');
  finish();
} catch (e) { finish(e) }
