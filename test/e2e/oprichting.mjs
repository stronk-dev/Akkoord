// A band's founding (A2 M20, M36; band leader's decisions 25 Dec 2026).
//
// M20 "Eerste week meteen binnen": in the first week of a band founded in the
// app, anyone with the group link is a member at once; the lids see who came
// in and can refuse within 24 hours (the newcomer is told in one line); after
// the week the link asks again. Begin hier's hint says which applies.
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
} catch (e) { finish(e); process.exit(1) }
finish();
