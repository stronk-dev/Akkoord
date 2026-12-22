// One isolated app database. Exercise the real CLI and signed-in UI without
// a package, installer, external requests or service restarts.
import { execFileSync } from 'node:child_process';
import { page, check, finish } from './cdp.mjs';

const [base, invite, bin, db] = process.argv.slice(2);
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
  await wait(`const box=document.getElementById('admUpdates');return box?.dataset.state==='empty' && box.hidden && !!document.getElementById('admVersion')?.textContent`,
    'an unconfigured installation shows only the existing version');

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
  check(!(await api()).designated && await p.ev(`return !document.querySelector('#admUpdates form,#admUpdates button:not([data-update=refresh])') &&
    document.querySelectorAll('#admUpdates li').length===2`),'other admins can read results but cannot change them');
  finish();
} catch(e) { finish(e) }
