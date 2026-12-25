// Browser test of one set per gig (M18, band leader 25 Dec: "Eén set per
// avond"). The band comes from schema 0275 (oneset.sql): Zomerset is shared
// by last week's gig on the beach and next week's village fair. After the
// upgrade each has its own set (the earliest keeps Zomerset, the fair a
// copy), and Sinds je laatste keer says it once in one quiet line that
// opens Setlijsten. In the set picker of a third gig Zomerset says which
// gig it belongs to and that picking it makes a copy; the pick links a copy
// and one line says so. Later on Podium for the fair changes only the
// fair's set, and Gespeeld of last week's gig logs last week's order.
// usage: node test/e2e/oneset.mjs <base> <invite (direct, the upgraded band)> <db>
import { execFileSync } from 'node:child_process';
import { page, check, finish, sleep } from './cdp.mjs';
const [BASE, INV, DB] = process.argv.slice(2), SHOTS = process.env.E2E_SHOTS;
const sql = q => execFileSync('sqlite3', ['-cmd', '.timeout 5000', DB, q], { encoding: 'utf8' }).trim();
const get = (p, path) => p.ev(`return (await fetch(${JSON.stringify(path)})).json()`);
const shot = async (p, name) => { if (SHOTS) { await sleep(250); await p.shot(`${SHOTS}/oneset-${name}.png`) } };
const songsOf = s => (s.items ?? []).filter(x => x.song).map(x => x.song).join(',');

try {
  const A = await page(BASE);
  await A.join(INV, 'Sanne');
  // Sanne was in the band before the upgrade: the copies are news to her.
  sql(`UPDATE members SET catchup_seen=0 WHERE display_name='Sanne'`);
  await A.size(1440, 900);

  // ---------- the upgrade split the shared set ----------
  const ev = id => get(A, '/api/planner/events/' + id);
  const [beach, fair] = [await ev(11), await ev(12)];
  check(beach.setlist === 1, 'upgrade: the earliest gig keeps Zomerset', beach);
  check(fair.setlist > 2 && fair.setlist_name === 'Zomerset', 'upgrade: the later gig has its own copy, named the same', fair);
  const fairSet = await get(A, '/api/setlists/' + fair.setlist);
  check(songsOf(fairSet) === '1,2,3', 'upgrade: the copy holds the same songs in the same order', fairSet);
  const list = await get(A, '/api/setlists');
  check(list.every(s => (s.events ?? []).length <= 1), 'upgrade: no set belongs to two gigs', list.map(s => [s.id, (s.events ?? []).map(e => e.id)]));

  // ---------- one quiet line in Sinds je laatste keer ----------
  await A.go('/vandaag');
  const line = '#jdCatchup [data-news=setsplit]';
  check(await A.until(`return !!document.querySelector(${JSON.stringify(line)})`, 10000), 'Vandaag: Sinds je laatste keer has the line about the copies', await A.ev(`return document.getElementById('jdCatchup')?.textContent`));
  check(await A.ev(`const a=document.querySelector(${JSON.stringify(line)});return /Elk optreden heeft nu een eigen set/.test(a.textContent)&&/1 datum kreeg een kopie/.test(a.textContent)&&a.getAttribute('href')==='/setlijsten'`), 'Vandaag: one line, how many dates, and it opens Setlijsten', await A.text(line));
  check(await A.ev(`return document.querySelectorAll('#jdCatchup [data-news=setsplit]').length===1`), 'Vandaag: one line, not one per copy');
  await A.ev(`document.querySelector(${JSON.stringify(line)}).scrollIntoView({block:'center'})`);
  await shot(A, 'catchup-1440');
  await A.size(390, 844);
  await sleep(300);
  check(await A.ev(`const a=document.querySelector(${JSON.stringify(line)});const r=a.getBoundingClientRect();return r.width>0&&r.right<=innerWidth+1&&document.documentElement.scrollWidth<=innerWidth+1`), 'Vandaag 390: the line fits');
  await A.ev(`document.querySelector(${JSON.stringify(line)}).scrollIntoView({block:'center'})`);
  await shot(A, 'catchup-390');
  await A.size(1440, 900);

  // ---------- the set picker of a third gig ----------
  await A.go('/afspraak/13');
  check(await A.until(`return !!document.querySelector('[data-a=pickset]')`, 10000), 'date page: Setlijst kiezen for the gig without a set');
  await A.click('[data-a=pickset]');
  await A.until(`return document.querySelectorAll('dialog.choose [data-choice]').length>=2`);
  const rows = await A.ev(`return Object.fromEntries([...document.querySelectorAll('dialog.choose [data-choice]')].map(b=>[b.querySelector('span').firstChild.textContent,b.querySelector('small')?.textContent??'']))`);
  check(Object.values(rows).filter(d => /^hoort bij Optreden .* · Strandpaviljoen · kiezen maakt een kopie$/.test(d)).length === 1, 'picker: Zomerset names the gig it belongs to and that picking it makes a copy', rows);
  check(Object.values(rows).filter(d => /Dorpsfeest · kiezen maakt een kopie$/.test(d)).length === 1, 'picker: the fair\'s copy names the fair', rows);
  check(rows.Herfstset === '', 'picker: a set no gig holds says nothing', rows);
  await shot(A, 'picker-1440');
  await A.ev(`window.__toasts=[];new MutationObserver(()=>{const t=document.getElementById('toast');if(!t.hidden&&t.textContent)window.__toasts.push(t.textContent)}).observe(document.getElementById('toast'),{childList:true,characterData:true,subtree:true,attributes:true})`);
  await A.click('dialog.choose [data-choice="1"]');
  check(await A.until(`return window.__toasts.some(t=>/«Zomerset» hoort bij Optreden .* Strandpaviljoen\\. Deze datum heeft nu een eigen kopie, dus wat je hier wijzigt blijft hier\\./.test(t))`, 8000), 'picker: one line says the date got its own copy and which gig keeps Zomerset', await A.ev(`return window.__toasts`));
  const harbour = await ev(13);
  check(harbour.setlist > 2 && harbour.setlist !== fair.setlist, 'picker: the third gig links a copy, not Zomerset', harbour);
  check((await ev(11)).setlist === 1, 'picker: the beach gig still holds Zomerset');
  check(await A.until(`return /Zomerset/.test(document.querySelector('main')?.textContent||'')&&!!document.querySelector('a[href^="/setlijsten/${harbour.setlist}"]')`, 8000), 'date page: shows its own set after the pick');

  // ---------- the picker at 390 ----------
  await A.size(390, 844);
  await A.go('/afspraak/12');
  await A.until(`return !!document.querySelector('[data-a=pickset]')`, 10000);
  await A.click('[data-a=pickset]');
  await A.until(`return document.querySelectorAll('dialog.choose [data-choice]').length>=2`);
  check(await A.ev(`return [...document.querySelectorAll('dialog.choose [data-choice] small')].every(s=>s.scrollWidth<=s.clientWidth+1||getComputedStyle(s).whiteSpace!=='nowrap')&&document.querySelector('dialog.choose').getBoundingClientRect().right<=innerWidth+1`), 'picker 390: the lines fit');
  await shot(A, 'picker-390');
  await A.ev(`document.querySelector('dialog.choose').close()`);
  await A.size(1440, 900);

  // ---------- Podium for the fair changes only the fair's set ----------
  await A.go(`/setlijsten/${fair.setlist}?event=12`);
  await A.until(`return !!document.querySelector('#lMain [data-a=playall]')`, 10000);
  await A.click('#lMain [data-a=playall]');
  check(await A.until(`return !stage.hidden&&stageQ.textContent.startsWith('1/')`), 'Podium: the fair\'s set runs');
  if (!await A.ev(`return document.getElementById('stageSwap')?.classList.contains('open')`)) await A.click('#stageSwap .swbtn');
  await A.until(`const b=document.querySelector('#stageSwap [data-sw=later]');return !!b&&!b.disabled&&b.offsetWidth>0`);
  await A.click('#stageSwap [data-sw=later]');
  check(await A.until(`return (await (await fetch('/api/setlists/${fair.setlist}')).json()).items.filter(x=>x.song).map(x=>x.song).join(',')==='1,3,2'`, 8000), 'Podium: Later is saved on the fair\'s own set', await get(A, '/api/setlists/' + fair.setlist));
  check(songsOf(await get(A, '/api/setlists/1')) === '1,2,3', 'Podium: Zomerset of the beach gig is unchanged', await get(A, '/api/setlists/1'));
  await A.click('#stageX');

  // ---------- Gespeeld of last week reads last week's set ----------
  await A.go('/afspraak/11?fase=erna');
  check(await A.until(`return !!document.querySelector('#rnPlayed [data-a=asset]')`, 10000), 'Gespeeld: last week\'s gig offers Zoals de setlijst', await A.ev(`return document.getElementById('rnPlayed')?.textContent`));
  await A.click('#rnPlayed [data-a=asset]');
  const played = await A.until(`const r=await (await fetch('/api/played?event=11')).json();return r[0]?.items?.length?r[0]:null`, 8000);
  check(played && played.items.map(i => i.song).join(',') === '1,2,3' && played.setlist === 1, 'Gespeeld: last week is logged in last week\'s order, from its own set', played);
} catch (e) {
  check(false, 'oneset: ' + (e?.stack || e));
}
finish();
