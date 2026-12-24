// Browser guard for the one breakpoint set (S97 §5, the band leader's decision
// V3 of 23 Dec 2026, web/src/app/widths.ts). Anna founds a band and runs the
// server. At each width around the three switches (700/701, 1099/1100,
// 1279/1280) the navigation shows one model, never two:
//   - ≤ 700 the bottom bar, Ik's section list, Instellingen's phone tabs
//     (two columns, the groups whole) and Beheer's select;
//   - ≥ 701 the rail, Ik's desk tabs, Instellingen's four tabs in a row with a
//     jump list, Beheer's tabs; at 701 and 720 too (the old 720 seam);
//   - the inspector covers the page up to 1279 and docks beside it from 1280.
// The node test widths.test.ts guards the source; this one guards the result.
// usage: node test/e2e/widths.mjs <baseURL> <newBand> <bin> <db>   (see runner.mjs)
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, NEW, BIN, DB] = process.argv.slice(2);
const SHOTS = process.env.E2E_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const sql = q => execFileSync('sqlite3', ['-cmd', '.timeout 5000', DB, q], { encoding: 'utf8' }).trim();
const cli = (...a) => execFileSync(BIN, ['admin', ...a, '-data', DB], { encoding: 'utf8' }).trim();

try {
  const A = await newPage(BASE);
  await A.join(NEW, 'Anna');
  const me = await A.ev(`return (await (await fetch('/api/me')).json())`);
  cli('grant', '-account', String(me.account));
  // Beheer after days without a fresh sign-in (W27, A1 F22): its confirmation dialog closed, the page itself offers
  // Bevestigen in place, never a trip to another page.
  sql(`UPDATE sessions SET auth_at = unixepoch() - 86400`);
  for (const w of [390, 1440]) {
    await A.size(w, 900);
    await A.go('/beheer');
    const shownNow = await A.until(`for (const d of document.querySelectorAll('dialog[open]')) d.close();
      const s=document.getElementById('admReauth');return !!s&&s.offsetWidth>0&&!!document.getElementById('admReauthGo')?.offsetWidth&&!!s.querySelector('a[href="/ik/account"]')`, 8000);
    check(shownNow, `${w}: Beheer with a stale sign-in shows Bevestigen in place`, await A.ev(`return document.getElementById('admWrap')?.innerText.slice(0,200)`));
    if (SHOTS) { await sleep(300); await A.shot(`${SHOTS}/widths-beheer-reauth-${w}.png`) }
  }
  const shown = sel => `const e=document.querySelector(${JSON.stringify(sel)});return !!e&&e.getClientRects().length>0&&getComputedStyle(e).display!=='none'&&getComputedStyle(e).visibility!=='hidden'`;
  for (const w of [390, 700, 701, 720, 1024, 1099, 1100, 1279, 1280, 1440]) {
    const phone = w <= 700;
    await A.size(w, 900);
    sql(`UPDATE sessions SET auth_at = unixepoch()`); // Beheer asks a fresh sign-in
    // The bar or the rail.
    await A.go('/liedjes');
    await A.until(`return document.getElementById('vSongs').classList.contains('active')`);
    check(await A.ev(`return getComputedStyle(document.querySelector('nav.rail')).flexDirection`) === (phone ? 'row' : 'column'), `${w}: the ${phone ? 'bottom bar' : 'rail'}`);
    // Ik: the section list or the desk tabs, never both.
    await A.go('/ik');
    await A.until(`return document.getElementById('vIk').classList.contains('active')&&!!document.querySelector('#ikOverview .tkop')`);
    await sleep(300);
    const ik = await A.ev(`return {tabs:(${'()=>{' + shown('#ikTabs') + '}'})(),list:!!document.getElementById('ikSecs')&&document.getElementById('ikSecs').getClientRects().length>0}`);
    check(ik.tabs === !phone && ik.list === phone, `${w}: Ik shows ${phone ? 'the section list' : 'the desk tabs'} only`, ik);
    // Instellingen: the same model as Ik at every width (the 701–720 seam is gone).
    await A.go('/ik/instellingen#overal');
    await A.until(`return document.querySelectorAll('#ikSetTabs a').length>0`);
    await sleep(200);
    const set = await A.ev(`const t=document.getElementById('ikSetTabs');return {cols:getComputedStyle(t).gridTemplateColumns.split(' ').length,jump:(()=>{const j=document.getElementById('ikJump');return !!j&&j.getClientRects().length>0&&getComputedStyle(j).display!=='none'})()}`);
    check(set.cols === (phone ? 2 : 4) && set.jump === (!phone && w >= 701), `${w}: Instellingen ${phone ? 'as the phone tabs' : 'as four tabs in a row with the jump list'}`, set);
    // Beheer: the select or the tabs.
    await A.go('/beheer');
    await A.until(`return !!document.querySelector('.admtabs,.admSelect')`, 8000);
    const adm = await A.ev(`return {tabs:(()=>{${shown('.admtabs')}})(),select:(()=>{${shown('.admSelect')}})()}`);
    check(adm.tabs === !phone && adm.select === phone, `${w}: Beheer shows ${phone ? 'the select' : 'the tabs'} only`, adm);
    // The inspector: covering up to 1279, docked from 1280 (the bell opens it).
    if (!phone) {
      await A.go('/liedjes');
      await A.until(`return document.getElementById('vSongs').classList.contains('active')`);
      await A.click('#noticeBtn');
      await A.until(`return !document.getElementById('insp').hidden`);
      const pos = await A.ev(`return getComputedStyle(document.getElementById('insp')).position`);
      check((pos === 'fixed') === (w < 1280), `${w}: the inspector ${w < 1280 ? 'covers the page' : 'docks beside it'}`, pos);
      await A.ev(`document.getElementById('inspX')?.click()`);
    }
    if (SHOTS && [701, 1099, 1100, 1280].includes(w)) { await A.go('/ik/instellingen#overal'); await sleep(400); await A.shot(`${SHOTS}/widths-instellingen-${w}.png`) }
  }

  // The panes (P5b): Liedjes and Setlijsten are one pane up to 1099 and list beside page from 1100;
  // between 701 and 1099 the song carries its own head (back, title, status, ⋯) under the desk top bar,
  // never the desk title row as well; Podium's desk strip (full labels, rare controls behind Meer) from 1280.
  const req = (m, path, body) => `const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(m)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${JSON.stringify(JSON.stringify(body))}});return await r.json()`;
  const song = (await A.ev(req('POST', '/api/songs', { body: 'Title: Breedtewals\nArtist: De Kraaien\n\n[Couplet]\nC        G\nwe lopen door de straat\nAm       F\nen tellen tot de hoek\n' }))).id;
  const set = (await A.ev(req('POST', '/api/setlists', { name: 'Breedteset', items: [{ song }] }))).id;
  const vis = sel => `(()=>{const e=document.querySelector(${JSON.stringify(sel)});return !!e&&e.getClientRects().length>0&&getComputedStyle(e).display!=='none'&&getComputedStyle(e).visibility!=='hidden'&&e.getBoundingClientRect().width>0})()`;
  for (const w of [701, 900, 1024, 1099, 1100, 1279, 1280, 1440]) {
    const wide = w >= 1100;
    await A.size(w, 900);
    await A.go('/liedjes/' + song);
    await A.until(`return document.getElementById('vSongs').classList.contains('has-song')&&!!document.querySelector('#vSongs .ak-page')`, 8000);
    await sleep(300);
    const s = await A.ev(`return {list:${vis('#vSongs .slist')},head:${vis('#vSongs .song>.objhead')},back:${vis('#vSongs .song>.objhead .objback')},more:${vis('#vSongs .song>.objhead .objmore')},
      title:document.querySelector('#vSongs .objhead .objtitle')?.textContent,sBack:${vis('#sBack')},sState:${vis('#sState')},sInfo:${vis('#sInfo')},top:${vis('body>header.top')},rail:getComputedStyle(document.querySelector('nav.rail')).flexDirection}`);
    check(s.list === wide && s.top && s.rail === 'column', `${w}: Liedjes ${wide ? 'shows the list beside the song' : 'is one pane'} under the desk navigation`, s);
    check(wide ? !s.head && s.sState && s.sInfo : s.head && s.back && s.more && s.title === 'Breedtewals' && !s.sBack && !s.sState && !s.sInfo,
      `${w}: the song shows ${wide ? 'the desk title row' : 'its own head (back, title, ⋯) and no desk title row'}`, s);
    if (SHOTS && [900, 1024, 1100].includes(w)) await A.shot(`${SHOTS}/widths-song-${w}.png`);
    await A.go('/setlijsten/' + set);
    await A.until(`return document.getElementById('vSets').classList.contains('has-set')&&!!document.querySelector('#lMain [data-a=playall]')`, 8000);
    const l = await A.ev(`return {list:${vis('#vSets .slist')},back:${vis('#lBack')}}`);
    check(l.list === wide && l.back === !wide, `${w}: Setlijsten ${wide ? 'shows the list beside the set' : 'is one pane with Terug'}`, l);
  }
  // Podium: the phone bar with Meer as a sheet up to 1279, the desk strip from 1280.
  await A.size(1440, 900);
  await A.go('/setlijsten/' + set);
  await A.until(`return !!document.querySelector('#lMain [data-a=playall]')`, 8000);
  await A.click('#lMain [data-a=playall]');
  await A.until(`return !!document.querySelector('#stage.in-set .ak-page')`, 8000);
  for (const w of [1100, 1279, 1280, 1440]) {
    await A.size(w, 900);
    await sleep(400);
    const st = await A.ev(`return {lock:${vis('#stageLockBtn')},more:${vis('#stageMore')},target:document.getElementById('stageMore').getAttribute('aria-controls')}`);
    const desk = w >= 1280;
    check(st.more && st.lock === desk && st.target === (desk ? 'stageDesk' : 'stageTools'), `${w}: Podium shows ${desk ? 'the desk strip' : 'the phone bar with Meer as a sheet'}`, st);
    if (SHOTS) await A.shot(`${SHOTS}/widths-podium-${w}.png`);
  }
  // The bar is a query container for its own labels; a fixed panel inside it (Wisselen's list) still sits on the viewport.
  check(await A.ev(`const d=document.createElement('div');d.style.cssText='position:fixed;top:0;left:0;width:10px;height:10px';document.getElementById('stageStrip').append(d);
    const r=d.getBoundingClientRect();d.remove();return r.top===0&&r.left===0`), 'Podium: a fixed panel inside the bar is placed on the viewport, not the bar');
  // The review set: the song, the set and Podium around each switch, light and dark.
  await A.ev(`document.getElementById('stageX')?.click()`);
  await A.until(`return document.getElementById('stage').hidden`, 5000);
  if (SHOTS) {
    const theme = on => A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: on ? 'dark' : 'light' }] });
    await A.ev(`for (const b of document.querySelectorAll('button')) if (b.textContent.trim() === 'Gezien' && b.offsetWidth) b.click()`); // the admin notice would cover the head
    for (const t of ['light', 'dark']) {
      await theme(t === 'dark');
      for (const w of [390, 900, 1024, 1100, 1220, 1280, 1440]) {
        await A.size(w, w <= 390 ? 844 : 900);
        await A.go('/liedjes/' + song);
        await A.until(`return document.getElementById('vSongs').classList.contains('has-song')&&!!document.querySelector('#vSongs .ak-page')`, 8000);
        await sleep(500); await A.shot(`${SHOTS}/review-song-${w}-${t}.png`);
        await A.go('/setlijsten/' + set);
        await A.until(`return !!document.querySelector('#lMain [data-a=playall]')`, 8000);
        await sleep(300); await A.shot(`${SHOTS}/review-set-${w}-${t}.png`);
        await A.click('#lMain [data-a=playall]');
        await A.until(`return !!document.querySelector('#stage.in-set .ak-page')`, 8000);
        await sleep(500); await A.shot(`${SHOTS}/review-podium-${w}-${t}.png`);
        await A.ev(`document.getElementById('stageX')?.click()`);
        await A.until(`return document.getElementById('stage').hidden`, 5000);
      }
    }
    await theme(false);
  }
} catch (e) { check(false, 'script error: ' + (e?.stack || e)) }
finish();
