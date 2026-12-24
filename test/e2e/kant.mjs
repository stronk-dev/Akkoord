// P44, P50, P53. Kanttekeningen: a note in the margin beside a passage, a brace
// spanning exactly the lines it covers (one line, a run, or the whole
// section), kept in the song text (">> text" under a header or line, ">> text {"
// … ">> }" around a run). Added from the sheet: "+ Kanttekening" in the margin
// (mouse over a header or line), the section panel a header tap opens (P53:
// the same reading actions on a right click or long press). Works in a
// transposed view. Shown in the margin at 1440 (and on stage and paper), with
// the brace and a marker at 390. A comment after a header ("[Couplet 1] rustig")
// shows quietly after the name. The scat drops all of it (Go: internal/scat).
import { page, check, finish, sleep } from './cdp.mjs';
import { joined, clipped } from './labels.mjs';
const [base, invite, second] = process.argv.slice(2);
const p = await page(base);
const shot = async name => { if (process.env.E2E_SHOTS) await p.shot(process.env.E2E_SHOTS + '/kant-' + name + '.png') };
const body = (id) => p.ev(`return (await (await fetch('/api/songs/${id}')).json()).body`);
const song = `Title: Kantlijn
Key: Am

[Couplet 1] rustig
Am        F
Regen op het dak
C         G
valt zacht op straat
G         Am
onder de lamp

[Refrein]
F         G
Laat maar komen
Am        F
alles wat er komt
`;
const header = name => `[...document.querySelectorAll('#pages .ak-sh[data-hr]')].find(h=>h.textContent.startsWith(${JSON.stringify(name)}))`;
const lyric = text => `[...document.querySelectorAll('#pages .ak-ly')].find(x=>x.textContent.includes(${JSON.stringify(text)}))`;
// S73: the hover button's own contrast, in the theme that is on: its glyph and
// dashed edge reach 3:1 against the sheet around it (a UI component, WCAG
// 1.4.11), its label 4.5:1 against its own fill (small text, 1.4.3). The
// button's opacity counts, as it paints.
const plusContrast = () => p.ev(`const b=document.getElementById('kantPlus');if(!b||b.hidden)return null;
  const rgb=c=>{const m=c.match(/[\\d.]+/g).map(Number);return [m[0],m[1],m[2],m.length>3?m[3]:1]};
  const over=(f,g)=>[0,1,2].map(i=>f[i]*f[3]+g[i]*(1-f[3]));
  const lum=c=>{const f=x=>{x/=255;return x<=0.03928?x/12.92:((x+0.055)/1.055)**2.4};return 0.2126*f(c[0])+0.7152*f(c[1])+0.0722*f(c[2])};
  const ratio=(a,c)=>{const x=lum(a),y=lum(c);return Math.round((Math.max(x,y)+0.05)/(Math.min(x,y)+0.05)*100)/100};
  const a=b.getBoundingClientRect();let under=null;
  for(const e of document.elementsFromPoint(a.left-3,a.top+a.height/2)){if(e===b||b.contains(e))continue;
    for(let x=e;x;x=x.parentElement){const c=rgb(getComputedStyle(x).backgroundColor);if(c[3]>0.99){under=c;break}}if(under)break}
  under=under||rgb(getComputedStyle(document.body).backgroundColor);
  const s=getComputedStyle(b),op=Number(s.opacity),fill=over(rgb(s.backgroundColor),under);
  const seen=c=>over([...over(c,fill).slice(0,3),op],under);
  const ink=seen(rgb(s.color)),edge=seen(rgb(s.borderTopColor)),face=over([...fill,op],under);
  return {lone:b.classList.contains('lone'),color:s.color,border:s.borderTopColor,glyph:ratio(ink,under),edge:ratio(edge,under),label:ratio(ink,face)}`);
// The mouse over a header or line, then a press on "+ Kanttekening" (no drag).
const plusOn = async (el) => {
  await p.ev(`const e=${el};const r=e.getBoundingClientRect();e.dispatchEvent(new PointerEvent('pointerover',{bubbles:true,pointerType:'mouse',clientX:r.left+8,clientY:r.top+4}))`);
  const at = await p.until(`const b=document.getElementById('kantPlus');if(!b||b.hidden)return;const r=b.getBoundingClientRect();return {x:r.left,y:r.top,w:r.width,h:r.height}`, 3000);
  return at;
};
const press = () => p.ev(`const b=document.getElementById('kantPlus'),r=b.getBoundingClientRect(),o={bubbles:true,pointerType:'mouse',pointerId:1,clientX:r.left+5,clientY:r.top+5};
  b.dispatchEvent(new PointerEvent('pointerdown',o));b.dispatchEvent(new PointerEvent('pointerup',o));b.dispatchEvent(new MouseEvent('click',o))`);
// aud: who reads it (P61 B, E85): a new note starts as Alleen ik; 'band' writes the band's text.
const answer = async (text, aud = 'band') => {
  check(await p.until("const b=document.getElementById('kantBar');return b&&!b.hidden&&document.activeElement===b.querySelector('input')", 3000), 'the kanttekening bar opens with the field focused');
  await p.ev(`const a=document.querySelector('#kantBar [data-aud=${aud}]');if(a&&a.getAttribute('aria-pressed')!=='true')a.click();const i=document.querySelector('#kantBar input');i.value=${JSON.stringify(text)};i.form.requestSubmit(i.form.querySelector('.pri'))`);
};
const saved = (id, part) => p.until(`return (await (await fetch('/api/songs/${id}')).json()).body.includes(${JSON.stringify(part)})`, 8000);

try {
  await p.join(invite, 'Noor');
  await p.size(1440, 900); await sleep(250);
  const id = await p.ev(`const r=await fetch('/api/songs',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({body:${JSON.stringify(song)}})});return (await r.json()).id`);
  await p.ev("localStorage.setItem('akkoord.songs.view',JSON.stringify({sheet:'screen',edit:false,prev:true}))");
  await p.go('/liedjes/' + id);
  check(await p.until("return !!document.querySelector('#pages .ak-sh[data-hr]')"), 'the sheet is drawn');
  check(await p.ev("return !document.querySelector('#pages .ak-km')"), 'no margin while the song has no kanttekening');
  const remark = await p.ev(`const h=${header('Couplet 1')};const r=h.querySelector('.ak-rm');return {name:h.closest('[data-sec]').dataset.sec, rm:r?.textContent, quiet:r&&getComputedStyle(r).fontStyle==='italic'}`);
  check(remark.name === 'Couplet 1' && remark.rm === 'rustig' && remark.quiet, 'a comment after a header shows quietly after the name; the section keeps its name', remark);

  // Journey 1 (1440): the mouse over the Refrein header shows "+ Kanttekening" beside it; press, type, Enter.
  const at = await plusOn(header('Refrein'));
  const beside = await p.ev(`const h=${header('Refrein')}.getBoundingClientRect(), t=${header('Refrein')}.firstChild;const rg=document.createRange();rg.selectNodeContents(t);const tr=rg.getBoundingClientRect();return {level:Math.abs(${at?.y ?? 0}-h.top)<30, right:${at?.x ?? 0}>tr.right+20}`);
  check(at && beside.level && beside.right, '"+ Kanttekening" shows in the margin beside the header, level with it', { at, beside });
  await shot('plus-1440');
  await press();
  check(await p.until("return document.querySelector('#kantBar [data-kb-what]')?.textContent.includes('Refrein (hele sectie)')", 3000), 'pressing it on a header takes the whole section');
  check(await p.ev("return document.querySelectorAll('#pages .ak-ksel').length>=4"), 'the section is lit while the bar is open');
  await answer('Fuzz aan · ingetogen, bouwt op');
  check(await saved(id, '[Refrein]\n>> Fuzz aan · ingetogen, bouwt op\nF'), 'saved as a ">>" line right under the header');
  const side = await p.until(`const n=document.querySelector('#pages .ak-kt.ak-ks'); if(!n) return;
    const sec=n.closest('.ak-b'), h=sec.querySelector('.ak-sh'), lines=[...sec.querySelectorAll('.ak-ly,.ak-cl')], kb=sec.querySelector('.ak-kb.ak-kbs');
    const nr=n.getBoundingClientRect(), hr=h.getBoundingClientRect(), right=Math.max(...lines.map(l=>l.getBoundingClientRect().right)), br=kb?.getBoundingClientRect(), last=lines[lines.length-1].getBoundingClientRect();
    return {text:n.textContent, level:Math.abs(nr.top-hr.top)<hr.height, beside:nr.left>=right-1, brace:!!kb && br.top<=hr.bottom && Math.abs(br.bottom-last.bottom)<8, whole:n.scrollHeight<=n.clientHeight+1,
      wide:lines.filter(l=>l.scrollWidth>l.clientWidth+1).length}`, 4000);
  check(side?.text === 'Fuzz aan · ingetogen, bouwt op' && side.level && side.beside && side.brace && side.whole && !side.wide,
    'at 1440 the section note sits in the margin level with its header, a brace down the whole section, the text untouched', side);

  // Journey 2: a run of two lines. "+ Kanttekening" on the first line, a tap on the second, type.
  await plusOn(lyric('Regen op het dak'));
  await press();
  check(await p.until("return document.querySelector('#kantBar [data-kb-what]')?.textContent.includes('bij deze regel')", 3000), 'pressing it on a line starts with that line');
  await p.ev(`${lyric('valt zacht op straat')}.click()`);
  check(await p.until("return document.querySelector('#kantBar [data-kb-what]')?.textContent.includes('bij 2 regels')", 2000), 'a tap on another line takes the lines up to it');
  await answer('rustig opbouwen');
  check(await saved(id, '[Couplet 1] rustig\n>> rustig opbouwen {\nAm        F\nRegen op het dak\nC         G\nvalt zacht op straat\n>> }\nG'), 'a run is saved as ">> text {" before its first line and ">> }" after its last');
  const brace = await p.until(`const n=[...document.querySelectorAll('#pages .ak-kt:not(.ak-ks)')].find(x=>x.textContent==='rustig opbouwen'); if(!n) return;
    const kb=document.querySelector('#pages .ak-kb[data-kr="'+n.dataset.kr+'"]'); if(!kb) return;
    const a=[...document.querySelectorAll('#pages .ak-cl')].find(x=>x.nextElementSibling?.textContent.includes('Regen op het dak')).getBoundingClientRect(), b=${lyric('valt zacht op straat')}.getBoundingClientRect(), c=${lyric('onder de lamp')}.getBoundingClientRect(), r=kb.getBoundingClientRect(), t=n.getBoundingClientRect();
    return {top:Math.abs(r.top-a.top)<8, bottom:Math.abs(r.bottom-b.bottom)<8, notNext:r.bottom<c.top+2, level:Math.abs(t.top-a.top)<a.height+2}`, 4000);
  check(brace?.top && brace.bottom && brace.notNext && brace.level, 'the brace spans exactly the two lines (not the third) and the note starts level with the first', brace);
  await sleep(300); await shot('sheet-1440');

  // E85 (P61 A/B): a new kanttekening starts as Alleen ik, Band one tap. Alleen ik is the author's
  // own margin: never in the band's text, only on the author's sheet, kept at its line across revisions.
  const q = await page(base);
  await q.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__live=[];const E=window.EventSource;if(E)window.EventSource=class extends E{constructor(...a){super(...a);this.addEventListener('message',e=>window.__live.push(e.data))}}` });
  await q.join(second, 'Bram');
  await q.size(1440, 900);
  await q.go('/liedjes/' + id);
  await q.until("return !!document.querySelector('#pages .ak-sh[data-hr]')");
  await p.send('Page.bringToFront');
  await plusOn(lyric('onder de lamp'));
  // W45 (W41 words): where a note can be kept for me alone, the "+" says Mijn notitie, and so does the bar.
  check(await p.ev("return document.getElementById('kantPlus')?.textContent.trim()") === 'Mijn notitie', 'W45: the margin "+" says Mijn notitie where a new note starts as Alleen ik', await p.ev("return document.getElementById('kantPlus')?.textContent"));
  await press();
  const aud = await p.until(`const b=document.getElementById('kantBar');if(!b||b.hidden)return;const me=b.querySelector('[data-aud=me]'),band=b.querySelector('[data-aud=band]'),i=b.querySelector('input');
    return {me:me?.getAttribute('aria-pressed')||'', band:band?.getAttribute('aria-pressed')||'', meText:me?.textContent.trim(), save:b.querySelector('.pri')?.textContent.trim(), before:!!me&&!!(me.compareDocumentPosition(i)&Node.DOCUMENT_POSITION_FOLLOWING)}`, 3000);
  check(aud?.me === 'true' && aud.band === 'false' && aud.meText === 'Alleen ik' && aud.save === 'Voor mij bewaren' && aud.before,
    'E85: a new kanttekening starts as Alleen ik, the choice before the field, saved with Voor mij bewaren', aud);
  await p.ev("document.querySelector('#kantBar [data-aud=band]')?.click()");
  const bandAud = await p.ev(`const b=document.getElementById('kantBar');return {save:b.querySelector('.pri')?.textContent.trim(), hint:b.textContent.includes('Ook invallers lezen dit')}`);
  check(bandAud.save === 'Voor de band bewaren' && bandAud.hint, 'E85: Band is one tap: Voor de band bewaren, Ook invallers lezen dit', bandAud);
  check(await p.ev("return document.querySelector('#kantBar [data-kb-what]')?.textContent.startsWith('Kanttekening')"), 'W45: for the band the bar says Kanttekening');
  await p.ev("document.querySelector('#kantBar [data-aud=me]')?.click()");
  check(await p.ev("return document.querySelector('#kantBar [data-kb-what]')?.textContent.startsWith('Mijn notitie bij deze regel')"), 'W45: for me alone the bar says Mijn notitie', await p.ev("return document.querySelector('#kantBar [data-kb-what]')?.textContent"));
  const textBefore = await body(id);
  await shot('own-bar-1440');
  await answer('pas na de kick', 'me');
  const own = await p.until(`const r=await fetch('/api/margin/${id}');if(!r.ok)return;const j=await r.json();return j.find(n=>n.text==='pas na de kick')`, 6000);
  check(own && (await body(id)) === textBefore, 'E85: Voor mij bewaren keeps the note apart: the band text is unchanged, the note is the author\'s own', { own });
  const ownAt = (P, line) => P.until(`const l=[...document.querySelectorAll('#pages .ak-ly')].find(x=>x.textContent.includes(${JSON.stringify(line)}));
    const o=[...document.querySelectorAll('#pages [data-own]')].find(e=>(e.textContent+' '+(e.getAttribute('aria-label')||'')).includes('pas na de kick'));if(!l||!o)return;
    const c=l.previousElementSibling?.matches('.ak-cl')?l.previousElementSibling:l, a=c.getBoundingClientRect(), r=o.getBoundingClientRect();
    const chords=[...o.closest('.ak-b').querySelectorAll('.ak-c')].filter(x=>{const b=x.getBoundingClientRect();return b.right>r.left&&b.left<r.right&&b.bottom>r.top&&b.top<r.bottom}).length;
    return {level:Math.abs(r.top-a.top)<a.height+4, lock:!!o.querySelector('svg'), chords}`, 5000);
  const shown = await ownAt(p, 'onder de lamp');
  check(shown?.level && shown.lock && !shown.chords, 'E85: at 1440 the own note shows level with its line, with a lock, over no chord', shown);
  await shot('own-1440');
  // Another member: nothing of it in the sheet, the responses or the live channel.
  await q.send('Page.bringToFront');
  await q.go('/liedjes/' + id);
  await q.until("return !!document.querySelector('#pages .ak-sh[data-hr]')");
  const other = await q.ev(`const m=await (await fetch('/api/margin/${id}')).json(), i=await (await fetch('/api/ink/${id}')).text();
    return {margin:m.length, ink:i.includes('"private"'), dom:document.body.innerHTML.includes('pas na de kick')||!!document.querySelector('#pages [data-own]'), live:(window.__live||[]).filter(d=>['pas na de kick','/api/margin','/private'].some(x=>d.includes(x)))}`);
  check(other.margin === 0 && !other.ink && !other.dom && !other.live.length, 'E85: a bandmate receives no own note of another: not in the sheet, the responses or live events', other);
  // Rule 4: Bram adds a section above; the note stays at its line in the new revision.
  const putBody = (P, f) => P.ev(`const d=await (await fetch('/api/songs/${id}')).json();const r=await fetch('/api/songs/${id}',{method:'PUT',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({base:d.rev,body:(${f})(d.body)})});return r.status`);
  check(await putBody(q, "b=>b.replace('[Couplet 1]','[Intro]\\nAm\\n\\n[Couplet 1]')") === 200, 'Bram adds an intro above');
  await p.send('Page.bringToFront');
  await p.go('/liedjes/' + id);
  const kept = await ownAt(p, 'onder de lamp');
  check(kept?.level && !kept.chords, 'E85: after a bandmate\'s revision the own note is still at its line', kept);
  // A rewritten line: no guess. The note waits under Nog te plaatsen and is placed again by a tap.
  check(await putBody(q, "b=>b.replace('onder de lamp','onder de maan')") === 200, 'Bram rewrites the line');
  await p.go('/liedjes/' + id);
  await p.until(`return !!${lyric('onder de maan')}`, 6000);
  await sleep(600);
  check(await p.ev("return ![...document.querySelectorAll('#pages [data-own]')].some(e=>(e.textContent+(e.getAttribute('aria-label')||'')).includes('pas na de kick'))"), 'E85: an own note whose line was rewritten is not shown at a guessed place');
  const { songAction } = await import('./song-actions.mjs');
  await songAction(p, 'mynotes');
  const waits = await p.until(`const b=document.getElementById('ownNotes');if(!b||!b.offsetWidth)return;return {text:b.textContent, place:!!b.querySelector('[data-own-place]')}`, 4000);
  check(waits?.text.includes('Nog te plaatsen') && waits.text.includes('pas na de kick') && waits.place, 'E85: Mijn kanttekeningen lists it under Nog te plaatsen with Plek kiezen', waits);
  await shot('own-waits-1440');
  await p.click('#ownNotes [data-own-place]');
  check(await p.until("const b=document.getElementById('kantBar');return b&&!b.hidden&&b.querySelector('input')?.value==='pas na de kick'", 3000), 'Plek kiezen opens the note in the bar');
  await p.ev(`${lyric('onder de maan')}.click()`);
  await p.ev("const f=document.querySelector('#kantBar form');f.requestSubmit(f.querySelector('.pri'))");
  const placed = await ownAt(p, 'onder de maan');
  check(placed?.level, 'E85: a tap on the new line and Voor mij bewaren place it again', placed);
  check(!(await body(id)).includes('pas na de kick'), 'the band text never received it');

  // Journey 3: transposed (my own view +1): a kanttekening still works and writes the band text.
  const before = await body(id);
  await p.click('#sUp');
  check(await p.until("return document.getElementById('vSongs').classList.contains('transformed')", 3000), 'the view is transposed');
  await plusOn(lyric('alles wat er komt'));
  await press();
  await answer('stop op 4');
  check(await saved(id, 'alles wat er komt\n>> stop op 4'), 'a line note is saved under its lyric while transposed');
  const after = await body(id);
  check(after.replace('\n>> stop op 4', '') === before, 'only the note changed: chords stay in the band key', { before, after });
  check(await p.until("return [...document.querySelectorAll('#pages .ak-kt')].some(n=>n.textContent==='stop op 4')", 3000), 'and it shows in the transposed sheet');
  await p.click('#sMineX'); await p.until("return !document.getElementById('vSongs').classList.contains('transformed')", 3000);

  // P53: a tap on a header opens the section panel (not the generic menu): the name as title,
  // its kanttekening under it, five tiles and no arrangement actions; it stands clear of the section.
  await p.ev(`${header('Refrein')}.click()`);
  const pan = await p.until(`const b=document.getElementById('secBar'); if(!b||b.hidden) return;
    const sec=document.querySelector('#pages .ak-ssel'), r=sec?.getBoundingClientRect(), q=b.getBoundingClientRect();
    return {ctx:!!document.querySelector('.ctx'), edit:!!b.querySelector('[contenteditable], [data-sb=name], .sb-chip'), name:b.querySelector('.sb-n')?.textContent, note:b.querySelector('.sb-k')?.textContent,
      tiles:[...b.querySelectorAll('.sb-tile')].map(t=>t.textContent.trim()), groups:[...b.querySelectorAll('.sb-gh')].map(g=>g.textContent),
      lit:sec?.dataset.sec, clear:!!r && (q.right<=r.left||q.left>=r.right||q.bottom<=r.top||q.top>=r.bottom), emoji:/\\p{Extended_Pictographic}/u.test(b.textContent), svgs:b.querySelectorAll('svg').length}`, 3000);
  check(pan && !pan.ctx && pan.name === 'Refrein' && pan.note === 'Fuzz aan · ingetogen, bouwt op' && pan.tiles.join('|') === 'Wissels drillen|Werklijst|Kanttekening|Mijn partij hier|Tab hieronder'
    && !pan.groups.length && !pan.edit && pan.lit === 'Refrein' && pan.clear && !pan.emoji && pan.svgs >= 4,
    'at 1440 a header tap opens the section panel: title, note, five reading tiles (Mijn partij hier, G25 B9), line icons; the section is lit and not covered', pan);
  console.log('section panel at 1440:', JSON.stringify(pan) ?? JSON.stringify(await p.ev("const b=document.getElementById('secBar');return {bar:!!b,hidden:b?.hidden,ctx:document.querySelector('.ctx')?.textContent.slice(0,80),html:b?.innerHTML.slice(0,200),lit:document.querySelector('#pages .ak-ssel')?.dataset.sec,style:b?.getAttribute('style')}")));
  await shot('panel-1440');
  await p.ev(`const h=${header('Refrein')};h.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerType:'mouse'}));h.click()`);
  check(await p.until("return document.getElementById('secBar').hidden && !document.querySelector('#pages .ak-ssel')", 2000), 'a second tap on the header closes it');
  // The secondary gesture opens the same reading panel.
  await p.ev(`const h=${header('Refrein')},r=h.getBoundingClientRect();h.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+5,clientY:r.top+5}))`);
  check(await p.until(`const b=document.querySelector('#secBar:not([hidden])');return b&&!document.querySelector('.ctx')&&!b.querySelector('[contenteditable],.sb-chip')&&[...b.querySelectorAll('.sb-tile')].map(e=>e.textContent.trim()).join('|')==='Wissels drillen|Werklijst|Kanttekening|Mijn partij hier|Tab hieronder'`),'right click opens the same five reading actions');
  await p.ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))"); await sleep(200);
  // A long press (here: right click) in the section's body keeps the section's own menu (P50 regression).
  await p.ev(`const l=${lyric('Laat maar komen')},r=l.getBoundingClientRect();l.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+5,clientY:r.top+5}))`);
  const bm = await p.until(`const c=document.querySelector('.ctx'); if(!c) return; return [...c.querySelectorAll('button .mi-l')].map(b=>b.firstChild.textContent)`, 3000);
  check(['Kanttekening', 'Op mijn werklijst', 'Wissels drillen', 'Grepen in de tabel'].every(x => bm?.includes(x)), 'a long press in a section body keeps the section menu with Werklijst, Wissels drillen and grips', bm);
  check(bm?.indexOf('Mijn notitie') === bm?.indexOf('Kanttekening') + 1, 'W45: the line menu offers Kanttekening for the band and Mijn notitie for me, side by side', bm);
  // Escape belongs to the focused menu item. Dispatching on document skips it.
  for (const type of ['rawKeyDown', 'keyUp']) await p.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  check(await p.until("return !document.querySelector('.ctx')"), 'Escape dismisses the section menu before editing');

  // Editing: tap the note, change it in the bar; the undo bar comes along.
  await p.ev(`document.querySelector('#pages .ak-kt.ak-ks').click()`);
  check(await p.until("return document.querySelector('#kantBar input')?.value==='Fuzz aan · ingetogen, bouwt op'", 3000), 'tapping a kanttekening opens it in the bar');
  await answer('Fuzz aan');
  check(await p.until(`const b=(await (await fetch('/api/songs/${id}')).json()).body;return b.includes('[Refrein]\\n>> Fuzz aan\\nF') && b.split('>> ').length===5`, 8000), 'editing replaces the line, never adds one');
  check(await p.until("const t=document.getElementById('toast');return !t.hidden && t.textContent.includes('Kanttekening bewaard voor de band.') && !!t.querySelector('.undo')", 2000), 'Ongedaan maken is offered after the edit, naming for whom (J11 row 4)', await p.ev("return document.getElementById('toast').textContent"));

  // The section itself is the entry for a note on a whole verse.
  await p.ev(`${header('Couplet 1')}.click()`);
  check(await p.until("const b=[...document.querySelectorAll('#secBar .sb-tile')].find(x=>x.textContent.trim()==='Kanttekening');if(b){b.click();return true}", 3000), 'Kanttekening on the desktop section panel');
  check(await p.until("return document.querySelector('#kantBar [data-kb-what]')?.textContent.includes('Couplet 1 (hele sectie)')", 3000), 'then the bar opens on that section');
  await p.ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
  check(await p.until("return document.getElementById('kantBar').hidden", 2000), 'Esc closes the bar without saving');

  // Stage and paper.
  await p.click('#sStage');
  check(await p.until("const t=[...document.querySelectorAll('#stage:not([hidden]) .ak-kt')].map(n=>n.textContent).join('|');return t.includes('Fuzz aan')&&t.includes('rustig opbouwen')&&!!document.querySelector('#stage .ak-kb')", 4000), 'the stage shows the kanttekeningen with their braces');
  await sleep(300); await shot('stage-1440');
  await p.click('#stageX'); await p.until("return document.getElementById('stage').hidden");
  await p.ev("window.print=()=>{};document.getElementById('sPrint').click()");
  check(await p.until("return [...document.querySelectorAll('#print .ak-kt')].length===3 && document.querySelectorAll('#print .ak-kb').length>=3", 3000), 'the printed sheet carries all three, with braces');

  // A narrow pane (an Opmaak panel beside the sheet, a small window): the notes stay written out.
  await p.size(900, 900); await sleep(500);
  const mid = await p.until("const n=[...document.querySelectorAll('#pages .ak-kt')];return n.length?{n:n.length,whole:n.every(x=>x.getBoundingClientRect().width>40)}:null", 4000);
  check(mid?.n === 3 && mid.whole, 'at 900 the notes are still written out in the margin', mid);

  // Journey 4 (390): brace and marker; a header tap opens the grouped bottom sheet; add, then remove.
  await p.size(390, 844); await sleep(400);
  const phone = await p.until(`const c=document.querySelector('#pages .ak-kc'), d=[...document.querySelectorAll('#pages .ak-kd')]; if(!c||!d.length) return;
    const pages=document.getElementById('pages');
    return {chip:c.textContent.trim(), markers:d.map(x=>x.getAttribute('aria-label')), braces:document.querySelectorAll('#pages .ak-kb').length, side:pages.scrollWidth>pages.clientWidth+1, margin:!document.querySelector('#pages .ak-kt')}`, 4000);
  check(phone?.chip === 'Fuzz aan' && phone.markers.includes('Kanttekening: rustig opbouwen') && phone.braces >= 3 && !phone.side && phone.margin,
    'at 390 the section note rides on its header, a run has its brace and a marker; nothing scrolls sideways', phone);
  await shot('sheet-390');
  const own390 = await ownAt(p, 'onder de maan');
  check(own390?.level && !own390.chords, 'E85: at 390 the own note is a marker at its line that covers no chord', own390);
  await p.ev(`${header('Couplet 1')}.click()`);
  const sm = await p.until(`const b=document.getElementById('secBar'); if(!b||b.hidden) return; const sec=document.querySelector('#pages .ak-ssel'), r=sec?.getBoundingClientRect(), q=b.getBoundingClientRect(), hd=sec?.querySelector('.ak-sh').getBoundingClientRect();
    return {ctx:!!document.querySelector('.ctx'), sheet:b.classList.contains('sheet'), name:b.querySelector('.sb-n')?.firstChild.textContent, first:b.querySelector('.sb-tile')?.textContent.trim(), wide:q.width>=380, headClear:!!hd&&(hd.bottom<=q.top||hd.top>=q.bottom), side:document.documentElement.scrollWidth>innerWidth}`, 3000);
  check(sm && !sm.ctx && sm.sheet && sm.name === 'Couplet 1' && sm.first === 'Wissels drillen' && sm.wide && sm.headClear && !sm.side,
    'at 390 a header tap opens the section panel as a sheet, titled with the section, Wissels drillen first, the header still in view', sm);
  await shot('panel-390');
  check(await p.until("const b=[...document.querySelectorAll('#secBar .sb-tile')].find(x=>x.textContent.trim()==='Kanttekening');if(b){b.click();return true}", 3000), 'Kanttekening in the panel');
  check(await p.until("return document.getElementById('secBar').hidden", 2000), 'the panel closes when a tool opens');
  await answer('zacht beginnen');
  check(await saved(id, '[Couplet 1] rustig\n>> zacht beginnen\n>> rustig opbouwen {'), 'a section note at 390 in two taps and the typed note');
  await p.ev(`[...document.querySelectorAll('#pages .ak-kd')].find(x=>x.getAttribute('aria-label')==='Kanttekening: rustig opbouwen').click()`);
  check(await p.until("return document.querySelector('#kantBar input')?.value==='rustig opbouwen'", 3000), 'tapping the marker opens the note in the bar');
  await shot('bar-390');
  await p.ev("document.querySelector('#kantBar [data-kb=rm]').click()");
  check(await p.until(`const b=(await (await fetch('/api/songs/${id}')).json()).body;return !b.includes('rustig opbouwen') && !b.includes('>> }')`, 8000), 'Weghalen removes both markers of the run');
  check((await body(id)).includes('>> Fuzz aan'), 'the other notes stay');

  // P53: rename, repeat and move a section from its panel (1440), each one undoable sheet edit.
  await p.size(1440, 900); await sleep(400);
  await p.click('#pEdit');
  await p.until(`return document.getElementById('vSongs').dataset.edit==='1'&&!!${header('Couplet 1')}`);
  const panelBtn = label => `[...document.querySelectorAll('#secBar:not([hidden]) button')].find(b=>b.textContent.trim()===${JSON.stringify(label)})`;
  await p.ev(`${header('Couplet 1')}.click()`);
  check(await p.until(`const b=document.querySelector('#secBar:not([hidden])');return b&&b.querySelector('.sb-nm[contenteditable]')&&!b.querySelector('.sb-tile')&&!/Grepen|Uitlijnen|Aanvullen/.test(b.textContent)&&['Tab hieronder','Herhalen','Dupliceren','Sectie omlaag'].every(k=>b.textContent.includes(k))`),'the editing panel contains arrangement, tab and naming actions');
  check(await p.until("const b=document.querySelector('#secBar [data-sb=name]');if(b){b.click();return true}", 3000), 'the panel offers Naam en opmerking');
  await p.ev(`const f=document.querySelector('#secBar form');f.n.value='Couplet';f.r.value='zacht';f.requestSubmit(f.querySelector('.pri'))`);
  check(await saved(id, '[Couplet] zacht\n>> zacht beginnen'), 'renaming writes the header with its new name and comment');
  await p.until(`return !!${header('Couplet')}`, 3000);
  await p.ev(`${header('Couplet')}.click()`);
  check(await p.until(`const b=${panelBtn('Sectie omlaag')};if(b){b.click();return true}`, 3000), 'the panel offers Sectie omlaag');
  check(await p.until(`const b=(await (await fetch('/api/songs/${id}')).json()).body;return b.indexOf('[Refrein]')<b.indexOf('[Couplet]')`, 8000), 'Sectie omlaag puts it after the chorus');
  await p.until(`return !!${header('Refrein')}`, 3000);
  await p.ev(`${header('Refrein')}.click()`);
  check(await p.until(`const b=${panelBtn('Herhalen')};if(b){b.click();return true}`, 3000), 'the panel offers Herhalen');
  check(await p.until(`const b=(await (await fetch('/api/songs/${id}')).json()).body;return b.split('[Refrein]').length===3`, 8000), 'Herhalen adds an empty repeat header after the chorus');

  // P53: in Bewerken a click on a header line in the text opens the same panel, not the small popover.
  await p.ev("localStorage.setItem('akkoord.songs.view',JSON.stringify({sheet:'screen',edit:true,prev:true}))");
  await p.go('/liedjes/' + id);
  await p.until("return !!document.getElementById('src')?.value.includes('[Couplet]')", 6000);
  await p.ev(`const ta=document.getElementById('src'),row=ta.value.split('\\n').findIndex(l=>l.startsWith('[Couplet'));ta.scrollTop=Math.max(0,row*parseFloat(getComputedStyle(ta).lineHeight)-40);
    const cs=getComputedStyle(ta),r=ta.getBoundingClientRect(),lh=parseFloat(cs.lineHeight),y=r.top+parseFloat(cs.paddingTop)+(row+.5)*lh-ta.scrollTop,x=r.left+parseFloat(cs.paddingLeft)+32;
    ta.focus();const at=ta.value.split('\\n').slice(0,row).join('\\n').length+2;ta.setSelectionRange(at,at);ta.dispatchEvent(new MouseEvent('click',{bubbles:true,clientX:x,clientY:y}))`);
  const ed = await p.until(`const b=document.getElementById('secBar');if(!b||b.hidden)return;return {name:b.querySelector('.sb-n')?.firstChild.textContent, pop:!!document.querySelector('body>.pop:not(.ctx):not(#secBar)'), dup:!!${panelBtn('Dupliceren')}, caret:document.activeElement?.id}`, 3000);
  check(ed?.name === 'Couplet' && !ed.pop && ed.dup && ed.caret === 'src', 'in Bewerken a header click opens the section panel (with Dupliceren); the caret stays in the text', ed);
  await shot('panel-edit-1440');
  await p.ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
  check(await p.until("return document.getElementById('secBar').hidden", 2000), 'Esc closes the panel');

  // S62: the hover "+ Kanttekening" never draws over a panel that covers the sheet
  // (Versies en geschiedenis), at 1440 and 390, and leaves with the pointer.
  await p.ev("localStorage.setItem('akkoord.songs.view',JSON.stringify({sheet:'screen',edit:false,prev:true}))");
  const over = `const b=document.getElementById('kantPlus'),i=document.getElementById('insp');if(!b||b.hidden||!i||i.hidden)return null;
    const a=b.getBoundingClientRect(),c=i.getBoundingClientRect();return a.right>c.left&&a.left<c.right&&a.bottom>c.top&&a.top<c.bottom?{plus:[a.left,a.top,a.width],panel:[c.left,c.top,c.width,c.height]}:null`;
  const allLines = `[...document.querySelectorAll('#pages .ak-ly,#pages .ak-sh[data-hr]')]`;
  for (const [w, hgt] of [[1440, 900], [1280, 800], [390, 844]]) {
    await p.size(w, hgt); await p.go('/liedjes/' + id);
    await p.until(`return !!${lyric('Laat maar komen')}`, 6000); await sleep(300);
    check(await plusOn(lyric('Laat maar komen')), `S62 ${w}: the hover shows "+ Kanttekening" beside a line`);
    await p.click('#sInfo'); await p.until("return !!document.querySelector('.pop [data-a=versions]')", 3000);
    await p.click('.pop [data-a=versions]');
    await p.until("return !!document.querySelector('#inspB [data-va=history]')", 6000);
    await p.click('#inspB [data-va=history]');
    check(await p.until("return document.querySelectorAll('#inspB [data-r]').length>0", 6000), `S62 ${w}: Versies en geschiedenis is open`);
    await sleep(700);
    const stale = await p.ev(over);
    check(!stale, `S62 ${w}: the "+ Kanttekening" from before the panel opened does not draw over it`, stale);
    // The pointer over every line still visible beside or above the panel: never on top of it.
    const hits = await p.ev(`const out=[];for(const el of ${allLines}){const r=el.getBoundingClientRect();if(r.bottom<0||r.top>innerHeight)continue;
      el.dispatchEvent(new PointerEvent('pointerover',{bubbles:true,pointerType:'mouse',clientX:r.left+8,clientY:r.top+4}));
      await new Promise(f=>requestAnimationFrame(()=>f()));const o=(()=>{${over}})();if(o)out.push({line:el.textContent.slice(0,20),...o})}return out`);
    check(!hits.length, `S62 ${w}: a hover on any sheet line never puts "+ Kanttekening" over the open panel`, hits.slice(0, 3));
    // S64: each history row reads as separate words, and the Versies /
    // Geschiedenis pill keeps its distance from the first row.
    const rows = async theme => {
      const words = await p.ev(joined('#inspB ul.hist'));
      check(!words.length, `S64 ${w} ${theme}: a history row's date, "(huidig)" and author never run into each other`, words);
      const cut = await p.ev(clipped('#inspB ul.hist'));
      check(!cut.length, `S64 ${w} ${theme}: no history row is cut off`, cut);
      const gap = await p.ev(`const s=document.querySelector('#inspB .seg'),r=document.querySelector('#inspB [data-r]');
        return s&&r?Math.round(r.getBoundingClientRect().top-s.getBoundingClientRect().bottom):null`);
      check(gap >= 8, `S64 ${w} ${theme}: at least 8 px between the Versies / Geschiedenis pill and the first row`, gap);
    };
    await rows('light');
    await shot('history-' + w);
    await p.ev("document.documentElement.dataset.theme='dark'"); await sleep(150);
    check(!(await p.ev(over)), `S62 ${w}: nothing over the panel in the dark theme either`);
    await rows('dark');
    await shot('history-dark-' + w);
    await p.ev("document.documentElement.dataset.theme='light'");
    await p.ev("document.querySelector('#insp .ovClose')?.click()");
    await p.until("return document.getElementById('insp').hidden", 3000);
    // S67: the pointer comes over a line at once, while the sheet still widens
    // back, and then stays still. Once the resize settles the button stands
    // beside the line under the pointer, with no move needed.
    const pt = await p.ev(`const e=${lyric('Laat maar komen')};const r=e.getBoundingClientRect(),x=r.left+8,y=r.top+4;
      e.dispatchEvent(new PointerEvent('pointerover',{bubbles:true,pointerType:'mouse',clientX:x,clientY:y}));return {x,y}`);
    check(await p.until("const b=document.getElementById('kantPlus');return b&&!b.hidden", 3000), `S62 ${w}: the hover shows it again once the panel is closed`);
    await sleep(1200);
    const still = await p.ev(`const b=document.getElementById('kantPlus');if(!b||b.hidden)return {shown:false};
      const el=document.elementFromPoint(${pt.x},${pt.y})?.closest('#pages .ak-b > div');if(!el)return {shown:true,line:null};
      const t=el.matches('.ak-ly')&&el.previousElementSibling?.matches('.ak-cl')?el.previousElementSibling:el;
      const a=b.getBoundingClientRect(),r=t.getBoundingClientRect();return {shown:true,line:el.textContent.slice(0,24),level:a.top>=r.top-2&&a.top<=r.bottom,plus:Math.round(a.top),top:Math.round(r.top),bottom:Math.round(r.bottom)}`);
    check(still?.shown && still.line && still.level, `S67 ${w}: once the sheet has widened back, "+ Kanttekening" stays beside the line under the still pointer`, still);
    await shot('hover-back-' + w);
    // S71: on a line that already has a note beside it, "+ Kanttekening" never
    // covers that note's words, its pencil or an own note's marker, nor the
    // line's own chords and words; it stays level with the line, on the page.
    // S78: on every line, and never over a note's brace either ("valt zacht
    // op straat" at 390 sits inside the Couplet's brace).
    const covers = await p.ev(`const b=document.getElementById('kantPlus'),out=[];let noted=0;
      const ink=e=>{const g=document.createRange();g.selectNodeContents(e);return [...g.getClientRects()].filter(r=>r.width>0&&r.height>0)};
      const meet=(a,r)=>a.right>r.left+1&&a.left<r.right-1&&a.bottom>r.top+1&&a.top<r.bottom-1;
      for(const el of ${allLines}){const r=el.getBoundingClientRect();if(r.bottom<0||r.top>innerHeight)continue;
        el.dispatchEvent(new PointerEvent('pointerover',{bubbles:true,pointerType:'mouse',clientX:r.left+8,clientY:r.top+4}));
        await new Promise(f=>requestAnimationFrame(()=>f()));if(b.hidden)continue;
        const a=b.getBoundingClientRect(),sec=el.closest('.ak-b'),pg=el.closest('.ak-page').getBoundingClientRect();
        const notes=[...sec.querySelectorAll('.ak-kt,.ak-ko')].flatMap(ink).concat([...sec.querySelectorAll('.ak-kd,.ak-kc,.ak-kom,.ak-kb')].map(e=>e.getBoundingClientRect()));
        const near=notes.some(n=>n.bottom>r.top-4&&n.top<r.bottom+4);if(near)noted++;
        const words=[...sec.querySelectorAll(':scope>.ak-cl,:scope>.ak-ly,:scope>.ak-sh')].flatMap(ink);
        const hit=notes.find(n=>meet(a,n)),cover=words.find(n=>meet(a,n));
        const t=el.matches('.ak-ly')&&el.previousElementSibling?.matches('.ak-cl')?el.previousElementSibling:el,tr=t.getBoundingClientRect();
        const level=a.top>=tr.top-2&&a.top<=Math.max(tr.bottom,r.bottom),inside=a.left>=pg.left&&a.right<=pg.right;
        if(hit||cover||!level||!inside)out.push({line:el.textContent.slice(0,20),plus:[a.left,a.top,a.width,a.height].map(Math.round),note:hit&&[hit.left,hit.top,hit.width].map(Math.round),words:cover&&[cover.left,cover.top,cover.width].map(Math.round),level,inside})}
      return {noted,out}`);
    check(covers.noted > 0 && !covers.out.length, `S71/S78 ${w}: on every line, "+ Kanttekening" covers no note, pencil, brace or words, level with the line and on the page`, covers);
    for (const theme of ['light', 'dark']) {
      await p.ev(`document.documentElement.dataset.theme='${theme}'`); await sleep(150);
      // S73: both forms, the labelled button on a bare line and the round + on a noted one.
      // The labelled form shows on a line with no note near; at 390 every line
      // may have one (the pencils sit beside the lines), then only the round + is checked.
      let bare = null;
      for (const t of ['Laat maar komen', 'Regen op het dak', 'valt zacht op straat', 'onder de lamp']) {
        if (!(await p.ev(`return !!${lyric(t)}`))) continue; // the song's lines change earlier in this script
        await plusOn(lyric(t)); await sleep(80);
        const c = await plusContrast();
        if (c && !c.lone) { bare = { line: t, ...c }; break }
      }
      if (w === 1440 || bare) check(bare && bare.glyph >= 3 && bare.edge >= 3 && bare.label >= 4.5, `S73 ${w} ${theme}: "+ Kanttekening" reads at 3:1 against the sheet (glyph and edge) and its label at 4.5:1`, bare);
      await plusOn(lyric('alles wat er komt')); await sleep(80);
      const lone = await plusContrast();
      check(lone && lone.lone && lone.glyph >= 3 && lone.edge >= 3, `S73 ${w} ${theme}: the round + reads at 3:1 against the sheet, glyph and edge`, lone);
      await shot('plus-noted-' + (theme === 'dark' ? 'dark-' : '') + w);
      await plusOn(lyric(bare?.line || 'Laat maar komen')); await sleep(80);
      await shot('plus-bare-' + (theme === 'dark' ? 'dark-' : '') + w);
      await plusOn(lyric('valt zacht op straat')); await sleep(80);
      await shot('s78-brace-' + theme + '-' + w);
    }
    await p.ev("document.documentElement.dataset.theme='light'"); await sleep(100);
    // pointerleave: the button goes when the pointer leaves the sheet.
    await p.ev("document.getElementById('pages').dispatchEvent(new PointerEvent('pointerleave',{pointerType:'mouse'}))");
    check(await p.until("return document.getElementById('kantPlus').hidden", 2000), `S62 ${w}: it leaves with the pointer`);
  }
  finish();
} catch (e) { finish(e) }
