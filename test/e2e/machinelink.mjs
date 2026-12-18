// Beheer → Machines → Gekoppelde machines (M05-3..5): the machine link.
// Machine toevoegen makes a single-use AKM1 code in Beheer; a real
// `akkoord machine` process enrolls with it over mutual TLS on the loopback
// machine listener, and the dialog turns into "… is gekoppeld" with what
// the self-check found. A second machine enrolls with a code from the CLI
// (`akkoord admin machine code`, as make machine does over SSH). The cards
// show name, version, capabilities and last contact. Duties (M08): nothing
// is stored on a machine before it has the duty; ticking Opnames bewaren
// makes its store and the storage card names it. Uitfaseren checks nothing
// is left first; Toegang intrekken disconnects at once, the machine
// notices and its duty goes back to this server. Photos and videos (M01):
// with a copy on kelder chosen, a photo original is copied and verified,
// reads by Range, comes back after its local file is lost, and goes back to
// this server only. 1440 and 390 px.
// usage: node test/e2e/machinelink.mjs <baseURL> <setup invite> <akkoord binary> <db>   (see run.sh)
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { page, check, finish, sleep } from './cdp.mjs';
const [base, invite, bin, db] = process.argv.slice(2);
const sql = q => execFileSync('sqlite3', ['-cmd', '.timeout 5000', db, q], { encoding: 'utf8' }).trim();
const cli = (...args) => execFileSync(bin, ['admin', 'machine', ...args, '-data', db], { encoding: 'utf8' });

const machines = [];
// A real machine: the same binary in machine mode with its own state folder.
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
const linked = '#admLinked';
const fits = async (p, label) => {
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await p.size(w, h);
    await sleep(250);
    check(await p.ev(`const c=document.querySelector('${linked}');const r=c.getBoundingClientRect();
      return r.width>0 && c.scrollWidth<=c.clientWidth+1 && r.right<=innerWidth+1 &&
        [...c.querySelectorAll('button')].every(b=>{const q=b.getBoundingClientRect();return q.width===0||q.right<=r.right+1&&q.height>=40})`), `${label}: the machines box fits at ${w}px`);
  }
  await p.size(1440, 900);
};

try {
  const p = await page(base);
  await p.join(invite, 'Anna');
  execFileSync(bin, ['admin', 'grant', '-account', sql('SELECT min(id) FROM accounts'), '-data', db]);
  await p.go('/beheer?tab=machines');
  check(await p.until(`return !!document.querySelector('${linked} [data-machines-none]')&&!document.querySelector('${linked} [data-machine-add]').disabled`, 10000),
    'no machines yet, and Machine toevoegen is available', await p.ev(`return document.querySelector('${linked}')?.textContent`));
  check(await p.ev(`return /127\\.0\\.0\\.1:\\d+/.test(document.querySelector('${linked}').textContent)`), 'the box names the private listener address');

  // ---- Machine toevoegen: a name, a code, the ways to install ----
  await p.click(`${linked} [data-machine-add]`);
  check(await p.until(`return !!document.querySelector('#admMachineDlg[open] [name=name]')`), 'the dialog asks for a name');
  await p.type('#admMachineDlg [name=name]', 'kel/der');
  await p.click('#admMachineDlg [data-make]');
  check(await p.until(`const e=document.querySelector('#admMachineDlg [data-error]');return e&&!e.hidden&&e.textContent.includes('letters')`), 'a bad name is explained');
  await p.type('#admMachineDlg [name=name]', 'kelder');
  await p.click('#admMachineDlg [data-make]');
  const code = await p.until(`return document.querySelector('#admMachineDlg [data-copy-text=code]')?.textContent`);
  check(/^AKM1-[A-Z2-7-]+$/.test(code || ''), 'a single-use AKM1 code is shown', code);
  check(await p.ev(`const t=document.getElementById('admMachineDlg').textContent;return t.includes('make machine HOST=beheer@kelder CODE=AKM1-')&&t.includes('/etc/akkoord-machine/join')&&t.includes('doet niets tot jij kiest')`),
    'the dialog shows the install routes and that a new machine does nothing yet');
  check(sql(`SELECT count(*) FROM machine_codes WHERE name='kelder' AND used_at=0`) === '1' && !sql(`SELECT group_concat(hash) FROM machine_codes`).includes(code.slice(5, 15)),
    'only the code hash is stored');
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await p.size(w, h);
    await sleep(200);
    check(await p.ev(`const d=document.getElementById('admMachineDlg');const r=d.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1&&d.scrollWidth<=d.clientWidth+1`), `the dialog fits at ${w}px`);
  }
  await p.size(1440, 900);

  // ---- the machine enrolls over mutual TLS and reports in ----
  const kelder = machine(code);
  check(await p.until(`return document.querySelector('#admMachineDlg [data-wait]')?.hasAttribute('data-linked')`, 25000), 'the dialog says the machine is linked', kelder.log);
  check(await p.ev(`return document.querySelector('#admMachineDlg [data-wait]').textContent.includes('kelder is gekoppeld')`), 'by name');
  await p.click('#admMachineDlg [data-close]');
  check(await p.until(`const c=document.querySelector('${linked} [data-machine]');return c&&c.textContent.includes('kelder')&&c.dataset.status==='connected'`, 10000),
    'the card shows kelder, connected', await p.ev(`return document.querySelector('${linked}')?.textContent`));
  check(await p.ev(`const t=document.querySelector('${linked} [data-machine]').textContent;return t.includes('Verbonden')&&t.includes('Versie')&&t.includes('Laatste contact')&&t.includes('Kan')&&t.includes('Opslagmap voor opnames')&&t.includes('Nog niets')`),
    'with version, last contact, capabilities and no duties', await p.ev(`return document.querySelector('${linked} [data-machine]').textContent`));
  check(kelder.log.includes('machine enrolled') && !kelder.log.includes(code) && !kelder.log.includes(code.replaceAll('-', '').slice(4)), 'the machine logs its enrollment, never the code');
  const reuse = machine(code);
  check(await (async () => { for (let i = 0; i < 40; i++) { if (reuse.log.includes('enrollment failed')) return true; await sleep(250) } return false })(), 'the same code does not work twice', reuse.log);
  reuse.proc.kill('SIGTERM');

  // ---- make machine path: a code from the CLI on the app host ----
  const out = JSON.parse(cli('code', '-name', 'zolder', '-ttl', '10m', '-json'));
  check(/^AKM1-/.test(out.code) && out.name === 'zolder', 'the CLI prints a code for zolder');
  const zolder = machine(out.code);
  const listed = async () => { for (let i = 0; i < 60; i++) { const l = JSON.parse(cli('list', '-json')); if (l.some(m => m.name === 'zolder' && m.fresh)) return l; await sleep(250) } return null };
  const l = await listed();
  check(!!l && l.every(m => !JSON.stringify(m).includes('PRIVATE KEY')), 'admin machine list shows zolder in contact, with no key', zolder.log);
  check(await p.until(`return [...document.querySelectorAll('${linked} [data-machine]')].length===2`, 10000), 'Beheer shows both machines without a reload');
  await fits(p, 'two machines');

  // ---- duties: nothing on a machine before the operator chooses ----
  const kid = sql(`SELECT id FROM machines WHERE name='kelder'`), zid = sql(`SELECT id FROM machines WHERE name='zolder'`);
  const pool = join(kelder.dir, 'pool'), used = () => existsSync(pool) && readdirSync(pool).length > 0;
  check(!used(), 'no store on kelder before it has a duty');
  const box = c => `${linked} [data-machine="${c}"]`;
  check(await p.until(`const f=document.querySelector('${box(kid)} [data-duties]');return !!f&&!!f.querySelector('[data-duty="class:recordings"]')&&!f.querySelector('[data-duty="class:recordings"]').checked`),
    'kelder offers Opnames bewaren as a duty, unticked');
  await p.click(`${box(kid)} [data-duty="class:recordings"]`);
  check(await p.until(`return document.querySelector('${box(kid)} [data-duty="class:recordings"]')?.checked&&document.querySelector('${box(kid)}').textContent.includes('opnames bewaren')`, 10000),
    'after ticking, kelder keeps recordings');
  check(await (async () => { for (let i = 0; i < 60; i++) { if (used()) return true; await sleep(250) } return false })(), 'kelder made its store only now', kelder.log);
  // The card shows the machine's next report after a refresh.
  check(await p.until(`document.querySelector('#admStorage [data-refresh]')?.click();await new Promise(r=>setTimeout(r,500));
    return document.querySelector('#admMirror')?.textContent.includes('kelder')&&document.querySelector('#admMirror .admpill')?.textContent==='Verbonden'`, 20000),
    'the storage card names kelder, connected', await p.ev(`return JSON.stringify((await (await fetch('/api/admin/storage')).json()).worker)`));
  check(await p.until(`return !!document.querySelector('${box(zid)} [data-duty="class:recordings"]')`), 'zolder offers it too');
  await p.click(`${box(zid)} [data-duty="class:recordings"]`);
  check(await p.until(`return document.querySelector('#toast')?.textContent.includes('andere machine')&&!document.querySelector('${box(zid)} [data-duty="class:recordings"]').checked`, 8000),
    'one machine per data class: zolder is refused with a reason');
  check(JSON.parse(cli('list', '-json')).find(m => m.name === 'kelder').duties.join() === 'class:recordings', 'admin machine list shows the duty');
  await fits(p, 'with duties');
  if (process.env.E2E_SHOTS) for (const [w, h] of [[1440, 900], [390, 844]]) { await p.size(w, h); await p.ev(`document.querySelector('${linked}').scrollIntoView({block:'start',behavior:'instant'})`); await sleep(200); await p.shot(`${process.env.E2E_SHOTS}/machinelink-duties-${w}.png`) }
  await p.size(1440, 900);

  // ---- photos and videos follow the recording placement (M01) ----
  // The stored original (location removed) gets a verified copy on kelder;
  // Range reads work from either side, a lost local original comes back from
  // the machine, and Wat staat waar says where photos and videos live.
  const photo = await p.ev(`const c=document.createElement('canvas');c.width=320;c.height=200;const g=c.getContext('2d');g.fillStyle='#c33';g.fillRect(0,0,320,200);
    const b=await new Promise(r=>c.toBlob(r,'image/jpeg',0.9));const H={'Content-Type':'application/json','X-Akkoord':'1'};
    let it=await (await fetch('/api/media',{method:'POST',headers:H,body:JSON.stringify({night:'n2026-12-12_avond_0',name:'kelder.jpg',size:b.size,type:'image/jpeg',client_key:'m01-photo'})})).json();
    await fetch('/api/media/'+it.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
    return (await fetch('/api/media/'+it.id+'/complete',{method:'POST',headers:{'X-Akkoord':'1'}})).json()`);
  check(photo?.id > 0 && photo.state === 'ready', 'a photo is uploaded', photo);
  const orig = join(dirname(db), 'media', `${photo.id}.o.jpg`), bytes = readFileSync(orig);
  const rangeOK = () => p.ev(`const r=await fetch('/api/media/${photo.id}/file?v=o',{headers:{Range:'bytes=10-41'}});const b=new Uint8Array(await r.arrayBuffer());
    return r.status===206&&b.length===32&&r.headers.get('Content-Range')==='bytes 10-41/${bytes.length}'&&JSON.stringify([...b])===${JSON.stringify(JSON.stringify([...bytes.subarray(10, 42)]))}`);
  await p.ev(`document.getElementById('admStorage').scrollIntoView({block:'start',behavior:'instant'})`);
  check(await p.until(`return !!document.querySelector('#admStorage form [name=policy] option[value="local+s3"]:not([disabled])')`, 10000), 'the storage choice offers a copy on kelder');
  await p.ev(`const sel=document.querySelector('#admStorage form [name=policy]');sel.value='local+s3';sel.dispatchEvent(new Event('change'));document.querySelector('#admStorage form button').click()`);
  check(await p.until(`return document.querySelector('.dlg[open]')?.textContent.includes('foto’s en video’s')`), 'the confirmation names photos and videos');
  await p.click('.dlg[open] .pri');
  check(await (async () => { for (let i = 0; i < 80; i++) { if (sql(`SELECT count(*) FROM media_copies WHERE media_id=${photo.id} AND s3_ok=1 AND local_ok=1`) === '1') return true; await sleep(250) } return false })(),
    'the photo original has a verified copy on kelder', sql(`SELECT state,error FROM jobs WHERE kind='storage' AND media_id=${photo.id}`));
  check(await rangeOK(), 'a Range read of the original');
  check(await p.until(`document.querySelector('#admStorage [data-refresh]')?.click();await new Promise(r=>setTimeout(r,400));
    const v=document.querySelector('[data-where=media] [data-value]')?.textContent||'';return v.startsWith('Hier + kopie op kelder')&&document.getElementById('admStorage').textContent.includes('Foto’s en video’s')`, 10000),
    'Wat staat waar: photos and videos have a copy on kelder', await p.ev(`return document.querySelector('[data-where=media]')?.textContent`));
  rmSync(orig);
  check(await rangeOK(), 'with the local original gone, the read comes from kelder');
  check(await (async () => { for (let i = 0; i < 80; i++) { if (existsSync(orig) && readFileSync(orig).equals(bytes)) return true; await sleep(250) } return false })(), 'the local original is restored from kelder');
  if (process.env.E2E_SHOTS) for (const [w, h] of [[1440, 900], [390, 844]]) { await p.size(w, h); await p.ev(`document.getElementById('admWhere').scrollIntoView({block:'start',behavior:'instant'})`); await sleep(200); await p.shot(`${process.env.E2E_SHOTS}/machinelink-media-${w}.png`) }
  await p.size(1440, 900);
  // Back to this server only: the copy retires once the local original checks out.
  await p.ev(`const sel=document.querySelector('#admStorage form [name=policy]');sel.value='local';sel.dispatchEvent(new Event('change'));document.querySelector('#admStorage form button').click()`);
  check(await (async () => { for (let i = 0; i < 80; i++) { if (sql(`SELECT count(*) FROM media_copies WHERE media_id=${photo.id}`) === '0') return true; await sleep(250) } return false })(), 'back to local, the copy is retired');
  check(await rangeOK(), 'the original still reads after the return');

  // ---- Uitfaseren: zolder has nothing on it, so it goes cleanly ----
  await p.click(`${box(zid)} [data-machine-retire]`);
  check(await p.until(`return document.querySelector('.dlg[open]')?.textContent.includes('Er staat niets meer op')`), 'retiring zolder checks first and asks');
  await p.click('.dlg[open] .pri');
  check(await p.until(`return document.querySelector('${linked} details [data-machine="${zid}"]')?.dataset.status==='revoked'`, 10000), 'zolder is retired');
  check(await (async () => { for (let i = 0; i < 40; i++) { if (zolder.log.includes('access refused')) return true; await sleep(250) } return false })(), 'zolder is disconnected', zolder.log);

  // ---- Toegang intrekken: at once, and the machine notices ----
  const id = kid;
  await p.click(`${linked} [data-machine-revoke="${id}"]`);
  check(await p.until(`return document.querySelector('.dlg[open]')?.textContent.includes('Voor noodgevallen')`), 'revoking asks first and says it is for emergencies');
  await p.click('.dlg[open] .pri');
  check(await p.until(`return document.querySelector('${linked} details [data-machine="${id}"]')?.dataset.status==='revoked'`, 10000), 'kelder moves to Ingetrokken');
  check(await (async () => { for (let i = 0; i < 40; i++) { if (kelder.log.includes('access refused')) return true; await sleep(250) } return false })(), 'the machine is refused and says so', kelder.log);
  check(sql(`SELECT count(*) FROM placement_machines`) === '0' && sql(`SELECT mode FROM placement WHERE subject='class:recordings'`) === 'app', 'the duty went back to this server');
  check(await p.until(`return document.querySelector('#admMirror .admpill')?.textContent==='Geen machine'`, 10000), 'the storage card says no machine holds recordings');
  const audit = sql(`SELECT group_concat(action, '|') FROM admin_log WHERE action LIKE 'machine%'`).split('|');
  check(audit.includes('machine revoked') && audit.includes('machine duty'), 'the audit log has the duty and the revocation', audit);
  await fits(p, 'after revoking');
  finish();
} catch (e) { finish(e) } finally { cleanup() }
