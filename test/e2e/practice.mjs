// Browser test of practice: rate a section from the song view, watch it leave
// and come back to today's queue with a shifted clock, and the Wisseltrainer
// ranking the hardest change of a known song first, with a short drill.
// usage: node test/e2e/practice.mjs <baseURL> <invite>
import { page as newPage, sleep, check, finish } from './cdp.mjs';
const [BASE, INV] = process.argv.slice(2);

const SONG = `Title: Wissel
Tempo: 90
Order: Couplet, Refrein, Couplet, Refrein

[Couplet]
G       D       Em      C
la la la la

[Refrein]
C       G       D
la la
G       Bm      C
la la
`;
const DAY = 86400;

try {
  const A = await newPage(BASE);
  await A.join(INV, 'Anna');
  const song = await A.ev(`return (await fetch('/api/songs',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({body:${JSON.stringify(SONG)}})})).json()`);
  check(song && song.id > 0, 'song created', song);
  const shift = async days => { await A.ev(`localStorage.setItem('akkoord.clockShift', '${days * DAY}')`) };
  const queue = () => A.ev(`return [...document.querySelectorAll('#prQueue .prq-a')].map(a=>a.dataset.song+':'+a.dataset.sec+':'+a.querySelector('.small').textContent)`);

  // From the queue's link format straight into the song: the bar opens on the section.
  await A.go(`/liedjes/${song.id}?oefen=Refrein`);
  check(await A.until(`const b=document.getElementById('prBar');return b&&!b.hidden&&document.getElementById('prBarSec').value==='Refrein'`), 'song view: rating bar opens on the section');
  check(await A.ev(`return !document.getElementById('sPractice').hidden`), 'song bar: Geoefend button');
  await A.click('#prBar [data-rate="1"]');
  check(await A.until(`return /Bewaard.*morgen/.test(document.getElementById('prBarMsg').textContent)`), 'Opnieuw: back tomorrow', await A.text('#prBarMsg'));

  await A.go('/oefenen');
  check(await A.until(`return document.querySelector('#vPrac.active') && document.querySelector('#prRij .empty, #prQueue')`), 'Oefenen view opens');
  check(!(await queue()).some(q => q.includes(':Refrein:')), 'rated today: not in today\'s queue', await queue());

  await shift(1);
  await A.go('/oefenen');
  let q = await A.until(`const q=[...document.querySelectorAll('#prQueue .prq-a')];return q.length&&q.map(a=>a.dataset.song+':'+a.dataset.sec+':'+a.querySelector('.small').textContent)`);
  check(q && q[0] === `${song.id}:Refrein:weer aan de beurt · vorige keer: opnieuw`, 'tomorrow: the section is back, with its reason', q);

  // Tap it: the song opens on that section; rate Goed.
  await A.click('#prQueue .prq-a');
  check(await A.until(`return location.pathname==='/liedjes/${song.id}' && location.search==='?oefen=Refrein' && !document.getElementById('prBar').hidden`), 'tap in the queue opens the song with the rating bar');
  await A.click('#prBar [data-rate="3"]');
  check(await A.until(`return /Bewaard/.test(document.getElementById('prBarMsg').textContent)`), 'Goed: saved');
  await A.go('/oefenen');
  await A.until(`return document.querySelector('#prRij .empty, #prQueue')`);
  check(!(await queue()).some(q => q.includes(':Refrein:')), 'after Goed: gone again', await queue());
  await shift(3);
  await A.go('/oefenen');
  q = await A.until(`const q=[...document.querySelectorAll('#prQueue .prq-a')];return q.length&&q.map(a=>a.dataset.sec)`);
  check(q && q.includes('Refrein'), 'a few days later: due again', q);
  await shift(0);

  // Log: today's two ratings.
  await A.click('[data-tab="log"]');
  check(await A.until(`return document.querySelectorAll('#prLog .prlog li').length===2 && document.querySelectorAll('#prLog .prcal i.l2').length===1`), 'logboek: two ratings, one practice day');

  // Wisseltrainer: the barre change is the hardest.
  await A.go(`/oefenen?wissel=${song.id}`);
  const first = await A.until(`const l=document.querySelector('#prChanges li');return l&&[...l.querySelectorAll('.prpair b')].map(b=>b.textContent).join('>')`);
  check(first === 'G>Bm', 'wisseltrainer: hardest change of the song first', first);
  check(await A.ev(`return document.querySelector('#prChanges li .lv').textContent==='lastig' && document.querySelectorAll('#prChanges li').length===7`), 'all 7 changes listed with a level');
  await A.click('#prChanges [data-drill="0"]');
  check(await A.until(`return document.querySelectorAll('#prDrill .prbig > svg').length===2`), 'drill: both grips big');
  await A.ev(`const c=document.getElementById('prClick');if(c.checked){c.click()}`);
  await A.click('#prGo');
  for (let i = 0; i < 3; i++) await A.ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:' ',bubbles:true}))`);
  for (let i = 0; i < 2; i++) await A.ev(`document.getElementById('prTap').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))`);
  check(await A.text('#prCount') === '5', 'space bar and taps count changes', await A.text('#prCount'));
  await sleep(5200);
  await A.click('#prStop');
  check(await A.until(`return !document.getElementById('prRes').hidden && /5/.test(document.getElementById('prRes').textContent)`), 'drill result shown');
  const log = await A.ev(`return (await (await fetch('/api/practice')).json()).log.filter(e=>e.kind==='drill')`);
  check(log.length === 1 && log[0].change === 'G>Bm' && log[0].count === 5 && log[0].section === 'Refrein', 'drill score logged per change', log);
  finish();
} catch (e) {
  finish(e);
}
