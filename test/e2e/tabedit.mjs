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
  const pop = await p.until(`return !!document.querySelector('.pop [data-a=tabEdit]')`, 3000);
  check(pop, 'a tap on a staff line offers Tab bewerken');
  await p.click('.pop [data-a=tabEdit]');
  return p.until(`return !!document.querySelector('#tabEdit[open] .tgx')`, 3000);
}
const cell = (m, s, i) => `#tabEdit .tgx[data-m="${m}"][data-s="${s}"][data-i="${i}"]`;
const pad = k => p.click(`#tabEdit .tgpad [data-k="${k}"]`);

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

  // Tab invoegen: a new staff with the song's strings.
  await p.size(1440, 900); await sleep(200);
  await p.go('/liedjes/' + id);
  await p.ev(`document.getElementById('vSongs').dataset.edit==='1' || document.getElementById('pEdit').click()`);
  await p.ev(`document.querySelector('.ptabs [data-tab=text]')?.click()`);
  await p.until(`return document.getElementById('src').offsetWidth>0`, 4000);
  await p.ev(`const ta=document.getElementById('src');ta.focus();ta.setSelectionRange(ta.value.length,ta.value.length)`);
  await p.click('#edTab');
  check(await p.until(`return document.querySelector('#tabEdit[open] h2')?.textContent.includes('Tab invoegen')`, 3000), 'Tab invoegen opens an empty grid');
  await p.click(cell(1, 5, 0)); await pad('3');
  await p.click('#tabEdit [data-a=ok]');
  const added = await p.until(`const v=document.getElementById('src').value.split('\\n');return v.filter(l=>/^E\\|/.test(l)).length===2&&v`, 3000);
  check(!!added && added.some(l => /^E\|-{17}\|-3-{15}\|$/.test(l)), 'a new staff with two measures and the typed note', added);
  finish();
} catch (e) { finish(e) }
