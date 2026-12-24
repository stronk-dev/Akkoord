import { editorTool } from './editor-ui.mjs';
// Browser test of lyric/chord alignment (docs/ANCHORING.md §6): sheet drag
// snaps to syllables (mouse on desktop, touch on iPad), the chord context
// menu, the Uitlijnen mode (keyboard nudge by syllable and letter, chip drag,
// tap-to-place, whole line, copy verse 1 to verse 2, undo/redo, phone touch),
// each change saved as a revision on its base (a stale base shows the
// conflict instead of overwriting), and an import whose guessed placements
// are marked and fixed in Uitlijnen before saving. Bar lines and section
// headers on the sheet: hover handle, mouse drag with preview, Esc, undo/redo,
// keyboard nudge, right-click insert/remove/move, touch long-press drag, and a
// stale base. The same in the song EDITOR (the text): hover handle, mouse drag
// with preview and Esc, Alt+arrow nudges, right-click menus, touch long-press,
// one undo history with chord drags and sheet edits, a bar chip in Uitlijnen,
// and a stale base.
// usage: node test/e2e/align.mjs <baseURL> <invite>
import { page as newPage, sleep, check, finish } from './cdp.mjs';
const [BASE, INV] = process.argv.slice(2);
const SHOTS = process.env.E2E_SHOTS || process.env.SHOTS; // optional folder for screenshots

const SONG = `Title: Lantaarn
Key: G

[Couplet 1]
G        C                 G
Onder de lantaarn wacht ik op jou
Em             C              D
regen op de stenen, de avond wordt grauw

[Couplet 2]
G C G
Fietsen die voorbij gaan, niemand die stopt
Em C D
ik tel de minuten, mijn hart dat klopt
`;

try {
  const A = await newPage(BASE);
  await A.size(1500, 950);
  await A.join(INV, 'Anna');
  const song = await A.ev(`return (await fetch('/api/songs',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({body:${JSON.stringify(SONG)}})})).json()`);
  check(song && song.id > 0, 'song created', song);
  await A.go(`/liedjes/${song.id}`);
  await A.until(`return document.querySelectorAll('#pages .ak-c[data-t]').length===12`);
  const shot = async n => { if (SHOTS) await A.shot(`${SHOTS}/${n}.png`) };
  const src = () => A.ev(`return document.getElementById('src').value`);
  const row = async n => (await src()).split('\n')[n];
  const server = () => A.ev(`return (await (await fetch('/api/songs/${song.id}')).json()).body`);
  const revs = () => A.ev(`return (await (await fetch('/api/songs/${song.id}/revisions')).json()).length`);
  const mouse = (type, p, buttons = 1, button = 'left') => A.send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button, buttons, clickCount: 1 });
  const key = async (k, mods = 0) => {
    const code = { ArrowLeft: 37, ArrowRight: 39, ArrowUp: 38, ArrowDown: 40, Tab: 9, z: 90, y: 89, Delete: 46 }[k];
    await A.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code: k.length === 1 ? 'Key' + k.toUpperCase() : k, windowsVirtualKeyCode: code, modifiers: mods });
    await A.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k.length === 1 ? 'Key' + k.toUpperCase() : k, windowsVirtualKeyCode: code, modifiers: mods });
    await sleep(120);
  };
  const box = (ln, t) => A.until(`const c=document.querySelector('#pages .ak-cl[data-ln="${ln}"] .ak-c[data-t="${t}"]');if(!c)return null;c.scrollIntoView({block:'center'});const r=c.getBoundingClientRect();return {x:r.left+3,y:r.top+r.height/2,cell:r.width/c.textContent.length}`);
  const rev0 = await revs();

  // The song EDITOR (the text): bar lines and section headers move like its chords do, through the same transforms (bars.ts).
  async function editorBars() {
    const ED = `Title: Streep\nKey: G\n\n[Couplet]\n| G        | C\nOnder de lantaarn wacht\n| Em  | C   | D |\n| G | C |\n\n[Refrein]\nAm       F\nZomer en regen\nAm F G\nla la la\n`;
    const s3 = await A.ev(`return (await fetch('/api/songs',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({body:${JSON.stringify(ED)}})})).json()`);
    check(s3 && s3.id > 0, 'editor bars: song created', s3);
    await A.ev(`localStorage.setItem('akkoord.songs.view', JSON.stringify({sheet:'paper',edit:true,prev:true,tab:'text',list:false}))`);
    await A.go(`/liedjes/${s3.id}`);
    await A.until(`return document.getElementById('src').value.includes('Zomer en regen') && document.getElementById('src').offsetHeight>300 && document.querySelectorAll('#pages .ak-bar').length===8`);
    const val = () => A.ev(`return document.getElementById('src').value`);
    const ln = async n => (await val()).split('\n')[n];
    const saved3 = () => A.until(`return (await (await fetch('/api/songs/${s3.id}')).json()).body===document.getElementById('src').value`, 8000);
    const geo = await A.ev(`const t=document.getElementById('src');t.scrollTop=0;const r=t.getBoundingClientRect(),cs=getComputedStyle(t);
      const s=document.createElement('span');s.textContent='M'.repeat(100);s.style.cssText='position:absolute;white-space:pre;font:'+cs.font;document.body.append(s);const cw=s.getBoundingClientRect().width/100;s.remove();
      return {x:r.left+parseFloat(cs.paddingLeft),y:r.top+parseFloat(cs.paddingTop),cw,lh:parseFloat(cs.lineHeight)}`);
    const at = (r, c) => ({ x: geo.x + (c + 0.5) * geo.cw, y: geo.y + (r + 0.5) * geo.lh });
    const mods = process.platform === 'darwin' ? 4 : 2; // Cmd / Ctrl
    const keyE = async (k, code, m = 0, commands) => {
      const base = { key: k, code: k.length === 1 ? 'Key' + k.toUpperCase() : k, windowsVirtualKeyCode: code, modifiers: m };
      await A.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base, ...(commands ? { commands } : {}) });
      await A.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
      await sleep(150);
    };
    // Undo / redo in the text, as the keyboard does it (macOS Chrome needs the editing command spelled out).
    const undoKey = () => keyE('z', 90, mods, process.platform === 'darwin' ? ['undo'] : undefined);
    const redoKey = () => keyE('z', 90, mods | 8, process.platform === 'darwin' ? ['redo'] : undefined);
    const caretAt = async (r, c) => { const pos = (await val()).split('\n').slice(0, r).reduce((a, l) => a + l.length + 1, 0) + c; await A.ev(`const t=document.getElementById('src');t.focus();t.setSelectionRange(${pos},${pos})`); await sleep(80) };
    const ctxItems = () => A.until(`return document.querySelector('.ctx') && [...document.querySelectorAll('.ctx button')].map(b=>b.textContent)`);
    const pick = label => A.ev(`[...document.querySelectorAll('.ctx button')].find(b=>b.textContent.startsWith(${JSON.stringify(label)})).click()`);
    const START = '| G        | C', DRAGGED = '| G     |    C';
    if (SHOTS) await A.shot(`${SHOTS}/editor-before-hover.png`);

    // Hover: a bar shows a resize cursor, its handle in the highlighted text, and a tip.
    const hoverE = q => A.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: q.x, y: q.y, button: 'none', buttons: 0 });
    await hoverE(at(4, 11)); await sleep(450);
    check(await A.ev(`return getComputedStyle(document.getElementById('src')).cursor==='ew-resize' && !!document.querySelector('#srcHl .h-b.h-hot') && getComputedStyle(document.querySelector('#srcHl .h-b.h-hot'),'::after').content!=='none'`), 'editor bar: hover shows a resize cursor and a handle', await A.ev(`return [getComputedStyle(document.getElementById('src')).cursor, document.getElementById('src').className, document.getElementById('srcHl').innerHTML.slice(0,400)]`));
    check(await A.ev(`return /Maatstreep/.test(document.querySelector('.pop')?.textContent||'')`), 'editor bar: hover tip says how it moves');
    if (SHOTS) await A.shot(`${SHOTS}/editor-bar-hover.png`);

    // Mouse drag with a live preview; Esc cancels.
    let p = at(4, 11);
    await mouse('mousePressed', p);
    for (let i = 1; i <= 4; i++) await mouse('mouseMoved', { x: p.x - 3 * geo.cw * i / 4, y: p.y });
    check(await A.ev(`return !!document.querySelector('.ed-ghost.ed-gbar') && !!document.querySelector('#srcHl .h-b.h-drag')`), 'editor bar drag: live preview (a ghost bar at the snapped place, the bar dimmed)');
    if (SHOTS) await A.shot(`${SHOTS}/editor-bar-drag.png`);
    await keyE('Escape', 27);
    await mouse('mouseReleased', { x: p.x - 3 * geo.cw, y: p.y }, 0);
    await sleep(200);
    check(await ln(4) === START && !(await A.ev(`return !!document.querySelector('.ed-ghost')`)), 'editor bar drag: Esc cancels, the text is unchanged', await ln(4));

    // Drag again: it snaps to the gap before "lan"; the chords keep their syllables.
    await mouse('mousePressed', p);
    for (let i = 1; i <= 4; i++) await mouse('mouseMoved', { x: p.x - 3 * geo.cw * i / 4, y: p.y });
    await mouse('mouseReleased', { x: p.x - 3 * geo.cw, y: p.y }, 0);
    check(await A.until(`return document.getElementById('src').value.split('\\n')[4]===${JSON.stringify(DRAGGED)}`), 'editor bar drag (mouse): snaps to the gap before "lan", the text rewritten', await ln(4));
    check(await saved3(), 'editor bar drag: saved as a revision');

    // A chord drag in the editor after it, then undo both, in order, from one history.
    p = at(10, 9);
    await mouse('mousePressed', p);
    for (let i = 1; i <= 3; i++) await mouse('mouseMoved', { x: p.x - 3 * geo.cw * i / 3, y: p.y });
    await mouse('mouseReleased', { x: p.x - 3 * geo.cw, y: p.y }, 0);
    check(await A.until(`return document.getElementById('src').value.split('\\n')[10]==='Am    F'`), 'editor chord drag: F onto "en"', await ln(10));
    await undoKey();
    check(await ln(10) === 'Am       F' && await ln(4) === DRAGGED, 'editor undo: Ctrl/Cmd+Z undoes the chord drag first', [await ln(10), await ln(4)]);
    await undoKey();
    check(await ln(4) === START, 'editor undo: then the bar drag (one history for chords and bars)', await ln(4));
    await redoKey();
    check(await ln(4) === DRAGGED, 'editor redo: the bar drag again', await ln(4));

    // A bar edit on the sheet lands in the same history: Ctrl/Cmd+Z in the text undoes it.
    const sb = await A.until(`const c=document.querySelector('#pages .ak-cl[data-r="6"] .ak-bar[data-t="2"]');if(!c)return null;c.scrollIntoView({block:'center'});const r=c.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2,cell:r.width/c.textContent.length}`);
    await mouse('mousePressed', sb);
    for (let i = 1; i <= 3; i++) await mouse('mouseMoved', { x: sb.x - sb.cell * i / 3 - 1, y: sb.y });
    await mouse('mouseReleased', { x: sb.x - sb.cell - 1, y: sb.y }, 0);
    check(await A.until(`return document.getElementById('src').value.split('\\n')[6]==='| Em |  C   | D |'`), 'sheet bar drag with the editor open', await ln(6));
    await caretAt(13, 0);
    await undoKey();
    check(await ln(6) === '| Em  | C   | D |' && await ln(4) === DRAGGED, 'one history: Ctrl/Cmd+Z in the editor undoes the sheet bar edit', [await ln(6), await ln(4)]);
    // Leave the textarea first. Linux Chromium otherwise performs another
    // native undo before the sheet has a chance to handle the shortcut.
    const sheetFocus = await A.ev(`const bar=document.querySelector('#pages .ak-cl[data-r="6"] .ak-bar[data-t="2"]');
      bar.tabIndex=-1;bar.focus();
      window.addEventListener('keydown',e=>{window.undoTarget=[e.key,e.target.className,e.defaultPrevented,e.ctrlKey,e.metaKey,document.activeElement?.id]}, {once:true});
      return document.activeElement===bar`);
    check(sheetFocus, 'the sheet owns the next undo shortcut');
    await keyE('z', 90, mods);
    check(await ln(4) === DRAGGED && await ln(6) === '| Em  | C   | D |', 'a second undo on the sheet cannot replay the stale edit',
      [await A.ev('return window.undoTarget'), await ln(4), await ln(6)]);
    await A.ev(`document.querySelector('.ctx')?.remove()`);

    // Keyboard: the caret on a bar, Alt+←/→ moves it to the next bar place; Alt+Shift a letter.
    await caretAt(4, 8);
    check(await A.until(`return !!document.querySelector('#srcHl .h-b.h-hot')`), 'editor bar: the caret on a bar shows its handle',
      await A.ev(`const t=document.getElementById('src');return [document.activeElement===t,t.selectionStart,t.selectionEnd,document.querySelectorAll('#srcHl .h-b').length]`));
    await keyE('ArrowLeft', 37, 1);
    check(await ln(4) === '| G  |       C', 'editor bar: Alt+← moves it to the gap before "de", the chords stay', await ln(4));
    await keyE('ArrowRight', 39, 1);
    check(await ln(4) === DRAGGED, 'editor bar: Alt+→ moves it back (the caret went along)', await ln(4));
    await keyE('ArrowRight', 39, 1 | 8);
    check(await ln(4) === '| G      |   C', 'editor bar: Alt+Shift+→ one letter', await ln(4));
    await undoKey();
    check(await ln(4) === DRAGGED, 'editor bar: Ctrl/Cmd+Z undoes a keyboard nudge', await ln(4));
    // A chord-only line: the free column next to it, C and D keep theirs.
    await caretAt(6, 6);
    await keyE('ArrowLeft', 37, 1);
    check(await ln(6) === '| Em |  C   | D |', 'editor bar: Alt+← on a chord-only line, one column', await ln(6));

    // Section header: hover, then drag [Refrein] up a line; "| G | C |" joins Refrein.
    check(await A.ev(`return [...document.querySelectorAll('#srcHl .h-s')].some(s=>s.textContent==='[Refrein]'&&s.querySelector('.h-boundary')?.offsetWidth>20)&&!document.querySelector('#srcHl .h-s')?.querySelector('.h-boundary')`), 'a movable boundary has a grip before hover, the first heading does not');
    await hoverE(at(9, 12)); await sleep(450);
    check(await A.ev(`return getComputedStyle(document.getElementById('src')).cursor==='ns-resize' && !!document.querySelector('#srcHl .h-s.h-hot') && getComputedStyle(document.querySelector('#srcHl .h-s.h-hot'),'::before').content!=='none'`), 'editor header: hover shows a resize cursor and a grip');
    const before = await val(), SEC_UP = before.replace('| G | C |\n\n[Refrein]\n', '\n[Refrein]\n| G | C |\n');
    p = at(9, 12);
    await mouse('mousePressed', p);
    for (let i = 1; i <= 6; i++) await mouse('mouseMoved', { x: p.x, y: p.y + (geo.y + 7 * geo.lh - p.y) * i / 6 });
    check(await A.ev(`const g=document.getElementById('akSecGo');return !!g && /Refrein begint hier/.test(g.textContent)`), 'editor section drag: live preview line "Refrein begint hier"');
    if (SHOTS) await A.shot(`${SHOTS}/editor-section-drag.png`);
    await mouse('mouseReleased', { x: p.x, y: geo.y + 7 * geo.lh }, 0);
    check(await A.until(`return document.getElementById('src').value===${JSON.stringify(SEC_UP)}`), 'editor section drag (mouse): the [Refrein] header line moves up past one line', await val());
    check(!(await A.ev(`return !!document.querySelector('.pop')`)), 'editor section drag: no header popover after a drag');
    // Alt+↓ with the caret on the header: back down a line; Alt+↑ up again.
    await caretAt(8, 2);
    await keyE('ArrowDown', 40, 1);
    check(await ln(9) === '[Refrein]', 'editor header: Alt+↓ moves the boundary down a line', await val());
    await keyE('ArrowUp', 38, 1);
    check(await val() === SEC_UP, 'editor header: Alt+↑ moves it up again', await val());
    await keyE('ArrowUp', 38, 1);
    check(await ln(7) === '[Refrein]', 'editor header: Alt+↑ again, Couplet keeps its first line', await val());
    await keyE('ArrowUp', 38, 1);
    check(await A.until(`return /minstens één regel/.test(document.getElementById('toast').textContent)`), 'editor header: a section keeps one line (it says so)');
    check(await saved3(), 'editor section moves: saved');

    // Right-click menus in the editor: insert / remove a bar, move a boundary, a bar on an empty spot.
    const right = async q => { await mouse('mousePressed', q, 2, 'right'); await mouse('mouseReleased', q, 0, 'right') };
    const r10 = (await val()).split('\n').indexOf('Zomer en regen') - 1;
    await right(at(r10, 9));
    let it = await ctxItems();
    check(['Naar vorige lettergreep', 'Uitlijnen', 'Maatstreep ervoor invoegen'].every(x => it?.some(i => i.startsWith(x))), 'editor menu on a chord: its own items and "Maatstreep ervoor invoegen"', it);
    await pick('Maatstreep ervoor invoegen');
    check(await A.until(`return document.getElementById('src').value.split('\\n')[${r10}]==='Am     | F'`), 'editor menu on a chord: insert a bar before it', await ln(r10));
    await right(at(r10, 7));
    it = await ctxItems();
    check(['Naar links', 'Naar rechts', 'Maatstreep verwijderen'].every(x => it?.some(i => i.startsWith(x))), 'editor menu on a bar: left, right, remove', it);
    await pick('Maatstreep verwijderen');
    check(await A.until(`return document.getElementById('src').value.split('\\n')[${r10}]==='Am       F'`), 'editor menu on a bar: remove it', await ln(r10));
    const hr = (await val()).split('\n').indexOf('[Refrein]');
    await right(at(hr, 3));
    it = await A.until(`return document.querySelector('#secBar:not([hidden])')&&[...document.querySelectorAll('#secBar button')].map(b=>b.textContent)`);
    check(['Sectie een regel eerder laten beginnen', 'Sectie een regel later laten beginnen'].every(x => it?.some(i => i.startsWith(x))), 'editor menu on a header: start a line earlier / later', it);
    await A.ev(`[...document.querySelectorAll('#secBar button')].find(b=>b.textContent.startsWith('Sectie een regel later')).click()`);
    check(await A.until(`return document.getElementById('src').value===${JSON.stringify(SEC_UP)}`), 'editor menu: the section starts a line later', await val());
    await right(at(9, 11));
    it = await ctxItems();
    check(it?.some(i => i.startsWith('Maatstreep hier invoegen')), 'editor menu on an empty spot of a chord line: insert a bar there', it);
    await pick('Maatstreep hier invoegen');
    check(await A.until(`return /^\\| G \\| C \\| +\\|$/.test(document.getElementById('src').value.split('\\n')[9])`), 'editor menu: the bar is inserted at that spot', await ln(9));
    await undoKey();
    check(await ln(9) === '| G | C |', 'editor undo: the menu insert undoes like typing', await ln(9));
    check(await saved3(), 'editor menu edits: saved');

    // Touch (iPad): a long press on a header picks it up, then it drags; a long press on a bar without moving opens its menu.
    await A.size(1024, 1366);
    await A.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await sleep(400);
    const g2 = await A.ev(`const t=document.getElementById('src');t.scrollTop=0;const r=t.getBoundingClientRect(),cs=getComputedStyle(t);return {x:r.left+parseFloat(cs.paddingLeft),y:r.top+parseFloat(cs.paddingTop),lh:parseFloat(cs.lineHeight),vis:t.offsetHeight}`);
    const at2 = (r, c) => ({ x: g2.x + (c + 0.5) * geo.cw * (g2.lh / geo.lh), y: g2.y + (r + 0.5) * g2.lh });
    const before2 = await val(), SEC_DOWN = before2.replace('\n[Refrein]\n| G | C |\n', '| G | C |\n\n[Refrein]\n');
    let tq = at2(8, 3);
    await A.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: tq.x, y: tq.y, id: 6 }] });
    await sleep(550);
    check(await A.ev(`return !!document.querySelector('#srcHl .h-s.h-drag') && !document.querySelector('.ctx')`), 'editor touch: a long press picks the header up (no menu)', g2);
    for (let i = 1; i <= 6; i++) { await A.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: tq.x, y: tq.y + (g2.y + 10 * g2.lh - tq.y) * i / 6, id: 6 }] }); await sleep(20) }
    await A.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    check(await A.until(`return document.getElementById('src').value===${JSON.stringify(SEC_DOWN)}`), 'editor touch long-press drag: the section boundary moves down a line', await val());
    tq = at2(6, 5);
    await A.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: tq.x, y: tq.y, id: 7 }] });
    await sleep(550);
    for (let i = 1; i <= 4; i++) { await A.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: tq.x + (geo.cw * (g2.lh / geo.lh) + 1) * i / 4, y: tq.y, id: 7 }] }); await sleep(20) }
    await A.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    check(await A.until(`return document.getElementById('src').value.split('\\n')[6]==='| Em  | C   | D |'`), 'editor touch long-press drag: a bar on a chord-only line', await ln(6));
    tq = at2(6, 6);
    await A.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: tq.x, y: tq.y, id: 8 }] });
    await sleep(550);
    await A.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    check(await A.until(`return [...document.querySelectorAll('.ctx button')].some(b=>b.textContent.startsWith('Maatstreep verwijderen'))`), 'editor touch: a long press without moving opens the bar menu');
    await A.ev(`document.querySelector('.ctx')?.remove()`);
    await A.send('Emulation.setTouchEmulationEnabled', { enabled: false });
    await A.size(1500, 950);
    await sleep(300);
    if (SHOTS) await A.shot(`${SHOTS}/editor-after.png`);

    // Uitlijnen (opened from the editor): a bar chip moves like a bar, to the gap before a word.
    await caretAt(4, 0);
    await editorTool(A,'Uitlijnen');
    await A.until(`return document.getElementById('alignDlg')?.open`);
    check(await A.ev(`return document.querySelectorAll('#alignDlg .alChip.bar').length===2`), 'Uitlijnen: bar lines are bar chips');
    await A.ev(`document.querySelector('#alignDlg .alChip[data-t="2"]').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,pointerId:11}));document.getElementById('alignDlg').dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:11}))`);
    await keyE('ArrowLeft', 37);
    check(await ln(4) === '| G  |       C', 'Uitlijnen: ← moves a bar chip to the gap before "de" (the chords stay)', await ln(4));
    await A.click('#alignDlg [data-a=undo]');
    await A.click('#alignDlg [data-a=close]');

    // A stale base: an editor bar drag is saved on its own base, so the conflict shows instead of overwriting.
    check(await saved3(), 'editor touch edits: saved');
    p = at(4, 8);
    await mouse('mousePressed', p);
    for (let i = 1; i <= 3; i++) await mouse('mouseMoved', { x: p.x - 3 * geo.cw * i / 3, y: p.y });
    await mouse('mouseReleased', { x: p.x - 3 * geo.cw, y: p.y }, 0);
    await A.ev(`const s=await (await fetch('/api/songs/${s3.id}')).json();await fetch('/api/songs/${s3.id}',{method:'PUT',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({body:s.body.replace('Key: G','Key: G\\nTempo: 70'),base:s.rev})})`);
    check(await A.until(`return !document.getElementById('conflict').hidden`, 6000), 'editor bar move on a stale base: the conflict is shown, nothing overwritten', await ln(4));
    check((await A.ev(`return (await (await fetch('/api/songs/${s3.id}')).json()).body`)).includes('Tempo: 70'), 'editor bar move on a stale base: the other save is still there');
    await A.click('#cTheirs');
    await sleep(300);
    await A.until(`return (await (await fetch('/api/songs/${s3.id}')).json()).body===document.getElementById('src').value`, 10000);
    await A.ev(`localStorage.removeItem('akkoord.songs.view')`);
  }


  // Only an open editor gives the sheet drag handles.
  const editSheet = async () => {
    if(await A.ev("return vSongs.dataset.edit!=='1'"))await A.click('#pEdit');
    check(await A.until("return vSongs.dataset.edit==='1'&&pages.offsetWidth>0"), 'the editable sheet and text are visible together');
    await sleep(350);
  };
  await editSheet();
  // Hover: a movable chord looks grabbable and the first time a tip says how.
  let b = await box(6, 1);
  await mouse('mouseMoved', b, 0);
  await sleep(200);
  check(await A.ev(`return document.getElementById('pages').classList.contains('ak-movable') && getComputedStyle(document.querySelector('#pages .ak-cl[data-ln="6"] .ak-c[data-t="1"]')).cursor==='grab'`), 'sheet: a movable chord shows a grab cursor on hover');
  check(await A.until(`return /sleep een akkoord/i.test(document.getElementById('toast').textContent)`), 'sheet: first hover explains dragging once');

  // Sheet drag (mouse): C over "stenen" dragged ~4.6 letters right snaps to the next syllable start ("de"), not a letter inside a word.
  await mouse('mousePressed', b);
  for (let i = 1; i <= 6; i++) await mouse('mouseMoved', { x: b.x + 4.6 * b.cell * i / 6, y: b.y });
  check(await A.ev(`const t=document.querySelector('#pages .ak-tgt');return !!t && t.offsetWidth>0`), 'sheet drag: the target syllable lights up while dragging');
  await shot('sheet-drag');
  await mouse('mouseReleased', { x: b.x + 4.6 * b.cell, y: b.y }, 0);
  check(await A.until(`return document.getElementById('src').value.split('\\n')[6]==='Em                  C         D'`), 'sheet drag (mouse): C snaps to the syllable "de"', await row(6));
  check(await A.until(`return (await (await fetch('/api/songs/${song.id}')).json()).body.includes('Em                  C         D')`), 'sheet drag: saved');

  // Right click on a chord: alignment actions next to the grip ones.
  b = await box(6, 1);
  await mouse('mousePressed', b, 2, 'right'); await mouse('mouseReleased', b, 0, 'right');
  const items = await A.until(`return [...document.querySelectorAll('.ctx button')].map(b=>b.textContent)`);
  check(['Naar vorige lettergreep', 'Naar volgende lettergreep', 'Naar het begin van de regel', 'Akkoord wijzigen', 'Uitlijnen', 'Akkoord verwijderen'].every(x => items?.some(i => i.startsWith(x))), 'context menu: move, start of line, rename, Uitlijnen, remove', items);
  await A.ev(`[...document.querySelectorAll('.ctx button')].find(b=>b.textContent.startsWith('Naar vorige lettergreep')).click()`);
  check(await A.until(`return document.getElementById('src').value.split('\\n')[6]==='Em             C              D'`), 'context menu: previous syllable puts C back on "ste"', await row(6));

  // On a portrait tablet reading the sheet takes over the whole view.
  // A swipe across the chord must leave both the saved and local text alone.
  await A.click('#pEditX');
  await A.size(1024, 1366);
  await A.send('Emulation.setTouchEmulationEnabled', { enabled:true, maxTouchPoints:5 });
  await sleep(400);
  b = await box(6, 2);
  const unchanged = await src();
  for(let i=0;i<6;i++)await A.send('Input.dispatchTouchEvent', {
    type:i?'touchMove':'touchStart', touchPoints:[{x:b.x+i*b.cell,y:b.y,id:1}]
  });
  await A.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  check(await src()===unchanged && await A.until(`return (await (await fetch('/api/songs/${song.id}')).json()).body===${JSON.stringify(unchanged)}`),
    'reading at tablet width never moves the chord or changes the saved text');
  if(await A.ev("return !insp.hidden"))await A.click('#inspX');

  // Sheet drag (touch, landscape tablet with both panes): D over "wordt" one syllable right onto "grauw".
  await A.size(1366, 1024);
  await editSheet();
  await sleep(400);
  b = await box(6, 2);
  const tp = x => [{ x, y: b.y, id: 1 }];
  await A.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: tp(b.x) });
  for (let i = 1; i <= 6; i++) { await A.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: tp(b.x + 5.4 * b.cell * i / 6) }); await sleep(16) }
  await A.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  check(await A.until(`return document.getElementById('src').value.split('\\n')[6]==='Em             C                   D'`), 'sheet drag (touch): D snaps onto "grauw"', await row(6));
  await A.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  await A.size(1500, 950);
  await sleep(300);

  // Uitlijnen from the context menu, on G of the first line.
  b = await box(4, 1);
  await mouse('mousePressed', b, 2, 'right'); await mouse('mouseReleased', b, 0, 'right');
  await A.until(`return !!document.querySelector('.ctx')`);
  await A.ev(`[...document.querySelectorAll('.ctx button')].find(b=>b.textContent.startsWith('Uitlijnen')).click()`);
  check(await A.until(`return document.getElementById('alignDlg')?.open && document.querySelectorAll('#alignDlg .alChip').length===3`), 'Uitlijnen opens with a chip per chord');
  check(await A.ev(`return document.querySelector('#alignDlg .alChip.sel').textContent==='C' && document.querySelectorAll('#alignDlg .alSyl').length===9`), 'Uitlijnen: the clicked chord is selected; the lyric shows 9 syllables');
  await shot('uitlijnen');

  // Keyboard: → one syllable, Alt+→ one letter, ← back; Shift+→ the whole line.
  const START = 'G        C                 G', SHIFTED = '  G         C                 G';
  await key('ArrowRight');
  check(await row(4) === 'G           C              G', '→: C one syllable right ("lan" -> "taarn")', await row(4));
  await key('ArrowRight', 1);
  check(await row(4) === 'G            C             G', 'Alt+→: one letter right', await row(4));
  await key('ArrowLeft'); await key('ArrowLeft');
  check(await row(4) === START, '←←: back on "lan"', await row(4));
  await key('ArrowRight', 8);
  check(await row(4) === SHIFTED, 'Shift+→: every chord of the line one syllable right', await row(4));
  await key('z', process.platform === 'darwin' ? 4 : 2);
  check(await row(4) === START, 'Ctrl/Cmd+Z in Uitlijnen undoes the line shift', await row(4));
  await key('y', 2);
  check(await row(4) === SHIFTED, 'Ctrl+Y redoes it', await row(4));
  await A.click('#alignDlg [data-a=undo]');
  check(await row(4) === START, 'undo button', await row(4));

  // Drag a chip with the mouse: it snaps to a syllable.
  const chip = t => A.ev(`const c=document.querySelectorAll('#alignDlg .alChip')[${t}];const r=c.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}`);
  const syl = n => A.ev(`const s=document.querySelectorAll('#alignDlg .alSyl')[${n}];const r=s.getBoundingClientRect();return {x:r.left+4,y:r.top+r.height/2,w:r.width}`);
  let c0 = await chip(2), s7 = await syl(6); // G -> "ik"
  await mouse('mousePressed', c0);
  for (let i = 1; i <= 5; i++) await mouse('mouseMoved', { x: c0.x + (s7.x - c0.x) * i / 5, y: c0.y });
  check(await A.ev(`return !!document.querySelector('#alignDlg .alSyl.tgt')`), 'Uitlijnen drag: target syllable highlighted');
  await mouse('mouseReleased', { x: s7.x, y: c0.y }, 0);
  check(await A.until(`return document.getElementById('src').value.split('\\n')[4]==='G        C              G'`), 'Uitlijnen drag (mouse): G onto "ik"', await row(4));

  // Tap a chord, then a syllable: it moves there.
  await A.click('#alignDlg .alChip[data-t="0"]');
  await A.ev(`document.querySelector('#alignDlg .alChip[data-t="0"]').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,pointerId:7}));document.getElementById('alignDlg').dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:7}))`);
  await A.ev(`document.querySelectorAll('#alignDlg .alSyl')[1].click()`);
  check(await A.until(`return document.getElementById('src').value.split('\\n')[4]==='  G      C              G'`), 'tap chord, tap syllable: G onto "der"', await row(4));
  await A.click('#alignDlg [data-a=undo]');
  await A.click('#alignDlg [data-a=undo]');
  check(await row(4) === START, 'two undos: back to the start', await row(4));

  // Copy the alignment of Couplet 1 to Couplet 2 (same progression).
  check(await A.ev(`return [...document.querySelectorAll('#alignDlg [data-a=copy]')].map(b=>b.textContent.trim()).join()`) === 'Couplet 2', 'copy targets: Couplet 2');
  await A.click('#alignDlg [data-a=copy]');
  const v2 = await A.until(`const r=document.getElementById('src').value.split('\\n');return r[10]!=='G C G' && [r[10],r[11],r[12],r[13]]`);
  check(v2 && v2[0] === 'G           C                G' && v2[2] === 'Em            C                        D', 'copy: Couplet 2 gets verse 1 timing per syllable (D on syllable 11: past the end of the shorter line)', v2);
  await shot('uitlijnen-copied');
  await A.click('#alignDlg [data-a=close]');
  check(await A.until(`return !document.getElementById('alignDlg')`), 'Klaar closes Uitlijnen');

  // Every change is a revision on its base.
  check(await A.until(`return (await (await fetch('/api/songs/${song.id}')).json()).body===document.getElementById('src').value`, 6000), 'Uitlijnen changes saved to the band');
  const rev1 = await revs();
  check(rev1 > rev0, 'saved as new revisions', [rev0, rev1]);
  const stale = await A.ev(`const s=await (await fetch('/api/songs/${song.id}/revisions')).json();return (await fetch('/api/songs/${song.id}',{method:'PUT',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({body:'x',base:s[s.length-1].id})})).status`);
  check(stale === 409, 'a save on a stale base is refused (409)', stale);
  // An alignment change while someone else saves: it is saved on its own base, so the conflict shows instead of overwriting.
  b = await box(4, 0);
  await mouse('mousePressed', b, 2, 'right'); await mouse('mouseReleased', b, 0, 'right');
  await A.until(`return !!document.querySelector('.ctx')`);
  await A.ev(`[...document.querySelectorAll('.ctx button')].find(b=>b.textContent.startsWith('Naar volgende lettergreep')).click()`);
  await A.ev(`const s=await (await fetch('/api/songs/${song.id}')).json();await fetch('/api/songs/${song.id}',{method:'PUT',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({body:s.body.replace('Key: G','Key: G\\nTempo: 90'),base:s.rev})})`);
  check(await A.until(`return !document.getElementById('conflict').hidden`, 6000), 'alignment change on a stale base: the conflict is shown, nothing overwritten');
  check((await server()).includes('Tempo: 90') && !(await server()).includes('  G      C'), 'the other save is still there');
  await A.click('#cTheirs');
  await sleep(300);

  // Phone: Uitlijnen full screen, drag a chip by touch.
  await A.size(390, 844);
  await A.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await A.go(`/liedjes/${song.id}`);
  await A.until(`return document.querySelectorAll('#pages .ak-c[data-t]').length===12`);
  await A.ev(`document.getElementById('src').setSelectionRange(0,0)`);
  await editorTool(A,'Uitlijnen');
  check(await A.until(`return document.getElementById('alignDlg')?.open && document.getElementById('alignDlg').getBoundingClientRect().width>=380`), 'phone: Uitlijnen opens full width from the editor toolbar');
  c0 = await chip(1); const s5 = await syl(5);
  await A.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: c0.x, y: c0.y, id: 2 }] });
  for (let i = 1; i <= 5; i++) { await A.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: c0.x + (s5.x + 2 - c0.x) * i / 5, y: c0.y, id: 2 }] }); await sleep(16) }
  await A.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const r4 = (await src()).split('\n').indexOf('Onder de lantaarn wacht ik op jou') - 1;
  check(await A.until(`return document.getElementById('src').value.split('\\n')[${r4}]==='G                 C        G'`), 'phone: touch drag of a chip onto "wacht"', await row(r4));
  await shot('uitlijnen-phone');
  await A.click('#alignDlg [data-a=undo]');
  await A.size(320, 568);
  check(await A.until(`const dlg=document.getElementById('alignDlg'), group=dlg.querySelector('.grp');
    return dlg.scrollWidth<=dlg.clientWidth+1 && [...group.children].every(e=>e.scrollWidth<=e.clientWidth+1)`), 'small phone: alignment controls fit without clipping');
  await A.click('#alignDlg [data-a=close]');
  await A.ev("if(document.getElementById('vSongs').dataset.edit!=='1')document.getElementById('pEdit').click()");
  await A.click('#textTab');
  check(await A.until("return document.getElementById('src').clientHeight>=180"), 'small phone: enough room to edit multiple lines',
    await A.ev(`return ['src','textPane','toolDock','toolPal','toolOpt','edTools','songButtons','pLayBar','pTabScreen','pLay','edMore','pages'].map(id=>{const e=document.getElementById(id);return id+':'+(e&&e.getClientRects().length?Math.round(e.getBoundingClientRect().height):0)}).concat([...document.querySelectorAll('header.top,nav.rail,.tooldock,.objhead,#secBar,.kantbar')].map(e=>(e.id||e.className).toString().slice(0,20)+':'+Math.round(e.getBoundingClientRect().height))).join(' ')`));
  await A.click('#edAdd');
  check(await A.until(`return [...document.querySelectorAll('.ctx [role=menuitem] .mi-l')].map(e=>e.firstChild.textContent).join('|')==='Sectie|Tab|Aanwijzing|Uit collectie…'`),'small phone: the four insertions share one menu');
  await A.click('.ctx .ovClose');
  await A.click('#gripTab');
  check(await A.until("const row=document.querySelector('#gm tbody tr'), head=document.querySelector('#gm th.sym'); return row && head.offsetHeight<55 && row.getBoundingClientRect().top<innerHeight-100"), 'small phone: grip column labels and first row visible together');
  await A.click('#pEditX');
  await A.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  await A.size(1500, 950);

  // Bar lines ("|", the measure dividers) and section boundaries move like chords (bars.ts, sheetdrag.ts).
  {
    const MATEN = `Title: Maten\nKey: G\n\n[Couplet]\n| G        | C\nOnder de lantaarn wacht\n| Em  | C   | D |\n| G | C |\n\n[Refrein]\nAm       F\nZomer en regen\nAm F G\nla la la\n`;
    const s2 = await A.ev(`return (await fetch('/api/songs',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({body:${JSON.stringify(MATEN)}})})).json()`);
    check(s2 && s2.id > 0, 'bars: song created', s2);
    await A.go(`/liedjes/${s2.id}`);
    await A.until(`return document.querySelectorAll('#pages .ak-bar').length===8 && !!document.querySelector('#pages .ak-sh[data-hr="9"]')`);
    const readHead = await A.ev(`const h=document.querySelector('#pages .ak-sh[data-hr="9"]');return h&&vSongs.dataset.edit==='0'&&getComputedStyle(h).cursor!=='ns-resize'`);
    check(readHead,'a section has no drag handle before editing');
    await editSheet();
    await A.click('#textTab');
    const saved2 = () => A.until(`return (await (await fetch('/api/songs/${s2.id}')).json()).body===document.getElementById('src').value`, 8000);
    // The undo toolbar changes available sheet height. Resolve pointer
    // coordinates only after the fit and scroll are stable.
    const el = (sel, dy = 0.5) => A.until(`
      const c=document.querySelector(${JSON.stringify(sel)});
      if(!c)return null;
      c.scrollIntoView({block:'center'});
      const before=c.getBoundingClientRect();
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      const r=c.getBoundingClientRect();
      if(!c.isConnected||!r.width||r.top!==before.top||r.left!==before.left)return null;
      return {x:r.left+r.width/2,y:r.top+r.height*${dy},w:r.width,h:r.height,cell:r.width/c.textContent.length}
    `);
    const bar = (ln, t) => el(`#pages .ak-cl[data-ln="${ln}"] .ak-bar[data-t="${t}"],#pages .ak-cl[data-r="${ln}"] .ak-bar[data-t="${t}"]`);
    const keyRaw = async (k, code, mods = 0) => { await A.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code: k.length === 1 ? 'Key' + k.toUpperCase() : k, windowsVirtualKeyCode: code, modifiers: mods }); await A.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k.length === 1 ? 'Key' + k.toUpperCase() : k, windowsVirtualKeyCode: code, modifiers: mods }); await sleep(150) };
    const START4 = '| G        | C', DRAGGED4 = '| G     |    C';

    // Hover: a grab affordance and a handle.
    let p = await bar(4, 2);
    await mouse('mouseMoved', p, 0); await sleep(200);
    check(await A.ev(`const b=document.querySelector('#pages .ak-cl[data-ln="4"] .ak-bar[data-t="2"]');return document.getElementById('pages').classList.contains('ak-movable') && getComputedStyle(b).cursor==='ew-resize' && getComputedStyle(b,'::after').content!=='none'`), 'bar: hover shows a resize cursor and a handle');

    // Mouse drag with a live preview; Esc cancels.
    await mouse('mousePressed', p);
    for (let i = 1; i <= 4; i++) await mouse('mouseMoved', { x: p.x - 3 * p.cell * i / 4, y: p.y });
    check(await A.ev(`return !!document.querySelector('#pages .ak-tbar') && document.querySelector('#pages .ak-bar.ak-drag')?.style.left.startsWith('-')`), 'bar drag: live preview (the bar follows, a target line shows)');
    await keyRaw('Escape', 27);
    await mouse('mouseReleased', { x: p.x - 3 * p.cell, y: p.y }, 0);
    await sleep(300);
    check((await A.ev(`return document.getElementById('src').value.split('\\n')[4]`)) === START4 && !(await A.ev(`return !!document.querySelector('#pages .ak-tbar')`)), 'bar drag: Esc cancels, the text is unchanged');

    // Drag again: snaps to the gap before "lan"; the chords stay on their syllables.
    p = await bar(4, 2);
    await mouse('mousePressed', p);
    for (let i = 1; i <= 4; i++) await mouse('mouseMoved', { x: p.x - 3 * p.cell * i / 4, y: p.y });
    await mouse('mouseReleased', { x: p.x - 3 * p.cell, y: p.y }, 0);
    const line4 = () => A.ev(`return document.getElementById('src').value.split('\\n')[4]`);
    check(await A.until(`return document.getElementById('src').value.split('\\n')[4]===${JSON.stringify(DRAGGED4)}`), 'bar drag (mouse): snaps to the gap before "lan", the text rewritten', await line4());
    check(await saved2(), 'bar drag: saved as a revision');

    // Undo: Ctrl+Z, then the button; redo with Ctrl+Y.
    await keyRaw('z', 90, 2);
    check(await A.until(`return document.getElementById('src').value.split('\\n')[4]===${JSON.stringify(START4)}`), 'bar drag: Ctrl+Z undoes it', await line4());
    await keyRaw('y', 89, 2);
    check(await A.until(`return document.getElementById('src').value.split('\\n')[4]===${JSON.stringify(DRAGGED4)}`), 'bar drag: Ctrl+Y redoes it', await line4());
    // J11 row 2: the shared undo toast names the edit and for whom.
    check(await A.until(`const t=document.getElementById('toast');return !t.hidden && t.textContent.includes('Maatstreep verschoven voor de band.') && !!t.querySelector('.undo')`), 'sheet edit: the shared undo toast says what and for whom', await A.ev(`return document.getElementById('toast').textContent`));
    await A.ev(`document.querySelector('#toast .undo').click()`);
    check(await A.until(`return document.getElementById('src').value.split('\\n')[4]===${JSON.stringify(START4)}`), 'the toast\'s Ongedaan maken undoes it', await line4());
    await sleep(300); // the sheet is drawn again

    // Keyboard: a click focuses the bar; ← / → nudge it to the next bar place.
    p = await bar(4, 2);
    await mouse('mousePressed', p); await mouse('mouseReleased', p, 0);
    check(await A.until(`return document.activeElement?.matches('#pages .ak-bar[data-t="2"]')`), 'bar: a click focuses it', await A.ev(`return [document.activeElement?.outerHTML.slice(0,120), document.elementFromPoint(${p.x},${p.y})?.outerHTML.slice(0,120)]`));
    await keyRaw('ArrowLeft', 37);
    check(await A.until(`return document.getElementById('src').value.split('\\n')[4]===${JSON.stringify(DRAGGED4)}`), 'bar: ← nudges it to the previous bar place (the gap before "lan")', await line4());
    check(await A.until(`return document.activeElement?.matches('#pages .ak-cl[data-ln="4"] .ak-bar[data-t="2"]')`), 'bar: keeps the focus after the nudge');
    await keyRaw('ArrowLeft', 37);
    check(await A.until(`return document.getElementById('src').value.split('\\n')[4]==='| G  |       C'`), 'bar: ← again: the gap before "de"', await line4());
    await keyRaw('ArrowRight', 39);
    check(await A.until(`return document.getElementById('src').value.split('\\n')[4]===${JSON.stringify(DRAGGED4)}`), 'bar: → nudges it to the next bar place', await line4());
    await keyRaw('z', 90, 2);
    check(await A.until(`return document.getElementById('src').value.split('\\n')[4]==='| G  |       C'`), 'bar: Ctrl+Z undoes a keyboard nudge', await line4());

    // A chord-only line: the bar takes a free column; the chords keep theirs.
    p = await bar(6, 2);
    await mouse('mousePressed', p);
    for (let i = 1; i <= 3; i++) await mouse('mouseMoved', { x: p.x - p.cell * i / 3 - 1, y: p.y });
    await mouse('mouseReleased', { x: p.x - p.cell - 1, y: p.y }, 0);
    check(await A.until(`return document.getElementById('src').value.split('\\n')[6]==='| Em |  C   | D |'`), 'bar drag on a chord-only line: one column left, C and D keep their columns', await row(6));

    // Section boundary: drag the [Refrein] header up one line; "| G | C |" joins Refrein.
    if (await A.ev("return document.getElementById('vSongs').dataset.edit!=='1'")) {
      const readHead=await el('#pages .ak-sh[data-hr="9"]');
      await mouse('mouseMoved',readHead,0);
      check(await A.ev(`const h=document.querySelector('#pages .ak-sh[data-hr="9"]');return getComputedStyle(h).cursor!=='ns-resize'`),'reading has no section drag handle');
      await A.click('#pEdit');
      await A.until("return document.getElementById('vSongs').dataset.edit==='1'");
    }
    let hd = await el('#pages .ak-sh[data-hr="9"]');
    check(await A.until(`const h=document.querySelector('#pages .ak-sh[data-hr="9"]');return !!h && getComputedStyle(h).userSelect==='none'`), 'section header: not text-selectable (a drag handle)');
    await mouse('mouseMoved', hd, 0); await sleep(150);
    check(await A.until(`const h=document.querySelector('#pages .ak-sh[data-hr="9"]');return !!h && getComputedStyle(h).cursor==='ns-resize' && getComputedStyle(h,'::before').content!=='none'`), 'section header: hover shows a resize cursor and a grip', await A.ev(`const h=document.querySelector('#pages .ak-sh[data-hr="9"]');return [document.getElementById('pages').className, h && getComputedStyle(h).cursor, h && getComputedStyle(h,'::before').content, h?.matches(':hover')]`));
    const tgt = await el('#pages .ak-cl[data-r="7"]', 0.1), before = await src();
    await mouse('mousePressed', hd);
    for (let i = 1; i <= 6; i++) await mouse('mouseMoved', { x: hd.x, y: hd.y + (tgt.y - hd.y) * i / 6 });
    check(await A.ev(`const g=document.getElementById('akSecGo');return !!g && /Refrein begint hier/.test(g.textContent)`), 'section drag: live preview line "Refrein begint hier"');
    await shot('section-drag');
    await mouse('mouseReleased', { x: hd.x, y: tgt.y }, 0);
    const SEC_UP = before.replace('| G | C |\n\n[Refrein]\n', '\n[Refrein]\n| G | C |\n');
    check(await A.until(`return document.getElementById('src').value===${JSON.stringify(SEC_UP)}`), 'section drag (mouse): the boundary moves up a line, the [Refrein] header line moved in the text', await src());
    check(await A.until(`return document.activeElement?.matches('#pages .ak-sh[data-hr="8"]')`), 'section drag: the header keeps the focus');
    // Keyboard: ↓ moves it back down a line; Ctrl+Z undoes that.
    await keyRaw('ArrowDown', 40);
    check(await A.until(`return document.getElementById('src').value.split('\\n')[9]==='[Refrein]'`), 'section header: ↓ moves the boundary down a line', await src());
    await keyRaw('z', 90, 2);
    check(await A.until(`return document.getElementById('src').value===${JSON.stringify(SEC_UP)}`), 'section header: Ctrl+Z undoes the nudge');
    check(await saved2(), 'section moves: saved');

    // Right-click menus: insert / remove a bar, move a boundary.
    p = await el('#pages .ak-cl[data-ln="10"] .ak-c[data-t="1"]');
    await mouse('mousePressed', p, 2, 'right'); await mouse('mouseReleased', p, 0, 'right');
    await A.until(`return !!document.querySelector('.ctx')`);
    await A.ev(`[...document.querySelectorAll('.ctx button')].find(b=>b.textContent.startsWith('Maatstreep ervoor invoegen')).click()`);
    check(await A.until(`return document.getElementById('src').value.split('\\n')[10]==='Am     | F'`), 'menu on a chord: insert a bar before it', await row(10));
    p = await bar(10, 1);
    await mouse('mousePressed', p, 2, 'right'); await mouse('mouseReleased', p, 0, 'right');
    const bItems = await A.until(`return document.querySelector('.ctx') && [...document.querySelectorAll('.ctx button')].map(b=>b.textContent)`);
    check(['Naar links', 'Naar rechts', 'Maatstreep verwijderen'].every(x => bItems?.some(i => i.startsWith(x))), 'menu on a bar: left, right, remove', bItems);
    await A.ev(`[...document.querySelectorAll('.ctx button')].find(b=>b.textContent.startsWith('Maatstreep verwijderen')).click()`);
    check(await A.until(`return document.getElementById('src').value.split('\\n')[10]==='Am       F'`), 'menu on a bar: remove it', await row(10));
    hd = await el('#pages .ak-sh[data-hr="8"]');
    await mouse('mousePressed', hd, 2, 'right'); await mouse('mouseReleased', hd, 0, 'right');
    const hItems = await A.until(`return document.querySelector('#secBar:not([hidden])') && [...document.querySelectorAll('#secBar button')].map(b=>b.textContent)`);
    check(['Sectie een regel eerder laten beginnen', 'Sectie een regel later laten beginnen'].every(x => hItems?.some(i => i.startsWith(x))), 'menu on a section header: start a line earlier / later', hItems);
    await A.ev(`[...document.querySelectorAll('#secBar button')].find(b=>b.textContent.startsWith('Sectie een regel later')).click()`);
    check(await A.until(`return document.getElementById('src').value.split('\\n')[9]==='[Refrein]'`), 'menu: the section starts a line later', await src());
    check(await saved2(), 'menu edits: saved');

    // Landscape tablet with both the editor and sheet visible. A held header or bar can be dragged.
    await A.size(1366, 1024);
    await A.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await sleep(400);
    hd = await el('#pages .ak-sh[data-hr="9"]');
    const up = await el('#pages .ak-cl[data-r="7"]', 0.1);
    await A.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: hd.x, y: hd.y, id: 3 }] });
    await sleep(550);
    check(await A.ev(`return !!document.querySelector('#pages .ak-sh.ak-armed') && !document.querySelector('.ctx')`), 'touch: a long press picks the header up (no menu)');
    for (let i = 1; i <= 6; i++) { await A.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: hd.x, y: hd.y + (up.y - hd.y) * i / 6, id: 3 }] }); await sleep(20) }
    await A.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    check(await A.until(`return document.getElementById('src').value===${JSON.stringify(SEC_UP)}`), 'touch long-press drag: the section boundary moves up a line', await src());
    p = await bar(6, 2);
    await A.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y, id: 4 }] });
    await sleep(550);
    for (let i = 1; i <= 4; i++) { await A.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: p.x + (p.cell + 1) * i / 4, y: p.y, id: 4 }] }); await sleep(20) }
    await A.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    check(await A.until(`return document.getElementById('src').value.split('\\n')[6]==='| Em  | C   | D |'`), 'touch long-press drag: a bar on a chord-only line', await row(6));
    // A long press without moving opens the menu.
    p = await bar(6, 2);
    await A.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y, id: 5 }] });
    await sleep(550);
    await A.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    check(await A.until(`return [...document.querySelectorAll('.ctx button')].some(b=>b.textContent.startsWith('Maatstreep verwijderen'))`), 'touch: a long press without moving opens the bar menu');
    await A.ev(`document.querySelector('.ctx')?.remove()`);
    await A.send('Emulation.setTouchEmulationEnabled', { enabled: false });
    await A.size(1500, 950);
    await sleep(300);

    // A stale base: the bar move is saved on its own base, so the conflict shows instead of overwriting.
    check(await saved2(), 'touch edits: saved');
    p = await bar(6, 2);
    await mouse('mousePressed', p);
    for (let i = 1; i <= 3; i++) await mouse('mouseMoved', { x: p.x - p.cell * i / 3 - 1, y: p.y });
    await mouse('mouseReleased', { x: p.x - p.cell - 1, y: p.y }, 0);
    await A.ev(`const s=await (await fetch('/api/songs/${s2.id}')).json();await fetch('/api/songs/${s2.id}',{method:'PUT',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({body:s.body.replace('Key: G','Key: G\\nTempo: 80'),base:s.rev})})`);
    check(await A.until(`return !document.getElementById('conflict').hidden`, 6000), 'bar move on a stale base: the conflict is shown, nothing overwritten', await row(6));
    check((await A.ev(`return (await (await fetch('/api/songs/${s2.id}')).json()).body`)).includes('Tempo: 80'), 'bar move on a stale base: the other save is still there');
    await A.click('#cTheirs');
    await sleep(300);
    await A.until(`return (await (await fetch('/api/songs/${s2.id}')).json()).body===document.getElementById('src').value`, 10000);
  }

  await editorBars();

  // Import: chords listed above the words are spread over the syllables and marked as guesses; fix one in Uitlijnen.
  // A dirty song asks before unload (stalls the navigation): leave once saved.
  await A.until(`return (await (await fetch('/api/songs/${song.id}')).json()).body===document.getElementById('src').value`, 10000);
  await A.go('/liedjes');
  await A.click('#sImport');
  await A.until(`return !!document.getElementById('imRaw')`);
  // Compare a no-hit draft and a cover before pasting the actual vocal chart.
  // Neither instrumental draft should leak a stale pair into the aligner.
  await A.ev(`const orig=window.fetch; window.lyricCalls=0;
    window.fetch=(url,options)=>{
      if(String(url).startsWith('https://lrclib.net/')) { window.lyricCalls++;return Promise.reject(new Error('unexpected lyric request')) }
      if(!String(url).endsWith('/chord-search')) return orig(url,options);
      const {artist}=JSON.parse(options.body);
      const cover={artist:'De Zeilers',title:'Wind',id:'cover',centiseconds:2000,changes:'0:E 500:D 1000:G',match:false};
      return Promise.resolve(Response.json({available:true,charts:artist==='Voorbeeld'?[cover]:[]}));
    }`);
  await A.click('[data-tab=Lookup]');
  await A.type('#imLookup [name=title]','Wind');
  await A.type('#imLookup [name=artist]','Zeewind');
  await A.click('#imChordFind');
  check(await A.until(`return document.getElementById('imChordHits').textContent.includes('Geen akkoorden in de open datasets')`),'align: catalog miss');
  await A.click('#imNoLyrics');
  await A.click('#imLoop summary');
  await A.type('#imVerse','Am F');
  await A.click('#imLoopApply');
  check(await A.ev(`return document.getElementById('imSheet').hidden && document.getElementById('imBody').value.includes('Am   F')`),'align: no vocal targets in a manual progression');
  await A.click('#imBack');
  await A.type('#imLookup [name=artist]','Voorbeeld');
  await A.click('#imChordFind');
  await A.until(`return !!document.querySelector('#imChordHits button')`);
  await A.click('#imChordHits button');
  check(await A.ev(`return !lyricCalls && document.getElementById('imHint').textContent.includes('Andere artiest') && document.getElementById('imSheet').hidden`),'align: instrumental cover review needs no words or lyric lookup');
  await A.click('#imBack');
  await A.click('[data-tab=Text]');
  const chart = 'Title: Wind\n\n[Couplet]\nAm F\nTegen de wind in, trappen maar door\nC G Am\nelke kilometer een kilo meer\nC G\ner staat een doos met brieven\n';
  await A.type('#imRaw', chart);
  await A.click('#imShow');
  check(await A.until(`return document.querySelectorAll('#imSheet .imPair.doubt').length===3`), 'import: every listed line is marked as a guess');
  // K84: the chord most likely wrong ("C" on the unstressed "er") carries a "?", and the summary says where to look.
  check(await A.ev(`const q=[...document.querySelectorAll('#imSheet .imPair b.q')];return q.length===1 && q[0].textContent==='C' && q[0].closest('.imPair').textContent.includes('er staat') && document.querySelector('#imSheet .row .small').textContent.includes('het akkoord met een vraagteken')`), 'import: the unsure chord has a "?" and the summary points to it', await A.ev(`return document.getElementById('imSheet').innerText`));
  check(await A.ev(`return document.getElementById('imBody').value.split('\\n')[3]==='Am                F' && document.getElementById('imBody').value.split('\\n')[5]==='C        G              Am'`), 'import: listed chords spread over the stressed syllables (F on "trap", G on "me", Am on "meer")', await A.ev(`return document.getElementById('imBody').value`));
  await shot('import-doubt');
  await A.click('#imSheet .imPair.doubt');
  check(await A.until(`return document.getElementById('alignDlg')?.open && document.querySelectorAll('#alignDlg .alChip.doubt').length===2`), 'import: Uitlijnen opens on the draft with the guessed chords striped');
  await A.ev(`document.getElementById('alignDlg').focus()`);
  await A.ev(`document.querySelector('#alignDlg .alChip[data-t="1"]').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,pointerId:9}));document.getElementById('alignDlg').dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:9}))`);
  await key('ArrowRight');
  check(await A.until(`return document.getElementById('imBody').value.split('\\n')[3]==='Am                    F'`), 'import: → moves F onto "pen" in the draft', await A.ev(`return document.getElementById('imBody').value.split('\\n')[3]`));
  await A.click('#alignDlg [data-a=close]');
  // Moving the "?" chord onto "staat" settles it: the "?" goes.
  await A.click('#imSheet .imPair[data-row="7"]');
  await A.until(`return document.getElementById('alignDlg')?.open`);
  await A.ev(`document.getElementById('alignDlg').focus()`);
  await A.ev(`document.querySelector('#alignDlg .alChip[data-t="0"]').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,pointerId:9}));document.getElementById('alignDlg').dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:9}))`);
  await key('ArrowRight');
  await A.click('#alignDlg [data-a=close]');
  check(await A.until(`return document.getElementById('imBody').value.split('\\n')[7].startsWith('   C') && !document.querySelector('#imSheet .imPair b.q')`), 'import: a moved chord loses its "?"', await A.ev(`return document.getElementById('imBody').value`));
  await A.click('#imSave');
  check(await A.until(`return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'').startsWith('/liedjes/') && document.getElementById('src').value.includes('Am                    F\\nTegen de wind')`), 'import: the corrected draft is saved as the new song');

  // One line longer than a phone can show, with three neighbouring
  // anchors and a deliberately long unbreakable word in the next preview.
  const words = 'Bij elke paal langs de weg tel ik de fietsen en bij de laatste stap ik op mijn eigen fiets naar huis';
  const wide = 'Title: De lange weg\n\n[Couplet]\nC D G\n'+words+'\nEm      A7\nIk zoek de achterwielreflectorenverpakkingsmachine naast het raam\n';
  const fixture = await A.ev(`return (await fetch('/api/songs',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({body:${JSON.stringify(wide)}})})).json()`);
  await A.go('/liedjes/'+fixture.id);
  await A.until(`return document.getElementById('src').value.includes('Bij elke paal')`);
  await A.ev('document.getElementById("src").setSelectionRange(0,0)');
  await editorTool(A,'Uitlijnen');
  await A.until(`return document.querySelectorAll('#alignDlg .alChip').length===3`);
  const fonts=[];
  for(const [w,h] of [[1920,1080],[1440,900],[1024,768],[820,1180],[390,844]]){
    await A.size(w,h);
    await sleep(180);
    const g=await A.ev(`const dlg=document.getElementById('alignDlg'),stage=dlg.querySelector('.alStage');
      const chips=[...dlg.querySelectorAll('.alChip')].map(e=>e.getBoundingClientRect());
      const rows=[...dlg.querySelectorAll('.alLine')];
      const preview=[...dlg.querySelectorAll('[data-li="0"] .alPreview span')].map(e=>e.textContent).join('');
      return {width:dlg.offsetWidth,rows:rows.length,font:parseFloat(getComputedStyle(rows[0]).fontSize),
        lanes:new Set(chips.map(r=>r.top)).size,preview,
        fits:[dlg,stage,...dlg.querySelectorAll('.alLine,.alLines,.alLines button,.alPreview')].every(e=>e.scrollWidth<=e.clientWidth+1),
        clear:chips.every((a,i)=>a.width>=40&&a.height>=40&&chips.slice(i+1).every(b=>a.right<=b.left||b.right<=a.left||a.bottom<=b.top||b.bottom<=a.top))}`);
    check(g.width>=w*.9&&g.fits&&g.clear&&g.preview===words,'Uitlijnen fits with full preview and separated targets at '+w,g);
    if(w===390)check(g.rows>1&&g.lanes>1,'phone wraps words and stacks neighbouring chords',g);
    fonts.push(g.font);
    await shot('uitlijnen-wrap-'+w);
  }
  check(fonts[0]>fonts.at(-1)&&fonts.at(-1)>=14,'type scales with available width',fonts);
  const target=await A.ev(`const t=document.querySelectorAll('#alignDlg .alLine')[1].querySelector('.alSyl');
    const r=t.getBoundingClientRect();return {x:r.left+3,y:r.top+r.height/2,col:+t.dataset.c}`);
  const startG=await chip(2);
  await mouse('mousePressed',startG);
  await mouse('mouseMoved',{x:target.x,y:target.y});
  await mouse('mouseReleased',{x:target.x,y:target.y},0);
  check((await row(3)).indexOf('G')===target.col,'drag to the next visual row keeps the original text column',await row(3));
  await A.click('#alignDlg [data-a=undo]');
  check((await row(3))==='C D G','one undo restores the entire wrapped line');
  await A.click('#alignDlg [data-a=close]');

  // A long sheet is different from one long line. The final verse has
  // the same heading as seven others. Jump there, nudge one chord, then
  // navigate elsewhere and undo without disturbing another verse.
  const lengthTest = 'Title: Langs de kade\n\n[Intro]\nC G Am\n\n' +
    Array.from({length:8},(_,part)=>'[Couplet]\n'+Array.from({length:24},(_,line)=>
      `C             G\nLangs de kade tel ik ${part+1} maal ${line+1} en de boten varen stil voorbij\n`).join('')).join('\n');
  const large = await A.ev(`return (await fetch('/api/songs',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({body:${JSON.stringify(lengthTest)}})})).json()`);
  await A.go('/liedjes/'+large.id);
  check(await A.until(`return document.getElementById('src').value.includes('8 maal 24')`),'the entire long sheet opened');
  const original = await src();
  const selectAt = (name,i) => A.ev(`const s=document.querySelector('#alignDlg [data-al-${name}]');s.focus();s.selectedIndex=${i};s.dispatchEvent(new Event('change',{bubbles:true}))`);
  for (const [w,h] of [[1440,900],[390,844]]) {
    await A.size(w,h);
    await A.ev('document.getElementById("src").setSelectionRange(0,0)');
    await editorTool(A,'Uitlijnen');
    check(await A.until(`const d=document.querySelector('#alignDlg[open]');return d?.querySelector('[data-al-section]')?.options.length===8&&d.querySelector('#alPurpose').textContent.includes('lettergreep')&&d.querySelector('#alPurpose').textContent.includes('Meespelen → Timing')`),'sung sections only, with the path to Timing at '+w);
    await selectAt('section',7);
    await selectAt('line',23);
    await sleep(180);
    const geometry = await A.ev(`const d=document.querySelector('#alignDlg'),stage=d.querySelector('.alStage'),list=d.querySelector('.alLines'),last=list.querySelector('[aria-selected=true]');
      const l=list.getBoundingClientRect(),r=last.getBoundingClientRect(),s=stage.getBoundingClientRect();
      const targets=['[data-al-section]','[data-al-line]','.alChip.sel','[data-a=r]','.alFoot [data-a=close]'].map(q=>{
        const el=d.querySelector(q),box=el.getBoundingClientRect(),x=box.left+box.width/2,y=box.top+box.height/2;
        return {q,ok:box.height>=44&&box.width>=44&&el.contains(document.elementFromPoint(x,y)),x,y};
      });
      return {targets,selected:last.dataset.li==='23'&&d.querySelector('[data-al-section]').selectedIndex===7,
        copies:new Set([...d.querySelectorAll('[data-a=copy]')].map(b=>b.textContent)).size,
        active:stage.textContent.includes('8 maal 24')&&document.activeElement?.matches('.alChip.sel'),
        follows:list.scrollHeight>list.clientHeight&&r.top>=l.top-1&&r.bottom<=l.bottom+1,
        fits:[d,list,stage,...d.querySelectorAll('.alWork,.alLine,.alJump,.alPreview,.alLines button')].every(e=>e.scrollWidth<=e.clientWidth+1),
        side:l.left>=s.right-1&&l.top<s.bottom};`);
    check(geometry.active&&geometry.copies===7&&geometry.selected&&geometry.follows&&geometry.fits&&geometry.side===(w===1440)&&geometry.targets.every(x=>x.ok),'last line is editable with its own bounded preview at '+w,{...geometry,targets:geometry.targets.filter(x=>!x.ok)});
    await shot('uitlijnen-long-'+w);
    const right = geometry.targets[3];
    await mouse('mousePressed',right); await mouse('mouseReleased',right,0);
    const expected = original.split('\n'), finalRow=expected.findIndex(x=>x.includes('8 maal 24'))-1;
    expected[finalRow]='      C       G';
    check(await src()===expected.join('\n'),'the visible nudge moves only the chord on the final line at '+w,await row(finalRow));
    await selectAt('section',0);
    await A.click('#alignDlg [data-a=undo]');
    check(await src()===original&&await A.ev(`return document.querySelector('#alignDlg .alStage').textContent.includes('8 maal 24')`),'undo restores the late verse and returns focus there at '+w);
    await A.click('#alignDlg .alFoot [data-a=close]');
    await A.until('return !document.getElementById("alignDlg")');
  }

  finish();
} catch (e) {
  finish(e);
}
