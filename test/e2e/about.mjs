// Browser test of Over Akkoord, Beloftes, Wat is nieuw and the bars
// (docs/UX.md §4k): the version and (once set in /beheer) the operator on
// Over Akkoord; Steun hides when the admin turns it off; /afspraken signed
// out; "Nieuw in Akkoord" once after a changelog change (simulated by an
// older last-seen id), never on a first visit; the broadcast bar from
// /beheer (live and for signed-out visitors) and from the CLI (deploy.sh);
// the reload bar when the page's build differs from the server's. Ik in the
// rail (lit on /ik/*, under Meer on a phone) and the short avatar menu with
// its Wat is nieuw dot; Over Akkoord at the bottom of the Ik page.
// usage: node test/e2e/about.mjs <baseURL> <setup invite> <direct invite> <akkoord binary> <db>   (see run.sh)
import { execFileSync } from 'node:child_process';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, INV, INV2, BIN, DB] = process.argv.slice(2);
const page = () => newPage(BASE);
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const path = `return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')`;
const SHOTS = process.env.SHOTS || process.env.E2E_SHOTS; // optional folder for screenshots
const shot = async (p, name) => { if (SHOTS) { await sleep(250); await p.shot(`${SHOTS}/${name}.png`) } };
const shown = id => `const e=document.getElementById(${JSON.stringify(id)});return !!e&&!e.hidden&&e.getBoundingClientRect().height>0`;

try {
  const A = await page(), B = await page(), P = await page();
  await A.join(INV, 'Anna');
  const id = /^(\d+)\s/m.exec(cli('list', '-q', 'Anna').split('\n').slice(1).find(l => l.includes('Anna')) ?? '')?.[1];
  cli('grant', '-account', id);
  const version = (await (await fetch(BASE + '/api/status')).json()).version;
  const health = await (await fetch(BASE + '/healthz')).text();
  check(!!version && health === `ok ${version}\n`, '/healthz and /api/status carry the version', [health, version]);

  // ---- Ik in the rail; the avatar menu is short (Ik in the rail, 16 Dec) ----
  await A.size(1440, 900);
  await A.go('/liedjes');
  if (await A.until(`return !!document.querySelector('[data-seen]')`, 2000)) { await A.click('[data-seen]'); await sleep(300) } // the admin grant's security notice
  check(await A.until(`const a=document.querySelector('nav.rail a[data-nav=ik]');return !!a&&a.offsetWidth>0&&!!a.querySelector('.railav .av')&&a.lastChild.textContent.trim()==='Ik'`), 'rail: an Ik item with your own picture');
  check(await A.ev(`const r=[...document.querySelectorAll('nav.rail a[data-nav]')].filter(a=>a.offsetWidth);return r[r.length-1]?.dataset.nav==='ik'&&r[r.length-1].getBoundingClientRect().top-r[r.length-2].getBoundingClientRect().bottom>40`), 'rail: Ik sits at the bottom, apart from the band\'s items');
  await A.click('nav.rail a[data-nav=ik]');
  check(await A.until(`return document.getElementById('vIk').classList.contains('active')&&document.querySelector('nav.rail a[data-nav=ik]').classList.contains('on')`), 'rail: Ik opens /ik and is lit', await A.ev(path));
  check(JSON.stringify(await A.until(`const l=[...document.querySelectorAll('#ikTabs a')].filter(a=>!a.hidden).map(a=>a.textContent.trim());return l.length===7&&l`, 4000) || await A.ev(`return [...document.querySelectorAll('#ikTabs a')].filter(a=>!a.hidden).map(a=>a.textContent.trim())`)) === JSON.stringify(['Overzicht', 'Mijn agenda', 'Mijn geld', 'Muzikantkaart', 'Uitnodigen', 'Mijn opnames', 'Instellingen']), 'Ik: the tabs in the decided order (Uitnodigen: SC08; Mijn opnames as on a phone, M69)', await A.ev(`return [...document.querySelectorAll('#ikTabs a')].map(a=>a.textContent.trim())`));
  await A.go('/ik/agenda');
  check(await A.until(`return document.querySelector('nav.rail a[data-nav=ik]').classList.contains('on')&&document.querySelector('nav.rail a.on')?.dataset.nav==='ik'&&document.querySelector('#ikTabs a.on')?.dataset.tab==='agenda'`), 'rail: Ik is lit on /ik/agenda');
  await A.ev(`document.getElementById('whoBtn').click()`);
  const rows = await A.until(`const m=document.querySelector('[role=menu]');return m&&[...m.querySelectorAll('[role=menuitem]')].map(x=>x.querySelector('.mi-l').firstChild.textContent.trim())`);
  check(JSON.stringify(rows) === JSON.stringify(['Anna · Wolven', 'Mijn agenda', 'Mijn geld', 'Muzikantkaart', 'Uitnodigen', 'Mijn opnames', 'Beheer', 'Overal', 'Per band', 'Dit apparaat', 'Account', 'Hulp', 'Probleem melden', 'Wat is nieuw', 'Kladblok', 'Uitloggen']), 'avatar menu: the name · band row (opens Ik, U85), every Ik tab and the four settings tabs (P0-30), Hulp (I20 F18), Probleem melden, Wat is nieuw, Uitloggen', rows);
  check(await A.ev(`const m=document.querySelector('[role=menu]'),on=[...m.querySelectorAll('[role=menuitem][aria-current=true]')].map(x=>x.textContent);return on.length===1&&on[0].includes('Mijn agenda')&&[...m.querySelectorAll('hr')].at(-1).nextElementSibling.textContent.includes('Uitloggen')`), 'avatar menu: the open Ik tab is lit, a separator before Uitloggen');
  await shot(A, 'avatar-menu-1440');
  await A.ev(`document.getElementById('whoBtn').click()`);
  await A.until(`return !document.querySelector('[role=menu]')`);
  // Over Akkoord: a quiet link at the bottom of the Ik page, and /over.
  check(await A.ev(`const f=document.getElementById('ikFoot');return !!f&&f.offsetHeight>0&&[...f.querySelectorAll('a')].some(a=>a.getAttribute('href')==='/over')`), 'Ik page: Over Akkoord at the bottom');
  await shot(A, 'ik-agenda-1440');
  const tabsFit = `const t=document.getElementById('ikTabs');return t.scrollWidth<=t.clientWidth+1`;
  check(await A.ev(tabsFit), 'Ik: the five tabs fit in one line at 1440');
  for (const [w, h] of [[1280, 800], [820, 1180]]) {
    await A.size(w, h); await A.go('/ik/agenda'); await A.until(`return document.querySelector('nav.rail a[data-nav=ik].on')`); await sleep(200);
    if (w === 1280) check(await A.ev(tabsFit), 'Ik: the five tabs fit in one line at 1280');
    await shot(A, `ik-agenda-${w}`);
  }
  await A.size(1440, 900);
  await A.go('/ik');
  await A.until(`return !!document.getElementById('ikFoot')`);
  await A.ev(`[...document.querySelectorAll('#ikFoot a')].find(a=>a.getAttribute('href')==='/over').click()`);
  check(await A.until(`return document.getElementById('vOver').classList.contains('active')&&!!document.getElementById('ovVersion')`), 'Over Akkoord opens from the Ik page', await A.ev(path));
  check(await A.ev(path) === '/over', 'Over Akkoord: the URL is /over', await A.ev(path));
  check(await A.ev(`return document.getElementById('ovVersion').textContent`) === version, 'Over Akkoord shows the server version', version);
  check(await A.ev(`return !document.getElementById('ovOperator')`), 'Over Akkoord: no operator section while none is set');
  const support = await A.ev(`return [...document.querySelectorAll('#ovSupport a')].map(a=>a.href)`);
  check(support.length === 2 && support.some(h => h.includes('github.com/sponsors')) && support.some(h => h.includes('liberapay.com')), 'Steun Akkoord: GitHub Sponsors and Liberapay by default', support);
  check(await A.ev(`return [...document.querySelectorAll('#ovSupport a')].every(a=>a.target==='_blank'&&a.rel.includes('noopener'))`), 'Steun Akkoord: plain outbound links (new tab, noopener)');
  check(await A.ev(`return [...document.querySelectorAll('#vOver a')].some(a=>a.getAttribute('href')==='/licenties')&&[...document.querySelectorAll('#vOver a')].some(a=>a.href.startsWith('https://github.com/stronk-dev/Akkoord'))`), 'Over Akkoord links the licences and the source');
  const lic = await fetch(BASE + '/licenties');
  check(lic.ok && (await lic.text()).includes('modernc.org/sqlite'), '/licenties serves the third-party notices');

  // ---- /beheer: operator and Steun hidden ----
  await A.go('/beheer');
  await A.until(`return !!document.querySelector('#admWrap [data-tab=publiek]')`);
  await A.ev(`document.querySelector('#admWrap [data-tab=publiek]').click()`);
  check(await A.until(`return !!document.getElementById('admAbout')`), '/beheer: the Publiek tab opens');
  await A.type('#admNoticeMsg','Concept');
  await A.click('#admAbout [name=support_mode][value=custom]');
  check(await A.ev(`const r=[...document.querySelectorAll('#admLinks input')].map(x=>x.getBoundingClientRect());
    return r.length>=4&&r[0].width>0&&r[0].left===r[2].left&&r[1].left===r[3].left&&r[0].top===r[1].top`),'support link names and addresses line up in columns');
  await A.type('#admOpName', 'Marco');
  await A.type('#admOpContact', 'Vraag het in Overleg bij de Wolven');
  await A.ev(`document.querySelector('#admAbout [name=support_mode][value=hidden]').checked=true`);
  await A.click('#admAboutSave');
  await sleep(600);
  check(await A.ev(`return document.getElementById('admNoticeMsg').value==='Concept'`),'saving server information preserves the draft broadcast');
  await P.go('/over');
  check(await P.until(`return document.getElementById('ovOperator')?.textContent.includes('Marco')`) && await P.ev(`return document.getElementById('ovOperator').textContent.includes('Vraag het in Overleg')`), 'Over Akkoord (signed out) shows the operator once set');
  check(await P.ev(`return !document.getElementById('ovSupport')`), 'Steun Akkoord is gone once the admin hides it');
  check(await P.ev(`return document.getElementById('loginCard')?.hidden!==false`), 'Over Akkoord signed out: no Inloggen card over it');

  // ---- Beloftes, signed out ----
  await P.go('/afspraken');
  check(await P.until(`return document.querySelector('#ovPromises h2')?.textContent.includes('Wat deze server belooft')`), 'the server promises are distinct from band rules and house rules');
  check(await P.until(`return document.getElementById('ovPromises')?.textContent.includes('Geen AI-training')`), '/afspraken readable signed out: the promises');
  check(await P.ev(`return document.getElementById('ovPromises').textContent.includes('16 jaar en ouder')`), '/afspraken: Akkoord is for 16 and older (U12)');
  check(await P.ev(`const t=document.getElementById('ovPromises').textContent;return t.includes('Vanaf 16 jaar.')&&t.includes('Leerlingen onder 16 krijgen nooit een account')&&t.includes('toestemming')`), '/afspraken: pupils under 16 get no account and send a take only with a parent\'s consent (S98)');
  check(await P.ev(`return document.getElementById('ovShutdown').textContent.includes('3 maanden')`), '/afspraken: Als het stopt (the default terms)');
  // Leader 24 Dec (W62): the cookies promise covers ak_s, ak_lang, ak_lb and ak_lbn, and points to Cookies.
  check(await P.ev(`const t=document.getElementById('ovPromises').textContent, a=document.querySelector('#ovPromises a[data-cookies-link]');return t.includes('De enige cookies zijn nodig om de app te laten werken (zie Cookies).')&&!t.includes('Het enige cookie')&&a?.getAttribute('href')==='/cookies'`), '/afspraken: Geen tracking says the only cookies are needed for the app, with a link to Cookies');
  if (SHOTS) {
    await P.ev(`document.getElementById('ovPromises').scrollIntoView()`);
    for (const dark of [false, true]) {
      await P.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
      for (const w of [390, 1440]) { await P.size(w, w === 390 ? 844 : 900); await shot(P, `afspraken-${w}${dark ? '-dark' : ''}`) }
    }
    await P.send('Emulation.setEmulatedMedia', { features: [] }); await P.size(1440, 900);
  }
  check(await P.ev(`return document.querySelector('#ovTabs a.on')?.dataset.tab`) === 'afspraken', '/afspraken: its tab is current');

  // ---- Wat is nieuw: once after a change, never on a first visit ----
  await B.join(INV2, 'Bas');
  await B.go('/liedjes');
  await sleep(500);
  check(!(await B.ev(shown('newsCard'))) && !!(await B.ev(`return localStorage.getItem('akkoord.nieuw')`)), 'Wat is nieuw: not on a first visit (the newest entry is just remembered)');
  await A.ev(`localStorage.setItem('akkoord.nieuw','2000-01-01-ouder')`); // the test flag: this device last saw an older version
  await A.go('/liedjes');
  check(await A.until(shown('newsCard')) && (await A.ev(`return document.getElementById('newsText').textContent`)).startsWith('Nieuw in Akkoord'), 'Wat is nieuw: "Nieuw in Akkoord" after an update');
  check(await A.until(`return document.getElementById('who').classList.contains('news')&&getComputedStyle(document.querySelector('#whoBtn .whoav'),'::after').content!=='none'`), 'Wat is nieuw: a dot on your picture while unseen');
  await A.ev(`document.getElementById('whoBtn').click()`);
  check(await A.until(`return [...document.querySelectorAll('[role=menu] [role=menuitem]')].find(x=>x.textContent.includes('Wat is nieuw'))?.querySelector('.mi-dot')`), 'Wat is nieuw: a dot on the menu item while unseen');
  await shot(A, 'avatar-menu-news-1440');
  await A.ev(`document.getElementById('whoBtn').click()`);
  await A.until(`return !document.querySelector('[role=menu]')`);
  await A.click('#newsGo');
  check(await A.until(`return document.getElementById('vOver').classList.contains('active')&&!!document.querySelector('#ovNews article')`), 'Wat is nieuw: Bekijken opens the list', await A.ev(path));
  check(await A.ev(`return document.querySelectorAll('#ovNews .ovpill').length`) > 0, 'Wat is nieuw: the new entries are marked');
  check(await A.until(`return !document.getElementById('who').classList.contains('news')`), 'Wat is nieuw: the dot goes once seen');
  await A.go('/liedjes');
  await sleep(600);
  check(!(await A.ev(shown('newsCard'))), 'Wat is nieuw: once, not again after a reload');
  check(!(await A.ev(`return document.getElementById('who').classList.contains('news')`)), 'Wat is nieuw: no dot after a reload');
  // From the menu item too: it opens /nieuw and the dot goes.
  await A.ev(`localStorage.setItem('akkoord.nieuw','2000-01-01-ouder')`);
  await A.go('/liedjes');
  await A.until(`return document.getElementById('who').classList.contains('news')`);
  await A.ev(`document.getElementById('whoBtn').click()`);
  await A.until(`return !!document.querySelector('[role=menu]')`);
  await A.ev(`[...document.querySelectorAll('[role=menu] [role=menuitem]')].find(x=>x.textContent.includes('Wat is nieuw')).click()`);
  check(await A.until(`return document.getElementById('vOver').classList.contains('active')&&!!document.querySelector('#ovNews article')&&!document.getElementById('who').classList.contains('news')`) && await A.ev(path) === '/nieuw', 'Wat is nieuw (menu): opens /nieuw, the dot goes', await A.ev(path));

  // ---- the broadcast bar: from /beheer (live and signed out) and from the CLI ----
  await B.go('/liedjes');
  await A.go('/beheer');
  await A.until(`return !!document.querySelector('#admWrap [data-tab=publiek]')`);
  await A.ev(`document.querySelector('#admWrap [data-tab=publiek]').click()`);
  await A.until(`return !!document.getElementById('admNotice')`);
  await A.type('#admNoticeMsg', 'Zondag onderhoud van 22:00 tot 22:30');
  await A.click('#admNoticeSave');
  await B.send('Page.bringToFront');
  check(await B.until(`return document.getElementById('noticeBar')?.hidden===false&&document.getElementById('noticeText').textContent.includes('Zondag onderhoud')`, 8000), 'broadcast: a member sees the bar at once (live)');
  await P.go('/afspraken');
  check(await P.until(`return document.getElementById('noticeBar')?.hidden===false&&document.getElementById('noticeText').textContent.includes('Zondag onderhoud')`), 'broadcast: a signed-out visitor sees it too');
  await B.click('#noticeX');
  check(!(await B.ev(shown('noticeBar'))), 'broadcast: closing hides it for this person');
  cli('notice', '-message', 'Akkoord wordt bijgewerkt', '-minutes', '15');
  check(await B.until(`return document.getElementById('noticeBar')?.hidden===false&&document.getElementById('noticeText').textContent.includes('Akkoord wordt bijgewerkt')`, 12000), 'broadcast from the CLI (deploy.sh): open pages get it within seconds, with its end time');
  cli('notice', '-clear');
  check(await B.until(`return document.getElementById('noticeBar')?.hidden!==false`, 12000), 'broadcast cleared from the CLI: the bar goes');

  // ---- the reload bar: the page's build differs from the server's ----
  check(!(await B.ev(shown('reloadBar'))), 'reload bar: hidden while the page matches the server');
  await B.ev(`document.querySelector('meta[name=akkoord-build]').content='000000000000'`); // a page loaded from an older bundle
  await B.pull();
  check(await B.until(shown('reloadBar')) && (await B.ev(`return document.getElementById('reloadBar').textContent`)).includes('Nieuwe versie beschikbaar'), 'reload bar: "Nieuwe versie beschikbaar, Herladen" on a version mismatch');
  await B.click('#reloadGo');
  await sleep(500);
  await B.until(`return document.body.dataset.ready==='1'`, 8000);
  check(!(await B.ev(shown('reloadBar'))), 'reload bar: Herladen loads the new version');

  // ---- phone: Ik is the avatar, Meer holds Terugluisteren, the Scene and Band (U85; Oefenen holds a lid's third slot, E51) ----
  await A.size(390, 800);
  await A.go('/liedjes');
  check(await A.until(`const a=document.querySelector('nav.rail a[data-nav=ik]');return !!a&&!a.offsetWidth&&document.getElementById('railMore').offsetWidth>0`), 'phone: Ik is not in the bottom bar itself');
  await A.click('#railMore');
  const meer = `return [...document.querySelectorAll('[role=menu] [role=menuitem]')].map(x=>x.querySelector('.mi-l')?.textContent.trim())`;
  check(JSON.stringify(await A.until(`const m=[...document.querySelectorAll('[role=menu] [role=menuitem]')];return m.length&&m.map(x=>x.querySelector('.mi-l').firstChild.textContent.trim())`)) === JSON.stringify(['Setlijsten', 'Opnames', 'Scene', 'Band', 'Scene in de balk zetten']) && await A.ev(`return document.querySelector('[role=menu] .ctxh')?.textContent==='Terugluisteren'`), 'phone: Meer lists Setlijsten (M32), Terugluisteren (Opnames; Sessies is Agenda → Geweest), the Scene, Band and "Scene in de balk zetten", no Ik or Oefenen', await A.ev(meer));
  await shot(A, 'phone-meer-390');
  await A.ev(`[...document.querySelectorAll('[role=menu] [role=menuitem]')].find(x=>x.querySelector('.mi-l').firstChild.textContent.trim()==='Scene').click()`);
  check(await A.until(`return document.getElementById('vScene').classList.contains('active')&&document.getElementById('railMore').classList.contains('on')&&!!document.getElementById('scForYou')`), 'phone: Meer → Scene opens Voor jou (Meer lit)', await A.ev(path));
  check(await A.ev(`const t=document.getElementById('scTabs');return t.scrollWidth<=t.clientWidth+1||t.classList.contains('fade-r')`) && await A.ev(`return document.getElementById('vScene').scrollWidth<=document.getElementById('vScene').clientWidth+1`), 'phone: the Scene tabs fit (or scroll with a fade) and the page fits the width');
  await shot(A, 'scene-agenda-390');
  await A.click('#whoBtn');
  await A.until(`return document.querySelectorAll('[role=menu] [role=menuitem]').length>0`);
  await A.ev(`document.querySelector('[role=menu] [role=menuitem]').click()`);
  check(await A.until(`return document.getElementById('vIk').classList.contains('active')&&!document.getElementById('railMore').classList.contains('on')`), 'phone: the avatar’s name row opens Ik (Meer not lit)', await A.ev(path));
  await A.go('/ik/agenda'); await A.until(`return document.querySelector('#ikTabs a.on')?.dataset.tab==='agenda'`);
  check(await A.ev(`return document.getElementById('vIk').scrollWidth<=document.getElementById('vIk').clientWidth+1`), 'phone: the Ik page fits the width');
  check(await A.ev(`const t=document.querySelector('#whoBtn .whot'),b=document.querySelector('#bandBtn');return !!t&&!t.offsetWidth&&b.scrollWidth<=b.clientWidth+1&&document.getElementById('whoBtn').getAttribute('aria-label').startsWith('Ik: ')`), 'phone: header shows your picture without your name, so the band name is not cut off');
  await shot(A, 'ik-agenda-390');
  await A.click('#whoBtn');
  await A.until(`return [...document.querySelectorAll('[role=menu] hr + [role=menuitem]')].at(-1)?.textContent.includes('Uitloggen')`);
  await A.ev(`[...document.querySelectorAll('[role=menu] hr + [role=menuitem]')].at(-1).click()`);
  check(await A.until(`return location.pathname==='/'&&document.body.classList.contains('landing')&&(await fetch('/api/me')).status===401`), 'signing out via the avatar lands on the public homepage');
  await A.size(1440, 900);

  // ---- phone ----
  await P.size(390, 800);
  await P.go('/over');
  await P.until(`return !!document.getElementById('ovAbout')`);
  check(await P.ev(`return document.getElementById('vOver').scrollWidth<=document.getElementById('vOver').clientWidth+1`), 'phone: Over Akkoord fits the width');
  finish();
} catch (e) { finish(e) }
