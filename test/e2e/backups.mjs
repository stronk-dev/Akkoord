// Backups to a folder on this server (E19, DESIGN §9 "Backups to a folder"):
// on one box Basis says the backup is missing and its step opens the Back-up
// card's folder form; a wrong path is explained and never made; the folder of
// the "USB disk" fills with sealed copies of the database, recordings and
// media; Basis turns green; Hersteltest passes; an unmounted disk is named
// without writing to the mount point; `akkoord admin backup restore -dir`
// brings every file back with matching checksums; Stoppen keeps the files.
// Then backups on a linked machine (M04, E22, DESIGN §9 "Backups on a
// machine"): the same scope as the folder. Beheer → Server says backups are
// not set up and points to the duty. A real `akkoord machine -store …`
// links; ticking "Back-ups" under Bewaren on its card opens its backups/
// folder and the app ships a sealed snapshot and every recordings and media
// file by itself (Anna's uploaded recording included); the card and the
// summary line name the machine. The Server tab shows what it holds, the
// last backup's age and size, the machine and its health; "Nu back-up
// maken" adds one and "Hersteltest" restores a disposable copy, opens every
// file and runs check-recordings on it. When the recording's copy is gone
// from the machine, Hersteltest names it with its band; the next run sends
// it again. `akkoord admin backup restore -dir` on the machine's backups/
// folder brings the recording back byte for byte; `-to DIR` fetches a
// snapshot through the running server and verifies it; `-from` opens a file
// copied from the machine with backup.key. A damaged snapshot is refused.
// 1440 and 390 px.
// usage: node test/e2e/backups.mjs <baseURL> <setup invite> <akkoord binary> <db>   (see run.sh)
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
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

  // ---- E19: one box, Basis leads to a folder on this server ----
  const data = dirname(db);
  const fixtures = { [join(data, 'media', '9001.o.jpg')]: Buffer.from('e2e-photo-original '.repeat(400)), [join(data, 'recordings', '9001.wav')]: Buffer.from('e2e-take '.repeat(30000)) };
  for (const [f, b] of Object.entries(fixtures)) { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, b) }
  const sum = b => createHash('sha256').update(b).digest('hex');
  // The "USB disk": outside the server's data folder (the runner's TMPDIR is inside it).
  const usb = mkdtempSync(join(dirname(data), 'usb-'));
  dirs.push(usb);
  const basisItem = `#admSetup [data-journey=basis] [data-item="Back-up"]`;
  await p.go('/beheer');
  check(await p.until(`const i=document.querySelector('${basisItem}');return i&&i.dataset.on==='false'&&i.textContent.includes('USB-schijf')&&!!i.querySelector('[data-item-action]')`, 15000),
    'Basis: the backup is missing, says what to use and has its own step', await p.ev(`return document.querySelector('${basisItem}')?.textContent`));
  await p.click(`${basisItem} [data-item-action]`);
  check(await p.until(`return location.search.includes('tab=bewaken')&&!!document.querySelector('${card} [data-folder-form] [name=path]')`, 15000),
    'the step opens the folder form on the Back-up card', await p.ev(`return location.href+' | '+document.querySelector('${card}')?.textContent`));
  check(await p.ev(`const t=document.querySelector('${card}').textContent;return t.includes('Niet ingesteld')&&t.includes('USB-schijf')&&t.includes('vink Back-ups aan')&&t.includes('-backup-stamp')&&document.querySelector('${card} .admstrip')?.dataset.state==='none'`),
    'not set up: the folder first, a machine and an own job as the other ways', await p.ev(`return document.querySelector('${card}')?.textContent`));
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await p.size(w, h);
    await sleep(250);
    check(await p.ev(`const c=document.querySelector('${card}');const r=c.getBoundingClientRect();const i=c.querySelector('[name=path]').getBoundingClientRect();return r.width>0&&c.scrollWidth<=c.clientWidth+1&&i.right<=r.right+1&&c.querySelector('[data-folder-use]').getBoundingClientRect().height>=36`),
      `the folder form fits at ${w}px`, await p.ev(`const c=document.querySelector('${card}');const r=c.getBoundingClientRect();const i=c.querySelector('[name=path]').getBoundingClientRect();const b=c.querySelector('[data-folder-use]').getBoundingClientRect();return JSON.stringify({sw:c.scrollWidth,cw:c.clientWidth,ir:i.right,rr:r.right,bh:b.height})`));
    if (process.env.E2E_SHOTS) await p.shot(`${process.env.E2E_SHOTS}/backups-folder-pick-${w}.png`);
  }
  const pick = async path => { await p.type(`${card} [data-folder-form] [name=path]`, path); await p.click(`${card} [data-folder-use]`) };
  await pick(join(usb, 'not-mounted-yet'));
  check(await p.until(`const e=document.querySelector('${card} [data-folder-error]');return e&&!e.hidden&&e.textContent.includes('aangekoppeld')`, 10000),
    'a folder that is not there: told to mount the disk', await p.ev(`return document.querySelector('${card} [data-folder-error]')?.textContent`));
  check(!existsSync(join(usb, 'not-mounted-yet')), 'the missing folder is not made');
  await pick('backup');
  check(await p.until(`return document.querySelector('${card} [data-folder-error]')?.textContent.includes('volledige pad')`, 10000), 'a relative path: asks for the full path');
  await pick(join(data, 'recordings'));
  check(await p.until(`return document.querySelector('${card} [data-folder-error]')?.textContent.includes('buiten')`, 10000), 'the recordings folder itself is refused');
  await pick(usb);
  check(await p.until(`return document.querySelector('#toast')?.textContent.includes('Map gekozen')`, 10000), 'Map gebruiken: a toast says the first backup runs',
    await p.ev(`return document.querySelector('#toast')?.textContent+' | '+document.querySelector('${card} [data-folder-error]')?.textContent`));
  check(await p.until(`const c=document.querySelector('${card}');const s=c?.querySelector('[data-folder-strip]');return s?.dataset.state==='ok'&&s.textContent.includes('In orde')&&s.textContent.includes('geleden')&&c.querySelector('[data-folder-path]')?.textContent.includes(${JSON.stringify(usb)})`, 30000),
    'the card: In orde, the last good copy and the folder', await p.ev(`return document.querySelector('${card}')?.textContent`));
  check(await p.ev(`const c=document.querySelector('${card}');return c.querySelector('[data-folder-what]').textContent.includes('opnames')&&c.querySelector('[data-folder-what]').textContent.includes(' bestanden')&&/vrij op die schijf/.test(c.querySelector('[data-folder-space]').textContent)&&c.textContent.includes('backup.key')&&c.querySelector('[data-folder-restore]').textContent.includes('restore -dir')`),
    'what it holds (with the recordings and media), the space, the key and the way back', await p.ev(`return document.querySelector('${card}')?.textContent`));
  check(+sql(`SELECT count(*) FROM backup_files WHERE dest='folder'`) >= 2, 'the recordings and media files are in the manifest', sql(`SELECT class||'/'||name FROM backup_files`));
  const sealed = [];
  const walk = d => { for (const e of readdirSync(d, { withFileTypes: true })) { const f = join(d, e.name); e.isDirectory() ? walk(f) : sealed.push(f) } };
  walk(usb);
  check(sealed.some(f => f.endsWith('.akbak')) && sealed.some(f => f.endsWith('.akobj')) && existsSync(join(usb, '.akkoord-backup')), 'the folder holds a snapshot, sealed files and the marker', sealed.join(' '));
  const key = readFileSync(join(data, 'backup.key'), 'utf8').trim();
  check(sealed.every(f => { const b = readFileSync(f); return !b.includes('SQLite format 3') && !b.includes('e2e-photo') && !b.includes('e2e-take') && !b.includes('Back-upband') && !b.includes(key) }),
    'everything in the folder is ciphertext; backup.key is not there');
  // ---- E20: the recovery sheet, before the backup counts ----
  await p.go('/beheer');
  check(await p.until(`const i=document.querySelector('${basisItem}');return i?.dataset.on==='false'&&i.textContent.includes('herstelblad is nog niet bewaard')&&i.querySelector('[data-item-action]')?.textContent.includes('Herstelblad bewaren')`, 15000),
    'Basis: the folder backup runs, but waits for the recovery sheet', await p.ev(`return document.querySelector('${basisItem}')?.textContent`));
  await p.click(`${basisItem} [data-item-action]`);
  const rec = `${card} [data-recovery]`;
  check(await p.until(`const r=document.querySelector('${rec}');return r?.dataset.recoveryState==='open'&&document.activeElement===r.querySelector('[data-recovery-print]')&&r.querySelector('[data-recovery-strip]')?.dataset.state==='warn'&&r.textContent.includes('Nog niet bewaard')&&document.querySelector('${card}').classList.contains('on')`, 15000),
    'the step lands on the sheet: not kept yet, Print focused, the card asks for attention', await p.ev(`return location.search+' | '+document.activeElement?.outerHTML.slice(0,80)+' | '+document.querySelector('${rec}')?.textContent`));
  check(await p.ev(`return document.querySelector('${rec}').textContent.includes('Wie dit blad heeft')`), 'the sheet part warns that the sheet opens the backups');
  const confirm = async code => { await p.ev(`const i=document.querySelector('${rec} [name=check]');i.value=${JSON.stringify(code)};`); await p.click(`${rec} [data-recovery-confirm]`) };
  await confirm('');
  check(await p.until(`const e=document.querySelector('${rec} [data-recovery-error]');return e&&!e.hidden&&e.textContent.includes('Typ de controlecode')`, 5000), 'an empty check code: asked to type it');
  await confirm('AAA-AAA');
  check(await p.until(`return document.querySelector('${rec} [data-recovery-error]')?.textContent.includes('Print of bewaar eerst')`, 5000), 'confirming before the sheet was opened: print or save it first');
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await p.size(w, h);
    await sleep(250);
    check(await p.ev(`const c=document.querySelector('${card}'),r=c.getBoundingClientRect();return c.scrollWidth<=c.clientWidth+1&&[...c.querySelectorAll('${rec} button,${rec} input')].every(b=>b.getBoundingClientRect().right<=r.right+1&&b.getBoundingClientRect().height>=36)`), `the sheet part fits at ${w}px`);
    if (process.env.E2E_SHOTS) { await p.ev(`document.querySelector('${rec}').scrollIntoView({block:'center'})`); await sleep(150); await p.shot(`${process.env.E2E_SHOTS}/backups-recovery-open-${w}.png`) }
  }
  // The sheet prints on one A4 page in each language (the admin's choice in Ik → Instellingen).
  const cats = Object.fromEntries(['nl', 'en', 'de', 'fr'].map(l => [l, JSON.parse(readFileSync(new URL(`../../web/i18n/${l}.json`, import.meta.url), 'utf8'))]));
  let check6 = '', recCode = '';
  for (const lang of ['en', 'de', 'fr', '']) {
    await p.size(1440, 900);
    await p.go('/ik/instellingen');
    await p.until(`return !!document.querySelector('[data-lang="${lang}"]')`, 10000);
    if (!(await p.ev(`return document.querySelector('[data-lang="${lang}"]').classList.contains('on')`))) await p.click(`[data-lang="${lang}"]`);
    const want = lang || 'nl';
    check(await p.until(`return document.documentElement.lang==='${want}'`, 12000), `language ${want}`);
    await p.go('/beheer?tab=bewaken&focus=admBackup&row=recovery');
    await p.until(`return !!document.querySelector('${rec} [data-recovery-print]')`, 15000);
    await p.ev(`window.__printed=0;window.print=()=>{window.__printed++}`);
    await p.click(`${rec} [data-recovery-print]`);
    check(await p.until(`return window.__printed===1&&!!document.querySelector('#print [data-recovery-sheet]')`, 10000), `${want}: Herstelblad printen opens the print dialog with the sheet`);
    await p.send('Emulation.setEmulatedMedia', { media: 'print' });
    await sleep(200);
    const m = await p.ev(`const s=document.querySelector('#print [data-recovery-sheet]'),r=s.getBoundingClientRect();
      const a4={height:297*96/25.4,width:210*96/25.4}; // CSS px per mm
      return {h:s.scrollHeight,w:Math.round(r.width),a4h:a4.height,a4w:a4.width,lang:s.lang,title:s.querySelector('h1').textContent,groups:[...s.querySelector('[data-recovery-code]').childNodes].map(n=>n.textContent).join(' ').trim().split(/\\s+/).length,
        check:s.querySelector('[data-recovery-check]').textContent,code:[...s.querySelector('[data-recovery-code]').childNodes].map(n=>n.textContent).join(' ').trim(),shown:getComputedStyle(document.getElementById('print')).display,
        others:[...document.body.children].filter(e=>e.id!=='print'&&getComputedStyle(e).display!=='none').length,raw:/recsheet\\./.test(s.textContent)}`);
    check(m.lang === want && m.title === cats[want]['recsheet.title'] && m.groups === 14 && /^[0-9A-Z]{3}-[0-9A-Z]{3}$/.test(m.check) && !m.raw, `${want}: the sheet in its language, the code in 14 groups and the check code`, m);
    check(m.shown === 'block' && m.others === 0 && m.h <= m.a4h + 1 && m.w <= m.a4w + 1, `${want}: printed, only the sheet shows and it fits one A4 page (${m.h} of ${Math.round(m.a4h)} px)`, m);
    if (process.env.E2E_SHOTS) await p.shot(`${process.env.E2E_SHOTS}/backups-recovery-sheet-${want}.png`);
    await p.send('Emulation.setEmulatedMedia', { media: '' });
    check6 = m.check; recCode = m.code.replace(/\s+/g, '-');
    await p.ev(`dispatchEvent(new Event('afterprint'))`);
    check(await p.until(`return !document.querySelector('#print [data-recovery-sheet]')`, 3000), `${want}: after printing the sheet leaves the page`);
  }
  // Als bestand bewaren: the same words, the code and the bundle.
  await p.ev(`window.__blob=null;const o=URL.createObjectURL;URL.createObjectURL=b=>{window.__blob=b;return o.call(URL,b)}`);
  await p.click(`${rec} [data-recovery-save]`);
  const fileText = await p.until(`return window.__blob&&await window.__blob.text()`, 10000);
  check(typeof fileText === 'string' && fileText.includes('BEGIN AKKOORD RECOVERY') && fileText.includes(recCode) && fileText.includes(check6) && fileText.includes('media/.urlkey') && fileText.startsWith(cats.nl['recsheet.title']),
    'Als bestand bewaren: the recovery file with the code, the check code and the bundle', String(fileText).slice(0, 400));
  check(await p.until(`return document.querySelector('#toast')?.textContent.includes('Bestand bewaard')`, 5000), 'a toast says to move the file off the server');
  const recFile = join(temp(), 'akkoord-herstel.txt');
  writeFileSync(recFile, fileText);
  await confirm('ZZZ-ZZZ');
  check(await p.until(`return document.querySelector('${rec} [data-recovery-error]')?.textContent.includes('niet de controlecode')`, 5000), 'a wrong check code is refused');
  check(await p.ev(`return document.querySelector('${rec}')?.dataset.recoveryState==='open'`), 'and the sheet stays open');
  await confirm(check6.toLowerCase().replace('-', ' '));
  check(await p.until(`const r=document.querySelector('${rec}');return document.querySelector('#toast')?.textContent.includes('Herstelblad bevestigd')&&r?.dataset.recoveryState==='kept'&&r.textContent.includes('Anna')&&r.querySelector('[data-recovery-strip]')?.dataset.state==='ok'&&!r.querySelector('[data-recovery-print]')&&r.textContent.includes('admin backup recovery')&&!document.querySelector('${card}').classList.contains('on')`, 10000),
    'the check code typed in lower case: Bewaard, when and by whom, no sheet any more, the way to a new file on the server', await p.ev(`return document.querySelector('${rec}')?.textContent`));
  check(await p.ev(`return (await fetch('/api/admin/backups/recovery',{headers:{'X-Akkoord':'1'}})).status`) === 410, 'the server never serves the confirmed sheet again');
  check(+sql(`SELECT count(*) FROM backup_recovery WHERE confirmed_at IS NOT NULL`) === 1 && sql(`SELECT count(*) FROM admin_log WHERE action LIKE 'recovery sheet%' AND detail NOT LIKE '%${recCode.slice(0, 9)}%'`) === '2', 'the confirmation and the first showing are in the admin log, by fingerprint only');
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await p.size(w, h);
    await sleep(250);
    check(await p.ev(`const c=document.querySelector('${card}');return c.scrollWidth<=c.clientWidth+1`), `the kept sheet fits at ${w}px`);
    if (process.env.E2E_SHOTS) { await p.ev(`document.querySelector('${rec}').scrollIntoView({block:'center'})`); await sleep(150); await p.shot(`${process.env.E2E_SHOTS}/backups-recovery-kept-${w}.png`) }
  }
  await p.go('/beheer');
  check(await p.until(`return document.querySelector('${basisItem}')?.dataset.on==='true'`, 15000), 'Basis counts the folder as the backup once the sheet is kept',
    await p.ev(`return document.querySelector('${basisItem}')?.textContent`));
  check(await p.ev(`return !document.querySelector('#admAttention [data-attn^=backup]')`), 'no backup point in the attention list');
  // Hersteltest on the folder.
  await p.go('/beheer?tab=bewaken&focus=admBackup');
  await p.until(`return !!document.querySelector('${card} [data-folder-check-run]')`, 15000);
  await p.click(`${card} [data-folder-check-run]`);
  check(await p.until(`return document.querySelector('${card} [data-folder-check]')?.textContent.startsWith('Gelukt')`, 30000),
    'Hersteltest: the database restored and every file whole', await p.ev(`return document.querySelector('${card} [data-folder-check]')?.textContent`));
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await p.size(w, h);
    await sleep(250);
    check(await p.ev(`const c=document.querySelector('${card}');const r=c.getBoundingClientRect();return c.scrollWidth<=c.clientWidth+1&&[...c.querySelectorAll('button')].every(b=>b.getBoundingClientRect().right<=r.right+1)`),
      `the folder card fits at ${w}px`);
    if (process.env.E2E_SHOTS) await p.shot(`${process.env.E2E_SHOTS}/backups-folder-${w}.png`);
  }
  // The USB disk is not mounted: the mount point is an empty folder.
  const away = usb + '-away';
  renameSync(usb, away);
  mkdirSync(usb);
  await p.go('/beheer?tab=bewaken&focus=admBackup');
  check(await p.until(`const c=document.querySelector('${card}');const s=c?.querySelector('[data-folder-strip]');return s?.dataset.state==='warn'&&s.textContent.includes('Map niet bereikbaar')&&c.querySelector('[data-folder-why]')?.textContent.includes('aangekoppeld')&&c.classList.contains('on')&&!c.querySelector('[data-folder-run]')`, 15000),
    'unmounted: Map niet bereikbaar, why, and no button that would write', await p.ev(`return document.querySelector('${card}')?.textContent`));
  await sleep(6000); // the loop's next pass
  check(readdirSync(usb).length === 0, 'nothing is written to the mount point');
  await p.go('/beheer');
  check(await p.until(`const i=document.querySelector('${basisItem}');return i?.dataset.on==='false'&&i.textContent.includes('niet bereikbaar')`, 15000), 'Basis turns red at once and says why');
  rmSync(usb, { recursive: true });
  renameSync(away, usb);
  // Restore from the folder and the key alone, with matching checksums.
  const back0 = join(temp(), 'restored');
  const restored = admin('backup', 'restore', '-dir', usb, '-key', recFile, '-to', back0);
  check(restored.includes('integrity_check ok') && restored.includes('checksums ok') && existsSync(join(back0, 'akkoord.db')), 'admin backup restore -dir -key <recovery file>: database and files restored and checked', restored);
  for (const k of ['backup.key', join('media', '.urlkey')])
    check(existsSync(join(back0, k)) && readFileSync(join(back0, k)).equals(readFileSync(join(data, k))), `the restored data folder has ${k}, byte for byte`);
  const typed = admin('backup', 'restore', '-dir', usb, '-code', recCode.toLowerCase(), '-to', join(temp(), 'typed'));
  check(typed.includes('checksums ok'), 'the recovery code typed from the sheet opens the folder too', typed);
  for (const [f, b] of Object.entries(fixtures)) {
    const back = join(back0, f.includes('/media/') ? 'media' : 'recordings', f.split('/').at(-1));
    check(existsSync(back) && sum(readFileSync(back)) === sum(b), `restored ${f.split('/').slice(-2).join('/')} matches its checksum`);
  }
  // Stoppen keeps the files; the card offers the form again.
  await p.go('/beheer?tab=bewaken&focus=admBackup');
  await p.until(`return !!document.querySelector('${card} [data-folder-stop]')`, 15000);
  await p.click(`${card} [data-folder-stop]`);
  await p.until(`return !!document.querySelector('dialog[open] .pri')`, 5000);
  await p.click('dialog[open] .pri');
  check(await p.until(`return !!document.querySelector('${card} [data-folder-form]')&&document.querySelector('#toast')?.textContent.includes('gestopt')`, 10000), 'Stoppen: the form again');
  check(readdirSync(join(usb, 'db')).length > 0, 'the backups stay in the folder');

  // ---- not set up yet: the card points to the duty ----
  await p.go('/beheer?tab=server&focus=admBackup');
  check(await p.until(`const t=document.querySelector('${card}')?.textContent||'';return t.includes('Niet ingesteld')&&t.includes('vink Back-ups aan')&&document.querySelector('${card} .admstrip')?.dataset.state==='none'`, 10000),
    'Server says backups are not set up and names the machine duty next to the folder', await p.ev(`return document.querySelector('${card}')?.textContent`));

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
    'kluis offers Back-ups under Bewaren, unticked', await p.ev(`return document.querySelector('#admMachines')?.textContent`));
  check(!existsSync(join(pool, 'backups')), 'no backups folder before the duty');
  await p.click(`${box} [data-duty="class:backups"]`);
  check(await p.until(`return document.querySelector('${box} [data-duty="class:backups"]')?.checked`, 10000), 'the duty is ticked');
  check(await wait(() => existsSync(join(pool, 'backups', '.akkoord-vault')), 80), 'kluis opened its backups folder', log);
  check(!existsSync(join(pool, '.akkoord-vault')), 'a backups duty does not mark the recordings store');
  check(await wait(() => +sql(`SELECT count(*) FROM db_backups`) >= 1, 120), 'the app shipped a backup by itself', log);
  const objects = () => readdirSync(join(pool, 'backups')).filter(f => f.startsWith('akb-') && f.endsWith('.object'));
  const files = () => readdirSync(join(pool, 'backups')).filter(f => f.startsWith('ako-') && f.endsWith('.object'));
  check(await wait(() => +sql(`SELECT count(*) FROM backup_files WHERE dest='${kid}'`) >= 2 && files().length >= 2, 120), 'the same scope as the folder: the recordings and media files went to kluis too',
    sql(`SELECT class||'/'||name FROM backup_files WHERE dest='${kid}'`));
  const first = objects()[0];
  const keyText = readFileSync(join(dirname(db), 'backup.key'), 'utf8').trim();
  check([...objects(), ...files()].every(f => { const raw = readFileSync(join(pool, 'backups', f)); return !raw.includes('SQLite format 3') && !raw.includes('Back-upband') && !raw.includes('Anna') && !raw.includes('e2e-take') && !raw.includes('e2e-photo') && !raw.includes('RIFF') && !raw.includes(keyText) }),
    'the machine holds ciphertext only, and never backup.key');

  // ---- the machines page names the machine ----
  await p.go('/beheer?tab=machines');
  check(await p.until(`const r=document.querySelector('${box} [data-row="class:backups"]');return !!r&&r.querySelector('[data-duty]').checked&&r.querySelector('[data-status]').textContent==='versleuteld'
      &&(document.getElementById('admMachSummary')?.textContent||'').includes('kluis bewaart back-ups')`, 15000),
    'the card and the summary: back-ups on kluis', await p.ev(`return document.getElementById('admMachSummary')?.textContent+' | '+document.querySelector('${box} [data-row="class:backups"]')?.textContent`));
  check(await p.ev(`const r=document.querySelector('#admMachines [data-machine=app] [data-row="class:backups"]');return !!r&&!r.querySelector('input')&&r.textContent.includes('Niet hier')&&r.querySelector('a[data-goto="${kid}"]')?.textContent==='Wijzigen bij kluis'`),
    'Deze server keeps no backups of its own, says why and links to kluis\'s row');

  // ---- Anna's recording, uploaded the way a member does (a Partijen job then waits, so after the summary check) ----
  await p.go('/opnames');
  const rec = await p.ev(`const rate=8000,n=rate*6,b=new Uint8Array(44+n*2),v=new DataView(b.buffer),tag=(o,s)=>[...s].forEach((c,i)=>b[o+i]=c.charCodeAt(0));
    tag(0,'RIFF');v.setUint32(4,36+n*2,true);tag(8,'WAVE');tag(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);
    v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);tag(36,'data');v.setUint32(40,n*2,true);
    for(let i=0;i<n;i++)v.setInt16(44+i*2,Math.round(6000*Math.sin(2*Math.PI*220*i/rate)),true);
    let r=await (await fetch('/api/recordings',{method:'POST',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({name:'Repetitie',day:'2026-12-12',part:'avond',size:b.length,type:'audio/wav'})})).json();
    await fetch('/api/recordings/'+r.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
    return (await (await fetch('/api/recordings/'+r.id+'/complete',{method:'POST',headers:{'X-Akkoord':'1'}})).json())`);
  check(rec?.id > 0, 'Anna uploads a recording', rec);
  check(await p.until(`const r=await (await fetch('/api/recordings/${rec.id}')).json();return !!r.id&&!(r.jobs||[]).some(j=>j.state==='queued'||j.state==='running')`, 30000), 'its derived files are made');
  const original = sql(`SELECT CASE WHEN local_token!='' THEN id||'.take-'||local_token||'.'||ext ELSE id||'.'||ext END FROM recordings WHERE id=${rec.id}`);
  const originalSum = sum(readFileSync(join(data, 'recordings', original)));
  const band = sql(`SELECT name FROM workspaces WHERE id=(SELECT workspace_id FROM recordings WHERE id=${rec.id})`);

  // ---- Server tab: last backup, Nu back-up maken, Hersteltest ----
  await p.go('/beheer?tab=server&focus=admBackup');
  check(await p.until(`const c=document.querySelector('${card}');return c&&c.textContent.includes('geleden')&&c.querySelector('[data-backup-machine]')?.textContent.includes('kluis')&&c.querySelector('[data-backup-health]')?.textContent==='Gezond'&&!c.classList.contains('on')&&c.querySelector('[data-backup-strip]')?.dataset.state==='ok'&&/In orde|Back-up loopt/.test(c.querySelector('[data-backup-strip]').textContent)`, 15000),
    'the card opens with a status strip (In orde, the last run) and shows age, size, kluis and Gezond', await p.ev(`return document.querySelector('${card}')?.textContent`));
  check(await p.ev(`const t=document.querySelector('${card}').textContent;return t.includes('15 minuten')&&t.includes('backup.key')&&/MB|GB|kB/.test(t)`), 'with the interval, the size and the key to keep', await p.ev(`return document.querySelector('${card}')?.textContent`));
  check(await p.ev(`const w=document.querySelector('${card} [data-backup-what]')?.textContent||'';return w.includes('opnames')&&w.includes(' bestanden')&&w.includes('backup.key')`), 'what kluis holds: the database, the keys, the recordings and media, sealed',
    await p.ev(`return document.querySelector('${card} [data-backup-what]')?.textContent`));
  check(await p.ev(`const a=document.querySelector('${card} [data-backup-setting]');return a?.textContent==='Instellen bij kluis'&&a.getAttribute('href').includes('card=${kid}')&&a.getAttribute('href').includes('row=class%3Abackups')&&!document.querySelector('${card} :disabled')`),
    'the setting is a link to kluis\'s Back-ups row; no disabled button');
  const before = +sql(`SELECT count(*) FROM db_backups`);
  await p.until(`return !!document.querySelector('${card} [data-backup-run]')`, 10000);
  await p.click(`${card} [data-backup-run]`);
  check(await p.until(`return document.querySelector('#toast')?.textContent.includes('Back-up gestart')`, 20000), 'Nu back-up maken: a toast', await p.ev(`return document.querySelector('#toast')?.textContent`));
  check(await wait(() => +sql(`SELECT count(*) FROM db_backups`) === before + 1, 80), 'one more backup recorded');
  check(sql(`SELECT count(*) FROM backup_files WHERE dest='${kid}' AND class='recordings' AND name='${original}'`) === '1', 'Anna\'s new original went to kluis with that run');
  const drill = async () => {
    await p.until(`return !!document.querySelector('${card} [data-backup-drill]')`, 20000);
    await p.click(`${card} [data-backup-drill]`);
    await p.until(`return !document.querySelector('${card} [data-backup-drill]')`, 5000);
    await p.until(`return !!document.querySelector('${card} [data-backup-drill]')`, 30000);
  };
  await drill();
  check(await p.until(`const d=document.querySelector('${card} [data-backup-drill-result]');return d?.textContent.startsWith('Gelukt')&&d.querySelector('[data-check-recordings=ok]')?.textContent.includes('elk origineel')`, 20000),
    'Hersteltest: the restored copy is whole and check-recordings finds every original', await p.ev(`return document.querySelector('${card}')?.textContent`));

  // ---- the recording's copy is gone from kluis: named, then sent again ----
  const obj = sql(`SELECT obj FROM backup_files WHERE dest='${kid}' AND class='recordings' AND name='${original}'`);
  rmSync(join(pool, 'backups', `ako-${obj}.object`));
  await drill();
  check(await p.until(`const d=document.querySelector('${card} [data-backup-drill-result]');const b=d?.querySelector('[data-check-recordings=bad]')?.textContent||'';return d.textContent.includes('Mislukt')&&b.includes(${JSON.stringify(original)})&&b.includes(${JSON.stringify(band)})&&b.includes('ontbreekt')`, 20000),
    'Hersteltest names the missing original with its band', await p.ev(`return document.querySelector('${card} [data-backup-drill-result]')?.textContent`));
  check(await p.ev(`return document.querySelector('${card}').classList.contains('on')`), 'the card asks for attention');
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await p.size(w, h);
    await sleep(250);
    check(await p.ev(`const c=document.querySelector('${card}');return c.scrollWidth<=c.clientWidth+1`), `the named finding fits at ${w}px`);
    if (process.env.E2E_SHOTS) await p.shot(`${process.env.E2E_SHOTS}/backups-machine-missing-${w}.png`);
  }
  await p.size(1440, 900);
  check(await wait(() => existsSync(join(pool, 'backups', `ako-${obj}.object`)), 120), 'the next run sends the original again', log);
  await p.go('/beheer?tab=server&focus=admBackup');
  await drill();
  check(await p.until(`return document.querySelector('${card} [data-backup-drill-result]')?.textContent.startsWith('Gelukt')`, 20000),
    'Hersteltest passes again', await p.ev(`return document.querySelector('${card} [data-backup-drill-result]')?.textContent`));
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
  // Without a server: the machine's backups/ folder and backup.key bring
  // back the database and every file.
  const whole = join(temp(), 'whole');
  const all = admin('backup', 'restore', '-dir', join(pool, 'backups'), '-key', join(dirname(db), 'backup.key'), '-to', whole);
  check(all.includes('integrity_check ok') && all.includes('checksums ok') && existsSync(join(whole, 'recordings', original)) && sum(readFileSync(join(whole, 'recordings', original))) === originalSum,
    'admin backup restore -dir on the machine\'s backups folder: Anna\'s original back byte for byte', all);
  // One file copied from the machine and backup.key.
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
