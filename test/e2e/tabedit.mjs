import { localizedTab } from './tab-locale.mjs';
import { bassToolbar, newTab, partChoice } from './editor-ui.mjs';
// Browser test of the tab editor (P32): a tap on a staff in the song editor
// offers Tab bewerken; the grid keeps notes in their measure, writes the
// aligned staff back as one edit that saves like typing, and leaves a staff
// untouched when nothing was edited. Tab invoegen adds a new staff. At 390 the
// grid fits without sideways scrolling and has a number pad; at 1440 arrow
// keys, digits and Tab work. Fictional riffs only.
// usage: node test/e2e/tabedit.mjs <baseURL> <invite>
import { page, check, finish, sleep } from './cdp.mjs';
const [base, invite] = process.argv.slice(2);

// Hand-typed on purpose: uneven spacing that a save without edits must keep.
const RIFF = ['e|-------------|', 'B|-------------|', 'G|-------------|', 'D|--7----7--7--|', 'A|--5--x-5--5--|', 'E|-------------|'];
const SONG = 'Title: Kaderiff\nKey: D\nTime: 4/4\n\n[Riff]\n' + RIFF.join('\n') + '\n';
const p = await page(base);
const shots = process.env.E2E_SHOTS;
const shot = async n => { if (shots) await p.shot(shots + '/tabedit-' + n + '.png') };
const src = () => p.ev(`return document.getElementById('src').value`);

// Tap the text editor on a row (as a finger or mouse would): its click handler finds the line.
const tapRow = row => p.ev(`const ta=document.getElementById('src'), cs=getComputedStyle(ta), r=ta.getBoundingClientRect();
  const lh=parseFloat(cs.lineHeight), y=r.top+parseFloat(cs.paddingTop)+(${row}+.5)*lh-ta.scrollTop, x=r.left+parseFloat(cs.paddingLeft)+30;
  ta.focus(); const at=ta.value.split('\\n').slice(0,${row}).join('\\n').length+3; ta.setSelectionRange(at,at);
  ta.dispatchEvent(new MouseEvent('click',{bubbles:true,clientX:x,clientY:y}))`);
async function openGrid(row) {
  const lines = (await src()).split('\n');
  const r = row ?? lines.findIndex(l => l.startsWith('D|'));
  // Scroll the row into view first so the tap lands on it.
  await p.ev(`const ta=document.getElementById('src');ta.scrollTop=Math.max(0,${r}*parseFloat(getComputedStyle(ta).lineHeight)-40)`);
  await tapRow(r);
  return p.until(`return !!document.querySelector('#tabEdit[open] .tgx')`, 3000);
}
const cell = (m, s, i) => `#tabEdit .tgx[data-m="${m}"][data-s="${s}"][data-i="${i}"]`;
const pad = k => p.click(`#tabEdit .tgpad [data-k="${k}"]`);

async function visibleStrings(n,w,mode) {
  await sleep(220);
  const card=await p.ev(`const root=document.querySelector('#tabEdit[open]'), area=root.querySelector('.tgw'),
    box=area.getBoundingClientRect(), bottom=Math.min(box.bottom,root.querySelector('.tgpad').getBoundingClientRect().top,innerHeight);
    const rows=[...root.querySelectorAll('.tgx[data-m="0"][data-i="0"]')];
    return {visible:rows.filter(e=>{const r=e.getBoundingClientRect();
      return r.height && r.top>=box.top-1 && r.bottom<=bottom+1 && e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}).length,
      scroll:area.scrollTop, close:[...root.querySelectorAll('.ovBack,.ovClose,[data-a=cancel]')].filter(e=>e.offsetWidth).length}`);
  check(card.visible===n && !card.scroll,mode+' shows all '+n+' strings above the keypad without scrolling at '+w,card);
  check(card.close===1,mode+' has one close button at '+w,card);
  await shot(mode+'-'+n+'-'+w);
}

try {
  await p.join(invite, 'Mila');
  await p.ev("localStorage.setItem('akkoord.songs.view',JSON.stringify({sheet:'screen',edit:true,prev:true}))");
  const make = () => p.ev(`const r=await fetch('/api/songs',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:${JSON.stringify(JSON.stringify({ body: SONG }))}});return (await r.json()).id`);
  let id;
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    id = await make();
    await p.size(w, h); await sleep(250);
    await p.go('/liedjes/' + id);
    await p.until(`return !!document.getElementById('src')`);
    await p.ev(`document.getElementById('vSongs').dataset.edit==='1' || document.getElementById('pEdit').click()`);
    await p.ev(`document.querySelector('.ptabs [data-tab=text]')?.click()`);
    await p.until(`return document.getElementById('src').offsetWidth>0`, 4000);
    const before = await src();

    // Opening and closing without an edit leaves the hand-typed staff alone.
    check(await openGrid(), 'the grid opens over the staff at ' + w);
    await visibleStrings(6,w,'edit');
    const grid = await p.ev(`const d=document.getElementById('tabEdit');
      return {strings:d.querySelectorAll('.tgm[data-m="0"] .tgn').length, slots:d.querySelectorAll('.tgx[data-m="0"][data-s="0"]').length,
        notes:[...d.querySelectorAll('.tgx[data-s="3"] span')].map(s=>s.textContent).join(' '), title:d.querySelector('h2').textContent}`);
    check(grid.strings === 6 && grid.slots === 8 && grid.notes === '7 7 7' && grid.title.includes('Tab bewerken'), 'six strings, eight slots of 4/4 in eighths, the notes read in order at ' + w, grid);
    await p.click('#tabEdit [data-a=ok]');
    await sleep(200);
    check(await src() === before, 'Klaar without an edit keeps the staff exactly as typed at ' + w);

    // Edit: a two-digit fret, a copied measure, a chord, a shift, undo.
    await openGrid();
    if (w > 700) {
      // Keyboard: focus a cell, arrows, digits, Tab to the next slot.
      await p.click(cell(0, 0, 0));
      await p.ev(`const c=document.activeElement;for(const k of ['ArrowRight','ArrowRight','1','2','Tab','0'])document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:k,bubbles:true}))`);
    } else {
      await p.click(cell(0, 0, 2)); await pad('1'); await pad('2');
      await p.click(cell(0, 0, 3)); await pad('0');
    }
    check(await p.ev(`return document.querySelector('${cell(0, 0, 2)}').textContent==='12' && document.querySelector('${cell(0, 0, 3)}').textContent==='0'`), 'a two-digit fret and the next slot typed at ' + w);
    // Shift the open string a slot right, then undo it.
    await p.click(cell(0, 0, 3)); await p.click('#tabEdit [data-a=right]');
    check(await p.ev(`return document.querySelector('${cell(0, 0, 4)}').textContent==='0' && !document.querySelector('${cell(0, 0, 3)}').textContent`), 'a note shifts one slot right at ' + w);
    await p.click('#tabEdit [data-a=undo]');
    check(await p.ev(`return document.querySelector('${cell(0, 0, 3)}').textContent==='0'`), 'undo puts it back at ' + w);
    await p.ev(`const i=document.querySelector('#tabEdit [data-chord="0"]');i.value='D5';i.dispatchEvent(new Event('change',{bubbles:true}))`);
    await p.click('#tabEdit [data-a=menu][data-m="0"]');
    await p.click('#tabEdit [data-a=copy][data-m="0"]');
    check(await p.ev(`return document.querySelectorAll('#tabEdit .tgm').length===2 && document.querySelector('#tabEdit [data-chord="1"]').value==='D5'`), 'a measure is copied with its chord at ' + w);
    const fit = await p.ev(`const d=document.getElementById('tabEdit');
      return {dialog:d.scrollWidth<=d.clientWidth+1, measures:[...d.querySelectorAll('.tgg')].every(g=>g.scrollWidth<=g.clientWidth+1),
        pad:d.querySelector('.tgpad').getBoundingClientRect().width>0, hint:d.querySelector('.tgm .tgh').textContent}`);
    check(fit.dialog && fit.measures && fit.pad, 'the grid fits without sideways scrolling, with a number pad, at ' + w, fit);
    await shot('grid-' + w);
    await p.click('#tabEdit [data-a=ok]');
    const after = await p.until(`const v=document.getElementById('src').value;return v.includes('12')&&v`, 3000);
    const staff = (after || '').split('\n').filter(l => /^[eBGDAE]\|/.test(l));
    const chordLine = (after || '').split('\n').find(l => /^\s+D5\s+D5\s*$/.test(l));
    check(staff.length === 6 && staff.every(l => l.length === staff[0].length) && staff.every(l => l.split('|').length === staff[0].split('|').length)
      && staff.every(l => [...l].every((c, i) => (c === '|') === (staff[0][i] === '|'))), 'the staff is written back aligned, bars in one column, at ' + w, staff);
    check(!!chordLine, 'the chord line follows its measures at ' + w, after);
    check(await p.until(`return (await (await fetch('/api/songs/${id}')).json()).body.includes('12')`, 8000), 'the edit saves like typing at ' + w);
    await shot('sheet-' + w);

  }

  const long=RIFF.map(row=>row.slice(0,2)+row.slice(2).repeat(5)).join('\n');
  await p.ev(`const ta=document.getElementById('src');ta.value=${JSON.stringify('Title: Nachttrein\n\n[Riff]\n'+long+'\n')};ta.dispatchEvent(new Event('input',{bubbles:true}))`);
  check(await p.until(`const rows=[...srcHl.querySelectorAll('.h-t')];
    return rows.length===6 && rows.every(row=>row.getClientRects().length===1) && src.scrollWidth>src.clientWidth`,1500),
    'long tabs keep one source line per string in the phone editor');
  await shot('long-riff-390');
  await p.ev(`src.focus();src.setSelectionRange(src.value.length,src.value.length)`);
  await newTab(p);
  await visibleStrings(6,390,'insert');
  await p.ev(`tgPart.value='Bas';tgPart.dispatchEvent(new Event('change',{bubbles:true}))`);
  await visibleStrings(4,390,'insert');
  await p.click('#tabEdit [data-a=cancel]');

  // Tab invoegen: a new staff with the song's strings.
  await p.size(1440, 900); await sleep(200);
  await p.go('/liedjes/' + id);
  await p.ev(`document.getElementById('vSongs').dataset.edit==='1' || document.getElementById('pEdit').click()`);
  await p.ev(`document.querySelector('.ptabs [data-tab=text]')?.click()`);
  await p.until(`return document.getElementById('src').offsetWidth>0`, 4000);
  await p.ev(`const ta=document.getElementById('src');ta.focus();ta.setSelectionRange(ta.value.length,ta.value.length)`);
  await newTab(p);
  check(await p.until(`return document.querySelector('#tabEdit[open] h2')?.textContent.includes('Tab invoegen')`, 3000), 'Tab invoegen opens an empty grid');
  await p.click(cell(1, 5, 0)); await pad('3');
  await p.click('#tabEdit [data-a=ok]');
  const added = await p.until(`const v=document.getElementById('src').value.split('\\n');return v.filter(l=>/^E\\|/.test(l)).length===2&&v`, 3000);
  check(!!added && added.some(l => /^E\|-{17}\|-3-{15}\|$/.test(l)), 'a new staff with two measures and the typed note', added);
  // The same band document holds both parts. A folded line is presentation
  // only: editing, copying and saving must all see the original source.
  const request = (method,path,data) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:'${method}',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:${data?JSON.stringify(JSON.stringify(data)):'undefined'}});
    if(!r.ok)throw new Error(r.status+' '+await r.text());return await r.json()`);
  const laneText = ['Title: Dijklicht','','[Refrein]','C','Lichten aan','','Bas: kort','G|--------|','D|--------|','A|-3------|','E|--------|','Drums:','HH|x-x-x-x-|','SD|--o---o-|','BD|o---o---|'].join('\n');
  const laneId = (await request('POST','/api/songs',{body:laneText})).id;
  const path = '/api/songs/'+laneId, roles = '/api/songroles/'+laneId;
  const me = await request('GET','/api/me'), lineup = await request('GET',roles);
  await request('PUT',roles,{key:'',base:lineup.base,part:{label:'Bas',instrument:'bas',cue:'',players:[{id:me.id}],state:'assigned'}});
  await p.go('/liedjes/'+laneId);
  await p.until(`return document.getElementById('src')?.value.includes('Dijklicht')`);
  await p.ev(`document.getElementById('vSongs').dataset.edit==='1' || document.getElementById('pEdit').click()`);
  check(await p.until(`const hl=document.getElementById('srcHl').textContent;return hl.includes('A|-3------|')&&hl.includes('▸ Drums ·')&&document.querySelector('#pages [data-showparts]')?.textContent.includes('Drums')`,5000),
    'the assigned part is open and other parts are folded in the editor and on the sheet');
  check(await src()===laneText,'folding leaves the full song intact');
  check(await p.ev(`const ta=document.getElementById('src'), data=new DataTransfer();
    ta.select();ta.dispatchEvent(new ClipboardEvent('copy',{cancelable:true,clipboardData:data}));ta.setSelectionRange(0,0);
    return data.getData('text/plain')===ta.value`),'copy expands every folded part');
  await shot('parts');
  await bassToolbar(p,check,shot);
  await p.click('#pages [data-showparts]');
  check(await p.until(`return !document.querySelector('#pages [data-showparts]')&&[...document.querySelectorAll('#pages .ak-lb')].some(l=>l.textContent.includes('Drums'))`),
    'one tap reveals the other parts in this section');
  await partChoice(p,'Alles open');
  check(await p.ev(`return document.getElementById('srcHl').textContent.includes('HH|x-x-x-x-|')`)&&await src()===laneText,'expanding all parts keeps every source row');
  await partChoice(p,'Alles ingeklapt');
  check(await p.ev(`return document.getElementById('srcHl').textContent.includes('▸ Bas ·')`),'all folded includes the assigned part');
  await p.click('.edPartActions [data-staff="6"]');
  check(await p.until(`return !!document.querySelector('#tabEdit .tgx')`),'Bewerken opens the folded staff directly');
  await p.click('#tabEdit [data-a=cancel]');
  await partChoice(p,'Mijn partij open, rest ingeklapt');
  await newTab(p);
  check(await p.until(`return document.querySelector('#tgPart')?.selectedOptions[0].textContent==='Bas (jij)'&&document.querySelectorAll('.tgm[data-m="0"] .tgn').length===4`),
    'Voor starts at the assigned part with four strings');
  await p.ev(`const part=document.getElementById('tgPart');part.value='Drums';part.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await p.ev(`return [...document.querySelectorAll('.tgm[data-m="0"] .tgn')].map(e=>e.textContent).join(',')==='HH,SD,BD' && !!document.querySelector('.tgpad [data-k="o"]')`),
    'an empty grid adopts the drum rows and hit keys');
  await shot('drums');
  await p.click('#tabEdit [data-a=cancel]');

  // Change the server version while the local editor is dirty, before
  // autosave. The normal stale-revision response must drive both decisions.
  const write = body => p.ev(`const ta=document.getElementById('src');ta.value=${JSON.stringify(body)};ta.dispatchEvent(new Event('input',{bubbles:true}))`);
  const saved = body => p.until(`return (await (await fetch('${path}')).json()).body===${JSON.stringify(body)}`,8000);
  let current = await request('GET',path);
  await write(current.body.replace('A|-3','A|-5'));
  const other = current.body.replace('Lichten aan','Lampen aan');
  await request('PUT',path,{base:current.rev,body:other});
  check(await saved(other.replace('A|-3','A|-5')),'a concurrent change to the shared text survives the bass edit');
  current = await request('GET',path);
  await write(current.body.replace('A|-5','A|-7'));
  const rival = current.body.replace('A|-5','A|-9').replace('Lampen aan','Lampen uit');
  await request('PUT',path,{base:current.rev,body:rival});
  check(await p.until(`return !document.getElementById('conflict').hidden&&document.getElementById('conflictT').textContent.includes('Bas · Refrein')`,8000),
    'the same part edited twice asks which bass line to keep');
  await p.click('#cMine');
  check(await saved(rival.replace('A|-9','A|-7')),'choosing my bass line also preserves their other changes');

  // A part lane ends at its last notation line: a chord line and lyric
  // written right after it, without a blank line, stay sung lines for
  // everyone, also for a player of another part (DESIGN §4).
  const riverText = ['Title: Rivierlied','','[Couplet 1]','C            G','Ik loop langs de rivier','Bas:','G|-----|-----|','D|-----|-----|','A|-3---|-----|','E|-----|-3---|','D            G','En tel de bruggen een voor een'].join('\n');
  const riverId = (await request('POST','/api/songs',{body:riverText})).id, riverRoles = '/api/songroles/'+riverId;
  const riverLineup = await request('GET',riverRoles);
  await request('PUT',riverRoles,{key:'',base:riverLineup.base,part:{label:'Gitaar',instrument:'gitaar',cue:'',players:[{id:me.id}],state:'assigned'}});
  await p.go('/liedjes/'+riverId);
  await p.until(`return document.getElementById('src')?.value.includes('Rivierlied')`);
  await p.ev(`document.getElementById('vSongs').dataset.edit==='1' || document.getElementById('pEdit').click()`);
  check(await p.until(`const ly=[...document.querySelectorAll('#pages .ak-ly')].map(e=>e.textContent);
    return ly.some(t=>t.includes('En tel de bruggen'))&&ly.some(t=>t.includes('Ik loop langs'))&&
      ![...document.querySelectorAll('#pages .ak-nt')].some(e=>e.textContent.includes('bruggen'))&&
      document.querySelector('#pages [data-showparts]')?.textContent.includes('Bas')`,5000),
    'a lyric right after a hidden part stays a sung line on the sheet', await p.ev(`return document.getElementById('pages').innerText.slice(0,400)`));
  check(await p.until(`const hl=document.getElementById('srcHl').textContent;return hl.includes('▸ Bas')&&hl.includes('En tel de bruggen een voor een')&&hl.includes('D            G')`,5000)&&await src()===riverText,
    'the editor folds only the staff, never the chord line and lyric after it');
  // The reader can choose a part without joining a song's line-up. The
  // account remembers the choice, while opening the other parts on stage
  // stays local to the performance.
  const reader = (await request('POST','/api/songs',{body:laneText.replace('Dijklicht','Avondlicht')})).id;
  await p.go('/liedjes/'+reader);
  check(await p.until(`return !!document.querySelector('#pPart:not([hidden]) button[value="drums"]')`),
    'a musician with no assigned part or instrument can pick drums on the sheet');
  await p.click('#pPart button[value="drums"]');
  const drumsOnly = `return document.querySelector('#pages .ak-part')?.textContent.includes('Drums') &&
      document.querySelector('#pages [data-showparts]')?.textContent.includes('Bas') &&
      !document.querySelector('#pPart:not([hidden])')`;
  check(await p.until(drumsOnly), 'the sheet shows drums and offers the hidden bass');
  await p.size(390,844);
  await p.go('/liedjes/'+reader);
  check(await p.until(drumsOnly), 'the account keeps the chosen part across visits');
  await p.click('#sStage');
  check(await p.until(`return document.querySelector('#stage:not([hidden]) .ak-part')?.textContent.includes('Drums') &&
    document.querySelectorAll('#stage .ak-st').length===3 && !document.querySelector('#stage [data-showparts]')`),
    'on a phone the drummer reads the three drum rows with no chip on stage');
  await p.click('#stageMore');
  await p.click('#stageParts');
  check(await p.until(`return document.querySelectorAll('#stage .ak-st').length===7 &&
    document.querySelector('#stage .ak-part b svg') && !document.querySelector('#stage [data-showparts]')`),
    'Andere partijen tonen in the stage bar reveals the whole arrangement');
  await p.click('#stageX');
  check(await p.until(drumsOnly), 'closing the performance keeps the sheet choice');
  await localizedTab(p,'nl',check,(_,name)=>shot(name));
  finish();
} catch (e) { finish(e) }
