// Browser test of the prikbord (docs/DESIGN.md §10.9, UX §4v, docs/DISCOVERY.md
// §2.1–2.2): Overleg → Scene → Prikbord next to the agenda; a lid places a
// Gezocht (vast bandlid, with expectations) from Band → Leden; a new band is
// refused until it is 14 days old; Kees needs his Muzikantkaart for a
// Beschikbaar (Ik → Muzikantkaart), which shows no name; Kees reacts to the
// Gezocht; the band shows Interesse in Kees's post and Kees sees "een band"
// only, until he answers (mutual: a space, names); the band accepts the
// reaction (a space); a saved search ("Laat me weten") gets a quiet notice
// for a new post only; Melden on a post. SHOT_DIR=dir saves screenshots at
// 1440 and 390 wide.
// usage: node test/e2e/prikbord.mjs <baseURL> <Wolven invite> <Vlaam invite> <akkoord binary> <db>
import { execFileSync } from 'node:child_process';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, INV_W, INV_V, BIN, DB] = process.argv.slice(2);
const SHOTS = process.env.SHOT_DIR;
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
  cli('trust', '-account', acct('Kees'), '-lift-probation');
  await call(A, 'PUT', '/api/band/page', { region: 'utrecht', genres: ['folk', 'americana'] });

  // ---- the Prikbord tab next to the agenda ----
  await A.go('/overleg/scene');
  check(await A.until(`return !!document.querySelector('.sctabs a[href="/overleg/prikbord"]')&&!!document.getElementById('tPrikbord')`), 'Scene: a Prikbord tab next to the agenda, and in the side list');
  await A.ev(`document.getElementById('tPrikTab').click()`);
  check(await A.until(`return !!document.getElementById('pkFilters')`) && (await path(A)) === '/overleg/prikbord', 'Prikbord opens at /overleg/prikbord with its filters');
  check(await A.ev(`return document.getElementById('pkEmpty')?.textContent.includes('Nog niets')`), 'Prikbord: empty at first, with what to do');

  // ---- a new band may not post yet (14 days) ----
  await A.go('/band/leden');
  check(await A.until(`return !!document.getElementById('bGezocht')`), 'Band → Leden: "Gezocht plaatsen"');
  await A.ev(`document.getElementById('bGezocht').click()`);
  check(await A.until(`return document.getElementById('pkFormWhy')?.textContent.includes('nog nieuw')&&document.getElementById('pkSubmit').disabled`), 'form: a band younger than 14 days is told when it may post', await A.ev(`return document.getElementById('pkFormWhy')?.textContent`));
  sql(`UPDATE workspaces SET created_at = created_at - 15*86400`);

  // ---- Anna places a Gezocht: vast bandlid with expectations ----
  await A.go('/overleg/prikbord/nieuw?soort=gezocht');
  await A.until(`return !!document.getElementById('pkForm')&&!document.getElementById('pkFormWhy')`);
  check(await A.ev(`return document.querySelector('[name=commit]:checked')?.value==='vast'&&[...document.querySelectorAll('[name=commit]')][0].value==='vast'&&!document.getElementById('pkExpect').hidden`), 'form: Vast bandlid is the default and first, with its expectations', await A.ev(`return document.querySelector('.tkmain')?.innerText.slice(0,600)`));
  await A.ev(`document.querySelector('[name=inst][value=basgitaar]').click()`);
  await A.ev(`const s=document.querySelector('[name=region]');s.value='utrecht';s.dispatchEvent(new Event('change',{bubbles:true}))`);
  await A.type('[name=genres]', 'folk, americana');
  await A.type('[name=rhythm]', 'donderdagavond, 2× per maand');
  await A.type('[name=gigs]', '6');
  await A.type('[name=trial]', 'Eén keer meespelen in De Vorst, Utrecht');
  await A.type('[name=text]', 'Onze bassist verhuist. Wij spelen folk en americana, eigen nummers en een paar covers.');
  await shots(A, 'form');
  await A.ev(`document.getElementById('pkForm').requestSubmit()`);
  const gid = await A.until(`return /^\\/overleg\\/prikbord\\/(\\d+)$/.exec(location.pathname.replace(/^\\/b\\/[^/]+/,''))?.[1]`);
  check(!!gid, 'Gezocht placed: lands on the post', await path(A));
  check(await A.until(`return document.querySelector('#pkPost .pkexp')?.textContent.includes('donderdagavond')&&document.getElementById('pkReactions')?.textContent.includes('0 van 8')`), 'post: the expectations, and "Reacties 0 van 8 open" for the band');

  // ---- Kees: the Muzikantkaart first, then a nameless Beschikbaar ----
  await K.go('/ik/muzikantkaart');
  check(await K.until(`return document.getElementById('mkPrikbord')?.textContent.includes('Beschikbaar op het prikbord')`), 'Ik → Muzikantkaart: "Beschikbaar op het prikbord"');
  await K.ev(`document.getElementById('mkBeschikbaar').click()`);
  check(await K.until(`return document.getElementById('pkFormWhy')?.textContent.includes('Muzikantkaart')`), 'form: Beschikbaar needs the Muzikantkaart (it says so)');
  await call(K, 'PUT', '/api/me/muzikantkaart', { on: true, name: 'Kees de Bassist', instruments: ['bas'], region: 'utrecht' });
  await K.go('/overleg/prikbord/nieuw?soort=beschikbaar');
  await K.until(`return !!document.getElementById('pkForm')&&!document.getElementById('pkFormWhy')`);
  await K.ev(`document.querySelector('[name=commit][value=invaller]').click();document.querySelector('[name=inst][value=basgitaar]').click();document.querySelector('[name=inst][value=contrabas]').click()`);
  await K.ev(`const s=document.querySelector('[name=region]');s.value='utrecht';s.dispatchEvent(new Event('change',{bubbles:true}))`);
  await K.type('[name=genres]', 'folk, jazz');
  await K.type('[name=text]', 'Twintig jaar bas en contrabas. Zoek een vaste band, val ook graag in.');
  await K.ev(`document.getElementById('pkForm').requestSubmit()`);
  const kid = await K.until(`return /^\\/overleg\\/prikbord\\/(\\d+)$/.exec(location.pathname.replace(/^\\/b\\/[^/]+/,''))?.[1]`);
  check(!!kid, 'Beschikbaar placed');

  // ---- Kees saves a search on the board; it never matches existing posts ----
  await K.go('/overleg/prikbord');
  const two = await K.until(`return document.querySelectorAll('#pkList .pkcard').length===2`);
  check(two && await K.ev(`return document.querySelector('#pkList [data-post="${gid}"]')?.textContent.includes('Wolven')`), 'board: the Gezocht shows with the band\'s name, Kees\'s own post too', await K.ev(`return [...document.querySelectorAll("#pkList .pkcard")].map(c=>c.dataset.post+":"+c.innerText.slice(0,80))`));
  await K.ev(`document.querySelector('#pkFilters [data-f=kind][data-v=gezocht]').click()`);
  await K.until(`return document.querySelector('#pkFilters [data-f=kind][data-v=gezocht]')?.getAttribute('aria-pressed')==='true'`);
  await K.ev(`const s=document.querySelector('#pkFilters [name=instrument]');s.value='drums';s.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await K.until(`return document.getElementById('pkEmpty')?.textContent.includes('Niets met deze filters')`), 'filters: Gezocht + drums: nothing yet');
  await K.ev(`document.getElementById('pkSave').click()`);
  check(await toast(K, /Bewaard/), 'Laat me weten: the search is saved');
  check(await K.until(`return document.getElementById('pkSearchesLink')?.textContent.includes('1/5')`), 'board: Zoekopdrachten 1/5');
  check((await prikNotices(K)).length === 0, 'saved search: nothing matched (existing posts never match)');

  // ---- Kees reacts to the Gezocht ----
  await K.go(`/overleg/prikbord/${gid}`);
  await K.until(`return !!document.getElementById('pkReactForm')`);
  await shots(K, 'gezocht-viewer');
  await K.type('#pkReactForm textarea', 'Hoi! Ik speel twintig jaar bas, ook contrabas. Donderdag kan ik.');
  await K.ev(`document.getElementById('pkReactForm').requestSubmit()`);
  check(await K.until(`return document.getElementById('pkReact')?.textContent.includes('Verstuurd')`), 'react: Kees sees "verstuurd"');

  // ---- the board: Kees's post names nobody for Anna ----
  await A.go('/overleg/prikbord');
  await A.until(`return !!document.querySelector('#pkList [data-post="${kid}"]')`);
  const kcard = await A.ev(`return document.querySelector('#pkList [data-post="${kid}"]').textContent`);
  check(/Een muzikant/.test(kcard) && !/Kees|Vlaam/.test(kcard), 'board: a Beschikbaar shows "Een muzikant", no name, no band', kcard);
  await shots(A, 'board');

  // ---- Anna sees the reaction (the Gezocht with reactions) ----
  check((await prikNotices(A)).some(n => n.what === 'reaction'), 'notice: the band hears of the reaction');
  await A.go(`/overleg/prikbord/${gid}`);
  check(await A.until(`return document.querySelector('#pkReactions [data-reaction]')?.textContent.includes('Kees · Vlaam')&&document.getElementById('pkReactions').textContent.includes('1 van 8')`), 'post: the reaction with "Kees · Vlaam", 1 van 8 open');
  await shots(A, 'gezocht-reactions');

  // ---- Interesse: Anna's band on Kees's post ----
  await A.go(`/overleg/prikbord/${kid}`);
  await A.until(`return !!document.getElementById('pkInterestForm')`);
  await A.ev(`const s=document.querySelector('#pkInterestForm [name=about]');s.value='${gid}'`);
  await shots(A, 'interest-band');
  await A.ev(`document.getElementById('pkInterestForm').requestSubmit()`);
  check(await A.until(`return document.getElementById('pkInterest')?.textContent.includes('niet welke')`), 'Interesse: sent; the band is told the person sees "a band", not which');

  // ---- Kees sees "een band", nothing that names it ----
  const kn = await prikNotices(K);
  check(kn.some(n => n.what === 'interest') && !JSON.stringify(kn).includes('Wolven'), 'notice: "een band heeft interesse", no name', kn);
  await K.go(`/overleg/prikbord/${kid}`);
  check(await K.until(`return document.querySelector('#pkInterests [data-interest]')?.textContent.includes('Een band')`), 'Kees: "Een band" with its region and genres');
  const seen = await K.ev(`return document.getElementById('pkInterests').textContent`);
  check(!/Wolven|Anna/.test(seen) && /Utrecht e\.o\./.test(seen) && /americana/.test(seen) && /donderdagavond/.test(seen), 'Kees: region, genres and the band\'s Gezocht, without the name', seen);
  await shots(K, 'interest-person');
  await K.ev(`document.querySelector('#pkInterests [data-answer]').click()`);
  check(await K.until(`return document.querySelector('#pkInterests [data-interest]')?.textContent.includes('Wolven')&&!!document.querySelector('#pkInterests a[href^="/overleg/ruimte/"]')`), 'mutual: Kees now sees Wolven (Anna) and a space');
  await shots(K, 'interest-mutual');
  check((await prikNotices(A)).some(n => n.what === 'mutual' && n.band === 'Kees de Bassist'), 'mutual: the band hears it with Kees\'s name');
  await A.go(`/overleg/prikbord/${kid}`);
  check(await A.until(`return !!document.querySelector('#pkInterest a[href^="/overleg/ruimte/"]')`), 'mutual: Anna gets the way to the space');

  // ---- Anna accepts the reaction: the space with the reaction as first message ----
  await A.go(`/overleg/prikbord/${gid}`);
  await A.until(`return !!document.querySelector('#pkReactions [data-accept]')`);
  await A.ev(`document.querySelector('#pkReactions [data-accept]').click()`);
  const sp = await A.until(`return /^\\/overleg\\/ruimte\\/(\\d+)/.exec(location.pathname.replace(/^\\/b\\/[^/]+/,''))?.[1]`);
  check(!!sp, 'Kennismaken: Anna lands in the shared space', await path(A));
  const msgs = await A.ev(`const c=(await (await fetch('/api/convs?space=${sp}&kind=channel')).json())[0];return (await (await fetch('/api/convs/'+c.id+'/messages')).json()).messages.map(m=>m.body)`);
  check(msgs.some(b => b.includes('twintig jaar bas')), 'Kennismaken: the reaction is in the space', msgs);
  check((await prikNotices(K)).some(n => n.what === 'accepted'), 'Kees hears that the band wants to meet');

  // ---- a new post matches Kees's saved search: one quiet notice ----
  await call(A, 'POST', '/api/prikbord', { kind: 'gezocht', commitments: ['invaller'], instruments: ['drums'], region: 'utrecht', genres: ['folk'], text: 'Invaller voor 21 december.' });
  const match = (await prikNotices(K)).find(n => n.what === 'match');
  check(!!match && /drums/.test(match.day), 'saved search: a new post matches (one notice)', match);
  check(match && match.alert == null, 'saved search: no push for a match', match?.alert);
  await K.go('/overleg/prikbord/zoekopdrachten');
  check(await K.until(`return document.querySelector('#pkSearches [data-search]')?.textContent.includes('Gezocht · drums')`), 'Zoekopdrachten: the saved search, with Pauzeren and Verwijderen');
  await K.ev(`document.querySelector('#pkSearches [data-pause]').click()`);
  check(await K.until(`return document.querySelector('#pkSearches [data-search]')?.textContent.includes('gepauzeerd')`), 'Zoekopdrachten: paused');

  // ---- Melden on a post hides it from the reporter ----
  await call(A, 'POST', '/api/prikbord', { kind: 'ruimte', title: 'Oefenruimte op dinsdag', region: 'utrecht' });
  const rid = (await call(K, 'GET', '/api/prikbord?kind=ruimte')).j.posts[0]?.id;
  await K.go(`/overleg/prikbord/${rid}`);
  await K.until(`return !!document.getElementById('pkMore')`);
  await K.ev(`document.getElementById('pkMore').click()`);
  await K.until(`return [...document.querySelectorAll('[role=menu] [role=menuitem]')].some(x=>x.textContent.includes('Melden'))`);
  await K.ev(`[...document.querySelectorAll('[role=menu] [role=menuitem]')].find(x=>x.textContent.includes('Melden')).click()`);
  await K.until(`return !!document.getElementById('reportSend')`);
  await K.ev(`document.getElementById('reportSend').click()`);
  check(await toast(K, /Gemeld/), 'Melden on a post');
  check(!(await call(K, 'GET', '/api/prikbord')).j.posts.some(p => p.id === rid), 'Melden: the post is gone for the reporter');

  // ---- Close as Gevonden ----
  await K.go(`/overleg/prikbord/${kid}`);
  await K.until(`return !!document.querySelector('#pkOwner [data-a=close]')`);
  await K.ev(`document.querySelector('#pkOwner [data-a=close]').click()`);
  await K.until(`return [...document.querySelectorAll('[role=menu] [role=menuitem]')].some(x=>x.textContent.includes('Gevonden'))`);
  await K.ev(`[...document.querySelectorAll('[role=menu] [role=menuitem]')].find(x=>x.textContent.includes('Gevonden')).click()`);
  check(await K.until(`return document.getElementById('pkOwner')?.textContent.includes('gevonden')`), 'Sluiten: Gevonden');
  await K.go('/overleg/prikbord/mijn');
  check(await K.until(`return document.querySelector('#pkMineList [data-post="${kid}"]')?.textContent.includes('Gevonden')`), 'Van mij: the closed post shows as Gevonden');
  await K.size(390, 844);
  await K.go('/overleg/prikbord');
  check(await K.until(`return !!document.getElementById('pkFilters')&&document.documentElement.scrollWidth<=390`), 'phone: the board fits 390 wide', await K.ev(`return document.documentElement.scrollWidth`));
} catch (e) { finish(e) }
finish();
