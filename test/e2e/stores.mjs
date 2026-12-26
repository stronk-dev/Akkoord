// S3 and a recordings machine together (M65; band leader's decision,
// 25 Dec 2026: "Ja, per soort of band"). A server with an S3 bucket and
// the machine listener links a real machine (kelder) and gives it
// class:recordings. Beheer → Machines → Opslag van opnames then shows a
// Versleuteling block per store (kelder, S3), each with its own switch,
// and "Waar originelen buiten deze server staan" with the server's choice
// and one per band. The server keeps the default (new originals on
// kelder); band Rood picks In S3 in the band row. A recording of the
// first band lands on kelder only; one of Rood lands sealed in the bucket
// only, and both play. The per-band line counts Rood's copy in S3, and
// the S3 usage block shows it. Switching S3's encryption leaves kelder's
// alone. 1440 and 390 px, light and dark.
// usage: node test/e2e/stores.mjs <baseURL> <setup invite> <akkoord binary> <db> <second band invite>   (see runner.mjs)
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { page, check, finish, sleep } from './cdp.mjs';
const [base, invite, bin, db, invite2] = process.argv.slice(2);
const sql = q => execFileSync('sqlite3', ['-cmd', '.timeout 5000', db, q], { encoding: 'utf8' }).trim();
const admin = (...args) => execFileSync(bin, ['admin', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const bucket = join(db + '.s3', 'akkoord', 'originals');
const SHOTS = process.env.E2E_SHOTS;
const box = '#admStorage';
const api = (p, method, path, body) => p.ev(`const r=await fetch('${path}',{method:'${method}',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? `JSON.stringify(${JSON.stringify(body)})` : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);

const machines = [];
function machine(code) {
  const dir = mkdtempSync(join(tmpdir(), 'akkoord-machine-'));
  const proc = spawn(bin, ['machine', '-state', join(dir, 'state'), '-join', join(dir, 'join'), '-store', join(dir, 'pool')],
    { env: { ...process.env, AKKOORD_MACHINE_CODE: code }, stdio: ['ignore', 'pipe', 'pipe'] });
  const m = { proc, dir, log: '' };
  proc.stdout.on('data', d => { m.log += d });
  proc.stderr.on('data', d => { m.log += d });
  machines.push(m);
  return m;
}
const cleanup = () => { for (const m of machines) { m.proc.kill('SIGTERM'); rmSync(m.dir, { recursive: true, force: true }) } };

const upload = (p, name) => p.ev(`const rate=8000,n=rate*3,b=new Uint8Array(44+n*2),v=new DataView(b.buffer),tag=(o,s)=>[...s].forEach((c,i)=>b[o+i]=c.charCodeAt(0));
  tag(0,'RIFF');v.setUint32(4,36+n*2,true);tag(8,'WAVE');tag(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);
  v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);tag(36,'data');v.setUint32(40,n*2,true);
  for(let i=0;i<n;i++)v.setInt16(44+i*2,Math.round(6000*Math.sin(2*Math.PI*330*i/rate)),true);
  let r=await (await fetch('/api/recordings',{method:'POST',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({name:'${name}',day:'2026-12-20',part:'avond',size:b.length,type:'audio/wav'})})).json();
  await fetch('/api/recordings/'+r.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
  r=await (await fetch('/api/recordings/'+r.id+'/complete',{method:'POST',headers:{'X-Akkoord':'1'}})).json();
  const sum=[...new Uint8Array(await crypto.subtle.digest('SHA-256',b))].map(x=>x.toString(16).padStart(2,'0')).join('');
  return {id:r.id,sum}`);
const plays = (p, r) => p.ev(`const res=await fetch('/api/recordings/${r.id}/audio');const b=new Uint8Array(await res.arrayBuffer());
  const sum=[...new Uint8Array(await crypto.subtle.digest('SHA-256',b))].map(x=>x.toString(16).padStart(2,'0')).join('');
  return res.ok&&sum==='${r.sum}'`);
// The verified copy of a recording: its target and key.
const copy = async id => {
  for (let i = 0; i < 120; i++) {
    const row = sql(`SELECT target||'|'||object_key FROM recording_copies WHERE recording_id=${id} AND s3_ok=1`);
    if (row) { const [target, key] = row.split('|'); return { target, key } }
    await sleep(250);
  }
  return null;
};
const shots = async (p, name, sel) => {
  for (const dark of [false, true]) for (const [w, h] of [[390, 844], [1440, 900]]) {
    await p.size(w, h);
    await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
    await sleep(300);
    check(await p.ev(`const b=document.querySelector('${sel}');if(!b)return false;b.scrollIntoView({block:'start'});const r=b.getBoundingClientRect();
      return r.width>0&&b.scrollWidth<=b.clientWidth+1&&[...b.querySelectorAll('select,button')].filter(e=>e.offsetParent).every(e=>{const x=e.getBoundingClientRect();return x.right<=r.right+1&&x.height>=32})`),
      `${name}: fits at ${w}px ${dark ? 'dark' : 'light'}, controls at least 32 px`);
    if (SHOTS) await p.shot(`${SHOTS}/stores-${name}-${w}-${dark ? 'dark' : 'light'}.png`);
  }
  await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await p.size(1440, 900);
};

try {
  const p = await page(base);
  await p.join(invite, 'Anna');
  admin('grant', '-account', sql('SELECT min(id) FROM accounts'), '-data', db);
  const first = +sql(`SELECT min(id) FROM workspaces`);

  // Before a machine holds recordings, S3 alone: no store choice.
  let r = await api(p, 'GET', '/api/admin/storage');
  check(r.status === 200 && !r.j.both && r.j.encryption?.store === 's3', 'S3 alone before a machine holds recordings', JSON.stringify(r.j?.encryption));

  // ---- link kelder and give it class:recordings ----
  r = await api(p, 'POST', '/api/admin/machines/codes', { name: 'kelder' });
  const kelder = machine(r.j.code);
  let mid = '';
  for (let i = 0; i < 100 && !mid; i++) { mid = sql(`SELECT id FROM machines WHERE name='kelder' AND state='active'`); if (!mid) await sleep(250) }
  check(!!mid, 'kelder enrolled', kelder.log);
  for (let i = 0; i < 100; i++) { if (sql(`SELECT offers_json FROM machines WHERE id='${mid}'`).includes('"pools":[{')) break; await sleep(250) }
  const rev = +sql(`SELECT rev FROM machines WHERE id='${mid}'`);
  r = await api(p, 'PUT', `/api/admin/machines/${mid}/duties`, { subject: 'class:recordings', on: true, rev });
  check(r.status === 200, 'kelder holds recordings', JSON.stringify(r.j));
  let ready = false;
  for (let i = 0; i < 120 && !ready; i++) { r = await api(p, 'GET', '/api/admin/storage'); ready = !!r.j?.worker?.ready && r.j.both; if (!ready) await sleep(250) }
  check(ready, 'both stores open: kelder ready beside S3', JSON.stringify(r.j?.worker));
  const session = r.j.worker.session;
  r = await api(p, 'PUT', '/api/admin/storage', { band: 0, policy: 'local+s3', session });
  check(r.status === 200, 'the server keeps a copy away from this server');

  // The second band.
  const p2 = await page(base);
  await p2.join(invite2, 'Ruud');
  const rood = +sql(`SELECT max(id) FROM workspaces`);

  // ---- Beheer: two encryption blocks and the store choice ----
  await p.go('/beheer?tab=machines');
  check(await p.until(`const s=document.querySelector('${box} [data-seal="machine"]'),t=document.querySelector('${box} [data-seal="s3"]');
    return !!s&&!!t&&s.textContent.includes('Versleuteling · kelder')&&t.textContent.includes('Versleuteling · S3')&&s.dataset.on==='1'&&t.dataset.on==='1'`, 20000),
    'Versleuteling per store: kelder and S3, both Aan', await p.ev(`return document.querySelector('${box}')?.textContent`));
  check(await p.until(`const b=document.querySelector('${box} [data-stores]');return !!b&&b.textContent.includes('Waar originelen buiten deze server staan')&&b.textContent.includes('kelder en S3')
    &&document.querySelector('${box} [data-store-form="0"] [name=store]').selectedOptions[0].textContent==='Nieuwe op kelder, wat er staat blijft staan'`),
    'the store choice names kelder and S3, the server without a choice keeps new originals on kelder');
  check(await p.ev(`return [...document.querySelectorAll('${box} [data-store-form="0"] option')].map(o=>o.textContent).join('|')`) === 'Nieuwe op kelder, wat er staat blijft staan|Op kelder|In S3|Op kelder, bij vol naar S3',
    'the server\'s options: kelder, S3, kelder with S3 when full');
  await shots(p, 'choice', `${box} [data-stores]`);

  // Rood: In S3, in the band row.
  await p.ev(`const f=document.querySelector('${box} [data-store-form="band"]');const s=f.querySelector('[name=band]');s.value='${rood}';s.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await p.until(`return document.querySelector('${box} [data-store-form="band"] [name=store]')?.selectedOptions[0].textContent==='Zoals de server: Nieuwe op kelder, wat er staat blijft staan'`),
    'a band without its own choice follows the server');
  await p.ev(`const s=document.querySelector('${box} [data-store-form="band"] [name=store]');s.value='s3';s.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await p.until(`return !document.querySelector('${box} [data-store-form="band"] button[type=submit]').hidden`), 'Opslaan shows once the choice differs');
  await p.click(`${box} [data-store-form="band"] button[type=submit]`);
  let saved = '';
  for (let i = 0; i < 40 && saved !== 's3'; i++) { saved = sql(`SELECT store FROM storage_choices WHERE workspace_id=${rood}`); if (saved !== 's3') await sleep(250) }
  check(saved === 's3' && sql(`SELECT detail FROM admin_log WHERE action='storage_store' ORDER BY id DESC LIMIT 1`) === 's3', 'Rood keeps its originals in S3, in the audit log');

  // ---- where each band's original lands ----
  const a = await upload(p, 'Kelderopname');
  const b = await upload(p2, 'Roodopname');
  const ca = await copy(a.id), cb = await copy(b.id);
  check(ca?.target.startsWith('worker-') && !existsSync(join(bucket, ca.key)), 'the first band\'s original is on kelder only', JSON.stringify(ca));
  const obj = cb && existsSync(join(bucket, cb.key)) ? readFileSync(join(bucket, cb.key)) : null;
  check(!!obj && !cb.target.startsWith('worker-') && obj.subarray(0, 8).toString() === 'AKVLT001', 'Rood\'s original is in the bucket, sealed', JSON.stringify(cb));
  check(readdirSync(bucket).length === 1, 'the bucket holds Rood\'s original only');
  check(await plays(p, a) && await plays(p2, b), 'both play back unchanged');

  // ---- the counts per store ----
  await p.go('/beheer?tab=machines');
  check(await p.until(`return document.querySelector('${box} [data-s3-usage]')?.textContent.includes('1 van 2')||document.querySelector('${box} [data-s3-usage]')?.textContent.includes('1 ')`, 20000),
    'In S3 · alle bands counts Rood\'s copy', await p.ev(`return document.querySelector('${box} [data-s3-usage]')?.textContent`));
  await p.ev(`const s=document.querySelector('${box} [data-store-form="band"] [name=band]');s.value='${rood}';s.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await p.until(`return document.querySelector('${box} [data-store-form="band"] [name=store]')?.value==='s3'`), 'Rood\'s row shows its own choice');
  await shots(p, 'counts', box);

  // ---- each store its own switch ----
  // Off takes two taps. The box can be drawn again between them (here: kelder's count finishing): the
  // switch drawn anew stays armed, so the second tap still switches off.
  await p.ev(`const b=document.querySelector('${box} [data-seal="s3"] [data-seal-switch]');window.__sw=b;b.click()`);
  check(await p.until(`return !!document.querySelector('${box} [data-seal="s3"] [data-seal-switch][data-armed]')`, 5000), 'the first tap arms S3\'s switch');
  await p.click(`${box} [data-seal="machine"] [data-seal-recount]`);
  const redrawn = await p.until(`return !window.__sw.isConnected&&!!document.querySelector('${box} [data-seal="s3"] [data-seal-switch]')`, 3500);
  if (redrawn) check(await p.ev(`return !!document.querySelector('${box} [data-seal="s3"] [data-seal-switch][data-armed]')`), 'the box drew again: S3\'s switch is still armed',
    await p.ev(`return document.querySelector('${box} [data-seal="s3"] [data-seal-switch]')?.outerHTML`));
  else console.log('note: the box did not draw again within the arming time');
  await p.click(`${box} [data-seal="s3"] [data-seal-switch]`);
  check(await p.until(`return document.querySelector('${box} [data-seal="s3"]')?.dataset.on==='0'&&document.querySelector('${box} [data-seal="machine"]')?.dataset.on==='1'`, 15000),
    'switching S3 off leaves kelder\'s encryption on');
  check(sql(`SELECT detail FROM admin_log WHERE action='storage_encryption' ORDER BY id DESC LIMIT 1`) === 's3 off', 'the S3 switch is logged for S3');
  await p.click(`${box} [data-seal="s3"] [data-seal-switch]`);
  check(await p.until(`return document.querySelector('${box} [data-seal="s3"]')?.dataset.on==='1'`, 15000), 'S3 on again');
  void first;
} catch (e) {
  check(false, 'stores journey', e?.stack || String(e));
} finally { cleanup() }
finish();
