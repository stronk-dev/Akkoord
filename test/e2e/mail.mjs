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
  for (const name of ['notices', 'digest', 'recovery', 'organisers']) { // a live admin event may redraw the tab in between: wait for the box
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
  check(await L.ev(`return /Nooit songteksten/.test(document.getElementById('ikMail').textContent)`), 'it says mails never hold lyrics or message text');
  await L.ev(`const c=document.querySelector('#ntGrid [data-mailkind=talk]');c.checked=true;c.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await L.until(`return (await (await fetch('/api/mail')).json()).kinds.includes('talk')`), 'Overleg switched on');
  check(await L.until(`return !!document.querySelector('#ntGrid [data-ntstd=mail]')&&/e-mail 4/.test(document.querySelector('[data-row=soorten] .srv').textContent)`), 'not the default any more: Herstel for e-mail, the row says e-mail 4');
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
  check(await J.until(`return /Bevestigd/.test(document.getElementById('aMail')?.textContent||'')&&/Via e-mail/.test(document.getElementById('aMail').textContent)`, 8000), 'aanhang: Ik → Account shows the confirmed address and the way back in');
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
  finish();
} catch (e) { finish(e) }
