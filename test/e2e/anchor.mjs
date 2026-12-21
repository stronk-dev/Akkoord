// Browser test of chord anchoring (docs/ANCHORING.md): anchor ticks in the
// editor, Alt+arrow nudge (undoable), dragging a chord in the editor and on the
// rendered sheet (mouse and touch), drift protection while typing lyrics, and
// a transposed stage view that spreads the lyric instead of overlapping.
// usage: node test/e2e/anchor.mjs <baseURL> <invite>
import { toggleChordMove } from './editor-ui.mjs';
import { page as newPage, sleep, check, finish } from './cdp.mjs';
const [BASE, INV] = process.argv.slice(2);

const SONG = `Title: Anker
Key: C

[Couplet]
C     G
Hello world
G B
Ha-lo
`;

try {
  const A = await newPage(BASE);
  await A.size(1500, 950);
  await A.join(INV, 'Anna');
  const song = await A.ev(`return (await fetch('/api/songs',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({body:${JSON.stringify(SONG)}})})).json()`);
  check(song && song.id > 0, 'song created', song);
  await A.ev(`localStorage.setItem('akkoord.songs.view', JSON.stringify({edit:true,prev:true,tab:'text',list:false}))`);
  await A.go(`/liedjes/${song.id}`);
  await A.until(`return document.getElementById('src').value.includes('Hello world') && document.querySelectorAll('#pages .ak-c').length===4`);

  const src = () => A.ev(`return document.getElementById('src').value`);
  const row = async n => (await src()).split('\n')[n];
  const CH = 4, LY = 5; // rows of the first pair
  const caret = pos => A.ev(`const t=document.getElementById('src');t.focus();t.setSelectionRange(${pos},${pos})`);
  const posOf = async (r, c) => (await src()).split('\n').slice(0, r).reduce((a, l) => a + l.length + 1, 0) + c;
  const key = async (k, mods = 0) => {
    const code = { ArrowLeft: 37, ArrowRight: 39 }[k];
    await A.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code: k, windowsVirtualKeyCode: code, modifiers: mods });
    await A.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k, windowsVirtualKeyCode: code, modifiers: mods });
    await sleep(80);
  };

  // Ticks: one per chord, on the lyric character it belongs to.
  const ticks = await A.ev(`return [...document.querySelectorAll('#srcHl .h-a')].map(e=>e.textContent).join('')`);
  check(ticks === 'HwH-', 'editor: anchor ticks under each chord (H, w, H, -)', ticks);

  // Alt+→ on G: one character right; Ctrl/Cmd+Z undoes it.
  await caret(await posOf(CH, 6));
  await key('ArrowRight', 1);
  check(await row(CH) === 'C      G', 'Alt+→ moves the chord one character', await row(CH));
  check(await A.ev(`return [...document.querySelectorAll('#srcHl .h-a')].map(e=>e.textContent).join('')`) === 'HoH-', 'tick follows the chord');
  await A.ev(`document.execCommand('undo')`);
  check(await row(CH) === 'C     G', 'undo puts it back', await row(CH));
  // Alt+← from the lyric: the caret on a tick moves that chord.
  await caret(await posOf(LY, 6));
  await key('ArrowLeft', 1);
  check(await row(CH) === 'C    G', 'Alt+← on the lyric tick moves its chord', await row(CH));
  await A.ev(`document.execCommand('undo')`);

  // Drag C two columns right in the editor (mouse).
  const geo = await A.ev(`const t=document.getElementById('src'),r=t.getBoundingClientRect(),cs=getComputedStyle(t);
    const s=document.createElement('span');s.textContent='M'.repeat(100);s.style.cssText='position:absolute;white-space:pre;font:'+cs.font;document.body.append(s);const cw=s.getBoundingClientRect().width/100;s.remove();
    return {x:r.left+parseFloat(cs.paddingLeft),y:r.top+parseFloat(cs.paddingTop)-t.scrollTop,cw,lh:parseFloat(cs.lineHeight)}`);
  const at = (r, c) => ({ x: geo.x + (c + 0.5) * geo.cw, y: geo.y + (r + 0.5) * geo.lh });
  const mouse = async (type, p, buttons = 1) => A.send('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', buttons, clickCount: 1 });
  let p0 = at(CH, 0), p1 = at(CH, 2);
  await mouse('mousePressed', p0);
  for (let i = 1; i <= 4; i++) await mouse('mouseMoved', { x: p0.x + (p1.x - p0.x) * i / 4, y: p0.y });
  await mouse('mouseReleased', p1, 0);
  await sleep(100);
  check(await row(CH) === '  C   G', 'editor drag: C moves to "l", G stays on "w"', await row(CH));
  check(!(await A.ev(`return !!document.querySelector('.pop')`)), 'editor drag: no chord popover after a drag');
  const hover = p => A.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y, button: 'none', buttons: 0 });
  // Hovering a chord shows a pointer; a click (no move) opens the grip panel directly, no popover.
  await hover(at(CH, 2)); await sleep(50);
  check(await A.ev(`return getComputedStyle(document.getElementById('src')).cursor`) === 'pointer', 'editor: the cursor shows a chord is clickable');
  await hover(at(CH + 1, 0)); await sleep(50);
  await hover(at(CH, 2)); await sleep(400);
  check(await A.ev(`return document.querySelector('.pop b')?.textContent.startsWith('C')`), 'editor: hovering a chord previews its grip');
  await mouse('mousePressed', at(CH, 2)); await mouse('mouseReleased', at(CH, 2), 0);
  check(await A.until(`return !document.getElementById('insp').hidden && document.getElementById('inspT').textContent.startsWith('C')`), 'editor: a plain click opens the chord panel', await A.ev(`return [document.getElementById('insp').hidden, document.getElementById('inspT').textContent, !!document.querySelector('.pop')]`));
  check(!(await A.ev(`return !!document.querySelector('.pop')`)), 'editor: the click does not turn the preview into a popup');
  await A.ev(`document.getElementById('inspX').click()`); await sleep(150);

  // Drift protection: typing "big " before "world" keeps G on "world".
  check(await A.ev(`return localStorage.getItem('akkoord.ed.follow')===null`), 'first edit uses the default chord movement preference');
  await caret(await posOf(LY, 6));
  await A.send('Input.insertText', { text: 'big ' });
  await sleep(100);
  check(await row(LY) === 'Hello big world' && await row(CH) === '  C       G', 'typing before a chord moves it along', [await row(CH), await row(LY)]);
  await A.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
  await A.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
  await sleep(80);
  check(await row(LY) === 'Hello bigworld' && await row(CH) === '  C      G', 'backspace pulls it back', [await row(CH), await row(LY)]);
  // Off: the chord line is left alone.
  check(await toggleChordMove(A,true),'moving chords is on by default and can be turned off from More');
  await caret(await posOf(LY, 0));
  await A.send('Input.insertText', { text: 'O ' });
  await sleep(80);
  check(await row(CH) === '  C      G' && await row(LY) === 'O Hello bigworld', 'Volgen off: chords stay put', [await row(CH), await row(LY)]);
  check(await toggleChordMove(A,false),'re-enabling chord movement gives feedback and restores focus');
  check(await A.ev(`return localStorage.getItem('akkoord.ed.follow')`) === '1', 'Volgen setting kept on the device');
  await A.ev(`const t=document.getElementById('src');t.value=${JSON.stringify(SONG)};t.dispatchEvent(new Event('input'))`);
  await A.until(`return document.querySelectorAll('#pages .ak-c').length===4 && !document.querySelector('#pages .ak-c.ak-drag')`);
  await sleep(300);

  // Sheet drag (mouse): G to "Hel" on the page; the text changes and is saved.
  const chordBox = sym => A.ev(`const c=[...document.querySelectorAll('#pages .ak-cl[data-ln="4"] .ak-c')].find(c=>c.dataset.c===${JSON.stringify(sym)});c.scrollIntoView({block:'center'});const r=c.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2,cell:r.width/c.textContent.length}`);
  // A musician reading the same sheet can look up a grip without
  // writing a revision or moving the chord under a finger.
  check(await A.until(`return (await (await fetch('/api/songs/${song.id}')).json()).body===src.value`), 'the earlier editor steps are saved');
  const snapshot = () => A.ev(`const s=await (await fetch('/api/songs/${song.id}')).json();return JSON.stringify([src.value,s.body,s.rev,s.sheet])`);
  const original = await snapshot();
  await A.click('#pEditX');
  check(await A.until("return vSongs.dataset.edit==='0'&&pages.offsetWidth"), 'the sheet is open without Bewerken');
  await sleep(350);
  let b = await chordBox('G');
  await mouse('mouseMoved', b, 0);
  await mouse('mousePressed', b);
  for (let i = 1; i <= 6; i++) await mouse('mouseMoved', { x:b.x - b.cell * i, y:b.y });
  check(await A.ev("return !pages.classList.contains('ak-movable')&&!pages.querySelector('.ak-drag,.ak-tgt')"), 'reading has no grip drag affordance');
  await mouse('mouseReleased', { x:b.x - 6*b.cell, y:b.y }, 0);
  check(await snapshot() === original, 'the same gesture leaves source and saved chord positions untouched');
  await A.ev('getSelection()?.removeAllRanges()');
  b = await chordBox('C');
  await mouse('mousePressed', b); await mouse('mouseReleased', b, 0);
  check(await A.until(`return inspT.textContent==='C'&&!!document.querySelector('#chordLook svg')&&
    chordLook.textContent.includes('Voorstel uit de bibliotheek')&&chordLook.querySelector('[data-section-grip]')?.textContent==='Alleen in deze sectie'&&
    !document.querySelector('#inspB .gb,#inspB [data-o]')`),'a tap in reading mode shows the grip and its source without edit controls');
  await A.click('#chordLook [data-section-grip]');
  check(await A.until(`return !!document.querySelector('#inspB .gb')&&!!document.querySelector('#inspB [data-scope="1"].on')&&!document.querySelector('#chordLook')`), 'the direct section action opens the picker scoped to just this section');
  await A.click('#inspX');
  await sleep(800);
  check(await snapshot() === original, 'looking at the grip and closing the picker creates no song or grip revision');
  await A.click('#pEdit');
  check(await A.until("return vSongs.dataset.edit==='1'&&pages.offsetWidth"), 'Bewerken restores sheet editing');
  await sleep(350);
  b = await chordBox('G');
  await mouse('mousePressed', b);
  for (let i = 1; i <= 6; i++) await mouse('mouseMoved', { x: b.x - 6 * b.cell * i / 6, y: b.y });
  check(await A.ev(`return !!document.querySelector('#pages .ak-c.ak-drag')`), 'sheet drag: the chord follows the pointer');
  await mouse('mouseReleased', { x: b.x - 6 * b.cell, y: b.y }, 0);
  check(await A.until(`return document.getElementById('src').value.split('\\n')[4]==='C G'`), 'sheet drag (mouse): G moves to "llo" in the text', await row(CH));
  check(await A.until(`return (await (await fetch('/api/songs/${song.id}')).json()).body.includes('C G\\nHello world')`), 'sheet drag: saved as a normal edit');
  check(await A.ev(`return document.getElementById('inspT').textContent!=='G'`), 'sheet drag: the grip panel did not open');

  // Sheet drag (touch, iPad): G from "llo" a little over four letters right snaps onto the next syllable, "world".
  // (Chrome used to cancel this touch: sheetdrag.ts must preventDefault the touchmove once a drag is on.)
  await A.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await chordBox('G'); await sleep(400); // let scrollIntoView settle: a touch during a scroll is cancelled
  b = await chordBox('G'); await sleep(100);
  const tp = x => [{ x, y: b.y, id: 1 }];
  await A.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: tp(b.x) });
  for (let i = 1; i <= 6; i++) { await A.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: tp(b.x + 4.4 * b.cell * i / 6) }); await sleep(16) }
  await A.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  check(await A.until(`return document.getElementById('src').value.split('\\n')[4]==='C     G'`), 'sheet drag (touch): G snaps one syllable right, onto "world"', await row(CH));
  await A.send('Emulation.setTouchEmulationEnabled', { enabled: false });

  // Transposed on stage: names grow, the lyric is spread apart; nothing overlaps.
  await A.click('#sStage');
  await A.until(`return !document.getElementById('stage').hidden && document.querySelectorAll('#stage .ak-c').length===4`);
  await A.click('#stageUp');
  const lines = await A.until(`const rows=[...document.querySelectorAll('#stage .ak-cl')];if(!rows.length||!rows[0].textContent.includes('#')&&!rows[0].textContent.includes('b'))return null;
    return rows.map(r=>({c:r.textContent,l:r.nextElementSibling.textContent,f:r.nextElementSibling.querySelectorAll('.ak-f').length}))`);
  const second = lines && lines[1];
  check(second && /^(G#|Ab) C$/.test(second.c) && second.l.startsWith('Ha-') && second.f === 1, 'stage +1: G# over "Ha", C still over "lo" (word spread)', lines);
  check(second && second.l === 'Ha--lo' && second.c.indexOf('C') === 3, 'stage +1: C still on the "-" of "Ha-lo", the word spread with a filler', second);
  check(await A.ev(`return document.getElementById('src').value.includes('G B\\nHa-lo')`), 'stage transpose never touches the text');
  await A.click('#stageX');

  // Leave only once the touch-dragged text is saved: a dirty song asks before unload, which stalls the navigation.
  await A.until(`return (await (await fetch('/api/songs/${song.id}')).json()).body===document.getElementById('src').value`, 10000);
  // Papier, Pagina: a short song grows to fill its page instead of sitting in the top-left corner.
  const short = await A.ev(`return await (await fetch('/api/songs',{method:'POST',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({body:'Titel: Kort\\n\\n[Couplet]\\nC         G\\nEen korte regel hier\\nAm        F\\nen nog een regel daar'})})).json()`);
  await A.go(`/liedjes/${short.id}`); await sleep(600);
  await A.click('#pLay'); await A.click('#pTabPaper'); await sleep(300);
  await A.ev(`document.querySelector('#pFit [data-pf=page]')?.click()`); await sleep(400);
  const fill = await A.ev(`const p=document.querySelector('#pages .pw:not([hidden])').getBoundingClientRect();let mx=0;document.querySelectorAll('#pages .pw:not([hidden]) .ak-b').forEach(e=>{mx=Math.max(mx,e.getBoundingClientRect().right-p.left)});return {w:mx/p.width,info:document.getElementById('pInfo').textContent}`);
  check(fill.w > 0.6 && !/· 16pt/.test(fill.info), 'papier: a short song fills its page (no 16pt cap)', fill);

  finish();
} catch (e) {
  finish(e);
}
