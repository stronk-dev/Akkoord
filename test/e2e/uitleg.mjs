// Browser test of Hoe werkt dit? per place (F17, I20 design §7). Anna starts
// an empty band: on her first visit of each place its explanation is open
// (Waarvoor, Wanneer, the points with the real button names, Daarna); once
// seen, the place shows only Hoe werkt dit? (44 px). An empty place keeps the
// short card with the real first action (+ Liedje, Nieuwe setlijst, the first
// message) instead of the thin empty state. Ik → Instellingen → "Uitleg bij
// het eerste bezoek" off: only the button, and on an empty place only the top
// line and the first action. Bas's account existed before this landed (the
// migration wrote it off): he sees only the button. A Tip op het juiste moment
// on Scene → Voor jou wins: never a tip and an explanation at once.
// All at 390 and 1440: nothing overlaps or runs off the screen.
// SHOTS=<dir>: the card, the short card and the button at both widths.
// usage: node test/e2e/uitleg.mjs <baseURL> <newBand> <directInvite> <newBand2> <bin> <db>   (see runner.mjs)
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { page, check, finish, sleep } from './cdp.mjs';
const [BASE, FOUNDER, MEMBER, WIDE, BIN, DB] = process.argv.slice(2);
const nl = JSON.parse(readFileSync(new URL('../../web/i18n/nl.json', import.meta.url), 'utf8'));
const sql = q => execFileSync('sqlite3', [DB, q], { encoding: 'utf8' }).trim();
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const acct = name => sql(`SELECT account_id FROM members WHERE display_name = '${name}' LIMIT 1`);
const NOW = () => Math.floor(Date.now() / 1000);
const SHOTS = process.env.SHOTS;
const plain = s => s.replace(/\*/g, '');
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);

// The box of the place on screen: its mode (open, short, closed) and the words it shows.
const box = p => p.ev(`const h=document.querySelector('main .view.active .helpbox');if(!h||!h.getClientRects().length)return null;
  return {mode:h.dataset.mode,place:h.dataset.place,w:h.querySelector('.helpw')?.textContent.trim()||'',points:h.querySelectorAll('.helpz li').length,
    buttons:[...h.querySelectorAll('button')].filter(b=>b.getClientRects().length).map(b=>b.textContent.trim())}`);
const until = (p, mode, place, ms = 8000) => p.until(`const h=document.querySelector('main .view.active .helpbox');return !!h&&h.getClientRects().length>0&&h.dataset.mode===${JSON.stringify(mode)}&&h.dataset.place===${JSON.stringify(place)}`, ms);
const seen = async p => (await call(p, 'GET', '/api/me/help')).j;
// Nothing overlaps the box or leaves the screen; on a phone every control is 44 px, on a wide screen the card stays at reading width.
const layout = p => p.ev(`const h=document.querySelector('main .view.active .helpbox');if(!h)return 'no box';const r=h.getBoundingClientRect(),phone=innerWidth<700;
  if(r.left<-1||r.right>innerWidth+1)return 'box outside the screen '+Math.round(r.left)+'..'+Math.round(r.right)+' in '+[h.parentElement,h.parentElement?.parentElement].map(e=>e?(e.id||e.className||e.tagName):'').join(' < ')+' w'+innerWidth;
  if(document.scrollingElement.scrollWidth>innerWidth+1)return 'the page scrolls sideways';
  const card=h.querySelector('.helpcard');if(card&&card.getBoundingClientRect().width>721)return 'card wider than 720: '+card.getBoundingClientRect().width;
  for(const b of h.querySelectorAll('button')){if(!b.getClientRects().length)continue;const q=b.getBoundingClientRect();
    if(q.right>innerWidth+1||q.left<-1)return 'button outside: '+b.textContent;
    if((phone||b.classList.contains('helpbtn'))&&(q.height<44||q.width<44))return 'button under 44 px: '+b.textContent.trim()+' '+Math.round(q.width)+'x'+Math.round(q.height)}
  for(const s of h.parentElement.children){if(s===h||!s.getClientRects().length||getComputedStyle(s).position==='fixed')continue;const q=s.getBoundingClientRect();
    if(q.width&&q.height&&q.top<r.bottom-1&&q.bottom>r.top+1&&q.left<r.right-1&&q.right>r.left+1)return 'overlaps '+(s.id||s.className||s.tagName)}
  return 'ok'`);
async function shot(p, name) { if (SHOTS) { await sleep(250); await p.shot(`${SHOTS}/uitleg-${name}.png`) } }

try {
  let anna = null;
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    const A = await page(BASE, { help: true });
    await A.size(w, h);
    await A.join(w === 390 ? FOUNDER : WIDE, w === 390 ? 'Anna' : 'Ada');
    // The first visit: the whole explanation, its real first action, and the thin empty state gone.
    await A.go('/liedjes');
    check(await until(A, 'open', 'liedjes'), `${w}: Liedjes opens its explanation on the first visit`, await box(A));
    let b = await box(A);
    check(b.w === plain(nl['help.liedjes.w']) && b.points === 4, `${w}: Waarvoor in bold and the four points of Liedjes`, b);
    check(b.buttons.includes('+ ' + nl['songs.add']) && b.buttons.includes(nl['help.gotIt']), `${w}: the empty Liedjes offers + Liedje and Begrepen`, b.buttons);
    check(await A.ev(`const e=document.querySelector('#sList .emptyl');return !!e&&!e.querySelector('akkoord-mascot').getClientRects().length&&!!e.querySelector('[data-empty=import]').getClientRects().length`),
      `${w}: the card replaces the empty line, the import button stays`);
    check(await layout(A) === 'ok', `${w}: Liedjes card: nothing overlaps, 44 px, within the screen`, await layout(A));
    await shot(A, `open-${w}`);
    // Seen in the account after a moment: the next visit shows the short card while the place is empty.
    check(await A.until(`return (await (await fetch('/api/me/help')).json()).seen.includes('liedjes')`, 5000), `${w}: the first visit of Liedjes is remembered on the server`);
    await A.go('/liedjes');
    check(await until(A, 'short', 'liedjes'), `${w}: a second visit of the empty Liedjes shows the short card`, await box(A));
    b = await box(A);
    check(b.points === 0 && b.buttons.includes(nl['help.more']) && b.buttons.includes('+ ' + nl['songs.add']), `${w}: short: the top line, + Liedje and Meer uitleg`, b);
    await shot(A, `short-${w}`);
    await A.click('.helpbox [data-help=more]');
    check(await until(A, 'open', 'liedjes'), `${w}: Meer uitleg unfolds the points`);
    await A.click('.helpbox [data-help=first]');
    check(await A.until(`return document.getElementById('sAdd').getAttribute('aria-expanded')==='true'`), `${w}: + Liedje on the card opens the real add menu`);
    await A.ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);

    // A place with content: open once, Begrepen closes it to the button, and it stays closed.
    await A.go('/grepen');
    check(await until(A, 'open', 'grepen'), `${w}: Grepen opens on the first visit`, await box(A));
    check(await layout(A) === 'ok', `${w}: Grepen card layout`, await layout(A));
    await A.click('.helpbox [data-help=got]');
    check(await until(A, 'closed', 'grepen'), `${w}: Begrepen leaves only Hoe werkt dit?`, await box(A));
    check(await layout(A) === 'ok', `${w}: the closed button is 44 px and overlaps nothing`, await layout(A));
    await shot(A, `closed-${w}`);
    await A.go('/grepen');
    check(await until(A, 'closed', 'grepen'), `${w}: the next visit shows only the button`, await box(A));
    await A.click('.helpbox [data-help=open]');
    check(await until(A, 'open', 'grepen'), `${w}: Hoe werkt dit? opens the explanation again`);

    // Overleg in a new band: no "Begin maar", the card with the first message.
    await A.go('/overleg');
    check(await until(A, 'open', 'overleg', 10000), `${w}: Overleg opens its explanation`, await box(A));
    check(await A.ev(`return !document.querySelector('main .view.active').textContent.includes('Begin maar')`), `${w}: no "Begin maar" in Overleg`);
    if (await A.ev(`return !!document.querySelector('.tkmain .cvempty')`)) {
      check((await box(A)).buttons.includes(nl['help.firstMessage']), `${w}: an empty channel offers the first message`, await box(A));
      await A.click('.helpbox [data-help=first]');
      check(await A.until(`return document.activeElement?.tagName==='TEXTAREA'`), `${w}: Schrijf het eerste bericht puts the cursor in the composer`);
    }
    check(await layout(A) === 'ok', `${w}: Overleg card layout`, await layout(A));

    // Each place of the band, Ik and Agenda: open once with its own words, within the screen.
    // Vandaag first shows the tour's line (I20 §5.1): one explanation per screen, so its card waits;
    // once the line is wiped away, the next visit opens it.
    await A.go('/vandaag');
    if (await A.until(`return !!document.querySelector('#vToday.active #tourLine')`, 8000)) {
      check(await A.until(`const h=document.querySelector('#vToday.active .helpbox');return !document.querySelector('#vToday.active .helpbox:not([data-mode=closed])')&&(!h||h.dataset.mode==='closed')`, 6000), `${w}: with the tour's line on Vandaag its explanation waits (closed in the head, or only in Hulp)`, await box(A));
      await A.click('#vToday.active #tourLine .tlX');
      await A.until(`return !document.querySelector('#tourLine')`, 6000);
    }
    for (const [path, id] of [['/vandaag', 'vandaag'], ['/oefenen', 'oefenen'], ['/agenda', 'agenda'], ['/band/leden', 'bandLeden'], ['/band/pot', 'bandPot'], ['/ik/agenda', 'ikAgenda'], ['/ik/invalwerk', 'ikInvalwerk']]) {
      if (path === '/vandaag') await A.go('/liedjes'); // a new visit of Vandaag
      await A.go(path);
      const ok = await until(A, 'open', id, 10000);
      check(ok, `${w}: ${path} opens "${plain(nl[`help.${id}.w`])}"`, await box(A));
      if (ok) check(await layout(A) === 'ok', `${w}: ${path} layout`, await layout(A));
    }

    // The setting off: only the button, and an empty place only its top line and first action.
    await A.go('/ik/instellingen#meldingen');
    check(await A.until(`return !!document.querySelector('[data-field=help] [data-help-auto="0"]')`), `${w}: Ik → Instellingen has "${nl['help.setting']}"`);
    check(await A.ev(`return document.querySelector('[data-field=help]').textContent.includes(${JSON.stringify(nl['help.setting'])})&&!!document.querySelector('[data-field=moments]')`), `${w}: the setting sits next to Tips op het juiste moment`);
    await A.click('[data-field=help] [data-help-auto="0"]');
    check(await A.until(`return (await (await fetch('/api/me/help')).json()).auto===false`), `${w}: Uit is saved in the account`);
    await A.go('/setlijsten');
    check(await until(A, 'short', 'setlijsten'), `${w}: with the setting off an empty Setlijsten shows the short card`, await box(A));
    b = await box(A);
    check(b.buttons.includes(nl['tour.newSet']) && b.points === 0, `${w}: Nieuwe setlijst on the short card`, b);
    check(await A.ev(`return !document.querySelector('#lList>p.pad')?.getClientRects().length`), `${w}: the thin "Nog geen setlijsten" line is replaced`);
    await A.go('/band/spullen');
    check(await until(A, 'closed', 'bandSpullen'), `${w}: with the setting off a first visit shows only the button`, await box(A));
    await A.go('/ik/instellingen#meldingen');
    await A.until(`return !!document.querySelector('[data-field=help] [data-help-auto="1"]')`);
    await A.click('[data-field=help] [data-help-auto="1"]');
    check(await A.until(`return (await (await fetch('/api/me/help')).json()).auto===true`), `${w}: Aan again`);
    if (w === 390) anna = A; else await A.closeTab();
  }

  // ---------- an account from before: only the button ----------
  const B = await page(BASE, { help: true });
  await B.size(390, 844);
  await B.join(MEMBER, 'Bas');
  sql(`INSERT OR REPLACE INTO help_pref(account_id, auto, at) VALUES (${acct('Bas')}, 0, ${Date.now()})`); // what migration help_seen writes for accounts that existed
  await B.go('/vandaag'); // a fresh load reads the account's state
  check(await until(B, 'closed', 'vandaag'), 'an existing account sees only Hoe werkt dit? on Vandaag', await box(B));
  await B.go('/grepen');
  check(await until(B, 'closed', 'grepen'), 'an existing account sees only the button on Grepen', await box(B));
  check(!(await seen(B)).seen.includes('grepen'), 'nothing was marked seen for the existing account');
  await B.click('.helpbox [data-help=open]');
  check(await until(B, 'open', 'grepen'), 'the existing account opens the explanation with one tap');

  // ---------- a tip on the page wins ----------
  // Bas left Anna's band a day ago: Anna gets the member_left tip on Scene → Voor jou,
  // a place she has not visited yet. The explanation waits; a tap on Hoe werkt dit? sets the tip aside until Begrepen.
  const A = anna;
  for (const n of ['Anna', 'Bas']) cli('trust', '-account', acct(n), '-lift-probation');
  sql(`UPDATE workspaces SET created_at = ${NOW() - 21 * 86400}; UPDATE members SET created_at = ${NOW() - 21 * 86400};`);
  const bas = (await call(B, 'GET', '/api/me')).j.id;
  check((await call(A, 'DELETE', `/api/members/${bas}`)).status < 300, 'setup: Anna removes Bas');
  sql(`UPDATE members SET removed_at = ${NOW() - 25 * 3600} WHERE id = ${bas}`);
  await A.go('/scene');
  const tip = `!!document.querySelector('main .view.active .momc')?.getClientRects().length`;
  const both = `const h=document.querySelector('main .view.active .helpbox');return !!h&&h.getClientRects().length>0&&h.dataset.mode!=='closed'&&${tip}`;
  check(await A.until(`return ${tip}`, 10000), 'setup: the member_left tip on Voor jou');
  let together = false;
  for (let i = 0; i < 12; i++) { if (await A.ev(both)) together = true; await sleep(250) }
  check(!together, 'never a tip and an open explanation at the same time', await box(A));
  check(await until(A, 'closed', 'sceneVoorJou'), 'with a tip on the page the explanation waits behind Hoe werkt dit?', await box(A));
  await A.click('.helpbox [data-help=open]');
  check(await until(A, 'open', 'sceneVoorJou'), 'a tap opens the explanation of Voor jou');
  check(!(await A.ev(`return ${tip}`)), 'the tip steps aside while the explanation is open');
  check(await layout(A) === 'ok', 'Voor jou card layout at 390', await layout(A));
  await A.click('.helpbox [data-help=got]');
  check(await A.until(`return ${tip}`) && await until(A, 'closed', 'sceneVoorJou'), 'after Begrepen the tip is back and the explanation is the button');
} catch (e) {
  check(false, 'script error: ' + (e?.stack || e));
}
finish();
