// Personal material by the owner's consent (V14, store/carry.go), at 390 and 1440.
//   - Ruben, the first one in an imported band, opens Ik → Instellingen →
//     Jij in Avondrood: the row Als de band verhuist names what is his alone
//     here (a private recording, a grip collectie, private pen) and is off.
//     One tap: Gaat mee (his own choice, stored for him only); one tap back.
//   - Jules takes over his own seat, for which the band's bundle held his own
//     material: the row says what waits and from when (the refusal day); his
//     recording list and Ruben's do not show it yet.
//   - The day has passed: the row shows them as his own, his recording list
//     has the recording, Ruben's still does not.
// usage: node test/e2e/meenemen.mjs <baseURL> <unused setup link> <akkoord binary> <db>   (see runner.mjs)
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { page, check, finish, sleep } from './cdp.mjs';

const [BASE, , BIN, DB] = process.argv.slice(2);
const SHOTS = process.env.E2E_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const sql = q => execFileSync('sqlite3', [DB, q], { encoding: 'utf8' }).trim();
const cli = (...a) => execFileSync(BIN, ['claim-seat', '-data', DB, '-workspace-id', '1', ...a], { encoding: 'utf8' }).trim();
const theme = (p, t) => p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: t }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
const shots = async (p, name) => { if (!SHOTS) return; for (const t of ['light', 'dark']) { await theme(p, t); await sleep(250); await p.shot(`${SHOTS}/meenemen-${name}-${t}.png`) } await theme(p, 'light') };
// The row as the person sees it.
const carryRow = p => p.until(`const r=document.querySelector('#prCarry [data-row="jij-carry"]');const s=document.getElementById('prCarryOn');
  return r&&s&&!s.disabled&&{text:r.textContent.replace(/\\s+/g,' '),on:s.checked}`, 12000);
const openRow = async p => {
  await p.go('/ik/profiel');
  const r = await carryRow(p);
  await p.ev(`document.querySelector('#prCarry [data-row="jij-carry"]').scrollIntoView({block:'center'})`);
  await sleep(200);
  return r;
};
const recNames = p => p.ev(`const r=await fetch('/api/recordings');return r.ok?(await r.text()):'status '+r.status`);

try {
  // ---- the imported band: two seats; the bundle held Jules's own material ----
  const seat = (name, tier) => +sql(`INSERT INTO members(workspace_id, display_name, tier) VALUES (1, '${name}', '${tier}') RETURNING id`);
  const RUBEN = seat('Ruben', 'lid'), JULES = seat('Jules', 'lid');
  sql(`UPDATE workspaces SET second_lid = 0 WHERE id = 1`);
  const song = +sql(`INSERT INTO songs(workspace_id, created_at, updated_at) VALUES (1, 1, 1) RETURNING id`);
  sql(`INSERT INTO revisions(song_id, author_id, body, created_at) VALUES (${song}, ${JULES}, 'Title: Lantaarn\n\n[Couplet]\nG D\nla la la', 1000)`);
  const rec = (name, by) => +sql(`INSERT INTO recordings(id, workspace_id, name, day, ext, size, received, state, visibility, uploaded_by, duration, chapters_json, skips_json, kind, created_at, updated_at)
    VALUES ((SELECT last_id+1 FROM recording_id_clock), 1, '${name}', '2026-12-20', 'wav', 4, 4, 'draft', 'private', ${by}, 3, '[]', '[]', 'home', 1766200000, 1766200000) RETURNING id`);
  const held = rec('Vullers oefenen', 'NULL');
  sql(`INSERT INTO seat_carry(member_id, kind, recording_id, at) VALUES (${JULES}, 'recording', ${held}, 1766200000);
    INSERT INTO seat_carry(member_id, kind, name, body, at) VALUES (${JULES}, 'grips', 'Mijn vullers', '{"chords":[]}', 1766200000);
    INSERT INTO seat_carry(member_id, kind, song_id, body, at) VALUES (${JULES}, 'ink', ${song}, '[{"c":"#c00","p":[[1,1],[4,4]]}]', 1766200000)`);

  // ---- Ruben is the first one in (390) and has his own things here ----
  const R = await page(BASE);
  await R.size(390, 844);
  await R.join(cli('-member', String(RUBEN), '-base-url', BASE));
  const acct = sql(`SELECT account_id FROM members WHERE id = ${RUBEN}`);
  rec('Eigen ronde Ruben', RUBEN);
  sql(`INSERT INTO voicing_sheets(workspace_id, owner_account, name, body_json) VALUES (1, ${acct}, 'Rubens grepen', '{"chords":[]}');
    INSERT INTO ink_private(song_id, member_id, strokes, updated_at) VALUES (${song}, ${RUBEN}, '[{"c":"#00c","p":[[2,2]]}]', 1766200000)`);
  let row = await openRow(R);
  check(row && !row.on && /Als de band verhuist/.test(row.text) && /Blijft hier/.test(row.text) && /1 eigen opname, 1 grepenset, pen op 1 liedje/.test(row.text) && /Alleen met jouw vinkje/.test(row.text),
    'the row names what is Ruben\'s alone, says it stays here, and is off by default', row);
  await shots(R, 'off-390');
  await R.click('#prCarryOn');
  const toast = await R.until(`const t=document.getElementById('toast')?.textContent??'';return /gaan mee als de band verhuist/.test(t)&&t`, 6000);
  row = await carryRow(R);
  check(!!toast && row.on && /Gaat mee/.test(row.text), 'one tap: Gaat mee, with a toast', { toast, row });
  check(sql(`SELECT (carry_own_at IS NOT NULL)||(SELECT count(*) FROM members WHERE carry_own_at IS NOT NULL) FROM members WHERE id = ${RUBEN}`) === '11', 'only Ruben\'s own consent is stored');
  await shots(R, 'on-390');
  await R.click('#prCarryOn');
  await R.until(`return /blijven hier/.test(document.getElementById('toast')?.textContent??'')`, 6000);
  check(sql(`SELECT carry_own_at IS NULL FROM members WHERE id = ${RUBEN}`) === '1', 'one tap back: withdrawn');
  check(!(await recNames(R)).includes('Vullers oefenen'), 'what the bundle holds for Jules is not in Ruben\'s recordings');

  // ---- Jules takes over his seat on a laptop: held for the refusal day ----
  const J = await page(BASE);
  await J.size(1440, 900);
  await J.join(cli('-member', String(JULES), '-base-url', BASE));
  row = await openRow(J);
  check(/Van de vorige server: 1 eigen opname, 1 grepenset, pen op 1 liedje/.test(row?.text) && /Ze staan vanaf/.test(row.text) && !/nog niets/.test(row.text) && !row.on,
    'Jules\'s row says what waits for his place and from when, without calling it nothing of his own', row);
  check(!(await recNames(J)).includes('Vullers oefenen') && !(await recNames(R)).includes('Vullers oefenen'), 'inside the refusal day nobody sees the held recording');
  await shots(J, 'held-1440');
  await J.size(390, 844);
  await openRow(J);
  await shots(J, 'held-390');

  // ---- the day has passed: Jules's own, nobody else's ----
  sql(`UPDATE members SET refuse_until = unixepoch() - 1 WHERE id = ${JULES}`);
  row = await openRow(J);
  check(!/Van de vorige server/.test(row?.text) && /1 eigen opname, 1 grepenset, pen op 1 liedje/.test(row.text) && /Blijft hier/.test(row.text),
    'after the day the row shows them as Jules\'s own, and the switch starts off', row);
  check((await recNames(J)).includes('Vullers oefenen'), 'Jules\'s recordings have his own recording');
  check(!(await recNames(R)).includes('Vullers oefenen'), 'Ruben still does not see it');
  check(sql(`SELECT count(*) FROM seat_carry`) === '0' && sql(`SELECT count(*) FROM voicing_sheets WHERE name = 'Mijn vullers' AND owner_account = (SELECT account_id FROM members WHERE id = ${JULES})`) === '1',
    'held items moved to Jules\'s own grips and pen');
  await shots(J, 'settled-390');
  await J.size(1440, 900);
  await openRow(J);
  await shots(J, 'settled-1440');
  await R.size(1440, 900);
  await openRow(R);
  await shots(R, 'off-1440');
  await R.click('#prCarryOn');
  row = await R.until(`const s=document.getElementById('prCarryOn');return s&&!s.disabled&&s.checked&&/Gaat mee/.test(document.querySelector('#prCarry').textContent)`, 6000);
  check(!!row, 'at 1440 the same switch: Gaat mee');
  await shots(R, 'on-1440');
  finish();
} catch (e) { finish(e) }
