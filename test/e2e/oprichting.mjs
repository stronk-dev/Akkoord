// A band's founding (A2 M20, M36; band leader's decisions 25 Dec 2026).
//
// M20 "Eerste week meteen binnen": in the first week of a band founded in the
// app, anyone with the group link is a member at once; the lids see who came
// in and can refuse within 24 hours (the newcomer is told in one line); after
// the week the link asks again. Begin hier's hint says which applies.
//
// M36 "Alvast klaarzetten, privé": while a band request waits, its status
// page offers to set the band up already; the draft takes songs and a date,
// says in its bar that it waits, and refuses invites until the admin
// approves. Approval makes the same band live (said once); a refusal makes
// it read-only, deleted after 30 days, with the admin's note.
//
// Arguments: BASE, the founder's direct link, DB.
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { page, check, finish, sleep } from './cdp.mjs';

const [BASE, FOUNDER, DB] = process.argv.slice(2);
const SHOTS = process.env.E2E_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const sql = q => execFileSync('sqlite3', ['-cmd', '.timeout 5000', DB, q], { encoding: 'utf8' }).trim();
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'X-Akkoord':'1','Content-Type':'application/json'}${body ? `,body:${JSON.stringify(JSON.stringify(body))}` : ''}});let j=null;try{j=await r.json()}catch{}return {status:r.status,j}`);
const scheme = (p, dark) => p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
// Shots at 390 and 1440, light and dark, of a screen as it stands.
const looks = async (p, name) => {
  if (!SHOTS) return;
  for (const dark of [false, true]) for (const [w, h] of [[390, 844], [1440, 900]]) {
    await scheme(p, dark); await p.size(w, h); await sleep(350);
    await p.shot(`${SHOTS}/oprichting-${name}-${w}-${dark ? 'dark' : 'light'}.png`);
  }
  await scheme(p, false); await p.size(390, 844);
};
const beginHint = p => p.until(`const r=document.querySelector('#vToday.active #jdBegin [data-kind=begin_invite]');return r?r.textContent.replace(/\\s+/g,' ').trim():null`, 12000);

try {
  // ================= M20: the founding group link =================
  const A = await page(BASE);
  await A.size(390, 844);
  await A.join(FOUNDER, 'Anna');
  const meA = (await call(A, 'GET', '/api/me')).j;
  const ws = meA.workspace.id, slug = meA.workspace.slug;
  // Founded in the app (Band beginnen), a day ago.
  sql(`UPDATE workspaces SET created_by_account = ${meA.account}, created_at = unixepoch() - 86400 WHERE id = ${ws}`);

  await A.go(`/b/${slug}/vandaag`);
  const hint = await beginHint(A);
  check(/meteen binnen/.test(hint || '') && /24 uur toch weigeren/.test(hint || ''), 'Begin hier (founding week): the invite row says everyone with the link is in at once, and the lids may refuse for 24 hours', hint);
  await looks(A, 'm20-beginhier-week');
  // A2 M47 (FT-10): Nodig je band uit leads Begin hier, and the Kop counts what the tile counts.
  const first = await A.ev(`return document.querySelector('#vToday.active #jdBegin [data-kind]')?.dataset.kind`);
  const st = (await call(A, 'GET', `/api/b/${slug}/me/start`)).j ?? (await call(A, 'GET', '/api/me/start')).j;
  const kopText = await A.ev(`return document.querySelector('#vToday.active .tkop')?.textContent.replace(/\\s+/g,' ')||''`);
  check(first === 'begin_invite' && st?.kop?.steps === st?.begin?.open && /om mee te beginnen/.test(kopText), 'Begin hier (founder): Nodig je band uit first; the Kop counts the tile\'s open rows', { first, steps: st?.kop?.steps, open: st?.begin?.open, kopText });

  // Band → Leden: the new group link says until when it admits at once.
  await A.go(`/b/${slug}/band/leden`);
  await A.until(`return !!document.querySelector('[data-b=inv]')`, 12000);
  await A.click('[data-b=inv]');
  const link = await A.until(`const m=document.getElementById('bMsg');return m&&!m.hidden&&m.querySelector('a')?.getAttribute('href')`, 12000);
  const made = await A.ev(`return document.getElementById('bMsg').textContent`);
  check(/meteen binnen/.test(made) && /24 uur toch weigeren/.test(made), 'Leden: the new group link says it lets people in at once until a date, with 24 hours to refuse', made);

  // Pim taps it in the group chat: Meedoen (not Toegang vragen), in at once as lid.
  const P = await page(BASE);
  await P.size(390, 844);
  await P.go(link.replace(BASE, ''));
  await P.until(`return !!document.querySelector('#inbA .pri')`, 15000);
  check(await P.ev(`return document.querySelector('#inbA .pri').textContent`) === 'Meedoen', 'group link in the founding week: Meedoen, no request to wait for');
  // A2 M47: the strip says "meteen binnen", as a personal invite does.
  const atOnce = await P.ev(`return document.querySelector('#inbox[data-card] #inbFounding')?.textContent||''`);
  check(/meteen binnen/.test(atOnce), 'group link in the founding week: the invitation says you are in at once', atOnce);
  await looks(P, 'm20-invite');
  await P.type('#inbName', 'Pim'); await P.age16();
  await P.click('#inbA .pri');
  await P.until(`return !/^\\/i\\//.test(location.pathname)&&document.body.dataset.ready==='1'`, 15000);
  const meP = (await call(P, 'GET', '/api/me')).j;
  check(meP?.tier === 'lid' && meP.workspace?.id === ws, 'Pim is a member at once, as lid (the link\'s tier)', meP?.tier);
  check(!(await P.ev(`return !!localStorage.getItem('akkoord.pending')`)), 'no waiting request in Pim\'s browser');

  // Anna: one notice in the bell, naming the group link; Leden → Net binnen with Toch weigeren.
  await A.go(`/b/${slug}/vandaag`);
  const n = await A.until(`const r=await fetch('/api/notices');const j=await r.json();return j.find(x=>x.kind==='aanvraag'&&x.what==='binnen'&&x.subject==='Pim')||null`, 12000);
  check(n?.group === true && n.until > 0, 'the lids get a notice that Pim came in through the group link, with the 24-hour window', n);
  await A.until(`return !document.getElementById('noticeBtn')?.hidden`, 8000);
  await A.click('#noticeBtn');
  const line = await A.until(`const e=[...document.querySelectorAll('.ntl li')].find(x=>x.textContent.includes('via de groepslink'));return e?e.textContent.replace(/\\s+/g,' ').trim():null`, 8000);
  check(!!line, 'the bell line says "via de groepslink in jullie eerste week"', line);
  if (line) await looks(A, 'm20-bell');
  await A.go(`/b/${slug}/band/leden`);
  const joined = await A.until(`const b=document.getElementById('joined');return b&&!b.hidden&&b.textContent.includes('Pim')?b.textContent.replace(/\\s+/g,' ').trim():null`, 12000);
  check(/groepslink/.test(joined || '') && /Toch weigeren/.test(joined || ''), 'Leden → Net binnen: Pim, via the group link, with Toch weigeren', joined);
  await A.ev(`document.getElementById('joined').scrollIntoView({block:'center'})`);
  await looks(A, 'm20-netbinnen');
  const pid = meP.id;
  await A.click(`#joined [data-refuse="${pid}"]`);
  await A.until(`return document.querySelector('#joined [data-refuse="${pid}"]')?.dataset.armed==='1'`, 4000);
  await A.click(`#joined [data-refuse="${pid}"]`);
  check(await A.until(`return !document.querySelector('#joined [data-refuse="${pid}"]')`, 8000), 'Toch weigeren (two taps): Pim leaves the list');
  check(sql(`SELECT removed_at IS NOT NULL AND refused_by IS NOT NULL FROM members WHERE id = ${pid}`) === '1', 'Pim is out of the band, the trail keeps who refused');

  // Pim is told in one line, once.
  await P.go('/');
  const told = await P.until(`const t=[...document.querySelectorAll('.toast,#toast,[role=status]')].find(e=>e.textContent.includes('toch niet toegelaten'));return t?t.textContent:null`, 12000);
  check(!!told && told.includes(meA.workspace.name), 'Pim reads in one line that the band did not let him in after all', told);
  await looks(P, 'm20-geweigerd');
  check((await call(P, 'GET', '/api/me')).j?.tier === 'geen', 'Pim stays signed in, in no band');

  // A2 M47: Noor (a new account, no second way) joins by the link and starts a band of her own:
  // no second-way sheet at Band beginnen; it comes after her first answer, as after Meedoen (M28).
  {
    const N = await page(BASE, { secondWay: true });
    await N.size(390, 844);
    await N.join(link, 'Noor');
    await N.go('/aanvragen');
    await N.until(`return !!document.querySelector('#vAanvraag.active [data-q=direct]')?.offsetWidth`, 12000);
    await N.click('#vAanvraag.active [data-q=direct]');
    await N.until(`return !!document.querySelector('dialog[open] input[name=v]')`, 8000);
    await N.type('dialog[open] input[name=v]', 'Noorderlicht');
    await N.ev(`document.querySelector('dialog[open] form').requestSubmit()`);
    await N.until(`return /\\/band\\/leden/.test(location.pathname)&&document.body.dataset.ready==='1'`, 15000);
    await sleep(2500);
    check(await N.ev(`return !document.getElementById('secondWay')?.open`), 'Band beginnen: no second-way sheet before the first answer');
    // Alone in Noorderlicht nobody asks her (a band of one is covered), so her first answer is in De Vonk.
    const nd = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10);
    await call(A, 'POST', '/api/planner/events', { day: nd, part: 'avond', kind: 'repetitie', state: 'bevestigd', start: '20:00', place: 'Oefenruimte Noord' });
    await N.go(`/b/${slug}/vandaag`);
    await N.until(`return !!document.querySelector('#tKom')`, 12000);
    await N.click('#tKom');
    await N.until(`return !!document.querySelector('#inspB .plkom [data-ans=kan]')`, 9000);
    await N.click('#inspB .plkom [data-ans=kan]');
    check(await N.until(`return document.getElementById('secondWay')?.open`, 9000), 'Band beginnen: the second-way sheet comes after the founder\'s first answer');
    await N.closeTab();
  }

  // The week is over: the hint says a lid lets people in, and the link asks again.
  sql(`UPDATE workspaces SET created_at = unixepoch() - 8 * 86400 WHERE id = ${ws}`);
  await A.go(`/b/${slug}/vandaag`);
  const after = await beginHint(A);
  check(/een lid laat hem binnen/.test(after || '') && !/meteen binnen/.test(after || ''), 'Begin hier after the week: the hint says a lid lets in whoever asks', after);
  const Q = await page(BASE);
  await Q.size(390, 844);
  await Q.go(link.replace(BASE, ''));
  await Q.until(`return !!document.querySelector('#inbA .pri')`, 15000);
  check(await Q.ev(`return document.querySelector('#inbA .pri').textContent`) === 'Toegang vragen', 'the same link after the week: Toegang vragen, a lid compares the number');

  // ================= M36: the band that waits, set up already =================
  sql(`INSERT INTO server_settings(key, value) VALUES ('pow_bits', '8') ON CONFLICT(key) DO UPDATE SET value = excluded.value`);
  sql(`UPDATE accounts SET admin_at = unixepoch() WHERE id = ${meA.account}; UPDATE sessions SET auth_at = unixepoch() WHERE account_id = ${meA.account}`);
  const ask = async (p, name, band) => {
    await p.go('/aanvragen');
    await p.until(`return !!document.getElementById('aqSend')`, 15000);
    await p.type('#aqName', name); await p.type('#aqBand', band);
    await p.type('#aqNote', 'Wij spelen covers en eigen werk, en zoeken een plek voor onze liedjes.');
    await p.ev(`document.getElementById('aqAge').checked=true`);
    await p.click('#aqSend');
    const code = await p.until(`return document.getElementById('aqCode')?.textContent`, 90000);
    await p.click('[data-q=status]');
    await p.until(`return document.getElementById('aqState')?.dataset.state==='open'`, 12000);
    return code;
  };
  const requestId = async band => ((await call(A, 'GET', '/api/admin/requests')).j ?? []).find(r => r.band === band)?.id;

  const L = await page(BASE);
  await L.size(390, 844);
  const code = await ask(L, 'Lotte', 'De Morgen');
  const offer = await L.until(`const d=document.getElementById('aqDraft');return d?d.textContent.replace(/\\s+/g,' ').trim():null`, 8000);
  check(/Alvast beginnen\?/.test(offer || '') && /Niemand anders ziet hem/.test(offer || '') && /zodra de beheerder hem goedkeurt/.test(offer || ''), 'status page while waiting: Alvast klaarzetten, private, inviting after approval', offer);
  await looks(L, 'm36-status');
  await L.click('[data-q=draft]');
  check(await L.until(`return /^\\/b\\/de-morgen\\/vandaag/.test(location.pathname)&&document.body.dataset.ready==='1'`, 15000), 'Alvast klaarzetten: Lotte is in her band, signed in', await L.ev(`return location.pathname`));
  const bar = await L.until(`const b=document.getElementById('bandPausedBar');return b&&!b.hidden&&b.dataset.state==='draft'?b.textContent.replace(/\\s+/g,' ').trim():null`, 8000);
  check(/Wacht op goedkeuring van de beheerder/.test(bar || '') && /werken na goedkeuring/.test(bar || ''), 'the band bar: waits for the admin, says what works after it', bar);
  const draftHint = await beginHint(L);
  check(/zodra de beheerder jullie band goedkeurt/.test(draftHint || ''), 'Begin hier: Nodig je band uit says inviting works after approval', draftHint);
  const hi = await L.ev(`const t=document.getElementById('toast');return t&&!t.hidden?t.textContent:''`);
  check(!/Nodig je bandleden uit/.test(hi), 'draft: the welcome line does not send Lotte to invite people', hi);
  await looks(L, 'm36-vandaag');
  // Inside it works: a song and the first rehearsal.
  check((await call(L, 'POST', '/api/songs', { body: 'Title: Ochtendlicht\nKey: G\n\n[Couplet]\nG D\nla la la\n' })).status === 201, 'draft: a song goes in');
  const d = new Date(Date.now() + 9 * 864e5).toISOString().slice(0, 10);
  check((await call(L, 'POST', '/api/planner/events', { day: d, part: 'avond', start: '20:00', kind: 'repetitie', state: 'bevestigd' })).status === 201, 'draft: the first rehearsal is planned');
  // Out of it nothing: the invite in Band → Leden says why.
  await L.go('/b/de-morgen/band/leden');
  await L.until(`return !!document.querySelector('[data-b=inv]')`, 12000);
  await L.click('[data-b=inv]');
  const why = await L.until(`const m=document.getElementById('bMsg');const t=document.getElementById('toast');const s=(m&&!m.hidden?m.textContent:'')+' '+(t&&!t.hidden?t.textContent:'');return /goedkeurt/.test(s)?s.replace(/\\s+/g,' ').trim():null`, 8000);
  check(!!why, 'draft: Uitnodigen answers that it works once the admin approves', why);
  check(sql(`SELECT count(*) FROM invites i JOIN workspaces w ON w.id = i.workspace_id WHERE w.slug = 'de-morgen'`) === '0', 'draft: no invite was made');
  await looks(L, 'm36-leden');
  const pub = await L.ev(`return (await fetch('/p/de-morgen')).status`);
  check(pub !== 200, 'draft: no public band page', pub);

  // The status page, still waiting: the band is there, for Lotte only.
  await L.go('/aanvragen#status=' + encodeURIComponent(code));
  const ready = await L.until(`const k=document.getElementById('aqDraftReady');return k?k.textContent.replace(/\\s+/g,' ').trim():null`, 12000);
  check(/alleen voor jou/.test(ready || '') && /Naar de band/.test(ready || ''), 'status page while waiting: the band is set up already, with the way to it', ready);
  await looks(L, 'm36-status-klaar');

  // The admin approves: the same band goes live, said once.
  const rid = await requestId('De Morgen');
  check((await call(A, 'POST', '/api/admin/requests/' + rid, { approve: true })).status === 204, 'admin: approved');
  await L.go('/b/de-morgen/vandaag');
  const live = await L.until(`const t=document.getElementById('toast');return t&&!t.hidden&&/goedgekeurd/.test(t.textContent)?t.textContent:null`, 12000);
  check(!!live && /De Morgen is goedgekeurd/.test(live), 'approved: the app says once that the band is approved and inviting works', live);
  check(await L.until(`const b=document.getElementById('bandPausedBar');return !b||b.hidden`, 6000), 'approved: the draft bar is gone');
  await looks(L, 'm36-goedgekeurd');
  const inv = await call(L, 'POST', '/api/invites', { tier: 'lid' });
  check(inv.status === 200 && !!inv.j?.founding_until, 'approved: the group link works, in its founding week', inv.j);
  check((await call(L, 'GET', '/api/songs')).j?.length === 1, 'approved: the song set up in the draft is still there');

  // A refusal: read-only, the admin's note, 30 days to save.
  const R = await page(BASE);
  await R.size(390, 844);
  const code2 = await ask(R, 'Bram', 'Ruis');
  await R.click('[data-q=draft]');
  await R.until(`return /^\\/b\\/ruis\\//.test(location.pathname)&&document.body.dataset.ready==='1'`, 15000);
  const rid2 = await requestId('Ruis');
  check((await call(A, 'POST', '/api/admin/requests/' + rid2, { approve: false, note: 'Deze server is voor bands uit de buurt.' })).status === 204, 'admin: refused, with a note');
  await R.go('/b/ruis/vandaag');
  const shut = await R.until(`const b=document.getElementById('bandPausedBar');return b&&!b.hidden&&b.dataset.state==='readonly'?b.textContent.replace(/\\s+/g,' ').trim():null`, 12000);
  check(/niet goedgekeurd/.test(shut || '') && /gewist/.test(shut || '') && /uit de buurt/.test(shut || ''), 'refused: the bar says read-only, the deletion date and the admin\'s note', shut);
  await looks(R, 'm36-afgewezen');
  await R.go('/aanvragen#status=' + encodeURIComponent(code2));
  const kept = await R.until(`const k=document.getElementById('aqDraftKept');return k?k.textContent.replace(/\\s+/g,' ').trim():null`, 12000);
  check(/30 dagen/.test(kept || ''), 'refused: the status page says what was set up stays readable for 30 days', kept);
  await looks(R, 'm36-status-afgewezen');
  void code;
} catch (e) { finish(e); process.exit(1) }
finish();
