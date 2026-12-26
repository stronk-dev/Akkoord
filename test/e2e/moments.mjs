// Browser test of moment cards (DESIGN §10.12, UX §4y). De Wolven (Lars,
// Kees, Jeroen) has been on Akkoord for three weeks. Jeroen (bas) leaves;
// a day later Lars sees, on top of Liedjes, "Jeroen is uit de band. Een
// nieuw bandlid zoeken?" and lands on a prikbord draft (Gezocht, Vast
// bandlid, basgitaar ticked). A gig in five days has no drummer (Kees can't):
// a day later "Niemand voor drums" opens Invaller zoeken on that gig with
// drums on. After four weeks without a bandgids listing or agenda entry:
// "Laat de scene jullie vinden"; Niet nu hides it. Sanne (Koperkapel) has a
// Muzikantkaart and a band in her region asked for an invaller: "Op de
// invallerlijst?" opens her list. Piet (Uilen) played at yesterday's jam:
// "Nog eens samen spelen?" opens the jam. Ik → Instellingen → "Tips op het
// juiste moment" off: no card. Nothing reaches the bell.
// SHOTS=<dir>: each card and the switch at 1440 and 390 wide.
// usage: node test/e2e/moments.mjs <baseURL> <newWolven> <newKoperkapel> <newUilen> <bin> <db>   (see run.sh)
import { sceneAction } from './scene-check.mjs';
import { execFileSync } from 'node:child_process';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, NEW_W, NEW_K, NEW_U, BIN, DB] = process.argv.slice(2);
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const sql = q => execFileSync('sqlite3', [DB, q], { encoding: 'utf8' }).trim();
const acct = name => sql(`SELECT account_id FROM members WHERE display_name = '${name}' LIMIT 1`);
const SHOTS = process.env.SHOTS;
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const GIG = iso(new Date(Date.now() + 5 * 864e5)), YESTERDAY = iso(new Date(Date.now() - 864e5));
const NOW = () => Math.floor(Date.now() / 1000);
const W = 'de-wolven', K = 'koperkapel', U = 'uilen';
const visible = p => p.send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(Document.prototype,'hidden',{get:()=>false});Object.defineProperty(Document.prototype,'visibilityState',{get:()=>'visible'})` });
const card = p => p.until(`const c=document.querySelector('#scTip .momc');return c&&!!document.querySelector('#scTip .momc')&&c.offsetParent?c.dataset.kind:false`, 8000);
const title = p => p.ev(`return document.querySelector('#scTip h3')?.textContent||''`);
async function shots(p, name, slug, el) {
  if (!SHOTS) return;
  for (const [w, h] of [[1440, 1000], [390, 844]]) {
    await p.size(w, h);
    // A phone opens on the list (a wide screen also shows a sheet next to it).
    if (slug) { await overview(p, slug); await card(p) }
    if (el) await p.ev(`document.querySelector(${JSON.stringify(el)})?.scrollIntoView({block:'center'})`);
    await sleep(350);
    await p.shot(`${SHOTS}/${name}-${w}.png`);
  }
  await p.size(1280, 900);
  if (slug) { await overview(p, slug); await card(p) }
}
async function overview(p, slug) { await p.go(`/b/${slug}/scene`); await p.until(`return document.body.dataset.ready==='1'`) }

try {
  const L = await page(), Ke = await page(), J = await page(), S = await page(), P = await page();
  for (const p of [L, Ke, J, S, P]) await visible(p);
  await L.join(NEW_W, 'Lars');
  cli('trust', '-account', acct('Lars'), '-lift-probation'); // new accounts' invites wait for review
  for (const [p, n] of [[Ke, 'Kees'], [J, 'Jeroen']]) {
    const inv = (await call(L, 'POST', '/api/invites', {})).j;
    check(!!inv?.path, `setup: an invite for ${n}`, inv);
    await p.go(inv.path);
    await p.until(`return !document.querySelector('#inbName').hidden`);
    await p.type('#inbName', n); await p.age16(); await p.click('#inbA .pri');
    const req = await L.until(`const r=await (await fetch('/api/requests')).json();return r.find(x=>x.name===${JSON.stringify(n)})`, 15000);
    await call(L, 'POST', `/api/requests/${req?.id}`, { approve: true });
    check(await p.until(`return (await fetch('/api/me')).ok`, 20000), `setup: ${n} joined De Wolven`);
  }
  await S.join(NEW_K, 'Sanne');
  await P.join(NEW_U, 'Piet');
  for (const n of ['Kees', 'Jeroen', 'Sanne', 'Piet']) cli('trust', '-account', acct(n), '-lift-probation');
  check(sql(`SELECT count(*) FROM members WHERE tier = 'lid'`) === '5', 'setup: five lids', sql(`SELECT display_name, tier FROM members`));
  // Three weeks on Akkoord (old enough to ask invallers, not yet four weeks).
  sql(`UPDATE workspaces SET created_at = ${NOW() - 21 * 86400}; UPDATE members SET created_at = ${NOW() - 21 * 86400};`);
  await call(Ke, 'PUT', '/api/planner/roles', { roles: ['drums'] });
  await call(J, 'PUT', '/api/planner/roles', { roles: ['bas'] });
  await call(L, 'PUT', '/api/planner/required', { roles: ['drums'] });
  const jeroen = (await call(J, 'GET', '/api/me')).j.id;

  // ---------- 1. a member left ----------
  check((await call(L, 'DELETE', `/api/members/${jeroen}`)).status < 300, 'setup: Lars removes Jeroen');
  await overview(L, W);
  await sleep(800);
  check(await L.ev(`return !document.querySelector('#scTip .momc')`), 'no card on the day Jeroen left');
  sql(`UPDATE members SET removed_at = ${NOW() - 25 * 3600} WHERE id = ${jeroen}`);
  await overview(L, W);
  check(await card(L) === 'member_left', 'a day later: the member_left card on Voor jou');
  check(/Jeroen is uit de band/.test(await title(L)), 'card: "Jeroen is uit de band. Een nieuw bandlid zoeken?"', await title(L));
  check(await L.ev(`const t=document.querySelector('#scTip .momc').textContent;return t.includes('speelde bas')&&t.includes('De Wolven')&&t.includes('Niet nu')`), 'card: says why (speelde bas), the band, and Niet nu');
  check(await L.ev(`return !!document.querySelector('#scForYou #scTip .momc') && document.getElementById('sMoment').hidden`), 'Scene tips appear only under Voor jou');
  check(!(await L.ev(`return /\\p{Extended_Pictographic}/u.test(document.querySelector('#scTip').textContent)`)), 'card: no emoji');
  await shots(L, 'moment-member-left', W);
  if (SHOTS) {
    await L.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
    for (const [w, h] of [[1440, 1000], [390, 844]]) { await L.size(w, h); await overview(L, W); await card(L); await sleep(350); await L.shot(`${SHOTS}/moment-member-left-light-${w}.png`) }
    await L.send('Emulation.setEmulatedMedia', { features: [] });
    await L.size(1280, 900); await overview(L, W); await card(L);
  }
  await sceneAction(L, 'replace', '#scTip [data-mc=act][data-i="0"]');
  check(await L.until(`return location.pathname.endsWith('/scene/prikbord/nieuw')&&!!document.getElementById('pkForm')`), 'Nieuw bandlid zoeken opens a prikbord draft');
  check(await L.until(`return document.querySelector('#pkForm [data-kind=gezocht]')?.getAttribute('aria-checked')==='true'`), 'draft: kind Gezocht');
  check(await L.ev(`return document.querySelector('#pkForm [name=commit][value=vast]')?.checked`), 'draft: Vast bandlid');
  check(await L.ev(`return [...document.querySelectorAll('#pkForm [name=inst]:checked')].map(x=>x.value).join()`) === 'basgitaar', "draft: Jeroen's instrument (basgitaar) prefilled");
  check(await L.ev(`return (await (await fetch('/api/prikbord')).json()).posts.length`) === 0, 'draft: nothing was posted');
  check((await call(L, 'GET', '/api/momenten')).j.card?.kind !== 'member_left', 'acted on: the card does not come back');

  // ---------- 2. a gig without a drummer ----------
  const gig = (await call(L, 'POST', '/api/planner/events', { day: GIG, part: 'avond', kind: 'optreden', start: '20:30', state: 'bevestigd' })).j;
  await call(Ke, 'PUT', '/api/planner/availability', { day: GIG, part: 'avond', answer: 'niet' });
  await overview(L, W);
  await sleep(800);
  check(!(await L.ev(`return !!document.querySelector('#scTip .momc')`)), 'no gig card on the day of the answer');
  sql(`UPDATE events SET state_at = ${(NOW() - 2 * 86400) * 1000} WHERE id = ${gig.id}; UPDATE availability SET updated_at = ${NOW() - 2 * 86400};`);
  await overview(L, W);
  check(await card(L) === 'gig_gap', 'a day later: the gig_gap card');
  check(/Niemand voor drums op/.test(await title(L)), 'card: "Niemand voor drums op …"', await title(L));
  await shots(L, 'moment-gig-gap', W);
  await L.click('#scTip [data-mc=act]');
  check(await L.until(`return location.pathname.includes('/planner/')&&!!document.querySelector('form.ivform[data-ivform="${gig.id}"]')`, 10000), 'Invaller zoeken opens on that gig, form open');
  check(await L.until(`return document.querySelector('.ivchip[data-chip=drums]')?.getAttribute('aria-pressed')==='true'`), 'form: drums is on');
  check(await L.ev(`return location.search`) === '', 'planner: the link parameters are gone');

  // ---------- 3. four weeks, nobody can find the band ----------
  sql(`UPDATE workspaces SET created_at = ${NOW() - 30 * 86400} WHERE slug = '${W}'`);
  await overview(L, W);
  check(await card(L) === 'be_found', 'after four weeks: "Laat de scene jullie vinden"');
  check(await L.ev(`return document.querySelector('#scTip .momc').textContent.includes('bandgids')`), 'card: says it is not in the bandgids');
  await shots(L, 'moment-be-found', W);
  await L.click('#scTip [data-mc=mute]');
  check(await L.until(`return /30 dagen/.test(document.getElementById('toast')?.textContent||'')`), 'Niet nu: a toast says 30 days');
  check(await L.ev(`return !document.querySelector('#scTip .momc')`), 'Niet nu: the card is gone');
  // Reload once the server holds the answer (a busy runner may still be sending it).
  for (let end = Date.now() + 10000; Date.now() < end && sql(`SELECT count(*) FROM moment_mutes WHERE account_id=${acct('Lars')} AND kind='be_found'`) === '0';) await sleep(150);
  await overview(L, W);
  await sleep(800);
  check(await L.ev(`return !document.querySelector('#scTip .momc')`), 'Niet nu: not back after a reload');
  // Restore just this fixture to exercise the other destination.
  for (const table of ['moment_cards', 'moment_mutes']) sql(`DELETE FROM ${table} WHERE account_id=${acct('Lars')} AND kind='be_found'`);
  await overview(L, W);
  check(await card(L) === 'be_found', 'restore the discovery tip');
  await L.click('#scTip [data-mc=act][data-i="1"]');
  check(await L.until(`return location.pathname.endsWith('/scene/spelen')&&!!document.querySelector('#scAgenda')`), 'Spelen opens the Scene calendar');
  // Kees closes his own with ×: it does not come back.
  await overview(Ke, W);
  const kk = await card(Ke);
  check(!!kk, 'Kees: a card of his own', kk);
  await Ke.click('#scTip [data-mc=dismiss]');
  for (let end = Date.now() + 10000; Date.now() < end && sql(`SELECT count(*) FROM moment_cards WHERE account_id=${acct('Kees')} AND kind='${kk}' AND done_at IS NOT NULL`) === '0';) await sleep(150);
  await overview(Ke, W);
  await sleep(800);
  check(await Ke.ev(`return document.querySelector('#scTip .momc')?.dataset.kind`) !== kk, 'Kees: the closed card does not come back');

  // ---------- 4. the invallerlijst, where there is demand ----------
  sql(`INSERT INTO musician_cards(account_id, shown, name, region, updated_at) VALUES (${acct('Sanne')}, 1, 'Sanne', 'utrecht', 0)`);
  await overview(S, K);
  await sleep(800);
  check(await S.ev(`return !document.querySelector('#scTip .momc')`), 'Sanne: no card without demand in her region');
  const wid = sql(`SELECT id FROM workspaces WHERE slug = '${W}'`);
  sql(`INSERT INTO invaller_requests(workspace_id, kind, instrument, region, day, part, state, created_at) VALUES (${wid}, 'invaller', 'drums', 'utrecht', '${GIG}', 'avond', 'closed', ${(NOW() - 2 * 86400) * 1000})`);
  await overview(S, K);
  check(await card(S) === 'sub_list', 'Sanne: "Op de invallerlijst?" once a band in her region asked');
  check(await S.ev(`return document.querySelector('#scTip .momc').textContent.includes('Utrecht')`), 'card: names the region');
  await shots(S, 'moment-sub-list', K);
  await S.click('#scTip [data-mc=act]');
  check(await S.until(`return location.pathname.endsWith('/ik/muzikantkaart')&&!!document.getElementById('ivList')`, 10000), 'Instrumenten kiezen opens the invallerlijst');

  // ---------- 5. the day after a jam ----------
  const ev = (await call(L, 'POST', '/api/planner/events', { day: YESTERDAY, part: 'avond', kind: 'optreden', start: '20:30', state: 'bevestigd' })).j;
  const set = await call(L, 'PUT', `/api/scene/events/${ev.id}`, { visibility: 'hub', kind: 'jam', region: 'utrecht', instruments: { gitaar: 0, bas: 0 } });
  check(set.status === 200, 'setup: yesterday\'s open jam', set);
  for (const [p, inst] of [[S, 'gitaar'], [P, 'bas']]) {
    const r = await call(p, 'PUT', `/api/scene/events/${ev.id}/rsvp`, { category: 'meespelen', instrument: inst, show_name: true, rules: true });
    check(r.status === 200, `setup: ${inst} signed up`, r);
  }
  await overview(P, U);
  check(await card(P) === 'after_jam', 'Piet: "Nog eens samen spelen?" the day after');
  check(await P.ev(`return document.querySelector('#scTip .momc').textContent.includes('De Wolven')`), 'card: names the host');
  await shots(P, 'moment-after-jam', U);
  const bell = (await call(P, 'GET', '/api/notices')).j.filter(n => /moment|tip/i.test(JSON.stringify(n))).length;
  check(bell === 0, 'nothing about the cards in the bell');
  await P.click('#scTip [data-mc=act]');
  check(await P.until(`return location.pathname.endsWith('/scene/${ev.id}')&&!!document.getElementById('scSamen')`, 10000), 'Naar de jam opens the jam page with the round');

  // ---------- 6. the switch ----------
  await P.go(`/b/${U}/ik/instellingen`);
  check(await P.until(`return !!document.querySelector('[data-field=moments] [data-moments="1"].on')`), 'Ik → Instellingen: "Tips op het juiste moment", on by default');
  await shots(P, 'moment-switch', '', '[data-field=moments]');
  await P.click('[data-field=moments] [data-moments="0"]');
  check(await P.until(`return !!document.querySelector('[data-field=moments] [data-moments="0"].on')`), 'switch: off');
  check((await call(P, 'GET', '/api/momenten')).j.card === null, 'switch off: no card');
  await P.click('[data-field=moments] [data-moments="1"]');
  check(await P.until(`return !!document.querySelector('[data-field=moments] [data-moments="1"].on')`), 'switch: back on');
} catch (e) {
  check(false, 'script error: ' + (e?.stack || e));
}
await finish();

function page() { return newPage(BASE) }
