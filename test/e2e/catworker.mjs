// Browser test of the catalogue on the storage worker (DESIGN §9, "Catalogue
// on the worker") against a stand-in worker (-fake-catalogue-worker): the
// real worker catalogue service in process, with synthetic dataset
// downloads. Beheer moves the index local → worker; the switch waits for
// the canary queries; the local index goes only after a second click;
// Controleren reports the hits. With the worker paused, Liedje zoeken →
// Alleen lokaal says "Catalogus is nu niet bereikbaar"; back to local
// rebuilds and switches. Search answers at every step. Revoking the worker
// turns the catalogue off until an admin chooses Lokaal. Opnieuw proberen
// and Alles nu bijwerken reach the machine; a waiting move names the step
// it waits for. 1440 and 390 px.
// usage: node test/e2e/catworker.mjs <baseURL> <setup invite> <akkoord binary> <db>   (see run.sh)
import { execFileSync } from 'node:child_process';
import { writeFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { page, check, finish, sleep } from './cdp.mjs';
const [BASE, INV, BIN, DB] = process.argv.slice(2);
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const pause = resolve(DB) + '.catalogue-worker.paused';
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const search = p => call(p, 'POST', '/api/catalogue/search', { artist: 'De Proefband', title: 'Maan in mei' });
const answers = async (p, label) => {
  const r = await search(p);
  check(r.status === 200 && r.j.results.length === 1 && r.j.results[0].isrc === 'NLAKK2600001' && !r.j.catalogue, 'search answers: ' + label, r);
};
const card = '#admCatWhere';
const text = p => p.ev(`return document.querySelector('${card}')?.textContent||''`);
const fits = async (p, label) => {
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await p.size(w, h);
    await sleep(200);
    check(await p.ev(`const c=document.querySelector('${card}');const r=c.getBoundingClientRect();
      return r.width>0 && c.scrollWidth<=c.clientWidth+1 && r.right<=innerWidth+1 &&
        [...c.querySelectorAll('button')].every(b=>{const q=b.getBoundingClientRect();return q.right<=r.right+1&&q.height>=30})`), `${label}: the card fits at ${w}px`);
  }
  await p.size(1440, 900);
};

try {
  const A = await page(BASE);
  await A.join(INV, 'Anna');
  const id = /^(\d+)\s/m.exec(cli('list', '-q', 'Anna').split('\n').slice(1).find(l => l.includes('Anna')) ?? '')?.[1];
  cli('grant', '-account', id);

  // ---- a local index first (the real build, synthetic download) ----
  const status = await call(A, 'GET', '/api/admin/catalogue');
  check(status.status === 200 && status.j.location.where === 'local' && status.j.location.offered, 'admin: the stand-in worker offers the catalogue', status.j?.location);
  const put = await call(A, 'PUT', '/api/admin/catalogue', { ...status.j.config, musicbrainz: true });
  check(put.status === 200, 'admin: MusicBrainz enabled');
  check(await A.until(`const r=await fetch('/api/admin/catalogue');const j=await r.json();return j.datasets[0].rows===2`, 20000), 'local build finished');
  await answers(A, 'local');

  // ---- Beheer: local → worker ----
  await A.go('/beheer');
  await A.until(`return !!document.querySelector('#admWrap [data-tab=machines]')`);
  await A.ev(`document.querySelector('#admWrap [data-tab=machines]').click()`);
  check(await A.until(`const t=document.querySelector('${card}')?.textContent||'';return t.includes('Lokaal')&&t.includes('lokale index')&&!!document.querySelector('${card} [data-where-go]')&&!!document.querySelector('#admMachineCards [data-machine=app] [data-row="class:catalogue"] ${card}')`, 10000), 'Beheer: the catalogue box sits in Deze server\'s Catalogus row, Lokaal with the move available', await text(A));
  await fits(A, 'local');
  await A.click(`${card} [data-where-go]`);
  check(await A.until(`const p=document.querySelector('${card} [data-where-preview]');return !p.hidden&&p.textContent.includes('downloadt')&&p.textContent.includes('lokale index tot de opslagmachine klaar is')`), 'move: the preview names the download, the budget and the local fallback', await text(A));
  await A.click(`${card} [data-where-confirm]`);
  await answers(A, 'while the worker builds');
  check(await A.until(`const t=document.querySelector('${card}')?.textContent||'';return t.includes('Op de opslagmachine')&&!t.includes('Wordt gebouwd')`, 25000), 'move: switched after the canary queries', await text(A));
  await answers(A, 'on the worker');
  check((await call(A, 'GET', '/api/admin/catalogue')).j.location.local_bytes > 0, 'move: the local index stays after the switch');

  await A.click(`${card} [data-where-check]`);
  check(await A.until(`return document.querySelector('${card} [data-where-result]').textContent.includes('Controle: 2 van 2 gevonden')`), 'Controleren: both canary queries hit', await text(A));

  // ---- the local index goes only after a second click ----
  await A.click(`${card} [data-where-remove]`);
  check(await A.until(`return document.querySelector('${card} [data-where-remove]').textContent.startsWith('Zeker weten?')`), 'remove: the first click asks again');
  check((await call(A, 'GET', '/api/admin/catalogue')).j.location.local_bytes > 0, 'remove: nothing removed after one click');
  await fits(A, 'worker');
  await A.click(`${card} [data-where-remove]`);
  check(await A.until(`return !document.querySelector('${card} [data-where-remove]')&&(document.querySelector('${card}')?.textContent||'').includes('Op de opslagmachine')`), 'remove: done after the second click', await text(A));
  check((await call(A, 'GET', '/api/admin/catalogue')).j.location.local_bytes === 0, 'remove: the local index is gone');
  await answers(A, 'after removing the local index');

  // ---- Opnieuw proberen and Alles nu bijwerken reach the machine ----
  check((await call(A, 'POST', '/api/admin/catalogue/retry', { id: 'musicbrainz' })).status === 202, 'retry: Opnieuw proberen goes to the machine that builds the index');
  check((await call(A, 'POST', '/api/admin/catalogue/retry', { id: 'choco' })).status === 400, 'retry: a dataset that is off is refused');
  check((await call(A, 'POST', '/api/admin/catalogue/refresh', {})).status === 202, 'refresh: Alles nu bijwerken goes to the machine');
  check((await A.ev(`const r=await fetch('/api/admin/catalogue/retry',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"id":"musicbrainz"}'});return r.status`)) === 403, 'retry: refused without the CSRF header');
  await answers(A, 'after the retry');

  // ---- a move that waits says for what (stubbed: a real build takes hours) ----
  const real = (await call(A, 'GET', '/api/admin/catalogue')).j;
  const T = Math.floor(Date.now() / 1000);
  const waiting = { ...real, location: { ...real.location, where: 'local', pending: 'worker', machine: 'Zolderkast', worker: { ...real.location.worker, datasets: real.location.worker.datasets.map(d => d.id === 'musicbrainz'
    ? { ...d, rows: 0, last: 0, running: true, progress: { phase: 'import', step: 4, steps: 7, done: 86, total: 100, started: T - 600, phase_started: T - 300, moved: T } } : d) } } };
  await A.ev(`window.__cat=${JSON.stringify(waiting)};const o=window.fetch;window.fetch=(u,opt)=>{if(String(u).endsWith('/api/admin/catalogue')&&(!opt||!opt.method||opt.method==='GET'))
    return Promise.resolve(new Response(JSON.stringify(window.__cat),{status:200,headers:{'Content-Type':'application/json'}}));return o(u,opt)}`);
  await A.ev(`document.querySelector('#admWrap [data-tab=inrichten]').click()`);
  await A.ev(`document.querySelector('#admWrap [data-tab=machines]').click()`);
  check(await A.until(`return document.querySelector('${card} [data-where-wait]')?.textContent==='Verhuizing wacht tot de catalogus op machine Zolderkast klaar is (importeren 86 %).'`, 10000),
    'move: the card says it waits for the build on the named machine, with the step and share', await text(A));
  check(!/S3|temporarily/.test(await text(A)), 'move: no storage error in the card');
  await A.ev(`document.querySelector('#admWrap [data-tab=inrichten]').click()`);
  check(await A.until(`const t=document.querySelector('#admIndex [data-where-line]')?.textContent||'';return t.includes('verhuist naar machine Zolderkast')&&t.includes('(importeren 86 %)')`, 10000),
    'Server: the catalogue card says once where it lives and what the move waits for', await A.ev(`return document.querySelector('#admIndex')?.textContent.slice(0,400)`));
  await A.go('/beheer');
  await A.until(`return !!document.querySelector('#admWrap [data-tab=machines]')`);
  await A.ev(`document.querySelector('#admWrap [data-tab=machines]').click()`);
  await A.until(`return !!document.querySelector('${card} [data-where-remove]')||(document.querySelector('${card}')?.textContent||'').includes('Op de opslagmachine')`, 10000);

  // ---- worker unreachable: Alleen lokaal says so, it is not "no results" ----
  writeFileSync(pause, '');
  check((await call(A, 'POST', '/api/admin/catalogue/retry', { id: 'musicbrainz' })).status === 503, 'retry: an unreachable machine says so');
  const down = await search(A);
  check(down.j?.catalogue === 'unreachable' && down.j.results.length === 0, 'outage: search reports unreachable', down.j);
  await A.go('/liedjes');
  await A.click('#sAdd');
  await A.ev(`[...document.querySelectorAll('.pop.ctx [role=menuitem]')].find(b=>b.textContent.startsWith('Opzoeken')).click()`);
  await A.until(`return document.querySelector('#songImport')?.open && !document.querySelector('#imLookup').hidden`);
  await A.type('#imLookup [name=title]', 'Maan in mei');
  await A.type('#imLookup [name=artist]', 'De Proefband');
  await A.click('#imChordFind');
  check(await A.until(`return document.querySelector('#imNotice').textContent.includes('Catalogus is nu niet bereikbaar')`, 8000), 'Liedje zoeken → Alleen lokaal: "Catalogus is nu niet bereikbaar"',
    await A.ev(`return document.querySelector('#imNotice').textContent+' | '+document.querySelector('#imLookup').textContent.slice(0,200)`));
  for (const w of [390, 1440]) {
    await A.size(w, w === 390 ? 844 : 900);
    await sleep(200);
    check(await A.ev(`const n=document.querySelector('#imNotice');const r=n.getBoundingClientRect();return r.width>0&&r.right<=innerWidth+1`), `outage: the notice is visible at ${w}px`);
  }
  rmSync(pause);
  await A.click('#imClose');

  // ---- back to local: the worker serves until the local canary passes ----
  await A.go('/beheer');
  await A.ev(`document.querySelector('#admWrap [data-tab=machines]').click()`);
  await A.until(`return !!document.querySelector('${card} [data-where-back]')`, 10000);
  await A.click(`${card} [data-where-back]`);
  check(await A.until(`const t=document.querySelector('${card}')?.textContent||'';return t.includes('Lokaal')&&!t.includes('Wordt weer lokaal')`, 25000), 'back: switched to the rebuilt local index', await text(A));
  await answers(A, 'local again');

  // ---- revocation: off until an admin chooses, no automatic rebuild ----
  await A.click(`${card} [data-where-go]`);
  await A.click(`${card} [data-where-confirm]`);
  check(await A.until(`const t=document.querySelector('${card}')?.textContent||'';return t.includes('Op de opslagmachine')&&!t.includes('Wordt gebouwd')`, 25000), 'again on the worker', await text(A));
  check((await call(A, 'POST', '/api/admin/catalogue/fake-revoke', {})).status === 204, 'revoke: the stand-in worker is revoked');
  await sleep(2500);
  const off = await call(A, 'GET', '/api/admin/catalogue');
  check(off.j.location.where === 'off' && !off.j.location.pending && !off.j.datasets.some(d => d.running), 'revoke: the catalogue is off and nothing rebuilds by itself', off.j.location);
  const none = await search(A);
  check(none.j?.catalogue === 'off' && none.j.results.length === 0 && none.j.warnings?.[0]?.includes('beheerder'), 'revoke: search says the catalogue is off', none.j);
  await A.go('/beheer');
  await A.ev(`document.querySelector('#admWrap [data-tab=machines]').click()`);
  check(await A.until(`const t=document.querySelector('${card}')?.textContent||'';return t.includes('kies waar de catalogus staat')&&t.includes('online diensten')&&!!document.querySelector('${card} [data-where-local]')&&!document.querySelector('${card} [data-where-go]')&&!document.querySelector('${card} :disabled')`, 10000), 'Beheer: the card asks for a location; the revoked worker is not offered', await text(A));
  await fits(A, 'off');
  await A.click(`${card} [data-where-local]`);
  check(await A.until(`const t=document.querySelector('${card}')?.textContent||'';return t.includes('Lokaal')&&!t.includes('kies waar')`, 10000), 'choose: Lokaal gebruiken', await text(A));
  await answers(A, 'local after the choice');
  const log = await call(A, 'GET', '/api/admin/log');
  const steps = JSON.stringify(log.j);
  check(['move worker', 'location worker', 'check', 'remove local', 'move local', 'location local', 'location off (revoked)', 'choose local'].every(s => steps.includes(s)), 'audit: every step is in the admin log');
} catch (e) { finish(e) }
finish();
