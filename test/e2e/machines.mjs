// Beheer → Machines (M05-1): one page with a card per machine (this server,
// the processing machine and the storage machine), "Wat staat waar" and
// "Wat draait waar". The processing machine is the real loopback stems
// listener fed with synthetic status; the storage machine's report is a
// fixture in the page (as in jobs.mjs); the catalogue location uses the
// in-process stand-in (-fake-catalogue-worker). The Server tab keeps only
// status, Partijen policy, queue and settings; Overzicht and Server inrichten
// link to the Machines anchors. 1440 and 390 px.
// usage: node test/e2e/machines.mjs <baseURL> <setup invite> <akkoord binary> <db>   (see run.sh)
import { readFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { page, check, finish, sleep } from './cdp.mjs';
const [base, invite, bin, db] = process.argv.slice(2);
const sql = q => execFileSync('sqlite3', ['-cmd', '.timeout 5000', db, q], { encoding: 'utf8' }).trim();
const shots = process.env.E2E_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

try {
  const p = await page(base);
  await p.join(invite, 'Anna');
  execFileSync(bin, ['admin', 'grant', '-account', sql('SELECT min(id) FROM accounts'), '-data', db]);

  // The processing machine reports over the loopback listener.
  const key = readFileSync(db + '.token', 'utf8'), worker = '127.0.0.1:' + (+new URL(base).port + 1);
  const send = (route, payload) => fetch('http://' + worker + route, {
    method: 'POST', headers: { Authorization: 'Bearer ' + key, 'X-Model': 'mel-ht-v1' }, body: JSON.stringify(payload) });
  const device = { id: 'cpu', reason: '', busy: 10, encode: 0, decode: 0, free: 8192, week: Array(168).fill(5) };
  check((await send('/status', { version: 'v2026.12.18.1', model: 'ready', device: 'cpu', slot: 3, active: false, short: false, progress: 0, devices: [device] })).ok,
    'the processing machine reports its status');

  // Storage machine and processing states as page fixtures.
  await p.go('/beheer');
  await p.ev(`window.realFetch=window.fetch;
    window.storageMachine={version:'v2026.12.18.1',enabled:true,connected:true,healthy:true,ready:true,revoked:false,session:'fixture',encrypted:true,
      trust:{app_expires:Date.now()/1000+86400*90,worker_expires:Date.now()/1000+86400*90,fingerprint:'b2'.repeat(32)},remote_only:false,
      seen:Date.now()/1000,expires:Date.now()/1000+86400*90,free:2**40,used:2**36,cache:2**29,limit:30*2**30,missing:0,unknown:0};
    window.fetch=async(path,options)=>{
      const r=await window.realFetch.call(window,path,options);
      if(path==='/api/admin/health'&&r.ok&&window.stemsState){
        const h=await r.json();
        if(window.stemsState==='paused'){h.stems=null;h.stems_worker.paused=true}
        if(window.stemsState==='stale'){h.stems=null;h.stems_worker.stale=true;h.stems_worker.seen-=120}
        return Response.json(h);
      }
      if(path!=='/api/admin/storage'||(options?.method||'GET')!=='GET'||!r.ok||!window.storageMachine)return r;
      return Response.json({...await r.json(),worker:window.storageMachine});
    }`);

  // ---- Overzicht points at Machines ----
  check(await p.until(`return !!document.querySelector('#admSummary a[href*="tab=machines"][href*="admCompute"]') &&
    !!document.querySelector('#admSummary a[href*="tab=machines"][href*="admMirror"]')`, 10000), 'Overzicht: both machines link to the Machines page');
  check(await p.until(`return document.querySelector('#admSetup [data-journey=partijen] [data-setup-action]')?.getAttribute('href').includes('tab=machines')`),
    'Server inrichten: Bewerkingen en Partijen opens Machines');
  check(await p.ev(`return document.querySelector('#admSetup [data-journey=partijen] h4')?.textContent==='Bewerkingen en Partijen'`), 'Server inrichten speaks of machines');

  // ---- the Machines page ----
  await p.ev(`document.querySelector('#admWrap [data-tab=machines]').click()`);
  const cards = `return ['admThis','admCompute','admMirror'].map(id=>document.querySelector('#'+id+' .admpill')?.textContent).join('|')`;
  check(await p.until(`return /^Draait\\|(Verbonden|In rust)\\|Verbonden$/.test((()=>{${cards}})())`, 10000), 'three machine cards with one state each', await p.ev(cards));
  check(await p.ev(`const t=document.querySelector('#admThis').textContent;return t.includes('Deze server')&&t.includes('Bewaart')&&t.includes('database en sleutels')&&t.includes('Maakt')`),
    'Deze server says what it keeps and makes');
  check(await p.until(`const t=document.querySelector('#admCompute').textContent;return t.includes('Bewerkingsmachine')&&t.includes('v2026.12.18.1')&&t.includes('Biedt')&&t.includes('Partijen maken')`),
    'the processing machine names version and offers');
  check(await p.ev(`const t=document.querySelector('#admMirror').textContent;return t.includes('Opslagmachine')&&t.includes('v2026.12.18.1')&&t.includes('Akkoord versleutelt')&&!!document.querySelector('#admMirror [data-revoke]')`),
    'the storage machine names version, protection and the revoke action');
  check(await p.until(`return !!document.querySelector('#admLoad:not([hidden]) #admStemList')`), 'device load sits in the processing machine card');
  check(await p.until(`const v=k=>document.querySelector('[data-where='+k+'] [data-value]')?.textContent||'';
    return v('recordings').startsWith('Op deze server')&&v('catalogue')==='Op deze server'&&v('media').startsWith('Op deze server')&&v('backups')==='Niet ingesteld'`),
    'Wat staat waar: recordings, media, catalogue and backups');
  check(await p.ev(`return !!document.querySelector('#admWhere #admStorage [name=policy]') && !!document.querySelector('#admWhere #admCatWhere [data-where-check]')`),
    'the storage choice and the catalogue move live under Wat staat waar');
  check(await p.until(`return !!document.querySelector('#admRuns [data-kind=peaks] select[data-mode]')&&!!document.querySelector('#admRuns [data-kind=probe] [data-stay]')&&
    document.querySelector('#admRuns [data-kind=peaks] [data-help]')?.textContent.length>10`), 'Wat draait waar: a choice per kind, a reason where there is none');
  check(await p.ev(`return !/werker/i.test(document.getElementById('admWrap').textContent)`), 'the Machines page never says werker');

  // In-page jumps from the cards and rows.
  await p.click('[data-where=catalogue] [data-jump]');
  check(await p.until(`return document.activeElement?.id==='admCatWhere'`), 'Wijzigen opens the catalogue location');
  await p.click('#admCatWhere [data-where-check]');
  check(await p.until(`return (document.querySelector('#admCatWhere [data-where-result]')?.textContent||'').length>5`), 'Controleren answers on the Machines page');

  // ---- state changes ----
  const state = async (role, expected, label) => {
    check(await p.until(`return document.querySelector('#${role} .admpill')?.textContent==='${expected}'`, 8000), label,
      await p.ev(`return document.querySelector('#${role} .admpill')?.textContent`));
  };
  await p.ev(`window.stemsState='paused'`);
  await p.click('#admLoad button');
  await state('admCompute', 'Gepauzeerd', 'processing machine paused');
  check(await p.ev(`return document.querySelector('#admCompute .admworkerhint')?.textContent.includes('make stems ACTION=resume')`), 'paused: says how to resume');
  await p.ev(`window.stemsState='stale'`);
  await p.click('#admLoad button');
  await state('admCompute', 'Contact verlopen', 'processing machine stale');
  await p.ev(`delete window.stemsState`);
  await p.click('#admLoad button');
  const refresh = () => p.click('#admStorage [data-refresh]');
  await p.ev(`window.storageMachine.revoked=true`);
  await refresh();
  await state('admMirror', 'Ingetrokken', 'storage machine revoked');
  await p.ev(`Object.assign(window.storageMachine,{revoked:false,connected:false,healthy:false,ready:false})`);
  await refresh();
  await state('admMirror', 'Contact verlopen', 'storage machine offline');
  await p.ev(`Object.assign(window.storageMachine,{connected:true,healthy:true,ready:true})`);
  await refresh();
  await state('admMirror', 'Verbonden', 'storage machine back');
  check(await p.until(`return (document.querySelector('[data-where=recordings] [data-value]')?.textContent||'').startsWith('Op deze server')`), 'the recordings row follows the storage report');
  await p.click('#admMirror [data-revoke]');
  check(await p.until(`return document.querySelector('.dlg[open]')?.textContent.includes('Bestanden blijven bewaard')`), 'revoking asks first');
  await p.click('.dlg[open] [type=button]');

  // ---- fits at 1440 and 390 ----
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await p.size(w, h);
    await sleep(200);
    check(await p.ev(`return vAdmin.scrollWidth<=vAdmin.clientWidth+1 && [...document.querySelectorAll('#admMachines .admcard,#admMachines button,#admMachines a,.admwhere,#admWhere button,#admWhere select,#admRuns select,#admRuns .admjump')]
      .every(e=>{const r=e.getBoundingClientRect();return !r.width||(r.right<=innerWidth+1&&r.left>=0&&e.scrollWidth<=e.clientWidth+1)})`), 'Machines fits at ' + w);
    if (w === 1440) check(await p.ev(`const t=[...document.querySelectorAll('#admMachines .admgrid>.admcard')].map(c=>c.getBoundingClientRect().top);return t.length===3&&t.every(v=>Math.abs(v-t[0])<2)`), 'three cards side by side at 1440');
    else check(await p.ev(`const r=document.querySelector('.admSelect select');return !!r&&r.value==='machines'&&r.getBoundingClientRect().width>0`), 'the mobile selector shows Machines at 390');
    if (shots) for (const id of ['admMachines', 'admWhere', 'admRuns']) {
      await p.ev(`document.getElementById('${id}').scrollIntoView({block:'start',behavior:'instant'})`);
      await sleep(120);
      await p.shot(`${shots}/machines-${id}-${w}.png`);
    }
  }
  await p.size(1440, 900);

  // ---- the Server tab keeps its own things only ----
  await p.ev(`document.querySelector('#admWrap [data-tab=server]').click()`);
  check(await p.until(`return !!document.querySelector('#admJobs [data-refresh]')&&!!document.querySelector('#admIndex')`, 10000), 'Server tab loaded');
  check(await p.ev(`return !document.querySelector('#admWorkers,#admStems,#admCatWhere,#admPlacement,#admStorage,#admCompute,#admMirror')&&!/Waar draait wat|Waar staat de catalogus|werker/i.test(document.getElementById('admWrap').textContent)`),
    'no worker grid, duplicate cards or placement left on the Server tab');
  check(await p.until(`return !!document.querySelector('#admIndex [data-where-line] a[href*="tab=machines"]')`), 'the catalogue card points to Machines for its location');
  await p.click('#admIndex [data-where-line] a');
  check(await p.until(`return location.search.includes('tab=machines')&&document.activeElement?.id==='admCatWhere'`, 10000), 'and opens the location on the Machines page');
  finish();
} catch (e) { finish(e) }
