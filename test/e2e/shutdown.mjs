// Browser test of stopping the server and handing it over (DESIGN §6.4,
// Beheer → Inrichten → Server overdragen of stoppen):
//   - Anna is the only admin: Overzicht nudges her to name a second one, and
//     the hand-over checks say so.
//   - She announces a shutdown. Bram sees the bar with her notice and a
//     notice to download; he can still save. Under three months she is warned.
//   - She moves the read-only date to today. Bram's page reloads read-only:
//     the band bar explains it, a save is refused, both exports still work.
//   - She cancels it: Bram saves again.
//   - Bram becomes admin; Anna hands over to him and is admin no longer.
//   - Planned again from the CLI and past its last day: every page is the
//     closing page and the API answers 410. `shutdown -cancel -force` reopens.
// Phone (390) and desktop (1440) layouts of the view, the bars and the closing page.
// usage: node test/e2e/shutdown.mjs <baseURL> <invite> <direct1> <akkoord binary> <db>   (see runner.mjs)
import { execFileSync } from 'node:child_process';
import { mkdirSync, existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, INV, D1, BIN, DB] = process.argv.slice(2);
const page = () => newPage(BASE);
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const sql = q => execFileSync('sqlite3', ['-cmd', '.timeout 5000', DB, q], { encoding: 'utf8' }).trim();
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const SHOTS = process.env.E2E_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const shot = async (p, name) => { if (SHOTS) { await sleep(250); await p.shot(`${SHOTS}/shutdown-${name}.png`) } };
const fits = (p, w) => p.ev(`return document.documentElement.scrollWidth<=${w}`);
const plusDays = (d, n) => { const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10) };
const song = n => ({ body: `Title: ${n}\nKey: C\n\n[Couplet]\nC        G\nla la la la\n` });
const NOTICE = 'Ik stop met deze server. Vraag gerust hoe je verder kunt.';
// arm() sets the confirmation synchronously and clears it after four seconds.
// Check the actual question before the second click, including the successor.
const twice = async (p, sel, question) => {
  const q = JSON.stringify(sel);
  const first = await p.ev(`const b=document.querySelector(${q}); b.click(); return {armed:b.dataset.armed, text:b.textContent}`);
  check(first.armed === '1' && first.text === question, `${sel} asks first`, first);
  await p.ev(`document.querySelector(${q}).click()`);
};

try {
  const A = await page(), B = await page();
  await A.join(INV, 'Anna');
  await B.join(D1, 'Bram');
  const anna = (await call(A, 'GET', '/api/me')).j, bram = (await call(B, 'GET', '/api/me')).j;
  cli('grant', '-account', String(anna.account));

  // ---- one admin: the nudge and the checks ----
  for (const w of [1440, 390]) {
    await A.size(w, w === 390 ? 844 : 900);
    await A.go('/beheer');
    check(await A.until(`return document.getElementById('admNudge')?.textContent.includes('enige beheerder')`, 15000), `${w}: Overzicht nudges a second admin`);
    check(await fits(A, w), `${w}: Overzicht fits`);
    await shot(A, `nudge-${w}`);
  }
  await A.ev(`document.querySelector('#admNudge a').click()`);
  check(await A.until(`return location.search.includes('tab=mensen')&&!!document.querySelector('#admAccts [data-grant]')`, 10000), 'the nudge leads to Beheerder maken');

  const view = async w => {
    await A.size(w, w === 390 ? 844 : 900);
    await A.go('/beheer?tab=server&view=overdragen');
    return A.until(`return !!document.getElementById('admShutdownForm')`, 15000);
  };
  check(await view(1440), 'Inrichten → Server overdragen of stoppen opens');
  check((await A.text('#admHandover h3')).includes('Server overdragen'), 'the selected action names the server');
  check(await A.ev(`return document.querySelector('[data-check=second_admin]')?.dataset.ok==='false'&&!!document.getElementById('admHandoverFirst')`), 'checks: only one admin, so first make another admin');
  check((await call(A, 'GET', '/api/admin/settings-export')).j?.format === 'akkoord-settings/1', 'settings export');
  await A.ev(`document.getElementById('admSettingsExport').click()`);
  check(await A.until(`return document.getElementById('toast')?.textContent.includes('zonder geheimen')`), 'settings downloaded, without secrets');
  const today = (await call(A, 'GET', '/api/admin/lifecycle')).j.today;

  // ---- announce ----
  await A.type('#admShutdownMsg', NOTICE);
  await A.type('#admShutdownRo', plusDays(today, 14));
  await A.type('#admShutdownFinal', plusDays(today, 60));
  check(await A.until(`return !document.getElementById('admShutdownWarn').hidden&&document.getElementById('admShutdownWarn').textContent.includes('3 maanden')`), 'under three months: warned');
  for (const w of [1440, 390]) { await A.size(w, w === 390 ? 844 : 900); check(await fits(A, w), `${w}: the view fits`); await shot(A, `view-${w}`) }
  await twice(A, '#admShutdownGo', 'Echt aankondigen? Iedereen krijgt een melding');
  check(await A.until(`return document.getElementById('admShutdownState')?.textContent.includes('Aangekondigd')`, 10000), 'announced');
  await B.go('/liedjes');
  check(await B.until(`const b=document.getElementById('shutdownBar');return b&&!b.hidden&&b.textContent.includes('Deze server stopt')&&b.textContent.includes(${JSON.stringify(NOTICE)})`, 15000), 'Bram sees the bar with the notice');
  check(await B.until(`return document.getElementById('secAlerts')?.textContent.includes('Download')`, 10000), 'Bram gets a notice to download');
  check((await call(B, 'POST', '/api/songs', song('Nog open'))).status === 201, 'announced: Bram still saves');
  check((await call(B, 'POST', '/api/bands', { name: 'Nieuw' })).status === 423, 'announced: no new band');
  for (const w of [1440, 390]) { await B.size(w, w === 390 ? 844 : 900); await shot(B, `bar-${w}`) }

  // ---- read-only from today: Bram's page follows by itself ----
  await view(1440);
  await A.type('#admShutdownRo', today);
  // Reaching read-only reloads Bram's page (about.ts drawShutdown) once the status event arrives, which can come after
  // the band's own read-only bar: a marker that the reload clears tells the two apart.
  await B.ev(`window.__beforeReadOnly=1`);
  await twice(A, '#admShutdownGo', 'Echt wijzigen? Iedereen krijgt opnieuw een melding');
  check(await A.until(`return document.getElementById('admShutdownState')?.textContent.includes('alleen-lezen')`, 10000), 'read-only now');
  check(await B.until(`return !window.__beforeReadOnly&&document.body.dataset.ready==='1'&&document.getElementById('bandPausedBar')?.textContent.includes('Deze server stopt')`, 20000), 'Bram\'s page reloads and shows the band read-only for the shutdown');
  const refused = await call(B, 'POST', '/api/songs', song('Te laat'));
  check(refused.status === 403 && refused.j?.reason === 'shutdown', 'read-only: a save is refused', refused);
  for (const p of ['/api/band/export', '/api/account/export']) {
    const r = await B.ev(`const r=await fetch(${JSON.stringify(p)});const b=new Uint8Array(await r.arrayBuffer());return r.status+':'+String.fromCharCode(b[0],b[1])`);
    check(r === '200:PK', `read-only: ${p} still downloads`, r);
  }
  for (const w of [1440, 390]) {
    await B.size(w, w === 390 ? 844 : 900);
    await sleep(200);
    const g = await B.ev(`const r=document.getElementById('bandPausedBar').getBoundingClientRect(),m=document.querySelector('main').getBoundingClientRect();return {w:r.width,h:r.height,bottom:r.bottom,main:m.top}`);
    check(g.w >= w - 100 && g.h < 200 && g.main >= g.bottom - 1, `${w}: the read-only bar is a row above the page`, g);
    await shot(B, `readonly-${w}`);
  }

  // ---- cancel ----
  await view(390);
  await twice(A, '#admShutdownCancel', 'Echt afblazen?');
  check(await A.until(`return !document.getElementById('admShutdownState')&&!document.getElementById('admShutdownCancel')`, 10000), 'cancelled');
  check((await call(B, 'POST', '/api/songs', song('Weer open'))).status === 201, 'cancelled: Bram saves again');

  // ---- hand over ----
  cli('grant', '-account', String(bram.account));
  await view(1440);
  check(await A.ev(`return document.querySelector('[data-check=second_admin]')?.dataset.ok==='true'&&document.querySelector('#admHandoverForm select')?.textContent.includes('Bram')`), 'two admins: Bram can take over');
  // M52: the open checks lead to where they are fixed. M66: handing over makes a new backup key, said before the tap.
  check(await A.ev(`const b=document.querySelector('[data-check=backup]');return b?.dataset.ok==='true'||!!b?.querySelector('a[href*="tab=bewaken"][href*="focus=admBackup"]')`), 'a missing backup leads to Bewaken → Back-up');
  check(await A.ev(`const u=document.querySelector('[data-check=public_url]');return u?.dataset.ok==='true'||!!u?.querySelector('a[data-fix=public_url][href*="#the-public-address"]')`), 'a missing public address leads to the manual');
  check(await A.ev(`return document.getElementById('admHandoverKey')?.textContent.includes('nieuwe back-upsleutel')&&document.getElementById('admHandoverKey').textContent.includes('vóór de overdracht')`), 'the hand-over says the old sheet opens only backups from before');
  const keyFile = join(dirname(DB), 'backup.key');
  const keyBefore = existsSync(keyFile) ? readFileSync(keyFile, 'utf8') : '';
  await twice(A, '#admHandoverGo', `Server overdragen aan Bram (account ${bram.account})?`);
  check(!keyBefore || readFileSync(keyFile, 'utf8') !== keyBefore, 'the hand-over made a new backup.key');
  // Bram's list waits for the new sheet, with the way to it.
  await B.size(1440, 900);
  await B.go('/beheer?tab=server&view=overdragen');
  check(await B.until(`const s=document.querySelector('[data-check=sheet]');return s?.dataset.ok==='false'&&!!s.querySelector('a[href*="row=recovery"]')`, 15000), 'the successor\'s list waits for the new recovery sheet');
  for (const dark of [false, true]) for (const w of [1440, 390]) {
    await B.size(w, w === 390 ? 844 : 900);
    await B.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
    await B.ev(`document.getElementById('admChecks')?.scrollIntoView({block:'start'})`);
    check(await fits(B, w), `${w}${dark ? ' dark' : ''}: the successor's view fits`);
    await shot(B, `successor-${w}${dark ? '-dark' : ''}`);
  }
  await B.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  check(await A.until(`return !location.pathname.endsWith('/beheer')&&document.body.dataset.ready==='1'`, 10000), 'Anna leaves Beheer');
  check(await A.until(`return (await fetch('/api/admin')).status===404`, 5000), 'Anna is no longer admin');
  check(cli('list', '-admins').includes('Bram') && !cli('list', '-admins').includes('Anna'), 'Bram is the admin now');

  // ---- closed after the last day (planned from the CLI, dates moved back in the database) ----
  cli('shutdown', '-readonly', today, '-final', today, '-message', NOTICE);
  sql(`UPDATE server_settings SET value='${plusDays(today, -3)}' WHERE key IN ('shutdown_readonly','shutdown_final')`);
  for (const w of [1440, 390]) {
    await B.size(w, w === 390 ? 844 : 900);
    await B.send('Page.navigate', { url: BASE + '/liedjes' }); // no app boots here
    check(await B.until(`return document.getElementById('closed')?.textContent.includes('Deze server is gestopt')`, 8000), `${w}: the closing page`);
    check(await B.ev(`return document.body.textContent.includes(${JSON.stringify(NOTICE)})`), `${w}: with the notice`);
    check(await fits(B, w), `${w}: it fits`);
    await shot(B, `closed-${w}`);
  }
  // The closing page allows no scripts' requests (its CSP), so ask from here.
  check((await fetch(BASE + '/api/me')).status === 410, 'closed: the API answers 410');
  check((await fetch(BASE + '/api/login', { method: 'POST', headers: { 'X-Akkoord': '1', 'Content-Type': 'application/json' }, body: '{}' })).status === 410, 'closed: no sign-in');
  check((await fetch(BASE + '/healthz')).status === 200, 'closed: /healthz still answers');
  cli('shutdown', '-cancel', '-force');
  await B.go('/liedjes');
  check(await B.until(`return !document.getElementById('closed')&&(await fetch('/api/me')).status===200`, 10000), 'reopened with -force: Bram is still signed in');
} catch (e) {
  finish(e);
  process.exit(1);
}
finish();
