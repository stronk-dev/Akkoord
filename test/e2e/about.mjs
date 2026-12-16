// Browser test of Over Akkoord, Onze afspraken, Wat is nieuw and the bars
// (docs/UX.md §4k): the version and (once set in /beheer) the operator on
// Over Akkoord; Steun hides when the admin turns it off; /afspraken signed
// out; "Nieuw in Akkoord" once after a changelog change (simulated by an
// older last-seen id), never on a first visit; the broadcast bar from
// /beheer (live and for signed-out visitors) and from the CLI (deploy.sh);
// the reload bar when the page's build differs from the server's.
// usage: node test/e2e/about.mjs <baseURL> <setup invite> <direct invite> <akkoord binary> <db>   (see run.sh)
import { execFileSync } from 'node:child_process';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, INV, INV2, BIN, DB] = process.argv.slice(2);
const page = () => newPage(BASE);
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const path = `return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')`;
const whoItems = async p => {
  await p.ev(`document.getElementById('whoBtn').click()`);
  const items = await p.until(`const m=document.querySelector('[role=menu]');return m&&[...m.querySelectorAll('[role=menuitem]')].map(x=>x.textContent.trim())`);
  await p.ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  await sleep(150);
  return items || [];
};
const shown = id => `const e=document.getElementById(${JSON.stringify(id)});return !!e&&!e.hidden&&e.getBoundingClientRect().height>0`;

try {
  const A = await page(), B = await page(), P = await page();
  await A.join(INV, 'Anna');
  const id = /^(\d+)\s/m.exec(cli('list', '-q', 'Anna').split('\n').slice(1).find(l => l.includes('Anna')) ?? '')?.[1];
  cli('grant', '-account', id);
  const version = (await (await fetch(BASE + '/api/status')).json()).version;
  const health = await (await fetch(BASE + '/healthz')).text();
  check(!!version && health === `ok ${version}\n`, '/healthz and /api/status carry the version', [health, version]);

  // ---- Over Akkoord: from the Ik menu, the version, Steun by default ----
  await A.go('/liedjes');
  check((await whoItems(A)).some(t => t.includes('Over Akkoord')), 'Ik menu: Over Akkoord');
  await A.ev(`document.getElementById('whoBtn').click()`);
  await A.until(`return !!document.querySelector('[role=menu]')`);
  await A.ev(`[...document.querySelectorAll('[role=menu] [role=menuitem]')].find(x=>x.textContent.includes('Over Akkoord')).click()`);
  check(await A.until(`return document.getElementById('vOver').classList.contains('active')&&!!document.getElementById('ovVersion')`), 'Over Akkoord opens from the Ik menu', await A.ev(path));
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
  await A.until(`return !!document.querySelector('#admWrap [data-tab=server]')`);
  await A.ev(`document.querySelector('#admWrap [data-tab=server]').click()`);
  check(await A.until(`return !!document.getElementById('admAbout')`), '/beheer: the Mededeling en server tab opens');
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

  // ---- Onze afspraken, signed out ----
  await P.go('/afspraken');
  check(await P.until(`return document.getElementById('ovPromises')?.textContent.includes('Geen AI-training')`), '/afspraken readable signed out: the promises');
  check(await P.ev(`return document.getElementById('ovShutdown').textContent.includes('3 maanden')`), '/afspraken: Als het stopt (the default terms)');
  check(await P.ev(`return document.querySelector('#ovTabs a.on')?.dataset.tab`) === 'afspraken', '/afspraken: its tab is current');

  // ---- Wat is nieuw: once after a change, never on a first visit ----
  await B.join(INV2, 'Bas');
  await B.go('/liedjes');
  await sleep(500);
  check(!(await B.ev(shown('newsCard'))) && !!(await B.ev(`return localStorage.getItem('akkoord.nieuw')`)), 'Wat is nieuw: not on a first visit (the newest entry is just remembered)');
  await A.ev(`localStorage.setItem('akkoord.nieuw','2000-01-01-ouder')`); // the test flag: this device last saw an older version
  await A.go('/liedjes');
  check(await A.until(shown('newsCard')) && (await A.ev(`return document.getElementById('newsText').textContent`)).startsWith('Nieuw in Akkoord'), 'Wat is nieuw: "Nieuw in Akkoord" after an update');
  await A.click('#newsGo');
  check(await A.until(`return document.getElementById('vOver').classList.contains('active')&&!!document.querySelector('#ovNews article')`), 'Wat is nieuw: Bekijken opens the list', await A.ev(path));
  check(await A.ev(`return document.querySelectorAll('#ovNews .ovpill').length`) > 0, 'Wat is nieuw: the new entries are marked');
  await A.go('/liedjes');
  await sleep(600);
  check(!(await A.ev(shown('newsCard'))), 'Wat is nieuw: once, not again after a reload');

  // ---- the broadcast bar: from /beheer (live and signed out) and from the CLI ----
  await B.go('/liedjes');
  await A.go('/beheer');
  await A.until(`return !!document.querySelector('#admWrap [data-tab=server]')`);
  await A.ev(`document.querySelector('#admWrap [data-tab=server]').click()`);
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

  // ---- phone ----
  await P.size(390, 800);
  await P.go('/over');
  await P.until(`return !!document.getElementById('ovAbout')`);
  check(await P.ev(`return document.getElementById('vOver').scrollWidth<=document.getElementById('vOver').clientWidth+1`), 'phone: Over Akkoord fits the width');
  finish();
} catch (e) { finish(e) }
