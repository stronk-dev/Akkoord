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
//     seat back: Jules is a seat again, nobody was removed.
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
  check(!(await me(J)), 'Jules\'s device is signed out (it was his only band)');
  finish();
} catch (e) { finish(e) }
