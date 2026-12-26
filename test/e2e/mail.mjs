// Browser test of the e-mail module (DESIGN §10.15). The server writes every
// mail as an .eml file (-fake-smtp-dir) with waits of seconds.
// Anna (admin) finds E-mail "Uit" in Server inrichten, fills in the mail
// server in Beheer → Server → E-mail (the password is write-only), sends a
// test mail, checks the domain (SPF, DMARC, DKIM) and switches the uses on: the journey reads "Aan". Lars adds his
// address under Ik → Account, opens the link from the mail (a button, then
// confirmed) and his open tab shows "Bevestigd" live. He chooses Overleg
// under Ik → Instellingen → Meldingen per e-mail; Joris mentions him and the
// mail comes (the notice line, never the message text, with RFC 8058
// headers); the link in its footer switches that kind off. Every mail is
// also branded HTML (test/e2e/eml.mjs), rendered at 600 and 390 px, dark and
// with images blocked; Beheer shows a sample in a sandboxed iframe. 1440 and 390 px.
// Volgen per e-mail: a fan without an account follows the band from its
// public page on a phone, confirms from the mail, gets one mail when a gig
// goes public (RFC 8058 headers) and unsubscribes with one click, which
// deletes the address; the band sees only the count in Band → Bandpagina.
// usage: node test/e2e/mail.mjs <baseURL> <newWolven> <directWolven> <directWolven> <bin> <db> <mail dir>   (see runner.mjs)
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseEml, brandProblems, renderMail } from './eml.mjs';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, NEW_W, DIR_L, DIR_J, BIN, DB, MAILDIR] = process.argv.slice(2);
const SHOTS = process.env.MAIL_SHOTS || process.env.E2E_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);

// The mails so far: headers, the text part, the HTML part and its inline images.
function mails() {
  let names = [];
  try { names = readdirSync(MAILDIR).filter(n => n.endsWith('.eml') && !n.startsWith('.')).sort() } catch { }
  return names.map(n => ({ name: n, ...parseEml(readFileSync(join(MAILDIR, n), 'utf8')) }));
}
async function mailTo(addr, has, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const m = mails().filter(m => m.to.toLowerCase().includes(addr) && has(m));
    if (m.length) return m[m.length - 1];
    await sleep(250);
  }
  return null;
}
const linkIn = (m, path) => (m?.text.match(new RegExp('https?://[^\\s]*' + path + '[^\\s]*')) || [])[0];
async function open(p, url) { // a server page, not the app shell
  await p.send('Page.navigate', { url });
  return p.until(`return document.readyState==='complete'&&document.getElementById('mailPage')?.dataset.state`, 8000);
}

try {
  const A = await newPage(BASE), L = await newPage(BASE), J = await newPage(BASE);
  await A.join(NEW_W, 'Anna');
  execFileSync(BIN, ['admin', 'grant', '-account', String((await call(A, 'GET', '/api/me')).j.id), '-data', DB]);
  await L.join(DIR_L, 'Lars');
  await J.join(DIR_J, 'Joris');

  // ---------- nothing until the admin sets it up ----------
  check((await call(L, 'GET', '/api/mail')).j?.available === false, 'no mail server: e-mail is not available to members');
  await L.size(1440, 1000);
  await L.go('/ik/account');
  check(await L.ev(`return document.getElementById('aMail')?.textContent.trim()===''`), 'Ik → Account shows no e-mail box without a mail server');

  // ---------- Server inrichten: Uit ----------
  await A.size(1440, 1000);
  await A.go('/beheer');
  const journey = `const j=document.querySelector('#admSetup [data-journey=email]');return j&&{state:j.dataset.state,text:j.textContent,label:j.querySelector('[data-setup-action]')?.textContent.trim(),to:j.querySelector('[data-setup-action]')?.getAttribute('href')}`;
  let j = await A.until(journey);
  check(j?.state === 'uit' && j.label === 'E-mail instellen' && /focus=admMailBox/.test(j.to) && j.text.includes('Akkoord bezorgt nooit zelf'), 'Server inrichten: E-mail is Uit, the next step E-mail instellen', j);

  // ---------- Beheer → Server → E-mail ----------
  await A.go('/beheer?tab=server&focus=admMailBox');
  check(await A.until(`return !!document.getElementById('admMailRelay')`), 'the former Server link opens the E-mail setup form');
  check(await A.ev(`return document.querySelector('.admsubs [data-view=email][aria-current=page]')?.textContent.trim()==='E-mail'`), 'E-mail is the selected part of Inrichten');
  check(await A.until(`return document.querySelector('#admMailUse fieldset')?.disabled`), 'the uses wait for a test mail');
  await A.ev(`const f=document.getElementById('admMailRelay'),set=(n,v)=>{f.elements[n].value=v};
    set('host','smtp.voorbeeld.nl');set('user','akkoord');set('password','geheim-e2e-wachtwoord');set('from','akkoord@voorbeeld.nl');set('from_name','Akkoord Wolven');
    f.requestSubmit()`);
  check(await A.until(`return document.querySelector('#admMail')?.dataset.state==='Nog niet getest'&&!!document.getElementById('admMailTest')`), 'saved: the box says not tested yet and offers a test mail');
  check(await A.until(`const p=document.querySelector('#admMailRelay [name=password]');return p&&p.value===''&&/ingesteld/.test(p.placeholder)`), 'the password field stays empty and says it is set');
  const status = await call(A, 'GET', '/api/admin/mail');
  check(status.j.password_set === true && !JSON.stringify(status.j).includes('geheim-e2e'), 'the admin API never returns the password', status.j);
  // OPR-10: sealed under provider.key, never plain in the database (or a copy of it).
  const relayRow = execFileSync('sqlite3', ['-cmd', '.timeout 5000', DB, `SELECT value FROM server_settings WHERE key='mail_relay'`], { encoding: 'utf8' });
  check(!relayRow.includes('geheim-e2e') && relayRow.includes('password_sealed'), 'the relay password is sealed in the database, never plain text', relayRow.replace(/"password_sealed":"[^"]*"/, '"password_sealed":"…"'));
  check((await call(A, 'PUT', '/api/admin/mail', { rev: status.j.rev, notices: true })).status === 409, 'switching a use on before a test is refused');

  await A.until(`const f=document.getElementById('admMailTest');if(!f)return false;f.elements.to.value='beheer@voorbeeld.nl';f.requestSubmit();return true`);
  check(await A.until(`return /Verzonden/.test(document.getElementById('admMailResult')?.textContent||'')`, 8000), 'Testmail sturen: Verzonden (also after a live redraw of the tab)');
  const test = await mailTo('beheer@voorbeeld.nl', () => true, 5000);
  check(!!test && /Akkoord Wolven/.test(test.hdr('From')) && /akkoord@voorbeeld\.nl/.test(test.hdr('From')), 'the test mail is written, from the configured sender', test?.head);
  check(!!test && !test.head.includes('geheim') && !test.text.includes('geheim') && !test.html.includes('geheim'), 'the password is not in the mail');
  // The branded version: text first, then HTML with the inline logo, nothing remote.
  const testProblems = test ? brandProblems(test, BASE) : ['no mail'];
  check(testProblems.length === 0, 'the test mail is branded: text/plain first, HTML with the inline logo, only this server\'s links', testProblems);
  check(!!test && /De mailserver werkt/.test(test.text) && /De mailserver werkt/.test(test.html) && /Testmail/.test(test.html) && !/\/m\/u\//.test(test.html), 'both parts say the same; no unsubscribe link in a test mail');
  // Voorbeeld van een mail: a sample in a sandboxed iframe, no scripts.
  await A.until(`const d=document.getElementById('admMailPreview');if(!d)return false;if(!d.open)d.open=true;return true`);
  const pv = await A.until(`const f=document.querySelector('#admMailPreviewFrame iframe');return f&&f.srcdoc.length>1000&&{sandbox:f.getAttribute('sandbox'),srcdoc:f.srcdoc}`, 8000);
  check(pv?.sandbox === '' && /De Voorbeeldband/.test(pv.srcdoc) && /Werkt de knop niet/.test(pv.srcdoc) && !/<script/i.test(pv.srcdoc), 'Voorbeeld van een mail: a sample in an iframe with sandbox="" (no scripts)', pv?.sandbox);
  check(await A.until(`const f=document.querySelector('#admMailPreviewFrame iframe');return f&&f.getBoundingClientRect().height>300`), 'the preview is visible');
  if (SHOTS) { await A.ev(`document.getElementById('admMailPreview').scrollIntoView()`); await A.shot(join(SHOTS, 'mail-admin-preview-1440.png')) }
  // Domein controleren: only on the tap (test instances answer from a fixed table, no network).
  check(await A.until(`return !!document.getElementById('admMailDomain')&&document.getElementById('admMailDomainOut').textContent===''`), 'Domein controleren waits for a tap');
  await A.until(`const f=document.getElementById('admMailDomain');if(!f)return false;f.elements.selector.value='akkoord';f.requestSubmit();return true`);
  const dom = await A.until(`const l=[...document.querySelectorAll('#admMailDomainOut [data-check]')];return l.length===3&&l.map(x=>x.dataset.check+':'+x.dataset.state).join()`, 8000);
  check(dom === 'spf:ok,dmarc:ok,dkim:ok', 'SPF, DMARC and DKIM (selector akkoord) of voorbeeld.nl read In orde', dom);
  check(await A.ev(`return /SPF: In orde/.test(document.getElementById('admMailDomainOut').textContent)&&/v=spf1/.test(document.getElementById('admMailDomainOut').textContent)`), 'each row says it in Dutch and shows the record');
  await A.until(`const f=document.getElementById('admMailDomain');if(!f)return false;f.elements.selector.value='nergens';f.requestSubmit();return true`);
  check(await A.until(`return document.querySelector('#admMailDomainOut [data-check=dkim]')?.dataset.state==='missing'`, 8000), 'an unknown selector: DKIM Ontbreekt');
  check(await A.until(`const f=document.querySelector('#admMailUse fieldset');return f&&!f.disabled`), 'after the test, the uses can be switched on');
  for (const name of ['notices', 'digest', 'recovery', 'organisers', 'fans']) { // a live admin event may redraw the tab in between: wait for the box
    const change = await A.until(`const c=document.querySelector('#admMailUse [name=${name}]');
      if(!c||c.matches(':disabled'))return false;
      if(c.checked)return {already:true};
      c.click();
      return {locked:c.matches(':disabled')}`);
    check(change?.already || change?.locked, 'another use waits for the saved revision: ' + name, change);
    check(await A.until(`const c=document.querySelector('#admMailUse [name=${name}]');
      return c?.checked&&c.defaultChecked&&!c.matches(':disabled')&&(await (await fetch('/api/admin/mail')).json()).${name}`), 'switched on: ' + name);
  }
  check(await A.until(`return document.querySelector('#admMail')?.dataset.state==='Aan'`), 'the box reads Aan');
  if (SHOTS) { await A.ev(`document.getElementById('admMailBox')?.scrollIntoView()`); await A.shot(join(SHOTS, 'mail-admin-1440.png')) }
  await A.size(390, 844); await sleep(300);
  check(await A.until(`const b=document.getElementById('admMail')?.getBoundingClientRect();return b&&b.width<=390&&document.documentElement.scrollWidth<=390`), 'the E-mail box fits at 390 px');
  if (SHOTS) { await A.ev(`document.getElementById('admMailBox')?.scrollIntoView()`); await A.shot(join(SHOTS, 'mail-admin-390.png')) }
  await A.size(1440, 1000);
  await A.go('/beheer');
  j = await A.until(`${journey.replace('return j&&', 'return j&&j.dataset.state===\'aan\'&&')}`);
  check(j?.state === 'aan', 'Server inrichten: E-mail now reads Aan', j);

  // Someone reads organiser requests (E59): the admin also mediates on this server.
  const adminAcct = (await call(A, 'GET', '/api/me')).j?.account;
  check((await call(A, 'PUT', `/api/admin/accounts/${adminAcct}/mediator`, { on: true })).status === 204, 'setup: a Bemiddelaar on the server');
  // The organiser has no account. A scanner GET is insufficient, and
  // the mail never carries the request code, phone number or wishes.
  const guest=await newPage(BASE);
  await guest.size(390,844);
  await guest.go('/avond');
  check(await guest.until(`const c=document.querySelector('#avConsent');return c&&!c.checked&&document.querySelector('#avEmail').disabled`,8000),'organiser mail is optional, initially off');
  await guest.click('#avConsent');
  await guest.ev(`const f=document.querySelector('#avForm');f.elements.day.value=new Date(Date.now()+20*86400000).toISOString().slice(0,10);f.elements.town.value='Houten';f.elements.region.value='utrecht';f.elements.name.value='Olga';f.elements.phone.value='06 3333 4444';f.elements.wishes.value='Verborgen wens';f.elements.email.value='avond@voorbeeld.nl';f.elements.adult.checked=true;f.requestSubmit()`);
  const guestCode=await guest.until(`return document.querySelector('#avCode')?.innerText`,25000);
  check(!!guestCode,'organiser sent the request');
  const optIn=await mailTo('avond@voorbeeld.nl',m=>!!linkIn(m,'/m/avond/'));
  check(!!optIn&&!optIn.text.includes(guestCode)&&!/06 3333 4444|Verborgen wens|Olga/.test(optIn.text+optIn.html),'verification contains no private request data');
  const verifyTab=await guest.newTab();
  check(await open(verifyTab,linkIn(optIn,'/m/avond/'))==='ask','GET asks for organiser consent');
  await guest.ev(`document.querySelector('[data-q=status]').click()`);
  check(await guest.until(`return document.querySelector('.avnews')?.innerText.includes('24 uur')`),'status still pending after GET');
  await verifyTab.ev(`document.querySelector('#mailPage button').click()`);
  check(await verifyTab.until(`return document.getElementById('mailPage')?.dataset.state==='done'`,8000),'organiser confirms this request only');
  await guest.ev(`document.querySelector('[data-q=again]').click()`);
  check(await guest.until(`return document.querySelector('.avnews')?.innerText.includes('Je krijgt nieuws')`),'organiser sees confirmed subscription');

  // ---------- Lars adds and confirms his address ----------
  await L.go('/ik/account');
  check(await L.until(`return !!document.getElementById('mailAddr')`), 'Ik → Account → E-mailadres: a field to add one');
  check(await L.ev(`return /bandleden zien dit adres niet/.test(document.getElementById('aMail').textContent)`), 'it says bandmates do not see it');
  check(await L.until(`return document.querySelectorAll('#accountTuner .tuneString').length===4 &&
    !!document.querySelector('#accountTuner [data-string=mail][data-tuned=false]')`), 'an unset address counts as a missing string when mail is on');
  await L.click('#accountTuner [data-string=mail]');
  check(await L.until(`return document.getElementById('mailAddr')?.offsetWidth>0`), 'the mail string opens the address setting');
  await L.ev(`document.getElementById('mailAddr').value='lars@voorbeeld.nl';document.getElementById('mailForm').requestSubmit()`);
  check(await L.until(`return /Wacht op bevestiging/.test(document.getElementById('aMail').textContent)`), 'pending: Wacht op bevestiging');
  const verify = await mailTo('lars@voorbeeld.nl', m => !!linkIn(m, '/m/v/'));
  const vlink = linkIn(verify, '/m/v/');
  check(!!vlink && vlink.startsWith(BASE), 'a mail with the confirm link to this server', verify?.text);
  if (SHOTS) await L.shot(join(SHOTS, 'mail-account-pending-1440.png'));
  const T = await L.newTab();
  check(await open(T, vlink) === 'ask', 'the link opens a page with a button (mail scanners only GET)');
  check((await call(L, 'GET', '/api/mail')).j.verified === false, 'opening the link alone confirms nothing');
  await T.ev(`document.querySelector('#mailPage button').click()`);
  check(await T.until(`return document.getElementById('mailPage')?.dataset.state==='verified'`, 8000), 'the button confirms: Bevestigd');
  await L.send('Page.bringToFront', {});
  check(await L.until(`return /Bevestigd/.test(document.getElementById('aMail')?.textContent||'')`, 8000), 'the open Ik → Account shows Bevestigd live');
  check(await L.ev(`return /lars@voorbeeld\\.nl/.test(document.getElementById('aMail').textContent)&&/Via e-mail/.test(document.getElementById('aMail').textContent)`), 'it shows the address and how to recover with it');
  check(await L.until(`const a=document.getElementById('accountTuner');
    return !!a?.querySelector('[data-string=mail][data-tuned=true]') && !!a.querySelector('[data-string=signin][data-tuned=true]') &&
      !a.innerHTML.includes('lars@voorbeeld.nl')`), 'confirmed mail tunes both the address and the second way in without displaying the address');
  if (SHOTS) await L.shot(join(SHOTS, 'mail-account-1440.png'));
  await L.size(390, 844); await sleep(300);
  check(await L.ev(`return document.documentElement.scrollWidth<=390`), 'Ik → Account fits at 390 px');
  if (SHOTS) { await L.ev(`document.getElementById('aMail').scrollIntoView()`); await L.shot(join(SHOTS, 'mail-account-390.png')) }
  // The admin sees it in Beheer → Accounts.
  await A.go('/beheer?tab=mensen');
  check(await A.until(`return [...document.querySelectorAll('[data-email]')].some(e=>e.textContent==='lars@voorbeeld.nl')`, 8000), 'Beheer → Accounts shows the confirmed address');

  // ---------- Meldingen per e-mail ----------
  await L.size(1440, 1000);
  await L.go('/ik/instellingen');
  check(await L.until(`return !!document.querySelector('#ntGrid [data-mailkind=talk]')`), 'Ik → Instellingen → Wat komt waar: an e-mail column with the kinds');
  check(await L.ev(`const c=k=>document.querySelector('#ntGrid [data-mailkind='+k+']').checked;return c('events')&&c('requests')&&c('datum')&&!c('talk')&&!c('reminders')`), 'events, requests and date asks on, conversations and other reminders off by default');
  check(await L.until(`return /Nooit songteksten/.test(document.getElementById('ikMail')?.textContent ?? '')`), 'it says mails never hold lyrics or message text');
  await L.ev(`const c=document.querySelector('#ntGrid [data-mailkind=talk]');c.checked=true;c.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await L.until(`return (await (await fetch('/api/mail')).json()).kinds.includes('talk')`), 'Overleg switched on');
  check(await L.until(`return !!document.querySelector('#ntGrid [data-ntstd=mail]')&&/e-mail 4/i.test(document.querySelector('[data-row=soorten] .srv').textContent)`), 'not the default any more: Herstel for e-mail, the row says e-mail 4');
  if (SHOTS) { await L.ev(`document.getElementById('ntGrid').scrollIntoView()`); await L.shot(join(SHOTS, 'mail-settings-1440.png')) }
  await L.size(390, 844); await sleep(300);
  check(await L.ev(`return document.documentElement.scrollWidth<=390`), 'Instellingen fits at 390 px');
  if (SHOTS) { await L.ev(`document.getElementById('ntGrid').scrollIntoView()`); await L.shot(join(SHOTS, 'mail-settings-390.png')) }

  await L.go('/ik/instellingen#plRustH');
  check(await L.until(`const s=document.querySelector('#plPrefs [name=channel]');return !!s?.offsetWidth && s.value==='app' && !s.querySelector('[value=mail]').disabled && !document.getElementById('mailDigest')`), 'one weekly destination, mail available after verification');
  for (const channel of ['mail','app']) {
    await L.ev(`const s=document.querySelector('#plPrefs [name=channel]');s.value='${channel}';s.dispatchEvent(new Event('change',{bubbles:true}))`);
    check(await L.until(`const m=await (await fetch('/api/mail')).json();return !document.querySelector('#plPrefs').inert&&m.digest_on===${channel==='mail'}&&m.kinds.includes('talk')`), `switching to ${channel} preserves ordinary mail choices`);
  }
  // ---------- a mention by mail: the line, never the message ----------
  const algemeen = (await call(J, 'GET', '/api/convs')).j.find(c => c.title === 'Algemeen')?.id;
  check((await call(J, 'POST', `/api/convs/${algemeen}/messages`, { text: '@Lars de zilvervismelodie klinkt goed' })).status < 300, 'Joris mentions Lars');
  const notice = await mailTo('lars@voorbeeld.nl', m => linkIn(m, '/m/u/') && /soort=talk/.test(m.text), 30000);
  check(!!notice, 'the mention comes by mail while it is unread', mails().map(m => m.subject));
  check(!!notice && !/zilvervis/i.test(notice.text + notice.head), 'the mail never holds the message text', notice?.text);
  check(!!notice && /Joris/.test(notice.text) && notice.text.includes(BASE + '/b/de-wolven/overleg/'), 'it says who and links into the app', notice?.text);
  check(!!notice && /^<https?:\/\/.*\/m\/u\/.*>$/.test(notice.hdr('List-Unsubscribe')) && notice.hdr('List-Unsubscribe-Post') === 'List-Unsubscribe=One-Click', 'RFC 8058 one-click unsubscribe headers', notice?.head);
  // The branded notice: the same line and links, a button, the unsubscribe and preferences links in the footer.
  const nProblems = notice ? brandProblems(notice, BASE) : ['no mail'];
  check(nProblems.length === 0, 'the notice mail is branded and has only this server\'s links', nProblems);
  check(!!notice && /Joris/.test(notice.html) && !/zilvervis/i.test(notice.html) && /Kiezen wat je krijgt/.test(notice.html) && /\/m\/u\/[^"]*soort=talk/.test(notice.html) && /Werkt de knop niet/.test(notice.html), 'the HTML has the notice line, never the text, a plain-link fallback and the unsubscribe links', notice?.html.length);
  const V = await A.newTab();
  for (const [width, dark, blocked, name] of [[600, false, false, 'mail-html-600'], [390, false, false, 'mail-html-390'], [600, true, false, 'mail-html-dark-600'], [390, false, true, 'mail-html-noimages-390']]) {
    const r = await renderMail(V, notice, { width, dark, blocked });
    check(!r.overflow && r.buttonVisible && /Akkoord/.test(r.button) && r.requests === 0 && r.card <= 600, `the HTML mail renders at ${width} px${dark ? ', dark' : ''}${blocked ? ', images blocked' : ''}: no overflow, a visible button, no requests`, r);
    if (dark) check(r.bg !== 'rgb(255, 255, 255)', 'dark mode: the card turns dark', r.bg);
    if (blocked) check(await V.ev(`const i=document.querySelector('img[alt=Akkoord]');return !!i&&getComputedStyle(document.querySelector('td[bgcolor="#0b1117"]')).backgroundColor==='rgb(11, 17, 23)'`), 'images blocked: the logo\'s alt text on the ink header block');
    if (SHOTS) await V.shot(join(SHOTS, name + '.png'));
  }
  await V.closeTab();
  const ulink = (notice?.text.match(/https?:\/\/\S*\/m\/u\/\S*soort=talk/) || [])[0];
  check(await open(T, ulink) === 'ask', 'the footer link for Overleg asks first');
  await T.ev(`document.querySelector('#mailPage button[value=talk]').click()`);
  check(await T.until(`return document.getElementById('mailPage')?.dataset.state==='off'`, 8000), 'one tap switches it off');
  const after = (await call(L, 'GET', '/api/mail')).j;
  check(!after.kinds.includes('talk') && after.kinds.includes('events'), 'only Overleg is off', after.kinds);

  // ---------- aanhang: their own address and mail choices too ----------
  // Joris now follows the band as aanhang; his way back in by mail stays his.
  const jorisId = (await call(J, 'GET', '/api/me')).j.id;
  check((await call(A, 'PUT', `/api/members/${jorisId}/tier`, { tier: 'aanhang' })).status === 200, 'Joris becomes aanhang');
  // His open page reloads for the new tier; then he opens Ik → Account.
  check(await J.until(`return (await (await fetch('/api/me')).json()).tier==='aanhang'`, 9000), 'aanhang: Joris');
  await sleep(1500);
  await J.size(390, 844);
  await J.go('/ik/account');
  check(await J.until(`return (await fetch('/api/mail')).status===200`), 'aanhang: the e-mail settings answer');
  check(await J.until(`return !!document.getElementById('mailAddr')`), 'aanhang: Ik → Account → E-mailadres offers a field');
  await J.ev(`document.getElementById('mailAddr').value='joris@voorbeeld.nl';document.getElementById('mailForm').requestSubmit()`);
  check(await J.until(`return /Wacht op bevestiging/.test(document.getElementById('aMail').textContent)`), 'aanhang: pending, Wacht op bevestiging');
  const jv = linkIn(await mailTo('joris@voorbeeld.nl', m => !!linkIn(m, '/m/v/')), '/m/v/');
  check(!!jv, 'aanhang: the confirm link comes by mail');
  const JT = await J.newTab();
  check(await open(JT, jv) === 'ask', 'aanhang: the link asks first');
  await JT.ev(`document.querySelector('#mailPage button').click()`);
  check(await JT.until(`return document.getElementById('mailPage')?.dataset.state==='verified'`, 8000), 'aanhang: Bevestigd');
  await J.send('Page.bringToFront', {});
  check(await J.until(`return /Bevestigd/.test(document.getElementById('aMail')?.textContent||'')&&/Via e-mail/.test(document.getElementById('aMail').textContent)`, 15000), 'aanhang: Ik → Account shows the confirmed address and the way back in');
  check(await J.ev(`return document.documentElement.scrollWidth<=390`), 'aanhang: Ik → Account fits at 390 px');
  if (SHOTS) { await J.ev(`document.getElementById('aMail').scrollIntoView()`); await J.shot(join(SHOTS, 'mail-aanhang-account-390.png')) }
  await J.go('/ik/instellingen');
  check(await J.until(`return !!document.querySelector('#ntGrid [data-mailkind=events]')`), 'aanhang: Meldingen per e-mail has its kinds');
  const jOn = (await call(J, 'GET', '/api/mail')).j.kinds.includes('events');
  await J.ev(`const c=document.querySelector('#ntGrid [data-mailkind=events]');c.checked=${!jOn};c.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await J.until(`const m=await (await fetch('/api/mail')).json();return m.verified&&m.kinds.includes('events')===${!jOn}`), 'aanhang: a mail choice saves', jOn);
  const lAfter = (await call(L, 'GET', '/api/mail')).j;
  check(lAfter.address === 'lars@voorbeeld.nl' && lAfter.verified, 'aanhang: only his own address changed; Lars keeps his');
  check((await call(J, 'GET', '/api/songs')).status === 403, 'aanhang: the songs stay closed');
  // ---------- Volgen per e-mail: a fan without an account ----------
  execFileSync('sqlite3', [DB, "UPDATE accounts SET probation_off=unixepoch() WHERE id IN (SELECT account_id FROM members WHERE display_name='Anna')"]);
  const pageOn = await call(A, 'PUT', '/api/band/page', { public: { on: true, bio: true, gigs: true } });
  const slug = pageOn.j?.public?.slug;
  check(pageOn.status === 200 && !!slug, 'the band has a public page', pageOn.status);
  const day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  const publicGig = async (n, place) => {
    const ev = (await call(A, 'POST', '/api/planner/events', { day: day(n), part: 'avond', kind: 'optreden', start: '20:30', place })).j;
    return (await call(A, 'PUT', `/api/band/page/gigs/${ev?.id}`, { public: true })).status === 204;
  };
  check(await publicGig(9, 'Café De Oude Haven'), 'a public gig before the fan follows');
  const F = await newPage(BASE);
  await F.send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1', acceptLanguage: 'nl' });
  await F.size(390, 844);
  await F.send('Page.navigate', { url: BASE + '/p/' + slug });
  await F.until(`return document.readyState==='complete'&&!!document.getElementById('volgForm')`);
  check(await F.ev(`return document.getElementById('volgJump')?.offsetWidth>0&&document.getElementById('volgJump').getAttribute('href')==='#volgen'`), 'the band page offers Volg per e-mail at the top');
  check(await F.ev(`return document.documentElement.scrollWidth<=390&&/release|optreden/.test(document.getElementById('volgen').textContent)`), 'the follow box fits at 390 px and says what comes by mail');
  if (SHOTS) { await F.ev(`document.getElementById('volgen').scrollIntoView()`); await F.shot(join(SHOTS, 'follow-form-390.png')) }
  await F.ev(`document.getElementById('volgAddr').value='fan@voorbeeld.nl';document.getElementById('volgForm').requestSubmit()`);
  // M50: the gate first: a short page whose own script solves a proof of work, then posts on by itself.
  const gate = await F.until(`return document.readyState==='complete'&&!!document.getElementById('gateForm')&&{work:!document.getElementById('gateWork').hidden,text:document.getElementById('gatePage').textContent,fits:document.documentElement.scrollWidth<=390}`, 8000);
  check(gate?.work && /puzzel/.test(gate.text) && gate.fits, 'M50: the follow form passes a short check page that works by itself', gate);
  if (SHOTS) await F.shot(join(SHOTS, 'follow-gate-390.png'));
  check(await F.until(`return document.readyState==='complete'&&!!document.getElementById('volgSent')`, 30000), 'sent: the page says to confirm from the mail');
  if (SHOTS) await F.shot(join(SHOTS, 'follow-sent-390.png'));
  const fanConfirm = await mailTo('fan@voorbeeld.nl', m => !!linkIn(m, '/m/volg/'));
  check(!!fanConfirm && /De Wolven/.test(fanConfirm.subject) && !fanConfirm.hdr('List-Unsubscribe'), 'a confirm mail names the band and has nothing to unsubscribe from yet', fanConfirm?.subject);
  check(!!fanConfirm && brandProblems(fanConfirm, BASE).length === 0, 'the confirm mail is branded with only this server\'s links', fanConfirm && brandProblems(fanConfirm, BASE));
  check(await open(F, linkIn(fanConfirm, '/m/volg/')) === 'ask', 'the confirm link asks first (mail scanners only GET)');
  await F.ev(`document.querySelector('#mailPage button').click()`);
  check(await F.until(`return document.getElementById('mailPage')?.dataset.state==='volgt'`, 8000), 'one tap: the fan follows the band');
  if (SHOTS) await F.shot(join(SHOTS, 'follow-confirmed-390.png'));
  // M50: without JavaScript the gate offers Versturen; too early it asks to wait, then the follow goes.
  {
    const G = await newPage(BASE);
    await G.send('Page.navigate', { url: BASE + '/p/' + slug });
    await G.until(`return document.readyState==='complete'&&!!document.getElementById('volgForm')`);
    const html = async () => { const d = await G.send('DOM.getDocument', { depth: -1 }); return (await G.send('DOM.getOuterHTML', { nodeId: d.root.nodeId })).outerHTML };
    const tap = async sel => {
      const r = await G.ev(`const b=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();return {x:b.x+b.width/2,y:b.y+b.height/2}`);
      for (const type of ['mousePressed', 'mouseReleased']) await G.send('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: 'left', clickCount: 1 });
    };
    await G.ev(`document.getElementById('volgAddr').value='zonderjs@voorbeeld.nl';document.getElementById('volgen').scrollIntoView({block:'center'})`);
    await G.send('Emulation.setScriptExecutionDisabled', { value: true });
    await tap('#volgForm .volgbtn');
    let page = '';
    for (const end = Date.now() + 8000; !/id="gateSlow"/.test(page) && Date.now() < end; await sleep(200)) page = await html().catch(() => '');
    check(/id="gateSlow"/.test(page) && /JavaScript staat uit/.test(page), 'M50: without JavaScript the check page offers Versturen');
    if (SHOTS) for (const [w, h, dark] of [[390, 844, false], [1440, 900, false], [390, 844, true], [1440, 900, true]]) {
      await G.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
      await G.size(w, h); await sleep(250);
      await G.shot(join(SHOTS, `follow-gate-noscript-${w}-${dark ? 'dark' : 'light'}.png`));
    }
    await G.send('Emulation.setEmulatedMedia', { features: [] }); await G.size(1440, 900);
    // Tapping at once is too early (the short wait); the page asks again.
    const slowAt = async () => { const d = await G.send('DOM.getDocument', { depth: -1 }); const q = await G.send('DOM.querySelector', { nodeId: d.root.nodeId, selector: '#gateSlow' }); const b = await G.send('DOM.getBoxModel', { nodeId: q.nodeId }); const c = b.model.content; return { x: (c[0] + c[2]) / 2, y: (c[1] + c[5]) / 2 } };
    const tapSlow = async () => { const r = await slowAt(); for (const type of ['mousePressed', 'mouseReleased']) await G.send('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: 'left', clickCount: 1 }) };
    await tapSlow();
    page = '';
    for (const end = Date.now() + 8000; !/id="gateWait"/.test(page) && Date.now() < end; await sleep(200)) page = await html().catch(() => '');
    check(/id="gateWait"/.test(page), 'M50: a tap before the short wait asks to tap again in a few seconds');
    if (SHOTS) await G.shot(join(SHOTS, 'follow-gate-wait-1440.png'));
    await sleep(4500);
    await tapSlow();
    page = '';
    for (const end = Date.now() + 8000; !/id="volgSent"/.test(page) && Date.now() < end; await sleep(200)) page = await html().catch(() => '');
    check(/id="volgSent"/.test(page), 'M50: Versturen after the wait: the follow goes, the page says to confirm from the mail');
    check(!!await mailTo('zonderjs@voorbeeld.nl', m => !!linkIn(m, '/m/volg/')), 'M50: the confirm mail comes without JavaScript too');
    await G.send('Emulation.setScriptExecutionDisabled', { value: false });
  }
  const countIs = async n => {
    await A.go('/band/bandpagina');
    return A.until(`const b=document.querySelector('#bpFollowBlk [data-follow-count]');return !!b&&b.dataset.followCount==='${n}'&&!document.getElementById('bpFollowBlk').textContent.includes('@')`, 10000);
  };
  await A.size(1440, 1000);
  check(await countIs(1), 'Band → Bandpagina shows 1 follower by mail, never the address');
  if (SHOTS) { await A.ev(`document.getElementById('bpFollowBlk').scrollIntoView()`); await A.shot(join(SHOTS, 'follow-count-1440.png')) }
  check(await publicGig(12, 'Zaal Het Podium'), 'a new public gig');
  const news = await mailTo('fan@voorbeeld.nl', m => !!linkIn(m, '/m/volg-stop/'), 30000);
  check(!!news && (news.text.match(/20:30/g) || []).length === 1 && !/Oude Haven|Zaal Het Podium/.test(news.text) && /De Wolven/.test(news.subject), 'one mail with the new gig only, without the planner\'s place (M49)', news?.subject);
  check(!!news && /^<https?:\/\/.*\/m\/volg-stop\/.*>$/.test(news.hdr('List-Unsubscribe')) && news.hdr('List-Unsubscribe-Post') === 'List-Unsubscribe=One-Click', 'RFC 8058 one-click unsubscribe headers', news?.head);
  check(!!news && brandProblems(news, BASE).length === 0 && /\/m\/volg-stop\//.test(news.html), 'the news mail is branded, its footer has the stop link', news && brandProblems(news, BASE));
  const one = await fetch(news.hdr('List-Unsubscribe').slice(1, -1), { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' });
  check(one.ok && execFileSync('sqlite3', [DB, "SELECT count(*) FROM mail_follows WHERE lower(address)='fan@voorbeeld.nl'"], { encoding: 'utf8' }).trim() === '0', 'one click from the mail program deletes the address', one.status);
  await A.size(390, 844);
  check(await countIs(0), 'the band sees 0 followers at 390 px');

  // ---------- the band's own switch: "Fans kunnen ons volgen per e-mail" ----------
  const followSwitch = `#bpFollowBlk input[data-show="follow"]`;
  // The switch itself, not a notice over it, is what a tap at its centre hits.
  const switchReachable = () => A.until(`document.querySelector('#secAlerts [data-kind=admin_granted] button')?.click();
    const c=document.querySelector('${followSwitch}');if(!c)return false;c.closest('label').scrollIntoView({block:'center'});
    const r=c.getBoundingClientRect();return c.closest('label').contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))`, 8000);
  const switchSaved = on => A.until(`const c=document.querySelector('${followSwitch}');if(!c||c.disabled||c.checked!==${on})return false;
    return fetch('/api/band/page').then(r=>r.json()).then(d=>d.page.public.follow===${on})`, 10000);
  check(await A.ev(`const c=document.querySelector('${followSwitch}');return !!c&&c.checked&&c.closest('label').offsetWidth>0
    &&c.closest('label').textContent.includes('Fans kunnen ons volgen per e-mail')&&document.documentElement.scrollWidth<=390`), 'at 390 px Bandpagina has the switch Fans kunnen ons volgen per e-mail, on by default');
  check(await switchReachable(), 'at 390 px nothing covers the switch');
  await A.ev(`document.querySelector('${followSwitch}').click()`);
  check(await switchSaved(false), 'one tap at 390 px switches it off for the band');
  check(await A.until(`const n=document.querySelector('#bpFollowBlk [data-follow-off]');return !!n&&n.offsetWidth>0`), 'the block says the form is off and who follows keeps following');
  if (SHOTS) { await switchReachable(); await A.shot(join(SHOTS, 'follow-switch-off-390.png')) }
  await F.send('Page.navigate', { url: BASE + '/p/' + slug });
  check(await F.until(`return document.readyState==='complete'&&!!document.querySelector('h1')&&!document.getElementById('volgForm')`, 8000), 'the fan no longer sees Volg per e-mail on the band page (the one Volgen door may stay for the feed or agenda, M49)');
  const refused = await fetch(BASE + '/p/' + slug + '/volgen', { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Sec-Fetch-Site': 'same-origin' }, body: 'address=fan2%40voorbeeld.nl' });
  check(refused.status === 404, 'a posted form is refused while the band said no', refused.status);
  await A.size(1440, 1000);
  await A.go('/band/bandpagina');
  check(await A.until(`const c=document.querySelector('${followSwitch}');return !!c&&!c.checked&&c.closest('label').offsetWidth>0`, 10000), 'at 1440 px the switch shows off');
  check(await switchReachable(), 'at 1440 px nothing covers the switch');
  if (SHOTS) await A.shot(join(SHOTS, 'follow-switch-off-1440.png'));
  await A.ev(`document.querySelector('${followSwitch}').click()`);
  check(await switchSaved(true), 'at 1440 px the band switches it on again');
  await F.send('Page.navigate', { url: BASE + '/p/' + slug });
  check(await F.until(`return document.readyState==='complete'&&!!document.getElementById('volgForm')&&!!document.getElementById('volgJump')`, 8000), 'the form is back on the band page');

  // ---------- M64: following a musician by e-mail, the band rules ----------
  const ws = (await A.ev(`return (await (await fetch('/api/me')).json()).workspace?.id`));
  check((await call(A, 'PUT', '/api/me/muzikantkaart', { on: true, name: 'Anna Zang', instruments: ['zang'], bands: [ws] })).status === 200, 'Anna has a Muzikantkaart with De Wolven');
  const cardOn = await call(A, 'PUT', '/api/me/muzikantkaart/public', { on: true });
  const mpage = cardOn.j?.public_url;
  check(cardOn.status === 200 && /^\/muzikant\//.test(mpage || ''), 'Anna\'s card has a public page', cardOn.status);
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await F.size(w, h);
    for (const dark of [false, true]) {
      await F.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
      await F.send('Page.navigate', { url: BASE + mpage });
      check(await F.until(`return document.readyState==='complete'&&!!document.getElementById('volgForm')&&document.getElementById('volgForm').getAttribute('action')===${JSON.stringify(mpage + '/volgen')}&&!!document.getElementById('waarspeelt')&&document.documentElement.scrollWidth<=innerWidth+1`, 8000),
        `${w} ${dark ? 'dark' : 'light'}: the musician page has Waar speelt and Volg per e-mail`, await F.ev(`return document.body.innerText.slice(0,300)`));
      if (SHOTS) {
        await F.shot(join(SHOTS, `m64-musician-${w}-${dark ? 'dark' : 'light'}.png`));
        await F.ev(`document.getElementById('volgen').scrollIntoView({block:'center'})`); await sleep(150);
        await F.shot(join(SHOTS, `m64-musician-form-${w}-${dark ? 'dark' : 'light'}.png`));
      }
    }
  }
  await F.send('Emulation.setEmulatedMedia', { features: [] });
  await F.size(390, 844);
  const mhtml = await (await fetch(BASE + mpage)).text();
  check(/property="og:title" content="Anna Zang"/.test(mhtml) && /property="og:image" content="[^"]*\/og\.jpg/.test(mhtml) && !/Oude Haven|Zaal Het Podium/.test(mhtml), 'the musician page has a link preview and never the planner\'s place');
  await F.send('Page.navigate', { url: BASE + mpage });
  await F.until(`return document.readyState==='complete'&&!!document.getElementById('volgForm')`);
  await F.ev(`document.getElementById('volgAddr').value='muziekfan@voorbeeld.nl';document.getElementById('volgForm').requestSubmit()`);
  // The post passes the follow gate first (at least followMinAge, 4 s, plus the proof of work in the page): the
  // same 30 s as the band page's form above.
  check(await F.until(`return document.readyState==='complete'&&!!document.getElementById('volgSent')`, 30000), 'sent from the musician page: confirm from the mail',
    await F.ev(`return location.pathname+location.search+' | '+document.body.innerText.slice(0,200)`).catch(e => String(e)));
  const cardConfirm = await mailTo('muziekfan@voorbeeld.nl', m => !!linkIn(m, '/m/volgm/'));
  check(!!cardConfirm && /Anna Zang/.test(cardConfirm.subject) && !cardConfirm.hdr('List-Unsubscribe') && brandProblems(cardConfirm, BASE).length === 0, 'the confirm mail names the musician, nothing to unsubscribe yet', cardConfirm?.subject);
  check(await open(F, linkIn(cardConfirm, '/m/volgm/')) === 'ask', 'the musician\'s confirm link asks first');
  await F.ev(`document.querySelector('#mailPage button').click()`);
  check(await F.until(`return document.getElementById('mailPage')?.dataset.state==='volgt'`, 8000), 'one tap: the fan follows Anna');
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await A.size(w, h);
    for (const theme of ['light', 'dark']) {
      await A.go('/ik/muzikantkaart');
      await A.ev(`document.documentElement.dataset.theme='${theme}'`);
      // The card editor draws after its own reads (the card, regions, settings): in a loaded run a tap on Eigen werk at once
      // found no tab yet and the check read the hidden Gevonden worden moment (M74). Tap the tab and open the panel once they are there.
      check(await A.until(`const t=document.querySelector('#mkTabs [data-mktab=eigenwerk]');if(!t)return false;if(!t.classList.contains('on'))t.click();
        const d=document.querySelector('#mkPublic');if(!d||!d.offsetWidth)return false;if(!d.open)d.querySelector('summary').click();return d.open`, 10000), `${w} ${theme}: Ik → Muzikantkaart → Eigen werk opens its public card panel`);
      check(await A.until(`const c=document.querySelector('#mkPublic [name=follow]'),n=document.getElementById('mkFollowers');return !!c&&c.checked&&!!n&&n.dataset.followCount==='1'&&!n.textContent.includes('@')&&c.closest('label').offsetWidth>0`, 10000),
        `${w} ${theme}: Ik → Muzikantkaart shows the switch and 1 follower by mail, never the address`, await A.ev(`return document.querySelector('#mkPublic')?.innerText?.slice(0,400)`));
      if (SHOTS) { await A.ev(`document.getElementById('mkFollowers')?.scrollIntoView({block:'center'})`); await sleep(150); await A.shot(join(SHOTS, `m64-card-panel-${w}-${theme}.png`)) }
    }
  }
  check(await publicGig(15, 'Kelder van Piet'), 'a new public gig of Anna\'s band');
  const cardNews = await mailTo('muziekfan@voorbeeld.nl', m => !!linkIn(m, '/m/volgm-stop/'), 30000);
  check(!!cardNews && /Anna Zang/.test(cardNews.subject) && /De Wolven/.test(cardNews.text) && !/Kelder van Piet/.test(cardNews.text) && cardNews.hdr('List-Unsubscribe-Post') === 'List-Unsubscribe=One-Click', 'Anna\'s follower gets the gig, one-click headers, no planner place', cardNews?.subject);
  const cardStop = cardNews && await fetch(cardNews.hdr('List-Unsubscribe').slice(1, -1), { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' });
  check(!!cardStop?.ok && execFileSync('sqlite3', [DB, "SELECT count(*) FROM card_mail_follows"], { encoding: 'utf8' }).trim() === '0', 'one click deletes the musician follower\'s address');
  finish();
} catch (e) { finish(e) }
