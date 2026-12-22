// Browser test of one evening, two bands (E80, I13, DESIGN §10.14b, UX §4ba).
// De Wolven host a gig at Café De Kroon and asked for support on the
// prikbord; Zoutwater reacted and was accepted. Lars (De Wolven) makes it
// one evening from that reaction: one card with the running order, one line
// per band, costs and income, streaming per set, the public listing and the
// venue link. Noor (Zoutwater) gets a notice and a Vandaag task, sees the
// gig in her own agenda as "Samen met De Wolven", changes and confirms her
// own line; Bram plays in both bands and is not busy against the other set;
// each band's draaiboek has the other band's set; a cost splits into each
// band's Pot; a time change asks both again; the uitagenda lists
// "De Wolven + gast"; Zoutwater calls off, De Wolven choose; the host
// calling off a night lapses it for both. Phone (390) and desktop (1440).
// usage: node test/e2e/avondsamen.mjs <baseURL> <Wolven invite> <Zoutwater invite> <Wolven direct> <bin> <db>   (see runner.mjs)
import { execFileSync } from 'node:child_process';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
import { SHARE_CAPTURE } from './buiten-lib.mjs';

const [BASE, INV_W, INV_Z, DIR_W, BIN, DB] = process.argv.slice(2);
const SHOTS = process.env.SHOT_DIR || process.env.E2E_SHOTS;
const sql = q => execFileSync('sqlite3', ['-cmd', '.timeout 5000', DB, q], { encoding: 'utf8' }).trim();
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'}${body === undefined ? '' : `,body:${JSON.stringify(JSON.stringify(body))}`}});let j=null;try{j=await r.json()}catch{};return {status:r.status,j}`);
const toast = (p, re) => p.until(`const t=document.getElementById('toast');return t&&${re}.test(t.textContent)&&t.textContent`);
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const DAY = ymd(new Date(Date.now() + 20 * 864e5)), DAY2 = ymd(new Date(Date.now() + 27 * 864e5));
const card = `#afBill .afcard.bill`;
const cardText = p => p.until(`const c=document.querySelector('${card}');return c&&c.innerText`, 10000);
const fits = p => p.ev(`return document.documentElement.scrollWidth<=innerWidth+1&&[...document.querySelectorAll('${card} button,${card} select,${card} input')].filter(b=>b.offsetWidth).every(b=>{const r=b.getBoundingClientRect();return r.right<=innerWidth+1&&r.left>=-1})`);
async function both(p, name, fn) { // the same checks on a phone and on a desktop
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await p.size(w, h); await sleep(300);
    await fn(w);
    if (SHOTS) await p.shot(`${SHOTS}/avondsamen-${name}-${w}.png`);
  }
}

try {
  const L = await newPage(BASE), N = await newPage(BASE), B = await newPage(BASE);
  await L.send('Page.addScriptToEvaluateOnNewDocument', { source: SHARE_CAPTURE });
  await L.join(INV_W, 'Lars');
  await N.join(INV_Z, 'Noor');
  await B.join(DIR_W, 'Bram');
  const acct = name => sql(`SELECT account_id FROM members WHERE display_name='${name}' LIMIT 1`);
  for (const who of ['Lars', 'Noor', 'Bram']) cli('trust', '-account', acct(who), '-lift-probation');
  const wolven = sql(`SELECT id FROM workspaces WHERE name='De Wolven'`), zout = sql(`SELECT id FROM workspaces WHERE name='Zoutwater'`);
  const zslug = sql(`SELECT slug FROM workspaces WHERE id=${zout}`), wslug = sql(`SELECT slug FROM workspaces WHERE id=${wolven}`);
  // Bram plays in both bands (his membership of Zoutwater is set up directly: joining is band.mjs's journey).
  sql(`INSERT INTO members(workspace_id, display_name, account_id, tier) VALUES (${zout}, 'Bram', ${acct('Bram')}, 'lid')`);
  sql(`UPDATE workspaces SET created_at = created_at - 20*86400`);
  await call(N, 'PUT', '/api/b/' + zslug + '/directory/profile', { listed: true, city: 'Utrecht' });

  // ---- the host's gig and its support call; Zoutwater reacts and is accepted (prikbord.mjs covers those taps) ----
  const gig = (await call(L, 'POST', '/api/planner/events', { day: DAY, part: 'avond', kind: 'optreden', state: 'bevestigd', start: '20:30', place: 'Café De Kroon',
    details: { load_in: '18:00', soundcheck: '18:45', doors: '20:00', curfew: '23:00' } })).j;
  let shown = (await call(L, 'PUT', `/api/scene/events/${gig.id}/announce`, { support: true, support_text: 'Wie opent?', rev: gig.rev, region: 'utrecht' })).j;
  const post = (await call(N, 'GET', '/api/prikbord?section=support')).j?.posts?.[0];
  check(!!post, 'the support call is on the prikbord', post);
  check((await call(N, 'POST', `/api/prikbord/${post.id}/react`, { text: 'Wij spelen graag.' })).status === 201, 'Zoutwater reacts');
  const reaction = (await call(L, 'GET', `/api/prikbord/${post.id}`)).j.reactions[0];
  check((await call(L, 'POST', `/api/prikbord/${post.id}/reactions/${reaction.id}`, { action: 'accept', mode: 'bands' })).status === 200, 'De Wolven accept: a space');

  // ---- 1. one card, made from the accepted reaction ----
  await L.size(390, 844);
  await L.go(`/scene/prikbord/${post.id}`);
  check(await L.until(`return !!document.querySelector('[data-bill-from="${reaction.id}"]')`, 10000), 'the accepted reaction offers "Eén avond van maken"');
  await L.click(`[data-bill-from="${reaction.id}"]`);
  check(await L.until(`return [...document.querySelectorAll('dialog[open]')].some(d=>/Zoutwater krijgt het optreden als voorstel/.test(d.textContent))`), 'the sheet says what Zoutwater gets');
  await L.ev(`[...document.querySelectorAll('dialog[open] button.pri')].pop().click()`);
  check(await L.until(`return location.pathname.endsWith('/afspraak/${gig.id}')&&!!document.querySelector('${card}')`, 10000), 'it lands on the gig with its one card', await L.ev(`return location.pathname`));
  await both(L, 'host-new', async w => {
    const t = await cardText(L);
    check(/Afspraken van de avond/.test(t) && /Café De Kroon/.test(t) && /Wacht op Zoutwater/.test(t), `${w}: the card head: day, place, "Wacht op Zoutwater"`, t.slice(0, 160));
    check(/18:00\s+Laden/.test(t) && /20:30\s+Zoutwater · 45 min/.test(t) && /21:15\s+Ombouw · 15 min/.test(t) && /21:30\s+De Wolven · 60 min/.test(t) && /23:00\s+Einde/.test(t), `${w}: the running order, as the mock`, t);
    check(/Alleen een lid van Zoutwater bevestigt deze regel/.test(t) && /Bevestigd · Lars/.test(t), `${w}: De Wolven's line is confirmed by Lars; Zoutwater's waits for Zoutwater`);
    check(/Eén stream voor de avond/.test(t) && /De Wolven \+ gast/.test(t), `${w}: streaming per set and the listing "De Wolven + gast"`);
    check(await fits(L), `${w}: the card fits the screen, every control inside`);
  });
  check((await call(L, 'POST', '/api/samen', { reaction: reaction.id, event: gig.id })).status === 409, 'one card per evening');

  // ---- 2. both agendas: Noor's bell, Vandaag and planner ----
  const guestEv = () => N.ev(`const r=await fetch('/api/planner?from=${DAY}&to=${DAY}');const j=await r.json();return (j.events||[]).find(e=>e.bill)`);
  let g = await guestEv();
  check(g?.state === 'voorstel' && g.bill?.with === 'De Wolven' && g.start === '20:30' && g.place === 'Café De Kroon', 'Zoutwater has the gig in its own agenda, as a voorstel, set 20:30', g);
  const ns = (await call(N, 'GET', '/api/notices')).j;
  check(ns.some(n => n.kind === 'event' && n.what === 'samen' && n.event === g.id), 'Noor gets a notice');
  const start = (await call(N, 'GET', '/api/me/start')).j;
  check(start.todo.some(x => x.kind === 'samen' && x.href === `/afspraak/${g.id}?afspraken=1`), 'Vandaag: a task to confirm the line', start.todo.map(x => x.kind));
  await both(N, 'guest-agenda', async w => {
    await N.go(`/planner/${DAY.slice(0, 7)}?dag=${DAY}`);
    check(await N.until(`const b=document.querySelector('.plbill');return b&&/Samen met De Wolven/.test(b.textContent)&&/De Wolven 21:30–22:30/.test(b.textContent)`, 10000), `${w}: the planner says "Samen met De Wolven" and their set`, await N.ev(`return document.querySelector('.plbill')?.textContent`));
  });

  // ---- 3. Noor changes and confirms her own line ----
  await N.size(390, 844);
  await N.go(`/afspraak/${g.id}?afspraken=1`);
  let t = await cardText(N);
  check(/Bevestigen voor Zoutwater/.test(t) && /als optie in de agenda van Zoutwater/.test(t), 'Noor: "Bevestigen voor Zoutwater" and what it does', t);
  await N.click(`${card} [data-bill=edit-line]`);
  await N.until(`return !!document.querySelector('${card} [data-form=line]')`);
  await N.ev(`const f=document.querySelector('${card} [data-form=line]');f.querySelector('[name=brings][value=drumstel]').checked=true;f.contact.value='Noor';f.live.value='leden';f.requestSubmit()`);
  check(await N.until(`const c=document.querySelector('${card} [data-side=guest]');return c&&/drumstel/.test(c.textContent)&&/Leden en aanhang/.test(c.textContent)`), 'her line: brings the drum kit, streams to members and entourage');
  await N.click(`${card} [data-bill=confirm]`);
  check(await N.until(`return /Rond/.test(document.querySelector('${card} .afstate')?.textContent||'')`), 'both lines confirmed: Rond');
  g = await guestEv();
  check(g.state === 'bevestigd', 'Zoutwater\'s gig is now bevestigd', g.state);
  check(await L.until(`return /Rond/.test(document.querySelector('${card} .afstate')?.textContent||'')`, 10000), 'Lars sees Rond without reloading');

  // ---- 4. no double booking for Bram, who plays in both ----
  const auto = async slug => (await call(B, 'GET', `/api/b/${slug}/planner?from=${DAY}&to=${DAY}`)).j.availability.filter(a => a.auto && a.day === DAY);
  check(!(await auto(zslug)).length && !(await auto(wslug)).length, 'Bram is not busy in either band that evening');
  await both(B, 'both-bands', async w => {
    await B.go(`/b/${zslug}/afspraak/${g.id}?afspraken=1`);
    const bt = await cardText(B);
    check(/Jij speelt ook bij De Wolven, 21:30. Dat telt hier niet als bezet./.test(bt) && /1 van jullie speelt in beide sets/.test(bt), `${w}: Bram's card says he plays both sets, not busy`, bt);
  });

  // ---- 5. each band's draaiboek has the other band's set ----
  await N.go(`/afspraak/${g.id}`);
  check(await N.until(`return [...document.querySelectorAll('.gs-time dt')].some(d=>d.textContent==='21:30'&&/De Wolven/.test(d.nextElementSibling?.textContent||''))`, 10000), 'Zoutwater\'s draaiboek lists De Wolven at 21:30');
  await L.go(`/afspraak/${gig.id}`);
  check(await L.until(`return [...document.querySelectorAll('.gs-time dt')].some(d=>d.textContent==='20:30'&&/Zoutwater/.test(d.nextElementSibling?.textContent||''))`, 10000), 'De Wolven\'s draaiboek lists Zoutwater at 20:30');

  // ---- 6. costs split into each band's Pot ----
  await L.size(1440, 900);
  await L.go(`/afspraak/${gig.id}?afspraken=1`);
  await cardText(L);
  await L.click(`${card} [data-bill=add-cost]`);
  await L.until(`return !!document.querySelector('${card} [data-form=cost]')`);
  check(!(await L.ev(`return !!document.querySelector('${card} [data-form=cost] [name=revenue]')`)), 'income waits for the evening itself');
  await L.ev(`const f=document.querySelector('${card} [data-form=cost]');f.description.value='Zaalhuur De Kroon';f.amount.value='120';f.advanced.value='host';f.requestSubmit()`);
  check(await L.until(`const c=document.querySelector('${card} [data-sec=costs]');return c&&/Zaalhuur De Kroon/.test(c.textContent)&&/€ 120,00/.test(c.textContent)&&/€ 60,00/.test(c.textContent)`), 'the hall: € 120, € 60 per band');
  check(/Wacht op beide bands/.test(await L.text(`${card} .afstate`)), 'a cost before the evening asks both bands again');
  await both(N, 'guest-pot', async w => {
    await N.go('/band/pot');
    check(await N.until(`const p=document.querySelector('.potprop[data-bill]');return p&&/samen met De Wolven/.test(p.textContent)&&/€ 60,00/.test(p.textContent)`, 10000), `${w}: Zoutwater's Pot has the proposal, "samen met De Wolven", € 60`, await N.ev(`return document.querySelector('.potprop')?.textContent`));
  });

  // ---- 7. a time change asks both bands again ----
  for (const p of [L, N]) {
    const c = (await call(p, 'GET', `/api/samen?event=${p === L ? gig.id : g.id}`)).j;
    await call(p, 'POST', `/api/samen/${c.id}`, { action: 'confirm', rev: c.rev });
  }
  await L.go(`/afspraak/${gig.id}?afspraken=1`);
  check(/Rond/.test(await cardText(L)), 'confirmed again: Rond');
  await L.click(`${card} [data-bill=edit-times]`);
  await L.until(`return !!document.querySelector('${card} [data-form=times]')`);
  await L.ev(`const f=document.querySelector('${card} [data-form=times]');f.changeover.value='20';f.requestSubmit()`);
  check(await L.until(`const c=document.querySelector('${card}');return c&&/Ombouw · 20 min/.test(c.innerText)&&/Wacht op beide bands/.test(c.querySelector('.afstate').textContent)`), 'changeover 20 min: both bands confirm again');
  t = await cardText(L);
  check(/Gewijzigd sinds jullie bevestigden/.test(t) && /ombouw 15 → 20 min/.test(t), 'the card says what changed', t);
  for (const p of [L, N]) {
    const c = (await call(p, 'GET', `/api/samen?event=${p === L ? gig.id : g.id}`)).j;
    await call(p, 'POST', `/api/samen/${c.id}`, { action: 'confirm', rev: c.rev });
  }

  // ---- 8. one listing: "De Wolven + gast" until Zoutwater allows its name ----
  const ev = (await call(L, 'GET', `/api/planner/events/${gig.id}`)).j;
  shown = (await call(L, 'GET', `/api/scene/events/${gig.id}`)).j;
  const pub = await call(L, 'PUT', `/api/scene/events/${gig.id}/announce`, { rev: ev.rev, scene_rev: shown.scene_rev, scene: true, public: true, region: 'utrecht', support: false });
  check(pub.status === 200, 'De Wolven make the gig public', pub);
  const uit = await (await fetch(BASE + '/uitagenda')).text();
  check(/De Wolven<\/a> \+ gast|De Wolven \+ gast/.test(uit) && !uit.includes('Zoutwater'), 'the uitagenda lists "De Wolven + gast", without the guest\'s name');

  // ---- 9. one venue link with both bands ----
  await L.go(`/afspraak/${gig.id}?afspraken=1`);
  await cardText(L);
  await L.ev(`window.__shared=[]`);
  await L.click(`${card} [data-bill=venue]`);
  const shared = await L.until(`return window.__shared?.[0]`);
  const venue = shared?.share?.url || shared?.copied || '';
  check(/\/optreden\/[\w-]+$/.test(venue), 'the venue link goes to the share sheet', shared);
  const vh = await (await fetch(venue)).text();
  check(/Volgorde/.test(vh) && /Zoutwater/.test(vh) && /De Wolven/.test(vh) && /Ombouw/.test(vh) && !/Zaalhuur|Lars|Noor|€/.test(vh), 'the venue page: the running order and both bands, no money or member names');

  // ---- 10. streaming per set, as each band chose ----
  t = await cardText(L);
  check(/Zoutwater\s+20:30–21:15 · Leden en aanhang/.test(t) && /De Wolven\s+21:35–22:35 · Nee/.test(t), 'Uitzenden: each set with its own consent', t.match(/Uitzenden[\s\S]{0,300}/)?.[0]);
  const live = (await call(L, 'GET', `/api/samen/${(await call(L, 'GET', `/api/samen?event=${gig.id}`)).j.id}/live`)).j;
  check(live.sets?.length === 2 && live.sets[0].live === 'leden' && live.sets[1].live === 'nee', 'the stream reads the consent per set', live);

  // ---- 11. Zoutwater calls off: De Wolven keep their night and choose ----
  await N.size(390, 844);
  await N.go(`/afspraak/${g.id}?afspraken=1`);
  await cardText(N);
  await N.click(`${card} [data-bill=cancel]`);
  await N.until(`return !!document.querySelector('dialog[open] input[name=v]')`);
  await N.ev(`const d=document.querySelector('dialog[open]');d.querySelector('input[name=v]').value='Drummer ziek';d.querySelector('button.pri').click()`);
  check(await toast(N, /Afgezegd/), 'Noor: afgezegd, the other band is told');
  await both(L, 'host-choice', async w => {
    await L.go(`/afspraak/${gig.id}?afspraken=1`);
    const lt = await cardText(L);
    check(/Zoutwater zegt af: Drummer ziek/.test(lt) && /Wat doen we met/.test(lt) && /Nieuwe oproep plaatsen/.test(lt) && /Alleen spelen/.test(lt) && /Hele avond afzeggen/.test(lt), `${w}: Lars sees the reason and the three choices`, lt);
    check(await fits(L), `${w}: the choice fits`);
  });
  await L.click(`${card} [data-bill=choice][data-choice=alleen]`);
  check(await L.until(`return !document.querySelector('${card} [data-sec=choice]')`), 'Alleen spelen: the choice is made');
  check((await call(L, 'GET', `/api/planner/events/${gig.id}`)).j.state === 'bevestigd', 'De Wolven\'s own gig stays');

  // ---- 12. the host calls off a night: it lapses for both bands ----
  const gig2 = (await call(L, 'POST', '/api/planner/events', { day: DAY2, part: 'avond', kind: 'optreden', state: 'bevestigd', start: '21:00', place: 'Het Hok' })).j;
  check((await call(L, 'POST', '/api/samen', { reaction: reaction.id, event: gig2.id })).status === 200, 'a second evening with Zoutwater');
  await L.go(`/afspraak/${gig2.id}?afspraken=1`);
  await cardText(L);
  await L.click(`${card} [data-bill=cancel]`);
  await L.until(`return !!document.querySelector('dialog[open]')`);
  check(await L.ev(`return /vervalt voor beide bands/.test(document.querySelector('dialog[open]').textContent)`), 'the sheet says the evening lapses for both');
  await L.ev(`document.querySelector('dialog[open] button.pri').click()`);
  check(await L.until(`return /Afgelast/.test(document.querySelector('${card} .afstate')?.textContent||'')`), 'host: Afgelast');
  const g2 = await N.ev(`const j=await (await fetch('/api/planner?from=${DAY2}&to=${DAY2}')).json();return (j.events||[]).find(e=>e.bill)`);
  check(g2?.state === 'geschrapt', 'Zoutwater\'s gig of that night is struck too', g2);
  check((await call(N, 'GET', '/api/notices')).j.some(n => n.what === 'samenaf'), 'Zoutwater is told the night is off');
} catch (e) { finish(e) }
finish();
