// Beheer → Machines (M05-3..5, M10a): the machine link.
// Machine toevoegen makes a single-use AKM1 code in Beheer; a real
// `akkoord machine` process enrolls with it over mutual TLS on the loopback
// machine listener, and the dialog turns into "… is gekoppeld" with what
// the self-check found, and "Naar kelder" goes to its card. A second
// machine enrolls with a code from the CLI (`akkoord admin machine code`,
// as make machine does over SSH) and appears without a reload. The cards
// (after Deze server's) show name, version, capabilities and last contact.
// Duties (M08), ticked on the card: nothing is stored on a machine before
// it has the duty; ticking Kopie van opnames makes its store and the
// storage box names it. Pauzeren (M09) keeps the
// duties ticked but gives no new work (a linked machine identity from
// fakemachine.mjs claims nothing while paused), shows in the card and in
// the summary line, and Hervatten (or `admin machine resume`) gives work
// again; the job list's Plaats filter lists each linked machine and finds
// its runs. Photos and videos (M01): with a copy on kelder chosen, a photo
// original is copied and verified, reads by Range, comes back after its
// local file is lost, and goes back to this server only. Uitfaseren checks
// nothing is left first; Toegang intrekken disconnects at once, the machine
// notices and its duty goes back to this server. Without a checkout (E65):
// the dialog's docker run line carries the code, a state volume, the
// folder (owned by the image's user, granted with -spaces) and the CUDA
// image for a GPU host; a machine enrolls from that line, run as the
// machine image's own ENTRYPOINT (Dockerfile) with its env, volumes and
// arguments, and offers the folder in Beheer. The dialog's reachability
// test (E66) runs from the same image with the code and the dialog hears
// it before the machine enrolls. An app in Docker (E66 follow-up): the
// address for machines in Beheer (a published port on a private host
// address) is what new codes carry; a Tailscale IPv4 or public address is
// refused; a machine checks and enrolls through it. A GPU machine reports
// its readiness over the same heartbeat (E67). 1440 and 390 px.
// usage: node test/e2e/machinelink.mjs <baseURL> <setup invite> <akkoord binary> <db>   (see run.sh)
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { page, check, finish, sleep } from './cdp.mjs';
import { fakeMachine } from './fakemachine.mjs';
const [base, invite, bin, db] = process.argv.slice(2);
const sql = q => execFileSync('sqlite3', ['-cmd', '.timeout 5000', db, q], { encoding: 'utf8' }).trim();
const cli = (...args) => execFileSync(bin, ['admin', 'machine', ...args, '-data', db], { encoding: 'utf8' });

const machines = [];
// A real machine: the same binary in machine mode with its own state folder.
function machine(code, grant = false) {
  const dir = mkdtempSync(join(tmpdir(), 'akkoord-machine-'));
  const proc = spawn(bin, ['machine', '-state', join(dir, 'state'), '-join', join(dir, 'join'), '-store', join(dir, 'pool'), ...(grant ? ['-spaces',dir] : [])],
    { env: { ...process.env, AKKOORD_MACHINE_CODE: code }, stdio: ['ignore', 'pipe', 'pipe'] });
  const m = { proc, dir, log: '' };
  proc.stdout.on('data', d => { m.log += d });
  proc.stderr.on('data', d => { m.log += d });
  machines.push(m);
  return m;
}
// A machine from the image: the Dockerfile machine stage's ENTRYPOINT,
// run as the dialog's docker run line asks (env, volumes as folders here,
// the arguments after the image). The install prefix makes the folder
// 0750 like `install -d -m 0750` does on the host.
function fromImage(line) {
  const df = readFileSync(new URL('../../Dockerfile', import.meta.url), 'utf8');
  const stage = df.slice(df.indexOf(' AS machine\n'));
  const entry = JSON.parse(stage.match(/^ENTRYPOINT (\[.*\])$/m)[1]);
  const dir = mkdtempSync(join(tmpdir(), 'akkoord-image-'));
  const [prep, run] = line.includes(' && docker run ') ? line.split(' && ') : ['', line];
  const t = run.split(' ');
  if (t[0] !== 'docker' || t[1] !== 'run') throw Error('not a docker run line: ' + line);
  const env = {}, vols = [];
  let i = 2, image = '';
  for (; i < t.length; i++) {
    const a = t[i];
    if (a === '-d' || a === '--rm') continue;
    if (['--name', '--restart', '--network', '--gpus'].includes(a)) { i++; continue }
    if (a === '-e') { const [k, ...v] = t[++i].split('='); env[k] = v.join('='); continue }
    if (a === '-v') { const [h, c] = t[++i].split(':'); vols.push({ h, c }); continue }
    if (a.startsWith('-')) throw Error('unknown docker flag ' + a);
    image = a; i++; break;
  }
  const map = {};
  for (const { h, c } of vols) {
    const local = h.startsWith('/') ? join(dir, 'host', h) : join(dir, 'volumes', h);
    mkdirSync(local, { recursive: true, mode: 0o700 });
    if (h.startsWith('/')) { if (!prep.includes(`-m 0750 ${h}`)) throw Error('folder not prepared: ' + prep); chmodSync(local, 0o750) }
    map[c] = local;
  }
  const at = a => { for (const [c, l] of Object.entries(map)) if (a === c || a.startsWith(c + '/')) return l + a.slice(c.length); return a };
  const args = [...entry.slice(1), ...t.slice(i)].map(at);
  const proc = spawn(bin, args, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  const m = { proc, dir, log: '', image, args, map };
  proc.stdout.on('data', d => { m.log += d });
  proc.stderr.on('data', d => { m.log += d });
  machines.push(m);
  return m;
}
const fakes = [];
const cleanup = () => { for (const m of machines) { m.proc.kill('SIGTERM'); rmSync(m.dir, { recursive: true, force: true }) } for (const f of fakes) f.stop() };
const linked = '#admMachines';
const others = `${linked} #admMachineCards [data-machine]:not([data-builtin])`;
const fits = async (p, label) => {
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await p.size(w, h);
    await sleep(250);
    check(await p.ev(`const c=document.querySelector('${linked}');const r=c.getBoundingClientRect();
      return r.width>0 && c.scrollWidth<=c.clientWidth+1 && r.right<=innerWidth+1 &&
        [...c.querySelectorAll('button')].every(b=>{const q=b.getBoundingClientRect();return q.width===0||q.right<=r.right+1&&q.height>=40})`), `${label}: the machines page fits at ${w}px`);
  }
  await p.size(1440, 900);
};

try {
  // The retired flags cannot start a second listener. Even if a flag were
  // restored, -worker-protocols exits before opening a database or socket.
  for(const name of ['stems-listen','storage-listen']){
    const r=spawnSync(bin,['-'+name,'127.0.0.1:0','-worker-protocols'],{encoding:'utf8'});
    check(r.status===2 && r.stderr.includes('flag provided but not defined: -'+name), 'retired listener rejected: '+name);
  }
  const p = await page(base);
  await p.join(invite, 'Anna');
  execFileSync(bin, ['admin', 'grant', '-account', sql('SELECT min(id) FROM accounts'), '-data', db]);
  // Hold the real response until the page has rendered. A click before
  // the machine listener is known used to have no handler.
  const gate = await p.send('Page.addScriptToEvaluateOnNewDocument',{source:`
    const machineFetch=window.fetch;
    window.fetch=async (...args)=>{
      const url=new URL(args[0].url||args[0],location.href);
      if(url.pathname.endsWith('/admin/machines/overview')&&!window.resumeMachines)
        await new Promise(resolve=>window.resumeMachines=resolve);
      return machineFetch(...args);
    }`});
  await p.go('/beheer?tab=machines');
  check(await p.until(`return !!window.resumeMachines && document.querySelector('${linked} [data-machine-add]')?.disabled`), 'the add button waits for the listener state');
  await p.ev('window.resumeMachines?.()');
  await p.send('Page.removeScriptToEvaluateOnNewDocument',gate);
  check(await p.until(`return document.querySelectorAll('${linked} #admMachineCards [data-machine]').length===1&&!!document.querySelector('${linked} [data-machine=app]')&&!document.querySelector('${linked} [data-machine-add]').disabled`, 10000),
    'only Deze server yet, and Machine toevoegen is available', await p.ev(`return document.querySelector('${linked}')?.textContent`));
  check(await p.ev(`return /127\\.0\\.0\\.1:\\d+/.test(document.querySelector('${linked} [data-listen]').textContent)`), 'the page names the private listener address');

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
  check(await p.ev(`return document.querySelector('#admMachineDlg [data-wait]').textContent.includes('kelder is gekoppeld')&&document.querySelector('#admMachineDlg [data-close]').textContent==='Naar kelder'`), 'by name, with a button to its card');
  await p.click('#admMachineDlg [data-close]');
  check(await p.until(`const c=document.querySelector('${others}');return c&&c.textContent.includes('kelder')&&c.dataset.status==='connected'`, 10000),
    'the card shows kelder, connected', await p.ev(`return document.querySelector('${linked}')?.textContent`));
  check(await p.ev(`const t=document.querySelector('${others}').textContent;return t.includes('Verbonden')&&t.includes('Versie')&&t.includes('Laatste contact')&&t.includes('Kan')&&t.includes('Opslagmap voor opnames')&&t.includes('Doet nog niets')`),
    'with version, last contact, capabilities and no duties', await p.ev(`return document.querySelector('${others}').textContent`));
  check(kelder.log.includes('machine enrolled') && !kelder.log.includes(code) && !kelder.log.includes(code.replaceAll('-', '').slice(4)), 'the machine logs its enrollment, never the code');
  const reuse = machine(code);
  check(await (async () => { for (let i = 0; i < 40; i++) { if (reuse.log.includes('enrollment failed')) return true; await sleep(250) } return false })(), 'the same code does not work twice', reuse.log);
  reuse.proc.kill('SIGTERM');

  // ---- make machine path: a code from the CLI on the app host ----
  const out = JSON.parse(cli('code', '-name', 'zolder', '-ttl', '10m', '-json'));
  check(/^AKM1-/.test(out.code) && out.name === 'zolder', 'the CLI prints a code for zolder');
  const zolder = machine(out.code, true);
  const listed = async () => { for (let i = 0; i < 60; i++) { const l = JSON.parse(cli('list', '-json')); if (l.some(m => m.name === 'zolder' && m.fresh)) return l; await sleep(250) } return null };
  const l = await listed();
  check(!!l && l.every(m => !JSON.stringify(m).includes('PRIVATE KEY')), 'admin machine list shows zolder in contact, with no key', zolder.log);
  check(await p.until(`return [...document.querySelectorAll('${others}')].length===2`, 15000), 'Beheer shows both machines without a reload');
  await fits(p, 'two machines');

  // ---- duties: nothing on a machine before the operator chooses ----
  const kid = sql(`SELECT id FROM machines WHERE name='kelder'`), zid = sql(`SELECT id FROM machines WHERE name='zolder'`);
  const reader = `[data-machine-reader="${kid}"]`, dlg = 'dialog.dlg[open] ';
  await p.click(`[data-details="${kid}"] summary`);
  await p.click(reader);
  await p.type(dlg+'input[name=v]', sql('SELECT min(id) FROM accounts'));
  await p.click(dlg+'button.pri');
  check(await p.until(`return document.querySelector('${dlg}p')?.textContent.includes('Anna')`), 'confirm who will see status');
  await p.click(dlg+'button.pri');
  check(await p.until(`return document.querySelector('${reader}')?.textContent.includes('wijzigen')`), 'linked to one account');
  await p.go('/ik');
  check(await p.until(`const cells=document.querySelectorAll('[data-my-machine]');return cells.length===1&&cells[0].textContent.includes('kelder')&&cells[0].textContent.includes('Kan uit')`), 'only the assigned idle machine appears under Ik');
  await p.go('/beheer?tab=machines');
  await p.until(`return !!document.querySelector('${reader}')`);
  const pool = join(kelder.dir, 'pool'), used = () => existsSync(pool) && readdirSync(pool).length > 0;
  check(!used(), 'no store on kelder before it has a duty');
  const box = c => `${linked} [data-machine="${c}"]`;
  // One explicitly granted disk. A fixed store still owns recordings and backups.
  const cat = `${box(zid)} [data-row="class:catalogue"]`;
  check(await p.until(`return !!document.querySelector('${cat} [data-folder=catalogue]')&&!document.querySelector('${box(zid)} [data-folder=backups]')&&document.querySelector('${box(kid)} [data-grant] code')?.textContent.includes('SPACES=/srv')`), 'only the granted disk offers a choice, fixed folders stay fixed');
  await p.click(`${cat} [data-folder=catalogue]`);
  check(await p.until(`const d=document.querySelector('#admFolder[open]');return !!d&&d.querySelector('[name=space]:checked')?.value.length===32&&!d.querySelector('[name=path]')`),'Map kiezen selects a disk id and never accepts a path');
  for(const [w,h] of [[1440,900],[390,844]]){
    await p.size(w,h);
    await sleep(180);
    check(await p.ev(`const d=document.querySelector('#admFolder');return d.scrollWidth<=d.clientWidth+1&&[...d.querySelectorAll('button,input')].every(e=>e.getBoundingClientRect().right<=innerWidth+1)`),`Map kiezen fits at ${w}px`);
    if(process.env.E2E_SHOTS)await p.shot(`${process.env.E2E_SHOTS}/machinelink-folder-${w}.png`);
  }
  await p.type('#admFolder [name=budget]','0.25');
  await p.click('#admFolder .pri');
  const catalogue=join(zolder.dir,'akkoord','catalogue');
  check(await p.until(`return document.querySelector('${cat} [data-duty]')?.checked===false`,15000)&&existsSync(catalogue)&&!readdirSync(catalogue).length,'the machine makes an empty catalogue folder, then offers the duty',zolder.log);
  await p.click(`${box(zid)} details[data-details] summary`);
  const editFolder=`${box(zid)} details[data-details] [data-folder=catalogue]`;
  await p.click(editFolder);
  check(await p.until(`return !!document.querySelector('#admFolder[open] [name=budget]')`),'the budget can be changed');
  await p.type('#admFolder [name=budget]','0.5');
  await p.click('#admFolder .pri');
  check(await p.until(`return document.querySelector('${editFolder}')?.closest('dd')?.textContent.includes('500 MB')`,15000),'the revised budget is acknowledged');
  await p.click(`${box(zid)} [data-remove-folder=catalogue]`);
  await p.click('.dlg[open] .pri');
  check(await p.until(`return !!document.querySelector('${cat} [data-folder=catalogue]')`,15000)&&!existsSync(catalogue),'the machine removes only the unused empty folder');
  await p.size(1440,900);
  const rec = c => `${box(c)} [data-row="class:recordings"]`;
  check(await p.until(`const r=document.querySelector('${rec(kid)}');return !!r&&r.querySelector('input[value=none]')?.checked&&!!r.querySelector('input[value=copy]')&&!!r.querySelector('input[value=only]')&&
    r.textContent.includes('foto’s en video’s')&&!!r.querySelector('[data-rec-bands]')&&!document.querySelector('${box(kid)} [data-row="class:media"]')`),
    'kelder: Opnames is one choice, Niet hier, with photos and videos in it and Per band anders beside it');
  check(await p.ev(`return !document.querySelector('#admMachines input:disabled,#admMachines select:disabled,#admMachines button:disabled,#admMove :disabled,#admMove [name=policy]')`), 'no disabled controls, and no storage choice under Verplaatsen',
    await p.ev(`return [...document.querySelectorAll('#admMachines :disabled,#admMove :disabled,#admMove [name=policy]')].map(e=>e.outerHTML.slice(0,120))`));
  check(await p.ev(`return !document.querySelector('[data-storage-warning]') && (await (await fetch('/api/admin/machines/overview')).json()).storage_encrypted===true`),'new storage encrypts by default');
  // Simulate the app host changing the at-rest setting. Placement, stored
  // data and transport use the real, encrypted connection throughout.
  const {identifier}=await p.send('Page.addScriptToEvaluateOnNewDocument',{source:`
    const machineFetch=window.fetch.bind(window);
    window.fetch=async(...args)=>{
      const res=await machineFetch(...args);
      if(!res.ok || !res.url || !new URL(res.url).pathname.endsWith('/admin/machines/overview'))return res;
      const data=await res.clone().json();
      window.sawMachineSnapshot = true;
      return Response.json({...data,storage_encrypted:false});
    }`});
  await p.go('/beheer?tab=machines');
  check(await p.until('return window.sawMachineSnapshot'), 'the active band received the simulated storage policy');
  check(await p.until(`const n=document.querySelector('${rec(kid)} [data-storage-warning]');return !!n && ['privéopnames','foto’s','video’s','verbinding blijft beveiligd'].every(w=>n.textContent.includes(w))`,15000),'warning before sending any originals, including private audio, photos and video');
  await p.click(`${rec(kid)} input[value=only]`);
  check(await p.until(`return document.querySelector('#admStoragePlan [role=alert]')?.textContent.includes('Kopie hier')&&!document.querySelector('#admStoragePlan .pri')`), 'no machine-only switch before the first inventory');
  check(await p.until(`return !!document.querySelector('#admStoragePlan [data-storage-warning]')`),'the warning stays visible in the confirmation');
  await p.click('#admStoragePlan [data-cancel]');
  await p.send('Page.removeScriptToEvaluateOnNewDocument',{identifier});
  await p.go('/beheer?tab=machines');
  check(await p.until(`return !!document.querySelector('${rec(kid)}')&&!document.querySelector('[data-storage-warning]')`,15000),'the next encrypted snapshot clears the warning');
  await p.until(`return document.querySelector('${rec(kid)} input[value=none]')?.checked`);
  await p.size(390,844);
  await p.click(`${rec(kid)} input[value=copy]`);
  check(await p.until(`const d=document.querySelector('#admStoragePlan[open]');return d?.textContent.includes('Kopie op kelder?')&&d.querySelector('[data-move-space]')?.textContent.includes('reserve')&&d.scrollWidth<=d.clientWidth+1`), 'Kopie hier shows the reserve and fits a phone');
  await p.click('#admStoragePlan [data-cancel]');
  check(await p.until(`return document.querySelector('${rec(kid)} input[value=none]')?.checked`)&&!used()&&!sql(`SELECT 1 FROM placement_machines WHERE subject='class:recordings' AND machine_id='${kid}'`), 'cancelling never assigns a duty or creates a pool');
  await p.size(1440,900);
  await p.click(`${rec(kid)} input[value=copy]`);
  check(await p.until(`return document.querySelector('.dlg[open]')?.textContent.includes('Kopie op kelder?')`), 'Kopie hier asks first');
  await p.click('.dlg[open] .pri');
  check(await p.until(`const r=document.querySelector('${rec(kid)}');return r?.dataset.mode==='copy'&&r.querySelector('input[value=copy]').checked&&r.querySelector('[data-status]').textContent.includes('gecontroleerde kopie hier')`, 10000),
    'Kopie hier: kelder keeps a verified copy of the originals');
  check(sql(`SELECT value FROM server_settings WHERE key='recording_storage'`) === 'local+s3', 'the server-wide choice is a copy');
  check(await (async () => { for (let i = 0; i < 60; i++) { if (used()) return true; await sleep(250) } return false })(), 'kelder made its store only now', kelder.log);
  check(await p.until(`return document.querySelector('${box('app')} [data-row="class:recordings"] a[data-goto="${kid}"]')?.textContent==='Wijzigen bij kelder'&&!document.querySelector('${box('app')} [data-row="class:recordings"] input')`, 10000),
    'Deze server: the originals as a sentence with a link to kelder\'s Opnames');
  // The progress box names the machine after its next report.
  check(await p.until(`document.querySelector('#admStorage [data-refresh]')?.click();await new Promise(r=>setTimeout(r,500));
    return document.querySelector('#admStorage [data-storage-state]')?.textContent==='kelder · Verbonden'`, 20000),
    'the storage box names kelder, connected', await p.ev(`return JSON.stringify((await (await fetch('/api/admin/storage')).json()).worker)`));
  check(await p.until(`const b=document.querySelector('#admStorage [data-seal]');return b?.dataset.on==='1'&&b.querySelector('[data-seal-line]').textContent.includes('naar kelder')&&!!b.querySelector('[data-seal-switch]')&&!document.querySelector('#admStorage [data-protection]')`, 10000),
    'Versleuteling Aan for kelder\'s store, with its switch (W90)', await p.ev(`return document.querySelector('#admStorage [data-seal]')?.textContent`));
  check(await p.until(`const r=document.querySelector('${rec(zid)}');return !!r&&!r.querySelector('input')&&r.textContent.includes('kelder bewaart de opnames al')&&!!r.querySelector('a[data-goto="${kid}"]')`, 10000),
    'one machine per data class: zolder says kelder has it, with a link, and no control');
  check(JSON.parse(cli('list', '-json')).find(m => m.name === 'kelder').duties.join() === 'class:recordings', 'admin machine list shows the duty');
  check(await p.until(`return !!document.querySelector('${rec(kid)} [data-move-steps]')?.textContent.trim()`), 'storage steps are on the holder’s checklist');
  await p.click(`${box(kid)} [data-machine-retire]`);
  check(await p.until(`const d=document.querySelector('#admMachinePlan[open]');return !!d?.querySelector('[value="class:recordings"]')&&!d.querySelector('[value="approve"]')`),'the retirement plan links to the required return and cannot detach a holder');
  await p.click('#admMachinePlan [value="class:recordings"]');
  check(await p.until(`return !document.querySelector('#admMachinePlan') && !!document.querySelector('${rec(kid)}.flash')`),'reviewing a blocked step returns to its recording row');
  await fits(p, 'with duties');
  if (process.env.E2E_SHOTS) for (const [w, h] of [[1440, 900], [390, 844]]) { await p.size(w, h); await p.ev(`document.querySelector('${linked}').scrollIntoView({block:'start',behavior:'instant'})`); await sleep(200); await p.shot(`${process.env.E2E_SHOTS}/machinelink-duties-${w}.png`) }
  await p.size(1440, 900);

  // ---- Pauzeren: duties stay, no new work; Hervatten in one click ----
  const schuur = fakeMachine(bin, db, 'schuur', ['peaks']);
  fakes.push(schuur);
  await schuur.ready();
  schuur.duty('job:peaks');
  await sleep(2500); // the app reads duties given on the CLI within two seconds
  const sid = schuur.id;
  // Its processing lane reports in (as the machine's worker does every 30 s).
  const lane = (route, body, headers = {}) => schuur.jobs('POST', route, JSON.stringify(body), { 'Content-Type': 'application/json', ...headers });
  const report = () => lane('/status', { device: 'cpu', devices: [{ id: 'cpu' }], caps: { jobs: 'akkoord-jobs-v1', kinds: ['peaks'], slots: { audio: 1 } } });
  check((await report()).status === 204, 'schuur reports it can make waveforms');
  // A waiting waveform job, fresh, so this server leaves it to schuur.
  const ws = sql(`SELECT min(id) FROM workspaces`);
  const job = sql(`INSERT INTO recordings (workspace_id,day,ext,state,size,received,probed) VALUES(${ws},'2026-12-12','wav','draft',16044,16044,1);
    INSERT INTO jobs (workspace_id,recording_id,kind,spec_json,not_before,created_at,updated_at) VALUES(${ws},last_insert_rowid(),'peaks','{}',0,${Date.now()},${Date.now()});
    SELECT last_insert_rowid();`);
  const attempts = () => sql(`SELECT coalesce(sum(attempt),0) FROM jobs WHERE kind='peaks' AND recording_id=(SELECT recording_id FROM jobs WHERE id=${job})`);
  const claim = () => lane('/claim', { kinds: ['peaks'] }, { 'X-Jobs': 'akkoord-jobs-v1' });
  await p.go('/beheer?tab=machines');
  check(await p.until(`const b=document.querySelector('${box(sid)} [data-machine-pause]');return !!b&&b.textContent.includes('Pauzeren')&&document.querySelector('${box(sid)} [data-duty="job:peaks"]')?.checked`, 10000),
    'schuur has the waveform duty and a Pauzeren button', await p.ev(`return document.querySelector('${box(sid)}')?.textContent`));
  await p.click(`${box(sid)} [data-machine-pause]`);
  check(await p.until(`const c=document.querySelector('${box(sid)}');return !!c?.querySelector('[data-paused]')&&c.querySelector('[data-machine-pause]').textContent.includes('Hervatten')`, 8000),
    'Pauzeren: the card says Gepauzeerd and offers Hervatten');
  check(await p.until(`const c=document.querySelector('${box(sid)}');return !!c&&!!c.querySelector('[data-pause-note]')&&c.querySelector('[data-duty="job:peaks"]').checked&&c.querySelector('[data-pause-note]').textContent.includes('Krijgt geen nieuw werk')&&c.querySelector('[data-pause-note]').textContent.includes('blijven aangevinkt')`),
    'its duties stay ticked and the note says what a pause means');
  check(sql(`SELECT paused_at>0 FROM machines WHERE id='${sid}'`) === '1' && sql(`SELECT count(*) FROM placement_machines WHERE machine_id='${sid}'`) === '1', 'the pause is stored and the duty kept');
  await sleep(2100); // the placement cache
  check((await claim()).status === 204 && attempts() === '0', 'a paused machine claims no new work', attempts());
  await fits(p, 'paused');
  if (process.env.E2E_SHOTS) for (const [w, h] of [[1440, 900], [390, 844]]) { await p.size(w, h); await p.ev(`document.querySelector('${box(sid)}').scrollIntoView({block:'start',behavior:'instant'})`); await sleep(200); await p.shot(`${process.env.E2E_SHOTS}/machinelink-paused-${w}.png`) }
  await p.size(1440, 900);
  // The summary line names the pause.
  await p.go('/beheer?tab=machines');
  check(await p.until(`return (document.querySelector('#admMachSummary')?.textContent||'').includes('schuur is gepauzeerd')`, 10000),
    'the summary: schuur is gepauzeerd', await p.ev(`return document.querySelector('#admMachSummary')?.textContent`));
  // The CLI: resume and pause by name, as on the app host.
  cli('resume', 'schuur');
  check(sql(`SELECT paused_at FROM machines WHERE id='${sid}'`) === '0', 'admin machine resume schuur');
  cli('pause', 'schuur');
  check(JSON.parse(cli('list', '-json')).find(m => m.name === 'schuur').paused > 0, 'admin machine pause schuur, and list shows it');
  // Hervatten in Beheer: one click, no re-ticking; the work goes on.
  await p.go('/beheer?tab=machines');
  check(await p.until(`return document.querySelector('${box(sid)} [data-machine-pause]')?.textContent.includes('Hervatten')`, 10000), 'Beheer shows the CLI pause');
  await p.click(`${box(sid)} [data-machine-pause]`);
  check(await p.until(`const c=document.querySelector('${box(sid)}');return !c.querySelector('[data-paused]')&&c.querySelector('[data-machine-pause]').textContent.includes('Pauzeren')&&c.querySelector('[data-duty="job:peaks"]').checked`, 8000),
    'Hervatten: working again, duty still ticked');
  check(sql(`SELECT paused_at FROM machines WHERE id='${sid}'`) === '0', 'the resume is stored');
  await report();
  const resumed = await claim();
  check(resumed.status === 200 && sql(`SELECT count(*) FROM jobs WHERE runner_id='${sid}' AND state='leased'`) === '1', 'after Hervatten the machine leases the waiting job', resumed.status + ' ' + resumed.body);
  // Its Sporen lane counts as the same place.
  sql(`INSERT INTO jobs (workspace_id,recording_id,kind,spec_json,state,runner_id,created_at,updated_at)
    SELECT workspace_id,recording_id,'chapter','{}','done','${sid}:parts',${Date.now()},${Date.now()} FROM jobs WHERE id=${job}`);
  // Taken's Machine filter lists the linked machine and finds its runs.
  await p.go('/beheer?tab=machines&focus=admRuns');
  check(await p.until(`return [...document.querySelectorAll('#admJobs [data-filter=machine] option')].some(o=>o.value==='${sid}'&&o.textContent==='schuur')`, 10000),
    'Machine lists schuur', await p.ev(`return [...document.querySelectorAll('#admJobs [data-filter=machine] option')].map(o=>o.value+'='+o.textContent).join()`));
  await p.ev(`const s=document.querySelector('#admJobs [data-filter=machine]');s.value='${sid}';s.dispatchEvent(new Event('change'))`);
  await p.until(`return document.querySelector('#admJobs [data-filter=machine]')?.value==='${sid}'`);
  await p.click('#admJobs [data-view=running]');
  check(await p.until(`const b=document.querySelector('#admJobs [data-view=running]'),rows=[...document.querySelectorAll('#admJobs .admjob')];return document.querySelector('#admJobs').dataset.view==='running'&&b?.dataset.n==='1'&&rows.length===1&&rows[0].querySelector('[data-runner]')?.textContent==='schuur'&&/bezig sinds/.test(rows[0].querySelector('[data-took]')?.textContent||'')`, 8000),
    'filter by machine: Bezig on schuur, how long it runs', await p.ev(`return document.querySelector('#admJobs')?.textContent`));
  await p.click('#admJobs [data-view=today]');
  check(await p.until(`const rows=[...document.querySelectorAll('#admJobs .admjob')];return rows.some(r=>r.querySelector('b')?.textContent==='Hoofdstuk exporteren')&&rows.every(r=>r.querySelector('[data-runner]')?.textContent==='schuur')`, 8000),
    'Klaar vandaag on schuur: its Sporen lane counts as the same machine', await p.ev(`return document.querySelector('#admJobs')?.textContent`));
  schuur.drop('job:peaks');
  await p.go('/beheer?tab=machines');
  check(await p.until(`return [...document.querySelectorAll('${others}')].length>=3`, 10000), 'back on Machines');

  // ---- photos and videos follow the recording placement (M01) ----
  // The stored original (location removed) gets a verified copy on kelder;
  // Range reads work from either side, a lost local original comes back from
  // the machine, and kelder's card lists photos and videos under Bewaren.
  const photo = await p.ev(`const c=document.createElement('canvas');c.width=320;c.height=200;const g=c.getContext('2d');g.fillStyle='#c33';g.fillRect(0,0,320,200);
    const b=await new Promise(r=>c.toBlob(r,'image/jpeg',0.9));const H={'Content-Type':'application/json','X-Akkoord':'1'};
    let it=await (await fetch('/api/media',{method:'POST',headers:H,body:JSON.stringify({night:'n2026-12-12_avond_0',name:'kelder.jpg',size:b.size,type:'image/jpeg',client_key:'m01-photo'})})).json();
    await fetch('/api/media/'+it.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
    return (await fetch('/api/media/'+it.id+'/complete',{method:'POST',headers:{'X-Akkoord':'1'}})).json()`);
  check(photo?.id > 0 && photo.state === 'ready', 'a photo is uploaded', photo);
  const orig = join(dirname(db), 'media', `${photo.id}.o.jpg`), bytes = readFileSync(orig);
  const rangeOK = () => p.ev(`const r=await fetch('/api/media/${photo.id}/file?v=o',{headers:{Range:'bytes=10-41'}});const b=new Uint8Array(await r.arrayBuffer());
    return r.status===206&&b.length===32&&r.headers.get('Content-Range')==='bytes 10-41/${bytes.length}'&&JSON.stringify([...b])===${JSON.stringify(JSON.stringify([...bytes.subarray(10, 42)]))}`);
  check(await (async () => { for (let i = 0; i < 80; i++) { if (sql(`SELECT count(*) FROM media_copies WHERE media_id=${photo.id} AND s3_ok=1 AND local_ok=1`) === '1') return true; await sleep(250) } return false })(),
    'Kopie hier: the photo original gets a verified copy on kelder', sql(`SELECT state,error FROM jobs WHERE kind='storage' AND media_id=${photo.id}`));
  check(await rangeOK(), 'a Range read of the original');
  await p.go('/beheer?tab=machines');
  check(await p.until(`return (document.getElementById('admStorage')?.textContent||'').includes('Foto’s en video’s')&&!document.querySelector('#admStorage [name=policy]')`, 15000),
    'Verplaatsen counts the photo copies, without a choice');
  rmSync(orig);
  check(await rangeOK(), 'with the local original gone, the read comes from kelder');
  check(await (async () => { for (let i = 0; i < 80; i++) { if (existsSync(orig) && readFileSync(orig).equals(bytes)) return true; await sleep(250) } return false })(), 'the local original is restored from kelder');
  // Alleen hier: on the card, with the backup warning; no switch in a file.
  await p.until(`return !!document.querySelector('${rec(kid)} input[value=only]')`, 10000);
  await p.click(`${rec(kid)} input[value=only]`);
  check(await p.until(`return document.querySelector('.dlg[open]')?.textContent.includes('back-up van de opslagmap')`), 'Alleen hier says what it means for backups');
  check(await p.ev(`const d=document.querySelector('#admStoragePlan');return d.querySelector('[data-move-bytes]').textContent.includes('verdwijnt')&&d.querySelector('[data-rollback]').textContent.includes('Niet hier')&&d.querySelector('[data-move-space]').textContent.includes('Afspeelcache')&&!d.querySelector('form').checkValidity()`), 'local retirement, cache and rollback visible, backup acknowledgement required');
  await p.click('#admStoragePlan input[name=backup]');
  await p.click('.dlg[open] .pri');
  check(await (async () => { for (let i = 0; i < 80; i++) { if (sql(`SELECT count(*) FROM media_copies WHERE media_id=${photo.id} AND s3_ok=1 AND local_ok=0`) === '1' && !existsSync(orig)) return true; await sleep(250) } return false })(),
    'Alleen hier: the photo original is only on kelder', sql(`SELECT local_ok,s3_ok FROM media_copies WHERE media_id=${photo.id}`));
  check(await rangeOK(), 'and reads from kelder');
  check(await p.until(`const r=document.querySelector('${rec(kid)}');return r?.dataset.mode==='only'&&r.querySelector('[data-status]').textContent.includes('alleen hier')&&
    document.querySelector('${box('app')} [data-row="class:media"]')?.textContent.includes('alleen op de machine')`, 10000),
    'kelder says the originals are only there; Deze server says so for photos and videos');
  check(JSON.parse(readFileSync(join(dirname(db), 'storage', 'config.json'), 'utf8')).allow_remote_only === true, 'the choice is kept in the storage settings next to the database');
  // Per band anders: a list of bands, each with the same four choices.
  await p.click(`${rec(kid)} [data-rec-bands]`);
  check(await p.until(`const d=document.getElementById('admPerBand');return !!d?.open&&d.querySelectorAll('select[data-band]').length>=1&&!d.querySelector(':disabled')&&d.textContent.includes('Alleen hier')`), 'Per band anders: each band, Zoals de server by default, nothing disabled');
  await p.ev(`const s=document.querySelector('#admPerBand select[data-band]');s.value='local';s.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await p.until(`return document.querySelector('#admStoragePlan[open]')?.textContent.includes('Terug naar Deze server?')`),'a band override also shows a preview');
  await p.click('#admStoragePlan [data-cancel]');
  check(await p.until(`return document.querySelector('#admPerBand select[data-band]')?.value===''`)&&sql('SELECT count(*) FROM recording_policies')==='0','cancel preserves inheritance');
  await p.click('#admPerBand .pri');
  if (process.env.E2E_SHOTS) for (const [w, h] of [[1440, 900], [390, 844]]) { await p.size(w, h); await p.ev(`document.querySelector('${box(kid)}').scrollIntoView({block:'start',behavior:'instant'})`); await sleep(200); await p.shot(`${process.env.E2E_SHOTS}/machinelink-media-${w}.png`) }
  await p.size(1440, 900);
  // Niet hier: everything comes back, then kelder holds nothing.
  await p.click(`${rec(kid)} input[value=none]`);
  const backPlan = await p.until(`const d=document.querySelector('#admStoragePlan[open]');
    return d && {title:d.querySelector('h2').textContent, blocked:d.querySelector('[role=alert]')?.textContent,
      approve:!!d.querySelector('button[value=approve]')}`);
  check(backPlan?.title.includes('Terug naar Deze server?') && backPlan.approve, 'Niet hier previews the return and allows confirmation', backPlan);
  if (!backPlan?.approve) throw Error('Return blocked: ' + backPlan?.blocked);
  await p.click('#admStoragePlan [value=approve]');
  check(await (async () => { for (let i = 0; i < 120; i++) { if (sql(`SELECT count(*) FROM media_copies WHERE media_id=${photo.id}`) === '0' && existsSync(orig)) return true; await sleep(250) } return false })(), 'back to Deze server, the copy is retired');
  check(await rangeOK(), 'the original still reads after the return');
  check(await p.until(`const r=document.querySelector('${rec(kid)}');return r?.querySelector('input[value=none]')?.checked&&r.dataset.mode==='none'&&
      (!document.querySelector('${rec(kid)} [data-status]')?.textContent||/weer op Deze server|alleen op Deze server/.test(r.textContent))`, 30000),
    'Niet hier: everything is back; kelder only waits for its cleanup, then drops the duty', await p.ev(`return document.querySelector('${rec(kid)}')?.textContent`));
  check(sql(`SELECT count(*) FROM recording_copies WHERE recording_id IS NOT NULL`) === '0' && sql(`SELECT count(*) FROM media_copies WHERE media_id IS NOT NULL`) === '0', 'no live copy is left on kelder');
  check(JSON.parse(readFileSync(join(dirname(db), 'storage', 'config.json'), 'utf8')).allow_remote_only === false, 'only-on-the-machine is off again');

  // ---- Uitfaseren: zolder has nothing on it, so it goes cleanly ----
  await p.click(`${box(zid)} [data-machine-retire]`);
  check(await p.until(`return document.querySelector('#admMachinePlan[open]')?.textContent.includes('Er staat niets meer op')&&document.querySelector('#admMachinePlan .pri').textContent==='Loskoppelen'`), 'retiring zolder checks first and asks');
  await p.click('.dlg[open] .pri');
  check(await p.until(`return document.querySelector('#admMachineGone [data-machine="${zid}"]')?.dataset.status==='revoked'`, 10000), 'zolder is retired');
  check(await (async () => { for (let i = 0; i < 40; i++) { if (zolder.log.includes('access refused')) return true; await sleep(250) } return false })(), 'zolder is disconnected', zolder.log);

  // ---- Toegang intrekken: at once, and the machine notices ----
  const id = kid;
  await p.click(`${linked} [data-machine-revoke="${id}"]`);
  check(await p.until(`return document.querySelector('.dlg[open]')?.textContent.includes('Voor noodgevallen')`), 'revoking asks first and says it is for emergencies');
  await p.click('.dlg[open] .pri');
  check(await p.until(`return document.querySelector('#admMachineGone [data-machine="${id}"]')?.dataset.status==='revoked'`, 10000), 'kelder moves to Ingetrokken');
  check(await (async () => { for (let i = 0; i < 40; i++) { if (kelder.log.includes('access refused')) return true; await sleep(250) } return false })(), 'the machine is refused and says so', kelder.log);
  check(sql(`SELECT count(*) FROM placement_machines WHERE machine_id<>'app'`) === '0' && sql(`SELECT mode FROM placement WHERE subject='class:recordings'`) === 'app', 'the duty went back to this server');
  await p.click('#admStorage [data-refresh]');
  check(await p.until(`return document.querySelector('#admStorage [data-storage-state]')?.textContent==='Geen machine'`, 10000), 'the storage box says no machine holds recordings');
  const audit = sql(`SELECT group_concat(action, '|') FROM admin_log WHERE action LIKE 'machine%'`).split('|');
  check(audit.includes('machine revoked') && audit.includes('machine duty') && audit.includes('machine paused') && audit.includes('machine resumed'), 'the audit log has the duty, the pause and resume and the revocation', audit);
  await fits(p, 'after revoking');

  // ---- Without a checkout (E65): a NAS from the machine image ----
  await p.click(`${linked} [data-machine-add]`);
  await p.until(`return !!document.querySelector('#admMachineDlg[open] [name=name]')`);
  await p.type('#admMachineDlg [name=name]', 'NAS van Kim');
  await p.click('#admMachineDlg [data-make]');
  const nasCode = await p.until(`return document.querySelector('#admMachineDlg [data-copy-text=code]')?.textContent`);
  const dockerText = () => p.ev(`return document.querySelector('#admMachineDlg [data-copy-text=docker]')?.textContent`);
  const plain = await dockerText();
  check(/^docker run -d --name akkoord-machine-nas-van-kim --restart unless-stopped --network host /.test(plain || '') && plain.includes(` -e AKKOORD_MACHINE_CODE=${nasCode} `) &&
    plain.includes(' -v akkoord-machine-nas-van-kim:/state ') && / ghcr\.io\/stronk-dev\/akkoord-machine:(latest|v[0-9.]+)$/.test(plain),
    'Docker comes first: the code, a state volume and the machine image; the host network for a loopback listener', plain);
  check(await p.ev(`const d=document.getElementById('admMachineDlg');return d.querySelector('[data-loopback]')?.textContent.includes('AKKOORD_MACHINES_LISTEN')&&!d.querySelector('[data-other-routes]').open&&
    d.querySelector('[data-copy-text=binary]').textContent.includes('/akkoord-linux-amd64')&&d.querySelector('[data-copy-text=make]').textContent.includes('make machine')`),
    'the loopback listener is explained; the download, checkout and join-file routes wait under Zonder Docker');
  await p.type('#admMachineDlg [name=folder]', 'srv/akkoord');
  check(await p.until(`return !document.querySelector('#admMachineDlg [data-folder-error]').hidden`) && !(await dockerText()).includes('-spaces') &&
    true, 'a relative folder is explained and left out of the line');
  await p.type('#admMachineDlg [name=folder]', '/srv/akkoord');
  await p.ev(`document.querySelector('#admMachineDlg [name=folder]').focus()`);
  await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' });
  await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await sleep(200);
  check(await p.ev(`return !!document.getElementById('admMachineDlg')?.open`), 'Enter in the folder field does not close the dialog');
  const withFolder = await dockerText();
  check(withFolder.startsWith('sudo install -d -o 65532 -g 65532 -m 0750 /srv/akkoord && docker run ') && withFolder.includes(' -v /srv/akkoord:/srv/akkoord ') && withFolder.endsWith(' -spaces /srv/akkoord') &&
    await p.ev(`return document.querySelector('#admMachineDlg [data-folder-error]').hidden&&document.querySelector('#admMachineDlg [data-copy-text=binary]').textContent.endsWith('-spaces /srv/akkoord')`),
    'a folder: owned by the image user, mounted at the same path and granted', withFolder);
  // E67: Ook Sporen maken shows from the start; it needs the NVIDIA image, so
  // ticking it ticks NVIDIA too (one tap for a GPU host that makes Sporen).
  check(await p.ev(`const d=document.getElementById('admMachineDlg');return !d.querySelector('[data-parts-choice]').hidden&&!d.querySelector('[name=gpu]').checked&&!d.querySelector('[name=parts]').checked&&d.querySelector('[data-models-route]').hidden`),
    'Ook Sporen maken is offered before NVIDIA is ticked, without a models line');
  await p.click('#admMachineDlg [name=gpu]');
  const gpu = await dockerText();
  check(gpu.includes(' --gpus all ') && /akkoord-machine:(cuda|v[0-9.]+-cuda) -spaces/.test(gpu), 'NVIDIA: the CUDA image with the GPUs', gpu);
  // E67: a GPU host may also make Sporen: the Sporen image with the models
  // volume read-only, and first the one-time line that fetches the models.
  check(await p.ev(`const d=document.getElementById('admMachineDlg');return !d.querySelector('[data-parts-choice]').hidden&&d.querySelector('[data-models-route]').hidden`),
    'with the NVIDIA box: Ook Sporen maken stays, no models line yet');
  await p.click('#admMachineDlg [name=gpu]');
  await p.click('#admMachineDlg [name=parts]');
  check(await p.ev(`return document.querySelector('#admMachineDlg [name=gpu]').checked`), 'ticking Ook Sporen maken alone ticks NVIDIA too');
  const partsLine = await dockerText();
  check(partsLine.includes(' --gpus all ') && partsLine.includes(' -v akkoord-models:/opt/akkoord-stems/models:ro ') && /akkoord-machine:(parts|v[0-9.]+-parts) -spaces/.test(partsLine),
    'Ook Sporen maken: the Sporen image, the GPUs and the models read-only', partsLine);
  check(await p.ev(`const d=document.getElementById('admMachineDlg'),b=d.querySelector('[data-models-route]');return !b.hidden&&b.textContent.includes('licenties')&&!!(b.compareDocumentPosition(d.querySelector('[data-copy-text=docker]'))&4)&&!!
    d.querySelector('[data-copy-text=models]').textContent`) && /^docker run --rm -v akkoord-models:\/opt\/akkoord-stems\/models --entrypoint python \S+akkoord-machine:(parts|v[0-9.]+-parts) \/opt\/akkoord-stems\/weights\.py \/opt\/akkoord-stems\/models --download$/.test(await p.ev(`return document.querySelector('#admMachineDlg [data-copy-text=models]').textContent`)),
    'the one-time models line comes first, after the licences', await p.ev(`return document.querySelector('#admMachineDlg [data-copy-text=models]')?.textContent`));
  if (process.env.E2E_SHOTS) for (const [w, h] of [[1440, 900], [390, 844]]) { await p.size(w, h); await sleep(200); await p.shot(`${process.env.E2E_SHOTS}/machinelink-parts-${w}.png`) }
  await p.size(1440, 900);
  await p.click('#admMachineDlg [name=gpu]');
  check(await p.ev(`const d=document.getElementById('admMachineDlg');return !d.querySelector('[name=parts]').checked&&d.querySelector('[data-models-route]').hidden&&!d.querySelector('[data-copy-text=docker]').textContent.includes('--gpus')`),
    'unticking NVIDIA also unticks Sporen: no models line, no GPUs');
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await p.size(w, h);
    await sleep(200);
    check(await p.ev(`const d=document.getElementById('admMachineDlg');const r=d.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1&&d.scrollWidth<=d.clientWidth+1&&
      [...d.querySelectorAll('input,button,summary')].every(b=>{const q=b.getBoundingClientRect();return q.width===0||q.right<=r.right+1})`), `the install choices fit at ${w}px`);
    if (process.env.E2E_SHOTS) await p.shot(`${process.env.E2E_SHOTS}/machinelink-docker-${w}.png`);
  }
  await p.size(1440, 900);
  // The reachability test (E66) from the same image, before the code is used.
  const probe = fromImage(await p.ev(`return document.querySelector('#admMachineDlg [data-copy-text=check]')?.textContent`));
  const probed = await new Promise(res => probe.proc.on('exit', c => res(c)));
  check(probed === 0 && probe.args.includes('-check') && probe.log.includes('reached the app; the code is for "NAS van Kim"') && !probe.log.includes(nasCode),
    'the image runs the reachability test with the code and exits', probe.log);
  check(await p.until(`return document.querySelector('#admMachineDlg [data-heard]')?.dataset.heardFrom==='127.0.0.1'`, 10000), 'and the dialog hears it');
  const nas = fromImage(await dockerText());
  check(nas.args[0] === 'machine' && nas.args.includes('-spaces') && nas.args[nas.args.indexOf('-state') + 1] === nas.map['/state'], 'the image entrypoint runs machine mode with the state volume', nas.args);
  check(await p.until(`return document.querySelector('#admMachineDlg [data-wait]')?.hasAttribute('data-linked')`, 25000), 'the NAS enrolls from the image line and the dialog says so', nas.log);
  check(!nas.log.includes(nasCode) && !nas.log.includes(nasCode.replaceAll('-', '').slice(4)), 'the image machine never logs the code');
  const nasRow = async () => { for (let i = 0; i < 60; i++) { const r = JSON.parse(cli('list', '-json')).find(m => m.name === 'NAS van Kim' && m.fresh); if (r) return r; await sleep(250) } return null };
  const nr = await nasRow();
  check(!!nr && JSON.stringify(nr).includes(nas.map['/srv/akkoord']) && nr.duties.length === 0, 'it offers the granted folder and does nothing yet', nr);
  await p.click('#admMachineDlg [data-close]');
  check(await p.until(`return [...document.querySelectorAll('${others}')].some(c=>c.textContent.includes('NAS van Kim')&&c.dataset.status==='connected')`, 10000), 'the NAS card is connected');
  await fits(p, 'with the NAS');
  // ---- The address for machines (E66 follow-up): an app in Docker ----
  // The listener binds inside the container; the operator publishes its
  // port on a private host address (a forwarder stands in for Docker's
  // published port, on another loopback address where the host has one)
  // and enters that address in Beheer. New codes and the listener's
  // certificate carry it; a machine checks and enrolls through it.
  const listenAt = sql(`SELECT value FROM server_settings WHERE key='machines_listen'`).split(',')[0];
  const [lhost, lport] = [listenAt.slice(0, listenAt.lastIndexOf(':')), +listenAt.slice(listenAt.lastIndexOf(':') + 1)];
  const published = await new Promise(res => {
    const srv = net.createServer(c => { const up = net.connect(lport, lhost); c.pipe(up); up.pipe(c); c.on('error', () => up.destroy()); up.on('error', () => c.destroy()) });
    fakes.push({ stop: () => srv.close() });
    const at = h => srv.listen(0, h, () => res(`${h}:${srv.address().port}`));
    srv.once('error', () => { srv.removeAllListeners('error'); at('127.0.0.1') });
    at('127.0.0.2');
  });
  const adv = `${linked} [data-advertise]`;
  // A linked machine's saved link (state/link.json): addresses and CA pin.
  const saved = dir => { try { return JSON.parse(readFileSync(join(dir, 'link.json'), 'utf8')) } catch { return null } };
  const savedUntil = async (dir, ok) => { for (let i = 0; i < 80; i++) { const s = saved(dir); if (s && ok(s)) return s; await sleep(250) } return saved(dir) };
  const nasState = nas.map['/state'];
  const nasBefore = saved(nasState);
  check(nasBefore?.addrs?.[0] === listenAt, 'the NAS enrolled with the listener address', JSON.stringify(nasBefore));
  check(await p.until(`return !!document.querySelector('${adv} summary')?.textContent.includes('het adres van de koppelpoort zelf')`), 'Machines shows the address for machines, none set', await p.ev(`return document.querySelector('${linked} [data-listener]')?.innerHTML`));
  await p.ev(`document.querySelector('${adv}').open=true`);
  check(await p.ev(`const d=document.querySelector('${adv}');return d.textContent.includes('${listenAt}')&&d.textContent.includes('compose.yaml')&&d.textContent.includes('100.64.x.x')&&d.textContent.includes('nieuwe code')`),
    'it says where the listener binds, how to publish the port, the limits and that linked machines follow a change');
  const saveAdv = async v => { await p.type(`${adv} [name=advertise]`, v); await p.click(`${adv} [data-advertise-save]`) };
  // A public address is refused with the reason in plain words and the
  // private networks that do work, Tailscale's 100.64/10 among them (rule 5,
  // 25 Dec 2026; the Go test saves one).
  await saveAdv('203.0.113.5');
  check(await p.until(`const e=document.querySelector('${adv} [data-advertise-error]');return !e.hidden&&e.textContent.includes('openbaar adres')&&e.textContent.includes('iedereen op internet')&&e.textContent.includes('100.64')&&document.querySelector('${adv} [name=advertise]').getAttribute('aria-invalid')==='true'`),
    'a public address is refused, saying why and which addresses work');
  if (process.env.E2E_SHOTS) {
    for (const [w, h] of [[1440, 900], [390, 844]]) for (const theme of ['light', 'dark']) {
      await p.size(w, h);
      await p.ev(`document.documentElement.dataset.theme='${theme}';document.querySelector('${adv}').scrollIntoView({block:'start',behavior:'instant'})`);
      await sleep(200);
      await p.shot(`${process.env.E2E_SHOTS}/machinelink-public-${w}-${theme}.png`);
    }
    await p.ev(`delete document.documentElement.dataset.theme`);
    await p.size(1440, 900);
  }
  await saveAdv('kelder.example');
  check(await p.until(`const e=document.querySelector('${adv} [data-advertise-error]');return !e.hidden&&e.textContent.includes('Een naam kan niet')`), 'a name is refused as not an address');
  check(sql(`SELECT count(*) FROM server_settings WHERE key='machines_advertise' AND value<>''`) === '0', 'nothing refused is kept');
  await saveAdv(published);
  check(await p.until(`return document.querySelector('${adv} summary')?.textContent.includes('${published}')&&document.querySelector('${linked} [data-listen]')?.textContent.includes('${published}')`, 10000),
    'saved: the summary and the listener line name the published address');
  check(await p.ev(`return document.querySelector('${adv}').open`), 'the section stays open after saving');
  // The NAS, linked before, follows in its next heartbeat: the published
  // address first in its saved link, the same CA pin, no new code.
  const nasAfter = await savedUntil(nasState, s => s.addrs?.[0] === published);
  check(nasAfter?.addrs?.[0] === published && nasAfter.ca_sha256 === nasBefore.ca_sha256 && nasAfter.id === nasBefore.id,
    'the linked NAS takes the published address over under the same CA pin', JSON.stringify(nasAfter));
  check(await p.until(`return [...document.querySelectorAll('${others}')].some(c=>c.textContent.includes('NAS van Kim')&&c.dataset.status==='connected')`, 10000), 'the NAS stays connected');
  await fits(p, 'with the address for machines');
  if (process.env.E2E_SHOTS) for (const [w, h] of [[1440, 900], [390, 844]]) { await p.size(w, h); await p.ev(`document.querySelector('${adv}').scrollIntoView({block:'start',behavior:'instant'})`); await sleep(200); await p.shot(`${process.env.E2E_SHOTS}/machinelink-advertise-${w}.png`) }
  await p.size(1440, 900);

  await p.click(`${linked} [data-machine-add]`);
  await p.until(`return !!document.querySelector('#admMachineDlg[open] [name=name]')`);
  await p.type('#admMachineDlg [name=name]', 'Kast op zolder');
  await p.click('#admMachineDlg [data-make]');
  const kastCode = await p.until(`return document.querySelector('#admMachineDlg [data-copy-text=code]')?.textContent`);
  check(await p.until(`const li=document.querySelector('#admMachineDlg [data-reach-addrs] li[data-addr="${published}"]');return !!li&&li.dataset.ok==='1'&&li.textContent.includes('adres voor machines')&&
      document.querySelectorAll('#admMachineDlg [data-reach-addrs] li').length===1`, 10000),
    'the reachability block lists only the published address, which answers', await p.ev(`return document.querySelector('#admMachineDlg [data-reach]')?.textContent`));
  const kastProbe = fromImage(await p.ev(`return document.querySelector('#admMachineDlg [data-copy-text=check]')?.textContent`));
  const kastProbed = await new Promise(res => kastProbe.proc.on('exit', c => res(c)));
  check(kastProbed === 0 && kastProbe.log.includes(`ok   ${published}: reached the app`) && !kastProbe.log.includes('ok   ' + listenAt) && !kastProbe.log.includes(kastCode),
    'the check dials the published address only and passes the listener certificate there', kastProbe.log);
  check(await p.until(`const h=document.querySelector('#admMachineDlg [data-heard]');return h?.dataset.heardFrom&&h.textContent.includes('${listenAt}')`, 10000), 'the dialog hears it, via the address inside');
  const kast = machine(kastCode);
  check(await p.until(`return document.querySelector('#admMachineDlg [data-wait]')?.hasAttribute('data-linked')`, 25000), 'the machine enrolls through the published port', kast.log);
  await p.click('#admMachineDlg [data-close]');
  check(await p.until(`return [...document.querySelectorAll('${others}')].some(c=>c.textContent.includes('Kast op zolder')&&c.dataset.status==='connected')`, 10000), 'its card is connected');

  // Wissen: new codes carry the listener's own address again; it is audited.
  await p.ev(`document.querySelector('${adv}').open=true`);
  await p.click(`${adv} [data-advertise-clear]`);
  check(await p.until(`return document.querySelector('${adv} summary')?.textContent.includes('het adres van de koppelpoort zelf')&&document.querySelector('${linked} [data-listen]')?.textContent.includes('${listenAt}')`, 10000), 'Wissen goes back to the listener address');
  check(sql(`SELECT count(*) FROM admin_log WHERE action='machines_advertise'`) === '2', 'saving and clearing are in the audit log');
  const kastAfter = await savedUntil(join(kast.dir, 'state'), s => s.addrs?.[0] === listenAt);
  check(kastAfter?.addrs?.[0] === listenAt, 'the machine linked via the published port follows back to the listener address', JSON.stringify(kastAfter));
  check(!kast.log.includes(kastCode), 'the machine never logs the code');
  // E67: the real binary on a NAS reports no GPU readiness. The same binary
  // as the CUDA images start it (AKKOORD_MACHINE_GPU=1) on this runner, which
  // has no usable NVIDIA GPU, is a container started without --gpus all: its
  // Details say so and what to do. A runner with nvidia-smi installed but no
  // device reachable (a sandbox) reports that the driver does not answer,
  // also for the NAS: NVIDIA tools are there, so it is worth showing.
  const smi = spawnSync('sh', ['-c', 'command -v nvidia-smi']).status === 0;
  const nasReady = JSON.parse(cli('list', '-json')).find(m => m.name === 'NAS van Kim')?.offers?.ready;
  check(smi ? nasReady?.nvidia === 'failed' : !nasReady && await p.ev(`return ![...document.querySelectorAll('${others}')].find(c=>c.textContent.includes('NAS van Kim'))?.querySelector('[data-ready]')`),
    smi ? 'nvidia-smi without a device: even the NAS says the driver does not answer' : 'the NAS reports no GPU readiness and its card shows none', nasReady);
  const gpuCode = JSON.parse(cli('code', '-name', 'gpu-doos', '-ttl', '10m', '-json')).code;
  const gdir = mkdtempSync(join(tmpdir(), 'akkoord-machine-'));
  const gproc = spawn(bin, ['machine', '-state', join(gdir, 'state'), '-join', join(gdir, 'join')],
    { env: { ...process.env, AKKOORD_MACHINE_CODE: gpuCode, AKKOORD_MACHINE_GPU: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  const gm = { proc: gproc, dir: gdir, log: '' };
  gproc.stdout.on('data', d => { gm.log += d }); gproc.stderr.on('data', d => { gm.log += d });
  machines.push(gm);
  await p.ev(`document.activeElement?.blur?.()`);
  const gpuCard = `[...document.querySelectorAll('${others}')].find(c=>c.querySelector('h4')?.textContent.includes('gpu-doos'))`;
  check(await p.until(`const c=${gpuCard};if(!c?.querySelector('[data-ready]'))return false;c.querySelector('details[data-details]').open=true;return true`, 30000),
    'a GPU machine reports its readiness over the real heartbeat', gm.log);
  const gt = await p.ev(`return ${gpuCard}.querySelector('[data-ready]').textContent.replace(/\\s+/g,' ')`);
  check(gt.includes(smi ? 'Het NVIDIA-stuurprogramma antwoordt niet' : 'Geen NVIDIA-stuurprogramma zichtbaar') && gt.includes('--gpus all') && /Gemeten/.test(gt),
    'without a usable driver: said, with what to do and when it was measured', gt);
  check(JSON.parse(cli('list', '-json')).find(m => m.name === 'gpu-doos')?.offers?.ready?.nvidia === (smi ? 'failed' : 'missing'), 'the app keeps the report as sent', smi);
  await fits(p, 'with a GPU machine');
  finish();
} catch (e) { finish(e) } finally { cleanup() }
