// Browser test of signing in without a device (DESIGN §6.3), on a server
// with -public-url http://localhost:PORT (passkeys need a domain, not an IP):
// - passkey through a CDP WebAuthn virtual authenticator (ctap2, internal,
//   resident key, user verification): add, the other device's notice, sign
//   out, sign in with the passkey, remove;
// - username + password: set, sign out, wrong password, sign in, change with
//   re-auth (the session is made stale in the database);
// - Lid terugkoppelen: two lids start it in Leden, the person types the code
//   on a new device, the old device shows "Dit ben ik niet, stoppen" and stops
//   it; a second run completes after a clock skip (due_at moved in the
//   database), and only that band's member moves;
// - a band moves only its own seat (K54): after run 2 the new account's Band
//   page shows "Je andere bands" with "Vraag je plek terug"; the other band's
//   lid approves and after the wait that seat moves too;
// - a second way in (K54): right after joining, one sheet asks for a synced
//   passkey first (then e-mail, then the 12 words); the stolen-phone moment:
//   on a new phone with the synced passkey, a new invite seat, "Ik had al een
//   account" folds the new account into the old one and the seats become one;
// - minimum age 16: a new account needs "Ik ben 16 jaar of ouder", a
//   signed-in join into another band does not ask it again;
// - musicians invite musicians (DESIGN §6.4): Anna (off probation) makes a
//   link in Ik → Uitnodigen on her phone; Femke opens it signed out, signs up
//   with name, instrument, region and the 16+ tick, lands on Vandaag in no
//   band and makes a passkey in K54's second-way sheet; Anna sees her "nog in
//   proeftijd" and one slot taken; Femke cannot invite yet; revoke; a signed-in
//   device opening a musician link changes nothing; Gijs signs up and takes
//   the sheet's other ways (a username and password, then signs in with
//   them; the 12 words; the e-mail row only when mail is on); Anna reports
//   Femke's card, the admin hides it, Anna's invites stand still (the line has
//   no name, a new link is refused) until the admin resumes in Beheer;
// - phone layout of the login card and the notice;
// - fonts: signed out, no request to a Google domain; Inter and Archivo self-hosted.
// usage: node test/e2e/signin.mjs <baseURL> <setupBand1> <directBand1> <directBand1> <setupBand2> <directBand2> <db>   (see run.sh)
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { page as newPage, check, finish, sleep, listeners } from './cdp.mjs';
const [BASE, W1, W1B, W1T, K1, K1T, DB] = process.argv.slice(2);
const page = opts => newPage(BASE, opts);
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const sql = q => execFileSync('sqlite3', [DB, '.timeout 3000', q], { encoding: 'utf8' }).trim();
const route = `return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')`;
const signOut = async p => { await call(p, 'POST', '/api/logout'); await p.go('/liedjes'); await p.until(`return !document.getElementById('loginCard')?.hidden&&!!document.getElementById('loginCode')`) };
const authenticator = async (p, synced = false) => {
  await p.send('WebAuthn.enable', { enableUI: false });
  return (await p.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true,
    ...(synced ? { defaultBackupEligibility: true, defaultBackupState: true } : {}) } })).authenticatorId;
};
const toastHas = (p, t) => p.until(`return [...document.querySelectorAll('.toast,#toast,[role=status]')].some(e=>e.textContent.includes(${JSON.stringify(t)}))`);
const SHOTS = process.env.E2E_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const shot = async (p, name) => { if (SHOTS) await p.shot(`${SHOTS}/signin-${name}.png`) };
const inView = (p, sel) => p.ev(`const e=document.querySelector(${JSON.stringify(sel)});if(!e)return false;const r=e.getBoundingClientRect();return r.width>0&&r.left>=0&&r.right<=innerWidth+1&&r.top>=0&&r.bottom<=innerHeight+1`);

try {
  // ================= fonts: self-hosted, nothing to Google =================
  {
    const F = await page();
    const urls = [];
    const log = m => { if (m.sessionId === F.sessionId && m.method === 'Network.requestWillBeSent') urls.push(m.params.request.url) };
    listeners.add(log);
    await F.send('Network.enable');
    for (const path of ['/liedjes', '/aanvragen']) {
      await F.go(path);
      if (path === '/aanvragen') check(await F.until(`return !!document.querySelector('#vAanvraag.active #aqForm #aqBand')?.offsetWidth&&document.querySelector('#aqH')?.textContent.includes('Nieuwe band beginnen')&&document.querySelector('#aqWrap').textContent.includes('beheerder')&&!document.querySelector('[data-q=direct]')`), 'signed out: starting a band explains approval and shows only the request form');
      await F.ev(`await document.fonts.ready`);
    }
    listeners.delete(log);
    const google = urls.filter(u => /google|gstatic/i.test(new URL(u).hostname));
    check(urls.length > 0 && google.length === 0, 'fonts: signed-out pages make no request to a Google domain', google);
    check(urls.some(u => /\/assets\/inter\.[0-9a-f]{12}\.woff2$/.test(u)), 'fonts: Inter comes from this server, content-hashed', urls.filter(u => u.includes('woff')));
    check(await F.until(`return document.fonts.check('16px Inter')`), "fonts: document.fonts.check('16px Inter')");
    check(await F.until(`const h=document.querySelector('h1,h2,h3');return !!h&&getComputedStyle(h).fontFamily.startsWith('Archivo')&&document.fonts.check('800 22px Archivo')`), 'fonts: headings are set in Archivo (loaded)',
      await F.ev(`const h=document.querySelector('h1,h2,h3');return h&&[h.tagName,getComputedStyle(h).fontFamily,[...document.fonts].map(f=>f.family+':'+f.status)]`));
    await F.closeTab();
  }

  // ================= passkeys =================
  const A = await page();
  const auth = await authenticator(A);
  await A.join(W1, 'Anna');
  const meA = (await call(A, 'GET', '/api/me')).j;
  // Anna's second device (a device code): it must hear about new credentials.
  const A2 = await page();
  const link = (await call(A, 'POST', '/api/devices')).j;
  await A2.go('/liedjes');
  check((await call(A2, 'POST', '/api/join', { token: link.token })).status === 200, 'second device signed in by code');
  await A2.go('/liedjes');

  await A.send('Page.bringToFront');
  await A.go('/ik/account');
  check(await A.until(`return document.getElementById('signinH')?.textContent.includes('Inloggen zonder dit apparaat')`), 'account: "Inloggen zonder dit apparaat" section');
  check(await A.until(`return !!document.querySelector('[data-b=pkAdd]')`), 'account: Passkey toevoegen offered (server has a public URL)');
  check(await A.ev(`const text=accountRecoveryGuide.textContent;return /passkey/.test(text)&&/12 herstelwoorden/.test(text)&&/72 uur/.test(text)&&!/bevestigde e-mailadres/.test(text)`), 'account shows a backup sign-in method and the admin wait without offering unavailable email');
  await A.click('[data-b=pkAdd]');
  check(await A.until(`return document.querySelectorAll('#pkList .grant').length===1`, 9000), 'passkey: added and listed', await A.ev(`return document.getElementById('pkList')?.textContent`));
  check(await A.until(`return /Toegevoegd .*nog niet gebruikt/.test(document.querySelector('#pkList .grant').textContent)`), 'passkey: named, with date and "last used"');
  const creds = await A.send('WebAuthn.getCredentials', { authenticatorId: auth });
  check(creds.credentials.length === 1 && creds.credentials[0].isResidentCredential, 'passkey: a discoverable credential on the authenticator', creds.credentials.length);
  // The other device hears it.
  await A2.send('Page.bringToFront');
  await A2.pull();
  check(await A2.until(`return [...document.querySelectorAll('#secAlerts [data-kind=passkey_added]')].some(e=>e.textContent.includes('Er is een passkey toegevoegd'))`, 9000), 'other device: "Er is een passkey toegevoegd…"',
    await A2.ev(`return document.getElementById('secAlerts')?.textContent`));
  await A2.ev(`document.querySelector('#secAlerts [data-kind=passkey_added] [data-seen]').click()`);
  check(await A2.until(`return !document.querySelector('#secAlerts [data-kind=passkey_added]')`), 'other device: notice dismissed with Gezien');
  // The device that added it does not warn itself.
  await A.send('Page.bringToFront');
  await A.go('/liedjes');
  check(!(await A.ev(`return !!document.querySelector('#secAlerts [data-kind=passkey_added]')`)), 'own device: no notice about its own change');

  // Sign out, sign in with the passkey: the same account, all bands.
  await signOut(A);
  check(await A.until(`return !document.getElementById('loginPasskey')?.hidden`), 'login card: "Inloggen met passkey"');
  // The virtual authenticator may already answer the username field's
  // autofill (conditional mediation); otherwise the button signs in.
  await A.ev(`document.getElementById('loginPasskey')?.click()`);
  check(await A.until(`return location.pathname.endsWith('/liedjes')&&document.body.dataset.ready==='1'&&document.getElementById('loginCard')?.hidden!==false`, 9000), 'passkey: signed in');
  const back = (await call(A, 'GET', '/api/me')).j;
  check(back?.id === meA.id && back.account === meA.account, 'passkey: same account and member', back);
  check((await call(A, 'GET', '/api/account')).j.fresh > 0, 'passkey sign-in makes the session fresh');
  // Remove it (fresh: no re-auth needed), from Ik → Account.
  await A.go('/ik/account');
  await A.until(`return !!document.querySelector('[data-pkrm]')`);
  check(await A.until(`return /laatst gebruikt/.test(document.querySelector('#pkList .grant')?.textContent)`), 'passkey: "laatst gebruikt" after a sign-in');
  await A.click('[data-pkrm]');
  await A.click('[data-pkrm]');
  check(await A.until(`return document.querySelectorAll('#pkList .grant').length===0`), 'passkey: removed');
  check((await call(A, 'GET', '/api/account')).j.passkeys.length === 0, 'passkey: gone on the server');

  // ================= username + password =================
  await A.until(`return !!document.getElementById('pwForm')`);
  check(await A.ev(`return document.getElementById('pwForm').textContent.includes('Er is geen e-mail')`), 'password: says plainly there is no reset');
  await A.type('#pwUser', 'Anna.W'); await A.type('#pwNew', 'eerste wachtwoord');
  await A.ev(`document.getElementById('pwForm').requestSubmit()`);
  check(await A.until(`return document.getElementById('pwForm')?.textContent.includes('Ingesteld als Anna.W')`), 'password: set (shows the username)');
  await A2.send('Page.bringToFront'); await A2.pull();
  check(await A2.until(`return !!document.querySelector('#secAlerts [data-kind=password_set]')`, 9000), 'other device: notice about the new password');
  await A.send('Page.bringToFront');
  await signOut(A);
  await A.ev(`document.getElementById('loginPw').open=true`);
  await A.type('#loginUser', 'anna.w'); await A.type('#loginPass', 'verkeerd wachtwoord');
  await A.ev(`document.getElementById('loginPwForm').requestSubmit()`);
  check(await A.until(`return document.getElementById('loginPwMsg')?.textContent.includes('klopt niet')`), 'password: a wrong one is refused', await A.ev(`return document.getElementById('loginPwMsg')?.textContent`));
  await A.type('#loginPass', 'eerste wachtwoord');
  await A.ev(`document.getElementById('loginPwForm').requestSubmit()`);
  check(await A.until(`return (await fetch('/api/me')).ok`, 8000), 'password: signed in (any case in the username)');
  check((await call(A, 'GET', '/api/me')).j?.id === meA.id, 'password: same member');
  // Change it with re-auth: the session is no longer fresh.
  sql(`UPDATE sessions SET auth_at = unixepoch() - 3600`);
  await A.go('/ik/account');
  await A.until(`return !!document.getElementById('pwForm')`);
  await A.type('#pwNew', 'tweede wachtwoord');
  await A.ev(`document.getElementById('pwForm').requestSubmit()`);
  check(await A.until(`return !!document.querySelector('#reauthDlg[open]')`), 're-auth: asks to confirm it is you');
  await A.ev(`document.querySelector('#reauthDlg input[name=pw]').value='fout fout fout';document.querySelector('#reauthDlg form').requestSubmit()`);
  check(await A.until(`return document.querySelector('#reauthDlg [data-r=msg]')?.textContent.includes('klopt niet')`), 're-auth: a wrong password is refused');
  await A.ev(`document.querySelector('#reauthDlg input[name=pw]').value='eerste wachtwoord';document.querySelector('#reauthDlg form').requestSubmit()`);
  check(await A.until(`return !document.getElementById('reauthDlg')&&/Ingesteld als Anna\\.W sinds/.test(document.getElementById('pwForm')?.textContent)`), 're-auth: confirmed, the change goes through', await A.ev(`return document.getElementById('aSignin')?.textContent.slice(0,300)`));
  check((await call(A, 'GET', '/api/me')).status === 200, 're-auth: a wrong try does not sign the page out');
  const X = await page();
  await X.go('/liedjes');
  check((await call(X, 'POST', '/api/login', { username: 'anna.w', password: 'eerste wachtwoord' })).status === 401, 'password: the old one no longer works');
  check((await call(X, 'POST', '/api/login', { username: 'ANNA.W', password: 'tweede wachtwoord' })).status === 200, 'password: the new one works');

  // ================= Lid terugkoppelen =================
  const B = await page(), T = await page(), P = await page();
  // Minimum age 16 (U12): without the tick no account is made.
  await B.go(W1B.replace(BASE, ''));
  await B.until(`return !document.getElementById('inbName').hidden`);
  check(await B.ev(`return !document.getElementById('inbAge').hidden&&!document.getElementById('inbAgeBox').checked`), 'invitation: "Ik ben 16 jaar of ouder" shown, not ticked');
  check(await B.ev(`return document.getElementById('inbAgeLink')?.getAttribute('href')==='/afspraken'`), 'invitation: the tick links to Onze afspraken');
  await B.type('#inbName', 'Bas'); await B.click('#inbA .pri');
  check(await toastHas(B, 'Vink aan dat je 16 jaar of ouder bent') && !(await B.ev(`return (await fetch('/api/me')).ok`)), 'invitation: no account without the tick');
  await B.age16(); await B.click('#inbA .pri');
  check(await B.until(`return (await fetch('/api/me')).ok`), 'invitation: ticked, joined');
  check(sql(`SELECT a.age16_at IS NOT NULL FROM accounts a JOIN members m ON m.account_id = a.id WHERE m.display_name = 'Bas'`) === '1', 'invitation: the declaration is kept with its date');
  await T.join(W1T, 'Tessa');
  await P.join(K1, 'Piet');
  // Tessa is also in Koperkapel (joined while signed in: the same account).
  await T.go(K1T.replace(BASE, ''));
  await T.until(`return !document.getElementById('inbName').hidden||document.getElementById('inbName').value`);
  await T.type('#inbName', 'Tessa (gitaar)');
  check(await T.ev(`return document.getElementById('inbAge').hidden`), 'signed in: joining another band asks no new tick');
  await T.click('#inbA .pri');
  await T.until(`return location.pathname.startsWith('/b/koperkapel/')`, 8000);
  const slug1 = meA.workspace.slug;
  const tId = (await call(T, 'GET', `/api/b/${slug1}/me`)).j.id;
  const tAccount = (await call(T, 'GET', '/api/me')).j.account;
  check((await call(T, 'GET', '/api/me')).j.bands.length === 2, 'Tessa is in two bands');

  const startAndApprove = async () => {
    await A.send('Page.bringToFront');
    await A.go(`/b/${slug1}/band/leden`);
    await A.until(`return !!document.querySelector('#bLeden [data-mid="${tId}"]')`);
    await A.ev(`const e=document.querySelector('#bLeden li[data-mid="${tId}"]');const r=e.getBoundingClientRect();e.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+20,clientY:r.top+10}))`);
    const item = await A.until(`return [...document.querySelectorAll('.ctx button')].find(b=>b.textContent.includes('Lid terugkoppelen'))?.textContent`);
    check(!!item, 'Leden: the member menu has "Lid terugkoppelen"', item);
    await A.ev(`[...document.querySelectorAll('.ctx button')].find(b=>b.textContent.includes('Lid terugkoppelen')).click()`);
    check(await A.until(`return document.querySelector('dialog.dlg')?.textContent.includes('Er gaat alleen de plek in')`), 'start: the dialog says only this band moves');
    await A.ev(`document.querySelector('dialog.dlg form').requestSubmit()`);
    check(await A.until(`return document.querySelector('#reclaims [data-state=approving]')?.textContent.includes('Wacht op een tweede lid')`), 'start: waits for a second lid');
    await B.send('Page.bringToFront');
    await B.go(`/b/${slug1}/band/leden`);
    await B.until(`return !!document.querySelector('#reclaims [data-rcok]')`);
    await B.click('#reclaims [data-rcok]');
    const code = await B.until(`return document.querySelector('#reclaims [data-code]')?.textContent`);
    check(/^[2-9A-Z]{4}-[2-9A-Z]{4}-[2-9A-Z]{4}$/.test(code || ''), 'approve: the second lid gets the code', code);
    return code;
  };
  const redeemOn = async (N, code) => {
    await N.send('Page.bringToFront');
    await N.go('/liedjes');
    await N.until(`return !!document.getElementById('loginCode')`);
    await N.type('#loginCode', code.toLowerCase());
    await N.ev(`document.getElementById('loginForm').requestSubmit()`);
    check(await N.until(`return document.getElementById('reclaimWait')?.textContent.includes('72 uur')`), 'new device: the code starts the 72-hour wait');
    check(await N.until(`const d=document.querySelector('#reclaimDue');return d?.querySelectorAll('svg.waitBars rect').length===3 &&
      d.querySelector('.st-now') && d.querySelector('time')?.textContent.includes(':') && d.textContent.includes('Nog 3 dagen') &&
      d.scrollWidth<=d.clientWidth+1`), 'return code: three days, a playhead and the exact local due time fit the dialog');
    check(await N.ev(`const t=document.getElementById('reclaimWait').textContent;return t.includes('alleen je lidmaatschap van')&&t.includes('Niet:')&&t.includes('passkeys en wachtwoord')`), 'new device: the scope is shown plainly');
  };

  // ---- run 1: stopped from the old device ----
  let code = await startAndApprove();
  const N1 = await page();
  await redeemOn(N1, code);
  await T.send('Page.bringToFront');
  await T.go('/liedjes');
  check(await T.until(`return !!document.querySelector('#secAlerts [data-kind=reclaim_target] [data-stop]')`, 9000), 'old device: the notice with a stop button',
    await T.ev(`return document.getElementById('secAlerts')?.textContent`));
  check(await T.ev(`const t=document.querySelector('#secAlerts [data-kind=reclaim_target]').textContent;return t.includes('Dit ben ik niet, stoppen')&&t.includes('je andere bands')`), 'old device: "Dit ben ik niet, stoppen" and the scope');
  await P.send('Page.bringToFront'); await P.go('/liedjes');
  check(await P.until(`return document.querySelector('#secAlerts [data-kind=reclaim_peer]')?.textContent.includes('Tessa (gitaar)')`, 9000), 'the other band\'s lid is told too (with their own name for her)');
  await T.send('Page.bringToFront');
  await T.click('#secAlerts [data-kind=reclaim_target] [data-stop]');
  check(await toastHas(T, 'Gestopt'), 'old device: stopped');
  check(sql(`SELECT state || '/' || ended_how FROM reclaims ORDER BY id LIMIT 1`) === 'cancelled/old_account', 'stopped: recorded as the old account\'s');
  await N1.send('Page.bringToFront'); await N1.pull();
  check(await N1.until(`return document.getElementById('loginMsg')?.textContent.includes('gestopt')`, 9000), 'new device: told it was stopped, no access', await N1.ev(`return [document.getElementById('loginCard')?.textContent.slice(0,300), document.hidden]`));
  check((await call(N1, 'GET', '/api/me')).status === 401, 'new device: not signed in');

  // ---- run 2: nobody stops it; after the wait only that band moves ----
  code = await startAndApprove();
  const N2 = await page();
  await redeemOn(N2, code);
  sql(`UPDATE reclaims SET due_at = unixepoch() - 1 WHERE state = 'waiting'`); // the clock skip
  await N2.pull();
  // The claim cookie arrives before signedIn() redirects. Read the session
  // on the newly booted band page, across any CDP context change.
  const n2 = await N2.until(`
    if (document.body?.dataset.ready !== '1' || !document.body.dataset.tier || document.getElementById('reclaimWait')) return null;
    const r = await fetch('/api/me');
    return r.ok ? await r.json() : null`, 15000);
  check(!!n2, 'after the wait: the new device is signed in');
  check(n2?.id === tId && n2.name === 'Tessa' && n2.bands.length === 1 && n2.account !== tAccount, 'after the wait: the same member, a new account, one band', n2);
  check((await call(T, 'GET', `/api/b/${slug1}/me`)).status === 404, 'old account: lost Wolven');
  check((await call(T, 'GET', `/api/b/koperkapel/me`)).status === 200, 'old account: keeps Koperkapel');
  check((await call(N2, 'GET', '/api/account')).j.first === true, 'new account: no credentials came along');
  // The audit trail in Leden.
  await A.send('Page.bringToFront');
  await A.go(`/b/${slug1}/band/leden`);
  await A.until(`return !!document.querySelector('#reclaims .rclog')`);
  await A.ev(`document.querySelector('#reclaims .rclog').open=true`);
  const log = await A.ev(`return [...document.querySelectorAll('#reclaims .rclog .reclaim')].map(e=>e.textContent.replace(/\\s+/g,' '))`);
  check(log.length === 2 && log.some(t => t.includes('Overgezet') && t.includes('Gestart door Anna') && t.includes('Bas')) && log.some(t => t.includes('Gestopt') && t.includes('het oude account')), 'Leden: the audit trail (who, approvals, outcome)', log);

  // ================= K54: a band moves only its own seat; the other band is asked =================
  await N2.send('Page.bringToFront');
  await N2.go(`/b/${slug1}/band`);
  check(await N2.until(`return document.querySelector('#otherSeats [data-seat] [data-askseat]')?.closest('[data-seat]').textContent.includes('Koperkapel')`, 9000), 'new account: Band shows "Je andere bands" with Koperkapel and "Vraag je plek terug"',
    await N2.ev(`return document.getElementById('otherSeats')?.outerHTML.slice(0,400)`));
  check(await N2.ev(`return document.getElementById('otherSeats').textContent.includes('elke band beslist zelf')`), 'Je andere bands: each band decides, the account itself never moves with a band');
  await N2.click('#otherSeats [data-askseat]');
  await N2.until(`return !!document.querySelector('dialog[open] .pri')`);
  await N2.click('dialog[open] .pri');
  check(await toastHas(N2, 'De leden van Koperkapel krijgen een melding'), 'asked: the lids of Koperkapel are told');
  check(sql(`SELECT state || '/' || (asked_at IS NOT NULL) FROM reclaims ORDER BY id DESC LIMIT 1`) === 'approving/1', 'asked: an approving reclaim that the person asked');
  await P.send('Page.bringToFront');
  await P.go('/b/koperkapel/liedjes');
  check(await P.until(`return document.querySelector('#secAlerts [data-kind=reclaim_ask]')?.textContent.includes('vraagt de plek in')`, 9000), "Koperkapel's lid: the notice says Tessa asks her seat back herself",
    await P.ev(`return document.getElementById('secAlerts')?.textContent.slice(0,300)`));
  await P.go('/b/koperkapel/band/leden');
  check(await P.until(`return document.querySelector('#reclaims [data-state=approving]')?.textContent.includes('Gevraagd door')`), 'Leden: "Gevraagd door … zelf"');
  await P.click('#reclaims [data-rcok]');
  check(await P.until(`return document.querySelector('#reclaims [data-state=waiting]')`, 9000) && sql(`SELECT state FROM reclaims ORDER BY id DESC LIMIT 1`) === 'waiting', 'approved: the 72-hour wait starts without a code');
  sql(`UPDATE reclaims SET due_at = unixepoch() - 1 WHERE state = 'waiting'`);
  await call(N2, 'GET', '/api/reclaim/others');
  check((await call(N2, 'GET', '/api/b/koperkapel/me')).status === 200, 'after the wait: the Koperkapel seat is on the new account too');
  const tKk = (await call(T, 'GET', '/api/b/koperkapel/me')).j;
  check(tKk?.workspace?.slug !== 'koperkapel' && sql(`SELECT count(*) FROM accounts WHERE id = ${tAccount} AND deleted_at IS NULL`) === '1' && sql(`SELECT count(*) FROM members WHERE account_id = ${tAccount}`) === '0', 'old account: still exists, now without bands (never taken over by a band)', tKk);

  // ================= A2 M28 (K54 revised): Meedoen makes the passkey; who skips is asked after the first answer =================
  // Leader 25 Dec, "Bij Meedoen zelf": one Face ID or fingerprint prompt inside the Meedoen tap; "Zonder passkey"
  // as a link; the second-way sheet only for whoever skipped, after their first answer; the twelve words open in place.
  const joinVia = async (p, name, how = 'key') => {
    const inv = (await call(A, 'POST', '/api/invites', { for: name })).j; // a personal link: in at once
    await p.go(inv.path);
    await p.until(`return !!document.querySelector('#inbA .pri')`, 15000);
    await p.age16();
    if (how === 'skip') await p.click('#inbNoKey'); else await p.click('#inbA .pri');
    await p.until(`return document.body.dataset.ready==='1'&&!/^\\/i\\//.test(location.pathname)`, 15000);
  };
  const K = await page({ secondWay: true });
  await K.size(390, 844);
  const kAuth = await authenticator(K, true);
  {
    const inv = (await call(A, 'POST', '/api/invites', { for: 'Kees' })).j;
    await K.go(inv.path);
    await K.until(`return !!document.querySelector('#inbA .pri')`, 15000);
    check(await K.ev(`const p=document.querySelector('#inbA .pri'),n=document.getElementById('inbNoKey');return p?.textContent==='Meedoen'&&n?.textContent==='Zonder passkey'&&n.getBoundingClientRect().height>=44`),
      'invite 390: Meedoen, and "Zonder passkey" as a link beside it (44 px)', await K.ev(`return [...document.querySelectorAll('#inbA button')].map(b=>b.textContent+':'+Math.round(b.getBoundingClientRect().height))`));
    await shot(K, 'm28-invite-390');
    await K.age16();
    await K.click('#inbA .pri'); // one tap: the join and the passkey prompt (the virtual authenticator answers it)
    await K.until(`return document.body.dataset.ready==='1'&&!/^\\/i\\//.test(location.pathname)`, 15000);
  }
  const kSw = (await call(K, 'GET', '/api/account')).j;
  check(kSw.passkeys?.length === 1 && kSw.second_way?.ok === true && kSw.second_way.synced === true, 'Meedoen: the same tap made a synced passkey, which counts as a way in without this phone', kSw);
  await sleep(2500);
  check(await K.ev(`return !document.getElementById('secondWay')`), 'Meedoen with a passkey: no second-way sheet on Vandaag');
  await shot(K, 'm28-vandaag-keyed-390');
  const kOld = (await call(K, 'GET', '/api/me')).j;

  // Mira skips the passkey: Vandaag at once, no sheet; her first answer brings it, with the twelve words in place.
  const wolvenDay = new Date(Date.now() + 4 * 864e5).toISOString().slice(0, 10);
  await call(A, 'POST', '/api/planner/events', { day: wolvenDay, part: 'avond', kind: 'repetitie', state: 'bevestigd', start: '19:30', place: 'Oefenruimte Zuid' });
  const Mi = await page({ secondWay: true });
  await Mi.size(390, 844);
  const mAuth = await authenticator(Mi, true);
  await joinVia(Mi, 'Mira', 'skip');
  check((await call(Mi, 'GET', '/api/account')).j.passkeys?.length === 0, 'Zonder passkey: joined, no passkey made');
  await sleep(2500);
  check(await Mi.ev(`return !document.getElementById('secondWay')&&/^\\/b\\/[^/]+\\/?$|vandaag/.test(location.pathname)`), 'Zonder passkey: Vandaag, and no sheet before the first answer', await Mi.ev(`return location.pathname`));
  await Mi.go(`/b/${slug1}/vandaag`);
  await Mi.until(`return !!document.querySelector('#tKom')`, 12000);
  await Mi.click('#tKom');
  await Mi.until(`return !!document.querySelector('#inspB .plkom [data-ans=kan]')`, 9000);
  await Mi.click('#inspB .plkom [data-ans=kan]');
  check(await Mi.until(`return document.getElementById('secondWay')?.open`, 9000), 'after the first answer (Kan): the sheet asks "Kom je er ook in als je telefoon kwijt is?"');
  check(await Mi.ev(`const d=document.getElementById('secondWay'),w=[...d.querySelectorAll('.swway')].map(e=>e.id);return w[0]==='swPasskey'&&d.querySelector('.swway.first')?.id==='swPasskey'&&w.at(-1)==='swPhrase'&&!!d.querySelector('[data-sw=return]')`),
    'sheet: the synced passkey first, then e-mail (when the server sends mail), then the 12 words; and "Ik had al een account"', await Mi.ev(`return [...document.querySelectorAll('#secondWay .swway')].map(e=>e.id)`));
  check(await inView(Mi, '#secondWay [data-sw=passkey]') && await Mi.ev(`return document.documentElement.scrollWidth<=innerWidth+1`), 'phone 390: the passkey button is on screen, nothing sideways');
  await Mi.click('#secondWay [data-sw=phrase]');
  check(await Mi.until(`return document.querySelectorAll('#secondWay [data-sw=words] span').length===12&&location.pathname.indexOf('/ik')<0`, 9000), 'Herstelcode maken: the twelve words open in the sheet, the page stays where it was', await Mi.ev(`return location.pathname`));
  await shot(Mi, 'm28-words-in-place-390');
  await Mi.click('#secondWay [data-sw=activate]');
  check(await Mi.until(`return !!document.querySelector('#secondWay [data-sw=phrase-ok]')`, 9000) && (await call(Mi, 'GET', '/api/account')).j.recovery === true, 'Ik heb ze opgeschreven: the words count, said in the sheet');
  await Mi.click('#secondWay [data-sw=passkey]');
  check(await Mi.until(`return document.querySelector('#secondWay [data-sw=msg]')?.textContent.includes('mee naar je nieuwe telefoon')`, 9000), 'sheet: a synced passkey is made and named so',
    await Mi.ev(`return document.querySelector('#secondWay [data-sw=msg]')?.textContent`));
  await Mi.click('#secondWay [data-sw=later]');
  await Mi.click('#inspB .plkom [data-ans=kan]'); // a second answer: asked once, not again
  await sleep(2000);
  check(await Mi.ev(`return !document.getElementById('secondWay')`), 'the sheet comes once, after the first answer only');
  await Mi.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId: mAuth });

  // Kees's phone is stolen the night before a gig. The new phone has his synced passkey (copied the
  // way the platform syncs it); he joins again with a new invite and folds this account into the old.
  const K2 = await page({ secondWay: true });
  await K2.size(390, 844);
  const k2Auth = await authenticator(K2, true);
  for (const c of (await K.send('WebAuthn.getCredentials', { authenticatorId: kAuth })).credentials) await K2.send('WebAuthn.addCredential', { authenticatorId: k2Auth, credential: c });
  await joinVia(K2, 'Kees nieuw', 'skip');
  const kNew = (await call(K2, 'GET', '/api/me')).j;
  check(kNew.account !== kOld.account, 'new phone: the invite made a second account');
  await K2.go(`/b/${slug1}/vandaag`);
  await K2.until(`return !!document.querySelector('#tKom')`, 12000);
  await K2.click('#tKom');
  await K2.until(`return !!document.querySelector('#inspB .plkom [data-ans=kan]')`, 9000);
  await K2.click('#inspB .plkom [data-ans=kan]');
  await K2.until(`return document.getElementById('secondWay')?.open`, 12000);
  await K2.click('#secondWay [data-sw=return]');
  check(await K2.until(`return document.getElementById('returnDlg')?.open&&!!document.querySelector('#returnDlg [data-rt=passkey]')`), '"Ik had al een account": the old account\'s passkey first');
  await K2.click('#returnDlg [data-rt=passkey]');
  const k2 = await K2.until(`if(document.body?.dataset.ready!=='1'||document.getElementById('returnDlg'))return null;const r=await fetch('/api/me');const j=r.ok?await r.json():null;return j&&j.account===${kOld.account}?j:null`, 15000);
  check(!!k2, 'after the passkey: the new phone is in the old account', await call(K2, 'GET', '/api/me'));
  const ws1 = sql(`SELECT id FROM workspaces WHERE slug = '${slug1}'`);
  check(sql(`SELECT count(*) FROM members WHERE workspace_id = ${ws1} AND account_id = ${kOld.account}`) === '1' && sql(`SELECT count(*) FROM members WHERE account_id = ${kNew.account}`) === '0', 'the two seats in Wolven became one, on the old account');
  check(sql(`SELECT count(*) FROM admin_log WHERE action = 'account_returned'`) !== '0', 'the fold is in the audit log', sql(`SELECT group_concat(DISTINCT action) FROM admin_log`));
  await K.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId: kAuth });
  await K2.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId: k2Auth });
  // ================= musicians invite musicians =================
  {
    sql(`UPDATE accounts SET probation_off = unixepoch() WHERE id = ${meA.account}`);
    await A.send('Page.bringToFront');
    await A.size(390, 844);
    await A.go('/ik/uitnodigen');
    check(await A.until(`return document.querySelector('#ikInvite h2')?.textContent.includes('Uitnodigen')&&!!document.querySelector('#ivNew button')`, 9000), 'Ik → Uitnodigen: the pane and its button on a phone',
      await A.ev(`return document.getElementById('ikInvite')?.textContent.slice(0,300)`));
    check(await A.ev(`return document.querySelector('#ikInvite').textContent.includes('Het geeft geen toegang tot je band')&&document.querySelector('#ikInvite .ivslots').textContent.includes('3 van 3 vrij')`), 'Uitnodigen: no band access said, 3 of 3 free');
    await A.type('#ivNote', 'voor Femke, gitaar');
    await A.ev(`document.querySelector('#ivNew button').click()`);
    const url = await A.until(`return document.querySelector('#ivMade input')?.value`, 9000);
    check(/\/i\/[a-z]+-\d\d-[a-z]+-\d\d-[a-z]+-\d\d$/.test(url || ''), 'Uitnodigen: a link without a band in it', url);
    check(await A.ev(`return document.querySelector('#ivOpen').textContent.includes('voor Femke, gitaar')&&document.querySelector('#ikInvite .ivslots').textContent.includes('2 van 3 vrij')`), 'Uitnodigen: the open link with its note; 2 of 3 free');
    // Femke, signed out on her phone, from WhatsApp.
    const F = await page();
    const fAuth = await authenticator(F);
    await F.size(390, 844);
    await F.go(new URL(url).pathname);
    check(await F.until(`return !!document.getElementById('mjName')&&document.getElementById('inbT').textContent.includes('Anna nodigt je uit op Akkoord')`, 9000), 'invite page: who invites, a name field', await F.ev(`return document.getElementById('inbT')?.textContent.slice(0,200)`));
    await F.type('#mjName', 'Femke');
    await F.ev(`document.getElementById('mjInst').value='gitaar';const r=document.getElementById('mjRegion');r.value=[...r.options].find(o=>o.value==='utrecht')?'utrecht':''`);
    await F.ev(`document.querySelector('#inbA .pri').click()`); // without the 16+ tick: refused in the page
    check(await toastHas(F, '16 jaar of ouder'), 'invite page: the 16+ tick is needed');
    await F.age16();
    await F.ev(`document.querySelector('#inbA .pri').click()`);
    check(await F.until(`return !!document.querySelector('#secondWay[open]')&&document.body.dataset.ready==='1'`, 15000), 'signed up: K54\'s "Kom je er ook in als je telefoon kwijt is?" opens', await F.ev(`return location.pathname`));
    check(await F.ev(`return document.querySelector('#vToday.active')!==null`), 'signed up: lands on Vandaag', await F.ev(`return [location.pathname,[...document.querySelectorAll('.view.active')].map(v=>v.id)]`));
    const fme = (await call(F, 'GET', '/api/me')).j;
    check(fme?.tier === 'geen' && fme.home === true && (fme.bands ?? []).length === 0 && fme.name === 'Femke', 'signed up: no band, let in (home), her name', fme);
    check((await call(F, 'GET', `/api/b/${slug1}/songs`)).status >= 400, 'signed up: no access to Anna\'s band');
    await F.ev(`document.querySelector('#secondWay [data-sw=passkey]').click()`);
    check(await F.until(`return document.querySelector('#secondWay [data-sw=msg]')?.textContent.includes('Passkey gemaakt')`, 9000), 'the second-way sheet: a passkey made in one tap');
    check(((await call(F, 'GET', '/api/account')).j?.passkeys ?? []).length === 1, 'the second-way sheet: the account has the passkey');
    const card = (await call(F, 'GET', '/api/me/muzikantkaart')).j?.card;
    check(card && !card.on && card.instruments?.[0] === 'gitaar' && card.name === 'Femke', 'her Muzikantkaart: instrument and region, still off', card);
    await F.ev(`document.querySelector('#secondWay [data-sw=later]').click()`);
    // Femke on probation: no button, from when; who invited her.
    await F.go('/ik/uitnodigen');
    check(await F.until(`const t=document.getElementById('ikInvite')?.textContent||'';return t.includes('Uitnodigen kan vanaf')&&t.includes('binnengekomen via Anna')&&!document.querySelector('#ivNew')`, 9000), 'Femke: on probation, invites later; came in via Anna',
      await F.ev(`return document.getElementById('ikInvite')?.textContent.slice(0,400)`));
    // Anna sees Femke on probation and the slot still taken.
    await A.go('/ik/uitnodigen');
    check(await A.until(`const t=document.getElementById('ikInvite')?.textContent||'';return t.includes('Femke')&&t.includes('nog in proeftijd')&&document.querySelector('#ikInvite .ivslots').textContent.includes('2 van 3 vrij')`, 9000), 'Anna: Femke nog in proeftijd, her slot stays taken',
      await A.ev(`return document.getElementById('ikInvite')?.textContent.slice(0,500)`));
    // A second link, revoked: the slot is free again.
    await A.ev(`document.querySelector('#ivNew button').click()`);
    const url2 = await A.until(`const v=document.querySelector('#ivMade input')?.value;return v&&v!==${JSON.stringify(url)}&&v`, 9000);
    await A.ev(`const b=document.querySelector('#ivOpen [data-iv=revoke]');b.click();b.click()`);
    check(await A.until(`return !document.querySelector('#ivOpen [data-iv=revoke]')&&document.querySelector('#ikInvite .ivslots').textContent.includes('2 van 3 vrij')`, 9000), 'Uitnodigen: revoked, the slot is free again');
    check((await call(F, 'GET', '/api/invites/' + new URL(url2).pathname.slice(3))).status === 404, 'a revoked link admits nobody');
    // A signed-in device opening a musician link: nothing changes.
    await A.ev(`document.querySelector('#ivNew button').click()`);
    const url3 = await A.until(`const v=document.querySelector('#ivMade input')?.value;return v&&v!==${JSON.stringify(url2)}&&v`, 9000);
    await F.go(new URL(url3).pathname);
    check(await F.until(`return document.getElementById('inbT')?.textContent.includes('Je hebt al een account')&&!document.getElementById('mjName')`, 9000), 'signed in: a musician link changes nothing');

    // Gijs signs up with that link and takes the other ways in the second-way sheet:
    // a username and password, the 12 words, and the e-mail row only when the server sends mail.
    const G = await page();
    await G.size(390, 844);
    await G.go(new URL(url3).pathname);
    await G.until(`return !!document.getElementById('mjName')`, 9000);
    await G.type('#mjName', 'Gijs');
    await G.age16();
    await G.ev(`document.querySelector('#inbA .pri').click()`);
    check(await G.until(`return !!document.querySelector('#secondWay[open]')&&document.body.dataset.ready==='1'`, 15000), 'Gijs: signed up, the second-way sheet opens');
    const mailOn = !!(await call(G, 'GET', '/api/mail')).j?.available;
    check(await G.ev(`return !!document.getElementById('swMail')`) === mailOn, `second-way sheet: the e-mail row ${mailOn ? 'is there (mail is on)' : 'is absent (no mail on this server)'}`);
    if (mailOn) {
      await G.type('#swAddress', 'gijs@example.org');
      await G.ev(`document.querySelector('#secondWay [data-sw=mail]').click()`);
      check(await G.until(`return document.querySelector('#secondWay [data-sw=msg]')?.textContent.includes('We stuurden een link')`, 9000), 'second-way sheet: Link sturen');
    }
    // A username and password (Ik → Account; a fresh account may set its first one at once).
    check((await call(G, 'PUT', '/api/account/password', { username: 'gijs.gitaar', password: 'gijs zijn wachtwoord' })).status < 300, 'Gijs: a username and password set');
    check((await call(G, 'GET', '/api/account')).j?.username === 'gijs.gitaar', 'the account has the username');
    // M28: Herstelcode maken shows the twelve words in the sheet itself.
    await G.ev(`document.querySelector('#secondWay [data-sw=phrase]').click()`);
    const words = await G.until(`const w=document.querySelectorAll('#secondWay [data-sw=words] span');return w.length===12&&w.length`, 9000);
    check(words === 12, 'second-way sheet → Herstelcode maken: 12 words shown', words);
    await G.ev(`document.querySelector('#secondWay [data-sw=activate]').click()`);
    check(await G.until(`return (await (await fetch('/api/account')).json()).recovery===true`, 9000), 'the 12 words confirmed: the recovery phrase is active');
    // Sign out, sign in again with the username and password.
    const gAcct = (await call(G, 'GET', '/api/me')).j.account;
    await signOut(G);
    await G.ev(`document.getElementById('loginPw').open=true`);
    await G.type('#loginUser', 'gijs.gitaar'); await G.type('#loginPass', 'gijs zijn wachtwoord');
    await G.ev(`document.getElementById('loginPwForm').requestSubmit()`);
    check(await G.until(`const r=await fetch('/api/me');return r.ok&&(await r.json()).account===${gAcct}`, 9000), 'Gijs: signed in again with the username and password');

    // A moderation action against Femke pauses Anna's invites: Anna reports Femke's card, the admin hides it.
    const fCard = (await call(F, 'GET', '/api/me/muzikantkaart')).j.card;
    check((await call(F, 'PUT', '/api/me/muzikantkaart', { ...fCard, on: true })).status === 200, 'Femke switches her card on');
    const fAcct = (await call(F, 'GET', '/api/me')).j.account;
    const cardId = +sql(`SELECT id FROM musician_cards WHERE account_id = ${fAcct} AND shown = 1`);
    check((await call(A, 'POST', '/api/reports', { kind: 'card', id: cardId, category: 'spam' })).status === 201, 'Anna reports the card', cardId);
    // Bas, in Anna's band, is this server's admin and has just confirmed it is him.
    const bAcct = (await call(B, 'GET', '/api/me')).j.account;
    sql(`UPDATE accounts SET admin_at = unixepoch() WHERE id = ${bAcct}; UPDATE sessions SET auth_at = unixepoch() WHERE account_id = ${bAcct}`);
    await B.send('Page.bringToFront');
    await B.size(1440, 900);
    await B.go('/beheer');
    await B.until(`return !!document.querySelector('#admWrap [data-tab=moderatie]')`, 9000);
    await B.ev(`document.querySelector('#admWrap [data-tab=moderatie]').click()`);
    const femkeCard = `[...document.querySelectorAll('#admReports [data-report-card]')].find(c=>c.textContent.includes('Femke'))`;
    await B.until(`return !!${femkeCard}?.querySelector('[data-act=hide]')`, 9000);
    await B.ev(`${femkeCard}.querySelector('[data-act=hide]').click()`);
    check(await B.until(`return !!document.getElementById('admReports')&&!${femkeCard}?.querySelector('[data-act=hide]')`, 9000), 'beheer: the admin hides the card');
    await A.go('/ik/uitnodigen');
    const why = await A.until(`return document.querySelector('#ikInvite [data-iv=why]')?.textContent`, 9000);
    check(/staan stil tot de beheerder/.test(why || '') && !/Femke/.test(why) && !(await A.ev(`return !!document.getElementById('ivNew')`)), 'Anna: Ik → Uitnodigen shows the pause line, no name, no button', why);
    const refused = await call(A, 'POST', '/api/me/uitnodigingen', { note: 'nog een' });
    check(refused.status === 403 && refused.j?.invites_paused, 'Anna: making a link is refused while paused', refused);
    check(await A.until(`const j=await (await fetch('/api/account/alerts')).json();return (Array.isArray(j)?j:j.alerts||[]).some(a=>a.kind==='invites_paused'&&!a.detail)`, 9000), 'Anna: the notice, without the name');
    // The admin resumes in Beheer → Accounts.
    sql(`UPDATE sessions SET auth_at = unixepoch() WHERE account_id = ${bAcct}`);
    await B.go('/beheer');
    await B.until(`return !!document.querySelector('#admWrap [data-tab=mensen]')`, 9000);
    await B.ev(`document.querySelector('#admWrap [data-tab=mensen]').click()`);
    await B.until(`return !!document.getElementById('admAcctQ')`, 9000);
    await B.type('#admAcctQ [name=q]', 'Anna');
    await B.ev(`document.getElementById('admAcctQ').requestSubmit()`);
    check(await B.until(`return !!document.querySelector('#admAccts [data-resume]')&&!!document.querySelector('#admAccts [data-invpaused]')`, 9000), 'beheer: Anna shows "uitnodigingen staan stil" and Uitnodigingen hervatten',
      await B.ev(`return document.getElementById('admAccts')?.textContent.slice(0,400)`));
    // The accounts list may still redraw once (Terugzetcodes load beside it, K54): click the button that is there now.
    await B.until(`const b=document.querySelector('#admAccts [data-resume]');if(b)b.click();return !!b`, 9000);
    check(await B.until(`return !document.querySelector('#admAccts [data-resume]')`, 9000), 'beheer: resumed');
    await A.go('/ik/uitnodigen');
    check(await A.until(`return !!document.querySelector('#ivNew button')&&!document.querySelector('#ikInvite [data-iv=why]')`, 9000), 'Anna: can invite again after the admin resumed');
    sql(`UPDATE accounts SET admin_at = NULL WHERE id = ${bAcct}`);
    await G.closeTab();
    await F.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId: fAuth });
    await A.size(1440, 900);
  }

  // ================= A2 M47: the invite card leads; the sign-in card goes by what a returning member has =================
  {
    const dk = async (p, name) => { await shot(p, name); await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] }); await sleep(300); await shot(p, name + '-dark'); await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] }) };
    const inv = (await call(A, "POST", "/api/invites", { tier: "lid" })).j;
    const V = await page();
    for (const [w, h] of [[390, 844], [1440, 900]]) {
      await V.size(w, h);
      await V.go(inv.path);
      await V.until(`return !!document.querySelector('#inbox[data-card] #inbA .pri')`, 15000);
      const card = await V.ev(`const q=s=>document.querySelector(s),y=s=>q(s)?.getBoundingClientRect().top??-1,mid=document.elementFromPoint(innerWidth/2,innerHeight/2);
        return {head:q('#inbHead')?.textContent||'',what:q('#inbTierWhat')?.textContent||'',order:y('#inbHead')<y('#inbName')&&y('#inbName')<y('#inbA .pri')&&y('#inbA .pri')<y('#inbLogin'),
          lang:!!q('#inbFoot #inbLang'),cover:!!mid?.closest('#inbox'),over:document.documentElement.scrollWidth>innerWidth+1}`);
      check(/^Anna nodigt je uit voor .+ als lid\.$/.test(card.head) && /Als lid zie je alles/.test(card.what) && card.order && card.lang && card.cover && !card.over,
        `invite ${w}: a card over a plain backdrop: Anna by first name, the band, the tier and what it means, name, Meedoen; "Al een account? Log in" and the language below`, card);
      await dk(V, `m47-invite-${w}`);
    }
    // The compact language picker switches the invitation itself (a reload), and back.
    await V.ev(`const s=document.getElementById('inbLang');s.value='en';s.dispatchEvent(new Event('change',{bubbles:true}))`);
    check(await V.until(`return /^Anna invites you to .+ as a member\\.$/.test(document.getElementById('inbHead')?.textContent||'')`, 15000), 'invite: the language picker reads the invitation in English', await V.ev(`return document.getElementById('inbHead')?.textContent`));
    await V.ev(`const s=document.getElementById('inbLang');s.value='nl';s.dispatchEvent(new Event('change',{bubbles:true}))`);
    await V.until(`return /nodigt je uit/.test(document.getElementById('inbHead')?.textContent||'')`, 15000);
    // Log in from the card: the sign-in card, ordered by what a returning member has.
    await V.click('#inbLogin');
    await V.until(`return document.getElementById('loginCard')?.open&&!document.getElementById('loginPasskey')?.hidden`, 9000);
    const order = await V.ev(`const ys=[...document.querySelectorAll('#loginCard .ways>button,#loginPw,#loginCodes,#loginHelp')].map(e=>e.id+':'+Math.round(e.getBoundingClientRect().top));
      return {ys,codesShut:!document.getElementById('loginCodes').open&&document.getElementById('loginCode').offsetParent===null,invite:!!document.getElementById('loginInvite')}`);
    const ids = order.ys.map(s => s.split(':')[0]), tops = order.ys.map(s => +s.split(':')[1]);
    check(ids.join(',') === 'loginPasskey,loginPair,loginPw,loginCodes,loginHelp' && tops.every((t, i) => !i || t > tops[i - 1]) && order.codesShut && order.invite,
      'sign-in 1440: passkey, Koppel dit apparaat, password, then "Ik heb een code" folded; the invitation waits', order);
    await dk(V, 'm47-login-1440');
    await V.click('#loginCodes summary');
    check(await V.until(`return document.getElementById('loginCodes').open&&document.querySelectorAll('#loginCodes .codeWays li').length===3&&document.getElementById('loginCode').offsetParent!==null&&!!document.querySelector('#loginCodes [data-l=restore]')`),
      'Ik heb een code: one sentence per way (invite, the other device, reclaim or return), the field and the twelve words');
    await V.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await V.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    check(await V.until(`return !document.getElementById('loginCodes').open&&document.getElementById('loginCard').open`), 'Esc folds the codes again, the card stays');
    await V.size(390, 844);
    await dk(V, 'm47-login-390');
    // The landing page's Code invullen opens the codes first.
    await V.go('/');
    await V.until(`return !!document.querySelector('#vLanding [data-login=code]')`, 9000);
    await V.ev(`document.querySelector('#vLanding [data-login=code]').click()`);
    check(await V.until(`return document.getElementById('loginCard')?.open&&document.getElementById('loginCodes')?.open`, 9000), 'landing: Code invullen opens the sign-in card with the codes open');
    await V.closeTab();
  }

  // ================= phone layout =================
  const M = await page();
  await M.size(390, 844);
  await M.go('/liedjes');
  await M.until(`return !document.getElementById('loginPasskey')?.hidden`);
  check(await inView(M, '#loginPasskey') && await inView(M, '#loginPair'), 'phone: passkey and Koppel dit apparaat on screen (A2 M47)');
  // A fresh device has no passkey to answer conditional sign-in before help opens.
  await M.click('#loginHelp summary');
  check(await M.ev(`return loginHelp.open&&loginForgot.offsetHeight>0&&/12 herstelwoorden/.test(loginForgot.textContent)&&/72 uur/.test(loginForgot.textContent)&&/alleen je plek/.test(loginForgot.textContent)&&!loginPw.open`), 'help is available without opening the password form and distinguishes a band seat');
  await M.click('#loginHelp summary');
  await M.ev(`document.getElementById('loginPw').open=true`);
  check(await M.ev(`return document.documentElement.scrollWidth<=innerWidth+1&&document.getElementById('loginUser').getBoundingClientRect().right<=innerWidth`), 'phone: the password form fits');
  await T.size(390, 844);
  await T.go('/liedjes');
  check(await T.until(`return !!document.querySelector('#secAlerts [data-kind=reclaim_done]')`, 9000), 'old device: told the member moved');
  check(await inView(T, '#secAlerts'), 'phone: the notice fits on screen');
  await A.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId: auth });
  finish();
} catch (e) { finish(e) }
