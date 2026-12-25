// Browser test of one set per gig (M18, band leader 25 Dec: "Eén set per
// avond"). The band comes from schema 0279 (oneset.sql): Zomerset is shared
// by last week's gig on the beach and next week's village fair. After the
// upgrade each has its own set (the earliest keeps Zomerset, the fair a
// copy), and Sinds je laatste keer says it once in one quiet line that
// opens Setlijsten. In the set picker of a third gig Zomerset says which
// gig it belongs to and that picking it makes a copy; the pick links a copy
// and one line says so. Later on Podium for the fair changes only the
// fair's set, and Gespeeld of last week's gig logs last week's order.
// Finding sets (M19): the picker of a fourth gig starts with Begin met de
// vorige set (the latest earlier gig's set) and its copy opens; Setlijsten
// groups the sets by date (Komend nearest first, Geweest, Zonder datum);
// Kopie als nieuwe set makes a set without a date, and past six sets a
// search over name and place narrows the list.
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
  // Integration (integ-97): after 1440 → 390 the Straks card's band name stood one letter per line. No text in Straks squeezed narrower than a word, after the resize and on a fresh load at 390.
  const squeezed = `return [...document.querySelectorAll('#tStraks *')].filter(e=>{const r=e.getBoundingClientRect();return e.childElementCount===0&&(e.textContent||'').trim().length>3&&r.width>0&&r.width<24&&r.height>40}).map(e=>e.className+':'+e.textContent.trim().slice(0,20)+':'+Math.round(e.getBoundingClientRect().width))`;
  const afterResize = await A.ev(squeezed);
  await A.go('/vandaag'); await A.until(`return !!document.querySelector('#tStraks')`, 10000); await sleep(300);
  const fresh = await A.ev(squeezed);
  if (SHOTS) { await A.ev(`document.querySelector('#tStraks')?.scrollIntoView({block:'center'})`); await shot(A, 'straks-390') }
  const chain = await A.ev(`const o=[];for(let e=document.querySelector('#tStraks .tv');e&&e!==document.body;e=e.parentElement){const c=getComputedStyle(e);o.push((e.id||e.tagName.toLowerCase())+'.'+String(e.className).replace(/ /g,'.')+':'+Math.round(e.getBoundingClientRect().width)+':'+c.display+':'+c.gridTemplateColumns.slice(0,40)+':'+c.gridColumn+':'+c.gridRow)}const t=document.querySelector('#tStraks');return o.concat(t?[...t.children].map(k=>'child '+k.tagName+'.'+k.className+':'+Math.round(k.getBoundingClientRect().width)):[])`);
  check(!fresh.length, 'Vandaag 390: Straks keeps its words on a fresh load', { fresh, chain });
  check(!afterResize.length, 'Vandaag 1440 → 390: Straks keeps its words after the window narrows', afterResize);
  await A.size(1440, 900);

  // ---------- the set picker of a third gig ----------
  await A.go('/afspraak/13');
  check(await A.until(`return !!document.querySelector('[data-a=pickset]')`, 10000), 'date page: Setlijst kiezen for the gig without a set');
  await A.click('[data-a=pickset]');
  await A.until(`return document.querySelectorAll('dialog.choose [data-choice]').length>=2`);
  const rows = await A.ev(`return [...document.querySelectorAll('dialog.choose [data-choice]')].map(b=>[b.dataset.choice,[...b.querySelector('span').childNodes].filter(n=>n.nodeType===3).map(n=>n.textContent).join('').trim(),b.querySelector('small')?.textContent??'',!!b.dataset.lead])`);
  const row = id => rows.find(r => r[0] === String(id) && !r[3]) ?? [];
  check(rows[0]?.[3] && /^Begin met de vorige set/.test(rows[0][1]) && rows[0][0] === String(fair.setlist) && /^Zomerset · Optreden .* · Dorpsfeest$/.test(rows[0][2]), 'picker: the first row begins with the previous gig\'s set and names it', rows[0]);
  check(/^hoort bij Optreden .* · Strandpaviljoen · kiezen maakt een kopie$/.test(row(1)[2]), 'picker: Zomerset names the gig it belongs to and that picking it makes a copy', rows);
  check(row(fair.setlist)[1] === 'Zomerset' && /Dorpsfeest · kiezen maakt een kopie$/.test(row(fair.setlist)[2]), 'picker: the fair\'s copy has the same name and names the fair', rows);
  check(row(2)[1] === 'Herfstset' && row(2)[2] === '', 'picker: a set no gig holds says nothing', rows);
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

  // ---------- M19: Begin met de vorige set ----------
  await A.go('/afspraak/14');
  await A.until(`return !!document.querySelector('[data-a=pickset]')`, 10000);
  await A.ev(`window.__toasts=[];new MutationObserver(()=>{const t=document.getElementById('toast');if(!t.hidden&&t.textContent)window.__toasts.push(t.textContent)}).observe(document.getElementById('toast'),{childList:true,characterData:true,subtree:true,attributes:true})`);
  await A.click('[data-a=pickset]');
  await A.until(`return !!document.querySelector('dialog.choose [data-lead]')`);
  check(await A.ev(`const b=document.querySelector('dialog.choose [data-choice]');return !!b.dataset.lead&&/Begin met de vorige set/.test(b.textContent)&&/Havencafé/.test(b.querySelector('small').textContent)&&!!b.querySelector('svg')`), 'picker: Begin met de vorige set leads, with the latest earlier gig (the harbour)', await A.text('dialog.choose [data-choice]'));
  await shot(A, 'previous-1440');
  await A.click('dialog.choose [data-lead]');
  const feest = await A.until(`const e=await (await fetch('/api/planner/events/14')).json();return e.setlist?e:null`, 8000);
  check(feest && ![1, 2, fair.setlist, harbour.setlist].includes(feest.setlist), 'Begin met de vorige set: the fourth gig links its own copy', feest);
  check(await A.until(`return location.pathname.endsWith('/setlijsten/${feest?.setlist}')&&new URLSearchParams(location.search).get('event')==='14'`, 8000), 'Begin met de vorige set: the copy opens, to swap a few songs', await A.ev('return location.pathname+location.search'));
  check(songsOf(await get(A, '/api/setlists/' + feest.setlist)) === songsOf(await get(A, '/api/setlists/' + harbour.setlist)), 'Begin met de vorige set: the same songs as the harbour gig');
  check(await A.until(`return window.__toasts.some(t=>/Begonnen met een kopie van «Zomerset»\. Wissel wat je anders wilt\./.test(t))`, 4000), 'Begin met de vorige set: one line says it began from a copy', await A.ev(`return window.__toasts`));

  // ---------- M19: Setlijsten by date, Kopie als nieuwe set, search ----------
  await A.go('/setlijsten');
  await A.until(`return document.querySelectorAll('#lList [data-id]').length===5`, 8000);
  const groups = () => A.ev(`return [...document.querySelectorAll('#lGroups h3')].map(h=>[h.textContent,[...h.nextElementSibling.querySelectorAll('[data-id]')].map(b=>b.querySelector('b').textContent.trim()+'@'+b.querySelector('.small').textContent.split(' · ').slice(-2,-1)[0])])`);
  let gr = await groups();
  check(JSON.stringify(gr.map(g => g[0])) === '["Komend","Geweest","Zonder datum"]', 'Setlijsten: Komend, Geweest, Zonder datum', gr);
  check(gr[0]?.[1].length === 3 && /Dorpsfeest/.test(gr[0][1][0]) && /Havencafé/.test(gr[0][1][1]) && /Feestzaal/.test(gr[0][1][2]), 'Setlijsten: Komend nearest first, each with its place', gr[0]);
  check(gr[1]?.[1].length === 1 && /^Zomerset@Strandpaviljoen/.test(gr[1][1][0]) && gr[2]?.[1][0]?.startsWith('Herfstset'), 'Setlijsten: last week under Geweest, the set without a date last', gr);
  check(await A.ev(`return !document.getElementById('lFind')`), 'Setlijsten: five sets need no search yet');
  await shot(A, 'list-1440');
  await A.ev(`const e=document.querySelector('#lList [data-id="2"]');const r=e.getBoundingClientRect();e.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+8,clientY:r.top+8}))`);
  check(await A.until(`return [...document.querySelectorAll('.pop.ctx button[role=menuitem]')].some(b=>/Kopie als nieuwe set/.test(b.textContent))`, 3000), 'Setlijsten: a set\'s menu offers Kopie als nieuwe set');
  await A.ev(`[...document.querySelectorAll('.pop.ctx button[role=menuitem]')].find(b=>/Kopie als nieuwe set/.test(b.textContent)).click()`);
  const copy = await A.until(`const l=await (await fetch('/api/setlists')).json();return l.find(s=>s.name==='Herfstset (kopie)')`, 8000);
  check(copy && songsOf(copy) === '4' && !(copy.events ?? []).length, 'Kopie als nieuwe set: same songs, no date', copy);
  check(await A.until(`return location.pathname.endsWith('/setlijsten/${copy?.id}')`, 6000), 'Kopie als nieuwe set: the copy opens');
  await A.go('/setlijsten');
  check(await A.until(`return !!document.getElementById('lFind')&&document.querySelectorAll('#lList [data-id]').length===6`, 8000), 'Setlijsten: from six sets a search field');
  await A.ev(`document.getElementById('lFind').focus()`);
  await A.type('#lFind', 'feest');
  gr = await groups();
  check(gr.length === 1 && gr[0][0] === 'Komend' && gr[0][1].length === 2, 'search: by name and place (Dorpsfeest, Feestzaal)', gr);
  check(await A.ev(`return document.activeElement?.id==='lFind'`), 'search: typing keeps the focus in the field');
  await A.type('#lFind', 'herfst');
  gr = await groups();
  check(gr.length === 1 && gr[0][0] === 'Zonder datum' && gr[0][1].length === 2, 'search: both Herfstsets', gr);
  await A.type('#lFind', 'xyz');
  check(/Geen set met «xyz»/.test(await A.text('#lGroups')), 'search: no match says so', await A.text('#lGroups'));
  await A.type('#lFind', '');
  await shot(A, 'search-1440');
  await A.size(390, 844);
  await A.go('/setlijsten');
  await A.until(`return !!document.getElementById('lFind')`, 8000);
  check(await A.ev(`const f=document.getElementById('lFind').getBoundingClientRect();return f.height>=44&&f.right<=innerWidth+1&&document.documentElement.scrollWidth<=innerWidth+1`), 'Setlijsten 390: the search is a 44 px field that fits');
  await shot(A, 'list-390');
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
