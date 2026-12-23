// Browser test of the trust layer (docs/DESIGN.md §10.5):
// contact requests (a new account is refused; beheer lifts the probation in
// /beheer; a request is accepted ("Met onze bands" in the chooser) into a shared space, another ignored, a third
// blocked, none of which the sender can tell apart); a new account cannot post
// a link in a shared space; Melden with picked earlier messages (to beheer
// alone outside a plein, E63) → the report in
// /beheer → Verbergen → the author gets the explanation and the message shows
// as hidden; minimum age 16: an old "jonger dan 16" mark no longer takes a
// member off the band card, and a report "Jonger dan 16" lets the admin
// remove the account; admin routes are 404 for others.
// usage: node test/e2e/trust.mjs <baseURL> <Wolven invite> <Kraaien invite> <Uilen invite> <Wolven direct> <Wolven direct> <akkoord binary> <db>
import { execFileSync } from 'node:child_process';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, INV_W, INV_K, INV_U, DIR_W1, DIR_W2, BIN, DB] = process.argv.slice(2);
const page = () => newPage(BASE);
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const acct = name => /^(\d+)\s/m.exec(cli('list', '-q', name).split('\n').slice(1).find(l => l.includes(name)) ?? '')?.[1];
const toast = (p, re) => p.until(`const t=document.getElementById('toast');return t&&${re}.test(t.textContent)&&t.textContent`);
const privacy = p => p.ev(`return (await fetch('/api/me/privacy')).json()`);
const sql1 = q => execFileSync('sqlite3', [DB, q], { encoding: 'utf8' }).trim();

/** Open the Wolven band card and send a contact request to `who` from the UI. */
async function contact(p, band, who, text) {
  await p.go(`/scene/bands/${band}`);
  await p.until(`return [...document.querySelectorAll('#tCardPeople [data-person]')].some(li=>li.textContent.includes(${JSON.stringify(who)}))`);
  await p.ev(`[...document.querySelectorAll('#tCardPeople [data-person]')].find(li=>li.textContent.includes(${JSON.stringify(who)})).querySelector('[data-a=contact]').click()`);
  await p.until(`return !!document.querySelector('#tContact textarea')`);
  await p.type('#tContact textarea', text);
  await p.ev(`document.getElementById('tContact').requestSubmit()`);
}

try {
  const A = await page(), J = await page(), M = await page(), K = await page(), U = await page();
  await A.join(INV_W, 'Anna');
  await J.join(DIR_W1, 'Joris');
  await M.join(DIR_W2, 'Mia');
  await K.join(INV_K, 'Kees');
  await U.join(INV_U, 'Uma');
  cli('grant', '-account', acct('Anna'));

  // ---- Wolven is listed; Joris, Mia and Anna choose to be findable ----
  check((await call(A, 'PUT', '/api/directory/profile', { listed: true, city: 'Utrecht', style: 'Folk' })).status === 200, 'setup: Wolven is in the band directory');
  await J.go('/ik/privacy');
  check(await J.until(`return document.getElementById('vIk').classList.contains('active')&&!!document.getElementById('pvFind')`), 'Ik → Privacy opens at /ik/privacy');
  check(await J.ev(`return !!document.getElementById('pvProbation')`), 'Privacy: a new account sees its probation');
  await J.ev(`const c=document.getElementById('pvFind');c.checked=true;c.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await J.until(`return (await (await fetch('/api/me/privacy')).json()).privacy.findable`), 'Privacy: Joris makes himself findable');
  await call(M, 'PUT', '/api/me/privacy', { findable: true });
  await call(A, 'PUT', '/api/me/privacy', { findable: true });

  // ---- probation: Kees (new) cannot send a request; beheer lifts it in /beheer ----
  await contact(K, 1, 'Joris', 'Hoi Joris, wij zoeken een bassist.');
  check(await toast(K, /proeftijd/), 'probation: a new account cannot send a contact request (it says why)', await K.ev(`return document.getElementById('toast')?.textContent`));
  check((await privacy(J)).incoming.length === 0, 'probation: nothing reached Joris');
  await A.go('/beheer');
  await A.until(`return !!document.querySelector('#admWrap [data-tab=mensen]')`);
  await A.ev(`document.querySelector('#admWrap [data-tab=mensen]').click()`);
  await A.until(`return !!document.getElementById('admAcctQ')`);
  await A.type('#admAcctQ [name=q]', 'Kees');
  await A.ev(`document.getElementById('admAcctQ').requestSubmit()`);
  check(await A.until(`return document.querySelectorAll('#admAccts [data-acct]').length===1&&!!document.querySelector('#admAccts [data-lift]')&&document.querySelector('#admAccts [data-trust]')?.textContent.includes('proeftijd')`), 'beheer: the account shows its probation', await A.ev(`return document.getElementById('admAccts')?.textContent`));
  await A.ev(`document.querySelector('#admAccts [data-lift]').click()`);
  check(await A.until(`return !document.querySelector('#admAccts [data-lift]')`), 'beheer: Proeftijd opheffen');

  // ---- request → accept: a shared space with the request as first message ----
  await contact(K, 1, 'Joris', 'Hoi Joris, wij zoeken een bassist.');
  check(await toast(K, /Verstuurd/), 'contact: Kees sends Joris a request');
  await J.go('/ik/privacy');
  check(await J.until(`return !!document.getElementById('pvOpen')&&!document.querySelector('#ikPrivacy [data-contact]')`), 'Privacy keeps the switch without request messages');
  const alert = '#secAlerts [data-kind=contact_request] [data-go="/overleg/inbox#pvIn"]';
  check(await J.until(`return !!document.querySelector('${alert}')`), 'contact: the notice points to the inbox');
  await J.click(alert);
  check(await J.until(`return location.pathname.endsWith('/overleg/inbox')&&document.querySelector('#talkIndex > :first-child #pvRequests')?.textContent==='Verzoeken (1)'&&document.querySelector('#pvIn')?.textContent.includes('Kees · Kraaien')&&document.querySelector('#pvIn').textContent.includes('bassist')`), 'contact: the notice opens the request above the list');
  await J.ev(`document.querySelector('#pvIn [data-pv=accept]').click()`);
  // Accepting asks how to go on (gesprek.ts); Joris picks "Met onze bands" (gesprek.mjs covers "Alleen wij tweeën").
  check(await J.until(`return document.querySelector('.pairdlg .pairpick input:checked')?.value==='pair'`), 'accept: the chooser opens, "Alleen wij tweeën" chosen');
  await J.ev(`document.querySelector('.pairdlg input[value=bands]').click();document.querySelector('.pairdlg form').requestSubmit()`);
  const sp = await J.until(`return /^\\/overleg\\/ruimte\\/(\\d+)/.exec(location.pathname.replace(/^\\/b\\/[^/]+/,''))?.[1]`);
  check(!!sp, 'accept: Joris lands in a new shared space', await J.ev(`return location.pathname`));
  const conv = await J.until(`return (await (await fetch('/api/convs?space=${sp}&kind=channel')).json())?.[0]?.id`);
  const first = await J.until(`return (await (await fetch('/api/convs/${conv}/messages')).json()).messages?.[0]?.body`);
  check(/bassist/.test(first || ''), 'accept: the request is the first message of the space', first);

  // ---- probation: Joris (still new) cannot post a link in the shared space ----
  await J.go(`/overleg/${conv}`);
  await J.until(`return !!document.querySelector('.cvf textarea')`);
  await J.type('.cvf textarea', 'Kijk eens https://example.com/demo');
  await J.ev(`document.querySelector('.cvf').requestSubmit()`);
  check(await toast(J, /proeftijd/), 'probation: a new account cannot post a link in a shared space', await J.ev(`return document.getElementById('toast')?.textContent`));
  const msgs = await J.ev(`return (await (await fetch('/api/convs/${conv}/messages')).json()).messages.map(m=>m.body)`);
  check(!msgs.some(b => b.includes('example.com')), 'probation: the link was not posted', msgs);

  // ---- ignore: Uma asks Anna; Anna ignores; Uma's side looks unchanged ----
  cli('trust', '-account', acct('Uma'), '-lift-probation');
  await contact(U, 1, 'Anna', 'Hallo Anna, zin in een jam?');
  check(await toast(U, /Verstuurd/), 'contact: Uma sends Anna a request');
  cli('trust', '-account', acct('Anna'), '-lift-probation');
  await A.go('/scene');
  check(await A.until(`return document.querySelector('#scWait a[href$="#pvIn"]')?.textContent.includes('Uma')`), 'Voor jou: an incoming contact request after probation');
  await A.click('#scWait a[href$="#pvIn"]');
  check(await A.until(`return !!document.querySelector('#pvIn [data-pv=ignore]')`), 'the request opens the existing response controls');
  await A.ev(`document.querySelector('#pvIn [data-pv=ignore]').click()`);
  check(await A.until(`return !document.querySelector('#pvIn [data-pv=ignore]')`), 'ignore: the request is gone for Anna');
  const uo = (await privacy(U)).outgoing;
  check(uo.length === 1 && uo[0].state === 'pending', 'ignore: Uma cannot tell (still "verstuurd")', uo);

  // ---- block: Uma asks Joris; Joris blocks; Uma cannot tell; listed under Geblokkeerd ----
  await contact(U, 1, 'Joris', 'Hoi Joris, speel je ook in de zomer?');
  check(await toast(U, /Verstuurd/), 'contact: Uma sends Joris a request');
  await J.go('/overleg/inbox');
  await J.until(`return [...document.querySelectorAll('#pvIn [data-contact]')].some(li=>li.textContent.includes('Uma'))`);
  await J.ev(`const b=[...document.querySelectorAll('#pvIn [data-contact]')].find(li=>li.textContent.includes('Uma')).querySelector('[data-pv=block]');b.click();b.click()`);
  check(await J.until(`return !document.querySelector('#pvIn [data-contact]')`), 'blocking removes the request from the inbox');
  await J.go('/ik/privacy');
  check(await J.until(`return document.querySelector('#pvBlocks')?.textContent.includes('Uma')`), 'block: Uma is under Geblokkeerd');
  const uo2 = (await privacy(U)).outgoing;
  check(uo2.length === 2 && uo2.every(c => c.state === 'pending'), 'block: Uma cannot tell (both still "verstuurd")', uo2);
  await U.go('/scene/bands/1');
  check(await U.until(`return [...document.querySelectorAll('#tCardPeople [data-person]')].find(li=>li.textContent.includes('Joris'))?.textContent.includes('Verzoek verstuurd')`), 'block: Uma still sees Joris on the band card, "Verzoek verstuurd"');
  check((await privacy(J)).incoming.length === 0, 'block: nothing more reaches Joris');

  // ---- Melden: Kees posts spam; Joris reports with an earlier message picked ----
  await call(K, 'POST', `/api/convs/${conv}/messages`, { text: 'Hoi allemaal' });
  const spam = await call(K, 'POST', `/api/convs/${conv}/messages`, { text: 'Koop nu 1000 volgers via https://volgers.example' });
  check(spam.status === 201 || spam.status === 200, 'setup: Kees (probation lifted) posts a link', spam);
  await J.go(`/overleg/${conv}`);
  await J.until(`return !!document.getElementById('m${spam.j.id}')`);
  await J.ev(`const el=document.querySelector('#m${spam.j.id} .cvmb')||document.getElementById('m${spam.j.id}');const r=el.getBoundingClientRect();el.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+5,clientY:r.top+5}))`);
  const items = await J.until(`const m=document.querySelector('[role=menu]');return m&&[...m.querySelectorAll('[role=menuitem]')].map(x=>x.textContent.trim())`);
  check(items?.some(t => t.startsWith('Melden')) && items.some(t => t.startsWith('Blokkeren')), 'Melden: the message menu offers Melden and Blokkeren', items);
  await J.ev(`[...document.querySelectorAll('[role=menu] [role=menuitem]')].find(x=>x.textContent.trim().startsWith('Melden')).click()`);
  check(await J.until(`return !!document.querySelector('#reportDlg [name=ctx]')`), 'Melden: the dialog offers earlier messages to send along');
  // Outside a plein the report goes to beheer alone (E63: a plein's reports reach its moderators too, pleinen.mjs).
  check(await J.ev(`const t=document.querySelector('#reportDlg form > p.small')?.textContent??'';return t.includes('beheerders van deze server')&&!t.includes('moderatoren')`), 'Melden: in a space the dialog names beheer only', await J.ev(`return document.querySelector('#reportDlg form > p.small')?.textContent`));
  await J.ev(`document.querySelector('#reportDlg [name=cat][value=spam]').checked=true;const c=[...document.querySelectorAll('#reportDlg .rpm')].find(l=>l.textContent.includes('Hoi allemaal'));c.querySelector('input').checked=true;document.querySelector('#reportDlg textarea').value='Reclame'`);
  await J.ev(`document.getElementById('reportSend').click()`);
  check(await toast(J, /Gemeld\. Beheer kijkt ernaar/), 'Melden: sent, to beheer');

  // ---- /beheer → Meldingen: only the snapshot; Verbergen; Kees gets the explanation ----
  check((await call(J, 'GET', '/api/admin/reports')).status === 404, 'admin routes: 404 for a non-admin');
  await A.go('/beheer');
  await A.until(`return !!document.querySelector('#admWrap [data-tab=moderatie]')`);
  check(await A.ev(`return document.querySelector('#admWrap [data-tab=moderatie]').textContent.includes('1')`), 'beheer: Meldingen shows a count');
  await A.ev(`document.querySelector('#admWrap [data-tab=moderatie]').click()`);
  const card = await A.until(`return document.querySelector('#admReports [data-report-card]')?.textContent`);
  check(/volgers/.test(card) && /Hoi allemaal/.test(card) && !/bassist/.test(card), 'beheer: the report shows the reported message and the picked one, nothing else', card);
  check(/Spam/.test(card) && /Joris/.test(card), 'beheer: category and reporter', card);
  check(!(await A.ev(`return !!document.querySelector('#admReports [data-report-plein]')`)), 'beheer: a report from a space names no plein');
  await A.type('#admReports [data-why]', 'Reclame voor volgers');
  await A.ev(`document.querySelector('#admReports [data-act=hide]').click()`);
  check(await A.until(`return !!document.getElementById('admReports')&&!document.querySelector('#admReports [data-report-card]')`),'beheer: the report is handled');
  await A.click('[data-view=geschiedenis]');
  check(await A.until(`return document.getElementById('admModLog')?.textContent.includes('verborgen')`),'beheer: the hide is in the combined moderation history');
  await K.go('/');
  const note = await K.until(`return document.querySelector('#secAlerts [data-kind=mod_action]')?.textContent`);
  check(/Beheer heeft/.test(note || '') && /Spam/i.test(note) && /Reclame voor volgers/.test(note) && /bezwaar|niet mee eens/i.test(note) && !/Joris/.test(note), 'explanation: Kees gets what, why, the rule and how to object (not who reported)', note);
  await J.go(`/overleg/${conv}`);
  check(await J.until(`return document.querySelector('#m${spam.j.id}')?.textContent.includes('Verborgen door beheer')`), 'hidden: the message shows as hidden by beheer');

  // Coffee from a visible musician card opens just a personal conversation.
  for (const [page, name] of [[A, 'Anna'], [U, 'Uma']]) {
    const saved = await call(page, 'PUT', '/api/me/muzikantkaart', { on: true, name, instruments: ['bas'], region: 'utrecht' });
    check(saved.status === 200, 'coffee: visible card for ' + name);
  }
  const recipient = (await call(U, 'GET', '/api/me/muzikantkaart')).j.card.id;
  await A.size(390, 844);
  await A.go('/scene/muzikanten/' + recipient);
  check(await A.until(`return !!document.querySelector('#mpPage [data-coffee]')`), 'coffee: offered after probation');
  await A.click('#mpPage [data-coffee]');
  check(await A.until(`const d=document.querySelector('#coffeeDlg[open]');return !!d && d.scrollWidth<=d.clientWidth+1 && d.querySelector('textarea').value.includes('koffie te drinken')`), 'coffee: a draft fits a phone');
  await A.ev(`document.querySelector('#coffeeForm select').value='weekend'`);
  await A.click('#coffeeForm [type=submit]');
  check(await toast(A, /Verstuurd/), 'coffee: invitation sent');
  await U.size(390, 844);
  await U.go('/ik/privacy#pvIn'); // old notification
  check(await U.until(`const box=document.querySelector('#inboxRequests');return location.pathname.endsWith('/overleg/inbox')&&box?.querySelector('#pvIn')&&box.scrollWidth<=box.clientWidth+1`), 'the old Privacy link opens the inbox and coffee actions fit a phone');
  check(await U.until(`const row=document.querySelector('#pvIn [data-kind=coffee]');return row?.textContent.includes('In het weekend') && !!row.querySelector('a[href^="/scene/muzikanten/"]') && !!row.querySelector('[data-report=coffee]')`), 'coffee: the inbox includes the preference, card and report button');
  await U.click('#pvIn [data-kind=coffee] [data-pv=accept]');
  check(await U.until(`return location.pathname.includes('/overleg/') && !document.querySelector('.pairdlg[open]') && document.body.textContent.includes('Jullie wilden koffie drinken')`), 'coffee: accept opens a one-on-one directly');
  await A.size(1440, 900);
  await U.size(1440, 900);
  await U.go('/overleg/inbox#pvOut');
  check(await U.until(`return document.querySelectorAll('#inboxRequests details[open] [data-pv=withdraw]').length===2 && !document.querySelector('#pvOut [data-state=blocked], #pvOut [data-state=ignored]')`), 'outgoing requests can be withdrawn without revealing refusals');
  await U.click('#pvOut [data-pv=withdraw]');
  check(await U.until(`return document.querySelectorAll('#pvOut [data-pv=withdraw]').length===1`), 'withdrawing one keeps the list open');

  // ---- minimum age 16 (U12): no mark on Band → Leden; an old one hides nobody ----
  await A.go('/band/leden');
  const mia = await A.until(`return (await (await fetch('/api/members')).json()).find(m=>m.name==='Mia')?.id`);
  await A.until(`return document.querySelectorAll('.members [data-tier-of], .members .mtier').length>0`);
  check(await A.ev(`return !document.querySelector('[data-minor-of]')&&!/Jonger dan 16/.test(document.querySelector('.members')?.textContent??'')`), 'Band → Leden: no "Jonger dan 16" mark any more');
  execFileSync('sqlite3', [DB, `UPDATE members SET minor = 1 WHERE display_name = 'Mia'`]);
  const after = await U.ev(`return (await (await fetch('/api/directory/1/people')).json()).map(x=>x.name)`);
  check(after.includes('Mia'), 'old mark: Mia stays on the band card', after);
  await M.go('/ik/privacy');
  check(await M.until(`return !!document.getElementById('pvOpen')`) && await M.ev(`return !document.getElementById('pvMinor')&&!document.getElementById('pvFind').disabled`), 'old mark: Ik → Privacy says nothing about it');
  // Reported as younger than 16: Beheer removes the account (as Account verwijderen).
  check((await call(A, 'POST', '/api/reports', { kind: 'member', id: mia, category: 'jonger16' })).status === 201, 'Melden: "Jonger dan 16"');
  await A.go('/beheer');
  await A.until(`return !!document.querySelector('#admWrap [data-tab=moderatie]')`);
  await A.ev(`document.querySelector('#admWrap [data-tab=moderatie]').click()`);
  check(await A.until(`return /Jonger dan 16/.test(document.querySelector('#admReports [data-report-card]')?.textContent??'')&&!!document.querySelector('#admReports [data-act=remove]')`), 'beheer: the report offers "Account verwijderen…"');
  await A.ev(`document.querySelector('#admReports [data-act=remove]').click()`);
  await A.until(`return !!document.querySelector('dialog.dlg[open] .pri')`);
  await A.ev(`document.querySelector('dialog.dlg[open] .pri').click()`);
  check(await toast(A, /account is verwijderd/), 'beheer: the account is removed');
  check(await M.until(`return (await fetch('/api/me')).status===401`), 'removed: Mia is signed out everywhere');
  check(sql1(`SELECT deleted_at IS NOT NULL FROM accounts WHERE id = (SELECT account_id FROM members WHERE display_name = 'Mia')`) === '1', 'removed: the account is marked deleted');

  // The card stays available when someone leaves their only band.
  const joris = (await call(J, 'GET', '/api/me')).j.id;
  // Both changes can reload an open band workspace on a live update.
  await J.send('Page.navigate', { url: BASE + '/healthz' });
  check(await J.until("return location.pathname==='/healthz' && document.readyState==='complete'"), 'setup: pause the live subscription');
  check((await call(A, 'PUT', `/api/members/${joris}/tier`, { tier: 'aanhang' })).status === 200, 'setup: switch to following the band');
  check((await call(J, 'POST', '/api/band/leave')).status === 200, 'setup: leave the last band');
  await J.size(390, 844);
  await J.go('/ik/muzikantkaart');
  check((await call(J, 'PUT', '/api/me/muzikantkaart', { on: true, name: 'Joris', instruments: ['bas'], region: 'utrecht' })).status === 200, 'no band: a visible musician card');
  const cardID = (await call(J, 'GET', '/api/me/muzikantkaart')).j.card.id;
  const message = 'Speel je mee? <b>Bas</b>';
  check((await call(A, 'POST', '/api/contact', { card: cardID, text: message })).status === 201, 'a musician sends a message from the card');
  await J.go('/');
  const row = '#vToday a[data-kind=contact][href$="/overleg/inbox#pvIn"]';
  check(await J.until(`return !!document.querySelector('${row}')`), 'no band: Te doen links to the inbox');
  await J.click(row);
  check(await J.until(`const note=document.querySelector('#pvIn .pvtext');return note?.textContent===${JSON.stringify(message)}&&!note.children.length&&!document.querySelector('#tkInboxAdd')`), 'no band: plain text, no band controls');
  await J.click('#pvIn [data-pv=accept]');
  check(await J.until(`return /\\/overleg\\/\\d+$/.test(location.pathname)&&!document.querySelector('.pairdlg[open]')&&document.querySelector('#tConv')?.textContent.includes('Speel je mee')`), 'no band: accepting opens a direct conversation with the message');
  await J.go('/overleg/inbox');
  check(await J.until(`return !!document.querySelector('#talkIndex .jcard a.tkix[href*="/overleg/"]')&&!document.querySelector('#pvIn [data-contact]')`), 'no band: the conversation replaces the request');
} catch (e) { finish(e) }
finish();
