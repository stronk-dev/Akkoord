// Beheer → Machines → Vervangen door… (E68, M05 §3.6/3.7): a storage
// machine hands every duty to another one without the app host ever
// needing room for what it holds. kelder keeps the originals of a
// recording, a photo and a video only on itself (Alleen hier), so this
// server has no copy at all, and the sealed database backups. Before a
// second machine exists the dialog says who could take over. With nas
// linked, the preview names what goes, how much, nas's free space, the
// backups going over sealed and that this server stores nothing meanwhile.
// A file that does not match on kelder stops the switch with that count
// and Opnieuw proberen or Stoppen; nothing changes for the band. After
// Stoppen nas's card shows the copies left there with Kopieën opruimen,
// which deletes them. While kelder is frozen the card shows the copy
// waiting; afterwards it goes on. After the move nas holds recordings and
// backups, every original reads byte for byte from nas, a restore drill
// opens a moved snapshot, kelder has no duty left, the CLI's status says
// so, and Uitfaseren works without bringing anything back. 1440 and 390 px.
// usage: node test/e2e/machinereplace.mjs <baseURL> <setup invite> <akkoord binary> <db>   (see run.sh)
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { page, check, finish, sleep } from './cdp.mjs';
import { uploadClip } from './video-zuinig.mjs';
const [base, invite, bin, db] = process.argv.slice(2);
const sql = q => execFileSync('sqlite3', ['-cmd', '.timeout 5000', db, q], { encoding: 'utf8' }).trim();
const cli = (...args) => execFileSync(bin, ['admin', 'machine', ...args, '-data', db], { encoding: 'utf8' });
const shots = process.env.E2E_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

const machines = [];
function machine(name) {
  const { code } = JSON.parse(cli('code', '-name', name, '-ttl', '10m', '-json'));
  const dir = mkdtempSync(join(tmpdir(), 'akkoord-machine-'));
  const proc = spawn(bin, ['machine', '-state', join(dir, 'state'), '-join', join(dir, 'join'), '-store', join(dir, 'pool')],
    { env: { ...process.env, AKKOORD_MACHINE_CODE: code }, stdio: ['ignore', 'pipe', 'pipe'] });
  const m = { proc, dir, name, log: '', pool: join(dir, 'pool') };
  proc.stdout.on('data', d => { m.log += d });
  proc.stderr.on('data', d => { m.log += d });
  machines.push(m);
  return m;
}
// Committed objects in a machine's store (any depth: the store keeps them in a folder of its own).
const objects = dir => {
  const out = [];
  const walk = d => { if (!existsSync(d)) return; for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) { if (!(d === dir && e.name === 'backups')) walk(p) } else if (e.name.endsWith('.object')) out.push(p) } };
  walk(dir);
  return out;
};
const wait = async (ok, n = 120, ms = 250) => { for (let i = 0; i < n; i++) { if (await ok()) return true; await sleep(ms) } return false };
const cleanup = () => { for (const m of machines) { try { m.proc.kill('SIGCONT') } catch {} m.proc.kill('SIGTERM'); rmSync(m.dir, { recursive: true, force: true }) } };

try {
  const p = await page(base);
  await p.join(invite, 'Anna');
  execFileSync(bin, ['admin', 'grant', '-account', sql('SELECT min(id) FROM accounts'), '-data', db]);
  const box = id => `#admMachines [data-machine="${id}"]`;
  const rec = id => `${box(id)} [data-row="class:recordings"]`;
  const status = id => `${box(id)} [data-replace]`;
  const fits = async (sel, label) => {
    for (const [w, h] of [[1440, 900], [390, 844]]) {
      await p.size(w, h);
      await sleep(250);
      check(await p.ev(`const d=document.querySelector('${sel}');if(!d)return false;const r=d.getBoundingClientRect();
        return r.left>=0&&r.right<=innerWidth+1&&d.scrollWidth<=d.clientWidth+1&&[...d.querySelectorAll('button,input,label')].every(e=>{const q=e.getBoundingClientRect();return !q.width||q.right<=innerWidth+1&&(e.tagName!=='BUTTON'||q.height>=40)})`), `${label} fits at ${w}px`);
      if (shots) await p.shot(`${shots}/machinereplace-${label.replace(/\W+/g, '-')}-${w}.png`);
    }
    await p.size(1440, 900);
  };

  // ---- kelder holds every original, only there ----
  const kelder = machine('kelder');
  const kid = await (async () => { for (let i = 0; i < 80; i++) { const id = sql(`SELECT id FROM machines WHERE name='kelder'`); if (id && JSON.parse(cli('list', '-json')).some(m => m.name === 'kelder' && m.fresh)) return id; await sleep(250) } return '' })();
  check(!!kid, 'kelder is linked', kelder.log);
  await p.go('/beheer?tab=machines');
  await p.until(`return !!document.querySelector('${rec(kid)} input[value=copy]')`, 15000);
  await p.click(`${rec(kid)} input[value=copy]`);
  await p.until(`return !!document.querySelector('#admStoragePlan[open] .pri')`);
  await p.click('#admStoragePlan .pri');
  check(await p.until(`return document.querySelector('${rec(kid)}')?.dataset.mode==='copy'`, 15000), 'Kopie hier on kelder');
  // Alleen hier needs kelder's first inventory: review again until it is there.
  let asked = false;
  for (let i = 0; i < 20 && !asked; i++) {
    await p.until(`return !!document.querySelector('${rec(kid)} input[value=only]')&&!document.querySelector('#admStoragePlan')`, 10000);
    await p.click(`${rec(kid)} input[value=only]`);
    await p.until(`return !!document.querySelector('#admStoragePlan[open]')`, 10000);
    asked = await p.ev(`return !!document.querySelector('#admStoragePlan[open] input[name=backup]')`);
    if (!asked) { await p.click('#admStoragePlan [data-cancel]'); await sleep(1000) }
  }
  check(asked, 'Alleen hier asks for the backup acknowledgement', await p.ev(`return document.querySelector('#admStoragePlan')?.textContent`));
  await p.click('#admStoragePlan input[name=backup]');
  await p.click('#admStoragePlan .pri');
  check(await p.until(`return document.querySelector('${rec(kid)}')?.dataset.mode==='only'`, 15000), 'Alleen hier on kelder');

  // A recording, a photo and a video: each only on kelder afterwards.
  const tmp = mkdtempSync(join(tmpdir(), 'replace-'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-ac', '1', '-ar', '16000', '-y', join(tmp, 'a.wav')]);
  const wav = readFileSync(join(tmp, 'a.wav')).toString('base64');
  rmSync(tmp, { recursive: true, force: true });
  const recId = await p.ev(`const b=Uint8Array.from(atob('${wav}'),c=>c.charCodeAt(0));const H={'Content-Type':'application/json','X-Akkoord':'1'};
    const r=await (await fetch('/api/recordings',{method:'POST',headers:H,body:JSON.stringify({name:'Repetitie',day:'2026-12-11',part:'avond',size:b.length,type:'audio/wav'})})).json();
    await fetch('/api/recordings/'+r.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
    await fetch('/api/recordings/'+r.id+'/complete',{method:'POST',headers:H});return r.id`);
  const photo = await p.ev(`const c=document.createElement('canvas');c.width=320;c.height=200;const g=c.getContext('2d');g.fillStyle='#36c';g.fillRect(0,0,320,200);
    const b=await new Promise(r=>c.toBlob(r,'image/jpeg',0.9));const H={'Content-Type':'application/json','X-Akkoord':'1'};
    let it=await (await fetch('/api/media',{method:'POST',headers:H,body:JSON.stringify({night:'n2026-12-12_avond_0',name:'zaal.jpg',size:b.size,type:'image/jpeg',client_key:'e68-photo'})})).json();
    await fetch('/api/media/'+it.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
    return (await (await fetch('/api/media/'+it.id+'/complete',{method:'POST',headers:{'X-Akkoord':'1'}})).json()).id`);
  const video = await uploadClip(p);
  check(recId > 0 && photo > 0 && video > 0, 'a recording, a photo and a video are uploaded');
  const onlyThere = () => sql(`SELECT (SELECT count(*) FROM recording_copies WHERE recording_id=${recId} AND s3_ok=1 AND local_ok=0)+(SELECT count(*) FROM media_copies WHERE media_id IN (${photo},${video}) AND s3_ok=1 AND local_ok=0)`) === '3';
  check(await wait(onlyThere, 240), 'all three originals are only on kelder',
    sql(`SELECT group_concat(kind||':'||state||':'||coalesce(error,''),' ') FROM jobs WHERE kind='storage'`));
  // What each original reads as now: the same bytes must come from nas later.
  const read = (path) => p.ev(`const r=await fetch('${path}');if(!r.ok)return 'status '+r.status;const b=new Uint8Array(await r.arrayBuffer());let h=0;for(const x of b)h=(h*31+x)>>>0;return b.length+':'+h`);
  const paths = [`/api/recordings/${recId}/audio?v=o`, `/api/media/${photo}/file?v=o`, `/api/media/${video}/file?v=o`];
  const before = [];
  for (const u of paths) before.push(await read(u));
  check(before.every(x => /^\d+:\d+$/.test(x)), 'the originals read from kelder', before);

  // kelder also keeps the database backups.
  check(await wait(() => JSON.parse(cli('list', '-json')).some(m => m.name === 'kelder' && m.offers?.pools?.some(p => p.ok && p.classes.includes('backups')))), 'kelder offers a backups folder');
  cli('duty', '-name', 'kelder', '-add', 'class:backups');
  const snaps = () => +sql(`SELECT count(*) FROM db_backups WHERE machine_id='${kid}'`);
  // Adding the duty restarts kelder's lanes; a first attempt that meets
  // them restarting is retried within seconds.
  check(await wait(() => snaps() >= 1, 45, 1000), 'the app shipped a backup to kelder by itself', kelder.log.slice(-400));

  // ---- no other machine yet: the dialog says who could take over ----
  await p.go('/beheer?tab=machines');
  check(await p.until(`return !!document.querySelector('${rec(kid)} [data-rec-replace]')`, 15000), 'kelder’s Opnames has Vervangen door…',
    await p.ev(`return document.querySelector('${rec(kid)}')?.outerHTML.slice(0,400)`));
  await p.click(`${rec(kid)} [data-rec-replace]`);
  check(await p.until(`const d=document.querySelector('#admReplace[open]');return !!d&&!!d.querySelector('[data-replace-none]')&&!d.querySelector('.pri')`),
    'empty: no machine can take over yet, and the dialog says how to add one', await p.ev(`return document.querySelector('#admReplace')?.textContent`));
  await fits('#admReplace', 'replace-empty');
  await p.click('#admReplace [data-cancel]');
  check(await p.until(`return !document.querySelector('#admReplace')`), 'the empty dialog closes');

  // ---- nas joins; a file on kelder no longer matches ----
  const nas = machine('nas');
  const nid = await (async () => { for (let i = 0; i < 80; i++) { const id = sql(`SELECT id FROM machines WHERE name='nas'`); if (id && JSON.parse(cli('list', '-json')).some(m => m.name === 'nas' && m.fresh)) return id; await sleep(250) } return '' })();
  check(!!nid, 'nas is linked', nas.log);
  const kfiles = objects(kelder.pool);
  check(kfiles.length >= 3, 'kelder’s store holds the objects', kfiles.length);
  // Flip the last byte of the photo's stored object (the smallest file keeps the run short).
  const victim = kfiles.map(f => ({ f, n: readFileSync(f).length })).sort((a, b) => a.n - b.n)[0].f;
  const whole = readFileSync(victim);
  const bad = Buffer.from(whole); bad[bad.length - 1] ^= 0xff;
  writeFileSync(victim, bad);

  await p.go('/beheer?tab=machines');
  await p.until(`return !!document.querySelector('${rec(kid)} [data-rec-replace]')`, 15000);
  await p.click(`${rec(kid)} [data-rec-replace]`);
  check(await p.until(`return !!document.querySelector('#admReplace[open] input[name=to][value="${nid}"]')`), 'nas is offered');
  await p.click(`#admReplace input[name=to][value="${nid}"]`);
  const preview = await p.until(`const d=document.querySelector('#admReplace[open]');const s=d?.querySelector('[data-replace-sizes]');
    return s&&d.querySelector('.pri')&&{sizes:s.textContent,space:d.querySelector('[data-replace-space]')?.textContent,here:d.querySelector('[data-replace-here]')?.textContent,then:d.querySelector('[data-replace-then]')?.textContent,backups:d.querySelector('[data-replace-backups]')?.textContent}`, 15000);
  check(!!preview && /3 bestanden/.test(preview.sizes) && /nas/.test(preview.space) && /vrij/.test(preview.space),
    'the preview counts the files and names nas’s free space', preview);
  check(!!preview && /niets/.test(preview.here), 'the preview says this server stores nothing meanwhile', preview);
  check(!!preview && /kelder/.test(preview.then) && /Uitfaseren/.test(preview.then) && /geen taken/.test(preview.then), 'and that kelder has no duty left afterwards', preview);
  check(!!preview && /Back-ups/.test(preview.backups || '') && /verzegeld/.test(preview.backups || ''), 'the backups go over sealed', preview);
  await fits('#admReplace', 'replace-preview');
  await p.click('#admReplace .pri');
  const failed = await p.until(`const b=document.querySelector('${status(kid)}');return b?.dataset.state==='failed'&&{text:b.textContent,retry:!!b.querySelector('[data-replace-retry]'),stop:!!b.querySelector('[data-replace-stop]')}`, 60000);
  check(!!failed && /1 bestand/.test(failed.text) && failed.retry && failed.stop, 'a mismatch on kelder stops the switch, with Opnieuw proberen and Stoppen', failed || await p.ev(`return document.querySelector('${rec(kid)}')?.textContent`));
  check(sql(`SELECT machine_id FROM placement_machines WHERE subject='class:recordings'`) === kid, 'kelder still holds recordings');
  const mid = [];
  for (const u of paths) mid.push(await read(u));
  check(mid[0] === before[0] && mid[2] === before[2], 'the band notices nothing: the other originals still read from kelder', mid);
  await fits(`${status(kid)}`, 'replace-failed');
  await p.click(`${box(kid)} [data-replace-stop]`);
  check(await p.until(`return !!document.querySelector('.dlg[open]')?.textContent.includes('nas')`), 'Stoppen asks first');
  await p.click('.dlg[open] .pri');
  check(await p.until(`return !document.querySelector('${status(kid)}')&&!!document.querySelector('${rec(kid)} [data-rec-replace]')&&!!document.querySelector('${box(kid)} [data-machine-replace]')`, 10000), 'stopped: kelder keeps everything, Vervangen door is back');

  // ---- the copies nas already has stay, with Kopieën opruimen ----
  const left = await p.until(`const b=document.querySelector('${box(nid)} [data-replace-left]');return b&&{text:b.textContent,clean:!!b.querySelector('[data-replace-cleanup]')}`, 10000);
  check(!!left && /2 kopieën/.test(left.text) && left.clean, 'nas’s card shows the copies left there, with Kopieën opruimen', left || await p.ev(`return document.querySelector('${box(nid)}')?.textContent`));
  check(objects(nas.pool).length === 2, 'nas holds the two copies', objects(nas.pool).length);
  await fits(`${box(nid)} [data-replace-left]`, 'replace-left');
  await p.click(`${box(nid)} [data-replace-cleanup]`);
  check(await p.until(`return !!document.querySelector('.dlg[open]')?.textContent.includes('kelder')`), 'Kopieën opruimen asks first and says kelder keeps everything');
  await p.click('.dlg[open] .pri');
  check(await wait(() => objects(nas.pool).length === 0, 120), 'cleaned up: nas no longer holds the copies', objects(nas.pool).length);
  await p.go('/beheer?tab=machines');
  check(await p.until(`return !!document.querySelector('${box(nid)}')&&!document.querySelector('${box(nid)} [data-replace-left]')`, 15000), 'nas’s card no longer shows copies');
  check(sql(`SELECT machine_id FROM placement_machines WHERE subject='class:recordings'`) === kid, 'kelder still holds recordings after the cleanup');

  // ---- the file is whole again: start over ----
  writeFileSync(victim, whole);
  // A second snapshot, then the oldest one rots on kelder's disk: it stays
  // behind, and Beheer names it after the move.
  execFileSync(bin, ['admin', 'backup', 'run', '-wait', '2m', '-data', db], { encoding: 'utf8' });
  check(snaps() >= 2, 'kelder keeps two snapshots', snaps());
  const [rotten] = sql(`SELECT key FROM db_backups WHERE machine_id='${kid}' ORDER BY created_at LIMIT 1`).split('\n');
  const rottenFile = join(kelder.pool, 'backups', `${rotten}.object`);
  const rot = readFileSync(rottenFile); rot[rot.length - 1] ^= 0xff; writeFileSync(rottenFile, rot);
  kelder.proc.kill('SIGSTOP');
  await p.click(`${box(kid)} [data-machine-replace]`);
  await p.until(`return !!document.querySelector('#admReplace[open] input[name=to][value="${nid}"]')`);
  await p.click(`#admReplace input[name=to][value="${nid}"]`);
  await p.until(`return !!document.querySelector('#admReplace[open] .pri')`, 15000);
  await p.click('#admReplace .pri');
  check(await p.until(`const b=document.querySelector('${status(kid)}');return b?.dataset.state==='copying'&&/van 3/.test(b.textContent)&&!!b.querySelector('progress')`, 15000),
    'during: the row shows the copy with its progress', await p.ev(`return document.querySelector('${rec(kid)}')?.textContent`));
  await fits(`${status(kid)}`, 'replace-during');
  kelder.proc.kill('SIGCONT');
  check(await wait(() => sql(`SELECT machine_id FROM placement_machines WHERE subject='class:recordings'`) === nid, 240), 'after the copy nas holds recordings',
    sql(`SELECT group_concat(state||':'||reason,' ') FROM machine_move_objects`));
  check(await wait(() => sql(`SELECT state FROM machine_moves ORDER BY id DESC LIMIT 1`) === 'done', 240), 'then the backups follow and the move is done',
    sql(`SELECT group_concat(kind||':'||state||':'||reason,' ') FROM machine_move_objects WHERE move_id=(SELECT max(id) FROM machine_moves)`));
  check(sql(`SELECT machine_id FROM placement_machines WHERE subject='class:backups'`) === nid && snaps() === 0 && +sql(`SELECT count(*) FROM db_backups WHERE machine_id='${nid}'`) >= 1,
    'nas holds the backups and lists every snapshot', sql(`SELECT group_concat(machine_id) FROM db_backups`));
  check(sql(`SELECT count(*) FROM placement_machines WHERE machine_id='${kid}'`) === '0', 'kelder has no duty left');
  const sealed = readdirSync(join(nas.pool, 'backups')).filter(f => f.endsWith('.object'));
  check(sealed.length >= 1 && sealed.every(f => !readFileSync(join(nas.pool, 'backups', f)).includes('SQLite format 3')), 'the snapshots are on nas, still sealed', sealed);
  const drillDir = mkdtempSync(join(tmpdir(), 'replace-drill-'));
  rmSync(drillDir, { recursive: true, force: true });
  let drill = '';
  try { drill = execFileSync(bin, ['admin', 'backup', 'restore', '-data', db, '-to', drillDir, '-wait', '2m'], { encoding: 'utf8' }) } catch (e) { drill = String(e.stdout || '') + String(e.stderr || e.message) }
  rmSync(drillDir, { recursive: true, force: true });
  check(/integrity_check ok/.test(drill), 'a restore drill opens a moved snapshot from nas', drill);
  check(/kelder → nas: done/.test(cli('replace', 'status')), 'the CLI says the replacement is done', cli('replace', 'status'));
  check(objects(nas.pool).length >= 3, 'nas’s store has the objects');
  check(sql(`SELECT count(*) FROM machine_move_objects WHERE move_id=(SELECT max(id) FROM machine_moves) AND state='done' AND kind NOT IN ('backup','bfile')`) === '3', 'every file copied and checked');
  check(!existsSync(join(nas.pool, 'backups', `${rotten}.object`)) && sql(`SELECT count(*) FROM db_backups WHERE key='${rotten}'`) === '0',
    'the rotten snapshot stayed on kelder and is no longer listed');
  await p.go('/beheer?tab=bewaken&focus=admBackup');
  const leftBehind = await p.until(`const d=document.querySelector('#admBackup [data-backup-left-snapshots]');return d?.textContent||''`, 15000);
  check(/kelder/.test(leftBehind) && /achter/.test(leftBehind) && /\d/.test(leftBehind), 'the Back-up card names the snapshot left behind on kelder, with its date', leftBehind || await p.ev(`return document.querySelector('#admBackup')?.textContent`));
  await fits('#admBackup [data-backup-left]', 'replace-left-behind');
  const after = [];
  for (const u of paths) after.push(await read(u));
  check(JSON.stringify(after) === JSON.stringify(before), 'every original reads the same, now from nas', { before, after });
  check(sql(`SELECT count(*) FROM recording_copies WHERE local_ok=1 AND recording_id IS NOT NULL`) === '0' && sql(`SELECT count(*) FROM media_copies WHERE local_ok=1 AND media_id IS NOT NULL`) === '0',
    'this server never kept a copy');

  // ---- done: kelder can go without bringing anything back ----
  await p.go('/beheer?tab=machines');
  const done = await p.until(`const b=document.querySelector('${status(kid)}');return b?.dataset.state==='done'&&{text:b.textContent,retire:!!b.querySelector('[data-replace-retire]')}`, 15000);
  check(!!done && /nas/.test(done.text) && done.retire, 'kelder’s card: replaced by nas, Uitfaseren offered', done || await p.ev(`return document.querySelector('${rec(kid)}')?.textContent`));
  check(await p.until(`return document.querySelector('${rec(nid)}')?.dataset.mode==='only'`, 10000), 'nas’s Opnames: Alleen hier, as kelder had it');
  await fits(`${status(kid)}`, 'replace-done');
  await p.click(`${box(kid)} [data-replace-retire]`);
  check(await p.until(`return document.querySelector('#admMachinePlan[open]')?.textContent.includes('Er staat niets meer op')`, 10000), 'Uitfaseren finds nothing left to bring back',
    await p.ev(`return document.querySelector('#admMachinePlan')?.textContent`));
  await p.click('#admMachinePlan .pri');
  check(await p.until(`return document.querySelector('#admMachineGone [data-machine="${kid}"]')?.dataset.status==='revoked'`, 10000), 'kelder is retired');
  kelder.proc.kill('SIGTERM');
  const last = [];
  for (const u of paths) last.push(await read(u));
  check(JSON.stringify(last) === JSON.stringify(before), 'with kelder gone, every original still reads', last);
  const audit = sql(`SELECT group_concat(action,'|') FROM admin_log WHERE action LIKE 'machine%'`);
  check(audit.includes('machine replace'), 'the audit log has the replacement', audit);
  finish();
} catch (e) { finish(e) } finally { cleanup() }
