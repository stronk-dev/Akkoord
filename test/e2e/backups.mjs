// Database backups on a linked machine (M04, DESIGN §9 "Backups on a
// machine"). Beheer → Server says backups are not set up and points to the
// duty. A real `akkoord machine -store …` links; ticking "Back-ups van de
// database" under Bewaren on its card opens its backups/ folder and the app
// ships a sealed snapshot by itself; the card and the summary line name the
// machine. The Server tab shows the last backup's age and size, the machine
// and its health; "Nu back-up maken" adds one and "Hersteltest" restores a
// disposable copy and checks it. `akkoord admin backup restore -to DIR` fetches a snapshot through
// the running server and verifies it; `-from` opens a file copied from the
// machine with backup.key. A damaged snapshot is refused. 1440 and 390 px.
// usage: node test/e2e/backups.mjs <baseURL> <setup invite> <akkoord binary> <db>   (see run.sh)
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { page, check, finish, sleep } from './cdp.mjs';
const [base, invite, bin, db] = process.argv.slice(2);
const sql = q => execFileSync('sqlite3', ['-cmd', '.timeout 5000', db, q], { encoding: 'utf8' }).trim();
const admin = (...args) => execFileSync(bin, ['admin', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

const dirs = [];
const temp = () => { const d = mkdtempSync(join(tmpdir(), 'akkoord-backups-')); dirs.push(d); return d };
let proc;
const cleanup = () => { proc?.kill('SIGTERM'); for (const d of dirs) rmSync(d, { recursive: true, force: true }) };
const wait = async (ok, n = 60) => { for (let i = 0; i < n; i++) { if (ok()) return true; await sleep(250) } return false };
const card = '#admBackup';

try {
  const p = await page(base);
  await p.join(invite, 'Anna');
  admin('grant', '-account', sql('SELECT min(id) FROM accounts'), '-data', db);

  // ---- not set up yet: the card points to the duty ----
  await p.go('/beheer?tab=server&focus=admBackup');
  check(await p.until(`const t=document.querySelector('${card}')?.textContent||'';return t.includes('Niet ingesteld')&&t.includes('Back-ups van de database')&&document.querySelector('${card} .admstrip')?.dataset.state==='none'`, 10000),
    'Server says backups are not set up and names the machine duty', await p.ev(`return document.querySelector('${card}')?.textContent`));

  // ---- a machine with a store folder links and offers backups ----
  // The remote failure summary only retains the first FAIL line. execFileSync
  // puts the reason on a later line, and stdout may contain a join code.
  let issued;
  try {
    issued = admin('machine', 'code', '-name', 'kluis', '-json', '-data', db);
  } catch (e) {
    const reason = String(e.stderr || '').replace(/AKM1-[A-Z2-7-]+/g, '[redacted]').trim().replace(/\s+/g, ' ');
    throw new Error(`machine code (${e.signal || e.code || e.status}): ${reason || 'no stderr'}`);
  }
  const code = JSON.parse(issued).code;
  const mdir = temp();
  const pool = join(mdir, 'pool');
  let log = '';
  proc = spawn(bin, ['machine', '-state', join(mdir, 'state'), '-join', join(mdir, 'join'), '-store', pool],
    { env: { ...process.env, AKKOORD_MACHINE_CODE: code }, stdio: ['ignore', 'pipe', 'pipe'] });
  proc.stdout.on('data', d => { log += d });
  proc.stderr.on('data', d => { log += d });
  const kid = await (async () => { for (let i = 0; i < 80; i++) { const id = sql(`SELECT id FROM machines WHERE name='kluis'`); if (id) return id; await sleep(250) } return '' })();
  check(!!kid, 'kluis enrolled', log);
  await p.go('/beheer?tab=machines');
  const box = `#admMachines [data-machine="${kid}"]`;
  check(await p.until(`const f=document.querySelector('${box} [data-duty="class:backups"]');return !!f&&!f.checked`, 15000),
    'kluis offers Back-ups van de database under Bewaren, unticked', await p.ev(`return document.querySelector('#admMachines')?.textContent`));
  check(!existsSync(join(pool, 'backups')), 'no backups folder before the duty');
  await p.click(`${box} [data-duty="class:backups"]`);
  check(await p.until(`return document.querySelector('${box} [data-duty="class:backups"]')?.checked`, 10000), 'the duty is ticked');
  check(await wait(() => existsSync(join(pool, 'backups', '.akkoord-vault')), 80), 'kluis opened its backups folder', log);
  check(!existsSync(join(pool, '.akkoord-vault')), 'a backups duty does not mark the recordings store');
  check(await wait(() => +sql(`SELECT count(*) FROM db_backups`) >= 1, 120), 'the app shipped a backup by itself', log);
  const objects = () => readdirSync(join(pool, 'backups')).filter(f => f.endsWith('.object'));
  const first = objects()[0];
  const raw = readFileSync(join(pool, 'backups', first));
  check(!raw.includes('SQLite format 3') && !raw.includes('Back-upband') && !raw.includes('Anna'), 'the machine holds ciphertext only');
  check(existsSync(join(dirname(db), 'backup.key')) && !raw.includes(readFileSync(join(dirname(db), 'backup.key'), 'utf8').trim()), 'backup.key stays on the app host');

  // ---- the machines page names the machine ----
  await p.go('/beheer?tab=machines');
  check(await p.until(`const r=document.querySelector('${box} [data-row="class:backups"]');return !!r&&r.querySelector('[data-duty]').checked&&r.querySelector('[data-status]').textContent==='versleuteld'
      &&(document.getElementById('admMachSummary')?.textContent||'').includes('kluis bewaart back-ups van de database')`, 15000),
    'the card and the summary: back-ups on kluis', await p.ev(`return document.getElementById('admMachSummary')?.textContent+' | '+document.querySelector('${box} [data-row="class:backups"]')?.textContent`));
  check(await p.ev(`const r=document.querySelector('#admMachines [data-machine=app] [data-row="class:backups"]');return !!r&&!r.querySelector('input')&&r.textContent.includes('Niet hier')&&r.querySelector('a[data-goto="${kid}"]')?.textContent==='Wijzigen bij kluis'`),
    'Deze server keeps no backups of its own, says why and links to kluis\'s row');

  // ---- Server tab: last backup, Nu back-up maken, Hersteltest ----
  await p.go('/beheer?tab=server&focus=admBackup');
  check(await p.until(`const c=document.querySelector('${card}');return c&&c.textContent.includes('geleden')&&c.querySelector('[data-backup-machine]')?.textContent.includes('kluis')&&c.querySelector('[data-backup-health]')?.textContent==='Gezond'&&!c.classList.contains('on')&&c.querySelector('[data-backup-strip]')?.dataset.state==='ok'&&/In orde|Back-up loopt/.test(c.querySelector('[data-backup-strip]').textContent)`, 15000),
    'the card opens with a status strip (In orde, the last run) and shows age, size, kluis and Gezond', await p.ev(`return document.querySelector('${card}')?.textContent`));
  check(await p.ev(`const t=document.querySelector('${card}').textContent;return t.includes('15 minuten')&&t.includes('backup.key')&&/MB|GB/.test(t)`), 'with the interval, the size and the key to keep');
  check(await p.ev(`const a=document.querySelector('${card} [data-backup-setting]');return a?.textContent==='Instellen bij kluis'&&a.getAttribute('href').includes('card=${kid}')&&a.getAttribute('href').includes('row=class%3Abackups')&&!document.querySelector('${card} :disabled')`),
    'the setting is a link to kluis\'s Back-ups row; no disabled button');
  const before = +sql(`SELECT count(*) FROM db_backups`);
  await p.until(`return !!document.querySelector('${card} [data-backup-run]')`, 10000);
  await p.click(`${card} [data-backup-run]`);
  check(await p.until(`return document.querySelector('#toast')?.textContent.includes('Back-up gemaakt')`, 20000), 'Nu back-up maken: a toast', await p.ev(`return document.querySelector('#toast')?.textContent`));
  check(+sql(`SELECT count(*) FROM db_backups`) === before + 1, 'one more backup recorded');
  await p.until(`return !!document.querySelector('${card} [data-backup-drill]')`, 10000);
  await p.click(`${card} [data-backup-drill]`);
  check(await p.until(`return document.querySelector('${card} [data-backup-drill-result]')?.textContent.startsWith('Gelukt')`, 20000),
    'Hersteltest: the restored copy is whole', await p.ev(`return document.querySelector('${card}')?.textContent`));
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await p.size(w, h);
    await sleep(250);
    check(await p.ev(`const c=document.querySelector('${card}');const r=c.getBoundingClientRect();return r.width>0&&c.scrollWidth<=c.clientWidth+1&&r.right<=innerWidth+1&&[...c.querySelectorAll('button')].every(b=>b.getBoundingClientRect().right<=r.right+1)`),
      `the backup card fits at ${w}px`);
    if (process.env.E2E_SHOTS) await p.shot(`${process.env.E2E_SHOTS}/backups-${w}.png`);
  }
  await p.size(1440, 900);

  // The link opens the row that owns the setting.
  await p.click(`${card} [data-backup-setting]`);
  check(await p.until(`const r=document.querySelector('${box} [data-row="class:backups"]');if(!r)return false;const b=r.getBoundingClientRect();return location.search.includes('tab=machines')&&b.top>=0&&b.bottom<=innerHeight&&!!r.querySelector('[data-duty="class:backups"]')`, 15000),
    'Instellen bij kluis opens kluis\'s Back-ups row in view');
  // ---- the CLI restore drill, through the running server ----
  const listed = admin('backup', 'list', '-data', db);
  check(/akb-\d{8}T\d{6}Z-/.test(listed), 'admin backup list shows the snapshots', listed);
  const to = join(temp(), 'drill');
  const out = admin('backup', 'restore', '-data', db, '-to', to);
  check(out.includes('integrity_check ok') && existsSync(join(to, 'akkoord.db')), 'admin backup restore -to: fetched, opened and verified', out);
  check(sql(`SELECT count(*) FROM db_backup_requests WHERE kind='fetch' AND state='done'`) === '1', 'the running server answered the fetch');
  // Without a server: a file copied from the machine and backup.key.
  const copied = join(temp(), first);
  writeFileSync(copied, readFileSync(join(pool, 'backups', objects().sort().at(-1))));
  const off = admin('backup', 'restore', '-from', copied, '-key', join(dirname(db), 'backup.key'), '-to', join(temp(), 'offline'));
  check(off.includes('integrity_check ok'), 'admin backup restore -from a machine file', off);

  // ---- a damaged snapshot is refused ----
  const newest = sql(`SELECT key FROM db_backups ORDER BY created_at DESC, key DESC LIMIT 1`);
  const f = join(pool, 'backups', newest + '.object');
  const bytes = readFileSync(f);
  bytes[bytes.length - 64] ^= 0xff;
  writeFileSync(f, bytes);
  let refused = '';
  try { admin('backup', 'restore', '-data', db, '-to', join(temp(), 'bad'), '-snapshot', newest) } catch (e) { refused = String(e.stderr || e.message) }
  check(/damaged|could not/.test(refused), 'the CLI refuses the damaged snapshot', refused);
  await p.go('/beheer?tab=server&focus=admBackup');
  await p.until(`return !!document.querySelector('${card} [data-backup-drill]')`, 10000);
  await p.click(`${card} [data-backup-drill]`);
  check(await p.until(`const t=document.querySelector('${card} [data-backup-drill-result]')?.textContent||'';return t.includes('Mislukt')&&t.includes('beschadigd')`, 20000),
    'Hersteltest says the snapshot is damaged', await p.ev(`return document.querySelector('${card}')?.textContent`));
  check(!existsSync(join(dirname(db), 'backup-restore', newest + '.akbak')), 'no damaged copy is kept');
  finish();
} catch (e) { finish(e) } finally { cleanup() }
