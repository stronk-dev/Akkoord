// Browser test of repertoire answers (DESIGN §10.12, UX §4y). Lars switches
// on "Overlap tonen bij invallers, prikbord en jams" in De Wolven's
// Bandinstellingen (off by default) and sees the band's own list in numbers.
// Koperkapel (Kees) opts in too. Sanne (Uilen, no band list) pastes her own
// "Nummers die ik ken" on the Muzikantkaart. Then the fraction shows in four
// places, and only the number: Kees in De Wolven's invaller results ("kent 9
// van de 14", the gig's setlist; the two originals never match), Sanne's
// reaction to De Wolven's Gezocht ("kent 6 van jullie 14"), and Kees's samen
// spelen card after a jam ("kent 3 van jullie 11" for Sanne; nothing for
// Dirk, who knows too little). Each player at the jam can see only their
// own match count for the pool. No title leaves its band in any answer, and
// switching off removes it.
// SHOTS=<dir>: screenshots at 1440 and 390 of the setting, the list and the
// fraction in each place.
// usage: node test/e2e/repertoire.mjs <baseURL> <newWolven> <newKoperkapel> <newUilen> <newVossen> <bin> <db>
import { execFileSync } from 'node:child_process';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, NEW_W, NEW_K, NEW_U, NEW_V, BIN, DB] = process.argv.slice(2);
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const sql = q => execFileSync('sqlite3', [DB, q], { encoding: 'utf8' }).trim();
const acct = name => /^(\d+)\s/m.exec(cli('list', '-q', name).split('\n').slice(1).find(l => l.includes(name)) ?? '')?.[1];
const SHOTS = process.env.SHOTS;
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});const t=await r.text();let j=null;try{j=JSON.parse(t)}catch{};return {status:r.status,j,t}`);
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const DAY = iso(new Date(Date.now() + 10 * 864e5)), YESTERDAY = iso(new Date(Date.now() - 864e5));
const toast = (p, re) => p.until(`const t=document.getElementById('toast');return t&&${re}.test(t.textContent)&&t.textContent`);
const visible = p => p.send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(Document.prototype,'hidden',{get:()=>false});Object.defineProperty(Document.prototype,'visibilityState',{get:()=>'visible'})` });
async function shots(p, name, el) {
  if (!SHOTS) return;
  for (const [w, h] of [[1440, 1000], [390, 844]]) {
    await p.size(w, h); await sleep(300);
    if (el) await p.ev(`const e=document.querySelector(${JSON.stringify(el)});if(e){e.scrollIntoView({block:'start'});let s=e.parentElement;while(s&&s.scrollHeight<=s.clientHeight+1)s=s.parentElement;(s||document.scrollingElement).scrollBy(0,-72)}`);
    await sleep(150);
    if (name === 'jam') check(await p.ev(`return [...document.querySelectorAll('#scPool .scpool li')].every(row => {
      const open = row.querySelector('[data-sc="open"]'), vote = row.querySelector('[data-sc="vote"]');
      return open && vote && open.offsetTop === vote.offsetTop && vote.getBoundingClientRect().right <= innerWidth;
    })`), `jam pool: open and vote stay aligned at ${w}px`);
    await p.shot(`${SHOTS}/repertoire-${name}-${w}.png`);
  }
  await p.size(1280, 900); await sleep(200);
}
const openDay = async (p, day) => {
  await p.go('/planner/' + day.slice(0, 7));
  await p.until(`return !!document.querySelector('.pday[data-day="${day}"] .dn')`);
  await p.click(`.pday[data-day="${day}"] .dn`);
};

const WOLF = [['Hey Jude', 'The Beatles'], ["Don't Stop Me Now", 'Queen'], ['Zoutelande', 'BLØF'], ['Losing My Religion', 'R.E.M.'], ['Wonderwall', 'Oasis'], ['Hotel California', 'Eagles'],
  ['Viva la Vida', 'Coldplay'], ['Creep', 'Radiohead'], ['Señorita', 'Shawn Mendes'], ['Africa', 'Toto'], ['Valerie', 'Amy Winehouse'], ['Jolene', 'Dolly Parton'], ['Nachtbus', ''], ['Wolvenlied', 'De Wolven']];
const KOPER = [['hey jude', 'Beatles'], ['Dont stop me now!', 'QUEEN'], ['Zoutelande', 'Blof'], ['Losing my religion', 'REM'], ['Wonderwall - Live', 'Oasis'], ['Hotel California (Live)', 'The Eagles'],
  ['Viva La Vida', 'coldplay'], ['Creep', 'Radiohead'], ['Senorita', 'Shawn Mendes'], ['Nachtbus', 'De Wolven'], ['Wolvenlied', 'De Wolven']];
const song = async (p, [title, artist]) => (await call(p, 'POST', '/api/songs', { body: `Title: ${title}\n${artist ? `Artist: ${artist}\n` : ''}\n[Couplet]\nC\nla la` })).j.id;
const leaks = (text, lists) => lists.flat().map(x => x[0]).filter(t => text.toLowerCase().includes(t.toLowerCase()));

try {
  const L = await newPage(BASE), K = await newPage(BASE), S = await newPage(BASE), D = await newPage(BASE);
  for (const p of [L, K, S, D]) { await visible(p); await p.size(1280, 900) }
  await L.join(NEW_W, 'Lars');
  await K.join(NEW_K, 'Kees');
  await S.join(NEW_U, 'Sanne');
  await D.join(NEW_V, 'Dirk');
  for (const n of ['Lars', 'Kees', 'Sanne', 'Dirk']) cli('trust', '-account', acct(n), '-lift-probation');
  sql(`UPDATE workspaces SET created_at = created_at - 15*86400`);
  const wolf = [];
  for (const s of WOLF) wolf.push(await song(L, s));
  for (const s of KOPER) await song(K, s);
  check(wolf.every(Boolean), 'setup: De Wolven has 14 songs (12 covers, 2 of their own)');

  // ---------- Lars: the switch in Bandinstellingen ----------
  await L.go('/band/bandpagina#gevonden');
  check(await L.until(`return !!document.querySelector('#rpBand #rpOn')`), 'Bandpagina → Gevonden worden: the Repertoire-overlap section');
  check(await L.ev(`return !document.getElementById('rpOn').checked&&document.querySelector('#rpBand .rplead').textContent.includes('Standaard staat dit uit')`), 'off by default, and it says so');
  check(await L.ev(`const t=document.getElementById('rpBand').textContent;return t.includes('titel en artiest')&&t.includes('Nooit songteksten, akkoorden of grepen')&&t.includes('Eigen nummers')`), 'it says what is compared and what never is');
  check(await L.ev(`return document.getElementById('rpOn').getAttribute('aria-label').includes('jams') && document.getElementById('rpBand').textContent.includes('een uur')`), 'the switch explains the jam comparison and its limit');
  check(!(await L.ev(`return !!document.getElementById('rpStat')`)), 'off: no numbers');
  await L.ev(`document.getElementById('rpOn').click()`);
  check(await toast(L, /Repertoire-overlap staat aan/), 'switch on: toast');
  check(await L.until(`const s=document.getElementById('rpStat');return s&&[...s.querySelectorAll('b')].map(b=>b.textContent).join()==='14,12,2'`), 'on: 14 active songs, 12 covers, 2 of their own', await L.ev(`return document.getElementById('rpStat')?.textContent`));
  check(await L.ev(`return document.getElementById('rpBand').textContent.includes('telt mee vanaf')`), 'on: says when changes count');
  await shots(L, 'setting', '#rpBand');
  check((await call(K, 'PUT', '/api/band/repertoire', { on: true })).status === 200, 'Koperkapel opts in too (API)');

  // ---------- Sanne: Nummers die ik ken ----------
  await S.go('/ik/muzikantkaart');
  check(await S.until(`return !!document.querySelector('#rpOwn #rpAdd')`), 'Muzikantkaart: "Nummers die ik ken"');
  check(await S.ev(`return document.querySelector('#rpOwn .rplead').textContent.includes('Alleen jij ziet deze lijst')&&!!document.getElementById('rpEmpty')`), 'private, and empty to start');
  await S.ev(`document.querySelector('#rpPaste summary').click()`);
  await S.ev(`const t=document.getElementById('rpText');t.value='1. Africa - Toto\\n2. Valerie - Amy Winehouse\\n3. Creep – Radiohead\\n4. Hey Jude - The Beatles\\n5. Wonderwall - Oasis\\nIets zonder artiest';t.dispatchEvent(new Event('input'))`);
  check(await S.until(`return document.getElementById('rpPasteSum').textContent==='5 nummers herkend, 1 zonder artiest.'`), 'paste: "5 nummers herkend, 1 zonder artiest" while typing');
  await shots(S, 'paste', '#rpOwn');
  await S.ev(`document.getElementById('rpPasteGo').click()`);
  check(await toast(S, /5 nummers toegevoegd, 1 zonder artiest overgeslagen/), 'added: toast says what was skipped');
  check(await S.until(`return document.getElementById('rpCount')?.textContent==='5 nummers'`), 'the list: 5 nummers');
  await S.ev(`const f=document.getElementById('rpAdd');f.elements.title.value='Jolene';f.elements.artist.value='Dolly Parton';f.requestSubmit()`);
  check(await S.until(`return document.getElementById('rpCount')?.textContent==='6 nummers'&&document.querySelector('#rpList li b').textContent==='Jolene'`), 'one by one: Jolene on top, 6 nummers');
  await S.ev(`const f=document.getElementById('rpAdd');f.elements.title.value='Lied zonder';f.requestSubmit()`);
  check(await toast(S, /Vul ook de artiest in/), 'an artist is required');
  await S.ev(`const f=document.getElementById('rpAdd');f.elements.title.value='Zoutelande';f.elements.artist.value='BLØF';f.requestSubmit()`);
  await S.until(`return document.getElementById('rpCount')?.textContent==='7 nummers'`);
  await S.ev(`[...document.querySelectorAll('#rpList li')].find(l=>l.textContent.includes('Zoutelande')).querySelector('[data-rm]').click()`);
  check(await S.until(`return document.getElementById('rpCount')?.textContent==='6 nummers'&&!document.getElementById('rpList').textContent.includes('Zoutelande')`), 'Weghalen: one song off the list');
  await shots(S, 'list', '#rpOwn');
  check((await call(L, 'GET', '/api/me/repertoire')).j.songs.length === 0, "nobody else reads Sanne's list");

  // ---------- 1. invaller results: kent 9 van de 14 ----------
  check((await call(K, 'PUT', '/api/me/invaller', { instruments: ['basgitaar'], region: 'utrecht' })).status === 200, 'Kees: on the invallerlijst (API)');
  const set = (await call(L, 'POST', '/api/setlists', { name: 'Winterset', items: wolf.map(song => ({ song })) })).j;
  const ev = (await call(L, 'POST', '/api/planner/events', { day: DAY, part: 'avond', kind: 'optreden', start: '20:30', place: 'De Vorst', state: 'bevestigd', setlist: set.id })).j;
  const asked = await call(L, 'POST', `/api/planner/events/${ev.id}/invaller`, { instruments: ['basgitaar'], region: 'utrecht' });
  check(asked.status === 201, 'Lars asks for a bassist (API)', asked);
  check((await call(K, 'POST', `/api/invaller/vragen/${asked.j.requests[0].id}`, { answer: 'kan' })).status === 200, 'Kees: Kan');
  await openDay(L, DAY);
  const keesRow = `[...document.querySelectorAll('[data-inval="${ev.id}"] .ivp')].find(r=>r.querySelector('b')?.textContent==='Kees · basgitaar')`;
  check(await L.until(`return ${keesRow}?.querySelector('.rphint')?.textContent==='kent 9 van de 14'`, 8000), 'invaller: "Kees · basgitaar" with "kent 9 van de 14"', await L.ev(`return document.querySelector('[data-inval="${ev.id}"]')?.textContent`));
  check(await L.ev(`return ${keesRow}.querySelector('.rphint').title.includes('nooit')`), 'the hint explains: never which songs');
  await shots(L, 'invaller', `[data-inval="${ev.id}"]`);
  const raw = (await call(L, 'GET', `/api/planner/events/${ev.id}/invaller`)).t;
  check(raw.includes('"knows":{"known":9,"of":14}') && !leaks(raw, [KOPER]).length && !raw.includes('Koperkapel'), 'the API: only {known, of}, no title or band', leaks(raw, [KOPER]));

  // ---------- 2. prikbord reactions: kent 6 van jullie 14 ----------
  const placed = await call(L, 'POST', '/api/prikbord', { kind: 'gezocht', commitments: ['vast'], instruments: ['basgitaar'], region: 'utrecht', genres: ['pop'], text: 'Covers, voor de lange termijn.', rhythm: 'donderdagavond, 2× per maand', gigs: 8 });
  check(placed.status === 201, 'De Wolven places a Gezocht (API)', placed);
  const post = placed.j, reacted = await call(S, 'POST', `/api/prikbord/${post.id}/react`, { text: 'Ik speel bas en ken een flink deel van jullie covers.' });
  check(reacted.status === 201, 'Sanne reacts to the Gezocht (API)', reacted);
  await L.go(`/scene/prikbord/${post.id}`);
  check(await L.until(`return document.querySelector('#pkReactions [data-reaction] .rphint')?.textContent==='kent 6 van jullie 14'`), 'prikbord: Sanne\'s reaction with "kent 6 van jullie 14"', await L.ev(`return document.getElementById('pkReactions')?.textContent`));
  await shots(L, 'prikbord', '#pkReactions');
  const pr = (await call(L, 'GET', `/api/prikbord/${post.id}`)).t;
  check(!leaks(pr, [[['Africa'], ['Valerie'], ['Jolene'], ['Wonderwall']]]).length, 'the API: none of her titles');

  // ---------- 3. samen spelen: kent 3 van jullie 11 ----------
  const jam = (await call(L, 'POST', '/api/planner/events', { day: YESTERDAY, part: 'avond', kind: 'optreden', start: '20:30', state: 'bevestigd' })).j;
  check((await call(L, 'PUT', `/api/scene/events/${jam.id}`, { visibility: 'hub', kind: 'jam', region: 'utrecht', instruments: { gitaar: 0, bas: 0, drums: 0 } })).status === 200, 'setup: yesterday\'s open jam');
  for (const [p, inst] of [[K, 'bas'], [S, 'gitaar'], [D, 'drums']]) {
    const r = await call(p, 'PUT', `/api/scene/events/${jam.id}/rsvp`, { category: 'meespelen', instrument: inst, show_name: true, rules: true });
    check(r.status === 200 && r.j.status === 'going', `setup: ${inst} played`, r);
  }
  // The viewer's own overlap on a jam, independent of samen spelen below.
  const path = `/api/scene/events/${jam.id}`;
  for (const song of wolf.slice(0, 7)) await call(L, 'POST', path + '/pool', { song });
  check(!(await call(K, 'GET', path)).j.pool_knows, 'seven songs: no pool comparison yet');
  await call(L, 'POST', path + '/pool', { song: wolf[9] });
  const page = (await call(K, 'GET', path)).j;
  check(JSON.stringify(page.pool_knows) === '{"known":7,"of":8}', 'jam pool: only the count for the signed-in player', page.pool_knows);
  check(!(await call(D, 'GET', path)).j.pool_knows, 'jam pool: no fraction for Dirk below the threshold');
  const vote = await call(K, 'POST', path + '/votes', { pool: page.pool[0].id, on: true });
  check(vote.status === 204, 'voting keeps the same pool', vote);
  await K.go(`/scene/${jam.id}`);
  check(await K.until(`return document.querySelector('#scPool .scmine')?.textContent.trim()==='Je kent 7 van de 8'`), 'jam pool: Je kent 7 van de 8 after a vote');
  await shots(K, 'jam', '#scPool');
  await call(L, 'POST', path + '/pool', { song: wolf[8] });
  check(!(await call(K, 'GET', path)).j.pool_knows, 'the pool changed: no second comparison in the first hour');
  check((await call(L, 'GET', path)).j.pool_knows?.known === 9, 'the host sees only their own fraction and has a separate limit');
  const srow = name => `[...document.querySelectorAll('#scSamen .smrow')].find(r=>r.querySelector('.smwho b')?.textContent===${JSON.stringify(name)})`;
  check(await K.until(`return ${srow('Sanne')}?.querySelector('.rphint')?.textContent==='kent 3 van jullie 11'`), 'samen spelen: Sanne "kent 3 van jullie 11"', await K.ev(`return document.getElementById('scSamen')?.textContent`));
  check(await K.ev(`return !!${srow('Dirk')}&&!${srow('Dirk')}.querySelector('.rphint')`), 'samen spelen: below the threshold, nothing for Dirk (not "0")');
  await shots(K, 'samen', '#scSamen');

  // ---------- switching off ----------
  await L.go('/band/bandpagina#gevonden');
  await L.until(`return !!document.querySelector('#rpBand #rpOn')`);
  await L.ev(`document.getElementById('rpOn').click()`);
  check(await toast(L, /staat uit/), 'Lars switches it off');
  check(!(await call(L, 'GET', `/api/planner/events/${ev.id}/invaller`)).t.includes('knows'), 'off: no fraction in the invaller results');
  check(!(await call(L, 'GET', path)).j.pool_knows, 'off: no fraction in the jam');
  check(sql(`SELECT count(*) FROM repertoire_band WHERE workspace_id = (SELECT id FROM workspaces WHERE name = 'De Wolven')`) === '0', "off: De Wolven's snapshot is gone");
  finish();
} catch (e) { finish(e) }
