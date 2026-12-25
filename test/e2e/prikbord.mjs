// Browser test of the prikbord (docs/DESIGN.md §10.9, UX §4v, docs/SOCIAL.md §8
// §2.1–2.2) and the Scene rail item (UX §4n): Scene after Overleg in the rail,
// tabs Voor jou | Luisteren | Pleinen | Prikbord | Uitagenda | Gids, the old /overleg routes
// redirecting, the scene gone from Overleg's side list; a lid places a
// Gezocht (vast bandlid, with expectations) from Band → Leden; a new band can
// recruit through an established member; Kees needs his Muzikantkaart for a
// Beschikbaar (Ik → Muzikantkaart), which shows no name; Kees reacts to the
// Gezocht; the band shows Interesse in Kees's post and Kees sees "een band"
// only, until he answers (mutual: a space, names); the band accepts the
// reaction (a space); a saved search ("Laat me weten") gets a quiet notice
// for a new post only; Melden on a post. SHOT_DIR=dir saves screenshots at
// 1440 and 390 wide.
// usage: node test/e2e/prikbord.mjs <baseURL> <Wolven invite> <Vlaam invite> <akkoord binary> <db>
import { sceneAction, sceneResult } from './scene-check.mjs';
import { execFileSync } from 'node:child_process';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, INV_W, INV_V, BIN, DB] = process.argv.slice(2);
const SHOTS = process.env.SHOT_DIR || process.env.E2E_SHOTS; // the remote runner sets E2E_SHOTS
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const sql = q => execFileSync('sqlite3', [DB, q], { encoding: 'utf8' }).trim();
const acct = name => /^(\d+)\s/m.exec(cli('list', '-q', name).split('\n').slice(1).find(l => l.includes(name)) ?? '')?.[1];
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const toast = (p, re) => p.until(`const t=document.getElementById('toast');return t&&${re}.test(t.textContent)&&t.textContent`);
const path = p => p.ev(`return location.pathname.replace(/^\\/b\\/[^/]+/,'')`);
async function shots(p, name) {
  if (!SHOTS) return;
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await p.size(w, h); await sleep(350);
    await p.shot(`${SHOTS}/prikbord-${name}-${w}.png`);
  }
  await p.size(1440, 900); await sleep(200);
}
const prikNotices = async p => (await p.ev(`return (await (await fetch('/api/notices')).json())`)).filter(n => n.kind === 'scene-prikbord');

try {
  const A = await newPage(BASE), K = await newPage(BASE);
  await A.size(1440, 900); await K.size(1440, 900);
  await A.join(INV_W, 'Anna');
  await K.join(INV_V, 'Kees');
  cli('trust', '-account', acct('Anna'), '-lift-probation');
  await K.go('/scene');
  check(await K.until(`return !!document.querySelector('#scWelcome a[href="/ik/muzikantkaart"]')&&document.querySelector('#scWelcome details')?.textContent.includes('Proeftijd')`),'first day shows private steps and probation on Voor jou');
  await K.click('#scWelcomeDone');
  check(await K.until(`return !document.querySelector('#scWelcome') && !!document.querySelector('#scWeek')`), 'Klaar dismisses the introduction');
  await K.go('/scene');
  check(await K.until(`return !!document.querySelector('#scWeek') && !document.querySelector('#scWelcome')`),'Klaar stays dismissed');
  cli('trust', '-account', acct('Kees'), '-lift-probation');
  await call(A, 'PUT', '/api/band/page', { region: 'utrecht', genres: ['folk', 'americana'] });

  // ---- Scene: a rail item with tabs Voor jou | Luisteren | Pleinen | Prikbord | Uitagenda | Gids ----
  await A.go('/liedjes');
  check(await A.until(`const r=[...document.querySelectorAll('nav.rail a[data-nav]')].filter(a=>a.offsetWidth).map(a=>a.dataset.nav);return r.indexOf('scene')===r.indexOf('overleg')+1&&r.join()`), 'rail: Scene sits right after Overleg', await A.ev(`return [...document.querySelectorAll('nav.rail a[data-nav]')].filter(a=>a.offsetWidth).map(a=>a.dataset.nav)`));
  check(await A.ev(`const a=document.querySelector('nav.rail a[data-nav=scene]'),o=document.querySelector('nav.rail a[data-nav=overleg]');return a.textContent.trim()==='Scene'&&!!a.querySelector('svg')&&a.querySelector('svg').innerHTML!==o.querySelector('svg').innerHTML`), 'rail: Scene has its own line icon');
  await A.click('nav.rail a[data-nav=scene]');
  check(await A.until(`return document.getElementById('vScene').classList.contains('active')&&!!document.getElementById('scForYou')&&document.querySelector('nav.rail a[data-nav=scene]').classList.contains('on')&&!document.querySelector('nav.rail a[data-nav=overleg]').classList.contains('on')`) && (await path(A)) === '/scene', 'rail: Scene opens Voor jou at /scene, lit (Overleg is not)');
  check(JSON.stringify(await A.ev(`return [...document.querySelectorAll('#scTabs a')].map(a=>a.textContent.trim())`)) === JSON.stringify(['Voor jou', 'Uitgebracht', 'Pleinen', 'Prikbord', 'Uitagenda', 'Gids']) && await A.ev(`return document.querySelector('#scTabs a.on')?.dataset.tab==='voorjou'&&document.getElementById('scTabs').dataset.fit==='1'`), 'Scene: tabs Voor jou, Uitgebracht, Pleinen, Prikbord, Uitagenda, Gids (fitTabs), Voor jou lit', await A.ev(`return document.getElementById('scTabs')?.outerHTML.slice(0,300)`));
  await A.click('#scTabs a[data-tab=prikbord]');
  check(await A.until(`return !!document.getElementById('pkFilters')&&document.querySelector('#scTabs a.on')?.dataset.tab==='prikbord'`) && (await path(A)) === '/scene/prikbord', 'Prikbord opens at /scene/prikbord with its filters');
  check(await A.ev(`return document.getElementById('pkEmpty')?.textContent.includes('Nog niets')`), 'Prikbord: empty at first, with what to do');
  await A.click('#scTabs a[data-tab=gids]');
  check(await A.until(`return !!document.getElementById('mkList')&&!!document.getElementById('scMyCard')`) && (await path(A)) === '/scene/muzikanten', 'Muzikanten: the Muzikantkaart directory at /scene/muzikanten');
  await A.click('#scGuide a[data-tab=bands]');
  check(await A.until(`return !!document.getElementById('tDir')&&!!document.getElementById('tDirProfile')&&!document.getElementById('tMuz')`) && (await path(A)) === '/scene/bands', 'Bands: the band directory at /scene/bands (both under Gids)');
  await A.click('#dirViews [data-mode=bord]');
  await A.go('/scene/bands');
  check(await A.until(`return document.querySelector('#scGuide [aria-current=page]')?.dataset.tab==='bands'&&!!document.querySelector('#tDir.guideboard')`), 'Gids remembers the band board separately');
  await A.click('#dirViews [data-mode=lijst]');
  // Overleg keeps the band's talk and spaces; the scene (and its Pleinen) left its side list.
  await A.go('/overleg');
  check(await A.until(`const s=document.querySelector('#vTalk .tkside');return s&&s.querySelector('#tTopics')&&!s.querySelector('#tScene,#tPrikbord,#tBands')&&!/Scene-agenda|Prikbord|Bands zoeken/.test(s.textContent)`), 'Overleg: no Scene section or directory link in the side list', await A.ev(`return document.querySelector('#vTalk .tkside')?.textContent.replace(/\\s+/g,' ')`));
  // Old routes redirect to their new place.
  for (const [from, to] of [['/overleg/scene', '/scene'], ['/overleg/prikbord', '/scene/prikbord'], ['/overleg/prikbord/zoekopdrachten', '/scene/prikbord/zoekopdrachten'], ['/overleg/banden', '/scene/bands']]) {
    await A.go(from);
    check(await A.until(`return location.pathname.replace(/^\\/b\\/[^/]+/,'')===${JSON.stringify(to)}&&document.getElementById('vScene').classList.contains('active')&&document.querySelector('${to === '/scene' ? '#scForYou #scWeek' : '#scMain header h2'}')`), `redirect: ${from} → ${to}`, await path(A));
  }

  // ---- a new band with an established member may recruit ----
  await A.go('/band/leden');
  check(await A.until(`return !!document.getElementById('bGezocht')`), 'Band → Leden: "Gezocht plaatsen"');
  await A.ev(`document.getElementById('bGezocht').click()`);
  check(await A.until(`return !!document.getElementById('pkForm')&&!document.getElementById('pkFormWhy')`),'the established member can recruit immediately');
  // Leader 24 Dec: Gezocht voor een avond follows Gezocht's young-band rule. The band is still
  // young, but its established lid may recruit: the evening is offered, Ruimte te delen waits.
  await A.go('/scene/prikbord');
  await A.until(`return !!document.querySelector('#pkPlace:not([hidden])')&&!!document.getElementById('pkFilters')`);
  await A.click('#pkPlace');
  const youngMenu = `return [...document.querySelectorAll('.pop [role=menuitem]')].map(x=>[x.textContent.trim(),x.disabled||x.getAttribute('aria-disabled')==='true'])`;
  await A.until(`return [...document.querySelectorAll('.pop [role=menuitem]')].some(x=>/Gezocht voor een avond/.test(x.textContent))`);
  const ym = await A.ev(youngMenu);
  check(ym.some(([t, off]) => /Gezocht voor een avond/.test(t) && !off) && ym.some(([t, off]) => /Ruimte/.test(t) && off), 'young band that may recruit: Gezocht voor een avond at once, Ruimte te delen waits', ym);
  await A.ev(`document.querySelector('.pop')?.remove()`);
  sql(`UPDATE workspaces SET created_at = created_at - 15*86400`);

  // ---- W40 (A1 4F, F27): a band asks for an evening from the Prikbord's own Plaatsen ----
  await A.go('/scene/prikbord');
  await A.until(`return !!document.querySelector('#pkPlace:not([hidden])')&&!!document.getElementById('pkFilters')`);
  await A.click('#pkPlace');
  check(await A.until(`return [...document.querySelectorAll('.pop [role=menuitem]')].some(x=>/Gezocht voor een avond/.test(x.textContent)&&!x.disabled)`), 'W40: Plaatsen on the Prikbord offers Gezocht voor een avond to a lid', await A.ev(`return [...document.querySelectorAll('.pop [role=menuitem]')].map(x=>x.textContent.trim())`));
  const w40shots = async (name, before) => {
    if (!SHOTS) return;
    for (const dark of [false, true]) {
      await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
      for (const [w, h] of [[1440, 900], [390, 844]]) { await A.size(w, h); await sleep(350); if (before) await before(); await A.shot(`${SHOTS}/w40-${name}-${w}-${dark ? 'dark' : 'light'}.png`) }
    }
    await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] }); await A.size(1440, 900); await sleep(200);
  };
  // The menu closes on a resize: open it again for each shot.
  await w40shots('plaatsen-menu', async () => { await A.ev(`document.querySelector('.pop')?.remove()`); await A.click('#pkPlace'); await A.until(`return [...document.querySelectorAll('.pop [role=menuitem]')].some(x=>/Gezocht voor een avond/.test(x.textContent))`) });
  if (SHOTS && !(await A.ev(`return !!document.querySelector('.pop [role=menuitem]')`))) { await A.click('#pkPlace'); await A.until(`return [...document.querySelectorAll('.pop [role=menuitem]')].some(x=>/Gezocht voor een avond/.test(x.textContent))`) }
  await A.ev(`[...document.querySelectorAll('.pop [role=menuitem]')].find(x=>/Gezocht voor een avond/.test(x.textContent))?.click()`);
  check(await A.until(`return location.pathname.replace(/^\\/b\\/[^/]+/,'')==='/scene/spelen/support/nieuw'&&!!document.querySelector('#pkForm [name=title]')&&!!document.querySelector('#pkSubmit:enabled')&&!document.getElementById('pkFormWhy')`), 'W40: it opens the band\'s Gezocht voor een avond form, ready to place', await path(A));
  check(await A.ev(`return /avond om in het voorprogramma te spelen/.test(document.getElementById('pkForm').textContent)`), 'W40: the form says a band may look for a support slot, not only offer one', await A.ev(`return document.querySelector('#pkForm p.small')?.textContent`));
  await w40shots('avond-formulier');

  // ---- Anna places a Gezocht: vast bandlid with expectations ----
  await A.go('/scene/prikbord/nieuw?soort=gezocht');
  await A.until(`return !!document.getElementById('pkForm')&&!document.getElementById('pkFormWhy')`);
  check(await A.ev(`return document.querySelector('[name=commit]:checked')?.value==='vast'&&[...document.querySelectorAll('[name=commit]')][0].value==='vast'&&!document.getElementById('pkExpect').hidden`), 'form: Vast bandlid is the default and first, with its expectations', await A.ev(`return document.querySelector('.tkmain')?.innerText.slice(0,600)`));
  await A.ev(`document.querySelector('[name=inst][value=basgitaar]').click()`);
  await A.ev(`const s=document.querySelector('[name=region]');s.value='utrecht';s.dispatchEvent(new Event('change',{bubbles:true}))`);
  await A.type('[name=genres]', 'folk, americana');
  await A.type('[name=rhythm]', 'donderdagavond, 2× per maand');
  await A.type('[name=gigs]', '6');
  await A.type('[name=trial]', 'Eén keer meespelen in De Vorst, Utrecht');
  await A.type('[name=text]', 'Onze bassist verhuist. Wij spelen folk en americana, eigen nummers en een paar covers.');
  // The kind picker: one row of six on a laptop, a clean 3×2 grid on a phone.
  const segGrid = `const b=[...document.querySelectorAll('#pkForm .seg button')].map(x=>x.getBoundingClientRect());const rows=[...new Set(b.map(r=>Math.round(r.top)))];const w=b.map(r=>Math.round(r.width));return {n:b.length,rows:rows.length,cols:b.filter(r=>Math.round(r.top)===rows[0]).length,even:Math.max(...w)-Math.min(...w)<=2,inside:b.every(r=>r.right<=innerWidth)}`;
  check(JSON.stringify(await A.ev(segGrid)).includes('"n":6,"rows":1,"cols":6,"even":true'), 'form: the kinds sit in one even row on a laptop', await A.ev(segGrid));
  await A.size(390, 844); await sleep(300);
  check(JSON.stringify(await A.ev(segGrid)) === '{"n":6,"rows":2,"cols":3,"even":true,"inside":true}', 'form (phone): the kinds are a clean 3×2 grid', await A.ev(segGrid));
  await A.size(1440, 900); await sleep(200);
  check(await A.ev(`const f=document.querySelector('#pkForm');return f.offsetWidth>=f.parentElement.clientWidth-2`),
    'the instrument grid uses the available board width on desktop');
  await shots(A, 'form');
  await sceneAction(A, 'recruit', '#pkSubmit');
  const gid = await A.until(`return /^\\/scene\\/prikbord\\/(\\d+)$/.exec(location.pathname.replace(/^\\/b\\/[^/]+/,''))?.[1]`);
  check(!!gid, 'Gezocht placed: lands on the post', await path(A));
  check(await A.until(`return document.querySelector('#pkPost .pkexp')?.textContent.includes('donderdagavond')&&document.getElementById('pkReactions')?.textContent.includes('0 van 8')`), 'post: the expectations, and "Reacties 0 van 8 open" for the band');
  await sceneResult(A, 'recruit', '#pkPost .pkexp', 'donderdagavond');

  // ---- Kees: the Muzikantkaart first, then a nameless Beschikbaar ----
  await K.go('/ik/muzikantkaart');
  check(await K.until(`return document.getElementById('mkPrikbord')?.textContent.includes('Beschikbaar op het prikbord')`), 'Ik → Muzikantkaart: "Beschikbaar op het prikbord"');
  await K.ev(`document.getElementById('mkBeschikbaar').click()`);
  check(await K.until(`return document.getElementById('pkFormWhy')?.textContent.includes('Muzikantkaart')`), 'form: Beschikbaar needs the Muzikantkaart (it says so)');
  await call(K, 'PUT', '/api/me/muzikantkaart', { on: true, name: 'Kees de Bassist', instruments: ['bas'], region: 'utrecht' });
  await K.go('/scene/prikbord/nieuw?soort=beschikbaar');
  await K.until(`return !!document.getElementById('pkForm')&&!document.getElementById('pkFormWhy')`);
  await K.ev(`document.querySelector('[name=commit][value=invaller]').click();document.querySelector('[name=inst][value=basgitaar]').click();document.querySelector('[name=inst][value=contrabas]').click()`);
  await K.ev(`const s=document.querySelector('[name=region]');s.value='utrecht';s.dispatchEvent(new Event('change',{bubbles:true}))`);
  await K.type('[name=genres]', 'folk, jazz');
  await K.type('[name=text]', 'Twintig jaar bas en contrabas. Zoek een vaste band, val ook graag in.');
  await K.ev(`document.getElementById('pkForm').requestSubmit()`);
  const kid = await K.until(`return /^\\/scene\\/prikbord\\/(\\d+)$/.exec(location.pathname.replace(/^\\/b\\/[^/]+/,''))?.[1]`);
  check(!!kid, 'Beschikbaar placed');

  // ---- Kees saves a search on the board; it never matches existing posts ----
  await K.go('/scene/prikbord');
  const two = await K.until(`return document.querySelectorAll('#pkList .pkcard').length===2`);
  check(two && await K.ev(`return document.querySelector('#pkList [data-post="${gid}"]')?.textContent.includes('Wolven')`), 'board: the Gezocht shows with the band\'s name, Kees\'s own post too', await K.ev(`return [...document.querySelectorAll("#pkList .pkcard")].map(c=>c.dataset.post+":"+c.innerText.slice(0,80))`));
  // The filters fold into one summary line (U65): "Alle berichten · Wijzigen" opens them.
  check(await K.ev(`return document.getElementById('pkFilters').hidden&&/Alle berichten/.test(document.getElementById('pkSumBtn').textContent)&&/Wijzigen/.test(document.getElementById('pkSumBtn').textContent)`), 'filters: folded into one line by default');
  await K.click('#pkSumBtn');
  check(await K.until(`return !document.getElementById('pkFilters').hidden&&document.getElementById('pkSumBtn').getAttribute('aria-expanded')==='true'`), 'Wijzigen opens the filters');
  await K.ev(`document.querySelector('#pkFilters [data-f=kind][data-v=gezocht]').click()`);
  await K.until(`return document.querySelector('#pkFilters [data-f=kind][data-v=gezocht]')?.getAttribute('aria-pressed')==='true'`);
  await K.ev(`const s=document.querySelector('#pkFilters [name=instrument]');s.value='drums';s.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await K.until(`return document.getElementById('pkEmpty')?.textContent.includes('Niets met deze filters')`), 'filters: Gezocht + drums: nothing yet');
  check(await K.ev(`return /Gezocht · drums/.test(document.getElementById('pkSumBtn').textContent)&&!!document.getElementById('pkClear')`), 'the summary line reads "Gezocht · drums", with Wissen');
  if (SHOTS) for (const w of [390, 1440]) { await K.size(w, w === 390 ? 844 : 1000); await sleep(150); await K.shot(`${SHOTS}/prikbord-filters-open-${w}.png`) }
  await K.click('#pkSumBtn');
  if (SHOTS) for (const w of [390, 1440]) { await K.size(w, w === 390 ? 844 : 1000); await sleep(150); await K.shot(`${SHOTS}/prikbord-filters-${w}.png`) }
  await K.size(1440, 900);
  await K.ev(`document.getElementById('pkSave').click()`);
  check(await toast(K, /Bewaard/), 'Laat me weten: the search is saved');
  check(await K.until(`return document.getElementById('pkSearchesLink')?.textContent.includes('1/5')`), 'board: Zoekopdrachten 1/5');
  check((await prikNotices(K)).length === 0, 'saved search: nothing matched (existing posts never match)');

  // ---- Kees reacts to the Gezocht ----
  await K.go(`/scene/prikbord/${gid}`);
  await K.until(`return !!document.getElementById('pkReactForm')`);
  await shots(K, 'gezocht-viewer');
  await K.type('#pkReactForm textarea', 'Hoi! Ik speel twintig jaar bas, ook contrabas. Donderdag kan ik.');
  await sceneAction(K, 'reply', '#pkReactForm button.pri');
  check(await K.until(`return document.getElementById('pkReact')?.textContent.includes('Verstuurd')`), 'react: Kees sees "verstuurd"');
  await sceneResult(K, 'reply', '#pkReact', 'Verstuurd');

  // ---- the board: Kees's post names nobody for Anna ----
  await A.go('/scene/prikbord');
  await A.until(`return !!document.querySelector('#pkList [data-post="${kid}"]')`);
  const kcard = await A.ev(`return document.querySelector('#pkList [data-post="${kid}"]').textContent`);
  check(/Een muzikant/.test(kcard) && !/Kees|Vlaam/.test(kcard), 'board: a Beschikbaar shows "Een muzikant", no name, no band', kcard);
  await shots(A, 'board');

  // ---- Anna sees the reaction (the Gezocht with reactions) ----
  check((await prikNotices(A)).some(n => n.what === 'reaction'), 'notice: the band hears of the reaction');
  await A.go('/scene');
  check(await A.until(`return document.querySelector('#scWait a[href="/scene/prikbord/${gid}"]')&&document.querySelector('#scCalls a[href="/scene/prikbord/${gid}"]')`), 'Voor jou: the pending reaction and the band’s call point to the same post');
  check(await A.ev(`return document.querySelector('#scWait .fyrow b')?.textContent.includes('Kees')&&document.querySelector('#scCalls .fyrow .small')?.textContent.includes('loopt tot')`), 'Voor jou: the reply identifies the sender, the call shows its expiry');
  await shots(A, 'voorjou');
  await A.click(`#scWait a[href="/scene/prikbord/${gid}"]`);
  check(await A.until(`return document.querySelector('#pkReactions [data-reaction]')?.textContent.includes('Kees · Vlaam')&&document.getElementById('pkReactions').textContent.includes('1 van 8')`), 'post: the reaction with "Kees · Vlaam", 1 van 8 open');
  await shots(A, 'gezocht-reactions');

  // ---- Interesse: Anna's band on Kees's post ----
  await A.go(`/scene/prikbord/${kid}`);
  await A.until(`return !!document.getElementById('pkInterestForm')`);
  await A.ev(`const s=document.querySelector('#pkInterestForm [name=about]');s.value='${gid}'`);
  await shots(A, 'interest-band');
  await A.ev(`document.getElementById('pkInterestForm').requestSubmit()`);
  check(await A.until(`return document.getElementById('pkInterest')?.textContent.includes('niet welke')`), 'Interesse: sent; the band is told the person sees "a band", not which');

  // ---- Kees sees "een band", nothing that names it ----
  const kn = await prikNotices(K);
  check(kn.some(n => n.what === 'interest') && !JSON.stringify(kn).includes('Wolven'), 'notice: "een band heeft interesse", no name', kn);
  await K.go('/scene');
  check(await K.until(`const row=document.querySelector('#scWait a[href="/scene/prikbord/${kid}"]');return row&&row.textContent.includes('Een band heeft interesse')&&!/Wolven|Anna/.test(row.textContent)`), 'Voor jou: the interested band stays anonymous');
  await K.click(`#scWait a[href="/scene/prikbord/${kid}"]`);
  check(await K.until(`return document.querySelector('#pkInterests [data-interest]')?.textContent.includes('Een band')`), 'Kees: "Een band" with its region and genres');
  const seen = await K.ev(`return document.getElementById('pkInterests').textContent`);
  check(!/Wolven|Anna/.test(seen) && /Utrecht e\.o\./.test(seen) && /americana/.test(seen) && /donderdagavond/.test(seen), 'Kees: region, genres and the band\'s Gezocht, without the name', seen);
  await shots(K, 'interest-person');
  await K.ev(`document.querySelector('#pkInterests [data-answer]').click()`);
  // The person picks how to go on (gesprek.ts): "Alleen wij tweeën" is chosen; Kees takes "Met onze bands".
  check(await K.until(`return document.querySelector('.pairdlg .pairpick input:checked')?.value==='pair'`), 'Ook interesse: the chooser opens with "Alleen wij tweeën" chosen');
  await shots(K, 'interest-chooser');
  await K.ev(`document.querySelector('.pairdlg input[value=bands]').click();document.querySelector('.pairdlg form').requestSubmit()`);
  check(await K.until(`return document.querySelector('#pkInterests [data-interest]')?.textContent.includes('Wolven')&&!!document.querySelector('#pkInterests a[href^="/overleg/ruimte/"]')`), 'mutual: Kees now sees Wolven (Anna) and a space');
  await shots(K, 'interest-mutual');
  check((await prikNotices(A)).some(n => n.what === 'mutual' && n.band === 'Kees de Bassist'), 'mutual: the band hears it with Kees\'s name');
  await A.go(`/scene/prikbord/${kid}`);
  check(await A.until(`return !!document.querySelector('#pkInterest a[href^="/overleg/ruimte/"]')`), 'mutual: Anna gets the way to the space');

  // ---- Anna accepts the reaction as "Alleen wij tweeën": a 1-on-1 with the reaction as first message ----
  await A.go(`/scene/prikbord/${gid}`);
  await A.until(`return !!document.querySelector('#pkReactions [data-accept]')`);
  await A.ev(`document.querySelector('#pkReactions [data-accept]').click()`);
  check(await A.until(`return document.querySelector('.pairdlg')?.textContent.includes('Alleen wij tweeën')&&document.querySelector('.pairdlg').textContent.includes('Met onze bands')`), 'Kennismaken: the chooser offers both, one line each');
  await A.ev(`document.querySelector('.pairdlg form').requestSubmit()`);
  const dc = await A.until(`return /^\\/overleg\\/(\\d+)$/.exec(location.pathname.replace(/^\\/b\\/[^/]+/,''))?.[1]`);
  check(!!dc, 'Kennismaken: Anna lands in the 1-on-1', await path(A));
  const msgs = await A.until(`const r=await (await fetch('/api/convs/${dc}')).json();return r.conv.scope==='direct'&&r.messages.map(m=>m.body)`);
  check(msgs && msgs.some(b => b.includes('twintig jaar bas')), 'Kennismaken: the reaction is its first message', msgs);
  check((await prikNotices(K)).some(n => n.what === 'accepted'), 'Kees hears that the band wants to meet');
  check(await K.until(`return (await (await fetch('/api/gesprekken')).json()).some(c=>c.id===${dc}&&c.other==='Anna · Wolven')`), 'Kees has the 1-on-1 under Gesprekken');
  await A.go(`/scene/prikbord/${gid}`);
  check(await A.until(`return !!document.querySelector('#pkReactions a[href="/overleg/${dc}"]')`), 'the accepted reaction links to the gesprek');

  // ---- a new post matches Kees's saved search: one quiet notice ----
  await call(A, 'POST', '/api/prikbord', { kind: 'gezocht', commitments: ['invaller'], instruments: ['drums'], region: 'utrecht', genres: ['folk'], text: 'Invaller voor 21 december.' });
  const match = (await prikNotices(K)).find(n => n.what === 'match');
  check(!!match && /drums/.test(match.day), 'saved search: a new post matches (one notice)', match);
  check(match && match.alert == null, 'saved search: no push for a match', match?.alert);
  await K.go('/scene/prikbord/zoekopdrachten');
  check(await K.until(`return document.querySelector('#pkSearches [data-search]')?.textContent.includes('Gezocht · drums')`), 'Zoekopdrachten: the saved search, with Pauzeren and Verwijderen');
  await K.ev(`document.querySelector('#pkSearches [data-pause]').click()`);
  check(await K.until(`return document.querySelector('#pkSearches [data-search]')?.textContent.includes('gepauzeerd')`), 'Zoekopdrachten: paused');

  // ---- Melden on a post hides it from the reporter ----
  await call(A, 'POST', '/api/prikbord', { kind: 'ruimte', title: 'Oefenruimte op dinsdag', region: 'utrecht' });
  const rid = (await call(K, 'GET', '/api/prikbord?kind=ruimte')).j.posts[0]?.id;
  await K.go(`/scene/prikbord/${rid}`);
  await K.until(`return !!document.getElementById('pkMore')`);
  await K.ev(`document.getElementById('pkMore').click()`);
  await K.until(`return [...document.querySelectorAll('[role=menu] [role=menuitem]')].some(x=>x.textContent.includes('Melden'))`);
  await K.ev(`[...document.querySelectorAll('[role=menu] [role=menuitem]')].find(x=>x.textContent.includes('Melden')).click()`);
  await K.until(`return !!document.getElementById('reportSend')`);
  await K.ev(`document.getElementById('reportSend').click()`);
  check(await toast(K, /Gemeld/), 'Melden on a post');
  check(!(await call(K, 'GET', '/api/prikbord')).j.posts.some(p => p.id === rid), 'Melden: the post is gone for the reporter');

  // ---- Close as Gevonden ----
  await K.go(`/scene/prikbord/${kid}`);
  await K.until(`return !!document.querySelector('#pkOwner [data-a=close]')`);
  await K.ev(`document.querySelector('#pkOwner [data-a=close]').click()`);
  await K.until(`return [...document.querySelectorAll('[role=menu] [role=menuitem]')].some(x=>x.textContent.includes('Gevonden'))`);
  await K.ev(`[...document.querySelectorAll('[role=menu] [role=menuitem]')].find(x=>x.textContent.includes('Gevonden')).click()`);
  check(await K.until(`return document.getElementById('pkOwner')?.textContent.includes('gevonden')`), 'Sluiten: Gevonden');
  await K.go('/scene/prikbord/mijn');
  check(await K.until(`return document.querySelector('#pkMineList [data-post="${kid}"]')?.textContent.includes('Gevonden')`), 'Van mij: the closed post shows as Gevonden');
  // ---- the board's view and filters follow the account (J42) ----
  // The board opens as Bord on a wide screen and as Lijst on a phone until a view is picked. Bord and
  // Soort = Ruimte then come back after a reload, from the Scene tabs (the rail's way in), after a
  // notice's deep link to one post (that post opens; its back leads to the kept board) and on another
  // device (the local settings cache wiped: they come from the account). ?weergave= in a link wins,
  // ?soort= keeps the other filters. The scene agenda's kind and view, and Muzikanten's view, the same.
  const SCENE_KEYS = ['prikView', 'prikFilter', 'agendaView', 'agendaFilter', 'musiciansView', 'musiciansFilter', 'bandsView', 'bandsFilter'];
  const serverSettings = p => p.ev(`return (await (await fetch('/api/me/settings')).json()).settings||{}`);
  const newDevice = async p => p.ev(`for (const k of Object.keys(localStorage)) if (k.startsWith('akkoord.settings')) localStorage.removeItem(k)`);
  // The regional switch follows the musician, independently of board filters.
  await K.size(390, 844);
  await K.go('/scene');
  check(await K.until(`return !!document.querySelector('#scWeek [data-all="0"][aria-pressed=true]')`), 'Voor jou starts in the musician’s region');
  await K.click('#scWeek [data-all="1"]');
  check(await K.until(`return (await (await fetch('/api/me/settings')).json()).settings?.sceneEverywhere===true`), 'Overal is saved with the account');
  await newDevice(K);
  await K.size(1440, 900);
  await K.go('/scene');
  check(await K.until(`return !!document.querySelector('#scWeek [data-all="1"][aria-pressed=true]')`), 'Voor jou restores Overal on a desktop with no settings cache');
  await K.click('#scWeek [data-all="0"]');
  check(await K.until(`return (await (await fetch('/api/me/settings')).json()).settings?.sceneEverywhere===false`), 'choosing the home region again is saved');

  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await A.size(w, h);
    const d = await A.ev(`return await (await fetch('/api/me/settings')).json()`);
    for (const k of SCENE_KEYS) delete d.settings?.[k];
    await call(A, 'PUT', '/api/me/settings', { rev: d.rev, settings: d.settings || {} });
    await newDevice(A);
    await A.go('/scene/prikbord');
    const start = w === 390 ? 'lijst' : 'bord';
    check(await A.until(`return !!document.querySelector('#pkList a.pkcard')&&document.getElementById('pkList').classList.contains('pinboard')===${start === 'bord'}&&document.querySelector('#pkViews [data-mode=${start}]').getAttribute('aria-pressed')==='true'`), `${w}: the board opens as ${start} until a view is picked`);
    await A.click('#pkSumBtn');
    await A.click('#pkFilters [data-f=kind][data-v=ruimte]');
    await A.until(`return document.querySelector('#pkFilters [data-f=kind][data-v=ruimte]')?.getAttribute('aria-pressed')==='true'&&!!document.querySelector('#pkViews [data-mode=bord]')`);
    await A.ev(`const s=document.querySelector('#pkFilters [name=region]');s.value='utrecht';s.dispatchEvent(new Event('change',{bubbles:true}))`);
    await A.until(`return document.getElementById('pkSumBtn')?.textContent.includes('Utrecht')`);
    if (w === 1440) { await A.click('#pkViews [data-mode=lijst]'); await A.until(`return !document.getElementById('pkList').classList.contains('pinboard')`) }
    await A.click('#pkViews [data-mode=bord]');
    const kept = `const l=document.getElementById('pkList');return !!l&&l.classList.contains('pinboard')&&document.querySelector('#pkViews [data-mode=bord]').getAttribute('aria-pressed')==='true'&&/Ruimte.*Utrecht/.test(document.getElementById('pkSumBtn').textContent)&&[...l.querySelectorAll('.pkcard')].length>0&&[...l.querySelectorAll('.pkkind')].every(k=>/ruimte/i.test(k.textContent))`;
    check(await A.until(kept), `${w}: Bord with Soort Ruimte in Utrecht`, await A.ev(`return document.getElementById('pkSumBtn')?.textContent`));
    await A.send('Page.reload'); await sleep(400); await A.until(`return document.body.dataset.ready==='1'`, 8000);
    check(await A.until(kept), `${w}: after a reload: Bord with Ruimte in Utrecht`, await A.ev(`return [location.search, document.getElementById('pkSumBtn')?.textContent]`));
    await A.go('/liedjes');
    await A.go('/scene');
    await A.until(`return !!document.querySelector('#scTabs a[data-tab=prikbord]')`);
    await A.click('#scTabs a[data-tab=prikbord]');
    check(await A.until(kept), `${w}: left and back through the Scene tab /scene/prikbord: Bord with Ruimte`);
    await A.go(`/scene/prikbord/${rid}`);
    check(await A.until(`return !!document.querySelector('.pkpost')&&!document.getElementById('pkList')`), `${w}: a notice's link still opens the one post`);
    await A.click('#scMain .tkback');
    check(await A.until(kept), `${w}: back from the post shows the kept board`);
    check(await A.until(`const s=await (await fetch('/api/me/settings')).json();return s.settings?.prikView?.mode==='bord'&&s.settings?.prikFilter?.kind==='ruimte'`), `${w}: the choice is saved with the account`, await serverSettings(A));
    await newDevice(A);
    await A.go('/scene/prikbord');
    check(await A.until(kept), `${w}: another device (no local settings) opens Bord with Ruimte in Utrecht`);
    await A.go('/scene/prikbord?weergave=lijst&soort=gezocht');
    check(await A.until(`return !document.getElementById('pkList').classList.contains('pinboard')&&/Gezocht.*Utrecht/.test(document.getElementById('pkSumBtn').textContent)`), `${w}: ?weergave= wins and ?soort= keeps the region`, await A.ev(`return document.getElementById('pkSumBtn')?.textContent`));
    // Scene agenda: kind Jams and the map; Muzikanten: the map.
    await A.go('/scene/agenda');
    await A.until(`return !!document.querySelector('#scAgenda [data-sk=jam]')`);
    await A.click('#scAgenda [data-sk=jam]');
    await A.until(`return !!document.querySelector('#scViews [data-mode=kaart]')`);
    await A.click('#scViews [data-mode=kaart]');
    await A.go('/liedjes'); await A.go('/scene/agenda');
    const agenda = `return document.querySelector('#scAgenda [data-sk=jam]')?.getAttribute('aria-pressed')==='true'&&document.querySelector('#scViews [data-mode=kaart]')?.getAttribute('aria-pressed')==='true'`;
    check(await A.until(agenda), `${w}: the scene agenda keeps Jams and Kaart`);
    await A.until(`const s=await (await fetch('/api/me/settings')).json();return s.settings?.agendaView?.mode==='kaart'`);
    await newDevice(A); await A.go('/scene/agenda');
    check(await A.until(agenda), `${w}: the scene agenda's Jams and Kaart on another device`);
    await A.click('#scAgenda [data-sk=""]');
    await A.click('#scViews [data-mode=lijst]');
    await A.go('/scene/muzikanten');
    await A.until(`return !!document.querySelector('#mkViews [data-mode=kaart]')||!!document.getElementById('mkList')`);
    if (await A.ev(`return !!document.querySelector('#mkViews [data-mode=kaart]')`)) {
      await A.click('#mkViews [data-mode=kaart]');
      await A.go('/scene'); await A.click('#scTabs a[data-tab=gids]');
      check(await A.until(`return document.querySelector('#mkViews [data-mode=kaart]')?.getAttribute('aria-pressed')==='true'`), `${w}: Muzikanten keeps Kaart`);
      await A.click('#mkViews [data-mode=lijst]');
    }
    if (SHOTS) { await A.go('/scene/prikbord'); await A.until(kept); await A.shot(`${SHOTS}/prikbord-kept-${w}.png`) }
  }
  await A.size(1440, 900);

  await K.size(390, 844);
  await K.go('/scene/prikbord');
  check(await K.until(`return !!document.getElementById('pkFilters')&&document.documentElement.scrollWidth<=390`), 'phone: the board fits 390 wide', await K.ev(`return document.documentElement.scrollWidth`));
  // Every Scene tab fits a phone: the tabs fit or scroll with a fade, nothing wider than the screen.
  for (const [tab, ready] of [['voorjou', 'scForYou'], ['agenda', 'scAgenda'], ['muzikanten', 'mkList'], ['bands', 'tDir']]) {
    await K.click(tab === 'bands' ? '#scGuide a[data-tab=bands]' : `#scTabs a[data-tab=${tab === 'muzikanten' ? 'gids' : tab}]`);
    check(await K.until(`const t=document.getElementById('scTabs');return !!document.getElementById('${ready}')&&document.documentElement.scrollWidth<=390&&document.getElementById('vScene').scrollWidth<=document.getElementById('vScene').clientWidth+1&&(t.scrollWidth<=t.clientWidth+1||t.classList.contains('fade-r')||t.classList.contains('fade-l'))`), `phone: Scene → ${tab} fits 390 wide`);
  }
  if (SHOTS) {
    // The rail at four widths (Meer open on the phone), and every Scene tab at 1440 and 390.
    for (const [w, h] of [[1440, 900], [1280, 800], [820, 1180], [390, 844]]) {
      await A.size(w, h); await A.go('/scene'); await A.until(`return !!document.getElementById('scForYou')`); await sleep(300);
      if (w === 390) { await A.click('#railMore'); await A.until(`return document.querySelectorAll('[role=menu] [role=menuitem]').length>=3`); await sleep(200) }
      await A.shot(`${SHOTS}/scene-rail-${w}.png`);
    }
    for (const [tab, ready] of [['agenda', 'scAgenda'], ['prikbord', 'pkFilters'], ['muzikanten', 'mkList'], ['bands', 'tDir']]) {
      for (const [w, h] of [[1440, 900], [390, 844]]) {
        await A.size(w, h); await A.go(`/scene/${tab}`); await A.until(`return !!document.getElementById('${ready}')`); await sleep(350);
        await A.shot(`${SHOTS}/scene-${tab}-${w}.png`);
      }
    }
  }
  // One date, two bands. Only the request leaves the private gig.
  const booking = (await call(A, 'POST', '/api/planner/events', {kind:'optreden', part:'avond', state:'bevestigd', day:new Date(Date.now()+10*86400000).toISOString().slice(0,10), place:'Privézaal'})).j;
  await A.go(`/scene/${booking.id}?aankondigen`);
  check(await A.until(`return !!document.querySelector('#gigAnnounce [name=support]')`), 'support on Laten weten');
  await A.click('#gigAnnounce [name=support]');
  await A.ev(`const f=document.querySelector('#gigAnnounce'); f.elements.region.value='utrecht';f.elements.support_text.value='Een folkband voor een korte set'; f.requestSubmit()`);
  check(await A.until(`return document.querySelector('#gigAudience')?.textContent.includes('support gezocht')`), 'the host sees the support request');
  await K.go('/scene/prikbord');
  check(await K.until(`return !!document.querySelector('#pkBoard [href="/scene/spelen/support"]') && !document.querySelector('#pkList')?.textContent.includes('korte set')`), 'Prikbord points to Uitagenda');
  await K.click('#pkBoard [href="/scene/spelen/support"]');
  const supportId = await K.until(`return [...document.querySelectorAll('#pkList [data-post]')].find(x=>x.textContent.includes('Wij willen wel'))?.dataset.post`);
  check(!!supportId && await K.ev(`return !document.querySelector('#pkList').textContent.includes('Privézaal') && document.querySelector('#scTabs .on').dataset.tab==='agenda' && document.documentElement.scrollWidth<=innerWidth`), 'support call fits Uitagenda without the address');
  await K.click(`#pkList [data-post="${supportId}"]`);
  check(await K.until(`return document.querySelector('#pkReactForm button')?.textContent.includes('Versturen als')`), 'reply as a band');
  await K.type('#pkReactForm textarea','We spelen een half uur.');
  await K.click('#pkReactForm button');
  check(await K.until(`return document.querySelector('#pkReact')?.textContent.includes('Verstuurd')`), 'band reply sent');
  // W37 (A1 4C): taking a reaction back can be undone for a moment.
  await K.click('#pkReact [data-a=unreact]');
  check(await K.until(`return !!document.querySelector('#toast:not([hidden]) button.undo')`, 4000), 'Terugnemen offers Ongedaan maken', await K.ev(`return document.getElementById('toast')?.textContent`));
  if (await K.ev(`return !!document.querySelector('#toast:not([hidden]) button.undo')`)) await K.ev(`document.querySelector('#toast:not([hidden]) button.undo').click()`);
  await sleep(9000);
  check(await K.until(`return document.querySelector('#pkReact')?.textContent.includes('Verstuurd')`), 'after Ongedaan maken the reaction is still sent');
  await A.go(`/scene/prikbord/${supportId}`);
  check(await A.until(`return document.querySelector('#pkReactions [data-accept]')?.textContent.includes('Ruimte openen') && document.querySelector('#pkReactions').textContent.includes('half uur')`), 'existing link opens the band reply');
  await K.go('/scene/spelen');
  await K.until(`return !!document.querySelector('#scAgenda [href="/scene/spelen/wil-spelen"]')`);
  await K.click('#scAgenda [href="/scene/spelen/wil-spelen"]');
  await K.until(`return !!document.querySelector('#pkList')`);
  await K.click('#pkPlace');
  check(await K.until(`return document.querySelector('#pkForm [value=jammen]')?.checked && !!document.querySelector('#pkForm [value=sessie]')`), 'Wil spelen offers jams and sessions');
  // W42 (one word per meaning): the one-off offer reads Eén avond, never Sessie.
  check(await K.until(`const f=document.querySelector('#pkForm');return !!f&&f.textContent.includes('Eén avond')&&!/sessie/i.test(f.textContent)`), 'Wil spelen names the one-off offer Eén avond, no Sessie', await K.text('#pkForm'));
  if (SHOTS) for (const on of [false, true]) {
    await K.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: on ? 'dark' : 'light' }] });
    for (const [w, h] of [[1440, 900], [390, 844]]) { await K.size(w, h); await sleep(350); await K.ev(`document.querySelector('#pkForm [value=sessie]')?.scrollIntoView({block:'center'})`); await sleep(100); await K.shot(`${SHOTS}/w42-wilspelen-${w}-${on ? 'dark' : 'light'}.png`) }
  }
  if (SHOTS) { await K.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] }); await K.size(1440, 900); await sleep(200) }
  await K.ev(`const f=document.querySelector('#pkForm');f.querySelector('[name=inst][value=basgitaar]').checked=true; f.querySelector('[value=sessie]').checked=true; f.elements.region.value='utrecht'; f.elements.text.value='Losse sessies in het weekend';f.requestSubmit()`);
  check(await K.until(`return document.querySelector('#pkPost')?.textContent.includes('Losse sessies')`), 'session availability saved');
  await A.go('/scene/spelen/wil-spelen');
  check(await A.until(`const l=document.querySelector('#pkList');return l?.textContent.includes('Losse sessies') && l.textContent.includes('Interesse') && !l.textContent.includes('Kees')`), 'anonymous until mutual interest');

  // Keep the accepted musician on the same account through the trial and promotion.
  await A.go(`/scene/prikbord/${gid}`);
  check(await A.until(`return !!document.querySelector('#pkReactions [data-a=trial]')`),'accepted match offers a trial invitation');
  await A.click('#pkReactions [data-a=trial]');
  check(await A.until(`return document.querySelector('#trialInvite[open]')?.textContent.includes('songteksten')&&!document.querySelector('#trialResult input')`),'access explained before link creation');
  if(process.env.LISTEN_SHOTS) for (const [w,h] of [[1440,900],[390,844]]){
    await A.size(w,h); await sleep(180);
    check(await A.ev(`const d=document.getElementById('trialInvite');return d.scrollWidth<=d.clientWidth+1&&d.getBoundingClientRect().bottom<=innerHeight+1`),'trial invite fits '+w);
    await A.shot(process.env.LISTEN_SHOTS+'/trial-'+w+'.png');
  }
  await A.click('#trialInvite [data-create]');
  const pathTrial=await A.until(`const l=document.querySelector('#trialResult input');return l&&new URL(l.value).pathname`);
  check(!!pathTrial&&await A.ev(`return !!document.querySelector('#trialResult a[href="/overleg/${dc}"]')`),'link ready to share privately in the existing conversation');
  const before=await K.ev(`return (await (await fetch('/api/me')).json()).account`);
  await K.go(pathTrial);
  check(await K.until(`return document.querySelector('#inbT')?.textContent.includes('als invaller')&&document.querySelector('#inbName')?.value==='Kees'`),'musician sees role and joins as himself');
  await K.age16(); await K.click('#inbA .pri');
  // The trial link is personal for Kees (DESIGN §6.1, E16): he is in at once, no number check;
  // the band's lids may still refuse for 24 hours.
  check(await A.until(`const j=await (await fetch('/api/b/wolven/personal-joins')).json();return (j??[]).some(x=>x.name==='Kees'&&x.tier==='invaller')`),'host sees Kees joined at once with the trial link');
  check(await A.ev(`return !((await (await fetch('/api/b/wolven/requests')).json())??[]).length`),'nothing waits for a number check');
  await K.send('Page.bringToFront');
  check(await K.until(`return location.pathname.startsWith('/b/wolven/')&&document.body.dataset.tier==='invaller'`,12000),'the matched player starts as invaller');
  const trial=await K.ev(`return await (await fetch('/api/b/wolven/me')).json()`);
  check(trial.account===before&&trial.bands?.length===2&&trial.tier==='invaller','existing membership and identity survive the trial');
  await A.go('/band/leden');
  await A.until(`return document.querySelector('[data-tier-of="${trial.id}"]')?.dataset.value==='invaller'`);
  // The row opens the member's card; the tier chip lives there (U81).
  await A.ev(`document.querySelector('#bLeden [data-person="${trial.id}"]').click()`);
  await A.until(`return !!document.querySelector('#inspB [data-tier-seg="${trial.id}"] [data-tier="lid"]')`);
  await A.ev(`document.querySelector('#inspB [data-tier-seg="${trial.id}"] [data-tier="lid"]').click()`);
  check(await K.until(`const m=await (await fetch('/api/b/wolven/me')).json();return m.id===${trial.id}&&m.tier==='lid'&&m.bands.length===2`),'permanent membership uses the same musician and both bands');
  // W37 (A1 4C): a half-written post survives a reload of the form.
  await A.send('Page.bringToFront');
  await A.go('/scene/prikbord/nieuw?soort=gezocht');
  await A.until(`return !!document.querySelector('#pkForm [name=text]')`);
  await A.type('#pkForm [name=text]', 'We zoeken een drummer die van brushes houdt en op zondag kan.');
  await sleep(300);
  await A.go('/scene/prikbord/nieuw?soort=gezocht');
  check(await A.until(`return document.querySelector('#pkForm [name=text]')?.value.includes('brushes')`, 8000), 'form: a half-written post is still there after a reload', await A.ev(`return document.querySelector('#pkForm [name=text]')?.value`));
  for (const lang of ['en']) {
    await A.ev(`localStorage.setItem('akkoord.settings',JSON.stringify({...JSON.parse(localStorage.getItem('akkoord.settings')||'{}'),lang:'${lang}'}))`);
    await A.go('/scene/prikbord/nieuw?soort=ruimte');
    await A.until(`return document.documentElement.lang==='${lang}'&&!!document.querySelector('#pkForm [name=title]')`, 8000);
    const ph = await A.ev(`return document.querySelector('#pkForm [name=title]').placeholder`);
    check(!/^bv\. /.test(ph), `form (${lang}): the title example is not Dutch`, ph);
    await A.ev(`localStorage.setItem('akkoord.settings',JSON.stringify({...JSON.parse(localStorage.getItem('akkoord.settings')||'{}'),lang:'nl'}))`);
  }
} catch (e) { finish(e) }
finish();
