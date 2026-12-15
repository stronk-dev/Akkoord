// Browser test of Oefenen: put a song and sections on the personal work list
// from the song view (song bar and section context menu) and from the list
// itself, reorder, tick off, reopen and delete; the next gig cue; another
// member sees nothing; the Wisseltrainer ranks the hardest change first and a
// weak drill goes onto the list in one click.
// usage: node test/e2e/practice.mjs <baseURL> <invite> <invite for a second member>
import { page as newPage, sleep, check, finish } from './cdp.mjs';
const [BASE, INV, INV2] = process.argv.slice(2);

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
const post = (path, body) => `return (await fetch(${JSON.stringify(path)},{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify(${JSON.stringify(body)})})).json()`;

try {
  const A = await newPage(BASE);
  await A.join(INV, 'Anna');
  const song = await A.ev(post('/api/songs', { body: SONG }));
  check(song && song.id > 0, 'song created', song);
  const other = await A.ev(post('/api/songs', { body: 'Title: Ander\n' }));
  // A gig in three days with this song on the setlist.
  const sl = await A.ev(post('/api/setlists', { name: 'Kerst', items: [{ song: song.id }] }));
  const gigDay = await A.ev(`const d=new Date();d.setDate(d.getDate()+3);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')`);
  await A.ev(post('/api/planner/events', { day: gigDay, part: 'avond', kind: 'optreden', setlist: sl.id }));

  // Song bar: put the Refrein on the list with a note.
  await A.go(`/liedjes/${song.id}`);
  check(await A.until(`return !document.getElementById('sPractice').hidden`), 'song bar: werklijst button');
  await A.click('#sPractice');
  check(await A.until(`const b=document.getElementById('prBar');return b&&!b.hidden`), 'werklijst bar opens');
  await A.type('#prBarSec', 'Refrein');
  await A.type('#prBarNote', 'wissel naar Bm');
  await A.click('#prBarAdd');
  check(await A.until(`return /Op je werklijst/.test(document.getElementById('prBarMsg').textContent)`), 'added from the song bar', await A.text('#prBarMsg'));

  // Section context menu: the Couplet.
  await A.ev(`const s=document.querySelector('#pages [data-sec="Couplet"]');const r=s.getBoundingClientRect();s.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:r.x+5,clientY:r.y+5}))`);
  const item = await A.until(`return [...document.querySelectorAll('.ctx button')].find(b=>/Op mijn werklijst/.test(b.textContent))?.textContent`);
  check(item, 'section context menu: Op mijn werklijst');
  await A.ev(`[...document.querySelectorAll('.ctx button')].find(b=>/Op mijn werklijst/.test(b.textContent)).click()`);
  check(await A.until(`return document.getElementById('prBarSec').value==='Couplet' && !document.getElementById('prBar').hidden`), 'bar opens on the section');
  await A.click('#prBarAdd');
  await A.until(`return /Op je werklijst/.test(document.getElementById('prBarMsg').textContent)`);

  const list = () => A.ev(`return [...document.querySelectorAll('#prWork li')].map(l=>[l.querySelector('.prq-a b')?.textContent, l.querySelector('.prsec')?.textContent ?? '', l.querySelector('.prnote')?.textContent ?? '', l.querySelector('.prcue')?.textContent.trim() ?? ''].join('|'))`);
  await A.go('/oefenen');
  let l = await A.until(`return document.querySelectorAll('#prWork li').length===2 && 1`) && await list();
  check(l && l[0] === 'Wissel|Refrein|wissel naar Bm|optreden over 3 dagen' && l[1].startsWith('Wissel|Couplet||'), 'werklijst: both items, note and gig cue', l);
  check(await A.until(`return /Volgende optreden/.test(document.querySelector('#prLijst .prgig')?.textContent)`), 'next gig line');

  // Move the Couplet up; the order is kept.
  await A.click('#prWork li:nth-child(2) [data-move="-1"]');
  await sleep(300);
  await A.go('/oefenen');
  l = await A.until(`return document.querySelectorAll('#prWork li').length===2 && 1`) && await list();
  check(l && l[0].startsWith('Wissel|Couplet') && l[1].startsWith('Wissel|Refrein'), 'reordered and kept', l);

  // Add from the list itself: the other song, whole, with a note.
  await A.type('#prAddSong', String(other.id));
  await A.type('#prAddNote', 'tempo 100 halen');
  await A.click('#prAddGo');
  l = await A.until(`return document.querySelectorAll('#prWork li').length===3 && 1`) && await list();
  check(l && l[2] === 'Ander||tempo 100 halen|', 'added from the Oefenen view', l);

  // Tick off the Couplet: it moves to Klaar with a date; reopen brings it back at the end.
  await A.click('#prWork li:nth-child(1) [data-done]');
  check(await A.until(`return document.querySelectorAll('#prWork li').length===2 && /Klaar \\(1\\)/.test(document.querySelector('#prDone summary')?.textContent)`), 'ticked: in Klaar');
  check(await A.ev(`return /Couplet/.test(document.querySelector('#prDone li').textContent) && document.querySelector('#prDone li .small').textContent.length>3`), 'Klaar shows the item and its date');
  await A.click('#prDone [data-reopen]');
  l = await A.until(`return document.querySelectorAll('#prWork li').length===3 && !document.getElementById('prDone') && 1`) && await list();
  check(l && l[2].startsWith('Wissel|Couplet'), 'reopened: back at the end', l);

  // Delete needs two clicks.
  await A.click('#prWork li:nth-child(2) [data-del]');
  check(await A.ev(`return document.querySelectorAll('#prWork li').length===3`), 'first click only arms delete');
  await A.click('#prWork li:nth-child(2) [data-del]');
  l = await A.until(`return document.querySelectorAll('#prWork li').length===2 && 1`) && await list();
  check(l && !l.some(x => x.startsWith('Ander')), 'deleted', l);

  // Note edit inline.
  await A.click('#prWork li:nth-child(1) [data-note]');
  await A.ev(`const i=document.querySelector('.prnote-in');i.value='bridge: wissel naar F#m';i.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))`);
  l = await A.until(`const n=document.querySelector('#prWork li .prnote');return n&&n.textContent==='bridge: wissel naar F#m'&&1`) && await list();
  check(l && l[0].includes('bridge: wissel naar F#m'), 'note edited', l);

  // Another member of the band sees none of it.
  const B = await newPage(BASE);
  await B.join(INV2, 'Bas');
  const bw = await B.ev(`return (await (await fetch('/api/practice')).json()).work`);
  check(Array.isArray(bw) && bw.length === 0, 'another member: empty work list', bw);
  await B.go('/oefenen');
  check(await B.until(`return document.querySelector('#prLijst .empty') && !document.getElementById('prWork')`), 'another member: empty view');

  // Wisseltrainer: the barre change is the hardest.
  await A.go(`/oefenen?wissel=${song.id}`);
  const first = await A.until(`const l=document.querySelector('#prChanges li');return l&&[...l.querySelectorAll('.prpair b')].map(b=>b.textContent).join('>')`);
  check(first === 'G>Bm', 'wisseltrainer: hardest change of the song first', first);
  check(await A.ev(`return document.querySelector('#prChanges li .lv').textContent==='lastig' && document.querySelectorAll('#prChanges li').length===7`), 'all 7 changes listed with a level');
  await A.click('#prChanges [data-drill="0"]');
  check(await A.until(`return document.querySelectorAll('#prDrill .prbig > svg').length===2`), 'drill: both grips big');
  await A.ev(`const c=document.getElementById('prClick');if(c.checked){c.click()}`);
  await A.click('#prGo');
  await A.ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:' ',bubbles:true}))`);
  await A.ev(`document.getElementById('prTap').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))`);
  check(await A.text('#prCount') === '2', 'space bar and taps count changes', await A.text('#prCount'));
  await sleep(5200);
  await A.click('#prStop');
  check(await A.until(`return !document.getElementById('prRes').hidden && /2/.test(document.getElementById('prRes').textContent)`), 'drill result shown');
  const drills = await A.ev(`return (await (await fetch('/api/practice')).json()).drills`);
  check(drills.length === 1 && drills[0].change === 'G>Bm' && drills[0].count === 2 && drills[0].section === 'Refrein', 'drill score logged per change', drills);
  // Weak: one click puts the change on the list.
  check(await A.until(`return document.querySelector('#prRes [data-addchange]')`), 'weak drill: Op werklijst offered');
  await A.click('#prRes [data-addchange]');
  check(await A.until(`return /op je werklijst/.test(document.getElementById('prRes').textContent)`), 'change put on the list');
  const work = await A.ev(`return (await (await fetch('/api/practice')).json()).work.filter(w=>!w.done)`);
  check(work.some(w => w.section === 'Refrein' && w.note === 'wissel G → Bm'), 'work item for the change', work);
  finish();
} catch (e) {
  finish(e);
}
