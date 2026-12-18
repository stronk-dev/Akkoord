// Beheer → Machines → Gekoppelde machines (M05-3..5): the machine link.
// Machine toevoegen makes a single-use AKM1 code in Beheer; a real
// `akkoord machine` process enrolls with it over mutual TLS on the loopback
// machine listener, and the dialog turns into "… is gekoppeld" with what
// the self-check found. A second machine enrolls with a code from the CLI
// (`akkoord admin machine code`, as make machine does over SSH). The cards
// show name, version, capabilities and last contact; Toegang intrekken
// disconnects at once and the machine notices. 1440 and 390 px.
// usage: node test/e2e/machinelink.mjs <baseURL> <setup invite> <akkoord binary> <db>   (see run.sh)
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

  // ---- Toegang intrekken: at once, and the machine notices ----
  const id = sql(`SELECT id FROM machines WHERE name='kelder'`);
  await p.click(`${linked} [data-machine-revoke="${id}"]`);
  check(await p.until(`return document.querySelector('.dlg[open]')?.textContent.includes('nieuwe code')`), 'revoking asks first');
  await p.click('.dlg[open] .pri');
  check(await p.until(`return document.querySelector('${linked} details [data-machine="${id}"]')?.dataset.status==='revoked'`, 10000), 'kelder moves to Ingetrokken');
  check(await (async () => { for (let i = 0; i < 40; i++) { if (kelder.log.includes('access refused')) return true; await sleep(250) } return false })(), 'the machine is refused and says so', kelder.log);
  check(await p.ev(`return document.querySelector('${linked} [data-machine]:not(details *)')?.dataset.status==='connected'`), 'zolder stays connected');
  check(sql(`SELECT group_concat(action, '|') FROM admin_log WHERE action LIKE 'machine%'`).split('|').includes('machine revoked'), 'the audit log has the revocation');
  await fits(p, 'after revoking');
  finish();
} catch (e) { finish(e) } finally { cleanup() }
