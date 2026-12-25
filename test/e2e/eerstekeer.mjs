// The first time, per persona (I20 F19, design §4 and §4.11): ten people come
// in the way they really do (the link first, then the sheet about a second way
// in, then Vandaag) and each reaches the first chapter meant for them within
// their first minute, from the line on Vandaag. On the phone in light, then on
// a laptop in dark, where the line offers to go on at the same step (the
// progress is in the account). Fictional names, as in the design:
//   P1 Noor   founds an empty band            → Zo werkt Akkoord (her line: the band is still empty)
//   P2 Kees   joins a full band as lid        → Plannen
//   P3 Sanne  joins Noor's band of three songs → Zo werkt Akkoord, then Samen kiezen
//   P4 Vera   stands in for Saturday's gig    → Invallen, and nothing else
//   P5 Jaap   organises a night, no band      → Een avond organiseren (the line offers it beside Zonder band)
//   P6 Dirk   coaches the band                → Coachen
//   P7 Henk   the quiet member                → Het hoognodige, one tap from the line
//   P8 Joost  admin of the server, no band    → Een server beheren
//   P9 Lina   left her band                   → Zonder band
//   P10 Joris aanhang of the band             → Aanhang
// Nothing starts by itself: the line offers, the person taps. The sheet about a
// second way in comes first, the line after it. No example is saved.
// usage: node test/e2e/eerstekeer.mjs <base> <founder invite (empty band)> <founder invite (full band)> <bin> <db>
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { page, check, finish, sleep } from './cdp.mjs';

const [BASE, NOOR, ANNA, BIN, DB] = process.argv.slice(2);
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const sql = q => execFileSync('sqlite3', ['-cmd', '.timeout 5000', DB, q], { encoding: 'utf8' }).trim();
const SHOTS = process.env.E2E_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const nl = JSON.parse(readFileSync(new URL('../../web/i18n/nl.json', import.meta.url)));
const fill = (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? '');
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const DAY = n => iso(new Date(Date.now() + n * 864e5));
const shot = async (p, name) => { if (SHOTS) await p.shot(`${SHOTS}/eerstekeer-${name}.png`) };
const song = t => `Title: ${t}\nKey: G\n\n[Couplet]\nG        D\nla la la la\n`;

/** Light or dark, as the phone or laptop is set (the app follows the system by default). */
const scheme = (p, s) => p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: s }] });

/** The line on Vandaag as the person sees it. */
const line = p => p.ev(`const l=document.querySelector('#vToday.active .tkop #tourLine');if(!l||!l.getClientRects().length)return null;
  const t=l.querySelector('.tlText'),c=getComputedStyle(t),bg=getComputedStyle(document.body).backgroundColor;
  const lum=s=>{const m=s.match(/[\\d.]+/g).slice(0,3).map(Number).map(v=>{v/=255;return v<=0.03928?v/12.92:((v+0.055)/1.055)**2.4});return 0.2126*m[0]+0.7152*m[1]+0.0722*m[2]};
  const a=lum(c.color),b=lum(bg);
  return {text:t.textContent,buttons:[...l.querySelectorAll('.tlBtns button')].map(b=>({id:b.id,text:b.textContent.trim(),h:Math.round(b.getBoundingClientRect().height)})),
    contrast:Math.round(((Math.max(a,b)+0.05)/(Math.min(a,b)+0.05))*10)/10,dark:b<0.2,wide:document.documentElement.scrollWidth>innerWidth+1}`);

/** The chapter list, as the line's Rondleiding opens it: Voor jou in order. */
const forYou = p => p.ev(`return [...document.querySelectorAll('#tourBook [data-list=voor-jou] [data-chapter]')].map(b=>b.dataset.chapter)`);
/** A chapter's first step is on screen, with its ring and its card. */
const onStep = (p, ch) => p.until(`const d=document.querySelector('#appTour[data-chapter="${ch}"][data-ready]');if(!d)return false;const r=d.querySelector('.tourRing');
  return !!r&&!r.hidden&&{step:d.dataset.step,count:d.querySelector('#tourCount').textContent,path:location.pathname}`, 15000);

/**
 * One person's first minute on the phone: open the link, the sheet about a
 * second way in (Later), Vandaag with the line in their words, and the taps
 * from the line to their first chapter. Returns the page, paused there.
 */
async function arrive(who, link, want) {
  const p = await page(BASE, { secondWay: true, help: true });
  await p.size(390, 844);
  await scheme(p, 'light');
  const t0 = Date.now();
  await p.join(link, who);
  // A2 M28: no sheet between the link and Vandaag (it waits for the first answer), and nothing of the tour on top.
  await p.until(`return document.body.dataset.ready==='1'&&!/^\\/i\\//.test(location.pathname)`, 10000);
  await sleep(1500);
  check(await p.ev(`return !document.querySelector('#secondWay[open]')&&!document.querySelector('#appTour,#tourBook')`), `${who} 390: after the link, no second-way sheet before the first answer, nothing of the tour on top`);
  if (want.leave) await want.leave(p);
  await p.go('/vandaag');
  await p.until(`return !!document.querySelector('#vToday.active .tkop')`, 10000);
  const l = await p.until(`return !!document.querySelector('#vToday.active #tourLine .tlBtns button')`, 10000) && await line(p);
  const sentence = fill(nl[want.sentence], { band: want.band ?? '' });
  check(l?.text === sentence, `${who} 390: the line on Vandaag says "${sentence.slice(0, 60)}…"`, l?.text);
  check(l && l.buttons.length && l.buttons.every(b => b.h >= 44) && !l.wide && l.contrast >= 4.5, `${who} 390: its buttons are 44 px, nothing wider than the phone, the text readable (light)`, l);
  check(l && JSON.stringify(l.buttons.map(b => b.text)) === JSON.stringify(want.buttons), `${who} 390: the line offers ${want.buttons.join(' · ')}`, l?.buttons.map(b => b.text));
  check(await p.ev(`return !document.querySelector('#appTour')`), `${who} 390: the line starts nothing by itself`);
  check(await p.until(`const h=document.querySelector('#vToday.active .helpbox');return !h||h.dataset.mode!=='open'`, 4000), `${who} 390: one explanation on Vandaag: with the line there, Hoe werkt dit? waits closed`);
  await shot(p, `${want.tag}-390-light-line`);
  // From the line: one tap to the chapter (a chosen chapter), or one to the list and one to the chapter.
  if (want.tap) await p.click(want.tap);
  else {
    await p.click('#tourLineGo');
    await p.until(`return !!document.querySelector('#tourBook [data-list=voor-jou] [data-chapter]')`, 8000);
    const list = await forYou(p);
    check(JSON.stringify(list) === JSON.stringify(want.forYou), `${who} 390: Voor jou is ${want.forYou.join(', ')}`, list);
    await shot(p, `${want.tag}-390-light-book`);
    await p.click(`#tourBook [data-list=voor-jou] [data-chapter="${want.first}"]`);
  }
  const s = await onStep(p, want.first);
  const secs = Math.round((Date.now() - t0) / 1000);
  check(!!s && secs < 60, `${who} 390: in the first chapter (${want.first}) within the first minute (${secs} s)`, s || await p.ev(`return [location.pathname,document.querySelector('#appTour')?.dataset.step]`));
  if (want.real) check(await p.ev(`return !document.querySelector('.vbchip,[data-vb],#vbStrip')`), `${who} 390: no example, only the real band`);
  // A chapter that fills a later step with an example (Coachen: the take while the band shared none) keeps its strip; this step is real.
  if (want.realHere) check(await p.ev(`return !document.querySelector('.view.active .vbchip,.view.active [data-vb]')`), `${who} 390: this step shows the real band, no example on it`);
  await shot(p, `${want.tag}-390-light-step`);
  // Later verder: the step is kept in the account.
  await p.click('#appTour [data-later]');
  check(await p.until(`return !document.querySelector('#appTour')&&!document.documentElement.dataset.tourEnding`, 15000), `${who} 390: Later verder ends it`);
  check(await p.until(`return (await (await fetch('/api/me/tour')).json()).resume?.chapter===${JSON.stringify(want.first)}`, 6000), `${who}: the account keeps where they stopped`);
  return p;
}

/** The same person later on a laptop, in dark: the line offers to go on at that step. */
async function later(p, who, want) {
  await p.size(1440, 900);
  await scheme(p, 'dark');
  await p.go('/vandaag');
  const l = await p.until(`return !!document.querySelector('#vToday.active #tourLine #tourLineGo')`, 10000) && await line(p);
  const go = fill(nl['tour.lineGoOn'], { chapter: nl[want.name], n: '' });
  check(l?.text === fill(nl['tour.lineResumeSentence'], { chapter: nl[want.name] }) && l.buttons[0]?.text.startsWith(go), `${who} 1440: the line says Verder: ${nl[want.name]}, stap …`, l);
  check(l?.dark && l.contrast >= 4.5 && !l.wide, `${who} 1440: dark, and the line readable`, l);
  await shot(p, `${want.tag}-1440-dark-line`);
  await p.click('#tourLineGo');
  const s = await onStep(p, want.first);
  check(!!s, `${who} 1440: Verder lands on the same chapter`, s);
  await shot(p, `${want.tag}-1440-dark-step`);
  await p.click('#appTour [data-later]');
  await p.until(`return !document.querySelector('#appTour')&&!document.documentElement.dataset.tourEnding`, 15000);
}

const walk = async (who, link, want) => { const p = await arrive(who, link, want); await later(p, who, want); return p };

try {
  // ======== P1 Noor founds Noorband: empty ========
  const N = await walk('Noor', NOOR, {
    tag: 'p1-noor', sentence: 'tour.lineFounderEmpty', buttons: [nl['tour.start']],
    forYou: ['akkoord', 'liedjes', 'band', 'plannen', 'set', 'opnemen', 'account'], first: 'akkoord', name: 'tour.chAkkoord',
  });

  // ======== P3 Sanne: a week later Noor has three songs and sends her link ========
  for (const t of ['Zomerregen', 'Nachtbus naar huis', 'Haven bij nacht']) check((await call(N, 'POST', '/api/songs', { body: song(t) })).status < 300, 'setup: Noor adds a song');
  const sanneLink = (await call(N, 'POST', '/api/invites', { tier: 'lid', for: 'Sanne' })).j?.path;
  await walk('Sanne', BASE + sanneLink, {
    tag: 'p3-sanne', sentence: 'tour.lineLidFew', band: 'Noorband', buttons: [nl['tour.start'], nl['tour.lineEssentials']],
    forYou: ['akkoord', 'kiezen', 'liedjes', 'plannen', 'liedblad', 'account'], first: 'akkoord', name: 'tour.chAkkoord',
  });

  // ======== De Wolven: Anna founds it and fills it (five songs, a set, a rehearsal, a gig) ========
  const A = await page(BASE);
  await A.size(1440, 900);
  await A.join(ANNA, 'Anna');
  const songs = [];
  for (const t of ['Zomerregen', 'Nachtbus naar huis', 'Fietsen', 'Lantaarn', 'Kortjakje']) songs.push((await call(A, 'POST', '/api/songs', { body: song(t) })).j.id);
  const set = (await call(A, 'POST', '/api/setlists', { name: 'Live aan de kade', items: songs.map(s => ({ song: s })) })).j;
  check((await call(A, 'POST', '/api/planner/events', { day: DAY(2), part: 'avond', kind: 'repetitie', state: 'bevestigd', setlist: set.id })).status === 201, 'setup: a rehearsal on Thursday');
  const gig = await call(A, 'POST', '/api/planner/events', { day: DAY(5), part: 'avond', kind: 'optreden', state: 'bevestigd', place: 'De Kade', setlist: set.id });
  check(gig.status === 201, 'setup: the gig on Saturday', gig);
  const invite = async (body) => BASE + (await call(A, 'POST', '/api/invites', body)).j?.path;

  // ======== P2 Kees, new lid in a full band ========
  const K = await walk('Kees', await invite({ tier: 'lid', for: 'Kees' }), {
    tag: 'p2-kees', sentence: 'tour.lineLid', band: 'De Wolven', buttons: [nl['tour.start'], nl['tour.lineEssentials']],
    forYou: ['plannen', 'set', 'opnemen', 'liedblad', 'oefenen', 'overleg', 'account'], first: 'plannen', name: 'tour.chPlannen', real: true,
  });

  // R3, the passive member (design §4 P2): after De set en het podium the card offers to stop here;
  // one tap ends it, the line on Vandaag goes, the chapters stay under Hulp.
  await K.go('/hulp');
  await K.until(`return !!document.querySelector('#hulpTour [data-chapter=set]')`, 8000);
  await K.ev(`const b=document.querySelector('#hulpTour [data-chapter=set]');b.closest('details')&&(b.closest('details').open=true);b.click()`);
  let end = null;
  for (let i = 0; i < 10 && !end; i++) {
    await K.until(`return !!document.querySelector('#appTour[data-chapter=set][data-ready]')`, 12000);
    end = await K.ev(`const e=document.querySelector('#appTour .tcEnd');return e&&!e.hidden&&{stop:document.querySelector('#appTour .tcStop')?.textContent,btn:document.querySelector('#appTour [data-stop]:not([hidden])')?.textContent}`);
    if (!end) { await K.ev(`delete document.querySelector('#appTour').dataset.ready;document.querySelector('#appTour [data-next]').click()`); }
  }
  check(end?.stop === fill(nl['tour.cardStopText'], { help: nl['menu.help'] }) && end.btn === nl['tour.cardStop'], 'Kees 1440: the last step of De set en het podium offers Stop hier', end);
  await shot(K, 'p2-kees-1440-dark-stop');
  await K.click('#appTour [data-stop]');
  check(await K.until(`return !document.querySelector('#appTour')&&!document.documentElement.dataset.tourEnding`, 15000), 'Kees: Stop hier ends the chapter');
  check(await K.until(`const s=await (await fetch('/api/me/tour')).json();return s.line?.show===false&&s.chapters.some(c=>c.chapter==='set'&&c.done_at)`, 6000), 'Kees: the chapter is done and the line is gone for this membership');
  await K.go('/vandaag');
  check(await K.until(`return !!document.querySelector('#vToday.active [data-w]')`, 8000) && await K.ev(`return !document.querySelector('#tourLine')`), 'Kees: Vandaag without the line; Hulp keeps the chapters');

  // ======== P7 Henk, the quiet member: Alleen het hoognodige, one tap ========
  await walk('Henk', await invite({ tier: 'lid', for: 'Henk' }), {
    tag: 'p7-henk', sentence: 'tour.lineLid', band: 'De Wolven', buttons: [nl['tour.start'], nl['tour.lineEssentials']],
    tap: '#tourLine-hoognodige', first: 'hoognodige', name: 'tour.chHoognodige', real: true,
  });

  // ======== P4 Vera stands in for the gig ========
  await walk('Vera', await invite({ tier: 'invaller', event: gig.j.id, for: 'Vera' }), {
    tag: 'p4-vera', sentence: 'tour.lineInvaller', band: 'De Wolven', buttons: [nl['tour.start']],
    forYou: ['invallen'], first: 'invallen', name: 'tour.chInvallen', real: true,
  });

  // ======== P6 Dirk coaches the band ========
  await walk('Dirk', await invite({ tier: 'coach', for: 'Dirk' }), {
    tag: 'p6-dirk', sentence: 'tour.lineCoach', band: 'De Wolven', buttons: [nl['tour.start']],
    forYou: ['coachen', 'set', 'opnemen'], first: 'coachen', name: 'tour.chCoachen', realHere: true,
  });

  // ======== P10 Joris, aanhang ========
  await walk('Joris', await invite({ tier: 'aanhang', for: 'Joris' }), {
    tag: 'p10-joris', sentence: 'tour.lineAanhang', buttons: [nl['tour.start']],
    forYou: ['aanhang'], first: 'aanhang', name: 'tour.chAanhang',
  });

  // ======== Without a band: they came in by a link as aanhang and stopped following (Niet meer volgen) ========
  const leave = async p => {
    check((await call(p, 'POST', '/api/band/leave')).status === 200, 'setup: left the band');
    await p.go('/vandaag');
  };
  // P9 Lina
  await walk('Lina', await invite({ tier: 'aanhang', for: 'Lina' }), {
    tag: 'p9-lina', sentence: 'tour.lineNoband', leave, buttons: [nl['tour.chZonderBand'], nl['tour.chAvond']],
    tap: '#tourLine-zonder-band', first: 'zonder-band', name: 'tour.chZonderBand',
  });
  // P5 Jaap wants to put his monthly jam on: Een avond organiseren, from the line
  await walk('Jaap', await invite({ tier: 'aanhang', for: 'Jaap' }), {
    tag: 'p5-jaap', sentence: 'tour.lineNoband', leave, buttons: [nl['tour.chZonderBand'], nl['tour.chAvond']],
    tap: '#tourLine-avond', first: 'avond', name: 'tour.chAvond',
  });
  // P8 Joost runs the server and plays in no band
  await walk('Joost', await invite({ tier: 'aanhang', for: 'Joost' }), {
    tag: 'p8-joost', sentence: 'tour.lineAdmin', buttons: [nl['tour.start']],
    leave: async p => {
      await leave(p);
      cli('grant', '-account', String((await call(p, 'GET', '/api/me')).j.account));
      await p.go('/vandaag');
    },
    forYou: ['server', 'account'], first: 'server', name: 'tour.chServer', real: true,
  });

  // Nothing of an example reached the server on the way (design §6.4).
  check(sql(`SELECT count(*) FROM songs WHERE title LIKE '%oorbeeld%'`) === '0' && sql(`SELECT count(*) FROM availability`) === '0', 'no example and no tried answer was saved');
  finish();
} catch (e) { finish(e) }
