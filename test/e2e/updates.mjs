// One isolated app database. Exercise the real CLI and signed-in UI without
// a package, installer or external requests. The last part runs the app as a
// container of a disposable Docker engine (fakedocker.mjs) with the Compose
// update helper next to it: fetch, approve, update, a release that does not
// come up healthy and its rollback, on real server processes.
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, renameSync, rmSync, writeFileSync, readFileSync, existsSync, createWriteStream } from 'node:fs';
import { join, dirname } from 'node:path';
import { page, check, finish } from './cdp.mjs';
const checkScript = check;
import { startEngine } from './fakedocker.mjs';

const [base, invite, bin, , addr] = process.argv.slice(2);
let db = process.argv[5]; // the one-box part moves it into a data folder of its own
const sleep = ms => new Promise(r => setTimeout(r, ms));
const box = { close: async () => {} }; // the one-box part's engine and helper
const admin = (args, body) => execFileSync(bin, ['admin', ...args, '-data', db], {
  encoding: 'utf8', input: JSON.stringify(body), stdio: ['pipe', 'pipe', 'pipe'],
});
const cli = (action, body) => JSON.parse(admin(['update', action], body));
const notes = 'Sneller opstarten.\nOok voor <b>alle</b> machines.';
const publish = tag => cli('publish', {
  installation: 'test', tag, commit: 'a'.repeat(40), manifest: 'b'.repeat(64), artifact: 'c'.repeat(64),
  targets: ['app', 'disk'], expires: Math.floor(Date.now()/1000) + 3600, newer: true, notes,
});
const route = '/beheer?tab=bewaken&view=status';
const dialog = 'dialog.dlg[open]';
const button = action => `#admUpdates [data-update="${action}"]`;

try {
  const p = await page(base);
  const api = () => p.ev(`return (await fetch('/api/admin/update')).json()`);
  const wait = async (test, label) => check(await p.until(test),label,await p.ev(`return document.getElementById('admUpdates')?.textContent`));
  const ask = async (action, part) => {
    await p.click(button(action));
    await wait(`return document.querySelector('${dialog}')?.textContent.includes(${JSON.stringify(part)})`, action+' asks about '+part);
  };
  const yes = () => p.click(dialog+' .pri');
  const open = async tag => {
    await p.go(route);
    await wait(`return document.querySelector('#admUpdates summary')?.textContent.includes('${tag}')`, 'offer shown next to the running version');
    await p.click('#admUpdates summary');
  };
  await p.join(invite, 'Robin');
  const account = Number(execFileSync('sqlite3', ['-cmd', '.timeout 5000', db, 'SELECT min(id) FROM accounts'], {encoding:'utf8'}));
  admin(['grant','-account',String(account)]);
  await p.size(390,844);
  await p.go(route);
  // A2 OPR-12: the card is always there, so a one-admin box learns it can
  // update from Beheer: who decides (nobody yet) and how to set it up.
  await wait(`const box=document.getElementById('admUpdates');return box?.dataset.state==='empty' && !box.hidden && !!document.getElementById('admVersion')?.textContent
    && !!box.querySelector('[data-who=none] [data-update=claim]') && !!box.querySelector('[data-update-setup]')`,
    'an unconfigured installation shows the card: nobody decides yet, and how to set up updating from Beheer');
  await p.click('#admUpdates summary');
  await p.ev(`document.querySelector('#admUpdates [data-update-setup]').open=true`);
  check(await p.until(`const s=document.querySelector('#admUpdates [data-update-setup]'),t=s?.textContent||'';return t.includes('compose.yaml')&&t.includes('updater')&&t.includes('docker compose up -d')&&!t.includes('<code>')&&s.querySelectorAll('code').length>=4`),
    'the setup steps name the file, the service and the command');
  if (process.env.E2E_SHOTS) {
    for (const w of [390, 1440]) for (const theme of ['light', 'dark']) {
      await p.size(w, w===390?844:920);
      await p.ev(`document.documentElement.dataset.theme='${theme}';const d=document.querySelector('#admUpdates [data-update-setup]');d.open=true;document.querySelector('#admUpdates [data-who]').scrollIntoView({block:'start',behavior:'instant'})`);
      await sleep(150);
      await p.shot(`${process.env.E2E_SHOTS}/updates-setup-${w}-${theme}.png`);
    }
    await p.ev(`delete document.documentElement.dataset.theme;document.querySelector('#admUpdates [data-update-setup]').open=false`);
  }
  await p.size(390,844);

  // Every server shows the running version and its note for the admins,
  // embedded in the binary (internal/version/adminnotes.md), with markers.
  const health = await p.ev(`return (await fetch('/api/admin/health')).json()`);
  const release = /^v\d{4}\.\d{2}\.\d{2}(\.\d+)?$/.test(health.version);
  const own = health.notes?.own, earlier = health.notes?.earlier || [];
  const want = own ? (own.version ? 'own' : 'unreleased') : (release ? 'none' : 'build');
  const shown = await p.until(`const n=document.getElementById('admVersionNote');return n&&{state:n.dataset.state,text:n.querySelector(':scope>.admnotetext')?.textContent||'',
    hint:n.querySelector(':scope>p.small')?.textContent||'',version:document.getElementById('admVersion')?.textContent,
    markers:[...n.querySelectorAll(':scope>.admnotehead [data-marker]')].map(x=>x.dataset.marker).join(' '),
    earlier:[...n.querySelectorAll('#admNotesEarlier li')].map(x=>x.dataset.version)}`);
  check(shown && shown.version===health.version && shown.state===want, 'the running version and its note state', {shown, want, version:health.version});
  check(own ? shown.text===(own.text.nl) && shown.markers===[own.action&&'action',own.security&&'security'].filter(Boolean).join(' ')
    : /geen notitie/.test(shown.hint), 'the Dutch note and its markers, or why there is none', shown);
  check(JSON.stringify(shown.earlier)===JSON.stringify(earlier.map(n=>n.version)), 'the earlier notes, newest first', shown.earlier);
  for (const w of [390,1440]) {
    await p.size(w, w===390?844:920);
    const fits = await p.until(`const n=document.getElementById('admVersionNote');if(!n||innerWidth!==${w})return;
      n.scrollIntoView({block:'start',behavior:'instant'});const r=n.getBoundingClientRect();
      const s=n.querySelector('#admNotesEarlier summary');
      return {fits:r.left>=0&&r.right<=innerWidth+1&&n.scrollWidth<=n.clientWidth+1, summary:!s||s.getBoundingClientRect().height>=44}`);
    check(fits?.fits && fits.summary, w+': the note fits and the earlier list opens with a full-size target', fits);
    if(process.env.E2E_SHOTS)await p.shot(`${process.env.E2E_SHOTS}/version-note-${w}.png`);
  }
  // In English the labels follow the account's language and the note falls back to English, then Dutch.
  await p.go('/ik/instellingen');
  await p.until(`return !!document.querySelector('[data-lang="en"]')`);
  await p.click('[data-lang="en"]');
  await p.until(`return document.documentElement.lang==='en'`);
  await p.go(route);
  const english = await p.until(`const n=document.getElementById('admVersionNote');const b=n?.querySelector(':scope>.admnotehead b');
    return b&&{head:b.textContent,text:n.querySelector(':scope>.admnotetext')?.textContent||'',lang:n.querySelector(':scope>.admnotetext')?.lang||''}`);
  check(english?.head.startsWith('Note for admins') && (!own || (english.text===(own.text.en||own.text.nl) && english.lang===(own.text.en?'en':'nl'))),
    'in English: the labels and the note in English, else Dutch', english);
  await p.go('/ik/instellingen');
  await p.until(`return !!document.querySelector('[data-lang=""]')`);
  await p.click('[data-lang=""]');
  await p.until(`return document.documentElement.lang==='nl'`);

  // The optional version check (E48): off by default and then nothing is
  // asked; switched on, the server asks its one fixed host (an in-memory
  // stand-in on this instance, -fake-version-check) at once, Bewaken says
  // what it found, Overzicht and the bell tell the admins of a newer
  // release once, and off forgets the answer. The admin CLI switches it too.
  const vcApi = () => p.ev(`return (await fetch('/api/admin/version-check')).json()`);
  const vcBox = `const b=document.getElementById('admVersionCheck');return b&&{state:b.dataset.state,checked:b.querySelector('[name=versioncheck]').checked,
    text:b.querySelector('[data-vc-status]')?.textContent||'',help:b.querySelector('p.small')?.textContent||'',
    link:b.querySelector('a[href*="adminnotes.md"]')?.getAttribute('href')||'',focus:document.activeElement?.name||document.activeElement?.dataset?.vcNow!==undefined&&'now'}`;
  await p.size(390,844);
  await p.go(route);
  const vcOff = await p.until(vcBox);
  check(vcOff?.state==='off' && !vcOff.checked && /api\.github\.com/.test(vcOff.help) && /version_check/.test(vcOff.help) && !vcOff.text,
    'the version check is off by default and names its one host', vcOff);
  check(!(await vcApi()).tried, 'nothing was asked while it is off');
  await p.click('#admVersionCheck [name=versioncheck]');
  const vcOn = await p.until(`if(document.getElementById('admVersionCheck')?.dataset.state==='off')return;${vcBox}`, 25000);
  const vc = await vcApi();
  check(vc.on && vc.newest==='v2099.01.01' && vc.tried>0 && !vc.cause, 'switched on, the server looked at once and kept the newest tag', vc);
  // This instance runs a development build; -fake-version-check has the
  // check compare with v2031.01.01, a release behind the newest.
  check(vc.newer && vc.running==='v2031.01.01' && vcOn?.state==='newer' && vcOn.text.includes('Versie v2099.01.01 is uit. Deze server draait v2031.01.01.')
    && vcOn.link.includes('/blob/v2099.01.01/'), 'Bewaken says what the check found', {vcOn, vc});
  check(vcOn?.checked && vcOn.focus==='versioncheck', 'the switch stays on and keeps the focus', vcOn);
  for (const w of [390,1440]) {
    await p.size(w, w===390?844:920);
    const fits = await p.until(`const b=document.getElementById('admVersionCheck');if(!b||innerWidth!==${w})return;
      b.scrollIntoView({block:'center',behavior:'instant'});const r=b.getBoundingClientRect();
      const t=[...b.querySelectorAll('.admswitch,[data-vc-now]')].map(x=>x.getBoundingClientRect());
      return {fits:r.left>=0&&r.right<=innerWidth+1&&b.scrollWidth<=b.clientWidth+1,targets:t.length===2&&t.every(x=>x.height>=44&&x.right<=innerWidth+1)}`);
    check(fits?.fits && fits.targets, w+': the version check fits with full-size targets', fits);
    if(process.env.E2E_SHOTS)await p.shot(`${process.env.E2E_SHOTS}/version-check-${w}.png`);
  }
  await p.size(390,844);
  {
    const told = await p.until(`const ns=await (await fetch('/api/notices')).json();const n=ns.filter(x=>x.kind==='scene-server'&&x.what==='version');return n.length&&n`, 15000);
    check(told?.length===1 && told[0].band==='v2099.01.01', 'the admins hear of the new release once', told);
    await p.go('/beheer');
    const attn = await p.until(`return document.querySelector('#admAttention [data-attn=version]')?.textContent`);
    check(attn?.includes('v2099.01.01'), 'Overzicht lists the new release', attn);
    await p.click('#admAttention [data-attn=version]');
    check(await p.until(`return document.activeElement?.id==='admVersionCheck'`), 'Overzicht leads to the version check');
  }
  await p.go(route);
  await p.until(vcBox);
  await p.click('#admVersionCheck [data-vc-now]');
  const again = await p.until(`const b=document.getElementById('admVersionCheck');return b&&document.activeElement?.matches('[data-vc-now]')&&!document.activeElement.disabled&&b.dataset.state`);
  check(again && again!=='off', 'Nu kijken answers in place and keeps the focus', again);
  await p.click('#admVersionCheck [name=versioncheck]');
  const vcGone = await p.until(`const b=document.getElementById('admVersionCheck');return b?.dataset.state==='off'&&{text:b.textContent}`);
  const forgotten = await vcApi();
  check(vcGone && !forgotten.on && !forgotten.newest && !forgotten.tried, 'off forgets the answer', forgotten);
  const attnOff = await p.ev(`return (await (await fetch('/api/admin')).json()).attention?.new_version||''`);
  check(!attnOff, 'off: Overzicht no longer lists it', attnOff);
  admin(['set','version_check','on']);
  check((await vcApi()).on, 'the admin CLI switches it on');
  admin(['set','version_check','off']);
  check(!(await vcApi()).on, 'and off');

  await p.size(390,844);
  cli('designate',{account});
  const first = publish('v2031.01.01');
  await open(first.tag);
  const initial = await api();
  check(initial.designated && !initial.auto && !initial.approved && initial.plan===first.plan && initial.reason==='approval',
    'automatic approval is opt-in and the CLI and app identify the same plan');
  check(['artifact','manifest','commit','installation','reservation'].every(k => !(k in initial)),
    'the browser sees no installation details or reservation');
  check(await p.text('.upNotes')===notes && await p.ev("return !document.querySelector('.upNotes b')"), 'release notes are plain text');
  for (const w of [390,1440]) {
    await p.size(w, w===390?844:920);
    const geometry = await p.until(`
      const box=document.getElementById('admUpdates');
      if(!box?.querySelector('details[open]') || innerWidth!==${w})return;
      box.scrollIntoView({block:'start',behavior:'instant'});
      const cols=Array.from(box.querySelectorAll('.upCols>*'),x=>x.getBoundingClientRect());
      const fits=Array.from(box.querySelectorAll('summary,button,input:not([type=checkbox]),.admswitch'),x=>x.getBoundingClientRect())
        .every(r=>r.height>=44 && r.left>=0 && r.right<=innerWidth+1);
      return {fits,overflow:box.scrollWidth>box.clientWidth+1,rows:new Set(cols.map(c=>Math.round(c.top))).size,columns:cols.length};`);
    check(geometry?.fits && !geometry.overflow && geometry.columns===3 && geometry.rows===(w===390?3:1),
      w+': offer, targets and policy fit with usable controls',geometry);
    if(process.env.E2E_SHOTS)await p.shot(`${process.env.E2E_SHOTS}/updates-${w}.png`);
  }
  await p.size(390,844);
  await p.click('#admUpdates [data-backup-status]');
  check(await p.until(`const b=document.activeElement;return b?.id==='admBackup'&&b.dataset.configured==='false'&&b.getBoundingClientRect().top<innerHeight`),'an unconfigured backup leads back to the existing backup status');
  await ask('approve',first.tag);
  await p.click(dialog+' [value=""]');
  check(!(await api()).approved,'cancelling leaves the decision untouched');
  await ask('approve',first.tag);
  const second=publish('v2031.01.02');
  await yes();
  await wait(`return document.querySelector('#admUpdates details[open] summary')?.textContent.includes('${second.tag}')`,
    'replacing the offer during confirmation requires fresh review');
  check(!(await api()).approved,'stale consent never carries over');
  await ask('approve',second.tag);
  await yes();
  await wait(`return !!document.querySelector('${button('withdraw')}')`,'approved version can be withdrawn');
  check((await api()).approved,'approval persisted');
  await ask('withdraw',second.tag);
  await yes();
  await wait(`return !!document.querySelector('${button('approve')}')`,'withdrawal restores the manual choice');

  await p.size(1440,920);
  const time = delta => new Date(Date.now()+delta*3600000).toISOString().slice(11,16);
  const from=time(-1), until=time(1);
  for(const [name,value] of Object.entries({from,until,timezone:'UTC'}))await p.type(`#admUpdates [name=${name}]`,value);
  await p.click('#admUpdates [name=auto]');
  await p.click('#admUpdates [name=hold]');
  await ask('policy','UTC');
  await yes();
  await wait("return !!document.querySelector('#admUpdates [name=hold][checked]')", 'changes persist after confirmation');
  const paused=await api();
  check(paused.auto && paused.hold && paused.reason==='hold' && !paused.approved &&
    paused.from===from && paused.until===until && paused.timezone==='UTC',
    'a new schedule preserves withdrawal and pauses all updates');
  const third=publish('v2031.01.03');
  await open(third.tag);
  const held=await api();
  check(held.approved && held.reason==='hold', 'a newer offer can be approved automatically but still waits');
  await p.click('#admUpdates [name=hold]');
  await ask('policy','UTC');
  await yes();
  await wait("return !!document.querySelector('#admUpdates [name=hold]:not([checked])')", 'resuming rechecks the quiet window');

  // Record an offline result without confirming a switch or running an installer.
  const grant=cli('reserve',{plan:third.plan,target:'disk'});
  check(grant.ready, 'quiet disposable installation permits reservation',grant.reason);
  if(grant.ready){
    cli('finish',{plan:third.plan,reservation:grant.reservation,results:[{target:'disk',state:'offline'}]});
    await p.click(button('refresh'));
    await wait(`return document.querySelectorAll('${button('retry')}').length===1 && document.querySelector('${button('retry')}').dataset.target==='disk'`,
      'retry is available for the offline target only');
    await ask('retry','disk');
    await yes();
    await wait(`return !document.querySelector('${button('retry')}') && !!document.querySelector('#admUpdates details[open]')`,'retry keeps the status open');
    check((await api()).targets.every(x=>x.state==='pending'), 'retry queues the offline target');
  }
  cli('designate',{account:0});
  await open(third.tag);
  // Nobody decides now: the results stay readable and nothing acts on them;
  // only the Wie beslist block offers to take the decision (or ask another).
  check(!(await api()).designated && await p.ev(`const act=[...document.querySelectorAll('#admUpdates form,#admUpdates button:not([data-update=refresh])')].filter(e=>!e.closest('[data-who]'));
    return act.length===0 && document.querySelector('#admUpdates [data-who]')?.dataset.who==='none' && !!document.querySelector('#admUpdates [data-who] [data-update=claim]') &&
    document.querySelectorAll('#admUpdates li').length===2`),'with nobody deciding, results are read-only and only taking the decision is offered');

  await oneBox(p, account, from, until);
  await box.close();
  finish();
} catch(e) { await box.close().catch(() => {}); finish(e) }

// ---- E47: update from Beheer on one box with the Compose helper ----
// Three releases: the running one, a newer one with an admin note marked
// Actie nodig, and one that starts but never answers its health check.
// They are real builds of this checkout stamped with those versions (the
// newer one with its note in the embedded admin notes); the broken one is a
// stand-in that serves 503.
async function oneBox(p, account, from, until) {
  // Akkoord empties the tmp/ folder next to its database when it starts
  // (SQLite's temp files), and the runner's is this script's own: the
  // container's database gets a folder of its own, the builds another.
  const job = dirname(db);
  const tmp = mkdtempSync(join(job, 'box-'));
  // On a failure the runner keeps only lines that start with FAIL or Error:
  // the helper's and the engine's last lines, once.
  let dumped = false;
  const check = (ok, msg, extra) => {
    checkScript(ok, msg, extra);
    if (ok || dumped) return;
    dumped = true;
    for (const f of ['helper.log', 'engine.log']) {
      let lines = [];
      try { lines = readFileSync(join(tmp, f), 'utf8').trim().split('\n').slice(f === 'helper.log' ? -15 : -6) } catch {}
      for (const l of lines) console.log(`Error: ${f} ${l.slice(0, 220)}`);
    }
  };
  const [running, next, broken] = ['v2031.02.01', 'v2031.02.02', 'v2031.02.03'];
  const stamp = v => '-X github.com/stronk-dev/akkoord/internal/version.Version=' + v;
  const notes = join(tmp, 'adminnotes.md');
  writeFileSync(notes, readFileSync('internal/version/adminnotes.md', 'utf8') +
    `\n## ${next} (2031-02-02)\n\nmarkers: action\nnl: Testopstelling: zet na het bijwerken de back-upmap opnieuw aan.\nen: Test setup: switch the backup folder on again after updating.\n`);
  writeFileSync(join(tmp, 'overlay.json'), JSON.stringify({ Replace: { [join(process.cwd(), 'internal/version/adminnotes.md')]: notes } }));
  const old = join(tmp, 'akkoord-old'), fresh = join(tmp, 'akkoord-new');
  execFileSync('go', ['build', '-ldflags', stamp(running), '-o', old, './cmd/akkoord'], { stdio: ['ignore', 'ignore', 'inherit'] });
  execFileSync('go', ['build', '-overlay', join(tmp, 'overlay.json'), '-ldflags', stamp(next), '-o', fresh, './cmd/akkoord'], { stdio: ['ignore', 'ignore', 'inherit'] });
  writeFileSync(join(tmp, 'broken.mjs'), `import http from 'node:http';
const a=process.argv.slice(2), v=${JSON.stringify(broken)};
if(a.includes('-admin-note'))console.log(JSON.stringify({version:v,notes:[{version:v,date:'2031-02-03',text:{nl:'Testopstelling: deze versie start niet gezond.'}}]}));
else if(a.includes('-version'))console.log(v);
else{const [h,port]=a[a.indexOf('-addr')+1].split(':');http.createServer((q,r)=>{r.writeHead(503);r.end()}).listen(+port,h)}
`);
  const repo = 'ghcr.io/example/akkoord';
  const image = (n, cmd) => ({ id: 'sha256:' + String(n).repeat(64), cmd });
  const health = async () => { try { return (await (await fetch(`http://${addr}/healthz`)).text()).trim() } catch { return '' } };
  const waitVersion = async (v, ms) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(500)) if (await health() === 'ok ' + v) return true; return false };

  // The app becomes a Compose container: the runner's server stops, the
  // running release starts on the same address and database.
  const pid = Number(process.env.SERVER_PID);
  process.kill(pid, 'SIGTERM');
  for (let i = 0; i < 100; i++) { await sleep(50); try { process.kill(pid, 0) } catch { break } }
  const work = join(job, 'box-data');
  mkdirSync(work);
  for (const s of ['', '-wal', '-shm']) if (existsSync(db + s)) renameSync(db + s, join(work, 'akkoord.db' + s));
  for (const k of ['backup.key', 'provider.key']) if (existsSync(join(job, k))) renameSync(join(job, k), join(work, k));
  db = join(work, 'akkoord.db');
  const elog = createWriteStream(join(tmp, 'engine.log'));
  const engine = startEngine({ socket: join(work, 'd.sock'), log: x => elog.write(x),
    local: { [repo + ':latest']: image(1, [old]) },
    registry: { [repo + ':' + next]: image(2, [fresh]), [repo + ':' + broken]: image(3, [process.execPath, join(tmp, 'broken.mjs')]) } });
  await engine.ready;
  await engine.up('e2e-akkoord-1', { 'com.docker.compose.project': 'e2e', 'com.docker.compose.service': 'akkoord' }, repo + ':latest', ['-addr', addr, '-data', db]);
  check(await waitVersion(running, 20000), 'the running release serves in its container', await health());
  // The USB disk for the backup folder; it is chosen once the offer is open.
  const usb = mkdtempSync(join(dirname(work), 'usb-'));
  // A box that never had a management host: the offers above came from a
  // fixture installation, which a helper may not take over. Nobody is
  // designated yet (the first part ended with designate 0); manual approval.
  execFileSync('sqlite3', ['-cmd', '.timeout 5000', db, "DELETE FROM server_settings WHERE key LIKE 'installation_%'"]);
  cli('designate', { account: 0 });
  cli('policy', { auto: false, hold: false, from, until, timezone: 'UTC' });
  const hlog = createWriteStream(join(tmp, 'helper.log'));
  const helper = spawn(bin, ['updater', '-docker', join(work, 'd.sock'), '-project', 'e2e', '-data', db, '-app-data', db,
    '-binary', '/usr/local/bin/akkoord', '-every', '1s', '-health', '30s', '-backup-wait', '2m'], { stdio: ['ignore', 'pipe', 'pipe'] });
  helper.stdout.pipe(hlog); helper.stderr.pipe(hlog);
  box.close = async () => { helper.kill(); await engine.close(); hlog.end(); elog.end(); rmSync(usb, { recursive: true, force: true }) };
  const tail = () => { try { return readFileSync(join(tmp, 'helper.log'), 'utf8').split('\n').slice(-8).join('\n') } catch { return '' } };
  const card = sel => `#admUpdates ${sel}`;
  const api = () => p.ev(`return (await fetch('/api/admin/update')).json()`);
  const yes = () => p.click(dialog + ' .pri');
  const text = async sel => p.ev(`return document.querySelector(${JSON.stringify(card(sel))})?.textContent||''`);

  await p.size(390, 844);
  const q = sql => execFileSync('sqlite3', ['-cmd', '.timeout 5000', db, sql], { encoding: 'utf8' }).trim();
  const opened = async () => {
    await p.go(route);
    // The helper reports in on its own poll (and a loaded runner may take a
    // while): wait until the server knows it, then draw the card afresh.
    if (await p.until(`return !!(await (await fetch('/api/admin/update')).json()).helper?.connected`, 30000) &&
        !await p.ev(`return !!document.querySelector('${card('[data-helper=on]')}')`)) await p.go(route);
    check(await p.until(`return !!document.querySelector('${card('[data-helper=on]')}')`, 15000), 'Beheer sees the helper next to the running release', await text(''));
    if (!await p.ev(`return !!document.querySelector('#admUpdates details[open]')`)) await p.click(card('summary'));
  };
  // With two admins either may take it, or ask the other, who confirms
  // (Wie beslist over updates, A2 OPR-12). Robin asks Lars; Lars's bell
  // says so; Lars declines; nothing changed.
  const other = Number(q("INSERT INTO accounts(admin_at, username) VALUES (unixepoch(), 'lars') RETURNING id"));
  await opened();
  const two = await p.ev(`return {claim:!!document.querySelector('${card('[data-who=none] [data-update=claim]')}'),ask:[...document.querySelectorAll('${card('form[data-propose] option')}')].map(o=>o.textContent),form:!!document.querySelector('${card('form[data-request]')}'),help:document.querySelector('${card('[data-who]')}')?.textContent||''}`);
  check(two.claim && two.ask.join() === 'lars' && !two.form && two.help.includes('andere beheerder'), 'with two admins: take it yourself or ask the other, no version field yet', two);
  if (process.env.E2E_SHOTS) for (const w of [390, 1440]) { await p.size(w, w===390?844:920); await p.ev(`document.querySelector('${card('[data-who]')}').scrollIntoView({block:'center',behavior:'instant'})`); await p.shot(`${process.env.E2E_SHOTS}/updates-who-none-${w}.png`) }
  await p.size(390, 844);
  await p.click(card('form[data-propose] [data-update=propose]'));
  check(await p.until(`return document.querySelector('${card('[data-proposal=byme]')}')?.textContent.includes('lars')`), 'Robin sees she asked Lars and that nothing changes until Lars says yes', await text('[data-who]'));
  check(q(`SELECT count(*) FROM scene_notices WHERE account_id=${other} AND kind='server' AND what='update_ask' AND read_at IS NULL`) === '1', "Lars's bell has the question");
  const asked = await api();
  check(asked.proposal?.to?.id === other && !asked.designated, 'the question is open, Robin does not decide', asked.proposal);
  await p.click(card('[data-proposal=byme] ~ .upActions [data-update=decline]'));
  check(await p.until(`return !document.querySelector('${card('[data-proposal]')}')&&!!document.querySelector('${card('[data-who=none]')}')`), 'taking the question back closes it');
  check(q(`SELECT count(*) FROM scene_notices WHERE account_id=${other} AND what='update_ask' AND read_at IS NULL`) === '0', "the question leaves Lars's bell");
  admin(['revoke', '-account', String(other)]);
  // The only admin designates themselves, after confirming it is them.
  check((await p.ev(`return (await fetch('/api/account/password',{method:'PUT',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({username:'robin',password:'robin haar wachtwoord'})})).status`)) === 200, 'setup: Robin has a password');
  await opened();
  check(await p.until(`return !!document.querySelector('${card('[data-update=claim]')}')`), 'the only admin is offered to decide about updates', await text('[data-helper]'));
  for (const w of [1440, 390]) {
    await p.size(w, w === 390 ? 844 : 920);
    const fit = await p.until(`const b=document.querySelector('${card('[data-update=claim]')}');if(innerWidth!==${w}||!b)return;
      document.querySelector('${card('[data-who]')}').scrollIntoView({block:'center',behavior:'instant'});const r=b.getBoundingClientRect();
      return {ok:r.height>=44&&r.left>=0&&r.right<=innerWidth+1&&r.top>=0&&r.bottom<=innerHeight,help:!!b.closest('[data-who]').textContent.includes('enige beheerder')}`);
    check(fit?.ok && fit.help, w + ': the button to decide and why it is offered fit', fit);
    if (process.env.E2E_SHOTS) await p.shot(`${process.env.E2E_SHOTS}/updates-box-claim-${w}.png`);
  }
  // The sign-in grew old while the card was open.
  q(`UPDATE sessions SET auth_at=auth_at-86400 WHERE account_id=${account}`);
  await p.click(card('[data-update=claim]'));
  check(await p.until(`return document.getElementById('reauthDlg')?.open`), 'deciding asks the admin to confirm it is them');
  await p.type('#reauthDlg [name=pw]', 'robin haar wachtwoord');
  await p.click('#reauthDlg .pri');
  check(await p.until(`return !!document.querySelector('${card('form[data-request] [name=version]')}')`, 15000) && (await api()).designated,
    'after confirming, the admin is designated and can ask for a version', await text(''));
  check(q(`SELECT count(*) FROM admin_log WHERE action='update_claim' AND actor=${account}`) === '1', 'the audit log records who took the decision');
  // S86: the field starts with the release the version check found, so the admin types nothing.
  const found = (await api()).found || '';
  const field = await p.ev(`return document.querySelector('${card('form[data-request] [name=version]')}')?.value||''`);
  check(found ? field === found : field === '', 'the version field starts with the release the version check found', {found, field});
  check((await text('[data-helper]')).includes(running) && await p.ev(`return !!document.querySelector('${card('form[data-request] [name=version]')}')`),
    'the designated admin can ask for a version; the helper names the running one', await text('[data-helper]'));
  const ask = async v => {
    await p.type(card('form[data-request] [name=version]'), v);
    await p.click(card('form[data-request] [data-update=request]'));
  };
  // Typing a word is refused before anything is asked.
  await ask('nieuwste');
  check(!(await api()).request, 'only a version like v2027.01.15 is asked for');
  await ask(next);
  check(await p.until(`return document.querySelector('${card('[data-request]')}')?.dataset.request===${JSON.stringify(next)}||document.querySelector('#admUpdates summary')?.textContent.includes(${JSON.stringify(next)})`, 8000),
    'the request shows while the helper fetches', await text(''));
  check(await p.until(`return document.querySelector('#admUpdates summary')?.textContent.includes(${JSON.stringify(next)})&&!!document.querySelector('${card(`.upAdmin li[data-version="${next}"]`)}')`, 60000),
    'the fetched release is offered with its admin note, without a tap', await text('') + '\n' + tail());
  const offered = await p.ev(`const li=document.querySelector('${card(`.upAdmin li[data-version="${next}"]`)}');
    return {text:li.querySelector('.admnotetext')?.textContent, markers:[...li.querySelectorAll('[data-marker]')].map(m=>m.dataset.marker).join(' '),
      approve:!!document.querySelector('${card('[data-update=approve]')}'), dev:!!document.querySelector('${card('.upDev')}')}`);
  check(offered.text === 'Testopstelling: zet na het bijwerken de back-upmap opnieuw aan.' && offered.markers === 'action' && offered.approve,
    'the offer shows the Dutch admin note with Actie nodig before the admin approves', offered);
  // No backup yet: the card asks to check it. The folder is chosen on the
  // server while the offer stays open; once a backup is in the folder the
  // hint goes away by itself, and after a reload too.
  check(await p.ev(`return !!document.querySelector('${card('[data-backup-status]')}')`), 'without a backup the offer asks to check the backup first');
  admin(['backup', 'folder', '-path', usb]);
  const made = async () => { for (const end = Date.now() + 60000; Date.now() < end; await sleep(500)) if (Number(q("SELECT count(*) FROM db_backups WHERE machine_id='folder'")) > 0) return true; return false };
  check(await made(), 'the server makes a backup in the new folder');
  check(await p.until(`return !!document.querySelector('#admUpdates details[open]')&&!document.querySelector('${card('[data-backup-status]')}')`, 20000),
    'with a backup in the folder the open offer no longer asks to check the backup', await text(''));
  await opened();
  check(await p.until(`return !!document.querySelector('${card('[data-update=approve]')}')&&!document.querySelector('${card('[data-backup-status]')}')&&document.getElementById('admBackup')?.dataset.configured==='true'`),
    'after a reload neither the offer nor the backup card says the backup is missing', await text(''));
  for (const w of [390, 1440]) {
    await p.size(w, w === 390 ? 844 : 920);
    const fit = await p.until(`const box=document.getElementById('admUpdates');if(innerWidth!==${w}||!box)return;box.scrollIntoView({block:'start',behavior:'instant'});
      const bad=[...box.querySelectorAll('summary,button,input:not([type=checkbox])')].filter(x=>x.getClientRects().length).map(x=>x.getBoundingClientRect()).filter(r=>r.height<44||r.left<0||r.right>innerWidth+1);
      return {bad:bad.length,overflow:box.scrollWidth>box.clientWidth+1}`);
    check(fit && !fit.bad && !fit.overflow, w + ': the offer with its note, the helper and the controls fit', fit);
    if (process.env.E2E_SHOTS) await p.shot(`${process.env.E2E_SHOTS}/updates-box-offer-${w}.png`);
  }
  await p.size(390, 844);
  await p.click(card('[data-update=approve]'));
  check(await p.until(`return document.querySelector('${dialog}')?.textContent.includes('back-up')`), 'approving says the helper backs up first and puts the old release back');
  await yes();
  check(await waitVersion(next, 240000), 'after a backup the new release runs on the same address and database', await health() + '\n' + tail());
  check(await p.until(`return document.querySelector('#admUpdates summary')?.textContent.includes('Afgerond')&&(document.querySelector('${card('[data-helper]')}')?.textContent||'').includes(${JSON.stringify(next)})`, 30000),
    'Beheer, still signed in, says the update is done and the helper names the new release', await text(''));
  const folder = Number(execFileSync('sqlite3', ['-cmd', '.timeout 5000', db, "SELECT count(*) FROM db_backups WHERE machine_id='folder'"], { encoding: 'utf8' }));
  check(folder >= 1 && existsSync(join(work, 'update-rollback', 'akkoord.db')), 'a backup in the folder before the switch, and the stopped database kept', { folder });
  await p.go(route);
  const own = await p.until(`const n=document.getElementById('admVersionNote');return document.getElementById('admVersion')?.textContent===${JSON.stringify(next)}&&n?.dataset.state==='own'&&{text:n.querySelector('.admnotetext')?.textContent,marker:!!n.querySelector('[data-marker=action]')}`, 15000);
  check(own?.marker && own.text?.startsWith('Testopstelling'), 'Bewaken now shows the new running version with its note', own);

  // A release that does not come up healthy: the previous one comes back.
  if (!await p.ev(`return !!document.querySelector('#admUpdates details[open]')`)) await p.click(card('summary'));
  await ask(broken);
  check(await p.until(`return !!document.querySelector('${card(`.upAdmin li[data-version="${broken}"]`)}')&&!!document.querySelector('${card('[data-update=approve]')}')`, 60000),
    'the next release is offered with its note', await text('') + '\n' + tail());
  await p.click(card('[data-update=approve]'));
  await p.until(`return !!document.querySelector('${dialog}')`);
  await yes();
  check(await p.until(`return document.querySelector('${card('[data-problem]')}')?.dataset.problem==='health'`, 240000),
    'Beheer says the release did not start properly', await text('') + '\n' + tail());
  const rolled = await text('[data-problem]');
  check(rolled.includes(broken) && rolled.includes(next) && await health() === 'ok ' + next && !!await p.ev(`return document.querySelector('${card('[data-update=retry]')}')`),
    'the previous release runs again, Beheer names both and offers a retry', { rolled, health: await health() });
  check([...engine.containers.values()].filter(c => c.running).length === 1 && engine.app()?.name === 'e2e-akkoord-1',
    'one app container under its own name, the broken one removed');
  if (process.env.E2E_SHOTS) await p.shot(`${process.env.E2E_SHOTS}/updates-box-rollback-390.png`);

  // An older version or one that does not exist is never installed.
  // A tag the registry has no image for (yet) says it is not published.
  for (const [v, problem] of [[running, 'older'], ['v2031.09.09', 'unpublished']]) {
    if (!await p.ev(`return !!document.querySelector('${card('form[data-request]')}')`)) await p.go(route), await p.click(card('summary'));
    await ask(v);
    check(await p.until(`const e=document.querySelector('${card('[data-problem]')}');return e?.dataset.problem===${JSON.stringify(problem)}&&e.textContent.includes(${JSON.stringify(v)})`, 30000),
      `${v}: Beheer says why (${problem}) and nothing changes`, await text('[data-helper]'));
  }
  check((await text('[data-problem]')).includes('nog niet gepubliceerd'), 'a tag without images reads nog niet gepubliceerd', await text('[data-problem]'));
  check(await health() === 'ok ' + next, 'the app still runs the release it updated to');
}
