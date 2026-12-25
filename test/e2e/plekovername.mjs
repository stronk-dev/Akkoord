// Claiming a seat of an imported band (V12, store/seatclaim.go), at 390 and 1440.
//   - An imported band has only seats (members without an account). The
//     operator lists them with `akkoord claim-seat` and prints Ruben's link.
//   - Ruben opens it signed out (390): the join page names his seat and the
//     band, asks no name, only the 16+ tick; Plek overnemen lands him as that
//     seat (same member id, lid), the link works once; Band → Spullen still
//     shows his own guitar and the band's PA he keeps, its loan intact (S42).
//   - Band → Leden marks the others "Nog niet overgenomen"; Jules's card says
//     nobody signs in as Jules yet and offers Plek laten overnemen…, which
//     makes one link for Jules (no Bericht or Lid terugkoppelen on a seat).
//   - Jules opens it (1440) and takes over his own seat with his revision.
//   - Ruben sees Jules under Net binnen; Toch weigeren (two taps) gives the
//     seat back: Jules is a seat again, nobody was removed; Jules stays
//     signed in, to no band, and is told once (leader, 25 Dec 2026, as M20).
// usage: node test/e2e/plekovername.mjs <baseURL> <unused setup link> <akkoord binary> <db>   (see runner.mjs)
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { page, check, finish, sleep } from './cdp.mjs';

const [BASE, , BIN, DB] = process.argv.slice(2);
const SHOTS = process.env.E2E_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const sql = q => execFileSync('sqlite3', [DB, q], { encoding: 'utf8' }).trim();
const cli = (...a) => execFileSync(BIN, ['claim-seat', '-data', DB, '-workspace-id', '1', ...a], { encoding: 'utf8' }).trim();
const theme = (p, t) => p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: t }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
const me = p => p.ev(`const r=await fetch('/api/me');return r.ok?r.json():null`);
const shots = async (p, name) => { if (!SHOTS) return; for (const t of ['light', 'dark']) { await theme(p, t); await sleep(250); await p.shot(`${SHOTS}/plek-${name}-${t}.png`) } await theme(p, 'light') };
// Leden's row of a member, and its card in the inspector.
const row = (p, id) => p.ev(`const b=document.querySelector('#bLeden [data-person="${id}"]');return b?{text:b.textContent.replace(/\\s+/g,' '),seat:!!b.querySelector('[data-seat]')}:null`);
const openCard = async (p, id) => { await p.click(`#bLeden [data-person="${id}"]`); return p.until(`const c=document.querySelector('#inspB .mcardp[data-card="${id}"]');return c&&{note:c.querySelector('[data-seat-note]')?.textContent??'',acts:[...c.querySelectorAll('.macts button')].map(b=>b.textContent.trim())}`, 8000) };

try {
  // ---- the imported band: three seats, a song with Jules's revision ----
  const seat = (name, tier) => +sql(`INSERT INTO members(workspace_id, display_name, tier) VALUES (1, '${name}', '${tier}') RETURNING id`);
  const RUBEN = seat('Ruben', 'lid'), JULES = seat('Jules', 'lid'), MILA = seat('Mila', 'aanhang');
  sql(`UPDATE workspaces SET second_lid = 0 WHERE id = 1`);
  const song = +sql(`INSERT INTO songs(workspace_id, created_at, updated_at) VALUES (1, 1, 1) RETURNING id`);
  sql(`INSERT INTO revisions(song_id, author_id, body, created_at) VALUES (${song}, ${JULES}, 'Title: Lantaarn\n\n[Couplet]\nG D\nla la la', 1000); INSERT INTO member_roles(member_id, role, usual) VALUES (${JULES}, 'gitaar', 1)`);
  // Ruben's seat holds gear: his own guitar (reserved for Jules) and the band's PA he keeps (S42).
  const GUITAR = +sql(`INSERT INTO gear_items(workspace_id, name, band_owned, keeper) VALUES (1, 'Gibson ES-335', 0, ${RUBEN}) RETURNING id`);
  const PA = +sql(`INSERT INTO gear_items(workspace_id, name, band_owned, keeper) VALUES (1, 'PA-set', 1, ${RUBEN}) RETURNING id`);
  sql(`INSERT INTO gear_loans(item_id, borrower, first_day, last_day, state, changed_at) VALUES (${GUITAR}, ${JULES}, '2099-01-10', '2099-01-12', 'reserved', 1)`);

  // ---- the operator: list the seats, print Ruben's link ----
  const list = cli();
  check(list.includes(`${RUBEN}`) && /Ruben/.test(list) && /Jules/.test(list) && /nobody is in yet/.test(list), 'claim-seat lists the seats and says nobody is in yet', list);
  const link = cli('-member', String(RUBEN), '-base-url', BASE);
  check(link.startsWith(BASE + '/i/'), 'claim-seat prints one link', link);

  // ---- Ruben opens it signed out, on a phone ----
  const R = await page(BASE);
  await R.size(390, 844);
  await R.go(link.replace(BASE, ''));
  const banner = await R.until(`const t=document.getElementById('inbT');return document.querySelector('#inbA .pri')&&{text:t.textContent.replace(/\\s+/g,' '),name:!document.getElementById('inbName').hidden,age:!document.getElementById('inbAge').hidden,go:document.querySelector('#inbA .pri').textContent,login:!!document.getElementById('inbLogin')}`, 15000);
  check(/plek van Ruben in Avondrood over als lid/.test(banner?.text) && !banner.name && banner.age && banner.go === 'Plek overnemen' && banner.login,
    'the link names the seat, the band and the tier; no name field, the 16+ tick, Plek overnemen, and Inloggen for an existing account', banner);
  await shots(R, 'link-390');
  await R.click('#inbA .pri'); // without the tick: refused, nothing happens
  await sleep(500);
  check(!(await me(R)), 'without the 16+ tick no account is made');
  await R.join(link);
  let m = await me(R);
  check(m?.id === RUBEN && m.name === 'Ruben' && m.tier === 'lid', 'Ruben is in as his own seat (same member, lid)', m);
  check(sql(`SELECT count(*) FROM members WHERE workspace_id = 1 AND removed_at IS NULL`) === '3', 'no member was added: still the three seats');
  const again = await page(BASE);
  await again.go(link.replace(BASE, ''));
  const used = await again.until(`return document.querySelector('#inbA button')&&!document.getElementById('inbAge').hidden?null:document.getElementById('inbT').textContent`, 10000);
  check(used && !/Plek overnemen/.test(await again.ev(`return document.getElementById('inbA').textContent`)), 'the link works once', used);
  await again.closeTab();

  // ---- Band → Spullen: Ruben's gear is still his after the claim (S42) ----
  check(sql(`SELECT group_concat(keeper || ':' || archived) FROM gear_items WHERE id IN (${GUITAR}, ${PA}) ORDER BY id`) === `${RUBEN}:0,${RUBEN}:0`
    && sql(`SELECT state FROM gear_loans WHERE item_id = ${GUITAR}`) === 'reserved', 'the claim keeps the seat\'s gear, its keeper mark and the loan');
  await R.go('/band/spullen');
  const gear = await R.until(`const c=id=>document.querySelector('#bGear #spul-'+id+' .gearHead')?.textContent.replace(/\\s+/g,' ');const g=c(${GUITAR}),p=c(${PA});return g&&p&&{g,p}`, 10000);
  check(/Gibson ES-335/.test(gear?.g) && /Van jou/.test(gear.g) && /PA-set/.test(gear.p) && /Ruben beheert dit/.test(gear.p),
    'Band → Spullen shows Ruben his own guitar and the PA he keeps', gear);
  await shots(R, 'spullen-390');

  // ---- Band → Leden: the seats, Jules's card, Plek laten overnemen… ----
  await R.go('/band/leden');
  await R.until(`return !!document.querySelector('#bLeden [data-person="${JULES}"]')`, 10000);
  const jr = await row(R, JULES), rr = await row(R, RUBEN);
  check(jr?.seat && /Nog niet overgenomen/.test(jr.text) && rr && !rr.seat, 'Leden marks Jules as a seat and Ruben not', { jr, rr });
  await R.ev(`document.querySelector('#bLeden [data-person="${JULES}"]').scrollIntoView({block:'center'})`);
  await shots(R, 'leden-390');
  let card = await openCard(R, JULES);
  check(await R.ev(`const h=document.querySelector('#inspB .mcardp .prhead').textContent;return !/Nu niet online|lid sinds/.test(h)&&/Nog niet overgenomen/.test(h)`), 'a seat\'s card says Nog niet overgenomen and claims no presence or joining date');
  check(/Nog niemand logt in als Jules/.test(card?.note) && card.acts.some(a => /Plek laten overnemen/.test(a)) && !card.acts.some(a => /Bericht|terugkoppelen/i.test(a)),
    'Jules\'s card: nobody signs in as Jules yet, Plek laten overnemen…, no Bericht or Lid terugkoppelen', card);
  await shots(R, 'card-390');
  await R.ev(`[...document.querySelectorAll('#inspB .macts button')].find(b=>/Plek laten overnemen/.test(b.textContent)).click()`);
  const ask = await R.until(`const d=document.querySelector('dialog.dlg[open]');return d&&d.textContent.replace(/\\s+/g,' ')`, 6000);
  check(/Plek van Jules laten overnemen/.test(ask) && /één keer, 7 dagen/.test(ask) && /privé/.test(ask), 'the dialog says whose seat, single use for 7 days, share privately', ask);
  await shots(R, 'ask-390');
  await R.click('dialog.dlg[open] button.pri');
  const made = await R.until(`const a=document.querySelector('dialog.dlg[open] #seatLink');return a&&{href:a.href,text:a.closest('dialog').textContent.replace(/\\s+/g,' ')}`, 8000);
  check(made?.href?.includes('/i/') && /Link voor Jules/.test(made.text) && /geldig tot/.test(made.text) && /24 uur/.test(made.text), 'the link for Jules, with its end and the 24 hours to refuse', made);
  await shots(R, 'made-390');
  await R.click('dialog.dlg[open] button[type=button]');
  const linksList = await R.ev(`return (await (await fetch('/api/links')).text())`);
  check(made?.href && !linksList.includes(made.href.split('/i/')[1]), 'the code is not in the open links list');

  // ---- Jules takes over his own seat on a laptop ----
  const J = await page(BASE);
  await J.size(1440, 900);
  await J.go(new URL(made.href).pathname);
  await J.until(`return !!document.querySelector('#inbA .pri')`, 15000);
  await shots(J, 'link-1440');
  await J.join(made.href);
  m = await me(J);
  check(m?.id === JULES && m.tier === 'lid', 'Jules is in as his own seat', m);
  check(sql(`SELECT count(*) FROM revisions WHERE author_id = ${JULES} AND author_account IS NOT NULL`) === '1', 'Jules\'s revision is his now');
  await J.go('/band/leden');
  await J.until(`return !!document.querySelector('#bLeden [data-person="${MILA}"]')`, 10000);
  card = await openCard(J, MILA);
  check(card && card.note && card.acts.some(a => /Plek laten overnemen/.test(a)), 'Jules, now a lid, may hand out Mila\'s seat', card);
  await shots(J, 'card-1440');

  // ---- Ruben: Net binnen, Toch weigeren gives the seat back ----
  await R.go('/band/leden');
  const joined = await R.until(`const g=document.querySelector('#joined [data-joined="${JULES}"]');return g&&{seat:g.dataset.seat,text:g.textContent.replace(/\\s+/g,' ')}`, 10000);
  check(joined?.seat === '1' && /Jules nam de eigen plek over als lid/.test(joined.text) && /plek-link/.test(joined.text), 'Net binnen: Jules took over his own seat, by a seat link', joined);
  check(/persoonlijke link of een plek-link/.test(await R.ev(`return document.getElementById('joined').textContent`)), 'Net binnen\'s hint names the seat link too');
  await shots(R, 'joined-390');
  await R.click(`#joined [data-refuse="${JULES}"]`);
  await R.until(`return document.querySelector('#joined [data-refuse="${JULES}"]')?.dataset.armed`, 3000);
  await R.click(`#joined [data-refuse="${JULES}"]`);
  const toast = await R.until(`const t=document.getElementById('toast')?.textContent??'';return /weer vrij/.test(t)&&t`, 6000);
  check(!!toast, 'Toch weigeren: the toast says Jules\'s seat is free again', toast);
  check(sql(`SELECT coalesce(account_id,'null')||' '||coalesce(removed_at,'kept')||' '||tier FROM members WHERE id = ${JULES}`) === 'null kept lid', 'the seat is back: no account, not removed, still lid');
  await R.until(`return document.querySelector('#bLeden [data-person="${JULES}"] [data-seat]')`, 8000);
  check((await row(R, JULES))?.seat, 'Leden marks Jules as a seat again');
  // Leader, 25 Dec 2026 (as M20): a refused claim leaves Jules signed in, to no band, told once.
  const jme = await J.ev(`const r=await fetch('/api/me');return r.ok?r.json():{status:r.status}`);
  check(jme?.tier === 'geen' && jme.refused?.band === 'Avondrood' && (await J.ev(`return (await fetch('/api/songs')).status`)) === 403,
    'Jules stays signed in, to no band, and is told Avondrood refused', jme);
  await J.go('/');
  const told = await J.until(`const t=document.getElementById('toast')?.textContent??'';return /Avondrood/.test(t)&&t`, 10000);
  check(!!told, 'Jules is told in one line', told);
  await J.closeTab();

  // ---- A2 M39: Iemand zonder account. Henk plays keys but won't install an app; Ruben adds him by name ----
  await R.go('/band/leden');
  await R.until(`return !!document.querySelector('#lnSeat [data-b=seat]')`, 10000);
  check(/Iemand zonder account/.test(await R.ev(`return document.getElementById('lnSeat').textContent`)), 'M39: Leden offers Iemand zonder account under the invite');
  await R.click('#lnSeat [data-b=seat]');
  const form = await R.until(`const d=document.querySelector('dialog#seatAdd[open]');return d&&{text:d.textContent.replace(/\\s+/g,' '),tiers:[...d.querySelectorAll('input[name=tier]')].map(i=>i.value+(i.checked?'*':'')),focus:document.activeElement?.id}`, 6000);
  check(form && /telt mee zodra er een antwoord is/.test(form.text) && form.tiers.join() === 'lid*,invaller,aanhang' && form.focus === 'seatName', 'M39: the dialog says how a seat counts, lid first, the name field focused', form);
  await R.type('#seatName', 'Henk');
  await shots(R, 'm39-add-390');
  await R.click('#seatGo');
  const added = await R.until(`const d=document.querySelector('dialog.dlg[open]:not(#seatAdd)');return d&&{text:d.textContent.replace(/\\s+/g,' '),ok:d.querySelector('button.pri')?.textContent}`, 8000);
  check(/Henk staat erbij/.test(added?.text) && added.ok === 'Link voor Henk', 'M39: Henk is added; his own link is offered at once', added);
  await shots(R, 'm39-added-390');
  await R.click('dialog.dlg[open] button[type=button]'); // Later
  const HENK = +sql(`SELECT id FROM members WHERE workspace_id = 1 AND display_name = 'Henk' AND account_id IS NULL AND tier = 'lid' AND removed_at IS NULL`);
  check(HENK > 0, 'M39: Henk is a seat, lid, without an account');
  await R.until(`return !!document.querySelector('#bLeden [data-person="${HENK}"] [data-seat]')`, 8000);
  check(true, 'M39: Leden lists Henk as a seat');
  // The same name again: said in the dialog, nothing added.
  await R.click('#lnSeat [data-b=seat]');
  await R.until(`return !!document.querySelector('dialog#seatAdd[open]')`, 6000);
  await R.type('#seatName', 'henk');
  await R.click('#seatGo');
  const taken = await R.until(`return document.querySelector('dialog#seatAdd[open] #seatTaken')?.textContent`, 6000);
  check(/al iemand die henk heet/.test(taken ?? ''), 'M39: a name already in the band is refused in the dialog', taken);
  await R.ev(`document.querySelector('dialog#seatAdd[open] button[type=button]').click()`);
  check(sql(`SELECT count(*) FROM members WHERE workspace_id = 1 AND display_name LIKE 'henk' AND removed_at IS NULL`) === '1', 'M39: still one Henk');

  // A date: Henk and Jules are not in yet, outside every count, until Ruben fills in what Henk said.
  const slug = sql(`SELECT slug FROM workspaces WHERE id = 1`);
  const D = (() => { const x = new Date(); x.setDate(x.getDate() + 6); return x.toISOString().slice(0, 10) })();
  const post = (path, body, method = 'POST') => R.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${JSON.stringify(JSON.stringify(body))}});return {status:r.status,j:await r.json().catch(()=>null)}`);
  const ev = (await post(`/api/b/${slug}/planner/events`, { day: D, part: 'avond', kind: 'repetitie', state: 'bevestigd', start: '20:00' })).j;
  const klaar = async () => (await R.ev(`return (await fetch('/api/b/${slug}/band/klaar?event=${ev.id}')).json()`))?.ready?.avail;
  let av = await klaar();
  check(av?.not_in === 2 && av.open === 1, 'M39: the date counts Henk and Jules as not in yet; only Ruben is an open answer', av);
  await R.go(`/b/${slug}/planner/${D.slice(0, 7)}?event=${ev.id}`);
  const head = await R.until(`const h=document.querySelector('#inspB .plpart[data-part=avond] h3');return h&&/nog niet binnen/.test(h.textContent)&&h.textContent.replace(/\\s+/g,' ')`, 10000);
  check(/\+2 nog niet binnen/.test(head || ''), 'M39: the day part says +2 nog niet binnen', head);
  const target = `#inspB .plpart[data-part=avond] .plwho dd.plnotin [data-for="${HENK}"]`;
  const t0 = await R.until(`const b=document.querySelector('${target}');if(!b)return false;b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect();return {h:Math.round(r.height),label:b.getAttribute('aria-label'),dt:b.closest('dd').previousElementSibling.textContent.trim()}`, 8000);
  check(t0 && t0.h >= 44 && t0.label === 'Invullen voor Henk' && /Nog niet binnen/.test(t0.dt), 'M39: Henk under Nog niet binnen is a 44 px target to fill in for', t0);
  await shots(R, 'm39-sheet-390');
  await R.click(target);
  await R.until(`return [...document.querySelectorAll('.pop.ctx [role=menuitem]')].some(x=>x.textContent.trim()==='Kan')`, 6000);
  await R.ev(`[...document.querySelectorAll('.pop.ctx [role=menuitem]')].find(x=>x.textContent.trim()==='Kan').click()`);
  const via = await R.until(`const dd=document.querySelector('#inspB .plpart[data-part=avond] .plwho dt.a-kan')?.nextElementSibling;return dd?.querySelector('[data-for="${HENK}"] .plvia')?.textContent.trim()`, 8000);
  check(via === 'via Ruben', 'M39: Henk now under Kan, via Ruben', via);
  av = await klaar();
  check(av?.not_in === 1 && av.kan >= 1, 'M39: answered for, Henk counts; Jules is still not in', av);
  await R.size(1440, 900);
  await sleep(300);
  await shots(R, 'm39-sheet-1440');
  finish();
} catch (e) { finish(e) }
