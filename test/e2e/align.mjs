// Browser test of lyric/chord alignment (docs/ANCHORING.md §6): sheet drag
// snaps to syllables (mouse on desktop, touch on iPad), the chord context
// menu, the Uitlijnen mode (keyboard nudge by syllable and letter, chip drag,
// tap-to-place, whole line, copy verse 1 to verse 2, undo/redo, phone touch),
// each change saved as a revision on its base (a stale base shows the
// conflict instead of overwriting), and an import whose guessed placements
// are marked and fixed in Uitlijnen before saving.
// usage: node test/e2e/align.mjs <baseURL> <invite>
import { page as newPage, sleep, check, finish } from './cdp.mjs';
const [BASE, INV] = process.argv.slice(2);
const SHOTS = process.env.SHOTS; // optional folder for screenshots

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

  // Sheet drag (touch, iPad width): D over "wordt" one syllable right onto "grauw".
  await A.size(1024, 1366);
  await A.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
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
  await A.ev(`document.getElementById('edAlign').click()`);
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
  check(await A.until("return document.getElementById('src').clientHeight>=180"), 'small phone: enough room to edit multiple lines');
  await A.click('#edMore');
  check(await A.ev("return document.getElementById('edSec').offsetWidth>=90 && document.getElementById('edNote').offsetWidth>0"), 'small phone: section and note tools usable together');
  await A.click('#edMore');
  await A.click('#gripTab');
  check(await A.until("const row=document.querySelector('#gm tbody tr'), head=document.querySelector('#gm th.sym'); return row && head.offsetHeight<55 && row.getBoundingClientRect().top<innerHeight-100"), 'small phone: grip column labels and first row visible together');
  await A.click('#pEditX');
  await A.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  await A.size(1500, 950);

  // Import: chords listed above the words are spread over the syllables and marked as guesses; fix one in Uitlijnen.
  // A dirty song asks before unload (stalls the navigation): leave once saved.
  await A.until(`return (await (await fetch('/api/songs/${song.id}')).json()).body===document.getElementById('src').value`, 10000);
  await A.go('/liedjes');
  await A.click('#sImport');
  await A.until(`return !!document.getElementById('imRaw')`);
  const chart = 'Title: Wind\n\n[Couplet]\nAm F\nTegen de wind in, trappen maar door\nC G Am\nelke kilometer een kilo meer\n';
  await A.type('#imRaw', chart);
  await A.click('#imShow');
  check(await A.until(`return document.querySelectorAll('#imSheet .imPair.doubt').length===2`), 'import: both listed lines are marked as guesses');
  check(await A.ev(`return document.getElementById('imBody').value.split('\\n')[3]==='Am                    F'`), 'import: listed chords spread over the syllables (F on "pen")', await A.ev(`return document.getElementById('imBody').value`));
  await shot('import-doubt');
  await A.click('#imSheet .imPair.doubt');
  check(await A.until(`return document.getElementById('alignDlg')?.open && document.querySelectorAll('#alignDlg .alChip.doubt').length===2`), 'import: Uitlijnen opens on the draft with the guessed chords striped');
  await A.ev(`document.getElementById('alignDlg').focus()`);
  await A.ev(`document.querySelector('#alignDlg .alChip[data-t="1"]').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,pointerId:9}));document.getElementById('alignDlg').dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:9}))`);
  await key('ArrowLeft');
  check(await A.until(`return document.getElementById('imBody').value.split('\\n')[3]==='Am                F'`), 'import: ← moves F onto "trap" in the draft', await A.ev(`return document.getElementById('imBody').value.split('\\n')[3]`));
  await A.click('#alignDlg [data-a=close]');
  await A.click('#imSave');
  check(await A.until(`return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'').startsWith('/liedjes/') && document.getElementById('src').value.includes('Am                F\\nTegen de wind')`), 'import: the corrected draft is saved as the new song');

  finish();
} catch (e) {
  finish(e);
}
