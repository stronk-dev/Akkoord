// Browser test of Oefenen: put a song and sections on the personal work list
// from the song view (song bar and section context menu) and from the list
// itself (one search field that opens part, section and note), reorder,
// tick off, reopen and delete; the next gig cue; a readiness ring per
// upcoming gig that counts only my own ticks and ticks a song off; another
// member sees nothing; the Wisseltrainer ranks the hardest change first and a
// weak drill goes onto the list in one click.
// usage: node test/e2e/practice.mjs <baseURL> <invite> <invite for a second member>
import { songAction } from './song-actions.mjs';
import { mkdir } from 'node:fs/promises';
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
  // A later gig with another song: a second, smaller ring.
  const derde = await A.ev(post('/api/songs', { body: 'Title: Derde\n' }));
  const slNy = await A.ev(post('/api/setlists', { name: 'Nieuwjaarsconcert in de grote zaal', items: [{ song: derde.id }] }));
  const gig2 = await A.ev(`const d=new Date();d.setDate(d.getDate()+10);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')`);
  await A.ev(post('/api/planner/events', { day: gig2, part: 'avond', kind: 'optreden', setlist: slNy.id }));
  // Add from the list: type in the one search field, pick, then part, section and note.
  const pickAdd = async (v, q) => {
    await A.type('#prAddQ', q);
    await A.until(`return !!document.querySelector('#prAddRes [data-addpick="${v}"]')`);
    await A.click(`#prAddRes [data-addpick="${v}"]`);
    await A.until(`return !document.querySelector('#prAdd .prAddMore').hidden`);
  };

  // Song menu: put the Refrein on the list with a note.
  await A.go(`/liedjes/${song.id}`);
  await A.until("return !!document.querySelector('#pages .ak-c')");
  await A.ev(`const original=window.fetch;
    const wait=new Promise(resolve=>window.releaseWork=resolve);
    window.fetch=async(...args)=>{
      if(String(args[0]?.url??args[0]).includes('/practice?today=')){
        window.fetch=original;await wait;
      }
      return original(...args)
    }`);
  await songAction(A,'practice');
  check(await A.until(`const b=document.getElementById('prBar');return b&&!b.hidden`), 'werklijst bar opens');
  await A.type('#prBarSec', 'Refrein');
  await A.type('#prBarNote', 'wissel naar Bm');
  check(await A.ev('return prBarAdd.disabled && !prBarNote.disabled'),'wait for the part and current work item before allowing submission');
  await A.ev('window.releaseWork()');
  check(await A.until("return !prBarAdd.disabled && prBarNote.value==='wissel naar Bm'"),'note survives a delayed practice response');
  await A.click('#prBarAdd');
  check(await A.until(`return /Op je werklijst/.test(document.getElementById('prBarMsg').textContent)`), 'added from the song bar', await A.text('#prBarMsg'));

  // The return visit starts on the song. No practice page or cached note first.
  const tile = '#secBar:not([hidden]) .sb-tile:has(.sb-private)';
  const enterChorus = async (p, width) => {
    await p.size(width, width === 390 ? 844 : 900);
    await p.go(`/liedjes/${song.id}`);
    const head = '#pages [data-sec="Refrein"] .ak-sh[data-hr]';
    await p.until(`return !!document.querySelector('${head}')`);
    await p.click(head);
  };
  const secret = 'Eerder ademhalen <rust> & "stil"';
  for (const [width, before, after] of [[390, 'wissel naar Bm', secret], [1440, secret, 'wissel naar Bm']]) {
    await enterChorus(A, width);
    check(await A.until(`const b=document.querySelector('${tile}'), note=${JSON.stringify(before)};
      return b?.dataset.tip===note && b.getAttribute('aria-description')===note && b.querySelector('small')?.textContent===note
        && b.offsetWidth>=44 && b.offsetHeight>=44 && b.getBoundingClientRect().right<=innerWidth+1
        && !document.querySelector('#pages').textContent.includes(note)`), `section panel at ${width}: private note on the work tile only`);
    await A.click(tile);
    check(await A.until(`return document.querySelector('#prBar:not([hidden]) #prBarAdd:not([disabled])')
      && prBarSec.value==='Refrein' && prBarNote.value===${JSON.stringify(before)} && document.activeElement===prBarNote`),
      `one tap opens the existing exercise for editing at ${width}`);
    await A.type('#prBarNote', after);
    await A.click('#prBarAdd');
    check(await A.until(`const w=(await (await fetch('/api/practice')).json()).work;
      return w.length===1 && w[0].note===${JSON.stringify(after)} && !prBarAdd.disabled`),'edited the single existing work item');
    await A.click('#prBar [data-x]');
  }
  await A.size(1280,800);

  // The keyboard, pointer and touch routes use the same section panel.
  async function sectionAction(name, action) {
    await A.ev(`const s=document.querySelector('#pages [data-sec="${name}"] .ak-sh');
      const r=s.getBoundingClientRect();s.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2,clientX:r.x+5,clientY:r.y+5}))`);
    const target=`[...document.querySelectorAll('#secBar:not([hidden]) .sb-tile')].find(b=>b.textContent.trim().startsWith('${action}'))`;
    check(await A.until(`return !!(${target})?.offsetWidth`), `section menu: ${action}`);
    await A.ev(`(${target}).click()`);
  }
  await sectionAction('Couplet','Werklijst');
  check(await A.until(`return document.getElementById('prBarSec').value==='Couplet' && !document.getElementById('prBar').hidden && !document.getElementById('prBarAdd').disabled`), 'bar opens on the section');
  await A.click('#prBarAdd');
  await A.until(`return /Op je werklijst/.test(document.getElementById('prBarMsg').textContent)`);

  const list = () => A.ev(`return [...document.querySelectorAll('#prWork li')].map(l=>[l.querySelector('.prq-a b')?.textContent, l.querySelector('.prsec')?.textContent ?? '', l.querySelector('.prnote')?.textContent ?? '', l.querySelector('.prcue')?.textContent.trim() ?? ''].join('|'))`);
  await A.go('/oefenen');
  let l = await A.until(`return document.querySelectorAll('#prWork li').length===2 && 1`) && await list();
  check(l && l[0] === 'Wissel|Refrein|wissel naar Bm|optreden over 3 dagen' && l[1].startsWith('Wissel|Couplet||'), 'werklijst: both items, note and gig cue', l);
  await A.click('#prWork [data-lesson]');
  check(await A.until(`return !dkNote.hidden&&dkNote.textContent.includes('geen referentietake')&&
    document.querySelector('#dkSrc [data-src=metro]')?.offsetWidth>0&&!document.querySelector('#plAudio')`),
    'without a reference, a visible metronome choice and no automatic recording');
  await A.click('#recNow.np-along [data-a=close]');
  await A.go('/oefenen');
  // Afgevinkt voor: a ring per upcoming gig, only my own ticks; the first beside Oefenronde.
  check(await A.until(`const g=[...document.querySelectorAll('#prReady .prGig')];return g.length===2&&/^Jij: 0 van 1 afgevinkt voor /.test(g[0].querySelector('.prGigT b').textContent)&&/setlijst Kerst/.test(g[0].textContent)&&!!g[0].querySelector('#prStart')&&/^Jij: 0 van 1 afgevinkt voor /.test(g[1].querySelector('.prGigT b').textContent)&&!g[1].querySelector('#prStart')`), 'two gigs, two rings: Jij: 0 van 1 afgevinkt, Oefenronde beside the first',
    await A.ev(`return document.getElementById('prReady')?.innerText`));
  // Use the physical centres of the marks. A programmatic click would miss
  // an overlap between the playhead and the note that shares its date.
  const mark = async sel => {
    const pos = await A.ev(`const b=document.querySelector('#prMaten '+${JSON.stringify(sel)});
      b.scrollIntoView({block:'center',behavior:'instant'});
      const r=b.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
      return {x,y,hit:b.contains(document.elementFromPoint(x,y))}`);
    check(pos.hit, sel + ' is reachable on the staff', pos);
    for(const type of ['mousePressed','mouseReleased']) await A.send('Input.dispatchMouseEvent',
      {type, x:pos.x, y:pos.y, button:'left', clickCount:1});
  };
  check(await A.ev(`return !!document.querySelector('#prMaten .omBeat:first-child path') &&
    !document.querySelector('#prMaten [data-om-log]') &&
    document.querySelector('#prMaten svg[role=img]').getAttribute('aria-label').includes('0 keer afgevinkt')`),
    'rests before the first tick and a summary in words');
  await mark('[data-om-gig]');
  check(await A.until(`const li=document.querySelector('#prReady .prGig.first .prReadyL:not([hidden]) li');return li&&li.dataset.state==='werk'&&/op je werklijst/.test(li.textContent)&&!li.querySelector('[data-tickready]')`), 'the ring opens its songs: Wissel is on my werklijst');
  await A.click('#prReady .prGig:not(.first) [data-ring]');
  await A.click(`#prReady [data-tickready="${derde.id}"]`);
  check(await A.until(`const g=document.querySelectorAll('#prReady .prGig')[1];return g&&/^Jij: 1 van 1 afgevinkt voor /.test(g.querySelector('.prGigT b').textContent)&&g.querySelector('li[data-state=klaar]')`), 'Afvinken on a song: Jij: 1 van 1 afgevinkt, and it is under Afgevinkt on the werklijst',
    await A.ev(`return document.getElementById('prReady')?.innerText`));
  check(await A.ev(`return /Derde/.test(document.querySelector('#prDone')?.textContent)`), 'the tick is a done item of my own');
  check(await A.until(`return /Derde afgevinkt\\. Je vindt het onder Afgevinkt in je lijst/.test(document.getElementById('toast')?.textContent||'')`), 'the ring says where the tick went, not silently',
    await A.ev(`return document.getElementById('toast')?.textContent`));
  check(await A.ev(`return document.querySelectorAll('#prMaten [aria-current=date] svg ellipse').length===1 &&
    document.querySelector('#prMaten svg[role=img]').getAttribute('aria-label').includes('1 dag geoefend, 1 keer afgevinkt')`),
    'the ring tick draws a head on today without a reload');
  await A.ev(`document.getElementById('vPrac').scrollTop=0`);
  for (const w of [390, 1440]) {
    await A.size(w, w > 700 ? 900 : 844); await sleep(250);
    check(await A.ev(`const r=document.querySelector('#prReady .prGig.first .prRingN').getBoundingClientRect(),s=document.getElementById('prStart').getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight&&s.bottom<=innerHeight&&document.documentElement.scrollWidth<=innerWidth+1&&[...document.querySelectorAll('#prReady .prGig')].every(g=>g.scrollWidth<=g.clientWidth+1)`), `ring and Oefenronde above the fold at ${w}`);
    if (process.env.E2E_SHOTS || process.env.SHOT_DIR) await A.shot(`${process.env.E2E_SHOTS || process.env.SHOT_DIR}/oefenen-ring-${w}.png`);
  }
  await A.size(1280, 800);
  await A.ev(`document.querySelectorAll('#prReady button[data-ring][aria-expanded=true]').forEach(b=>b.click())`);
  for (const w of [1440,390]) {
    await A.size(w,w===390?844:900);
    for (const theme of ['light','dark']) {
      await A.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:theme},{name:'prefers-reduced-motion',value:'reduce'}]});
      check(await A.until(`const m=document.querySelector('#prMaten'),r=m.getBoundingClientRect(),weeks=[...m.querySelectorAll('.omWeek')];
        return weeks.length===${w===390?3:5} && weeks.every(w=>w.querySelectorAll('.omBeat').length===7) &&
          m.scrollWidth<=m.clientWidth+1 && r.left>=0 && r.right<=innerWidth+1 && r.top>=0 && r.bottom<=innerHeight &&
          m.querySelectorAll('[aria-current=date] button').length===2 &&
          [...m.querySelectorAll('button')].every(b=>{const t=b.getBoundingClientRect();
            return t.width>=44 && t.height>=44 && t.left>=r.left && t.right<=r.right});`),
        `Oefenmaten fits in ${theme} at ${w}, with a separate target for every action`);
      if (process.env.E2E_SHOTS || process.env.SHOT_DIR) await A.shot(`${process.env.E2E_SHOTS || process.env.SHOT_DIR}/oefenmaten-${w}-${theme}.png`);
    }
  }
  await A.send('Emulation.setEmulatedMedia',{features:[]});
  await mark('[aria-current=date] [data-om-log]');
  check(await A.until(`const d=document.querySelector('#prDone[open]');
    return d && d.querySelector('summary')===document.activeElement && !d.querySelector('[data-om-log]').hidden &&
    d.querySelector('li:not([hidden])').dataset.day===document.querySelector('#prMaten [data-om-log]').dataset.omLog`),
    'the note opens Afgevinkt at the selected date and moves focus there');
  await A.click('#prDone [data-om-log]');
  check(await A.text('#prDone summary')==='Afgevinkt (1)', 'Alle dagen clears the day filter');
  // While the tick is still present, the other member has only rests.
  const B = await newPage(BASE);
  await B.join(INV2, 'Bas');
  await B.go('/oefenen');
  check(await B.until(`return !!document.querySelector('#prMaten [aria-current=date]') &&
    !document.querySelector('#prMaten [data-om-log],#prDone')`), 'a second member sees no trace of the tick');
  await A.send('Page.bringToFront');
  await A.size(1280, 800);
  // Delete that tick again where it lives (under Afgevinkt: two clicks), so the rest starts as before.
  const derdeDone = `#prDone li:has(a[href^="/liedjes/${derde.id}?"]) [data-del]`;
  await A.click(derdeDone); await A.click(derdeDone);
  check(await A.until(`return !document.querySelector('#prDone')&&document.querySelectorAll('#prWork li').length===2`), 'the tick deleted under Afgevinkt',
    JSON.stringify([await A.ev(`return [document.querySelector('#prDone')?.innerHTML.slice(0,400), document.getElementById('toast')?.textContent, localStorage.length && Object.keys(localStorage).filter(k=>/work|practi/i.test(k)).map(k=>k+'='+localStorage[k].slice(0,200))]`), (await import('./cdp.mjs')).errors]).replace(/\n/g, ' '));

  // Move the Couplet up; the order is kept.
  await A.click('#prWork li:nth-child(2) [data-more]');
  await A.click('#prWork li:nth-child(2) [data-move="-1"]');
  await sleep(300);
  await A.go('/oefenen');
  l = await A.until(`return document.querySelectorAll('#prWork li').length===2 && 1`) && await list();
  check(l && l[0].startsWith('Wissel|Couplet') && l[1].startsWith('Wissel|Refrein'), 'reordered and kept', l);

  // Add from the list itself: the other song, whole, with a note.
  check(await A.ev(`return !document.getElementById('prAddSong')&&document.querySelector('#prAdd .prAddMore').hidden&&!!document.getElementById('prAddQ')`), 'adding starts as one search field');
  await pickAdd(String(other.id), 'and');
  await A.type('#prAddNote', 'tempo 100 halen');
  await A.click('#prAddGo');
  l = await A.until(`return document.querySelectorAll('#prWork li').length===3 && 1`) && await list();
  check(l && l[2] === 'Ander||tempo 100 halen|', 'added from the Oefenen view', l);
  for (const w of [1920, 390]) {
    await A.size(w, w > 700 ? 1080 : 844); await sleep(250);
    const g = await A.ev(`const ls=[...document.querySelectorAll('#prWork li')].map(l=>l.getBoundingClientRect()),wr=document.querySelector('.prwrap').getBoundingClientRect(),m=document.querySelector('#vPractice, .prwrap').parentElement.getBoundingClientRect();return {gaps:ls.slice(1).map((r,i)=>r.top-ls[i].bottom),over:Math.max(...[...document.querySelectorAll('#prWork li, #prWork .prbtns button')].map(e=>e.getBoundingClientRect().right))-innerWidth,ctr:Math.abs((wr.left-m.left)-(m.right-wr.right))}`);
    check(g.gaps.every(x => x >= 6) && g.over <= 0 && (w < 700 || g.ctr < 4), `werklijst at ${w}: entries apart (not touching), nothing past the edge${w > 700 ? ', centred' : ''}`, g);
  }
  await A.size(1280, 800);
  if (process.env.SHOT_DIR) for (const [w, h] of [[1920, 1080], [1440, 900], [390, 844]]) { await A.size(w, h); await sleep(300); await A.shot(`${process.env.SHOT_DIR}/oefenen-${w}.png`) } if (process.env.SHOT_DIR) await A.size(1280, 800);

  // Tick off the Couplet: it moves to Afgevinkt with a date; reopen brings it back at the end.
  await A.click('#prWork li:nth-child(1) [data-done]');
  check(await A.until(`return document.querySelectorAll('#prWork li').length===2 && /Afgevinkt \\(1\\)/.test(document.querySelector('#prDone summary')?.textContent)`), 'ticked: in Afgevinkt');
  check(await A.ev(`return /Couplet/.test(document.querySelector('#prDone li').textContent) && document.querySelector('#prDone li .small').textContent.length>3`), 'Afgevinkt shows the item and its date');
  await A.click('#prDone [data-reopen]');
  l = await A.until(`return document.querySelectorAll('#prWork li').length===3 && !document.getElementById('prDone') && 1`) && await list();
  check(l && l[2].startsWith('Wissel|Couplet'), 'reopened: back at the end', l);

  // Delete needs two clicks.
  await A.click('#prWork li:nth-child(2) [data-more]');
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
  const bw = await B.ev(`return (await (await fetch('/api/practice')).json()).work`);
  check(Array.isArray(bw) && bw.length === 0, 'another member: empty work list', bw);
  await enterChorus(B, 390);
  const ownTile = `[...document.querySelectorAll('#secBar .sb-tile')].find(t=>t.textContent.startsWith('Werklijst'))`;
  check(await B.until(`const b=${ownTile}; if (!b || b.hasAttribute('aria-busy')) return;
    if (b.querySelector('.sb-private') || b.dataset.tip.includes('bridge: wissel naar F#m')) return false;
    b.click();return true`), 'a second member sees no private note on the same tile');
  check(await B.until(`return document.querySelector('#prBarAdd:not([disabled])') && prBarSec.value==='Refrein' && !prBarNote.value
    && !document.querySelector('#pages').textContent.includes('bridge: wissel naar F#m')`), 'no other member’s note in the editor or on the shared sheet');
  await B.go('/oefenen');
  check(await B.until(`return document.querySelector('#prLijst .empty') && !document.getElementById('prWork')`), 'another member: empty view');

  // ---- Trainer (docs/PRACTICE.md) ----
  const syms = P => P.ev(`return [...document.querySelectorAll('#prChanges li')].map(l=>[...l.querySelectorAll('.prpair b')].map(b=>b.textContent).join('-'))`);
  // Song → practice: the song menu opens the trainer on this song.
  await A.go(`/liedjes/${song.id}`);
  await A.until("return !!document.querySelector('#pages .ak-c')");
  await songAction(A,'train');
  check(await A.until(`return location.search==='?bron=song:${song.id}' && document.querySelectorAll('#prChanges li').length===6 && 1`), 'song → trainer: 6 wissels (A⇄B and B⇄A are one)', await A.ev(`return [location.href, document.querySelectorAll('#prChanges li').length]`));
  const ws = await syms(A);
  check(ws[0].includes('Bm') && ws.every(x => x.split('-').length === 2), 'wissels: the barre wissel first', ws);
  check(await A.ev(`return document.getElementById('prBron').value`) === `song:${song.id}`, 'trainer: the song is the chosen bron');
  // Drill: the song's tempo (bug: it used to start from a stored 60), then slower by hand.
  await A.click('#prChanges [data-drill="0"]');
  check(await A.until(`return document.querySelector('#prDrill .prnow svg')&&document.querySelector('#prDrill .prnext svg')&&1`), 'drill: current and next grip shown');
  check(await A.text('#prBpm') === '90', 'drill: starts at the song tempo', await A.text('#prBpm'));
  for (let i = 0; i < 5; i++) await A.click('#prDrill [data-b="-4"]');
  await A.ev(`const c=document.getElementById('prClick');if(c.checked){c.click()}`);
  await A.ev(`const s=document.getElementById('prBeats');s.value='1';s.dispatchEvent(new Event('change',{bubbles:true}))`);
  await A.click('#prGo');
  const seen = new Set();
  for (let i = 0; i < 14; i++) { seen.add(await A.ev(`return document.querySelector('#prBig .prnow')?.dataset.sym`)); await sleep(400) }
  check(seen.size === 2, 'drill: the two grips alternate on the beat', [...seen]);
  await A.click('#prStop');
  check(await A.until(`return !document.getElementById('prRes').hidden && /op 70 BPM/.test(document.getElementById('prRes').textContent)`), 'drill done: no score, only the tempo', await A.text('#prRes'));
  let drills = await A.ev(`return (await (await fetch('/api/practice')).json()).drills`);
  const d0 = drills[drills.length - 1];
  check(d0 && d0.bpm === 70 && d0.kind === 'drill' && /^guitar:[x0-9.]+\|guitar:[x0-9.]+$/.test(d0.shapes) && d0.song === song.id, 'drill logged with its shapes and tempo', d0);
  check(await A.until(`return document.querySelector('#prRes [data-addchange]')`), 'drill done: Op werklijst offered');
  await A.click('#prRes [data-addchange]');
  check(await A.until(`return /op je werklijst/.test(document.getElementById('prRes').textContent)`), 'wissel put on the list');
  check(await A.until(`return document.querySelector('#prChanges li .prtempo')?.textContent.includes('70')`), 'list: the remembered tempo shows');

  // The same shapes in another song: the tempo carries over (Tempo: 120 there).
  const two = await A.ev(post('/api/songs', { body: 'Title: Tweede\nTempo: 120\n\n[Brug]\nC       Bm      G       Bm\nla la\n' }));
  await A.go(`/oefenen?bron=song:${two.id}`);
  const key = d0.shapes;
  check(await A.until(`const l=[...document.querySelectorAll('#prChanges li')].find(l=>l.dataset.key===${JSON.stringify(key)});return l&&/70 BPM/.test(l.textContent)`), 'tempo carries over to another song with the same shapes',
    await A.ev(`return [...document.querySelectorAll('#prChanges li')].map(l=>l.dataset.key+' '+l.textContent.replace(/\\s+/g,' ').slice(0,80))`));
  await A.ev(`[...document.querySelectorAll('#prChanges li')].find(l=>l.dataset.key===${JSON.stringify(key)}).querySelector('[data-drill]').click()`);
  check(await A.until(`return document.getElementById('prBpm')?.textContent==='70'`), 'drill there starts at 70, not the song\'s 120', await A.ev(`return document.getElementById('prBpm')?.textContent`));
  await A.click('#prClose');

  // A section from the song's context menu: its reeks.
  await A.go(`/liedjes/${song.id}`);
  await sectionAction('Refrein','Wissels drillen');
  check(await A.until(`return document.querySelectorAll('#prReeksen li').length===1 && document.querySelector('#prReeksen li .small').textContent==='C G D G Bm C' && 1`), 'section menu → its reeks in play order',
    await A.ev(`return [location.search, document.getElementById('prList')?.textContent.slice(0,200)]`));
  // M59: the button back to the whole song carries its name, not only a tip.
  check(await A.ev(`const b=document.querySelector('#prWissel [data-a=whole]');return !!b&&b.getAttribute('aria-label')==='Het hele liedje'`), 'the section chip\'s close button is named for a screen reader',
    await A.ev(`return document.querySelector('#prWissel [data-a=whole]')?.outerHTML.slice(0,200)`));

  // One place to practise a gig (UX §4ap): the setlist's Oefenen opens that gig's part of Oefenen
  // (no Leerlijst: its ring, opened, with its songs), and the trainer is one tap from there.
  await A.go(`/setlijsten/${sl.id}`);
  await A.until(`return document.querySelector('[data-a="train"]')`);
  await A.click('[data-a="train"]');
  check(await A.until(`return location.pathname.endsWith('/oefenen')&&!!document.querySelector('#prReady .prGig.fresh .prReadyL:not([hidden]) [data-train-set="${sl.id}"]')`), 'setlist → Oefenen: the gig\'s ring opened, Grepen oefenen in it',
    await A.ev(`return location.href+' '+(document.getElementById('prReady')?.innerText||'')`));
  await A.click(`#prReady .prGig.fresh [data-train-set="${sl.id}"]`);
  check(await A.until(`return document.getElementById('prBron')?.value==='setlist:${sl.id}'&&!document.getElementById('prWissel').hidden`), 'one tap: the trainer on the gig\'s set');

  // Setlist with a gig transpose of +2 and no gig: the trainer practises it as played that night.
  const sl2 = await A.ev(post('/api/setlists', { name: 'Hoog', items: [{ song: song.id, transpose: 2 }] }));
  await A.go(`/setlijsten/${sl2.id}`);
  await A.until(`return document.querySelector('[data-a="train"]')`);
  await A.click('[data-a="train"]');
  await A.until(`return document.getElementById('prBron')?.value==='setlist:${sl2.id}' && document.querySelectorAll('#prChanges li').length && 1`);
  const up = await syms(A);
  check(up.some(x => x.includes('C#m')) && !up.some(x => /(^|-)Bm(-|$)/.test(x)), 'setlist: chords transposed +2 (Bm → C#m)', up);
  check(/getransponeerd/.test(await A.text('#prBronNote')), 'setlist: says it follows the gig', await A.text('#prBronNote'));
  await A.click('[data-mode="reeks"]');
  check(await A.until(`return [...document.querySelectorAll('#prReeksen li .small')].map(x=>x.textContent).join('|')==='A E F#m D|D A E A C#m D'`), 'setlist reeksen in the gig key',
    await A.ev(`return [...document.querySelectorAll('#prReeksen li .small')].map(x=>x.textContent)`));

  // Bewaar als collectie: a personal snapshot of the setlist's grips.
  await A.click('#prSnap');
  check(await A.until(`return /Bewaard als collectie/.test(document.getElementById('prBronNote').textContent)`), 'snapshot saved');
  const snap = await A.until(`const s=await (await fetch('/api/sheets')).json();return s.find(x=>x.name==='Grepen uit Hoog')`);
  check(snap && snap.personal === true && snap.chords.map(c => c.n).join(' ') === 'A E F#m D C#m', 'snapshot: personal, the gig grips in order of first use', snap);
  check(!(await B.ev(`return (await (await fetch('/api/sheets')).json()).map(s=>s.name)`)).includes('Grepen uit Hoog'), 'snapshot: another member does not see it');
  check(await B.ev(`return (await fetch('/api/sheets/${snap?.id}')).status`) === 404, 'snapshot: another member gets 404');

  // Grepen: the collectie says it is personal; Oefenen opens the trainer on it.
  await A.go('/grepen');
  await A.click('[data-gtab=coll]');
  await A.ev(`const s=document.getElementById('gSets');const o=[...s.options].find(o=>o.textContent.startsWith('Grepen uit Hoog'));s.value=o.value;s.dispatchEvent(new Event('change'))`);
  check(await A.until(`return /Alleen jij/.test(document.getElementById('gOwn').textContent) && /van mij/.test(document.querySelector('#gSets option:checked').textContent)`), 'grepen: personal collectie marked');
  check(await A.ev(`const b=document.querySelector('#gCards .cd .row button svg');return b?b.getBoundingClientRect().height<30:false`), 'grepen: card arrows are icon-sized (bug 13)');
  await A.click('#gTrain');
  await A.until(`return document.getElementById('prBron')?.value.startsWith('coll:') && document.querySelectorAll('#prChanges li').length && 1`);
  // A loop of 5: five neighbour wissels.
  check(await A.ev(`return document.querySelectorAll('#prChanges li').length`) === 5, 'collectie: its loop gives 5 wissels', await syms(A));
  check(await A.until(`return document.getElementById('prSnap').hidden`), 'collectie: no snapshot of a collectie');
  // Reeks drill on the collectie: the steps follow its order.
  await A.click('[data-mode="reeks"]');
  check(await A.until(`return document.querySelectorAll('#prReeksen li').length===1 && document.querySelector('#prReeksen li .small').textContent==='A E F#m D C#m'`), 'collectie: one reeks in its order');
  await A.click('[data-reeks-go="0"]');
  await A.until(`return document.getElementById('prGo')`);
  await A.ev(`const c=document.getElementById('prClick');if(c.checked){c.click()}`);
  for (let i = 0; i < 12; i++) await A.click('#prDrill [data-b="4"]'); // 90+48: faster changes
  // Record every change in the page itself: polling over CDP missed short chords under load.
  await A.ev(`const big=document.getElementById('prBig');window.__order=[];const rec=()=>{const x=big.querySelector('.prnow')?.dataset.sym;if(window.__order.at(-1)!==x)window.__order.push(x)};
    window.__orderMo=new MutationObserver(rec);window.__orderMo.observe(big,{subtree:true,childList:true,attributes:true,characterData:true});rec()`);
  await A.click('#prGo');
  await sleep(6000);
  const order = await A.ev(`window.__orderMo.disconnect();return window.__order.filter(x=>x!==undefined)`);
  const loop = ['A', 'E', 'F#m', 'D', 'C#m'];
  check(order.length >= 3 && order.every((x, k) => k === 0 || loop[(loop.indexOf(order[k - 1]) + 1) % 5] === x), 'reeks drill: the loop in order on the beat', order);
  await A.click('#prStop');
  drills = await A.until(`const d=(await (await fetch('/api/practice')).json()).drills;return d.some(x=>x.kind==='reeks')&&d`);
  const rk = (drills || []).find(x => x.kind === 'reeks');
  check(rk && rk.sheet === snap?.id && rk.shapes.split('>').length === 5 && rk.change === 'A E F#m D C#m', 'reeks drill logged against the collectie', rk);
  // Door elkaar: every change is one of the collectie's wissels.
  await A.click('[data-mode="mix"]');
  await A.until(`return document.getElementById('prMixGo')`);
  await A.click('#prMixGo');
  await A.until(`return document.getElementById('prGo')`);
  await A.ev(`const c=document.getElementById('prClick');if(c.checked){c.click()}`);
  for (let i = 0; i < 12; i++) await A.click('#prDrill [data-b="4"]');
  await A.click('#prGo');
  const walk = [];
  for (let i = 0; i < 30; i++) { const x = await A.ev(`return document.querySelector('#prBig .prnow')?.dataset.sym`); if (walk[walk.length - 1] !== x) walk.push(x); await sleep(200) }
  const nb = (x, y) => Math.abs(loop.indexOf(x) - loop.indexOf(y)) === 1 || Math.abs(loop.indexOf(x) - loop.indexOf(y)) === 4;
  check(walk.length >= 3 && walk.every((x, k) => k === 0 || nb(walk[k - 1], x)), 'door elkaar: only the collectie\'s wissels', walk);
  await A.click('#prStop');
  check(await A.until(`return (await (await fetch('/api/practice')).json()).drills.some(x=>x.kind==='mix')`), 'door elkaar logged');

  // Phone: the drill fits the width (bug 12).
  await A.size(390, 844);
  await A.click('[data-mode="wissels"]');
  await A.click('#prChanges [data-drill="0"]');
  check(await A.until(`const d=document.getElementById('prDrill');return d&&d.scrollWidth<=d.clientWidth+1&&document.documentElement.scrollWidth<=391`), 'phone: drill does not overflow',
    await A.ev(`const d=document.getElementById('prDrill');return [d?.scrollWidth,d?.clientWidth,document.documentElement.scrollWidth]`));
  await A.size(1280, 900);

  // Deel met de band: the other member sees it now.
  await A.go('/grepen');
  await A.click('[data-gtab=coll]');
  await A.ev(`const s=document.getElementById('gSets');const o=[...s.options].find(o=>o.textContent.startsWith('Grepen uit Hoog'));s.value=o.value;s.dispatchEvent(new Event('change'))`);
  await A.until(`return document.getElementById('gUp')`);
  await A.click('#gUp');
  check(await B.until(`return (await (await fetch('/api/sheets')).json()).some(s=>s.name==='Grepen uit Hoog'&&!s.personal)`), 'shared with the band: B sees it');
  check(await A.until(`const l=await (await fetch('/api/sheets')).json();return l.some(s=>s.name==='Grepen uit Hoog'&&s.personal)&&l.some(s=>s.name==='Grepen uit Hoog'&&!s.personal)`), 'shared with the band: a copy, my own stays personal');

  // The collection is the ordered grip sheet. Sequence search remains a
  // separate, explicit action. No song rankings or button to fetch them.
  for (const [width, height] of [[390, 844], [1440, 900]]) {
    await A.size(width, height);
    check(await A.until(`const c=document.querySelector('#gColl');
      const grips=[...c.querySelectorAll('#gCards .cdb')];
      return c.offsetWidth>0 && grips.length===5 && grips.every(g=>g.offsetWidth>0)
        && grips.map(g=>g.getAttribute('aria-label')).join('|')==='Open A|Open E|Open F#m|Open D|Open C#m'`),
      `${width}: the collection shows all five grips in order`);
    check(await A.ev(`const c=document.querySelector('#gColl');
      return !document.querySelector('#gSongs,.prcov') && !/Speelbaar|Bijna|Deels/.test(c.textContent)
        && [...c.querySelectorAll('.gacts button')].map(b=>b.id).join(',')==='gTrain,gFindSequence,gSeed'
        && !c.querySelector('a[href*="/liedjes/"]')`),
      `${width}: no song lists, practice and sequence actions remain`);
  }
  await A.size(1280, 900);

  // Distinct goals on one passage. Practice does not alter a band's assignments.
  await A.ev(`await fetch('/api/planner/roles',{method:'PUT',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({roles:['bas','zang']})})`);
  await A.ev(`await fetch('/api/leerlijsten',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({member:(await(await fetch('/api/me')).json()).id,song:${song.id}})})`);
  await A.go('/oefenen?lijst=1');
  const workItems=()=>A.ev(`return (await(await fetch('/api/practice')).json()).work`);
  const transition=(await workItems()).find(w=>w.change);
  check(transition?.shapes===key,'stored change independent of existing notes',transition);
  await A.click(`#prWork [data-id="${transition.id}"] .prq-a`);
  check(await A.until(`return document.querySelector('#prDrill .prdtitle')?.textContent.includes('${transition.change}')`),'single change returns to the saved grips');
  await A.click('#vPrac [data-tab="lijst"]');
  const add=async part=>{
    await pickAdd(String(song.id),'Wissel');
    await A.until(`return [...document.querySelectorAll('#prAddSec option')].some(o=>o.value==='Refrein')`);
    await A.type('#prAddSec','Refrein');
    await A.type('#prAddPart','role:'+part);
    await A.click('#prAddGo');
    check(await A.until(`return document.querySelector('#prWork .fresh')?.textContent.includes('${part}')`),'added '+part);
  };
  await add('bas');await add('zang');await add('bas');
  const roles=(await workItems()).filter(i=>i.part);
  check(roles.length===2&&roles.every(i=>i.section==='Refrein'),'two distinct goals after adding bass twice',roles);
  await A.type('#prFilter','i:bas');
  check(await A.ev(`return !document.querySelector('#prWork [data-id="${roles[1].id}"]')`),'instrument filter on worklist');
  await A.type('#prFilter','');
  await A.click(`#prWork [data-id="${roles[0].id}"] [data-done]`);
  check(await A.until(`return !!document.querySelector('#prDone [data-id="${roles[0].id}"]')&&!!document.querySelector('#prWork [data-id="${roles[1].id}"]')`),'ticking bass leaves vocals open');
  await pickAdd('c'+snap.id,'Hoog');
  await A.click('#prAddGo');
  check(await A.until(`return document.querySelector('#prWork .fresh')?.textContent.includes('Grepen uit Hoog')`),'personal collection on worklist');
  const dir=process.env.STUDY_SHOTS||process.env.SHOT_DIR;
  if(dir)await mkdir(dir,{recursive:true});
  const inspect=async name=>{
    for(const [w,h] of [[1440,900],[390,844]]){
      await A.size(w,h); await sleep(120);
      check(await A.ev(`return [...document.querySelectorAll('#vPrac .prSession,#prAdd,#prWork li,#prDrill')].filter(e=>e.offsetWidth).every(e=>e.scrollWidth<=e.clientWidth+1&&e.getBoundingClientRect().right<=innerWidth+1)`),name+' fits '+w);
      if(name==='quick-practice')check(await A.ev(`const r=document.getElementById('prPause').getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight`),'session controls stay visible at '+w);
      if(dir)await A.shot(dir+'/'+name+'-'+w+'.png');
    }
  };
  await inspect('work-goals');
  await mark('[aria-current=date] [data-om-start]');
  check(await A.until(`return !!document.querySelector('#prDrill')&&!!document.querySelector('#prSkip')`),'session opens the first goal');
  await inspect('quick-practice');
  await A.click('#prSkip');await A.click('#prPause');
  await A.go('/oefenen?lijst=1');
  await A.click('#prResume');
  check(await A.until(`return document.querySelector('.prSession progress')?.value===2`),'session resumes at same exercise after navigation');
  await A.click('#prPause');await A.click('#prEnd');
  await A.type('#prSource','gig');await A.click('#prStart');
  check(await A.until(`return document.querySelector('#prBron')?.value==='song:${song.id}'&&!!document.querySelector('#prDrill')`),'gig-only session');
  await A.click('#prSkip');
  check(await A.until(`return !document.getElementById('prResume')&&!!document.getElementById('prStart')`),'completing session leaves work unchanged');

  // Drop only the work endpoint, then replay an add with a dependent edit.
  await A.ev(`window.workFetch=window.fetch;window.fetch=(url,...args)=>String(url).endsWith('/practice/work/sync')?Promise.reject(new TypeError('offline')):window.workFetch(url,...args)`);
  await pickAdd(String(other.id),'Ander');
  await A.type('#prAddNote','Offline oefenen');
  await A.click('#prAddGo');
  check(await A.until(`return document.querySelector('#prWork [data-id^="-"]')?.textContent.includes('Offline oefenen')`),'offline addition appears locally');
  await A.click('#prWork [data-id^="-"] [data-done]');
  check(await A.until(`return !!document.querySelector('#prDone [data-id^="-"]')`),'offline completion retained');
  await A.ev(`window.fetch=window.workFetch;window.dispatchEvent(new Event('online'))`);
  check(await A.until(`const items=(await(await fetch('/api/practice')).json()).work.filter(w=>w.note==='Offline oefenen');return items.length===1&&items[0].done>0`),'dependent edits replay in order');
  // A song deleted while its werklijst edit waited offline (O19): that edit is
  // dropped, the member is told once, and the edits behind it still replay.
  const leaving=await A.ev(post('/api/songs',{body:'Title: Verdwijnt\n'}));
  const staying=await A.ev(post('/api/songs',{body:'Title: Blijft\n'}));
  await A.go('/oefenen?lijst=1');
  await A.until(`return !!document.querySelector('#prAddQ')`);
  await A.ev(`window.workFetch=window.fetch;window.fetch=(url,...args)=>String(url).endsWith('/practice/work/sync')?Promise.reject(new TypeError('offline')):window.workFetch(url,...args)`);
  await pickAdd(String(leaving.id),'Verdwijnt');
  await A.type('#prAddNote','Gaat weg');
  await A.click('#prAddGo');
  check(await A.until(`return document.querySelector('#prWork [data-id^="-"]')?.textContent.includes('Gaat weg')`),'offline addition of a song that will leave');
  await pickAdd(String(staying.id),'Blijft');
  await A.type('#prAddNote','Blijft staan');
  await A.click('#prAddGo');
  check(await A.until(`return [...document.querySelectorAll('#prWork [data-id^="-"]')].some(e=>e.textContent.includes('Blijft staan'))`),'a second offline addition queued behind it');
  check(await A.ev(`const r=await window.workFetch('/api/songs/${leaving.id}',{method:'DELETE',headers:{'X-Akkoord':'1'}});return r.ok`),'the song leaves the band meanwhile');
  await A.ev(`document.activeElement?.blur();window.fetch=window.workFetch;window.dispatchEvent(new Event('online'))`);
  check(await A.until(`return /staat niet meer in de band/.test(document.getElementById('toast')?.textContent||'')`),'the member is told the song left the band',
    await A.ev(`return document.getElementById('toast')?.textContent`));
  check(await A.until(`const w=(await(await fetch('/api/practice')).json()).work;return w.some(x=>x.note==='Blijft staan'&&x.song===${staying.id})&&!w.some(x=>x.note==='Gaat weg')`),'the edit behind the dropped one still replays');
  check(await A.until(`return !Object.keys(localStorage).some(k=>k.startsWith('akkoord.work.'))&&!document.querySelector('#prWork [data-id^="-"]')&&!document.querySelector('#prRetry')`),'the queue is empty: nothing retries on the next page',
    await A.ev(`return Object.keys(localStorage).filter(k=>k.startsWith('akkoord.work.')).map(k=>k+'='+localStorage[k].slice(0,300))`));
  // One list (UX §4ap): the assignment is the band's group of the same list, its tick its own row.
  await A.go('/oefenen?lijst=1');
  check(await A.until(`const w=(await(await fetch('/api/practice')).json()).work.find(w=>w.learn&&w.song===${song.id});return !!w&&!w.done&&!!document.querySelector('#prLearnG li[data-id="'+w.id+'"]')`),'part practice does not complete the learning assignment');
  await A.go('/liedjes/'+song.id);
  await A.click('#sFacts #sRoles');
  await A.until(`return !!document.querySelector('#ownPart[open] [data-own=lineup]')`); await A.click('#ownPart[open] [data-own=lineup]'); // the chip opens Jouw partij (G25 B9); the whole Bezetting is one tap on
  await A.until(`return !!document.querySelector('.songRoles[open] [data-role="practice"],.songRoles[open] [data-role="more"]')`);
  if(!await A.ev(`return !!document.querySelector('.songRoles[open] [data-role="practice"]')`))
    await A.click('.songRoles[open] [data-role="more"]');
  check(await A.until(`return !!document.querySelector('.songRoles[open] [data-role="practice"]')`),'song part has practice action');
  await A.click('.songRoles[open] [data-role="practice"]');
  check(await A.until(`return !!document.querySelector('#toast.act button')`),'Bezetting offers a route to private practice');
  await A.click('#toast.act button');
  check(await A.until(`return !!document.querySelector('#prWork .prq-a')&&(await(await fetch('/api/practice')).json()).work.some(w=>w.part&&!w.section&&!w.done)`),'Bezetting to Werklijst retains the selected part');
  // A set linked twice. The row, arrangement, assigned part and tempo must
  // survive the trip to the sheet and back, even beyond the date's preview.
  const rehearsalSong=await A.ev(post('/api/songs',{body:'Title: Nachtbus\n\n[Couplet]\nC G\n'}));
  const sid=rehearsalSong.id;
  const acoustic=await A.ev(post('/api/songs/'+sid+'/versions',{name:'Akoestische uitvoering met een lange naam',base:rehearsalSong.rev}));
  check(acoustic.id>0,'created pinned practice version',acoustic);
  const items=Array.from({length:100},(_,i)=>i===30||i===98 ? {song:sid,version:acoustic.id,bpm:i===30?95:121}:{song:sid,bpm:103});
  const concert=await A.ev(post('/api/setlists',{name:'Twee avonden',items}));
  const rehearsal=await A.ev(post('/api/planner/events',{day:'2031-02-13',part:'avond',kind:'repetitie',setlist:concert.id}));
  const show=await A.ev(post('/api/planner/events',{day:'2031-02-15',part:'avond',kind:'optreden',setlist:concert.id}));
  const who=await A.ev("return (await(await fetch('/api/me')).json()).id");
  const otherPlayer=await B.ev("return (await(await fetch('/api/me')).json()).id");
  const put=async(path,body)=>A.ev(`const r=await fetch(${JSON.stringify(path)},{method:'PUT',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:${JSON.stringify(JSON.stringify(body))}});return {ok:r.ok,data:await r.json()}`);
  const chart=await A.ev(`return (await fetch('/api/songs/${acoustic.id}')).json()`);
  check((await put('/api/songs/'+acoustic.id,{base:chart.rev,body:'Title: Nachtbus\nTempo: 107\n\n[Couplet]\nDm Am\n'})).ok,'give the pinned arrangement its own chords');
  check((await put('/api/planner/roles',{roles:['bas'],usual:['bas']})).ok,'fixed bass for the ordinary set');
  const roleUrl=`/api/songroles/${sid}?version=${acoustic.id}&set=${concert.id}&event=${rehearsal.id}`;
  const roster=await A.ev(`return (await fetch('${roleUrl}')).json()`);
  const bass=roster.parts.find(p=>p.instrument==='bas');
  const before=JSON.stringify(await workItems());
  const offer=await put(roleUrl,{key:bass.key,base:roster.base,part:{...bass,players:[{id:who},{id:otherPlayer,offer:true}]}});
  check(offer.ok,'a volunteer with no personal practice item',offer);
  const route=`/oefenen?voor=setlist:${concert.id}&event=${rehearsal.id}`;
  await B.go(route);
  check(await B.until(`return !!document.querySelector('#prDateAll')&&!document.querySelector('#prDate li')&&!document.querySelector('#prWork')`),'volunteering does not grant an assignment');
  await B.click('#prDateAll');
  check(await B.until(`return document.querySelectorAll('#prDate li').length===100&&!document.querySelector('#prWork')`),'whole set remains available without claiming parts or creating tasks');
  const sub=await put(roleUrl,{key:bass.key,base:offer.data.base,part:{...bass,players:[{id:otherPlayer},{id:who,offer:true}]}});
  check(sub.ok,'substitute confirmed for rehearsal only',sub);
  const voice='Tweede stem in de laatste twee refreinen';
  const assigned=await put(roleUrl,{key:'',base:sub.data.base,part:{label:voice,instrument:'zang',state:'assigned',players:[{id:who},{id:otherPlayer}]}});
  check(assigned.ok,'two confirmed singers',assigned);
  for(const [w,h] of [[390,844],[1440,900]]){
    await A.size(w,h);
    await A.go('/afspraak/'+rehearsal.id);
    const link='#vAfspraak [data-b=set] a[href*="/oefenen?"]';
    check(await A.until(`return document.querySelector('${link}')?.offsetWidth>0`),'practice on this rehearsal '+w);
    await A.click(link);
    check(await A.until(`return document.querySelectorAll('#prDate[data-event="${rehearsal.id}"] li').length===100 && prFilter.value==='mine' && !!document.querySelector('#prWork .prq-a')`),'ordered rehearsal above private list '+w);
    const row='#prDate a[data-pr-position="99"]';
    check(await A.ev(`const a=document.querySelector('${row}'),q=new URL(a.href).searchParams;
      return a.textContent.includes('Akoestische')&&a.textContent.includes('${voice}')&&
        q.get('settempo')==='121'&&q.get('oefenmix')==='no-vocals'&&q.get('versie')==='${acoustic.id}'&&
        document.querySelector('[data-pr-position="31"]').href.includes('settempo=95')&&
        [...prDate.querySelectorAll('li')].every(e=>e.scrollWidth<=e.clientWidth+1)&&prDate.getBoundingClientRect().right<=innerWidth+1`),'version, mix, two tempos and long labels fit '+w);
    await A.type('#prFilter','i:bas');
    check(await A.ev(`return prDate.querySelectorAll('li').length===98&&!document.querySelector('${row}')`),'offering bass adds no assignment '+w);
    await A.type('#prFilter','i:zang');
    check(await A.ev(`return [...prDate.querySelectorAll('li')].map(e=>e.value).join(',')==='31,99'`),'vocals preserve both set numbers '+w);
    if(process.env.E2E_SHOTS)await A.shot(process.env.E2E_SHOTS+'/practice-event-'+w+'.png');
    await A.click(row);
    check(await A.until(`return vSongs.classList.contains('active')&&new URLSearchParams(location.search).get('versie')==='${acoustic.id}'&&sMineParts.textContent.includes('${voice}')`),'opened the actual arrangement and its event assignment '+w);
    await A.ev('history.back()');
    check(await A.until(`return vPrac.classList.contains('active')&&prFilter.value==='i:zang'&&document.activeElement.matches('${row}')`),'back restores filter and position '+w);
    // One set per gig (M18): the show links its own copy of the rehearsal's set.
    await A.go('/setlijsten/'+show.setlist+'?event='+show.id);
    check(await A.until(`return !!document.querySelector('[data-a="train"]')`),'set action available '+w);
    await A.click('[data-a="train"]');
    check(await A.until(`return prDate.dataset.event==='${show.id}'&&document.querySelector('${row}')?.href.includes('oefenmix=no-bass')&&!prDate.textContent.includes('${voice}')`),'other date retains fixed bass '+w);
    await A.click('#prDate [data-train-set]');
    check(await A.until(`return !prWissel.hidden&&prBron.value==='setlist:${show.setlist}'`),'explicit trainer available '+w);
    await A.click('#prWissel [data-mode="wissels"]');
    check(await A.until(`const pairs=[...document.querySelectorAll('#prChanges .prpair')].map(p=>[...p.querySelectorAll('b')].map(b=>b.textContent).sort().join('-'));
      return pairs.includes('C-G')&&pairs.includes('Am-Dm')`),'the same song contributes both the regular and pinned chord changes '+w);
    await A.click('#prWissel [data-mode="reeks"]');
    check(await A.until(`const rows=[...document.querySelectorAll('#prReeksen li')];
      return rows.length===2 && rows[0].querySelector('.small').textContent==='C G' &&
        rows[1].textContent.includes('Akoestische') && rows[1].querySelector('.small').textContent==='Dm Am'`),
      'same-name verses stay distinct by version '+w);
    await A.click('#prReeksen [data-reeks-go="1"]');
    check(await A.until(`return document.querySelector('#prBpm')?.textContent==='107' &&
      document.querySelector('#prBig .prnow')?.dataset.sym==='Dm'`),'the drill starts on the pinned chart and its own tempo '+w);
    await A.click('#prClose');
    await A.click('#prWissel .prbron a');
    check(await A.until(`const a=document.querySelector('#lItems a.t');
      return vSets.classList.contains('active') && new URLSearchParams(location.search).get('event')==='${show.id}' &&
        a && new URL(a.href).searchParams.get('event')==='${show.id}'`),
      'the trainer returns to the selected date of the repeated set '+w);
  }
  check(JSON.stringify(await workItems())===before,'date, role and trainer visits leave all private work intact');
  await A.go('/afspraak/'+rehearsal.id);
  check(await A.until(`return !!document.querySelector('#vAfspraak [data-b=set] a[href*="/oefenen?"]')`),'return to rehearsal for failed lookup');
  await A.ev(`window.scopeFetch=window.fetch;window.fetch=(url,...args)=>String(url).includes('/api/songroles?set=')?Promise.resolve(new Response('{}',{status:503})):window.scopeFetch(url,...args)`);
  await A.click('#vAfspraak [data-b=set] a[href*="/oefenen?"]');
  check(await A.until(`return !!document.querySelector('#prDateRetry')&&!document.querySelector('#prDateAll')`),'missing lookup offers retry instead of empty assignments');
  await A.ev('window.fetch=window.scopeFetch');
  await A.click('#prDateRetry');
  check(await A.until(`return prDate.dataset.event==='${rehearsal.id}'`),'retry restores the correct date');
  await A.ev(`await fetch('/api/setlists/${concert.id}',{method:'DELETE',headers:{'X-Akkoord':'1'}})`);
  await A.go(route);
  check(await A.until(`return prDate.textContent.includes('niet meer beschikbaar')&&!document.querySelector('#prDate li')&&prWissel.hidden`),'removed set never falls back to another gig or trainer');
  finish();
} catch (e) {
  finish(e);
}
