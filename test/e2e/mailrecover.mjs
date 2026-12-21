// Browser test of recovery by e-mail (DESIGN §10.15, §6.3). The server writes
// every mail as an .eml file (-fake-smtp-dir).
// The admin has a tested mail server with Herstellen per e-mail on; Lars has
// a confirmed address. On a new device, signed out, Ik → Account → Account
// herstellen → Via e-mail: a known and an unknown address get the same answer,
// and only the known one gets a mail. The link opens a page with a button;
// the button signs this device in to Lars's account (all bands) without any
// wait. His old device stays signed in and shows the notice; a security mail
// goes to the address. The link works once. 1440 and 390 px.
// usage: node test/e2e/mailrecover.mjs <baseURL> <newWolven> <directWolven> <bin> <db> <mail dir>   (see runner.mjs)
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseEml, brandProblems, renderMail } from './eml.mjs';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, NEW_W, DIR_L, BIN, DB, MAILDIR] = process.argv.slice(2);
const SHOTS = process.env.MAIL_SHOTS || process.env.E2E_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);

function mails() {
  let names = [];
  try { names = readdirSync(MAILDIR).filter(n => n.endsWith('.eml') && !n.startsWith('.')).sort() } catch { }
  return names.map(n => ({ name: n, ...parseEml(readFileSync(join(MAILDIR, n), 'utf8')) }));
}
async function mailTo(addr, has, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const m = mails().filter(m => m.to.toLowerCase().includes(addr) && has(m));
    if (m.length) return m[m.length - 1];
    await sleep(250);
  }
  return null;
}
const linkIn = (m, path) => (m?.text.match(new RegExp('https?://[^\\s]*' + path + '[^\\s]*')) || [])[0];
async function open(p, url) {
  await p.send('Page.navigate', { url });
  return p.until(`return document.readyState==='complete'&&document.getElementById('mailPage')?.dataset.state`, 8000);
}

try {
  // ---------- setup: a tested mail server, Lars with a confirmed address ----------
  const A = await newPage(BASE), L = await newPage(BASE);
  await A.join(NEW_W, 'Anna');
  execFileSync(BIN, ['admin', 'grant', '-account', String((await call(A, 'GET', '/api/me')).j.id), '-data', DB]);
  let st = (await call(A, 'GET', '/api/admin/mail')).j;
  st = (await call(A, 'PUT', '/api/admin/mail', { rev: st.rev, host: 'smtp.voorbeeld.nl', mode: 'starttls', port: 587, user: 'akkoord', password: 'geheim-e2e', from: 'akkoord@voorbeeld.nl', from_name: 'Akkoord' })).j;
  check((await call(A, 'POST', '/api/admin/mail/test', { to: 'beheer@voorbeeld.nl' })).j?.ok === true, 'setup: the test mail went through');
  st = (await call(A, 'GET', '/api/admin/mail')).j;
  check((await call(A, 'PUT', '/api/admin/mail', { rev: st.rev, recovery: true })).j?.recovery === true, 'setup: Herstellen per e-mail on');

  await L.join(DIR_L, 'Lars');
  const lars = (await call(L, 'GET', '/api/me')).j.id;
  check((await call(L, 'PUT', '/api/mail/address', { address: 'Lars@Voorbeeld.nl' })).status === 200, 'setup: Lars adds his address');
  const vlink = linkIn(await mailTo('lars@voorbeeld.nl', m => !!linkIn(m, '/m/v/')), '/m/v/');
  const T = await L.newTab();
  check(await open(T, vlink) === 'ask', 'setup: the confirm page');
  await T.ev(`document.querySelector('#mailPage button').click()`);
  check(await T.until(`return document.getElementById('mailPage')?.dataset.state==='verified'`, 8000), 'setup: confirmed');
  await T.closeTab();
  await L.size(1440, 1000);
  await L.go('/ik/account');
  check(await L.until(`return /Bevestigd/.test(document.getElementById('aMail')?.textContent||'')`), 'Lars sees his confirmed address');

  check(await L.until(`return document.getElementById('accountRecoveryGuide')?.textContent.includes('bevestigde e-mailadres')`), 'account offers confirmed email when recovery is enabled');
  // ---------- a new device, signed out ----------
  const R = await newPage(BASE);
  await R.size(1440, 1000);
  await R.go('/ik/account');
  check(await R.until(`return !!document.getElementById('mailRecoverAddr')`, 8000), 'signed out, Account herstellen offers Via e-mail');
  check(await R.ev(`return /30 minuten/.test(document.getElementById('restoreMail').textContent)&&/blijven ingelogd/.test(document.getElementById('restoreMail').textContent)`), 'it says how long the link works and that other devices stay signed in');
  const ask = async addr => {
    await R.ev(`document.getElementById('mailRecoverMsg').textContent='';document.getElementById('mailRecoverAddr').value=${JSON.stringify(addr)};document.getElementById('mailRecoverForm').requestSubmit()`);
    return R.until(`return document.getElementById('mailRecoverMsg').textContent`);
  };
  const before = mails().length;
  const unknown = await ask('niemand@voorbeeld.nl');
  await sleep(1500);
  check(mails().length === before, 'an unknown address gets no mail');
  const known = await ask('LARS@voorbeeld.nl');
  check(!!known && known === unknown && /Als dit adres bij een account hoort/.test(known), 'a known address answers exactly the same', [known, unknown]);
  if (SHOTS) { await R.ev(`document.getElementById('restoreMail').scrollIntoView()`); await R.shot(join(SHOTS, 'mailrecover-form-1440.png')) }
  await R.size(390, 844); await sleep(300);
  check(await R.ev(`return document.documentElement.scrollWidth<=390`), 'the form fits at 390 px');
  if (SHOTS) { await R.ev(`document.getElementById('restoreMail').scrollIntoView()`); await R.shot(join(SHOTS, 'mailrecover-form-390.png')) }

  const rec = await mailTo('lars@voorbeeld.nl', m => !!linkIn(m, '/m/h/'));
  const hlink = linkIn(rec, '/m/h/');
  check(!!hlink && /Lars@Voorbeeld\.nl/.test(rec.to), 'the recovery mail goes to the stored address', rec?.to);
  check(!!rec && !rec.hdr('List-Unsubscribe'), 'a link someone asked for has no unsubscribe header');
  const rProblems = rec ? brandProblems(rec, BASE) : ['no mail'];
  check(rProblems.length === 0, 'the recovery mail is branded: text first, HTML with the inline logo, only this server\'s links', rProblems);
  check(!!rec && rec.html.includes('href="' + hlink + '"') && /Beveiliging/.test(rec.html) && /30 minuten/.test(rec.html) && !/\/m\/u\//.test(rec.html) && !/Kiezen wat je krijgt/.test(rec.html),
    'its button is the sign-in link, in the security tone, without unsubscribe or preferences links');
  const V = await A.newTab();
  for (const width of [390, 600]) {
    const r = await renderMail(V, rec, { width });
    check(!r.overflow && r.buttonVisible && r.button === 'Inloggen' && r.requests === 0, `the recovery mail renders at ${width} px`, r);
    if (SHOTS) await V.shot(join(SHOTS, `mailrecover-html-${width}.png`));
  }
  await V.closeTab();

  // ---------- the link signs this device in ----------
  check(await open(R, hlink) === 'ask', 'the link opens a page with a button');
  if (SHOTS) await R.shot(join(SHOTS, 'mailrecover-link-390.png'));
  await R.ev(`document.querySelector('#mailPage button').click()`);
  const landed = await R.until(`return location.pathname.endsWith('/ik/account')&&document.body.dataset.ready==='1'&&(await fetch('/api/me')).ok`, 10000);
  check(landed, 'the button signs in and lands on Ik → Account', await R.ev(`return location.href+' ready='+document.body.dataset.ready`).catch(e => e.message));
  check((await call(R, 'GET', '/api/me')).j?.id === lars, 'signed in to Lars\'s own account');
  check(await R.until(`return /weer ingelogd via je e-mail/.test(document.body.textContent)`), 'a toast says how, and suggests a passkey or recovery code');
  check(await R.ev(`return !location.search.includes('hersteld')`), 'the URL is cleaned');
  if (SHOTS) await R.shot(join(SHOTS, 'mailrecover-done-390.png'));

  // ---------- the old device ----------
  await L.send('Page.bringToFront', {});
  check(await L.until(`return !!document.querySelector('#secAlerts [data-kind=mail_recovered]')`, 10000), 'the old device stays signed in and shows the notice live');
  check((await call(L, 'GET', '/api/me')).status === 200, 'the old session still works');
  if (SHOTS) await L.shot(join(SHOTS, 'mailrecover-notice-1440.png'));
  const sec = await mailTo('lars@voorbeeld.nl', m => /herstellink uit deze mailbox/.test(m.text));
  check(!!sec, 'a security mail goes to the address');

  // ---------- once only ----------
  const S = await newPage(BASE);
  check(await open(S, hlink) === 'expired', 'the link works once: used, it says so');
  await S.go('/ik/account'); // the link page's CSP allows no fetch: check from the app
  check((await call(S, 'GET', '/api/me')).status !== 200, 'and signs nobody in');
  finish();
} catch (e) { finish(e) }
