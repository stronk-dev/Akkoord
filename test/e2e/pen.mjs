import { songAction } from './song-actions.mjs';
// P55. A stylus (Apple Pencil, S Pen) is a first-class input: the browser sends it as
// PointerEvents with pointerType 'pen', and iPadOS fires no contextmenu on a long
// press. Journey: a guitarist on a tablet, pencil in hand, taps a chord (grips),
// taps a section header (the section panel), long-presses a line and a header
// (their menus), draws with Tekenen (pressure sets the width; a resting hand does
// nothing while the pen draws; the page claims the touches so iPadOS Scribble cannot
// swallow the stroke), and turns pages on Podium by swiping or tapping the edge.
// Every pen event here is CDP Input.dispatchMouseEvent with pointerType 'pen'.
// P58: outside Tekenen the pen draws without a mode, also on Podium; a tap stays a tap and a
// hold opens the menu; a finger scrolls and turns pages; a palette comes beside the tip on
// hover or first contact and fades after 4 s; a still hover brings it to the tip; two fingers
// undo, three redo; the gum erases one stroke or locks; the eraser end and barrel erase.
// P58b: the live stroke is drawn on a canvas and goes into the SVG at the lift; every coalesced
// point is saved and no predicted one; a pen circle at Podium's edge turns no page; a long press
// on a chord or a line opens Akkoord/Regel aanpassen, which opens the editor at that line.
// E93: a bandmate's private pen goes with him when he is made aanhang (Ik → Eigen aantekeningen).
import { page, check, finish, sleep } from './cdp.mjs';
import { readFileSync } from 'node:fs';
const [base, invite, second] = process.argv.slice(2);
let p = await page(base); // let: a fresh tab after emulated multi-touch (see freshTab)
const shot = async name => { if (process.env.E2E_SHOTS) await p.shot(process.env.E2E_SHOTS + '/pen-' + name + '.png') };
const song = `Title: Potlood
Key: Am

[Couplet 1]
Am        F
Regen op het dak
C         G
valt zacht op straat

[Refrein]
F         G
Laat maar komen
Am        F
alles wat er komt
` + Array.from({ length: 14 }, (_, i) => `\n[Coda ${i}]\nAm7    Dmaj7\nla la la la la la la\nC   G   F\nla la la la\n`).join('');

const pen = (type, x, y, o = {}) => p.send('Input.dispatchMouseEvent', {
  type, x, y, pointerType: 'pen', clickCount: 1,
  button: o.hover ? 'none' : (o.button ?? 'left'), buttons: o.hover || type === 'mouseReleased' ? 0 : (o.buttons ?? 1),
  force: o.hover || type === 'mouseReleased' ? 0 : (o.force ?? 0.5),
});
const penPress = async (x, y) => { await pen('mousePressed', x, y); await sleep(60); await pen('mouseReleased', x, y) };
const penTap = async (x, y) => { await pen('mouseMoved', x, y, { hover: true }); await penPress(x, y) };
const penHold = async (x, y, ms = 750) => { await pen('mouseMoved', x, y, { hover: true }); await pen('mousePressed', x, y); await sleep(ms); await pen('mouseReleased', x, y) };
// The element in view, then a point inside it (dx from its left edge, or its middle).
const at = (el, dx) => p.until(`const e=${el};if(!e)return;e.scrollIntoView({block:'center'});
  await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
  const r=e.getBoundingClientRect();if(!r.height)return;return {x:r.left+${dx == null ? 'r.width/2' : dx},y:r.top+r.height/2}`, 3000);
const esc = async () => { await p.ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))"); await sleep(250) };
// A tap beside an open menu closes it (a menu opened by a press has no keyboard focus for Esc).
const outside = async () => { await p.ev(`document.body.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerType:'pen'}))`); await sleep(250) };
const header = name => `[...document.querySelectorAll('#pages .ak-sh[data-hr]')].find(h=>h.textContent.startsWith(${JSON.stringify(name)}))`;
const lyric = text => `[...document.querySelectorAll('#pages .ak-ly')].find(x=>x.textContent.includes(${JSON.stringify(text)}))`;
// The palette (P58) comes on every pen hover; the older steps tap elsewhere, so it is put away between them.
const hidePal = () => p.ev(`const e=document.getElementById('penPal');if(e)e.hidden=true`);
const palUp = `const e=document.getElementById('penPal');return !!e&&!e.hidden&&!e.classList.contains('fade')`;
// Words on the palette's buttons that do not fit ("Mijn laag" cut to "Mijn laa"): their text, empty when all fit.
// The palette's layer buttons (E85) show icons only; their words are a hidden label, not text on the button.
const palClipped = () => p.ev(`return [...document.querySelectorAll('#penPal button:not([data-target])')].filter(b=>b.getClientRects().length&&b.textContent.trim()&&b.scrollWidth>b.clientWidth+1).map(b=>({text:b.textContent.trim(),scroll:b.scrollWidth,client:b.clientWidth}))`);
// Keep the initial aim. Re-measuring to choose the tap point after hover
// would hide a sheet refit caused by the palette appearing.
const sheetTap = async (target, dx) => {
  const pt = await at(target, dx);
  if (!pt) throw Error('pen target missing: ' + target);
  const measure = () => p.ev(`const e=${target}, hit=document.elementFromPoint(${pt.x},${pt.y});
    const box=n=>{const r=n?.getBoundingClientRect();return r&&[r.x,r.y,r.width,r.height].map(Math.round)};
    return {aimed:e?.contains(hit), hit:hit?.id || hit?.getAttribute('class') || hit?.tagName,
      target:box(e), pages:box(document.getElementById('pages')), palette:box(document.getElementById('penPal')),
      reserved:getComputedStyle(document.querySelector('body>main')).getPropertyValue('--reserved')}`);
  const before = await measure();
  await pen('mouseMoved', pt.x, pt.y, { hover: true });
  await p.ev(`await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r))))`);
  const hover = await measure();
  await penPress(pt.x, pt.y);
  return { pt, before, hover };
};
const chordF = `[...document.querySelectorAll('#pages [data-sec="Refrein"] .ak-c')].find(c=>c.dataset.c==='F')`;

try {
  await p.join(invite, 'Noor');
  await p.size(1024, 768); await sleep(250);
  const id = await p.ev(`const r=await fetch('/api/songs',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({body:${JSON.stringify(song)}})});return (await r.json()).id`);
  await p.ev("localStorage.setItem('akkoord.songs.view',JSON.stringify({sheet:'screen',edit:false,prev:true}));localStorage.removeItem('akkoord.penHint')");
  // E85 (P61 C): a bandmate on the same song, listening on the live channel while Noor draws.
  const q = await page(base);
  await q.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__live=[];const E=window.EventSource;if(E)window.EventSource=class extends E{constructor(...a){super(...a);this.addEventListener('message',e=>window.__live.push(e.data))}}` });
  await q.join(second, 'Bram');
  await q.go('/liedjes/' + id);
  await q.until(`return !!${header('Refrein')}`);
  await p.send('Page.bringToFront');
  await p.go('/liedjes/' + id);
  check(await p.until(`return !!${header('Refrein')}`), 'the sheet is drawn');
  await p.ev(`window.__pt=[];addEventListener('pointerdown',e=>__pt.push(e.pointerType),true)`);

  // 1. A pen tap on a chord opens its grips, the same as a finger or a click.
  const chordTap = await sheetTap(chordF);
  check(chordTap.before.aimed && chordTap.hover.aimed && chordTap.hover.palette?.[2]>0 &&
    chordTap.before.reserved===chordTap.hover.reserved, 'showing the pen palette leaves the chord under the tip', chordTap);
  check((await p.ev('return __pt')).includes('pen'), 'the browser reports the stylus as pointerType pen', await p.ev('return __pt'));
  check(await p.until(`return !!document.querySelector('#inspB #chordLook svg')`, 3000), 'a pen tap on a chord opens its grip diagram', chordTap);
  await sleep(300);
  check(await p.ev(`return !document.querySelector('#pages svg.ak-ink path[data-id]')&&!/Tekenen met je pen/.test(document.getElementById('toast').textContent)`),
    'a pen tap draws nothing and no longer asks to choose Tekenen first (P58)');
  await esc(); await hidePal(); await p.ev(`document.getElementById('toast').hidden=true;if(!document.getElementById('insp').hidden)document.getElementById('inspX').click()`); await sleep(200);

  // 2. A pen tap on a section header opens the section panel.
  const sectionTap = await sheetTap(header('Refrein'), 10);
  const pan = await p.until(`const b=document.getElementById('secBar');return b&&!b.hidden&&b.querySelector('.sb-n')?.textContent`, 3000);
  check(pan === 'Refrein' && sectionTap.hover.aimed, 'a pen tap on a section header opens its section panel', { pan, ...sectionTap });
  await shot('section-1024');
  await esc(); await hidePal();
  if (await p.ev(`return !!document.querySelector('#secBar:not([hidden])')`)) { const pt = await at(header('Refrein'), 10); await penTap(pt.x, pt.y); await sleep(200) }
  await hidePal();

  // 3. A pen long press on a line opens the sheet's menu (iPadOS gives the pencil no contextmenu), and its release does not also tap.
  let pt = await at(lyric('Laat maar komen'), 6);
  await penHold(pt.x, pt.y);
  const lm = await p.until(`const c=document.querySelector('.ctx');if(!c)return;return [...c.querySelectorAll('button .mi-l')].map(b=>b.firstChild.textContent)`, 3000);
  check(lm && ['Op mijn werklijst', 'Grepen in de tabel'].every(x => lm.includes(x)), 'a pen long press on a line opens its menu', lm);
  await sleep(300);
  check(await p.ev(`return document.querySelectorAll('.ctx').length===1`), 'the release that ends the long press leaves the one menu open');
  check(await p.ev(`return !document.querySelector('#pages svg.ak-ink path[data-id]')`), 'a pen hold draws nothing');
  await outside(); await hidePal();

  // 4. A pen long press on a header: the same section panel, as with a finger.
  pt = await at(header('Refrein'), 10);
  await penHold(pt.x, pt.y);
  check(await p.until(`const b=document.querySelector('#secBar:not([hidden])');return b&&!document.querySelector('.ctx')&&b.querySelector('.sb-n')?.textContent==='Refrein'&&b.querySelectorAll('.sb-tile').length===4&&b.textContent.includes('Tab hieronder')`),'a pen hold opens the same reading panel as a tap');
  await sleep(150);
  await outside();
  if (await p.ev(`return !!document.querySelector('#secBar:not([hidden])')`)) await esc();
  const left = await p.ev(`return [...document.querySelectorAll('.ctx')].map(c=>c.textContent.slice(0,60))`);
  check(!left.length, 'a tap beside it closes the menu, and the long press opened only one', left);
  await hidePal();

  // 5. Tekenen: the pen draws, pressure sets the width, the page claims the touches (Scribble), a resting palm does nothing.
  await songAction(p,'ink');
  check(await p.until(`return !document.getElementById('inkBar').hidden&&document.body.classList.contains('inking')`, 2000), 'Tekenen is on');
  const layerSeg = await p.ev(`const b=document.getElementById('inkBar'),on=b.querySelector('[data-target].on');return {on:on?.dataset.target, label:on?.textContent.trim(), band:!!b.querySelector('[data-target=band]')}`);
  check(layerSeg.on === 'priv' && layerSeg.label === 'Alleen ik' && layerSeg.band, 'E85: the pen starts on Alleen ik, Band one tap away', layerSeg);
  // Wait until the pen bar's room is reserved and the sheet refitted, then aim at a live line.
  await p.until(`const bar=document.getElementById('inkBar'),r=parseFloat(getComputedStyle(document.querySelector('body>main')).getPropertyValue('--reserved'));return bar.offsetHeight&&r>=bar.offsetHeight`, 3000);
  await sleep(300);
  pt = await p.until(`const e=${lyric('Regen op het dak')};if(!e)return;e.scrollIntoView({block:'center'});
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    const r=e.getBoundingClientRect(),x=r.left+4,y=r.top+r.height/2,h=document.elementFromPoint(x,y);window.__hit=h&&(h.id||h.className)+' in '+(h.closest('[id]')?.id);if(!e.isConnected||!r.height||!h?.closest('#pages .ak-page'))return;return {x,y}`, 3000);
  check(!!pt, 'a line of the sheet is in reach of the pen', await p.ev(`return [window.__hit, document.getElementById('insp')?.hidden, document.getElementById('secBar')?.hidden, !!document.querySelector('.ctx')]`));
  await p.ev(`window.__ev=[];for(const t of ['pointerdown','pointermove','pointerup','pointercancel','lostpointercapture'])addEventListener(t,e=>{if(__ev.length<40)__ev.push(t+':'+e.pointerType+':'+(e.target.className?.baseVal??e.target.className))},true)`);
  const scrollEl = `(()=>{for(let e=document.querySelector('#pages .ak-page');e;e=e.parentElement){const o=getComputedStyle(e).overflowY;if((o==='auto'||o==='scroll')&&e.scrollHeight>e.clientHeight)return e}return document.scrollingElement})()`;
  await pen('mouseMoved', pt.x, pt.y, { hover: true });
  await pen('mousePressed', pt.x, pt.y, { force: 0.9 });
  for (let i = 1; i <= 6; i++) await pen('mouseMoved', pt.x + i * 14, pt.y + (i % 2 ? 3 : -3), { force: 0.9 });
  const palm = await p.ev(`const pg=document.querySelector('#pages .ak-page'),s=${scrollEl},y0=s.scrollTop;
    const o={bubbles:true,cancelable:true,pointerType:'touch',pointerId:77,isPrimary:false,clientX:${pt.x + 30},clientY:${pt.y + 120}};
    pg.dispatchEvent(new PointerEvent('pointerdown',o));pg.dispatchEvent(new PointerEvent('pointermove',{...o,clientY:${pt.y - 80}}));pg.dispatchEvent(new PointerEvent('pointerup',o));
    let claimed=null;if(typeof TouchEvent==='function'){const t=new TouchEvent('touchmove',{bubbles:true,cancelable:true});pg.dispatchEvent(t);claimed=t.defaultPrevented}
    return {moved:s.scrollTop-y0,claimed}`);
  await pen('mouseReleased', pt.x + 84, pt.y);
  check(palm.moved === 0, 'while the pen draws, a resting hand neither scrolls nor draws', palm);
  check(palm.claimed !== false, 'in Tekenen the page claims touch moves, so iPadOS Scribble cannot take the pencil', palm);
  const ink = await p.until(`const l=await (await fetch('/api/ink/${id}')).json();return l.length&&l[0].strokes.length&&l`, 5000);
  const st = ink?.[0]?.strokes;
  check(st?.length === 1 && st[0].tool === 'pen', 'the pen stroke is saved (one stroke, the palm added none)', { st, pt, ev: await p.ev('return __ev') });
  check(st?.[0]?.w > 0.15, 'a firm pencil draws a wider line than the default (pressure)', st?.[0]?.w);
  check(ink?.[0]?.private === true && ink[0].layer === -1, 'E85: the stroke is on the private layer', ink?.[0] && { layer: ink[0].layer, private: ink[0].private });
  {
    await sleep(800);
    const sid = st?.[0]?.id ?? 'none';
    const other = await q.ev(`const i=await (await fetch('/api/ink/${id}')).text();
      return {ink:i.includes(${JSON.stringify(sid)})||i.includes('"private"'), dom:!!document.querySelector('#pages svg.ak-ink path[data-id=${JSON.stringify(sid)}]'),
        live:(window.__live||[]).filter(d=>d.includes('ink-live')||d.includes(${JSON.stringify(sid)})||d.includes('/private')).length}`);
    check(!other.ink && !other.dom && !other.live, 'E85: a bandmate receives no private stroke: not in the ink, on the sheet or as a live preview', other);
  }
  await shot('ink-1024');

  // 5b. J35: in Tekenen a finger draws as well as the pen and the mouse, also after the pen
  // drew (above), and every stroke is on the sheet right after it is lifted (no reload),
  // also a quick dash, a dot, and a stroke the browser cancels (Safari on a palm or scroll).
  await p.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  const mouse = (type, x, y) => p.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
  const touch = (type, x, y) => p.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' || type === 'touchCancel' ? [] : [{ x, y, id: 1, radiusX: 4, radiusY: 4, force: 0.5 }] });
  const dev = {
    mouse: { down: (x, y) => mouse('mousePressed', x, y), move: (x, y) => mouse('mouseMoved', x, y), up: (x, y) => mouse('mouseReleased', x, y) },
    pen: { down: async (x, y) => { await pen('mouseMoved', x, y, { hover: true }); await pen('mousePressed', x, y) }, move: (x, y) => pen('mouseMoved', x, y), up: (x, y) => pen('mouseReleased', x, y) },
    touch: { down: (x, y) => touch('touchStart', x, y), move: (x, y) => touch('touchMove', x, y), up: (x, y) => touch('touchEnd', x, y), cancel: (x, y) => touch('touchCancel', x, y) },
  };
  // What the sheet shows right now: saved strokes drawn, and leftover live strokes.
  const drawn = () => p.ev(`const s=document.querySelectorAll('#pages svg.ak-ink path[data-id]');return {n:s.length,live:document.querySelectorAll('#pages svg.ak-ink [data-live],#pages canvas.ak-ink-live:not([hidden])').length,ids:[...s].map(e=>e.dataset.id)}`);
  // Does a drawn path cover the client point (x, y)? Checked the frame after the lift.
  const covers = (x, y) => p.ev(`await new Promise(r=>requestAnimationFrame(r));
    return [...document.querySelectorAll('#pages svg.ak-ink path[data-id]')].some(e=>{const r=e.getBoundingClientRect();return r.width+r.height>0&&${x}>=r.left-8&&${x}<=r.right+8&&${y}>=r.top-8&&${y}<=r.bottom+8})`);
  const target = el => p.until(`const e=${el};if(!e)return;e.scrollIntoView({block:'center'});
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    const r=e.getBoundingClientRect(),x=r.left+8,y=r.top+r.height/2,h=document.elementFromPoint(x,y);if(!e.isConnected||!r.height||!h?.closest('#pages .ak-page'))return;return {x,y}`, 3000);
  const lyricN = n => `[...document.querySelectorAll('#pages .ak-ly')].filter(x=>x.textContent.trim())[${n}]`;
  const chordRow = `document.querySelector('#pages [data-sec="Refrein"] .ak-cl')`;
  const kinds = [
    ['a line', 'line', lyricN(0), 6], ['a chord row', 'chords', chordRow, 6], ['a section header', 'header', header('Refrein'), 6],
    ['a quick dash', 'dash', lyricN(2), 1], ['a dot', 'dot', lyricN(3), 0], ['a cancelled stroke', 'cancel', lyricN(4), 5],
  ];
  const fails5b = [];
  await p.ev(`addEventListener('pointerdown',e=>{window.__lastPid=e.pointerId},true)`);
  let total = (await drawn()).n;
  for (const type of ['touch', 'pen', 'mouse']) {
    for (const [label, tag, el, moves] of kinds) {
      const at0 = await target(el);
      if (!at0) { fails5b.push(`${type} ${tag}: no target`); continue }
      const d = dev[type];
      await d.down(at0.x, at0.y);
      for (let i = 1; i <= moves; i++) await d.move(at0.x + i * 10, at0.y + (i % 2 ? 2 : -2));
      const xe = at0.x + moves * 10;
      if (tag === 'cancel') {
        // Safari ends a stroke with pointercancel when a palm or a scroll gesture interferes.
        if (d.cancel) await d.cancel(xe, at0.y);
        else await p.ev(`const pg=document.elementFromPoint(${xe},${at0.y}).closest('.ak-page');const id=window.__lastPid;pg.dispatchEvent(new PointerEvent('pointercancel',{bubbles:true,pointerId:id,pointerType:${JSON.stringify(type)}}))`);
        if (!d.cancel) await d.up(xe, at0.y); // the device lifts anyway (a cancelled touch is already over)
      } else await d.up(xe, at0.y);
      const now = await drawn(), hit = await covers(at0.x, at0.y);
      if (now.n !== total + 1 || !hit || now.live) fails5b.push(`${type} ${tag}: shown ${now.n - total}, covers ${hit}, live left ${now.live}`);
      total = now.n;
      void label;
    }
  }
  check(!fails5b.length, 'Tekenen: finger, pen and mouse strokes all show on the sheet right after they are lifted (lines, chord rows, headers, a dash, a dot, a cancelled stroke)', fails5b);
  // Another device of the band saves ink (a live "changed") while this stroke still waits to be saved.
  {
    const at0 = await target(lyricN(1));
    await dev.pen.down(at0.x, at0.y);
    for (let i = 1; i <= 5; i++) await dev.pen.move(at0.x + i * 10, at0.y + 2);
    await dev.pen.up(at0.x + 50, at0.y + 2);
    await p.ev(`const l=await (await fetch('/api/ink/${id}')).json(),b=l.find(x=>x.layer===0);
      await fetch('/api/ink/${id}/0',{method:'PUT',headers:{'X-Akkoord':'1','X-Akkoord-Client':'elders','Content-Type':'application/json'},body:JSON.stringify({base:b?.rev??0,strokes:[...(b?.strokes??[]),{id:'elders1',tool:'pen',w:0.09,s:'Coda 3',o:0,k:'',p:[[0,0],[2,0]]}]})})`);
    await sleep(1200); // the live reload has come in, and the stroke's own save is due
    const now = await drawn(), hit = await covers(at0.x, at0.y);
    check(now.n === total + 2 && hit, 'a stroke stays on the sheet when another device saves ink before its own save (live reload)', { shown: now.n - total, of: 2, hit });
    total = now.n;
  }
  await p.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  const saved5b = await p.until(`const l=await (await fetch('/api/ink/${id}')).json();const n=l.reduce((a,x)=>a+x.strokes.length,0);return n===${total}&&n`, 6000);
  check(saved5b === total, 'every stroke shown is saved', { saved5b, total });
  await p.go('/liedjes/' + id);
  check(await p.until(`return document.querySelectorAll('#pages svg.ak-ink path[data-id]').length===${total}`, 6000), 'after a reload the sheet shows the same strokes', { total, now: await p.ev(`return document.querySelectorAll('#pages svg.ak-ink path[data-id]').length`) });
  await songAction(p,'ink'); await sleep(200);
  await p.click('#inkBar [data-a=close]'); await sleep(200);

  // 5d. B10, latency: while the pen is down the stroke is on the live canvas (not rewritten in the
  // SVG each move); at the lift it is in the SVG and the canvas is cleared. Every coalesced point
  // is in the saved stroke; the predicted tail is drawn but never saved.
  {
    const strokes = async () => (await p.ev(`return (await (await fetch('/api/ink/${id}')).json()).flatMap(l=>l.strokes)`));
    const before = new Set((await strokes()).map(x => x.id));
    const newest = async () => { const all = await strokes(); return all.filter(x => !before.has(x.id)) };
    await hidePal();
    const z0 = await target(lyricN(6));
    await p.ev(`window.__co=0;window.__coL=e=>{if(e.pointerType==='pen'&&e.buttons)window.__co+=(e.getCoalescedEvents?.().length||1)};addEventListener('pointermove',__coL,true)`);
    const svg0 = await p.ev(`return document.querySelectorAll('#pages svg.ak-ink path').length`);
    await pen('mouseMoved', z0.x, z0.y, { hover: true });
    await pen('mousePressed', z0.x, z0.y);
    for (let i = 1; i <= 14; i++) await pen('mouseMoved', z0.x + i * 12, z0.y + (i % 2 ? 9 : -9));
    const mid = await p.ev(`const c=document.querySelector('#pages canvas.ak-ink-live:not([hidden])');return {canvas:!!c,n:+(c?.dataset.n||0),svg:document.querySelectorAll('#pages svg.ak-ink path').length,live:document.querySelectorAll('#pages svg.ak-ink [data-live]').length}`);
    await pen('mouseReleased', z0.x + 14 * 12, z0.y - 9);
    await sleep(150);
    const after = await p.ev(`return {canvas:document.querySelectorAll('#pages canvas.ak-ink-live:not([hidden])').length,svg:document.querySelectorAll('#pages svg.ak-ink path').length,n:+(document.querySelector('#pages canvas.ak-ink-live')?.dataset.n||0)}`);
    const co = await p.ev(`removeEventListener('pointermove',__coL,true);return __co`);
    check(mid.canvas && mid.svg === svg0 && !mid.live, 'B10: while the pen is down the stroke is on the live canvas, the SVG is untouched', { mid, svg0 });
    check(!after.canvas && after.svg === svg0 + 1, 'B10: at the lift the stroke is in the SVG and the live canvas is cleared', after);
    let fresh = null;
    for (let i = 0; i < 20 && !(fresh = (await newest())[0]); i++) await sleep(250);
    check(fresh && fresh.p.length === 1 + co && after.n === 1 + co, 'B10: the saved stroke has the down point plus every coalesced point', { saved: fresh?.p.length, coalesced: co, live: after.n });
    before.add(fresh?.id);

    // Synthetic moves carry coalesced and predicted points (CDP input has no predictions to set).
    const z1 = await target(lyricN(8));
    const syn = await p.ev(`const x0=${z1.x},y0=${z1.y},t=document.elementFromPoint(x0,y0),o={bubbles:true,cancelable:true,composed:true,pointerType:'pen',pointerId:92,isPrimary:true,buttons:1,button:0,pressure:0.5};
      const ev=(type,x,y,extra={})=>new PointerEvent(type,{...o,clientX:x,clientY:y,...extra});
      t.dispatchEvent(ev('pointerdown',x0,y0));
      let x=x0,live=0,pred=0;const P=[];
      for(let m=0;m<3;m++){
        const co=[];for(let i=0;i<3;i++){x+=12;co.push(ev('pointermove',x,y0+(co.length%2?9:-9),{button:-1}))}
        const pr=[ev('pointermove',x+6,y0-5,{button:-1}),ev('pointermove',x+12,y0-1,{button:-1})];P.push(...pr.map(e=>[e.clientX,e.clientY]));
        t.dispatchEvent(ev('pointermove',x,co[2].clientY,{button:-1,coalescedEvents:co,predictedEvents:pr}));
        const c=document.querySelector('#pages canvas.ak-ink-tail:not([hidden])');live+=c?1:0;pred=+(c?.dataset.predAll||0);
      }
      t.dispatchEvent(ev('pointerup',x,y0,{buttons:0}));
      const k=PointerEvent.prototype.getPredictedEvents?1:0;
      return {live,pred,k,P}`);
    let fresh2 = null;
    for (let i = 0; i < 20 && !(fresh2 = (await newest())[0]); i++) await sleep(250);
    check(syn.live === 3 && (!syn.k || syn.pred === 6), 'B10: the predicted points are drawn as the live tail', syn);
    // The coalesced points step 12 px to the right, 9 steps; a predicted point would reach a 10th.
    const xs = fresh2?.p.map(q => q[0]) ?? [], step = xs.length > 1 ? Math.abs(xs[1] - xs[0]) : 0, span = Math.max(...xs) - Math.min(...xs);
    check(fresh2 && fresh2.p.length === 10 && step > 0 && Math.abs(span / step - 9) < 0.3, 'B10: the saved stroke holds the 1 + 9 coalesced points, none of the 6 predicted', { p: fresh2?.p, span, step });
    // Take both back (Ctrl+Z right after drawing): the lines are free for the steps below.
    for (let i = 0; i < 2; i++) await p.ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'z',ctrlKey:true,bubbles:true,cancelable:true}))`);
    check(await p.until(`const l=await (await fetch('/api/ink/${id}')).json();return l.flatMap(x=>x.strokes).every(x=>x.id!==${JSON.stringify(fresh?.id ?? '')}&&x.id!==${JSON.stringify(fresh2?.id ?? '')})`, 5000), 'B10: Ctrl+Z takes both strokes back');
  }

  // 5c. P58, at 1440 and 390: the pen draws without Tekenen. Every stroke shows at the lift
  // and is still there after a reload (the acceptance base of every pen flow).
  await p.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  const nInk = () => p.ev(`return document.querySelectorAll('#pages svg.ak-ink path[data-id]').length`);
  const opened = () => p.ev(`const vis=id=>{const e=document.getElementById(id);return !!e&&!e.hidden};return {ctx:!!document.querySelector('.ctx'),grips:vis('insp')&&!!document.querySelector('#inspB [data-scope]'),sec:vis('secBar'),mode:document.body.classList.contains('inking')}`);
  const penStroke = async (x, y, o = {}) => {
    if (o.hover !== false) await pen('mouseMoved', x, y, { hover: true });
    await pen('mousePressed', x, y, o);
    for (let i = 1; i <= 6; i++) await pen('mouseMoved', x + i * 12, y + (i % 2 ? 2 : -2), o);
    await pen('mouseReleased', x + 72, y, o);
  };
  // Diagnostics for the finger checks: the touch pointer events the window saw.
  // Touch emulation is off across every resize and navigation (a page left with emulated
  // touches in it leaves the next one without any), and on again after, with the diagnostics.
  // Chrome's touch emulation sends a tab no more touches after it navigated following an emulated
  // multi-touch (also on a page without ink): the next width and Podium start in a fresh tab.
  const freshTab = async () => { const old = p; p = await old.newTab(); await old.closeTab() };
  const touchOn = () => p.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  const tpOn = async () => {
    await p.ev(`if(!window.__tp){window.__tp=[];for(const t of ['pointerdown','pointerup','pointercancel'])addEventListener(t,e=>{if(e.pointerType==='touch'&&__tp.length<60)__tp.push(t.slice(7)+e.pointerId+(e.target.closest?.('.ak-page')?'p':'-'))},true)}`);
  };
  const tp = () => p.ev(`const v=(window.__tp||[]).join(' ');window.__tp=[];return v`);
  const fingers = async (n, x, y) => {
    const pts = Array.from({ length: n }, (_, i) => ({ x: x + i * 40, y, id: 10 + i, radiusX: 4, radiusY: 4, force: 0.5 }));
    await p.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pts });
    await sleep(40);
    await p.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await sleep(250);
  };
  // A pen contact as synthetic pointer events (CDP has no eraser end, and its right button
  // disturbs later touch input): buttons held, the pressed button, and a contextmenu after.
  const synthPen = (x, y, buttons, button, ctx = false) => p.ev(`const x=${x},y=${y},t=document.elementFromPoint(x,y),o={bubbles:true,cancelable:true,composed:true,pointerType:'pen',pointerId:91,isPrimary:true,buttons:${buttons},button:${button},pressure:0.5};
      t.dispatchEvent(new PointerEvent('pointerdown',{...o,clientX:x,clientY:y}));
      for(let i=1;i<=6;i++)t.dispatchEvent(new PointerEvent('pointermove',{...o,button:-1,clientX:x+i*12,clientY:y}));
      let menu=null;if(${ctx}){const c=new PointerEvent('contextmenu',{...o,button:2,clientX:x+72,clientY:y});t.dispatchEvent(c);menu=!c.defaultPrevented}
      t.dispatchEvent(new PointerEvent('pointerup',{...o,buttons:0,clientX:x+72,clientY:y}));return {menu}`);
  const palBtn = sel => p.ev(`const b=document.querySelector('#penPal ${sel}');if(!b)return;const r=b.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}`);
  const palTap = async sel => { const b = await palBtn(sel); await pen('mouseMoved', b.x, b.y, { hover: true }); await pen('mousePressed', b.x, b.y); await pen('mouseReleased', b.x, b.y); await sleep(30) };
  const keyZ = (shift = false) => p.ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:${shift ? "'Z'" : "'z'"},ctrlKey:true,shiftKey:${shift},bubbles:true,cancelable:true}))`);
  for (const vp of [1440, 390]) {
    const L = vp === 1440 ? 5 : 17; // each width writes on its own lines
    if (vp !== 1440) await freshTab();
    await p.size(vp, vp === 390 ? 844 : 900); await sleep(300);
    await touchOn();
    await p.go('/liedjes/' + id);
    check(await p.until(`return !!${header('Refrein')}&&document.querySelectorAll('#pages svg.ak-ink').length>0`, 6000), `${vp}: the sheet and its ink are drawn`);
    await tpOn();
    await hidePal();
    const n0 = await nInk();

    // Hover: the palette comes beside the tip (never under it), the tool dot follows, both go 4 s after the pen.
    let q = await target(lyricN(L));
    await pen('mouseMoved', q.x, q.y, { hover: true });
    check(await p.until(palUp, 1500), `${vp}: a hovering pen brings the palette`);
    const r1 = await p.ev(`const r=document.getElementById('penPal').getBoundingClientRect();return {l:r.left,t:r.top,r:r.right,b:r.bottom}`);
    check(!(q.x >= r1.l && q.x <= r1.r && q.y >= r1.t && q.y <= r1.b), `${vp}: the palette sits beside the tip, not under it`, { q, r1 });
    const cut1 = await palClipped();
    check(!cut1.length, `${vp}: every word on the palette fits its button`, cut1);
    check(await p.ev(`const d=document.getElementById('penDot');return !!d&&!d.hidden`), `${vp}: the tool dot shows where the pen hovers`);
    check(await p.until(`const e=document.getElementById('penPal');return !e||e.hidden`, 6500), `${vp}: the palette is gone 4 s after the pen`);

    // A still hover brings it to the tip (the stand-in for squeeze); passing over does not move it.
    const qa = await target(lyricN(L + 1)), qb = await target(lyricN(L + 6));
    await pen('mouseMoved', qa.x, qa.y, { hover: true }); await sleep(100);
    await pen('mouseMoved', qb.x + 60, qb.y, { hover: true });
    await pen('mouseMoved', qb.x + 62, qb.y + 1, { hover: true });
    await sleep(900);
    const r2 = await p.ev(`const r=document.getElementById('penPal').getBoundingClientRect();return {l:r.left,t:r.top,r:r.right,b:r.bottom}`);
    const dist = (r, x, y) => Math.hypot(Math.max(r.l - x, 0, x - r.r), Math.max(r.t - y, 0, y - r.b));
    check(await p.ev(palUp) && dist(r2, qb.x + 62, qb.y + 1) < 60, `${vp}: holding the pen still above the sheet brings the palette to its tip`, { r2, at: qb });
    await hidePal();

    // Contact without hover (an older iPad): the first stroke counts from its first point and is shown at the lift.
    q = await target(lyricN(L + 1));
    await penStroke(q.x, q.y, { hover: false, force: 0.6 });
    check(await nInk() === n0 + 1 && await covers(q.x, q.y), `${vp}: the pen draws without Tekenen, shown at the lift from its first point`, { n: await nInk(), n0 });
    const o1 = await opened();
    check(!o1.ctx && !o1.grips && !o1.sec && !o1.mode, `${vp}: the stroke opened no menu, grips or section panel, and no mode`, o1);
    check(await p.ev(palUp), `${vp}: first contact without hover brings the palette`);

    // A finger drag scrolls: no stroke.
    q = await target(lyricN(L + 2));
    await p.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: q.x, y: q.y, id: 1 }] });
    for (let i = 1; i <= 5; i++) await p.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: q.x + 4, y: q.y - i * 15, id: 1 }] });
    await p.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await sleep(300);
    check(await nInk() === n0 + 1, `${vp}: a finger outside Tekenen draws nothing`, await nInk());

    // Two fingers tap: the stroke goes (a toast says so); three: it comes back.
    q = await target(lyricN(L + 3));
    await fingers(2, q.x, q.y);
    check(await nInk() === n0 && /Streep weg/.test(await p.text('#toast')), `${vp}: a two-finger tap takes back the last stroke`, { n: await nInk(), toast: await p.text('#toast'), tp: await tp(), at: q, hit: await p.ev(`const e=document.elementFromPoint(${q.x},${q.y});return e&&(e.className+' in '+e.closest('[id]')?.id)`) });
    await fingers(3, q.x, q.y);
    check(await nInk() === n0 + 1, `${vp}: a three-finger tap puts it back`, await nInk());

    // The gum: one tap erases one stroke, then the pen draws again.
    await hidePal();
    const g1 = await target(lyricN(L + 2)), g2 = await target(lyricN(L + 3));
    await penStroke(g1.x, g1.y); await penStroke(g2.x, g2.y);
    check(await nInk() === n0 + 3, `${vp}: two more strokes`, await nInk());
    await palTap('[data-tool=eraser]');
    check(await p.ev(`return !!document.querySelector('#penPal [data-tool=eraser].on')`), `${vp}: one tap on the gum picks it`);
    await penStroke(g1.x, g1.y);
    check(await nInk() === n0 + 2, `${vp}: the gum erases one stroke`, await nInk());
    check(await p.ev(`return !document.querySelector('#penPal [data-tool=eraser].on')&&!!document.querySelector('#penPal .sw.on')`), `${vp}: after one stroke the pen draws again`);
    // A double tap locks it: it keeps erasing until tapped again.
    const gb = await palBtn('[data-tool=eraser]');
    await pen('mouseMoved', gb.x, gb.y, { hover: true });
    await pen('mousePressed', gb.x, gb.y); await pen('mouseReleased', gb.x, gb.y);
    const gb2 = await palBtn('[data-tool=eraser]');
    await pen('mousePressed', gb2.x, gb2.y); await pen('mouseReleased', gb2.x, gb2.y);
    await sleep(60);
    check(await p.ev(`return document.querySelector('#penPal [data-tool=eraser]')?.dataset.gum`) === 'locked', `${vp}: a double tap locks the gum`, await p.ev(`return document.querySelector('#penPal [data-tool=eraser]')?.outerHTML.slice(0,120)`));
    await penStroke(g2.x, g2.y);
    check(await nInk() === n0 + 1 && await p.ev(`return !!document.querySelector('#penPal [data-tool=eraser].on')`), `${vp}: the locked gum erases and stays`, await nInk());
    await palTap('[data-tool=eraser]');
    check(await p.ev(`return !document.querySelector('#penPal [data-tool=eraser].on')`), `${vp}: a tap on the locked gum goes back to the pen`);

    // The eraser end (buttons 32) and a held barrel button (right, buttons 2) erase, with no menu.
    await hidePal();
    const e1 = await target(lyricN(L + 4));
    await penStroke(e1.x, e1.y);
    await synthPen(e1.x, e1.y, 32, 5); // CDP cannot press the eraser end: synthetic pointer events
    check(await nInk() === n0 + 1, `${vp}: the pen's eraser end erases`, await nInk());
    await penStroke(e1.x, e1.y);
    // The barrel held while drawing (buttons 2), and the right click it makes on Windows.
    const bm = await synthPen(e1.x, e1.y, 3, 0, true);
    const o2 = await opened();
    check(await nInk() === n0 + 1 && !o2.ctx && bm?.menu === false, `${vp}: a held barrel button erases, and no menu opens`, { n: await nInk(), o2, bm });

    // Cmd/Ctrl+Z takes back a stroke right after drawing; Shift puts it back.
    const z = await target(lyricN(L + 5));
    await penStroke(z.x, z.y);
    await keyZ();
    check(await nInk() === n0 + 1, `${vp}: Ctrl+Z takes back the stroke`, await nInk());
    await keyZ(true);
    check(await nInk() === n0 + 2, `${vp}: Shift+Ctrl+Z puts it back`, await nInk());

    // Saved, and the same after a reload.
    const want = await nInk();
    const sv = await p.until(`const l=await (await fetch('/api/ink/${id}')).json();const n=l.reduce((a,x)=>a+x.strokes.length,0);return n===${want}&&n`, 6000);
    check(sv === want, `${vp}: every pen stroke shown is saved`, { sv, want });
    await p.go('/liedjes/' + id);
    check(await p.until(`return document.querySelectorAll('#pages svg.ak-ink path[data-id]').length===${want}`, 6000), `${vp}: after a reload the sheet shows the same strokes`, await nInk());
    await shot('p58-' + vp);
  }

  // 6. Podium (P58): the pen draws there too, without a tap first; a pen tap at the outer quarter
  // still turns, one in the middle does not; a finger swipe turns; two fingers undo; locked, nothing draws.
  await freshTab();
  await p.size(900, 420); await sleep(300);
  await touchOn();
  await p.go('/liedjes/' + id);
  await p.until(`return !!${header('Refrein')}`);
  await p.click('#sStage'); await sleep(500);
  for (let i = 0; i < 3 && (await p.text('#stageLay')) !== 'Pagina’s'; i++) { await p.click('#stageLay'); await sleep(300) }
  await p.ev(`document.getElementById('toast').hidden=true`);
  await tpOn();
  const pg = () => p.text('#stageP');
  const nStage = () => p.ev(`return document.querySelectorAll('#stage svg.ak-ink path[data-id]').length`);
  check(/^1\/\d/.test(await pg()), 'Podium: the song has several pages', await pg());
  const W = await p.ev('return innerWidth'), H = await p.ev('return innerHeight');
  const s0 = await nStage();
  await pen('mouseMoved', W * 0.6, H / 2, { hover: true }); await pen('mousePressed', W * 0.6, H / 2);
  for (let x = W * 0.6; x >= W * 0.35; x -= 30) await pen('mouseMoved', x, H / 2 + 3);
  await pen('mouseReleased', W * 0.35, H / 2 + 3); await sleep(600);
  check(await nStage() === s0 + 1 && (await pg()).startsWith('1/'), 'Podium: the pen draws at once, and does not turn the page', { n: await nStage(), s0, pg: await pg() });
  await tp();
  await fingers(2, W / 2 - 20, H / 2);
  check(await nStage() === s0 && (await pg()).startsWith('1/'), 'Podium: a two-finger tap takes the stroke back, no turn', { n: await nStage(), pg: await pg(), tp: await tp(), hit: await p.ev(`const e=document.elementFromPoint(${W / 2 - 20},${H / 2});return e&&(e.className+' in '+e.closest('[id]')?.id)`) });
  await fingers(3, W / 2 - 40, H / 2);
  check(await nStage() === s0 + 1, 'Podium: three fingers put it back', await nStage());
  await hidePal();
  await penTap(W * 0.9, H / 2); await sleep(600);
  check((await pg()).startsWith('2/'), 'Podium: a pen tap at the right edge turns to the next page', await pg());
  await hidePal();
  await penTap(W / 2, H / 2); await sleep(400);
  check((await pg()).startsWith('2/'), 'Podium: a pen tap in the middle does not turn', await pg());
  await p.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: W * 0.7, y: H / 2, id: 1 }] });
  for (let x = W * 0.7; x >= W * 0.2; x -= 30) await p.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: H / 2 + 2, id: 1 }] });
  await p.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await sleep(700);
  check((await pg()).startsWith('3/'), 'Podium: a finger swipe turns the page', { pg: await pg(), tp: await tp() });
  // A circle round a bar at the right edge (start and end close together, where a tap would turn): it draws and turns nothing.
  {
    const c0 = await nStage(), cx = W * 0.88, cy = H / 2;
    await pen('mouseMoved', cx + 12, cy, { hover: true }); await pen('mousePressed', cx + 12, cy);
    for (let a = 1; a <= 16; a++) await pen('mouseMoved', cx + 12 * Math.cos(a * Math.PI / 8), cy + 12 * Math.sin(a * Math.PI / 8));
    await pen('mouseReleased', cx + 12, cy + 1); await sleep(700);
    check(await nStage() === c0 + 1 && (await pg()).startsWith('3/'), 'Podium: a pen circle at the right edge draws, and the page stays', { n: await nStage(), c0, pg: await pg() });
  }
  const s1 = await nStage();
  await hidePal();
  await p.click('#stageLockBtn'); await sleep(300);
  await pen('mouseMoved', W * 0.6, H / 2, { hover: true }); await pen('mousePressed', W * 0.6, H / 2);
  for (let x = W * 0.6; x >= W * 0.35; x -= 30) await pen('mouseMoved', x, H / 2 + 3);
  await pen('mouseReleased', W * 0.35, H / 2 + 3); await sleep(400);
  check(await nStage() === s1 && (await pg()).startsWith('3/'), 'Podium locked: the pen draws nothing and turns nothing', { n: await nStage(), pg: await pg() });
  const ul = await p.ev(`const r=document.getElementById('stageUnlock').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}`);
  await pen('mouseMoved', ul.x, ul.y, { hover: true }); await pen('mousePressed', ul.x, ul.y); await sleep(1800); await pen('mouseReleased', ul.x, ul.y);
  await sleep(200);
  await p.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  await hidePal();
  await esc();

  // 7. J35: Podium in a set shows another song than the song page behind it. A stroke on
  // Podium stays when the screen rerenders (the song page behind it redraws too), and is saved.
  const id2 = await p.ev(`const r=await fetch('/api/songs',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({body:${JSON.stringify(song.replace('Title: Potlood', 'Title: Gum'))}})});return (await r.json()).id`);
  const setId = await p.ev(`const r=await fetch('/api/setlists',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({name:'Kroegavond',items:[{song:${id2}}]})});return (await r.json()).id`);
  await p.size(1024, 768);
  await p.go('/liedjes/' + id); // the song page shows Potlood
  await p.until(`return !!${header('Refrein')}`);
  await p.go('/setlijsten/' + setId);
  await p.until(`return !!document.querySelector('#lMain [data-a=playall]')`);
  await p.click('#lMain [data-a=playall]');
  check(await p.until(`return !document.getElementById('stage').hidden&&!!document.querySelector('#stage .ak-page')`, 4000), 'Podium shows the set');
  await p.click('#stageInk');
  check(await p.until(`return !document.getElementById('inkBar').hidden`, 2000), 'Tekenen on Podium');
  await sleep(400);
  const sp = await p.until(`const e=[...document.querySelectorAll('#stage .ak-ly')].find(x=>x.textContent.trim()&&x.getClientRects().length);if(!e)return;
    const r=e.getBoundingClientRect(),x=r.left+8,y=r.top+r.height/2;if(!document.elementFromPoint(x,y)?.closest('#stage .ak-page'))return;return {x,y}`, 3000);
  check(!!sp, 'a line on Podium is in reach');
  await pen('mouseMoved', sp.x, sp.y, { hover: true }); await pen('mousePressed', sp.x, sp.y);
  for (let i = 1; i <= 6; i++) await pen('mouseMoved', sp.x + i * 12, sp.y + (i % 2 ? 2 : -2));
  await pen('mouseReleased', sp.x + 72, sp.y);
  const onStage = () => p.ev(`return document.querySelectorAll('#stage svg.ak-ink path[data-id]').length`);
  const shown0 = await onStage();
  await p.size(1000, 760); await sleep(500); // a rerender: the song page behind and Podium both redraw
  const shown1 = await onStage();
  check(shown0 === 1 && shown1 === 1, 'a Podium stroke stays after a rerender, with another song behind it', { shown0, shown1 });
  const saved7 = await p.until(`const l=await (await fetch('/api/ink/${id2}')).json();return l.reduce((a,x)=>a+x.strokes.length,0)`, 5000);
  check(saved7 === 1, 'and it is saved on the Podium song', saved7);
  await p.click('#inkBar [data-a=undo]'); await sleep(200);
  check(await onStage() === 0, 'Ongedaan maken on Podium takes back that stroke', await onStage());
  await esc();

  // 8. B12, at 1440 and 390: a pen long press on a line or a chord, then one tap on Regel/Akkoord
  // aanpassen: the editor is open with the caret on that line (the chord's own column), in view.
  const chordG = `[...document.querySelectorAll('#pages [data-sec="Refrein"] .ak-c')].find(c=>c.dataset.c==='G')`;
  const caret = `const s=document.getElementById('src'),v=s.value,row=v.slice(0,s.selectionStart).split('\\n').length-1,col=s.selectionStart-(v.lastIndexOf('\\n',s.selectionStart-1)+1);
    const lh=parseFloat(getComputedStyle(s).lineHeight)||20,top=row*lh+12;
    return {open:!!s.offsetParent&&s.getBoundingClientRect().width>0,focus:document.activeElement===s,row,col,line:v.split('\\n')[row],seen:top>=s.scrollTop&&top<=s.scrollTop+s.clientHeight}`;
  const pickItem = async label => {
    const b = await p.until(`const b=[...document.querySelectorAll('.ctx button')].find(b=>b.querySelector('.mi-l')?.firstChild?.textContent===${JSON.stringify(label)});if(!b)return;const r=b.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}`, 3000);
    if (!b) return false;
    await sleep(150); await penTap(b.x, b.y); return true;
  };
  for (const vp of [1440, 390]) {
    await p.size(vp, vp === 390 ? 844 : 900); await sleep(300);
    await p.ev("localStorage.setItem('akkoord.songs.view',JSON.stringify({sheet:'screen',edit:false,prev:true}))");
    await p.go('/liedjes/' + id);
    check(await p.until(`return !!${header('Refrein')}`, 6000), `B12 ${vp}: the sheet is drawn`);
    await hidePal();
    // A slow network: the song's GET takes 2.5 s, and a bandmate adds a line above meanwhile. The
    // late load lands after the editor opened at the line: the caret stays on it (rows shifted).
    await p.ev(`window.__slow=0;if(!window.__fetch0){window.__fetch0=window.fetch;window.fetch=async(u,o)=>{if(window.__slowOn&&(!o||!o.method||o.method==='GET')&&new RegExp('/api/songs/${id}$').test(String(u))){window.__slow++;await new Promise(r=>setTimeout(r,2500))}return window.__fetch0(u,o)}}
      window.__slowOn=true;
      const d=await (await window.__fetch0('/api/songs/${id}')).json();
      const body=d.body.replace('[Couplet 1]\\n','[Couplet 1]\\nNieuw ${vp}\\n');
      const r=await window.__fetch0('/api/songs/${id}',{method:'PUT',headers:{'X-Akkoord':'1','X-Akkoord-Client':'elders','Content-Type':'application/json'},body:JSON.stringify({body,base:d.rev})});if(!r.ok)throw Error('put '+r.status);
      document.dispatchEvent(new Event('visibilitychange'))`);
    let q = await at(lyric('alles wat er komt'), 6);
    await penHold(q.x, q.y);
    check(await pickItem('Regel aanpassen'), `B12 ${vp}: a pen long press on a line offers Regel aanpassen`, await p.ev(`return [...document.querySelectorAll('.ctx .mi-l')].map(b=>b.firstChild?.textContent)`));
    let c = await p.until(`const r=(()=>{${caret}})();return r.open&&r.focus&&r`, 3000);
    check(c && c.line === 'alles wat er komt' && c.col === 0 && c.seen, `B12 ${vp}: the editor opens with the caret at the start of that line, in view`, c);
    c = await p.until(`const r=(()=>{${caret}})();return document.getElementById('src').value.includes('Nieuw ${vp}')&&r`, 8000);
    check(c && c.line === 'alles wat er komt' && c.col === 0 && c.seen && await p.ev('return window.__slow') > 0, `B12 ${vp}: a slow song load with a line added above lands after it, and the caret stays on that line, in view`, { c, slow: await p.ev('return window.__slow') });
    await p.ev('window.__slowOn=false');
    await p.ev("localStorage.setItem('akkoord.songs.view',JSON.stringify({sheet:'screen',edit:false,prev:true}))");
    await p.go('/liedjes/' + id);
    await p.until(`return !!${header('Refrein')}`, 6000);
    await hidePal();
    q = await at(chordG);
    await penHold(q.x, q.y);
    check(await pickItem('Akkoord aanpassen'), `B12 ${vp}: a pen long press on a chord offers Akkoord aanpassen`, await p.ev(`return [...document.querySelectorAll('.ctx .mi-l')].map(b=>b.firstChild?.textContent)`));
    c = await p.until(`const r=(()=>{${caret}})();return r.open&&r.focus&&r`, 3000);
    check(c && /^F\s+G$/.test(c.line ?? '') && c.line[c.col] === 'G' && c.seen, `B12 ${vp}: the editor opens with the caret at that chord`, c);
  }

  // 9. B12 on Podium, at 1180 and 390: the leader at rehearsal, iPad on a stand, guitar on. A still
  // pen hold on a chord opens Akkoord aanpassen; the text opens over Podium with the caret at that
  // chord; he fixes it and saves: Podium is on the same page and shows the fix. Regel aanpassen
  // the same way (closed without saving). A hold turns no page; locked Podium opens no menu.
  const visChord = `[...document.querySelectorAll('#stage .ak-c')].find(c=>{const r=c.getBoundingClientRect();return r.width&&r.left>=0&&r.right<=innerWidth&&r.top>=40&&r.bottom<=innerHeight-60&&document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)?.closest('.ak-c')===c})`;
  const visLine = `[...document.querySelectorAll('#stage .ak-ly')].find(c=>{if(!c.textContent.trim())return false;const r=c.getBoundingClientRect();return r.width&&r.left>=0&&r.top>=40&&r.bottom<=innerHeight-60&&document.elementFromPoint(r.left+6,r.top+r.height/2)?.closest('.ak-ly')===c})`;
  // The page strip glides after a turn or a release: measure once it stands still.
  const mid = sel => p.until(`const still=async()=>{const s=document.querySelector('#stage .ak-page');const a=s?.getBoundingClientRect().left;await new Promise(r=>setTimeout(r,250));return s&&s.isConnected&&s.getBoundingClientRect().left===a&&!stage.classList.contains('moving')};
    if(!await still())return;const e=${sel};if(!e)return;const r=e.getBoundingClientRect();return {x:r.left+Math.min(6,r.width/2),y:r.top+r.height/2,text:e.textContent.trim()}`, 5000);
  const fixState = `const t=document.getElementById('sfText');if(!t||!document.getElementById('stageFix')?.open)return;const v=t.value,s=t.selectionStart,row=v.slice(0,s).split('\\n').length-1,col=s-(v.lastIndexOf('\\n',s-1)+1);
    const lh=parseFloat(getComputedStyle(t).lineHeight)||20,top=row*lh+10;return {row,col,line:v.split('\\n')[row],at:v.slice(s,s+8),focus:document.activeElement===t,seen:top>=t.scrollTop&&top<=t.scrollTop+t.clientHeight}`;
  const dlgTap = async sel => { const b = await p.ev(`const r=document.querySelector('#stageFix ${sel}').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}`); await penTap(b.x, b.y) };
  for (const [vp, h, fix] of [[1180, 820, 'E7'], [390, 844, 'D7']]) {
    await p.size(vp, h); await sleep(300);
    await p.ev("localStorage.setItem('akkoord.songs.view',JSON.stringify({sheet:'screen',edit:false,prev:true}))");
    await p.go('/liedjes/' + id);
    await p.until(`return !!${header('Refrein')}`, 6000);
    await p.click('#sStage'); await sleep(500);
    for (let i = 0; i < 3 && (await p.text('#stageLay')) !== 'Pagina’s'; i++) { await p.click('#stageLay'); await sleep(300) }
    await p.ev(`document.getElementById('toast').hidden=true;document.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))`); await sleep(600);
    await hidePal();
    const pg0 = await p.text('#stageP');
    check(/^2\//.test(pg0), `B12 Podium ${vp}: on page 2`, pg0);
    // A hold at the right edge (where a tap turns): no turn.
    const W9 = await p.ev('return innerWidth*0.9'), H2 = await p.ev('return innerHeight/2');
    await penHold(W9, H2); await sleep(300);
    check(await p.text('#stageP') === pg0, `B12 Podium ${vp}: a long press at the right edge turns no page`, await p.text('#stageP'));
    await outside(); await hidePal();
    const c0 = await mid(visChord);
    check(!!c0, `B12 Podium ${vp}: a chord is in reach on page 2`);
    await penHold(c0.x, c0.y);
    check(await pickItem('Akkoord aanpassen'), `B12 Podium ${vp}: a pen hold on a chord offers Akkoord aanpassen`, await p.ev(`const e=document.elementFromPoint(${c0.x},${c0.y});return {menu:[...document.querySelectorAll('.ctx .mi-l')].map(b=>b.firstChild?.textContent),hit:e?.outerHTML.slice(0,160),line:e?.closest('.ak-b > div')?.outerHTML.slice(0,300),up:e?.parentElement?.outerHTML.slice(0,200)}`));
    const f0 = await p.until(`const r=(()=>{${fixState}})();return r&&r.focus&&r`, 4000);
    check(f0 && f0.at.startsWith(c0.text) && f0.seen && await p.ev(`return !document.getElementById('stage').hidden`), `B12 Podium ${vp}: the text opens over Podium with the caret at that chord, in view`, { f0, chord: c0.text });
    await p.ev(`const t=document.getElementById('sfText'),s=t.selectionStart,m=/^\\S+/.exec(t.value.slice(s));t.setRangeText(${JSON.stringify(fix)},s,s+m[0].length,'end')`);
    await dlgTap('[data-a=save]');
    check(await p.until(`return !document.getElementById('stageFix')`, 3000), `B12 Podium ${vp}: Opslaan closes the text`);
    const after = await p.until(`return [...document.querySelectorAll('#stage .ak-c')].some(c=>c.dataset.c===${JSON.stringify(fix)}&&c.getBoundingClientRect().width>0&&c.getBoundingClientRect().left>=0&&c.getBoundingClientRect().right<=innerWidth)&&stageP.textContent`, 4000);
    check(after === pg0 && await p.ev(`return !document.getElementById('stage').hidden`), `B12 Podium ${vp}: back on Podium on the same page, with the fix`, { after, pg0 });
    check(await p.until(`return (await (await fetch('/api/songs/${id}')).json()).body.includes(${JSON.stringify(fix)})`, 6000), `B12 Podium ${vp}: the fix is saved as a revision`);
    // Regel aanpassen, closed without saving.
    await hidePal();
    const l0 = await mid(visLine);
    if (!l0) throw Error('no line in reach on Podium ' + vp + ': ' + JSON.stringify(await p.ev(`const ls=[...document.querySelectorAll('#stage .ak-ly')].filter(c=>c.textContent.trim()&&c.getBoundingClientRect().width);const c=ls[0],r=c?.getBoundingClientRect(),h=r&&document.elementFromPoint(r.left+6,r.top+r.height/2);return {n:ls.length,moving:stage.className,r:r&&[r.left|0,r.top|0,r.bottom|0],h:h&&(h.tagName+'.'+h.className+'#'+h.id),ih:innerHeight}`)));
    await penHold(l0.x, l0.y);
    check(await pickItem('Regel aanpassen'), `B12 Podium ${vp}: a pen hold on a line offers Regel aanpassen`);
    const f1 = await p.until(`const r=(()=>{${fixState}})();return r&&r.focus&&r`, 4000);
    check(f1 && f1.line.trim() === l0.text && f1.col === 0 && f1.seen, `B12 Podium ${vp}: the caret is at the start of that line`, { f1, line: l0.text });
    await dlgTap('[data-a=cancel]');
    check(await p.until(`return !document.getElementById('stageFix')`, 3000) && await p.text('#stageP') === pg0, `B12 Podium ${vp}: Annuleren goes back to Podium, same page`);
    // Locked: a hold where a chord is (under the lock's cover) opens nothing.
    await hidePal();
    const c1 = await mid(visChord);
    await p.click('#stageLockBtn'); await sleep(300);
    await penHold(c1.x, c1.y); await sleep(300);
    check(!(await p.ev(`return !!document.querySelector('.ctx')`)), `B12 Podium ${vp}: locked, a hold opens no menu`);
    const ul = await p.ev(`const r=document.getElementById('stageUnlock').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}`);
    await pen('mouseMoved', ul.x, ul.y, { hover: true }); await pen('mousePressed', ul.x, ul.y); await sleep(1800); await pen('mouseReleased', ul.x, ul.y);
    await sleep(200); await hidePal();
    await esc();
  }

  // 10. E31: the singer on Podium Donker, Amber or Rood writes a cue with the pen, in each of the
  // four colours, and highlights a line. While drawing and once lifted the mark reads at 4.5:1 or
  // more against the black stage, the highlighter shows; the stored colour stays the picked one.
  // Every mark on Podium against its own page: a pen's contrast, the highlighter's composite over the paper.
  const inkMarks = `const paths=[...document.querySelectorAll('#stage .ak-page svg.ak-ink path[data-id]')];
    const rgb=v=>(v.match(/[\\d.]+/g)||[]).slice(0,3).map(Number);
    const lum=c=>c.reduce((sum,v,i)=>{const x=v/255;return sum+[.2126,.7152,.0722][i]*(x<=.04045?x/12.92:((x+.055)/1.055)**2.4)},0);
    const ratio=(a,b)=>(Math.max(a,b)+.05)/(Math.min(a,b)+.05);
    const paperOf=x=>rgb(getComputedStyle(x.closest('.ak-page')).backgroundColor), paper=paths.length?paperOf(paths[0]):null;
    const hl=paths.filter(x=>+getComputedStyle(x).opacity<1), pens=paths.filter(x=>!hl.includes(x));
    const shown=x=>{const cs=getComputedStyle(x),a=+cs.opacity,c=rgb(cs.stroke).map(v=>v/255),m=cs.mixBlendMode,p=paperOf(x),b=p.map(v=>v/255);
      const mixed=c.map((v,i)=>m==='multiply'?v*b[i]:m==='screen'?v+b[i]-v*b[i]:v);return ratio(lum(mixed.map((v,i)=>255*(b[i]+a*(v-b[i])))),lum(p))};
    return {paper, pens:pens.length, hls:hl.length, stored:paths.map(x=>x.getAttribute('stroke')), drawn:[...new Set(pens.map(x=>getComputedStyle(x).stroke))],
      pen:+Math.min(...pens.map(x=>ratio(lum(rgb(getComputedStyle(x).stroke)),lum(paperOf(x))))).toFixed(2),
      hl:hl.length?+Math.min(...hl.map(shown)).toFixed(2):0, blend:hl.map(x=>getComputedStyle(x).mixBlendMode)}`;
  const liveInk = `const c=[...document.querySelectorAll('#stage canvas.ak-ink-live')].find(x=>!x.hidden&&x.getClientRects().length);if(!c)return null;
    const page=c.closest('.ak-page'),rgb=v=>(v.match(/[\\d.]+/g)||[]).slice(0,3).map(Number);
    const lum=c=>c.reduce((sum,v,i)=>{const x=v/255;return sum+[.2126,.7152,.0722][i]*(x<=.04045?x/12.92:((x+.055)/1.055)**2.4)},0);
    const s=c.getContext('2d').strokeStyle, h=[1,3,5].map(i=>parseInt(s.slice(i,i+2),16)), bg=lum(rgb(getComputedStyle(page).backgroundColor));
    return {style:s, blend:c.style.mixBlendMode, ratio:+((Math.max(lum(h),bg)+.05)/(Math.min(lum(h),bg)+.05)).toFixed(2)}`;
  for (const [vw, vh] of [[1440, 900], [390, 844]]) {
    await freshTab();
    await p.size(vw, vh); await sleep(300);
    await p.go('/liedjes/' + id);
    await p.until(`return !!${header('Refrein')}`, 6000);
    await p.click('#sStage');
    await p.until(`return !document.getElementById('stage').hidden&&!!document.querySelector('#stage .ak-page')`, 4000);
    await p.ev(`document.getElementById('toast').hidden=true`);
    for (const light of ['dark', 'amber', 'red']) {
      if (vw > 400) {
        for (let i = 0; i < 5 && await p.ev(`return document.getElementById('stage').dataset.light`) !== light; i++) { await p.click('#stageLight'); await sleep(150) }
      } else {
        await p.click('#stageMore');
        await p.until(`return !!document.querySelector('#stageLights [data-light=${light}]')?.offsetWidth`);
        await p.click(`#stageLights [data-light=${light}]`);
        await p.click('#stageMore');
      }
      check(await p.ev(`return document.getElementById('stage').dataset.light`) === light, `E31 Podium ${vw}: the light is ${light}`);
      await hidePal();
      if (await p.ev(`return document.getElementById('inkBar').hidden`)) await p.click('#stageInk');
      await p.until(`return !document.getElementById('inkBar').hidden`, 2000);
      const n0 = await p.ev(`return document.querySelectorAll('#stage svg.ak-ink path[data-id]').length`);
      const ln = await mid(visLine);
      if (!ln) throw Error('no line in reach on Podium ' + vw + ' ' + light);
      const colours = ['#1d1a17', '#c0392b', '#2f5fa7', '#2e8b57'];
      for (const [i, c] of colours.entries()) {
        await p.ev(`document.querySelector('#inkBar [data-color="${c}"]').click()`);
        const x = ln.x + 4 + i * 34, y = ln.y + (i % 2 ? 4 : -4);
        await pen('mouseMoved', x, y, { hover: true }); await pen('mousePressed', x, y);
        for (let k = 1; k <= 5; k++) await pen('mouseMoved', x + k * 5, y + (k % 2 ? 2 : -2));
        const live = await p.ev(liveInk);
        check(live && live.ratio >= 4.5, `E31 Podium ${vw} ${light}: the ${c} pen reads at 4.5:1 while drawing`, live);
        await pen('mouseReleased', x + 25, y); await sleep(250);
      }
      await p.ev(`document.querySelector('#inkBar [data-tool=hl]').click()`);
      await pen('mouseMoved', ln.x, ln.y, { hover: true }); await pen('mousePressed', ln.x, ln.y);
      for (let k = 1; k <= 8; k++) await pen('mouseMoved', ln.x + k * 18, ln.y);
      const liveHl = await p.ev(liveInk);
      check(liveHl && liveHl.blend !== 'multiply', `E31 Podium ${vw} ${light}: the highlighter shows while drawing`, liveHl);
      await pen('mouseReleased', ln.x + 144, ln.y); await sleep(600);
      const m = await p.until(`const r=(()=>{${inkMarks}})();return r&&r.pens+r.hls>=${n0 + 5}&&r`, 3000) || { n0, now: await p.ev(inkMarks) };
      check(m && m.pen >= 4.5 && m.hl >= 1.8 && m.blend.every(x => x !== 'multiply'),
        `E31 Podium ${vw} ${light}: pen ink reads at 4.5:1 or more and the highlighter shows`, m);
      check(m && colours.every(c => m.stored.includes(c)) && m.stored.includes('#f5c400'), `E31 Podium ${vw} ${light}: the marks keep the colours as picked`, m && m.stored);
      await p.ev(`document.querySelector('#inkBar [data-color="#c0392b"]').click()`);
      // The pen bar shows the colours as they come out on this stage, each with a ring against the bar.
      const sw = await p.ev(`return [...document.querySelectorAll('#inkBar .sw')].map(b=>({bg:getComputedStyle(b).backgroundColor, ring:getComputedStyle(b).boxShadow!=='none'}))`);
      check(m && m.drawn && sw.length === 4 && sw.every(x => x.ring && m.drawn.includes(x.bg)), `E31 Podium ${vw} ${light}: the pen bar shows the colours as drawn, each visible on the bar`, { sw, drawn: m && m.drawn });
      // E84: writing that cue at night puts no light panel in the singer's eyes. The pen bar, its
      // Lagen panel and the palette at the pen's tip take the stage's dark surface; text and icons
      // are in the light's hue at 4.5:1; the active tool stands out from the others at 3:1.
      const surface = id => p.ev(`const rgb=v=>(v.match(/[\\d.]+/g)||[]).slice(0,3).map(Number);
        const lum=c=>c.reduce((sum,v,i)=>{const x=v/255;return sum+[.2126,.7152,.0722][i]*(x<=.04045?x/12.92:((x+.055)/1.055)**2.4)},0);
        const ratio=(a,b)=>+((Math.max(lum(a),lum(b))+.05)/(Math.min(lum(a),lum(b))+.05)).toFixed(2);
        const bgOf=e=>{for(let x=e;x;x=x.parentElement){const c=getComputedStyle(x).backgroundColor;if(!/rgba\\(.*, 0\\)|transparent/.test(c))return rgb(c)}return [255,255,255]};
        const hue=c=>{const [r,g,b]=c;return '${light}'==='red'?r>=2*g&&r>=2*b:'${light}'==='amber'?r>g&&g>b&&b<.7*g:Math.max(r,g,b)-Math.min(r,g,b)<40};
        const bar=document.getElementById('${id}');if(!bar||bar.hidden||bar.classList.contains('fade'))return {id:'${id}',shown:false};
        const bg=bgOf(bar), btns=[...bar.querySelectorAll('button:not(.sw):not(:disabled)')].filter(b=>b.getClientRects().length);
        const off=btns.filter(b=>!b.classList.contains('on')), on=btns.filter(b=>b.classList.contains('on'));
        const fg=b=>rgb(getComputedStyle(b).color), pop=bar.querySelector('details[open]>div');
        return {id:'${id}', shown:true, bg, dark:lum(bg)<.03, offFg:off.slice(0,2).map(fg), onBg:on.map(bgOf),
          text:Math.min(...off.map(b=>ratio(fg(b),bgOf(b)))), hue:off.every(b=>hue(fg(b))),
          onText:Math.min(...on.map(b=>ratio(fg(b),bgOf(b)))), onVsOff:Math.min(...on.map(b=>ratio(bgOf(b),off.length?bgOf(off[0]):bg))), on:on.length,
          pop:pop?{bg:bgOf(pop), dark:lum(bgOf(pop))<.03, text:Math.min(...[...pop.querySelectorAll('label,.small')].map(x=>ratio(fg(x),bgOf(pop)))), hue:[...pop.querySelectorAll('label')].every(x=>hue(fg(x)))}:null}`);
      const judge = s => {
        check(s.shown && s.dark && s.text >= 4.5 && s.hue, `E84 Podium ${vw} ${light}: #${s.id} is a dark surface with text and icons in the light's hue at 4.5:1`, s);
        check(s.on >= 1 && s.onText >= 4.5 && s.onVsOff >= 3, `E84 Podium ${vw} ${light}: the active tool on #${s.id} stands out at 3:1`, s);
      };
      await p.ev(`document.querySelector('#inkBar details.layers')?.setAttribute('open','')`);
      const sb = await surface('inkBar');
      judge(sb);
      check(sb.pop && sb.pop.dark && sb.pop.text >= 4.5 && sb.pop.hue, `E84 Podium ${vw} ${light}: the Lagen panel of the pen bar is dark too`, sb.pop);
      await shot(`e84-bar-${light}-${vw}`);
      await p.ev(`document.querySelector('#inkBar details.layers')?.removeAttribute('open')`);
      // Outside Tekenen the palette comes at the hovering pen's tip.
      await p.ev(`document.querySelector('#inkBar [data-a=close]')?.click()`);
      await sleep(150);
      await pen('mouseMoved', ln.x + 20, ln.y, { hover: true });
      const palShown = await p.until(palUp, 2000);
      check(palShown, `E84 Podium ${vw} ${light}: the palette comes at the pen's tip`);
      if (palShown) judge(await surface('penPal'));
      const cut = palShown ? await palClipped() : null;
      check(cut && !cut.length, `E84 Podium ${vw} ${light}: every word on the palette fits its button`, cut);
      await shot(`e84-pal-${light}-${vw}`);
      await hidePal();
      await p.click('#stageInk');
      await p.until(`return !document.getElementById('inkBar').hidden`, 2000);
      await shot(`e31-${light}-${vw}`);
    }
    await p.ev(`document.querySelector('#inkBar [data-a=close]')?.click()`);
    await sleep(200); await hidePal();
    await esc();
  }
  // E32. A member with a binder prints the set with their pen marks: each song's pages carry
  // that song's ink in the same paper frame (4 holes, double-sided, the gutter switching sides),
  // also a song never opened on this device; Pen in the set print dialog is the same choice as
  // Meeprinten, and with Pen off the set prints clean.
  {
    const me = await p.ev(`return (await (await fetch('/api/me')).json()).id`);
    const krijtBody = 'Title: Krijt\nKey: G\n\n[Couplet]\nG        D\nKrijt op het bord\nEm       C\nwie het leest die weet\n';
    const krijt = await p.ev(`const r=await fetch('/api/songs',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},
      body:JSON.stringify({body:${JSON.stringify(krijtBody)}})});return (await r.json()).id`);
    // A long song: two pages of paper, so a mark lands on the back of the sheet.
    const langBody = 'Title: Lange map\nKey: Am\n' + Array.from({ length: 30 }, (_, n) => `\n[Strofe ${n}]\nAm          F           C          G\nWe lopen langs de haven en het water is nog stil ${n}\nF           G           Am\nde lichten op de kade gaan een voor een weer aan ${n}\n`).join('');
    const lang = await p.ev(`const r=await fetch('/api/songs',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},
      body:JSON.stringify({body:${JSON.stringify(langBody)}})});return (await r.json()).id`);
    const putInk = (song, layer, strokes) => p.ev(`const cur=(await (await fetch('/api/ink/${song}')).json()).find(l=>l.layer===${layer});
      const r=await fetch('/api/ink/${song}/${layer}',{method:'PUT',headers:{'X-Akkoord':'1','Content-Type':'application/json'},
      body:JSON.stringify({base:cur?cur.rev:0,strokes:[...(cur?cur.strokes:[]),...${JSON.stringify(strokes)}]})});if(!r.ok)throw Error(await r.text())`);
    // The band's marks on every verse of the long song, so some land on a back page.
    await putInk(lang, 0, Array.from({ length: 30 }, (_, n) => ({ id:'e32c' + n, tool: n % 2 ? 'hl' : 'pen', color: n % 2 ? '#f5c400' : '#2e8b57', w: n % 2 ? 0.8 : 0.12, s:'Strofe ' + n, o:0, k:'', p:[[1,1.2],[9,1.2]] })));
    await putInk(id, 0, [{ id:'e32a0', tool:'pen', color:'#c0392b', w:0.12, s:'Refrein', o:0, k:'', p:[[1,0.6],[8,0.7]] }]);
    await putInk(krijt, me, [{ id:'e32b0', tool:'pen', color:'#2f5fa7', w:0.12, s:'Couplet', o:0, k:'', p:[[1,0.6],[6,0.8]] }]);
    const set = await p.ev(`const r=await fetch('/api/setlists',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},
      body:JSON.stringify({name:'Map van Noor',items:[{song:${lang}},{song:${id}},{song:${krijt}}]})});return (await r.json()).id`);
    // Each printed stroke on its own song's pages, inside the section it is anchored to.
    const printedInk = `const box=document.getElementById('print'), old=box.style.cssText;
      box.style.cssText='display:block;position:absolute;left:0;top:0';
      let song='';const out={pages:0, strokes:[], wrong:[]};
      for(const [i,pg] of [...box.querySelectorAll('.ak-page')].entries()){
        if(pg.classList.contains('ak-cover')||pg.classList.contains('ak-blank'))continue;
        out.pages++;song=pg.querySelector('.ak-t')?.textContent||song;
        const r=pg.getBoundingClientRect();
        const edge=Math.round(Math.min(...[...pg.querySelectorAll('.ak-b')].map(e=>e.getBoundingClientRect().left))-r.left);
        for(const x of pg.querySelectorAll('svg.ak-ink path[data-id]')){
          const id=x.dataset.id, want=id.startsWith('e32b')?'Krijt':id.startsWith('e32c')?'Lange map':'Potlood';
          const b=x.getBoundingClientRect(), sec=[...pg.querySelectorAll('.ak-b')].find(e=>e.dataset.s===(id.startsWith('e32c')?'Strofe '+id.slice(4):id==='e32b0'?'Couplet':id==='e32a0'?'Refrein':'')&&e.dataset.o==='0');
          const sr=sec?.getBoundingClientRect();
          const inside=!sr||(b.left>=sr.left-2&&b.left<=sr.right&&b.top>=sr.top-2&&b.top<=sr.bottom);
          out.strokes.push({id, page:i+1, song, edge, left:Math.round(b.left-r.left), sec:sr?Math.round(sr.left-r.left):null, inside, stroke:x.getAttribute('stroke')});
          if(song!==want||!inside)out.wrong.push(id+'@'+(i+1)+':'+song);
        }
      }
      box.style.cssText=old;return out`;
    const openPrint = async () => {
      await p.go('/setlijsten/' + set);
      await p.until("return !!document.querySelector('#lMain [data-a=print]')");
      await p.ev("window.__printed=0;window.print=()=>{window.__printed++};document.getElementById('print').innerHTML='';document.querySelector('#lMain [data-a=print]').click()");
      return p.until("return !!document.querySelector('dialog #setPaper [data-pink]')", 4000);
    };
    // Meeprinten on, where it always was: Tekenen -> Lagen on a song.
    await p.size(1440, 900); await sleep(300);
    await p.go('/liedjes/' + id);
    await p.until(`return !!${header('Refrein')}`, 6000);
    await songAction(p, 'ink');
    await p.until("return !document.getElementById('inkBar').hidden");
    await p.ev("document.querySelector('#inkBar details.layers summary').click()");
    await p.until("return !!document.querySelector('#inkBar [data-print]')?.offsetWidth");
    await p.ev("const c=document.querySelector('#inkBar [data-print]');if(!c.checked)c.click()");
    await p.ev("document.querySelector('#inkBar [data-a=close]')?.click()");
    await hidePal();
    for (const [vw, vh] of [[1440, 900], [390, 844]]) {
      await p.size(vw, vh); await sleep(300);
      const row = await openPrint();
      check(row, `E32 ${vw}: the set print dialog has Pen next to the Papier rows`);
      if (vw === 1440) {
        check(await p.ev(`return !!document.querySelector('dialog #setPaper [data-pink][data-v=true].on')`), 'E32: Pen in the dialog shows the Meeprinten choice');
        for (const [k, v] of [['punch', '4'], ['duplex', 'true']]) await p.click(`dialog #setPaper [data-ps=${k}][data-v="${v}"]`);
      }
      check(await p.ev(`return !!document.querySelector('dialog #setPaper [data-ps=punch][data-v="4"].on')&&!!document.querySelector('dialog #setPaper [data-ps=duplex][data-v=true].on')`),
        `E32 ${vw}: the dialog keeps 4 holes, double-sided`);
      const labels = await p.ev(`return [...document.querySelectorAll('dialog #setPaper .lg:not([hidden]) .ll')].map(l=>[l.firstChild.textContent.trim(),Math.round(l.getBoundingClientRect().width)])`);
      check(labels.length >= 9 && labels.every(([, w]) => w >= 80), `E32 ${vw}: every paper row keeps its label readable, the wide choices wrap below it`, labels);
      await shot(`e32-dialog-${vw}`);
      await p.ev(`document.querySelector('dialog #setPaper [data-pink]').scrollIntoView({block:'center'})`);
      await shot(`e32-dialog-pen-${vw}`);
      await p.click('dialog[open] .pri');
      const ink = await p.until(`if(!window.__printed)return;${printedInk}`, 6000);
      const ids = ['e32a0', 'e32b0', ...Array.from({ length: 30 }, (_, n) => 'e32c' + n)];
      check(ink && ids.every(x => ink.strokes.filter(s => s.id === x).length === 1) && !ink.wrong.length,
        `E32 ${vw}: every song's ink prints on its own pages at its anchor, also the song never opened here`, ink);
      const ours = ink ? ink.strokes.filter(s => s.id.startsWith('e32')) : [];
      const front = ours.filter(s => s.page % 2), back = ours.filter(s => !(s.page % 2));
      check(front.length && back.length && front.every(s => s.inside) && back.every(s => s.inside) &&
        Math.min(...front.map(s => s.edge)) > Math.max(...back.map(s => s.edge)),
        `E32 ${vw}: on a back page the ink follows the gutter to the other side`, { front: front.map(s => [s.id, s.page, s.edge, s.left]), back: back.map(s => [s.id, s.page, s.edge, s.left]) });
      check(ink && ink.strokes.every(s => /^#/.test(s.stroke)), `E32 ${vw}: print keeps the stored colours`, ink && ink.strokes.map(s => s.stroke));
    }
    // Pen off: the same set prints without ink, and Meeprinten in the pen bar follows.
    await p.size(1440, 900); await sleep(300);
    if (await openPrint()) await p.click('dialog #setPaper [data-pink][data-v=false]');
    await p.click('dialog[open] .pri');
    const clean = await p.until(`if(!window.__printed||!document.querySelector('#print .ak-page:not(.ak-cover)'))return;return {paths:document.querySelectorAll('#print svg.ak-ink path[data-id]').length}`, 6000);
    check(clean && clean.paths === 0, 'E32: with Pen off the set prints without ink', clean);
    check(await p.ev(`return JSON.parse(localStorage.getItem('akkoord.ink')||'{}').print===false`), 'E32: Pen and Meeprinten are one choice');
    // Back to single-sided without holes.
    await openPrint();
    for (const [k, v] of [['punch', 'none'], ['duplex', 'false']]) await p.click(`dialog #setPaper [data-ps=${k}][data-v="${v}"]`);
    await p.click('dialog[open] .dlga button[type=button]');
  }

  // E84 follow-up: a cue whose line left the song stays on the member's own layer, drawn nowhere.
  // Tekenen -> Lagen offers to clear it, counted with the language's plural, in Dutch and in English.
  {
    const cat = lang => JSON.parse(readFileSync(new URL(`../../web/i18n/${lang}.json`, import.meta.url), 'utf8'));
    const nl = cat('nl'), en = cat('en');
    await freshTab(); await p.size(1440, 900); await sleep(300);
    await p.go('/liedjes/' + id);
    const me = await p.ev(`return (await (await fetch('/api/me')).json()).id`);
    const seed = n => p.ev(`const l=(await (await fetch('/api/ink/${id}')).json()).find(x=>x.layer===${me});
      const add=Array.from({length:${n}},(_,i)=>({id:'gone'+Date.now()+i,tool:'pen',color:'#1d1a17',w:0.09,s:'Coda 99',o:0,k:'',p:[[0,0],[2,0]]}));
      const r=await fetch('/api/ink/${id}/${me}',{method:'PUT',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({base:l?.rev??0,strokes:[...(l?.strokes??[]),...add]})});if(!r.ok)throw Error(await r.text())`);
    const looseText = async () => {
      await p.go('/liedjes/' + id);
      await p.until(`return !!${header('Refrein')}&&document.querySelectorAll('#pages svg.ak-ink').length>0`, 6000);
      await songAction(p, 'ink'); await sleep(200);
      // The scribbles are on Mijn laag; the pen starts on Alleen ik (E85).
      await p.ev(`document.querySelector('#inkBar [data-target=me]')?.click()`); await sleep(150);
      await p.ev(`document.querySelector('#inkBar details.layers')?.setAttribute('open','')`);
      return p.until(`return document.querySelector('#inkBar [data-a=loose]')?.textContent`, 3000);
    };
    const lang = async v => { await p.go('/ik/instellingen'); await p.until(`return !!document.querySelector('[data-lang="${v}"]')`, 6000);
      await p.click(`[data-lang="${v}"]`); await p.until(`return document.documentElement.lang==='${v}'`, 12000) };
    await seed(1);
    const one = await looseText();
    check(one === nl['uiLiedjes.losseKrabbelsWissen_one'].replace('{n}', 1), 'Lagen: one loose scribble, in the singular', one);
    await seed(1);
    const two = await looseText();
    check(two === nl['uiLiedjes.losseKrabbelsWissen_other'].replace('{n}', 2), 'Lagen: two loose scribbles, in the plural', two);
    await lang('en');
    const twoEn = await looseText();
    check(twoEn === en['uiLiedjes.losseKrabbelsWissen_other'].replace('{n}', 2) && !/krabbel|wissen/.test(twoEn), 'Lagen: in English the button is English', twoEn);
    // The highlighter's tip on the pen bar is English too.
    const hl = await p.ev(`const b=document.querySelector('#inkBar [data-tool=hl]');return b&&[b.dataset.tip,b.getAttribute('aria-label')]`);
    check(hl && hl[0] === en['uiLiedjes.markeerstift'] && hl[1] === en['uiLiedjes.markeerstift'], 'Pen bar: in English the highlighter tip is English', hl);
    await p.click('#inkBar [data-a=loose]'); await sleep(300);
    const left = await p.until(`const l=(await (await fetch('/api/ink/${id}')).json()).find(x=>x.layer===${me});return !(l?.strokes??[]).some(s=>s.s==='Coda 99')`, 6000);
    check(left && !await p.ev(`return !!document.querySelector('#inkBar [data-a=loose]')`), 'Lagen: the button clears the loose scribbles and goes');
    await lang('nl');
  }

  // S34 (J11 row 34): Noor gums Bram's marks on the band layer. The shared undo toast names
  // them ("2 krabbels van Bram weggegumd op de bandlaag.") and Ongedaan maken brings them back
  // for the band. Her own band strokes keep the pen's local undo, no toast. In the basement
  // (the ink route blocked) a band stroke waits on the device, survives a reload and reaches
  // the band when the network returns.
  {
    const bcall = (method, path, body) => q.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
    const bandInk = () => p.ev(`const l=(await (await fetch('/api/ink/${id}')).json()).find(x=>x.layer===0);return l?l.strokes:[]`);
    const bramStroke = sid => ({ id: sid, tool: 'pen', color: '#c0392b', w: 0.15, s: 'Refrein', o: 0, k: '', p: Array.from({ length: 15 }, (_, i) => [2 + i * 0.5, 0.4]) });
    const now0 = (await bcall('GET', `/api/ink/${id}`)).j?.find(l => l.layer === 0);
    const put = await bcall('PUT', `/api/ink/${id}/0`, { base: now0?.rev ?? 0, strokes: [...(now0?.strokes ?? []), bramStroke('bram-b1'), bramStroke('bram-b2')] });
    check(put.status === 200, 'S34: Bram marks the band layer twice', put.status);
    const toastText = () => p.ev(`const t=document.getElementById('toast');return t&&!t.hidden?t.textContent:''`);
    const has = sid => `!!document.querySelector('#pages svg.ak-ink path[data-id="${sid}"]')`;
    const gumOver = async sid => {
      const r = await p.until(`const e=document.querySelector('#pages svg.ak-ink [data-id="${sid}"]');if(!e)return;e.scrollIntoView({block:'center'});
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const b=e.getBoundingClientRect();return b.width?{x:b.left+b.width/2,y:b.top+b.height/2,w:b.width}:null`, 5000);
      if (!r) return false;
      await pen('mouseMoved', r.x - r.w / 2, r.y, { hover: true });
      await pen('mousePressed', r.x - r.w / 2, r.y);
      for (let i = 1; i <= 10; i++) await pen('mouseMoved', r.x - r.w / 2 + i * r.w / 10, r.y);
      await pen('mouseReleased', r.x + r.w / 2, r.y);
      return true;
    };
    for (const [vw, vh] of [[1440, 900], [390, 844]]) {
      await freshTab(); await p.size(vw, vh); await sleep(300);
      if (vw === 390) { // the first width gummed both: Bram draws them again
        const l = (await bcall('GET', `/api/ink/${id}`)).j?.find(x => x.layer === 0);
        await bcall('PUT', `/api/ink/${id}/0`, { base: l?.rev ?? 0, strokes: [...(l?.strokes ?? []).filter(s => !s.id.startsWith('bram-')), bramStroke('bram-b1'), bramStroke('bram-b2')] });
      }
      await p.go('/liedjes/' + id);
      check(await p.until(`return ${has('bram-b1')}&&${has('bram-b2')}`, 6000), `S34 ${vw}: Noor sees Bram's band marks`);
      await songAction(p, 'ink'); await sleep(200);
      await p.click('#inkBar [data-target=band]'); await sleep(100);
      // A double tap locks the gum: one swipe takes both of Bram's marks.
      await p.click('#inkBar [data-tool=eraser]'); await p.click('#inkBar [data-tool=eraser]'); await sleep(100);
      check(await p.ev(`return document.querySelector('#inkBar [data-tool=eraser]')?.dataset.gum`) === 'locked', `S34 ${vw}: a double tap locks the gum`);
      await gumOver('bram-b1');
      check(await p.until(`return !${has('bram-b1')}&&!${has('bram-b2')}`, 3000), `S34 ${vw}: the gum takes Bram's marks off the band layer`);
      const t1 = await p.until(`const t=document.getElementById('toast');return t&&!t.hidden&&/weggegumd op de bandlaag/.test(t.textContent)&&t.textContent`, 3000);
      check(t1 && /^2 krabbels van Bram weggegumd op de bandlaag\./.test(t1) && /Ongedaan maken/.test(t1), `S34 ${vw}: the shared undo toast names Bram's marks on the band layer`, t1 || await toastText());
      for (const scheme of ['light', 'dark']) {
        await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
        await p.ev(`document.getElementById('toast')?.dispatchEvent(new MouseEvent('mouseenter'))`); await sleep(250);
        await shot(`s34-gum-${vw}-${scheme}`);
      }
      await p.send('Emulation.setEmulatedMedia', { features: [] });
      const gone = await p.until(`const l=(await (await fetch('/api/ink/${id}')).json()).find(x=>x.layer===0);return l&&!l.strokes.some(s=>s.id.startsWith('bram-'))`, 5000);
      check(gone, `S34 ${vw}: the band layer is saved without them`);
      await p.click('#toast button.undo');
      check(await p.until(`return ${has('bram-b1')}&&${has('bram-b2')}`, 3000), `S34 ${vw}: Ongedaan maken puts Bram's marks back on the sheet`);
      const back = await p.until(`const l=(await (await fetch('/api/ink/${id}')).json()).find(x=>x.layer===0);const b=l&&l.strokes.filter(s=>s.id.startsWith('bram-'));return b&&b.length===2&&b`, 5000);
      check(back && back.every(s => s.by === (put.j?.strokes?.find(x => x.id === 'bram-b1')?.by)), `S34 ${vw}: and back for the band, still Bram's`, back);
      // Her own band stroke gummed: no toast (the pen's own undo covers it).
      await p.ev(`document.getElementById('toast').hidden=true`);
      await p.click('#inkBar [data-tool=eraser]'); // unlock: back to the pen
      const ln = await target(lyricN(vw === 1440 ? 9 : 21));
      await penStroke(ln.x, ln.y);
      const mine = await p.until(`const l=(await (await fetch('/api/ink/${id}')).json()).find(x=>x.layer===0);const m=l&&l.strokes.find(s=>!s.id.startsWith('bram-')&&!window.__s34seen?.includes(s.id));return m&&m.id`, 5000);
      await p.ev(`(window.__s34seen??=[]).push(${JSON.stringify(mine)})`);
      check(!!mine, `S34 ${vw}: Noor draws on the band layer`, mine);
      await p.click('#inkBar [data-tool=eraser]'); await sleep(80);
      await gumOver(mine);
      await sleep(600);
      const t2 = await toastText();
      check(!/weggegumd/.test(t2), `S34 ${vw}: gumming her own band stroke shows no band toast`, t2);
      await p.ev(`document.querySelector('#inkBar [data-a=close]')?.click()`);
    }
    // Offline: the ink route does not answer. A band stroke waits on the device.
    await freshTab(); await p.size(1440, 900); await sleep(300);
    await p.go('/liedjes/' + id);
    await p.until(`return ${has('bram-b1')}`, 6000);
    await p.send('Network.enable');
    await p.send('Network.setBlockedURLs', { urls: ['*/ink/*'] }); // /api/b/{band}/ink/…
    await songAction(p, 'ink'); await sleep(200);
    await p.click('#inkBar [data-target=band]'); await sleep(100);
    const ol = await target(lyricN(11));
    await penStroke(ol.x, ol.y);
    const waiting = await p.until(`for(const k of Object.keys(localStorage))if(k.startsWith('akkoord.ink.wait.')){const v=JSON.parse(localStorage.getItem(k));if(v&&Object.values(v).some(l=>l.add?.length))return k}`, 4000);
    check(!!waiting, 'S34 offline: the band stroke waits on this device', waiting);
    // Offline, gumming Bram's mark says it goes to the band once online.
    await p.click('#inkBar [data-tool=eraser]'); await sleep(80);
    await gumOver('bram-b2'); // the two marks lie on each other: the one-shot gum takes one of them
    const gummed = await p.until(`return ['bram-b1','bram-b2'].find(x=>!document.querySelector('#pages svg.ak-ink path[data-id="'+x+'"]'))`, 3000);
    const other = gummed === 'bram-b1' ? 'bram-b2' : 'bram-b1';
    const t3 = await p.until(`const t=document.getElementById('toast');return t&&!t.hidden&&/weggegumd/.test(t.textContent)&&t.textContent`, 3000);
    check(t3 && /1 krabbel van Bram weggegumd op de bandlaag/.test(t3) && /zodra je online bent/.test(t3), 'S34 offline: the gum toast says it reaches the band once online', t3);
    for (const scheme of ['light', 'dark']) {
      await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
      await p.ev(`document.getElementById('toast')?.dispatchEvent(new MouseEvent('mouseenter'))`); await sleep(250);
      await shot(`s34-gum-offline-1440-${scheme}`);
    }
    await p.send('Emulation.setEmulatedMedia', { features: [] });
    const drawnIds = await p.ev(`return [...document.querySelectorAll('#pages svg.ak-ink path[data-id]')].map(e=>e.dataset.id)`);
    // A reload in the basement keeps it.
    await p.go('/liedjes/' + id);
    await p.until(`return !!${header('Refrein')}`, 6000);
    await sleep(800);
    const after = await p.ev(`return [...document.querySelectorAll('#pages svg.ak-ink path[data-id]')].map(e=>e.dataset.id)`);
    const fresh = drawnIds.filter(x => !x.startsWith('bram-'));
    const kept = await p.ev(`for(const k of Object.keys(localStorage))if(k.startsWith('akkoord.ink.wait.'))return JSON.parse(localStorage.getItem(k))`);
    const newId = kept && Object.values(kept).flatMap(l => l.add ?? [])[0];
    check(newId && gummed && after.includes(newId) && !after.includes(gummed) && after.includes(other), 'S34 offline: after a reload the waiting stroke is still on the sheet, the gummed mark still gone', { newId, gummed, after, fresh });
    await shot('s34-offline-reload-1440');
    for (const [vw, vh] of [[390, 844]]) for (const scheme of ['light', 'dark']) {
      await p.size(vw, vh); await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] }); await sleep(400);
      await shot(`s34-offline-reload-${vw}-${scheme}`);
    }
    await p.send('Emulation.setEmulatedMedia', { features: [] }); await p.size(1440, 900);
    // The network returns: the stroke reaches the band, merged with what is there, Bram's other mark untouched.
    await p.send('Network.setBlockedURLs', { urls: [] });
    await p.ev(`dispatchEvent(new Event('online'))`);
    const arrived = await p.until(`const l=(await (await fetch('/api/ink/${id}')).json()).find(x=>x.layer===0);return l&&l.strokes.some(s=>s.id===${JSON.stringify(newId ?? 'none')})&&l.strokes.map(s=>s.id)`, 8000);
    check(arrived && arrived.includes(other) && !arrived.includes(gummed), 'S34 offline: back online the stroke and the gum reach the band, Bram\'s other mark stays', arrived);
    check(await p.until(`return !Object.keys(localStorage).some(k=>k.startsWith('akkoord.ink.wait.')&&Object.values(JSON.parse(localStorage.getItem(k))||{}).some(l=>l.add?.length||l.del?.length))`, 4000), 'S34 offline: nothing waits on the device any more');
    const seen = await q.ev(`const l=(await (await fetch('/api/ink/${id}')).json()).find(x=>x.layer===0);return l&&l.strokes.map(s=>s.id)`);
    check(seen && seen.includes(newId), 'S34 offline: Bram receives the stroke', seen);
  }

  // E93: Bram's private pen goes with him when he stops reading the band (made aanhang):
  // Ik → Eigen aantekeningen lists it by song title as a count; Noor never receives it.
  {
    const qcall = (method, path, body) => q.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
    const mine = (await qcall('GET', `/api/ink/${id}`)).j?.find(l => l.private);
    const put = await qcall('PUT', `/api/ink/${id}/private`, { base: mine?.rev ?? 0, strokes: [{ id: 'bram-adem', tool: 'pen', w: 0.12, s: 'Refrein', o: 0, k: '', p: [[1, 0.5], [3, 0.6]] }] });
    check(put.status === 200, 'E93: Bram draws with his own private pen', put.status);
    const bram = (await qcall('GET', '/api/me')).j.id;
    check((await p.ev(`return (await fetch('/api/members/${bram}/tier',{method:'PUT',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({tier:'aanhang'})})).status`)) === 200, 'E93: Noor makes Bram aanhang');
    await q.send('Page.bringToFront');
    await q.size(390, 844);
    await sleep(800);
    let kept = null;
    for (let i = 0; i < 20 && !kept; i++) { try { kept = (await qcall('GET', '/api/me/aantekeningen')).j } catch { await sleep(300) } }
    check(kept?.length === 1 && kept[0].eigen_inkt.length === 1 && kept[0].eigen_inkt[0].strokes === 1 && !JSON.stringify(kept).includes('bram-adem'), 'E93: his pen is kept for him as a count, the strokes stay in his export', kept);
    for (let i = 0; i < 20; i++) { try { await q.go('/ik/aantekeningen'); break } catch { await sleep(300) } }
    check(await q.until(`const t=document.getElementById('ikNotes')?.innerText||'';return t.includes('Privé-pen')&&t.includes('1 streek')`, 9000), 'E93: Ik → Eigen aantekeningen shows his pen at 390');
    check(!(await p.ev(`return (await (await fetch('/api/ink/${id}')).text()).includes('bram-adem')`)), 'E93: Noor never receives his strokes');
  }
  finish();
} catch (e) { finish(e) }
