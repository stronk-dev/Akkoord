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
// Then the host is lost (E21, DESIGN §9 "Restoring into place"): the CLI
// refuses to restore over a server in use and restores into an empty place
// with other recordings and media folders; that server starts with its own
// machine listener, Beheer → Machines there names kluis and gives one
// re-point command; a foreign code changes nothing, `akkoord machine
// repoint` brings the running kluis over as itself and the step goes. A
// fresh server writes a one-time code next to its database (never into its
// log); its /herstel page restores only: the
// code, the folder and the recovery code, a staged check, Terugzetten, the
// same process starts again on the restored data, still signed in; anyone
// else sees the server in use. 1440 and 390 px.
// usage: node test/e2e/backups.mjs <baseURL> <setup invite> <akkoord binary> <db>   (see run.sh)
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { page, check, finish, sleep } from './cdp.mjs';
const [base, invite, bin, db] = process.argv.slice(2);
const sql = q => execFileSync('sqlite3', ['-cmd', '.timeout 5000', db, q], { encoding: 'utf8' }).trim();
const admin = (...args) => execFileSync(bin, ['admin', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

const dirs = [];
const temp = () => { const d = mkdtempSync(join(tmpdir(), 'akkoord-backups-')); dirs.push(d); return d };
let proc, stopServers = () => {};
const cleanup = () => { proc?.kill('SIGTERM'); stopServers(); for (const d of dirs) rmSync(d, { recursive: true, force: true }) };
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
    // OPR-1: the real restore first, the drill last, never backup.key from the lost host.
    const way = await p.ev(`const s=document.querySelector('#print [data-recovery-sheet]'),t=s.textContent;return {herstel:t.includes(location.origin+'/herstel'),inplace:t.includes('-in-place -data'),docker:t.includes('docker compose run --rm --entrypoint akkoord'),order:t.indexOf('/herstel')<t.indexOf('-in-place')&&t.indexOf('-in-place')<t.lastIndexOf('-to '),nokey:!t.includes('-key backup.key')}`);
    check(way.herstel && way.inplace && way.docker && way.order && way.nokey, `${want}: the sheet teaches /herstel on this address, then -in-place and Docker, the drill last`, way);
    const dirs = await p.ev(`return [...document.querySelectorAll('#print [data-recovery-sheet] li code')].map(c=>c.textContent)`);
    check(dirs.filter(d => d === 'storage/').length === 1 && dirs.filter(d => d === 'storage/s3/').length === 1 && !dirs.some(d => d.includes('keys/')), `${want}: the sheet names each storage folder once (the machine's and S3's), not every key file`, dirs);
    check(m.shown === 'block' && m.others === 0 && m.h <= m.a4h + 1 && m.w <= m.a4w + 1, `${want}: printed, only the sheet shows and it fits one A4 page (${m.h} of ${Math.round(m.a4h)} px)`, m);
    if (process.env.E2E_SHOTS) await p.shot(`${process.env.E2E_SHOTS}/backups-recovery-sheet-${want}.png`);
    if (process.env.E2E_SHOTS && want === 'nl') for (const dark of [false, true]) for (const [w, h] of [[390, 844], [1440, 900]]) {
      await p.send('Emulation.setEmulatedMedia', { media: 'print', features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
      await p.size(w, h); await sleep(200);
      await p.shot(`${process.env.E2E_SHOTS}/backups-recovery-sheet-nl-${w}${dark ? '-dark' : ''}.png`);
    }
    await p.send('Emulation.setEmulatedMedia', { media: 'print', features: [{ name: 'prefers-color-scheme', value: 'light' }] });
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
  check(fileText.includes('/herstel') && fileText.includes('-in-place') && fileText.includes('--entrypoint akkoord') && !/<\/?code>/.test(fileText), 'the recovery file teaches the same restore as plain text', String(fileText).slice(0, 1200));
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
  // R2-6 ("Telt als 'Deels'"): the job's folder may sit on the database's
  // own disk; then the backup counts for half: Basis says Deels with one
  // step to a second disk, Overzicht lists it, hand-over still accepts it.
  await p.go('/beheer?tab=bewaken&focus=admBackup');
  const oneDisk = await p.until(`return !!document.querySelector('${card} [data-folder-path]')`, 15000) && await p.ev(`return !!document.querySelector('${card} [data-folder-same-disk]')`);
  const basisKept = oneDisk
    ? `const i=document.querySelector('${basisItem}');return i?.dataset.on==='false'&&!!i.querySelector('[data-partial]')&&i.textContent.includes('dezelfde schijf als de database')&&i.querySelector('[data-item-action]')?.textContent.includes('Tweede schijf kiezen')`
    : `return document.querySelector('${basisItem}')?.dataset.on==='true'`;
  await p.go('/beheer');
  check(await p.until(basisKept, 15000), oneDisk ? 'Basis: the folder on the database disk counts as Deels and asks for a second disk' : 'Basis counts the folder as the backup once the sheet is kept',
    await p.ev(`return document.querySelector('${basisItem}')?.textContent`));
  if (oneDisk) {
    check(await p.ev(`return document.querySelector('#admSetup [data-journey=basis]')?.dataset.state==='deels'||document.querySelector('#admSetup [data-journey=basis]')?.textContent.includes('Deels')`), 'the Basis card reads Deels, not Aan',
      await p.ev(`return document.querySelector('#admSetup [data-journey=basis]')?.outerHTML.slice(0,400)`));
    check(await p.until(`return !!document.querySelector('#admAttention [data-attn=backup_one_disk]')`, 10000) && await p.ev(`return [...document.querySelectorAll('#admAttention [data-attn^=backup]')].every(a=>a.dataset.attn==='backup_one_disk')`), 'Overzicht lists the one disk, and nothing else about the backup');
    check(await p.ev(`return (await (await fetch('/api/admin/health')).json()).backup?.one_disk===true`), 'the health answer says one_disk');
    for (const dark of [false, true]) for (const [w, h] of [[390, 844], [1440, 900]]) {
      await p.size(w, h);
      await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
      await sleep(250);
      check(await p.ev(`const i=document.querySelector('${basisItem}');i.scrollIntoView({block:'center'});const r=i.getBoundingClientRect();return r.right<=innerWidth+1`), `the Deels item fits at ${w}px${dark ? ' dark' : ''}`);
      if (process.env.E2E_SHOTS) await p.shot(`${process.env.E2E_SHOTS}/backups-basis-onedisk-${w}${dark ? '-dark' : ''}.png`);
    }
    await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
    await p.size(1440, 900);
  } else check(await p.ev(`return !document.querySelector('#admAttention [data-attn^=backup]')`), 'no backup point in the attention list');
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
  // OPR-1: Terugzetten leads with /herstel, then -in-place and Docker; -to is not offered as the restore.
  check(await p.ev(`const d=document.querySelector('${card} [data-folder-restore]');const t=d?.textContent||'';return !!d.querySelector('[data-restore-way=herstel]')&&t.includes(location.origin+'/herstel')&&t.includes('-in-place')&&t.includes('--entrypoint akkoord')&&t.includes(${JSON.stringify(usb)})&&!/-to …/.test(t)`),
    'Terugzetten: /herstel first, then -in-place with this folder and the Docker form', await p.ev(`return document.querySelector('${card} [data-folder-restore]')?.textContent`));
  // OPR-2: a Hersteltest that fails is no good copy: the strip, Basis, Overzicht and the bell say so.
  const snaps = readdirSync(join(usb, 'db')).filter(f => f.endsWith('.akbak')).sort();
  const victim = join(usb, 'db', snaps[snaps.length - 1]);
  const good = readFileSync(victim), bad = Buffer.from(good);
  for (let i = Math.floor(bad.length / 3); i < Math.floor(bad.length / 3) + 64 && i < bad.length; i++) bad[i] ^= 0xff;
  writeFileSync(victim, bad);
  await p.click(`${card} [data-folder-check-run]`);
  check(await p.until(`const c=document.querySelector('${card}');return c?.querySelector('[data-folder-check]')?.textContent.startsWith('Mislukt')||c?.querySelector('[data-folder-check]')?.textContent.includes('Mislukt')`, 30000),
    'a damaged snapshot: the Hersteltest fails', await p.ev(`return document.querySelector('${card} [data-folder-check]')?.textContent`));
  check(await p.until(`const s=document.querySelector('${card} [data-folder-strip]');return s?.dataset.state==='warn'&&s.textContent.includes('hersteltest mislukt')&&!s.textContent.includes('In orde')`, 15000),
    'the strip says Let op: hersteltest mislukt, never In orde', await p.ev(`return document.querySelector('${card} [data-folder-strip]')?.textContent`));
  for (const dark of [false, true]) for (const [w, h] of [[390, 844], [1440, 900]]) {
    await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
    await p.size(w, h);
    await sleep(250);
    if (process.env.E2E_SHOTS) {
      await p.ev(`document.querySelector('${card}').scrollIntoView({block:'start'})`); await sleep(150); await p.shot(`${process.env.E2E_SHOTS}/backups-check-failed-${w}${dark ? '-dark' : ''}.png`);
      await p.ev(`document.querySelector('${card} [data-folder-restore]').scrollIntoView({block:'center'})`); await sleep(150); await p.shot(`${process.env.E2E_SHOTS}/backups-restore-${w}${dark ? '-dark' : ''}.png`);
    }
  }
  await p.go('/beheer');
  check(await p.until(`const i=document.querySelector('${basisItem}');return i?.dataset.on==='false'&&i.textContent.includes('hersteltest is mislukt')`, 15000),
    'Basis: the backup is not in order and says the Hersteltest failed', await p.ev(`return document.querySelector('${basisItem}')?.textContent`));
  check(await p.until(`return document.querySelector('#admAttention [data-attn=backup_check]')?.textContent.includes('Hersteltest mislukt')`, 15000),
    'Overzicht: Hersteltest mislukt in the attention list', await p.ev(`return document.querySelector('#admAttention')?.textContent`));
  check(await p.until(`const n=await (await fetch('/api/notices')).json();return n.filter(x=>x.kind==='scene-server'&&x.what==='backup_check'&&!x.read).length===1`, 20000),
    'the admins get one notice in the bell', await p.ev(`return JSON.stringify((await (await fetch('/api/notices')).json()).filter(x=>x.kind==='scene-server'))`));
  for (const dark of [false, true]) for (const [w, h] of [[390, 844], [1440, 900]]) {
    await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
    await p.size(w, h);
    await sleep(250);
    if (process.env.E2E_SHOTS) {
      await p.ev(`document.querySelector('#admAttention')?.scrollIntoView({block:'start'})`); await sleep(150); await p.shot(`${process.env.E2E_SHOTS}/backups-overzicht-check-${w}${dark ? '-dark' : ''}.png`);
      await p.ev(`document.querySelector('${basisItem}')?.scrollIntoView({block:'center'})`); await sleep(150); await p.shot(`${process.env.E2E_SHOTS}/backups-basis-check-${w}${dark ? '-dark' : ''}.png`);
    }
  }
  await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  // A new backup and a passing Hersteltest end it.
  writeFileSync(victim, good);
  await p.go('/beheer?tab=bewaken&focus=admBackup');
  await p.until(`return !!document.querySelector('${card} [data-folder-check-run]')`, 15000);
  await p.click(`${card} [data-folder-check-run]`);
  check(await p.until(`return document.querySelector('${card} [data-folder-check]')?.textContent.startsWith('Gelukt')`, 30000), 'the snapshot whole again: the Hersteltest passes');
  await p.go('/beheer');
  check(await p.until(`${basisKept.replace(/^return /, 'return (').replace(/;return /, ';return (')})&&!document.querySelector('#admAttention [data-attn=backup_check]')`, 15000), 'Basis in order again (Deels on one disk), no attention point');
  check(await p.until(`const n=await (await fetch('/api/notices')).json();return !n.some(x=>x.kind==='scene-server'&&x.what==='backup_check'&&!x.read)`, 20000), 'the notice reads as done');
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
  const upl = await p.ev(`const rate=8000,n=rate*6,b=new Uint8Array(44+n*2),v=new DataView(b.buffer),tag=(o,s)=>[...s].forEach((c,i)=>b[o+i]=c.charCodeAt(0));
    tag(0,'RIFF');v.setUint32(4,36+n*2,true);tag(8,'WAVE');tag(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);
    v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);tag(36,'data');v.setUint32(40,n*2,true);
    for(let i=0;i<n;i++)v.setInt16(44+i*2,Math.round(6000*Math.sin(2*Math.PI*220*i/rate)),true);
    let r=await (await fetch('/api/recordings',{method:'POST',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({name:'Repetitie',day:'2026-12-12',part:'avond',size:b.length,type:'audio/wav'})})).json();
    await fetch('/api/recordings/'+r.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
    return (await (await fetch('/api/recordings/'+r.id+'/complete',{method:'POST',headers:{'X-Akkoord':'1'}})).json())`);
  check(upl?.id > 0, 'Anna uploads a recording', upl);
  check(await p.until(`const r=await (await fetch('/api/recordings/${upl.id}')).json();return !!r.id&&!(r.jobs||[]).some(j=>j.state==='queued'||j.state==='running')`, 30000), 'its derived files are made');
  const original = sql(`SELECT CASE WHEN local_token!='' THEN id||'.take-'||local_token||'.'||ext ELSE id||'.'||ext END FROM recordings WHERE id=${upl.id}`);
  const originalSum = sum(readFileSync(join(data, 'recordings', original)));
  const band = sql(`SELECT name FROM workspaces WHERE id=(SELECT workspace_id FROM recordings WHERE id=${upl.id})`);

  // ---- Server tab: last backup, Nu back-up maken, Hersteltest ----
  await p.go('/beheer?tab=server&focus=admBackup');
  check(await p.until(`const c=document.querySelector('${card}');return c&&c.textContent.includes('geleden')&&c.querySelector('[data-backup-machine]')?.textContent.includes('kluis')&&c.querySelector('[data-backup-health]')?.textContent==='Gezond'&&!c.classList.contains('on')&&c.querySelector('[data-backup-strip]')?.dataset.state==='ok'&&/In orde|Back-up loopt/.test(c.querySelector('[data-backup-strip]').textContent)`, 15000),
    'the card opens with a status strip (In orde, the last run) and shows age, size, kluis and Gezond', await p.ev(`return document.querySelector('${card}')?.textContent`));
  check(await p.ev(`const t=document.querySelector('${card} [data-backup-restore]')?.textContent||'';return t.includes('/herstel')&&t.includes('-in-place')&&t.includes('-code')&&!t.includes('-key backup.key')`),
    'the machine card restores with the recovery code, never backup.key from the lost host', await p.ev(`return document.querySelector('${card} [data-backup-restore]')?.textContent`));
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

  // ---- E49: the admin card names where the backups are, the last Hersteltest, the sheet and kluis ----
  {
    const ac = '#admCard';
    await p.go('/beheer?tab=inrichten&view=overdragen');
    check(await p.until(`return !!document.querySelector('${ac} [data-card-fact=restore_test]')&&!!document.querySelector('${ac} [data-card-machine="${kid}"]')`, 15000), 'the admin card opens with kluis');
    const f = await p.ev(`return Object.fromEntries([...document.querySelectorAll('${ac} [data-card-fact]')].map(x=>[x.dataset.cardFact,x.textContent.trim()]))`);
    check((f.backup || '').includes('kluis') && /gelukt/i.test(f.restore_test || '') && (f.sheet || '').includes('Anna') && (f.listen || '').includes('127.0.0.1:') && !/\d{4}-\d{2}-\d{2}/.test(Object.values(f).join(' ')),
      'card facts: backups on kluis, the last Hersteltest passed, the sheet kept by Anna, the machine listener address', f);
    check(await p.ev(`const m=document.querySelector('${ac} [data-card-machine="${kid}"]');return m.textContent.includes('kluis')&&m.querySelector('[name="machine:${kid}:owner"]')?.value===''`), 'kluis is listed, its owner still to fill in');
    await p.type(`${ac} [name="machine:${kid}:owner"]`, 'Anna');
    await p.type(`${ac} [name="machine:${kid}:access"]`, 'Anna, via SSH met haar eigen sleutel');
    await p.click('#admCardSave');
    check(await p.until(`return document.querySelector('${ac} [data-card-meta="machine:${kid}:owner"]')?.textContent.includes('Anna')`, 8000), 'kluis\'s owner and host access saved with who wrote them');
    for (const [w, h] of [[1440, 900], [390, 844]]) {
      await p.size(w, h);
      await sleep(250);
      check(await p.ev(`const c=document.querySelector('${ac}');const r=c.getBoundingClientRect();return r.width>0&&r.right<=innerWidth+1&&document.documentElement.scrollWidth<=innerWidth+1&&[...c.querySelectorAll('input,textarea,button,dd')].every(e=>!e.offsetWidth||e.getBoundingClientRect().right<=r.right+1)`), `the admin card fits at ${w}px`);
      if (process.env.E2E_SHOTS) { await p.ev(`document.querySelector('${ac} [data-card-machine]').scrollIntoView({block:'center'})`); await p.shot(`${process.env.E2E_SHOTS}/backups-admin-card-${w}.png`) }
    }
    await p.size(1440, 900);
    await p.ev(`window.__blob=null;const o=URL.createObjectURL;URL.createObjectURL=b=>{window.__blob=b;return o.call(URL,b)}`);
    await p.click('#admCardExport');
    const text = await p.until(`return window.__blob&&await window.__blob.text()`, 8000);
    const keyText = readFileSync(join(data, 'backup.key'), 'utf8').trim();
    check(typeof text === 'string' && text.includes('kluis') && text.includes('via SSH') && !text.includes(keyText) && !text.includes(recCode) && !text.includes(recCode.replace(/-/g, '')) && !text.includes(check6),
      'the card export names kluis and its access, never backup.key, the recovery code or the check code', String(text).slice(0, 600));
    const raw = await p.ev(`return await (await fetch('/api/admin/card')).text()`);
    check(!raw.includes(keyText) && !raw.includes(recCode) && !raw.includes(check6), 'the card API holds no secret either');
  }
  // ---- E86: backups as a policy: a folder, S3 and kluis, three copies ----
  // The server has S3 settings (the job's fake bucket keeps its objects in
  // <db>.s3); kluis already keeps backups. The operator adds a folder and the
  // bucket from the Back-up card; each target keeps the whole scope.
  const s3dir = db + '.s3', s3keep = join(s3dir, 'akkoord', 'backups');
  const add = `${card} [data-backup-add]`;
  await p.size(1440, 900);
  await p.go('/beheer?tab=bewaken&focus=admBackup');
  check(await p.until(`const a=document.querySelector('${add}');return !!a&&!!a.querySelector('[data-add-folder] [data-folder-form]')&&!!a.querySelector('[data-add-s3] [data-s3-use]')&&!!a.querySelector('[data-add-machine] a[href*="tab=machines"]')&&a.textContent.includes('e2e/akkoord/backups/')`, 15000),
    'kluis keeps backups; Nog een kopie maken offers a folder, the S3 bucket and another machine', await p.ev(`return document.querySelector('${card}')?.textContent`));
  const usb2 = mkdtempSync(join(dirname(data), 'usb2-'));
  dirs.push(usb2);
  await p.ev(`document.querySelector('${add}').open=true`);
  await p.type(`${add} [data-add-folder] [name=path]`, usb2);
  await p.click(`${add} [data-add-folder] [data-folder-use]`);
  check(await p.until(`return document.querySelector('#toast')?.textContent.includes('Map gekozen')&&document.querySelector('${card}')?.dataset.copies==='2'`, 15000), 'the folder is a second copy',
    await p.ev(`return document.querySelector('#toast')?.textContent+' | '+document.querySelector('${card}')?.dataset.copies`));
  await p.until(`return !!document.querySelector('${add} [data-s3-use]')`, 10000);
  await p.ev(`document.querySelector('${add}').open=true`);
  await p.click(`${add} [data-s3-use]`);
  check(await p.until(`return document.querySelector('#toast')?.textContent.includes('S3 gekozen')&&document.querySelector('${card}')?.dataset.copies==='3'`, 15000), 'S3 gebruiken: the bucket is a third copy',
    await p.ev(`return document.querySelector('#toast')?.textContent+' | '+document.querySelector('${card}')?.dataset.copies`));
  const copiesStrip = `${card} [data-backup-copies]`;
  check(await p.until(`const s=document.querySelector('${copiesStrip}');const t=s?.textContent||'';return s?.dataset.state==='ok'&&t.includes('In orde')&&t.includes('3 kopieën')&&t.includes('map')&&t.includes('S3-opslag')&&t.includes('kluis')&&!document.querySelector('${card}').classList.contains('on')`, 60000),
    'one strip over the three: In orde, 3 kopieën: map, S3-opslag, kluis', await p.ev(`return document.querySelector('${card}')?.textContent`));
  check(await p.until(`const c=document.querySelector('${card} [data-s3-part]');return c?.querySelector('[data-s3-strip]')?.dataset.state==='ok'&&c.querySelector('[data-s3-where]').textContent.includes('e2e/akkoord/backups/')&&c.querySelector('[data-s3-what]').textContent.includes('opnames')&&c.querySelector('[data-s3-what]').textContent.includes(' bestanden')&&c.querySelector('[data-s3-restore]').textContent.includes('restore -dir')&&!!c.querySelector('[data-s3-run]')&&!!c.querySelector('[data-s3-stop]')`, 30000),
    'the S3 part: In orde, the bucket and its own folder, what it holds, the way back, its own buttons', await p.ev(`return document.querySelector('${card} [data-s3-part]')?.textContent`));
  check(await p.ev(`const h=[...document.querySelectorAll('${card} h4')].map(x=>x.textContent);return h.includes('Map op deze server')&&h.includes('S3-opslag')&&h.includes('kluis')`), 'each copy has its own heading',
    await p.ev(`return [...document.querySelectorAll('${card} h4')].map(x=>x.textContent).join(' | ')`));
  check(+sql(`SELECT count(*) FROM backup_files WHERE dest LIKE 's3-%'`) >= 2 && +sql(`SELECT count(*) FROM backup_files WHERE dest='folder'`) >= 2 && +sql(`SELECT count(*) FROM backup_files WHERE dest='${kid}'`) >= 2,
    'the same scope on all three: recordings and media in each manifest', sql(`SELECT dest||' '||count(*) FROM backup_files GROUP BY dest`));
  const inBucket = existsSync(s3keep) ? readdirSync(s3keep) : [];
  check(inBucket.some(f => f.startsWith('akb-')) && inBucket.filter(f => f.startsWith('ako-')).length >= 2 && inBucket.includes('akkoord-backup-marker') && !existsSync(join(s3dir, 'akkoord', 'originals')),
    'the bucket holds sealed snapshots and files under akkoord/backups/, its marker, and nothing among the originals', inBucket.join(' '));
  check(inBucket.filter(f => f !== 'akkoord-backup-marker').every(f => { const raw = readFileSync(join(s3keep, f)); return !raw.includes('SQLite format 3') && !raw.includes('Back-upband') && !raw.includes('e2e-take') && !raw.includes('e2e-photo') && !raw.includes(keyText) }),
    'the bucket holds ciphertext only, and never backup.key');
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await p.size(w, h);
    await sleep(250);
    check(await p.ev(`const c=document.querySelector('${card}');const r=c.getBoundingClientRect();return r.width>0&&c.scrollWidth<=c.clientWidth+1&&[...c.querySelectorAll('button')].filter(b=>b.offsetParent).every(b=>b.getBoundingClientRect().right<=r.right+1&&b.getBoundingClientRect().height>=36)`),
      `three copies fit at ${w}px`);
    if (process.env.E2E_SHOTS) { await p.ev(`document.querySelector('${copiesStrip}').scrollIntoView({block:'start'})`); await sleep(150); await p.shot(`${process.env.E2E_SHOTS}/backups-copies-${w}.png`) }
  }
  await p.size(1440, 900);
  // Hersteltest on the bucket, on its own copy.
  await p.click(`${card} [data-s3-check-run]`);
  check(await p.until(`const d=document.querySelector('${card} [data-s3-check]');return d?.textContent.startsWith('Gelukt')&&!!d.querySelector('[data-check-recordings=ok]')`, 30000),
    'Hersteltest on S3: restored from the bucket, every file whole, every original found', await p.ev(`return document.querySelector('${card} [data-s3-check]')?.textContent`));
  // Basis counts the three while each is fresh.
  await p.go('/beheer');
  check(await p.until(`const i=document.querySelector('${basisItem}');return i?.dataset.on==='true'&&i.textContent.includes('3 kopieën')`, 15000), 'Basis: recent, 3 kopieën',
    await p.ev(`return document.querySelector('${basisItem}')?.textContent`));
  // Machines: Deze server keeps the folder and S3 copies; kluis its own.
  await p.go('/beheer?tab=machines');
  check(await p.until(`const r=document.querySelector('#admMachines [data-machine=app] [data-row="class:backups"]');return !!r&&r.textContent.includes('S3-opslag')&&r.textContent.includes('versleuteld')&&!!document.querySelector('${box} [data-row="class:backups"] [data-duty]')?.checked`, 15000),
    'Machines: Deze server keeps backups in its folder or S3, kluis keeps its own', await p.ev(`return document.querySelector('#admMachines [data-machine=app] [data-row="class:backups"]')?.textContent`));

  // ---- rule 7: the bucket stops answering; red at once, the copy stays chosen ----
  writeFileSync(join(s3dir, '.down'), '');
  await p.go('/beheer?tab=bewaken&focus=admBackup');
  check(await p.until(`const c=document.querySelector('${card}');const s=c?.querySelector('${copiesStrip}');const p3=c?.querySelector('[data-s3-part]');return c?.classList.contains('on')&&c.dataset.copies==='3'&&s?.dataset.state==='warn'&&s.textContent.includes('2 van 3')&&s.textContent.includes('S3-opslag: niet bereikbaar')&&p3?.querySelector('[data-s3-strip]')?.dataset.state==='warn'&&p3.querySelector('[data-s3-strip]').textContent.includes('Niet bereikbaar')&&p3.querySelector('[data-s3-why]')?.textContent.includes('antwoordt niet')&&!p3.querySelector('[data-s3-run]')`, 75000),
    'the bucket does not answer: the card turns red by itself, names S3 and why, and keeps the copy', await p.ev(`return document.querySelector('${card}')?.textContent`));
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await p.size(w, h);
    await sleep(250);
    check(await p.ev(`const c=document.querySelector('${card}');return c.scrollWidth<=c.clientWidth+1`), `the unreachable copy fits at ${w}px`);
    if (process.env.E2E_SHOTS) { await p.ev(`document.querySelector('${copiesStrip}').scrollIntoView({block:'start'})`); await sleep(150); await p.shot(`${process.env.E2E_SHOTS}/backups-s3-down-${w}.png`) }
  }
  await p.size(1440, 900);
  await p.go('/beheer');
  check(await p.until(`const i=document.querySelector('${basisItem}');return i?.dataset.on==='false'&&i.textContent.includes('S3-opslag is niet bereikbaar')`, 15000), 'Basis turns red and names the copy that does not keep up',
    await p.ev(`return document.querySelector('${basisItem}')?.textContent`));
  rmSync(join(s3dir, '.down'));
  await p.go('/beheer?tab=bewaken&focus=admBackup');
  check(await p.until(`const s=document.querySelector('${copiesStrip}');return s?.dataset.state==='ok'&&s.textContent.includes('3 kopieën')&&document.querySelector('${card} [data-s3-strip]')?.dataset.state==='ok'`, 75000),
    'the bucket answers again: In orde by itself', await p.ev(`return document.querySelector('${card}')?.textContent`));
  // Stopping is the operator's choice: the copy leaves the list, the bucket keeps its files.
  await p.click(`${card} [data-s3-stop]`);
  await p.until(`return !!document.querySelector('dialog[open] .pri')`, 5000);
  await p.click('dialog[open] .pri');
  check(await p.until(`return document.querySelector('#toast')?.textContent.includes('Back-ups naar S3 gestopt')&&document.querySelector('${card}')?.dataset.copies==='2'&&!document.querySelector('${card} [data-s3-part]')`, 10000), 'S3 stopped: two copies left');
  check(readdirSync(s3keep).length >= inBucket.length, 'the bucket keeps what it holds');
  await p.click(`${card} [data-folder-stop]`);
  await p.until(`return !!document.querySelector('dialog[open] .pri')`, 5000);
  await p.click('dialog[open] .pri');
  check(await p.until(`return document.querySelector('${card}')?.dataset.copies==='1'&&!document.querySelector('${copiesStrip}')`, 10000), 'the extra folder stopped: kluis alone again, no copies strip');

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
  const newest = sql(`SELECT key FROM db_backups WHERE machine_id='${kid}' ORDER BY created_at DESC, key DESC LIMIT 1`);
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
  // ---- E21: restore end to end, into place, machines re-pointed ----
  // The old host is "lost"; its backup folder and recovery sheet are what is left.
  // A folder snapshot that knows kluis: the folder backup on again.
  const snapsBefore = readdirSync(join(usb, 'db')).filter(f => f.endsWith('.akbak')).length;
  admin('backup', 'folder', '-data', db, '-path', usb);
  check(await wait(() => readdirSync(join(usb, 'db')).filter(f => f.endsWith('.akbak')).length > snapsBefore && +sql(`SELECT count(*) FROM machines WHERE name='kluis'`) === 1, 360), 'a new folder snapshot with kluis linked');
  await sleep(1500); // the run finishes writing its objects before the snapshot file lands; give the loop a moment to settle
  const inPlace = (...extra) => admin('backup', 'restore', '-dir', usb, '-code', recCode, '-in-place', ...extra);
  let used = '';
  try { inPlace('-data', db) } catch (e) { used = String(e.stderr || e.message) }
  check(/already holds data/.test(used) && /1 bands/.test(used), 'into place refuses a server in use and says why', used);
  check(sql(`SELECT count(*) FROM workspaces`) === '1', 'the running server is untouched');
  const host2 = temp(), newDb = join(host2, 'data', 'akkoord.db'), newRec = join(host2, 'disk', 'opnames'), newMedia = join(host2, 'disk', 'media');
  const placed = inPlace('-data', newDb, '-recordings', newRec, '-media', newMedia);
  check(placed.includes('restored into place') && placed.includes('checksums ok') && placed.includes('1 linked machines') && placed.includes('repoint-code'),
    'admin backup restore -in-place: into an empty place, checked, and says machines need re-pointing', placed);
  for (const [f, b] of Object.entries(fixtures)) {
    const back = join(f.includes('/media/') ? newMedia : newRec, f.split('/').at(-1));
    check(existsSync(back) && sum(readFileSync(back)) === sum(b), `in place: ${f.split('/').slice(-2).join('/')} in the new host's own folder, checksum ok`);
  }
  check(readFileSync(join(host2, 'data', 'backup.key'), 'utf8').trim() === key && existsSync(join(newMedia, '.urlkey')) && existsSync(join(host2, 'data', 'restored.json')) && !existsSync(join(host2, 'data', '.akkoord-restore')),
    'backup.key and media/.urlkey in place, the marker written, no staging folder left');
  // The new host starts on the restored data, with its machine listener elsewhere.
  const freePort = () => new Promise(res => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)) }) });
  const [web2, mach2] = [await freePort(), await freePort()];
  const servers = [];
  const startServer = async (port, args) => {
    const sp = spawn(bin, ['-addr', `127.0.0.1:${port}`, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    const s = { proc: sp, log: '' };
    sp.stdout.on('data', d => { s.log += d }); sp.stderr.on('data', d => { s.log += d });
    servers.push(s);
    s.up = () => fetch(`http://127.0.0.1:${port}/healthz`).then(r => r.ok, () => false);
    for (let i = 0; i < 120 && !(await s.up()); i++) await sleep(250);
    return s;
  };
  stopServers = () => { for (const s of servers) s.proc.kill('SIGTERM') };
  const s2 = await startServer(web2, ['-data', newDb, '-recordings', newRec, '-media', newMedia, '-machines-listen', `127.0.0.1:${mach2}`]);
  check(await s2.up() && s2.log.includes('restored from a backup into place'), 'the new host starts on the restored data and logs the restore', s2.log.slice(-600));
  check(!existsSync(join(host2, 'data', 'restored.json')), 'the marker is read once');
  // The admin is still signed in (the session came back with the database).
  const base2 = `http://127.0.0.1:${web2}`;
  const q = await page(base2, { with: p });
  await q.go('/beheer?tab=machines');
  const strip = '#admMachines [data-repoint]';
  check(await q.until(`const s=document.querySelector('${strip}');return !!s&&s.textContent.includes('kluis')&&s.textContent.includes('127.0.0.1:${mach2}')&&/AKP1-/.test(s.querySelector('[data-repoint-cmd]')?.textContent||'')`, 20000),
    'Beheer → Machines on the new host: kluis still dials the old address, with the one command to re-point it', await q.ev(`return location.href+' | '+(document.querySelector('#admMachines')?.textContent||'').slice(0,600)`));
  check(await q.ev(`const m=document.querySelector('#admMachSummary');return m?.dataset.level==='warn'&&m.textContent.includes('kluis')`), 'the machines summary warns, naming kluis, instead of Alles in orde', await q.ev(`return document.querySelector('#admMachSummary')?.textContent`));
  const cmd = await q.ev(`return document.querySelector('${strip} [data-repoint-cmd]').textContent`);
  check(/^akkoord machine repoint -state \S+ -code AKP1-[A-Z2-7-]+$/.test(cmd), 'the command is complete', cmd);
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await q.size(w, h);
    await sleep(250);
    check(await q.ev(`const c=document.querySelector('#admMachines'),s=c.querySelector('[data-repoint]'),r=s.getBoundingClientRect();return c.scrollWidth<=c.clientWidth+1&&r.right<=innerWidth+1&&[...s.querySelectorAll('button,code')].every(b=>b.getBoundingClientRect().right<=r.right+1)&&s.querySelector('button').getBoundingClientRect().height>=36`),
      `the re-point step fits at ${w}px`);
    if (process.env.E2E_SHOTS) { await q.ev(`document.querySelector('${strip}').scrollIntoView({block:'center'})`); await sleep(150); await q.shot(`${process.env.E2E_SHOTS}/backups-repoint-${w}.png`) }
  }
  await q.size(1440, 900);
  // On the machine: the same code, its own state folder; the running machine follows.
  const code2 = cmd.split(' -code ')[1];
  let otherApp = '';
  try { execFileSync(bin, ['machine', 'repoint', '-state', join(mdir, 'state'), '-code', code2.replace(/^AKP1-(.)/, (m, c) => 'AKP1-' + (c === 'A' ? 'B' : 'A'))], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) } catch (e) { otherApp = String(e.stderr || e.message) }
  check(otherApp.length > 0 && JSON.parse(readFileSync(join(mdir, 'state', 'link.json'), 'utf8')).addrs[0] !== `127.0.0.1:${mach2}`, 'a damaged or foreign code changes nothing', otherApp);
  const repointed = execFileSync(bin, ['machine', 'repoint', '-state', join(mdir, 'state'), '-code', code2], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  check(repointed.includes('re-pointed') && repointed.includes(`127.0.0.1:${mach2}`) && repointed.includes('knows this machine'), 'akkoord machine repoint: pointed at the new listener, and the app there knows it', repointed);
  const moved = Math.floor(Date.now() / 1000), logAt = log.length;
  const sql2 = qq => execFileSync('sqlite3', ['-cmd', '.timeout 5000', newDb, qq], { encoding: 'utf8' }).trim();
  check(await wait(() => +sql2(`SELECT seen_at FROM machines WHERE name='kluis'`) >= moved, 120), 'the running kluis reached the restored app as itself (same id, no new join code)', log.slice(-800));
  // Linked to the old app it says it follows the re-point; while it was
  // already redialling the stopped one it simply links at the new address.
  check(await wait(() => /machine link re-pointed|machine linked/.test(log.slice(logAt)), 40), 'the machine log says it linked again after the re-point', log.slice(logAt).slice(-600));
  await q.go('/beheer?tab=machines');
  check(await q.until(`return !document.querySelector('${strip}')&&!!document.querySelector('#admMachines [data-machine="${kid}"]')&&!(document.querySelector('#admMachines [data-machine="${kid}"]')?.textContent||'').includes('geen contact')`, 20000),
    'the re-point step is gone once kluis reached the new address; its card is there with its duties', await q.ev(`return (document.querySelector('#admMachines')?.textContent||'').slice(0,600)`));
  check(await q.ev(`return !!document.querySelector('#admMachines [data-machine="${kid}"] [data-duty="class:backups"]')?.checked`), 'kluis keeps its duty on the new host');
  // The re-point warning is gone. The summary may still name work that
  // waits for a machine: the member's recording queued its Sporen and kluis
  // only keeps backups.
  const summary = await q.ev(`return document.querySelector('#admMachSummary')?.textContent||''`);
  check(!summary.includes('Nog niet naar het nieuwe adres') && !summary.includes('kluis is niet bereikbaar') && (/Partijen wachten/.test(summary) || await q.ev(`return document.querySelector('#admMachSummary')?.dataset.level`) === 'ok'), 'the machines summary no longer warns about kluis', summary);

  // The old server (still running here) writes to the same folder: the
  // restored one backs up nothing until an admin says it is now the server.
  const folderSnaps = () => readdirSync(join(usb, 'db')).filter(f => f.endsWith('.akbak')).length;
  const snapsPaused = folderSnaps();
  await q.go('/beheer?tab=bewaken&focus=admBackup');
  const pause = `${card} [data-restored-pause]`;
  check(await q.until(`const p=document.querySelector('${pause}');return !!p&&!!p.querySelector('[data-restored-confirm]')&&document.querySelector('${card}').classList.contains('on')`, 15000),
    'Back-up card on the restored server: backups paused after the restore, with Dit is nu de server', await q.ev(`return (document.querySelector('${card}')?.textContent||'').slice(0,500)`));
  check(!/\d{4}-\d{2}-\d{2}/.test(await q.ev(`return document.querySelector('${pause}').textContent`)), 'the pause names the backup date without an ISO date');
  check(await q.ev(`const s=document.querySelector('${card} [data-folder-backup] .admstrip');return s?.dataset.state==='warn'&&!s.textContent.includes('Nog geen back-up')`), 'the folder strip says paused, not that a backup is missing', await q.ev(`return document.querySelector('${card} [data-folder-backup] .admstrip')?.textContent`));
  const runPaused = await q.ev(`const r=await fetch('/api/admin/backups/folder/run',{method:'POST',headers:{'X-Akkoord':'1'}});return r.status+' '+(await r.json()).reason`);
  check(runPaused === '409 restored', 'Nu back-up maken is refused while paused', runPaused);
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await q.size(w, h);
    await sleep(250);
    check(await q.ev(`const s=document.querySelector('${pause}'),r=s.getBoundingClientRect(),b=s.querySelector('button').getBoundingClientRect();return r.right<=innerWidth+1&&b.right<=r.right+1&&b.height>=36`), `the pause fits at ${w}px`);
    if (process.env.E2E_SHOTS) { await q.ev(`document.querySelector('${pause}').scrollIntoView({block:'center'})`); await sleep(150); await q.shot(`${process.env.E2E_SHOTS}/backups-restored-pause-${w}.png`) }
  }
  await q.size(1440, 900);
  check(folderSnaps() === snapsPaused, 'no folder snapshot from the restored server while paused');
  await q.click(`${pause} [data-restored-confirm]`);
  check(await q.until(`return !document.querySelector('${pause}')`, 10000), 'Dit is nu de server: the pause is gone');
  check(await wait(() => sql2(`SELECT count(*) FROM admin_log WHERE action='backups resumed after restore'`) === '1', 40), 'the confirmation is in the admin log');
  const runAgain = await q.ev(`return (await fetch('/api/admin/backups/folder/run',{method:'POST',headers:{'X-Akkoord':'1'}})).status`);
  check(await wait(() => folderSnaps() > snapsPaused, 360), 'the restored server backs up to the folder again', runAgain + ' ' + s2.log.slice(-600));

  // ---- E21: a fresh server's first start page restores only ----
  const host3 = temp(), db3 = join(host3, 'data', 'akkoord.db');
  mkdirSync(dirname(db3), { recursive: true });
  // Its machine listener takes a free port itself (port 0): a port picked minutes earlier can be taken by another
  // lane by now, and the listener then stays closed (the restore page says so). The restore code names the bound port.
  const web3 = await freePort();
  const s3 = await startServer(web3, ['-data', db3, '-machines-listen', '127.0.0.1:0']);
  const codeFile3 = join(dirname(db3), 'herstel-code.txt');
  const code3 = existsSync(codeFile3) ? (readFileSync(codeFile3, 'utf8').match(/^([0-9A-Z]{4}-[0-9A-Z]{4})\n$/) || [])[1] : undefined;
  check(!!code3 && s3.log.includes('/herstel') && s3.log.includes('herstel-code.txt') && !s3.log.includes(code3), 'a fresh server writes a one-time code for its first start page next to its database, never into its log', s3.log.slice(-600));
  const base3 = `http://127.0.0.1:${web3}`;
  const r3 = await page(base3, { with: p });
  const nav = async path => { await r3.send('Page.navigate', { url: base3 + path }); await sleep(300); await r3.until(`return document.readyState==='complete'&&!!document.querySelector('[data-herstel]')`, 15000) };
  const phase = () => r3.ev(`return document.querySelector('[data-herstel]')?.dataset.herstel`);
  const lang3 = async () => cats[await r3.ev(`return document.documentElement.lang`)] || cats.nl;
  const submit = async sel => { await r3.ev(`document.querySelector(${JSON.stringify(sel)}).click()`); await sleep(400); await r3.until(`return document.readyState==='complete'&&!!document.querySelector('[data-herstel]')`, 15000) };
  const shots = async name => {
    for (const [w, h] of [[390, 844], [1440, 900]]) {
      await r3.size(w, h);
      await sleep(200);
      check(await r3.ev(`const m=document.querySelector('main');return document.documentElement.scrollWidth<=innerWidth+1&&[...m.querySelectorAll('button,input,textarea,a.btn')].every(b=>{const q=b.getBoundingClientRect();return q.right<=innerWidth+1&&(b.type==='hidden'||q.height>=40||b.type==='file')})`), `first start ${name} fits at ${w}px`);
      if (process.env.E2E_SHOTS) await r3.shot(`${process.env.E2E_SHOTS}/backups-herstel-${name}-${w}.png`);
    }
    await r3.size(1440, 900);
  };
  await nav('/herstel');
  let L = await lang3();
  check(await phase() === 'code' && await r3.ev(`return document.body.textContent.includes(${JSON.stringify(L['herstel.codeLabel'])})&&document.body.textContent.includes('akkoord invite')&&!document.querySelector('form [name=name]')`),
    'first start: asks only for the one-time code; a new band stays on the command line (no band or admin form)', await r3.ev(`return document.body.textContent.slice(0,500)`));
  await shots('code');
  await r3.type('[name=code]', 'AAAA-AAAA');
  await submit('form button[type=submit]');
  check(await phase() === 'code' && await r3.ev(`return document.querySelector('.err')?.textContent===${JSON.stringify(L['herstel.codeWrong'])}`), 'a wrong code is refused');
  await r3.type('[name=code]', code3.toLowerCase());
  await submit('form button[type=submit]');
  check(await phase() === 'source', 'the code from the log opens the next step', await r3.ev(`return document.body.textContent.slice(0,400)`));
  await shots('source');

  // ---- M34: Van S3. The bucket's akkoord/backups/ prefix, read in place. ----
  // A minimal S3 (ListObjectsV2, HEAD, ranged GET) over the job's bucket
  // folder: the server reads; anything that writes is refused.
  const bucketWrites = [];
  const fakeS3 = createHttpServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (req.method !== 'GET' && req.method !== 'HEAD') { bucketWrites.push(req.method + ' ' + u.pathname); res.writeHead(403).end(); return }
    if (u.pathname === '/e2e' && u.searchParams.get('list-type') === '2') {
      const pfx = u.searchParams.get('prefix') || '';
      const keys = existsSync(join(s3dir, pfx)) ? readdirSync(join(s3dir, pfx)).filter(f => !f.endsWith('.part')).map(f => pfx + f) : [];
      res.writeHead(200, { 'Content-Type': 'application/xml' }).end(`<ListBucketResult>${keys.map(k => `<Contents><Key>${k}</Key></Contents>`).join('')}<IsTruncated>false</IsTruncated></ListBucketResult>`);
      return;
    }
    const f = join(s3dir, decodeURIComponent(u.pathname.replace(/^\/e2e\//, '')));
    if (!u.pathname.startsWith('/e2e/') || !existsSync(f)) { res.writeHead(404).end(); return }
    const b = readFileSync(f), m = /^bytes=(\d+)-$/.exec(req.headers.range || '');
    if (m) { const from = +m[1]; res.writeHead(206, { 'Content-Length': b.length - from, 'Content-Range': `bytes ${from}-${b.length - 1}/${b.length}` }).end(req.method === 'HEAD' ? undefined : b.subarray(from)); return }
    res.writeHead(200, { 'Content-Length': b.length }).end(req.method === 'HEAD' ? undefined : b);
  });
  await new Promise(r => fakeS3.listen(0, '127.0.0.1', r));
  const s3url = `http://127.0.0.1:${fakeS3.address().port}`;
  try {
    await submit('[data-from=s3]');
    check(await r3.ev(`return !!document.querySelector('form[data-source=s3] [name=endpoint]')&&document.querySelector('[data-from=s3]').getAttribute('aria-current')==='true'&&document.querySelector('[name=secret]').type==='password'`),
      'Van S3: the address, region, bucket and keys, the secret as a password field', await r3.ev(`return document.querySelector('main').textContent.slice(0,600)`));
    await shots('s3');
    const fillS3 = async (secret) => {
      await r3.type('[name=endpoint]', s3url); await r3.type('[name=region]', 'garage'); await r3.type('[name=bucket]', 'e2e');
      await r3.type('[name=access]', 'AKIDE2EFIXTURE'); await r3.type('[name=secret]', secret); await r3.type('[name=key]', recCode);
    };
    await fillS3('e2e-s3-secret-fixture');
    await submit('form[data-source=s3] button[type=submit]');
    check(await r3.until(`return document.querySelector('[data-herstel]')?.dataset.herstel==='staged'`, 60000), 'Van S3: the newest snapshot and every file came straight from the bucket and were checked', await r3.ev(`return document.body.textContent.slice(0,600)`) + ' | ' + s3.log.slice(-600));
    check(bucketWrites.length === 0, 'Van S3 only reads: nothing was written to or deleted from the bucket', bucketWrites.join(', '));
    check(!s3.log.includes('e2e-s3-secret-fixture') && !s3.log.includes('AKIDE2EFIXTURE') && !(await r3.ev(`return document.documentElement.outerHTML`)).includes('e2e-s3-secret-fixture'), 'the S3 keys are not in the log or on the page');
    await submit('[data-herstel] form [name=step][value=again] ~ button');
    check(await r3.ev(`const f=document.querySelector('form[data-source=s3]');return !!f&&f.querySelector('[name=endpoint]').value===${JSON.stringify(s3url)}&&f.querySelector('[name=access]').value===''&&f.querySelector('[name=secret]').value===''`),
      'Andere back-up kiezen: back on the S3 form with the address, never the keys');
  } finally { fakeS3.close() }

  // ---- M35: Van een machine. kluis sends its backups over the listener. ----
  await submit('[data-from=machine]');
  const restoreCmd = await r3.ev(`return document.querySelector('[data-restore-command]')?.textContent||''`);
  const akr = (restoreCmd.match(/-code (AKR1-[A-Z2-7-]+)/) || [])[1];
  check(!!akr && await r3.ev(`return !!document.querySelector('[data-machine-wait]')&&!document.querySelector('[name=key]')&&!!document.querySelector('meta[http-equiv=refresh]')`), 'Van een machine: a restore code and the one command, waiting for the machine', restoreCmd || s3.log.split('\n').filter(l => /machine/i.test(l)).slice(-4).join(' / '));
  await shots('machine-wait');
  let sendLog = '';
  const sender = spawn(bin, ['machine', 'send-backups', '-code', akr, '-store', pool], { stdio: ['ignore', 'pipe', 'pipe'] });
  sender.stdout.on('data', d => { sendLog += d }); sender.stderr.on('data', d => { sendLog += d });
  const senderDone = new Promise(r => sender.on('exit', code => r(code)));
  for (let i = 0; i < 40 && !(await r3.ev(`return !!document.querySelector('[data-machine-here]')`).catch(() => false)); i++) { await sleep(1000); await nav('/herstel').catch(() => {}) }
  check(await r3.ev(`return !!document.querySelector('[data-machine-here]')&&!!document.querySelector('[name=key]')&&!document.querySelector('meta[http-equiv=refresh]')`), 'the machine checked in: how many backups and the newest, then the recovery code', sendLog);
  await shots('machine-here');
  await r3.type('[name=key]', recCode);
  await submit('form[data-source=machine] button[type=submit]');
  check(await r3.until(`return document.querySelector('[data-herstel]')?.dataset.herstel==='staged'`, 90000), 'Van een machine: kluis sent the snapshot and each file it was asked for; all checked', await r3.ev(`return document.body.textContent.slice(0,300)`) + ' | ' + sendLog + ' | ' + s3.log.split('\n').filter(l => l.includes('first start')).slice(-3).join(' / '));
  // Earlier in this journey kluis's newest snapshot was damaged on purpose: the page restores the one before and says so.
  check(await r3.ev(`return document.body.textContent.includes('De nieuwste back-up was beschadigd')`), 'Van een machine: the damaged newest snapshot is skipped for the one before, and the page says so');
  const sentCode = await Promise.race([senderDone, sleep(30000).then(() => 'timeout')]);
  check(sentCode === 0 && sendLog.includes('done') && !sendLog.includes(akr) && !s3.log.includes(akr), 'send-backups hears done and exits; the code is in neither log', `${sentCode} ${sendLog}`);
  await submit('[data-herstel] form [name=step][value=again] ~ button');
  await submit('[data-from=folder]');
  await r3.type('[name=folder]', join(host3, 'not-mounted'));
  await r3.type('[name=key]', recCode);
  await submit('form[data-source] button[type=submit]');
  check(await r3.until(`return document.querySelector('[data-herstel]')?.dataset.herstel==='source'&&document.querySelector('.err')?.textContent===${JSON.stringify(L['herstel.errNotThere'])}`, 10000), 'a folder that is not there: told to mount the disk');
  await r3.type('[name=folder]', usb);
  await r3.type('[name=key]', recCode.toLowerCase().replaceAll('-', ' '));
  await submit('form[data-source] button[type=submit]');
  check(await r3.until(`return document.querySelector('[data-herstel]')?.dataset.herstel==='staged'`, 60000), 'the backup is restored and checked in a staging folder', await r3.ev(`return document.body.textContent.slice(0,500)`));
  L = await lang3();
  const stagedText = await r3.ev(`return document.querySelector('main').textContent`);
  check(stagedText.includes(L['herstel.whole']) && stagedText.includes('Akkoord ') && !/\d{4}-\d{2}-\d{2}/.test(stagedText) && stagedText.includes(L['herstel.holds'].replace('{bands}', L['herstel.bands_one'].replace('{n}','1')).replace('{accounts}', L['herstel.accounts_one'].replace('{n}','1'))) && stagedText.includes(L['herstel.machines_one'].replace('{n}','1')) && existsSync(join(host3, 'data', '.akkoord-restore', 'akkoord.db')),
    'staged: when, which version, 1 band, 1 account, files whole; no ISO date; nothing in place yet', stagedText);
  await shots('staged');
  const pid3 = s3.proc.pid;
  await submit('[data-herstel] form button[autofocus]');
  check(await phase() === 'installing', 'Terugzetten: the page says the server restarts and refreshes by itself');
  if (process.env.E2E_SHOTS) await r3.shot(`${process.env.E2E_SHOTS}/backups-herstel-installing-1440.png`);
  // The meta refresh may land while the server is down: a person reloads, so does this.
  for (let i = 0; i < 40 && await r3.ev(`return document.querySelector('[data-herstel]')?.dataset.herstel||''`).catch(() => '') !== 'done'; i++) {
    await sleep(1500);
    if (!(await r3.ev(`return !!document.querySelector('[data-herstel]')`).catch(() => false))) await nav('/herstel').catch(() => {});
  }
  check(await r3.until(`return document.querySelector('[data-herstel]')?.dataset.herstel==='done'`, 5000), 'Terugzetten: the server restarts on the restored data and says it is restored', await r3.ev(`return document.body.textContent.slice(0,400)`) + ' | ' + s3.log.slice(-800));
  check(s3.proc.pid === pid3 && s3.proc.exitCode === null && s3.log.includes('restored into place; starting again') && s3.log.includes('restored from a backup into place'), 'the same process started again (no supervisor needed)', s3.log.slice(-800));
  await shots('done');
  const sql3 = qq => execFileSync('sqlite3', ['-cmd', '.timeout 5000', db3, qq], { encoding: 'utf8' }).trim();
  check(sql3(`SELECT name FROM workspaces`) === 'Back-upband' && readFileSync(join(host3, 'data', 'backup.key'), 'utf8').trim() === key && Object.entries(fixtures).every(([f, b]) => { const g = join(host3, 'data', f.includes('/media/') ? 'media' : 'recordings', f.split('/').at(-1)); return existsSync(g) && sum(readFileSync(g)) === sum(b) }),
    'the band, backup.key, the recordings and media are in the new server\'s place');
  check(readdirSync(join(host3, 'data')).some(n => n.startsWith('replaced-')), 'the first start\'s own files went aside, not deleted');
  await r3.click('a.btn');
  await r3.until(`return location.pathname.startsWith('/beheer')&&document.body.dataset.ready==='1'`, 15000);
  check(await r3.until(`return (await fetch('/api/me')).ok`, 10000), 'Naar Akkoord: still signed in on the restored server');
  // Anyone else, and the restored server itself, no longer offers the page.
  const other = await fetch(`${base3}/herstel`);
  check(other.status === 404 && (await other.text()).includes('data-herstel="inuse"'), 'without the browser\'s cookie: the server is in use');
  finish();
} catch (e) { finish(e) } finally { cleanup() }
