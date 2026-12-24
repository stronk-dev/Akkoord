// G25 B5 (W26), pen marks on the render. Leader, 23 Dec: "in de render bij het
// woord willen zien alsof je met een pennetje iets heb aangemerkt"; "gewoon een
// woord selecteren en dan een opmerking"; Q3: a part's remarks show on the
// sheet and on Podium for whoever plays that part, until Klaar; Q4: tapping a
// range loops until stopped.
// Lies (zang) opens Zoutwater. Noor's remarks are drawn at their words: a ring
// round "Zout", a wavy line under "water staat", a caret for a point; each with
// its written line (N, the first words), never over chords or words. A drums
// remark is not hers and is not drawn; a zang remark is. A tap on a written line
// opens the thread beside it (the page does not move); she replies, sets one
// Klaar and takes it back, selects "haar" with a double click and posts a
// remark from the selection bar (dashed until posted), puts one on the sheet as
// a kanttekening, plays a take's remark looped from the head list, finds a
// remark whose words were rewritten under Zonder plek op het blad (Plek kwijt),
// and sees only Hele band and zang marks on Podium, read only. 390 and 1440,
// light and dark.
import { page, check, finish, sleep } from './cdp.mjs';
import { MAKE_WAV } from './listenshots.mjs';
const [base, invite, second] = process.argv.slice(2);
const shots = process.env.E2E_SHOTS;
const shot = async (p, name) => { if (shots) await p.shot(shots + '/opmerking-' + name + '.png') };
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {code:r.status,j:await r.json().catch(()=>null)}`);
const theme = async (p, dark) => { await p.ev(`document.documentElement.dataset.theme=${JSON.stringify(dark ? 'dark' : 'light')}`); await sleep(200) };
const song = `Title: Zoutwater
Key: G

[Couplet 1]
G         C
Het water staat hoog
D         G
de boten blijven thuis

[Refrein]
C         G
Zout op de lippen
D         G
zout in het haar

[Brug]
Em        C
Stil nu
D
wacht
`;
// The client rect of a word on the sheet (its first match in a lyric row), in page coordinates.
const wordRect = (root, word) => `(()=>{const w=document.createTreeWalker(document.querySelector(${JSON.stringify(root)}),NodeFilter.SHOW_TEXT);
  for(let n=w.nextNode();n;n=w.nextNode()){if(!n.parentElement.closest('.ak-ly'))continue;const i=n.data.indexOf(${JSON.stringify(word)});if(i<0)continue;
    const rg=document.createRange();rg.setStart(n,i);rg.setEnd(n,i+${word.length});const r=rg.getBoundingClientRect();if(r.width)return {l:r.left,t:r.top,r:r.right,b:r.bottom}}return null})()`;
// Everything written on the sheet's pages (words, chords, notes), to check a written line covers none of it.
const writtenBoxes = root => `[...document.querySelectorAll(${JSON.stringify(root + ' .ak-page')})].flatMap(pg=>{const out=[];const w=document.createTreeWalker(pg,NodeFilter.SHOW_TEXT);
  for(let n=w.nextNode();n;n=w.nextNode()){if(n.parentElement.closest('.ak-rmk')||!n.data.trim())continue;const a=n.data.search(/\\S/),rg=document.createRange();rg.setStart(n,a);rg.setEnd(n,n.data.trimEnd().length);
    for(const r of rg.getClientRects())if(r.width)out.push({l:r.left,t:r.top,r:r.right,b:r.bottom})}
  for(const e of pg.querySelectorAll('.ak-kt,.ak-kd,.ak-kc'))out.push((r=>({l:r.left,t:r.top,r:r.right,b:r.bottom}))(e.getBoundingClientRect()));return out})`;
const overlaps = `(a,b)=>a.l<b.r-1&&a.r>b.l+1&&a.t<b.b-1&&a.b>b.t+1`;
const noteState = (root, id) => `(()=>{const n=document.querySelector(${JSON.stringify(root)}+' .ak-rmn[data-remark="'+${JSON.stringify(String(id))}+'"]');if(!n)return null;
  const r=n.getBoundingClientRect(),pg=n.closest('.ak-page').getBoundingClientRect(),ov=${overlaps};
  const hits=${writtenBoxes(root)}.filter(b=>ov({l:r.left,t:r.top,r:r.right,b:r.bottom},b));
  return {text:n.textContent.trim(),only:n.classList.contains('only'),inside:r.left>=pg.left-1&&r.right<=pg.right+1,hits:hits.length,w:r.width,h:r.height,
    hit:n.contains(document.elementFromPoint(r.left+Math.min(8,r.width/2),r.top+r.height/2))}})()`;
const markBox = (root, id) => `(()=>{const ps=[...document.querySelectorAll(${JSON.stringify(root)}+' .ak-rmk path[data-remark="'+${JSON.stringify(String(id))}+'"]')];if(!ps.length)return null;
  let l=1e9,t=1e9,r=-1e9,b=-1e9;for(const p of ps){const x=p.getBoundingClientRect();l=Math.min(l,x.left);t=Math.min(t,x.top);r=Math.max(r,x.right);b=Math.max(b,x.bottom)}
  return {l,t,r,b,n:ps.length,draft:ps.some(p=>p.classList.contains('draft')),stroke:getComputedStyle(ps[0]).stroke}})()`;
const contains = (box, w, pad = 1) => !!box && !!w && box.l <= w.l + pad && box.r >= w.r - pad && box.t <= w.t + pad && box.b >= w.b - pad;

try {
  const noor = await page(base);
  await noor.join(invite, 'Noor');
  const id = (await call(noor, 'POST', '/api/songs', { body: song })).j.id;
  const rev = (await call(noor, 'GET', `/api/songs/${id}`)).j.rev;
  const lies = await page(base);
  await lies.join(second, 'Lies');
  await call(lies, 'PUT', '/api/planner/roles', { roles: ['zang'] });
  const at = (row, col, row2, col2) => ({ kind: 'text', rev, row, col, row2, col2 });
  const say = async (text, anchor, role) => (await call(noor, 'POST', `/api/songs/${id}/comments`, { text, anchor, ...(role ? { role } : {}) })).j;
  const ring = await say('langer aanhouden', at(11, 0, 11, 4));
  const wavy = await say('zachter zingen hier, de tweede keer nog zachter', at(5, 4, 5, 15));
  const caret = await say('adem', at(7, 2, 7, 2));
  const drums = await say('stop op de 1', at(13, 5, 13, 7), 'Drums');
  const zang = await say('2e stem erbij', at(17, 0, 17, 4), 'Zang');
  check(!!(ring?.id && wavy?.id && caret?.id && drums?.id && zang?.id), 'Noor places five remarks on words, a point and two parts', { ring, drums });

  await lies.ev("localStorage.setItem('akkoord.songs.view',JSON.stringify({sheet:'screen',edit:false,prev:true}))");
  await lies.size(1440, 900);
  await lies.go('/liedjes/' + id);
  const drawn = await lies.until(`return document.querySelectorAll('#pages .ak-rmk path[data-remark]').length>=4&&true`, 10000);
  check(drawn, '1440: the remarks are drawn on the rendered sheet');

  // The marks sit at their words, in the shape of the anchor.
  const zout = await lies.ev(`return ${wordRect('#pages', 'Zout')}`), ringBox = await lies.ev(`return ${markBox('#pages', ring.id)}`);
  check(contains(ringBox, zout), '1440: a ring is drawn round "Zout"', { zout, ringBox });
  const water = await lies.ev(`return ${wordRect('#pages', 'water staat')}`), wavyBox = await lies.ev(`return ${markBox('#pages', wavy.id)}`);
  check(!!wavyBox && !!water && wavyBox.l <= water.l + 3 && wavyBox.r >= water.r - 3 && wavyBox.t >= water.t + (water.b - water.t) / 2, '1440: a wavy line runs under "water staat"', { water, wavyBox });
  const caretBox = await lies.ev(`return ${markBox('#pages', caret.id)}`);
  check(!!caretBox && caretBox.r - caretBox.l < 20, '1440: a point is a small caret', caretBox);
  check(!!ringBox && !/^(none|)$/.test(ringBox.stroke), '1440: the mark is drawn in pen ink', ringBox);
  const parts = await lies.ev(`return {drums:!!document.querySelector('#pages .ak-rmk [data-remark="${drums.id}"]'),zang:!!document.querySelector('#pages .ak-rmk [data-remark="${zang.id}"]')}`);
  check(!parts.drums && parts.zang, '1440: the zang remark is drawn for Lies, the drums remark is not (her own part and Hele band, Q3)', parts);

  // The written line: the initial and the first words, past the line's words, covering nothing.
  for (const r of [ring, wavy, caret, zang]) {
    const n = await lies.ev(`return ${noteState('#pages', r.id)}`);
    check(!!n && n.inside && !n.hits && n.hit, `1440: the written line of "${r.body}" is on the page, clear of words and chords, and tappable`, n);
  }
  // As much as the room holds, ending in …, or the initial alone; never cut off at the page's edge.
  const rn = await lies.ev(`return ${noteState('#pages', ring.id)}`);
  check(rn?.only ? rn.text === 'N' : /^N\s*langer/.test(rn?.text ?? ''), '1440: the written line of "langer aanhouden" starts with N and its first words, or shows N alone', rn);
  const zn = await lies.ev(`const n=document.querySelector('#pages .ak-rmn[data-remark="${zang.id}"]'),t=n.querySelector('.rt');return {text:n.textContent.trim(),cut:t?t.scrollWidth>t.clientWidth+1:false,end:n.getBoundingClientRect().right,page:n.closest('.ak-page').getBoundingClientRect().right}`);
  check(zn.text === 'N2e stem erbij' && !zn.cut && zn.end <= zn.page, '1440: the zang written line reads "(N) 2e stem erbij" in full, inside the page', zn);
  for (const dark of [false, true]) { await theme(lies, dark); await shot(lies, `marks-1440-${dark ? 'dark' : 'light'}`) }
  await theme(lies, false);

  // A tap on the written line opens the thread beside it; the sheet does not move.
  const top0 = await lies.ev(`return document.getElementById('pages').scrollTop`);
  await lies.ev(`document.querySelector('#pages .ak-rmn[data-remark="${ring.id}"]').click()`);
  const pop = await lies.until(`const p=document.getElementById('rmPop');if(!p||p.hidden)return;const r=p.getBoundingClientRect();
    const notes=[...document.querySelectorAll('#pages .ak-rmn')].map(n=>n.getBoundingClientRect()),ov=${overlaps};
    return {text:p.textContent,w:r.width,covers:notes.filter(n=>ov({l:r.left,t:r.top,r:r.right,b:r.bottom},{l:n.left,t:n.top,r:n.right,b:n.bottom})).length,
      done:!!p.querySelector('[data-rp=done]'),sheet:!!p.querySelector('[data-rp=sheet]'),reply:!!p.querySelector('form[data-rp-form=reply] input')}`, 5000);
  check(!!pop && pop.text.includes('langer aanhouden') && pop.text.includes('Refrein') && pop.text.includes('regel 1') && pop.text.includes('‘Zout’'), '1440: the popover shows the remark and its place (Refrein · regel 1 · ‘Zout’)', pop);
  check(!!pop && pop.done && pop.sheet && pop.reply && Math.abs(pop.w - 320) < 2, '1440: the popover is 320 px with Reageer, Klaar and Op het blad zetten', pop);
  check(pop?.covers === 0, '1440: the popover covers no written line', pop);
  check(await lies.ev(`return document.getElementById('pages').scrollTop`) === top0, '1440: opening a remark does not move the sheet');
  for (const dark of [false, true]) { await theme(lies, dark); await shot(lies, `popover-1440-${dark ? 'dark' : 'light'}`) }
  await theme(lies, false);

  // A reply: it joins the thread, the written line counts it, nothing scrolls.
  await lies.ev(`const i=document.querySelector('#rmPop form[data-rp-form=reply] input');i.value='tot de D?';i.form.requestSubmit()`);
  const replied = await lies.until(`const n=document.querySelector('#pages .ak-rmn[data-remark="${ring.id}"]');return document.querySelector('#rmPop .rp-reps')?.textContent.includes('tot de D?')&&(n.classList.contains('only')||n.textContent.includes('· 1'))&&n.getAttribute('aria-label').includes('1 reactie')`, 5000);
  check(replied, '1440: a reply shows in the popover and the written line counts it ("· 1", named "1 reactie")');
  const srv = (await call(lies, 'GET', `/api/songs/${id}/comments`)).j.items.find(r => r.id === ring.id);
  check(srv?.replies === 1, 'the server counts the reply on the remark', srv);
  check(await lies.ev(`return document.getElementById('pages').scrollTop`) === top0, '1440: replying does not move the sheet');

  // Klaar: the mark goes, Ongedaan maken brings it back.
  await lies.ev(`document.querySelector('#rmPop [data-rp=done]').click()`);
  const gone = await lies.until(`return !document.querySelector('#pages .ak-rmk [data-remark="${ring.id}"]')&&[...document.querySelectorAll('#toast button')].find(b=>/Ongedaan/.test(b.textContent))?true:undefined`, 5000);
  check(gone, 'Klaar takes the mark off the sheet and offers Ongedaan maken');
  await lies.ev(`[...document.querySelectorAll('#toast button')].find(b=>/Ongedaan/.test(b.textContent)).click()`);
  check(await lies.until(`return !!document.querySelector('#pages .ak-rmk path[data-remark="${ring.id}"]')`, 6000), 'Ongedaan maken draws the mark again');

  // Select a word with a double click: the bar offers Opmerking; the draft is dashed; posting draws it solid.
  const hw = await lies.ev(`const r=${wordRect('#pages', 'haar')};document.querySelector('#pages').scrollTop+=0;return r`);
  const cx = (hw.l + hw.r) / 2, cy = (hw.t + hw.b) / 2;
  for (const [type, clickCount] of [['mouseMoved', 0], ['mousePressed', 1], ['mouseReleased', 1], ['mousePressed', 2], ['mouseReleased', 2]])
    await lies.send('Input.dispatchMouseEvent', { type, x: cx, y: cy, button: type === 'mouseMoved' ? 'none' : 'left', clickCount });
  const bar = await lies.until(`const b=document.getElementById('rmSel');if(!b||b.hidden)return;const r=b.getBoundingClientRect();return {text:b.textContent,top:r.top,bottom:r.bottom,sel:String(getSelection())}`, 4000);
  check(!!bar && /Opmerking/.test(bar.text) && /Kanttekening/.test(bar.text) && bar.bottom <= hw.t + 2, '1440: selecting "haar" shows a bar above it with Opmerking and Kanttekening', { bar, hw });
  await shot(lies, 'selbar-1440-light');
  await lies.ev(`document.querySelector('#rmSel [data-rs=remark]').click()`);
  const draft = await lies.until(`const p=document.getElementById('rmPop');return !p.hidden&&!!p.querySelector('form[data-rp-form=new] input')&&${markBox('#pages', 'draft')}`, 4000);
  check(!!draft?.draft, '1440: Opmerking draws a dashed mark at the word and opens the field', draft);
  await shot(lies, 'draft-1440-light');
  const top1 = await lies.ev(`return document.getElementById('pages').scrollTop`);
  await lies.ev(`const i=document.querySelector('#rmPop form[data-rp-form=new] input');i.value='hier ademhalen';i.form.requestSubmit()`);
  const posted = await lies.until(`const l=(await (await fetch('/api/songs/${id}/comments')).json()).items.find(r=>r.body==='hier ademhalen');return l&&document.querySelector('#pages .ak-rmk path[data-remark="'+l.id+'"]:not(.draft)')&&l`, 6000);
  check(!!posted && posted.anchor?.row === 13 && posted.anchor.col === 12 && posted.anchor.col2 === 16, 'the remark is posted on "haar" (row 13, columns 12–16) and drawn solid', posted?.anchor);
  check(await lies.ev(`return document.getElementById('pages').scrollTop`) === top1 && await lies.ev(`return document.getElementById('rmPop').hidden`), 'posting closes the popover and does not move the sheet');

  // Op het blad zetten: the remark becomes the band's kanttekening over its line, one revision; the mark gives way.
  await lies.ev(`document.querySelector('#pages .ak-rmn[data-remark="${wavy.id}"]').click()`);
  await lies.until(`return !!document.querySelector('#rmPop [data-rp=sheet]')`, 4000);
  await lies.ev(`document.querySelector('#rmPop [data-rp=sheet]').click()`);
  const promoted = await lies.until(`const s=await (await fetch('/api/songs/${id}')).json();const l=(await (await fetch('/api/songs/${id}/comments')).json()).items.find(r=>r.id===${wavy.id});
    return s.body.includes('>> zachter zingen hier')&&l.state==='done'&&l.promoted>0&&!document.querySelector('#pages .ak-rmk [data-remark="${wavy.id}"]')&&{rev:s.rev,promoted:l.promoted}`, 8000);
  check(!!promoted && promoted.promoted === promoted.rev, 'Op het blad zetten writes ">> zachter zingen hier" into the song as one revision, closes the remark and removes its mark', promoted);
  check(await lies.until(`return !!document.querySelector('#pages [data-kr]')`, 5000), 'the kanttekening shows on the sheet');

  // A take's remark has no place on the sheet: the head list has it under Zonder plek, and it loops.
  const rec = await lies.ev(`${MAKE_WAV}
    const H={'X-Akkoord':'1','Content-Type':'application/json'};
    let r=await (await fetch('/api/recordings',{method:'POST',headers:H,body:JSON.stringify({name:'Thuis',day:'2026-12-20',part:'avond',kind:'home',song:${id},size:b.length,type:'audio/wav'})})).json();
    await fetch('/api/recordings/'+r.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
    r=await (await fetch('/api/recordings/'+r.id+'/complete',{method:'POST',headers:{'X-Akkoord':'1'}})).json();return r.id`);
  await lies.until(`const r=await (await fetch('/api/recordings/${rec}')).json();return r.duration>11`, 30000);
  const take = (await call(lies, 'POST', `/api/songs/${id}/comments`, { text: 'hier de 2e stem', anchor: { kind: 'take', rec, at: 2, end: 5 } })).j;
  check(!!take?.id, 'Lies says something about 0:02–0:05 of her take', take);
  // Noor rewrites the words of the zang remark: its place is lost, never guessed.
  const cur = (await call(noor, 'GET', `/api/songs/${id}`)).j;
  check((await call(noor, 'PUT', `/api/songs/${id}`, { body: cur.body.replace('Stil nu', 'Heel anders hier'), base: cur.rev })).code === 200, 'Noor rewrites the words of the zang remark');
  await lies.go('/liedjes/' + id);
  await lies.until(`return !!document.querySelector('#pages .ak-rmk path[data-remark]')`, 10000);
  const chip = await lies.until(`const b=document.getElementById('sRemarks');if(!b||b.hidden)return;const r=b.getBoundingClientRect();return {label:b.getAttribute('aria-label'),text:b.textContent.trim(),inside:r.right<=innerWidth}`, 6000);
  check(!!chip && /Opmerkingen/.test(chip.text) && /\d+ open/.test(chip.label), '1440: the head chip reads "Opmerkingen n ▾"', chip);
  check(!(await lies.ev(`return !!document.querySelector('#pages .ak-rmk [data-remark="${zang.id}"]')`)), 'a remark whose words were rewritten is not drawn at a guessed place');
  await lies.ev(`document.getElementById('sRemarks').click()`);
  const list = await lies.until(`const m=[...document.querySelectorAll('.pop')].find(p=>p.offsetWidth&&p.textContent.includes('Open op het blad'));return m&&m.textContent`, 4000);
  check(!!list && list.includes('Zonder plek op het blad') && list.includes('Plek kwijt') && list.includes('2e stem erbij') && list.includes('▸ 0:02 · hier de 2e stem') && list.includes('Afgerond') && list.includes('zachter zingen'),
    'the head list has Open op het blad, Zonder plek op het blad (the take, Plek kwijt) and Afgerond', list);
  for (const dark of [false, true]) { await theme(lies, dark); await shot(lies, `list-1440-${dark ? 'dark' : 'light'}`) }
  await theme(lies, false);
  await lies.ev(`[...document.querySelectorAll('.pop [role=menuitem],.pop button')].find(b=>b.textContent.includes('hier de 2e stem')).click()`);
  const loop = await lies.until(`const a=document.getElementById('recAudio');return a&&!a.paused&&a.currentTime>=1.9&&a.currentTime<=5.2&&{t:a.currentTime}`, 8000);
  check(!!loop, 'the take remark loads the take and plays its stretch', loop);
  await sleep(3800);
  const looped = await lies.ev(`const a=document.getElementById('recAudio');return {t:a.currentTime,paused:a.paused}`);
  check(!looped.paused && looped.t >= 1.9 && looped.t <= 5.2, 'the stretch 0:02–0:05 repeats until stopped (Q4)', looped);
  const popTake = await lies.until(`const p=document.getElementById('rmPop');return !p.hidden&&p.textContent`, 3000);
  check(!!popTake && popTake.includes('Speel hier') && popTake.includes('0:02–0:05'), 'its popover offers Speel hier for 0:02–0:05', popTake);
  await lies.ev(`document.getElementById('recAudio').pause()`);
  await lies.ev(`document.querySelector('#rmPop [data-rp=x]').click()`);

  // 390: the same marks; the written line fits or shows only the initial; the popover sits under its line.
  await lies.size(390, 844);
  await lies.go('/liedjes/' + id);
  await lies.until(`return document.querySelectorAll('#pages .ak-rmk path[data-remark]').length>=2&&true`, 10000);
  for (const r of [ring, caret]) {
    const n = await lies.ev(`return ${noteState('#pages', r.id)}`);
    check(!!n && n.inside && !n.hits && n.hit && (n.only ? /^N$/.test(n.text) : n.text.startsWith('N')), `390: the written line of "${r.body}" fits on the page (or shows the initial) and covers nothing`, n);
  }
  const zout390 = await lies.ev(`return ${wordRect('#pages', 'Zout')}`), ring390 = await lies.ev(`return ${markBox('#pages', ring.id)}`);
  check(contains(ring390, zout390), '390: the ring is round "Zout"', { zout390, ring390 });
  const chip390 = await lies.ev(`const b=document.getElementById('sRemarks');const r=b.getBoundingClientRect(),h=document.getElementById('sFacts').getBoundingClientRect();return {w:r.width,inside:r.right<=innerWidth&&r.left>=0,label:b.getAttribute('aria-label')}`);
  check(chip390.inside && chip390.w < 90 && /Opmerkingen/.test(chip390.label), '390: the head chip is the icon with the count, named for screen readers', chip390);
  for (const dark of [false, true]) { await theme(lies, dark); await shot(lies, `marks-390-${dark ? 'dark' : 'light'}`) }
  await theme(lies, false);
  const top390 = await lies.ev(`return document.getElementById('pages').scrollTop`);
  await lies.ev(`document.querySelector('#pages .ak-rmn[data-remark="${ring.id}"]').scrollIntoView({block:'center'})`);
  await sleep(200);
  const before390 = await lies.ev(`return document.getElementById('pages').scrollTop`);
  await lies.ev(`document.querySelector('#pages .ak-rmn[data-remark="${ring.id}"]').click()`);
  const pop390 = await lies.until(`const p=document.getElementById('rmPop');if(p.hidden)return;const r=p.getBoundingClientRect(),pane=document.getElementById('pages').getBoundingClientRect(),m=${markBox('#pages', ring.id)};
    return {w:r.width,pane:pane.width,left:r.left,top:r.top,bottom:r.bottom,markT:m.t,markB:m.b,vh:innerHeight}`, 4000);
  check(!!pop390 && pop390.w >= pop390.pane - 20 && pop390.w <= pop390.pane && (pop390.top >= pop390.markB - 1 || pop390.bottom <= pop390.markT + 1) && pop390.bottom <= pop390.vh,
    '390: the popover is the pane\'s width and sits under (or over) the marked line, which stays in view', pop390);
  const moved390 = Math.abs(await lies.ev(`return document.getElementById('pages').scrollTop`) - before390);
  check(moved390 < 400, '390: the pane scrolls at most as far as needed', { moved390, top390 });
  for (const dark of [false, true]) { await theme(lies, dark); await shot(lies, `popover-390-${dark ? 'dark' : 'light'}`) }
  await theme(lies, false);
  await lies.ev(`document.querySelector('#rmPop [data-rp=x]').click()`);

  // W36 (G25 B10, J6): a notice about a remark opens the song at it, a take's remark with the take ready
  // in the dock (paused, its stretch on repeat); in Overleg each remark names its place and opens it there.
  const now = (await call(noor, 'GET', `/api/songs/${id}`)).j, hr = now.body.replace(/\r\n?/g, '\n').split('\n').findIndex(l => l.startsWith('Het water staat hoog'));
  const ment = (await call(noor, 'POST', `/api/songs/${id}/comments`, { text: '@Lies hier inademen', anchor: { kind: 'text', rev: now.rev, row: hr, col: 0, row2: hr, col2: 3 } })).j;
  const mn = await lies.until(`return (await (await fetch('/api/notices')).json()).find(n=>n.kind==='mention'&&n.message===${ment?.id})`, 8000);
  check(mn?.path === `/liedjes/${id}?opmerking=${ment?.id}` && !!mn.alert?.path?.endsWith(mn.path) && !/inademen/.test((mn.alert?.title ?? '') + (mn.alert?.body ?? '')),
    'W36: a mention in a remark lands on the song at that remark, in the bell, push and mail alike (never its words in push or mail)', mn);
  await lies.size(1440, 900);
  await lies.go('/liedjes');
  await lies.click('#noticeBtn');
  await lies.until(`return !!document.querySelector('#inspB [data-n="${mn?.id}"]')`, 8000);
  await lies.click(`#inspB [data-n="${mn?.id}"]`);
  const landed = await lies.until(`const p=document.getElementById('rmPop');if(!p||p.hidden||!location.pathname.endsWith('/liedjes/${id}')||location.search.includes('opmerking'))return;
    const m=${markBox('#pages', ment?.id)},r=p.getBoundingClientRect();return {text:p.textContent,mark:!!m,lit:!!document.querySelector('#pages .ak-rmn.lit[data-remark="${ment?.id}"]'),inView:!!m&&m.t>=0&&m.b<=innerHeight,popIn:r.top>=0&&r.bottom<=innerHeight}`, 10000);
  check(!!landed && landed.text.includes('hier inademen') && landed.text.includes('Couplet 1') && landed.mark && landed.lit && landed.inView && landed.popIn,
    '1440: the notice opens the song with that remark\'s popover open at its mark, both in view (J6)', landed);
  for (const dark of [false, true]) { await theme(lies, dark); await shot(lies, `notice-1440-${dark ? 'dark' : 'light'}`) }
  await theme(lies, false);
  await lies.ev(`document.querySelector('#rmPop [data-rp=x]').click()`);

  // A reply on Lies's take remark: the song at it, the take loaded in the dock at 0:02, paused; one tap loops 0:02–0:05.
  // The take is Lies's own until she shares it with the band; then Noor hears it and answers.
  check((await call(lies, 'POST', `/api/recordings/${rec}/share`, { band: true })).code < 300, 'Lies shares her take with the band');
  const tr = (await call(noor, 'POST', `/api/songs/${id}/comments`, { text: 'klinkt al goed', parent: take.id })).j;
  const rpn = await lies.until(`return (await (await fetch('/api/notices')).json()).find(n=>n.kind==='reply'&&n.message===${tr?.id})`, 8000);
  check(rpn?.path === `/liedjes/${id}?opmerking=${take.id}`, 'W36: a reply lands on the remark it answers, here a take\'s', rpn);
  await lies.size(390, 844);
  await lies.go('/liedjes');
  await lies.go(rpn?.path ?? '/liedjes');
  const ready = await lies.until(`const p=document.getElementById('rmPop'),a=document.getElementById('recAudio'),m=document.getElementById('recMini');
    if(!p||p.hidden||!m||m.hidden||!a.src.includes('/${rec}/')||!p.textContent.includes('klinkt al goed'))return;const r=p.getBoundingClientRect(),q=m.getBoundingClientRect();
    return {text:p.textContent,paused:a.paused,t:a.currentTime,play:!!m.querySelector('[data-m=play]'),overlap:r.bottom>q.top+1&&r.top<q.bottom-1}`, 12000);
  check(!!ready && ready.text.includes('hier de 2e stem') && ready.text.includes('0:02–0:05') && ready.paused && Math.abs(ready.t - 2) < 0.4 && ready.play,
    '390: the reply\'s notice opens the song at the take remark, the take ready in the dock at 0:02, paused (J6)', ready);
  check(ready?.overlap === false, '390: the popover and the dock do not cover each other', ready);
  for (const dark of [false, true]) { await theme(lies, dark); await shot(lies, `notice-take-390-${dark ? 'dark' : 'light'}`) }
  await theme(lies, false);
  await lies.ev(`document.querySelector('#recMini [data-m=play]').click()`);
  check(await lies.until(`const a=document.getElementById('recAudio');return !a.paused&&a.currentTime>=1.9`, 6000), 'one tap on play starts the take at the remark');
  await sleep(3800);
  const looped2 = await lies.ev(`const a=document.getElementById('recAudio');return {t:a.currentTime,paused:a.paused}`);
  check(!looped2.paused && looped2.t >= 1.9 && looped2.t <= 5.2, 'and repeats 0:02–0:05 until stopped (Herhalen on, Q4)', looped2);
  await lies.ev(`document.getElementById('recAudio').pause();document.querySelector('#rmPop [data-rp=x]')?.click();document.querySelector('#recMini [data-m=x]')?.click()`);

  // Overleg: the song's thread shows each remark's place as a chip; a tap opens the song there.
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await lies.size(w, h);
    await lies.go('/liedjes');
    await lies.go(`/overleg/onderwerpen?onderwerp=${ring.conv}`);
    const chips = await lies.until(`const g=i=>document.querySelector('#inspB li[data-c="'+i+'"] .cvanc');const r=g(${ring.id});if(!r)return;const b=r.getBoundingClientRect();
      return {ring:r.textContent.trim(),href:r.getAttribute('href'),caret:g(${caret.id})?.textContent.trim(),wavy:g(${wavy.id})?.textContent.trim(),zang:g(${zang.id})?.textContent.trim(),
        aria:r.getAttribute('aria-label'),h:b.height,inside:b.left>=0&&b.right<=innerWidth,talk:document.querySelectorAll('#inspB li.cvm .cvanc').length}`, 10000);
    check(!!chips && chips.ring === 'Refrein · regel 1' && chips.href === `/liedjes/${id}?opmerking=${ring.id}` && /^Couplet 1 · regel \d$/.test(chips.caret ?? '') && chips.wavy === 'Afgerond' && chips.zang === 'Plek kwijt',
      `${w}: in Overleg each remark names its place (Refrein · regel 1, Couplet 1 · regel n, Afgerond, Plek kwijt)`, chips);
    check(!!chips && chips.inside && chips.h >= 24 && /Refrein · regel 1/.test(chips.aria ?? ''), `${w}: the chip fits, is tappable and says where it leads`, chips);
    for (const dark of [false, true]) { await theme(lies, dark); await shot(lies, `overleg-chip-${w}-${dark ? 'dark' : 'light'}`) }
    await theme(lies, false);
  }
  await lies.size(1440, 900);
  await lies.go('/liedjes');
  await lies.go(`/overleg/onderwerpen?onderwerp=${ring.conv}`);
  await lies.until(`return !!document.querySelector('#inspB li[data-c="${ring.id}"] .cvanc')`, 10000);
  await lies.click(`#inspB li[data-c="${ring.id}"] .cvanc`);
  const fromChip = await lies.until(`const p=document.getElementById('rmPop');return location.pathname.endsWith('/liedjes/${id}')&&p&&!p.hidden&&p.textContent.includes('langer aanhouden')&&!!document.querySelector('#pages .ak-rmn.lit[data-remark="${ring.id}"]')`, 10000);
  check(fromChip, '1440: the chip opens the song with that remark\'s popover open at its mark', fromChip || await lies.ev(`const p=document.getElementById('rmPop');return {url:location.pathname+location.search,pop:p&&!p.hidden&&p.textContent.slice(0,80),lit:!!document.querySelector('#pages .ak-rmn.lit'),notes:document.querySelectorAll('#pages .ak-rmn').length}`));
  await lies.ev(`document.querySelector('#rmPop [data-rp=x]')?.click()`);

  // Podium: Hele band and my part, open only, read only (Q3).
  await lies.size(1440, 900);
  await lies.go('/liedjes/' + id);
  await lies.until(`return !!document.querySelector('#pages .ak-rmk path[data-remark]')`, 10000);
  await lies.ev(`document.getElementById('sStage').click()`);
  const stage = await lies.until(`const s=document.getElementById('stage');if(s.hidden)return;const ids=[...s.querySelectorAll('.ak-rmk [data-remark]')].map(e=>e.dataset.remark);return ids.length&&ids`, 8000);
  check(!!stage && stage.includes(String(ring.id)) && !stage.includes(String(drums.id)) && !stage.includes(String(wavy.id)), 'Podium draws the open remarks for Hele band and zang, not drums or a settled one', stage);
  await lies.ev(`document.querySelector('#stage .ak-rmn[data-remark="${ring.id}"]').click()`);
  const ro = await lies.until(`const p=document.getElementById('rmPop');return !p.hidden&&{text:p.textContent,form:!!p.querySelector('form'),done:!!p.querySelector('[data-rp=done]')}`, 4000);
  check(!!ro && ro.text.includes('langer aanhouden') && !ro.form && !ro.done, 'on Podium a tap shows the remark read only (no Reageer, no Klaar)', ro);
  check(await lies.ev(`return !document.getElementById('stage').hidden`), 'the tap on Podium does not turn or leave the page');
  for (const dark of [false, true]) { await theme(lies, dark); await shot(lies, `stage-1440-${dark ? 'dark' : 'light'}`) }
  await theme(lies, false);
  finish();
} catch (e) { finish(e) }
