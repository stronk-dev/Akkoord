// Browser test of lists on a touch tablet (M72): a finger that drags a list
// scrolls it, it never selects, opens or picks up the row it started on.
//   - touch emulation (pointer:coarse, hover:none) at 768×1024 (a tablet held
//     upright), 1024×768 (sideways) and 844×390 (a phone sideways);
//   - on every page with a list (Vandaag, Liedjes, Setlijsten, Agenda, a
//     date's programme, Overleg's channels, Onderwerpen en voorstellen,
//     Voorstellen, Opnames per liedje, Hele opnames, Jams en losse stukken,
//     a song's recordings, Oefenen, Band → Leden, Ik, Ik → Instellingen,
//     Scene) each element that scrolls, and the page itself, gets a real
//     finger drag (CDP touch events) that starts on a row inside it;
//   - the drag must move what it started in (scrollTop changed) and fire no
//     click, no context menu and no drag start, change no address and open no
//     menu or dialog; a calibration box checks the emulated finger first;
//   - a tap on a topic row still opens it (taps keep working);
//   - Opnames → Hele opnames and Jams en losse stukken: the play button sits
//     inside its own column (it never covers the name) and the names of all
//     rows start at one x (the rows line up), also beside Per liedje's cards;
//   - with a mouse at 1440 the rows keep their desktop grid.
// E2E_SHOTS writes the touched lists at 768×1024 and 1024×768, light and dark.
// usage: node test/e2e/tabletscroll.mjs <baseURL> <newDemoband> <bin> <db>
import { mkdirSync } from 'node:fs';
import { page, check, finish, sleep } from './cdp.mjs';
import { seedDemo, record } from './demo-band.mjs';
const ok = (c, msg, extra) => { check(c, msg, extra); return !!c };

const [base, invite, bin, db] = process.argv.slice(2);
const SHOTS = process.env.E2E_SHOTS;
const SIZES = [[768, 1024], [1024, 768], [844, 390]];
const TOUCH = [{ name: 'pointer', value: 'coarse' }, { name: 'hover', value: 'none' }, { name: 'any-pointer', value: 'coarse' }, { name: 'any-hover', value: 'none' }];
// A tablet's browser lays out a mobile viewport (meta viewport, overlay scrollbars), at any width.
async function touch(q, w, h, scheme = 'light') {
  await q.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true });
  await q.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await q.send('Emulation.setEmulatedMedia', { features: [...TOUCH, { name: 'prefers-color-scheme', value: scheme }] });
}
async function mouse(q, w, h, scheme = 'light') {
  await q.size(w, h);
  await q.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  await q.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
}
const slug = s => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const shot = async (q, name) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await sleep(200); await q.shot(`${SHOTS}/tabletscroll-${slug(name)}.png`) } };
const call = (q, method, path, body) => q.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body === undefined ? 'undefined' : JSON.stringify(JSON.stringify(body))}});if(!r.ok)throw Error(${JSON.stringify(method + ' ' + path)}+' '+r.status+' '+await r.text());return r.json().catch(()=>null)`);

// Watch what a finger does: clicks, context menus, drag starts (window capture runs before any app listener).
const WATCH = `if(!window.__ts){window.__ts={};const n=(k,e)=>{__ts[k]=(__ts[k]||0)+1;const t=e.target?.closest?.('[id],[class]');__ts[k+'At']=t?(t.id?'#'+t.id:t.localName+'.'+[...t.classList].join('.')):String(e.target?.nodeName)};
  for(const k of ['click','contextmenu','dragstart'])addEventListener(k,e=>n(k,e),true)}
  if(!window.__tsPD){window.__tsPD=[];const pd=Event.prototype.preventDefault;Event.prototype.preventDefault=function(){if(/^(touch|pointer|gesture)/.test(this.type)&&this.cancelable){const t=this.currentTarget;__tsPD.push(this.type+' on '+(t===window?'window':t===document?'document':t?.id?'#'+t.id:(t?.localName||'?')+'.'+[...(t?.classList||[])].join('.'))+' :: '+(new Error().stack||'').split('\\n').slice(2,4).map(l=>l.trim()).join(' | '))}return pd.call(this)}}
  __tsPD.length=0;
  for(const k of Object.keys(__ts))delete __ts[k];return true`;
// What is open on screen that a drag must not open: a menu, a dialog, a popover, the inspector.
const OPEN = `return [...document.querySelectorAll('[role=menu],dialog[open],.ctxm,.pop,#insp.open,.sheet.open')].filter(e=>e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden').map(e=>e.id||e.className||e.localName).join(',')`;

// Every element that scrolls vertically on this page and is big enough for a finger, plus the page.
// Each gets data-tsc and a start point on a row inside it (a link, a button or a list row near its middle).
const FIND = `
  const out=[];let n=0;
  const view=document.querySelector('main .view.active')||document.body;
  const up=[];for(let e=view;e&&e!==document.body&&e!==document.documentElement;e=e.parentElement)up.push(e);
  const roots=[...up,...view.querySelectorAll('*')].filter(e=>{
    if(e.closest('[hidden],[inert],dialog:not([open])'))return false;
    const cs=getComputedStyle(e);if(!/(auto|scroll)/.test(cs.overflowY))return false;
    const r=e.getBoundingClientRect();
    return e.scrollHeight-e.clientHeight>40&&r.height>=120&&r.width>=160&&r.bottom>60&&r.top<innerHeight-60;
  });
  const se=document.scrollingElement;
  if(se.scrollHeight-innerHeight>40)roots.push(se);
  const ROW='a[href],button,li,[data-c],[data-id],[data-song],[data-whole],[data-loose],.tch,.rs-row,tr,summary';
  for(const el of roots){
    const page=el===se;
    el.dataset.tsc=String(++n);
    const r=page?{left:0,top:0,right:innerWidth,bottom:innerHeight,width:innerWidth,height:innerHeight}:el.getBoundingClientRect();
    const top=Math.max(r.top,70),bot=Math.min(r.bottom,innerHeight-80),left=Math.max(r.left,0),right=Math.min(r.right,innerWidth);
    let best=null;
    for(let y=top+(bot-top)*0.65;y>top+20&&!best;y-=12)for(const fx of [0.5,0.3,0.7,0.15]){
      const x=left+(right-left)*fx,h=document.elementFromPoint(x,y);
      if(!h)continue;
      // the start must be inside this scroller and in no inner scroller of its own
      let s=h;while(s&&s!==document.documentElement&&!(s.dataset&&s.dataset.tsc===el.dataset.tsc)){const cs=getComputedStyle(s);if(s!==h&&/(auto|scroll)/.test(cs.overflowY)&&s.scrollHeight-s.clientHeight>4)break;s=s.parentElement}
      if(page?(s&&s!==document.documentElement&&s.dataset.tsc!==el.dataset.tsc&&s!==document.body&&s!==se):s!==el)continue;
      if(getComputedStyle(h).position==='fixed'||h.closest('.top,nav.rail,#player,.mplayer,.bnav'))continue;
      const row=h.closest(ROW);if(!row)continue;
      best={x:Math.round(x),y:Math.round(y),row:(row.id?'#'+row.id:row.localName+(row.classList[0]?'.'+row.classList[0]:''))+' '+(row.textContent||'').trim().slice(0,30)};break;
    }
    const name=page?'page':(el.id?'#'+el.id:el.localName+'.'+[...el.classList].slice(0,2).join('.'));
    out.push({n,name,page,...(best||{}),room:(page?se.scrollHeight-innerHeight:el.scrollHeight-el.clientHeight)});
  }
  return out;`;
const pos = n => `const e=document.querySelector('[data-tsc="${n}"]');return e?(e===document.scrollingElement?scrollY:e.scrollTop):null`;

async function drag(p, x, y, dy, steps = 14) {
  const pt = (yy) => [{ x, y: yy, id: 1, radiusX: 6, radiusY: 6, force: 0.5 }];
  // A finger lands, rests a moment (as a hand on a tablet does) and then moves up, slowly at first.
  await p.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pt(y) });
  await sleep(150);
  for (let i = 1; i <= steps; i++) { const f = i / steps; await p.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pt(Math.round(y - dy * f * f)) }); await sleep(30) }
  await p.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(450);
}
async function tap(p, x, y) {
  await p.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1, radiusX: 6, radiusY: 6, force: 0.5 }] });
  await sleep(60);
  await p.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(500);
}

// A button that covers text beside it (W96's 44 px minimum in a row laid out for a smaller button): every visible
// button whose box overlaps a text node outside it by more than 3 px both ways.
const OVERLAP = `
  const view=document.querySelector('main .view.active');if(!view)return [];
  const out=[],btns=[...view.querySelectorAll('button,a.btn,[role=button]')].filter(b=>b.getClientRects().length&&getComputedStyle(b).visibility!=='hidden'&&!b.closest('[hidden],[inert],details:not([open])>:not(summary)'));
  const walker=document.createTreeWalker(view,NodeFilter.SHOW_TEXT,{acceptNode:n=>/\\S/.test(n.textContent)?1:2});
  // What of a box is visible: cut by every ancestor that clips (a scroller, overflow hidden) and by the screen.
  const clip=(el,r)=>{let l=Math.max(r.left,0),t=Math.max(r.top,0),rr=Math.min(r.right,innerWidth),b=Math.min(r.bottom,innerHeight);
    for(let a=el.parentElement;a&&a!==document.documentElement;a=a.parentElement){const cs=getComputedStyle(a);if(cs.overflowX==='visible'&&cs.overflowY==='visible')continue;const c=a.getBoundingClientRect();l=Math.max(l,c.left);t=Math.max(t,c.top);rr=Math.min(rr,c.right);b=Math.min(b,c.bottom)}
    return {left:l,top:t,right:rr,bottom:b}};
  const texts=[];for(let n;(n=walker.nextNode());){const pe=n.parentElement;if(!pe.getClientRects().length||getComputedStyle(pe).visibility!=='hidden'&&+getComputedStyle(pe).opacity===0||pe.closest('[hidden],[inert],details:not([open])>:not(summary)'))continue;
    if(getComputedStyle(pe).visibility==='hidden')continue;
    for(const rc of (()=>{const r=document.createRange();r.selectNodeContents(n);return [...r.getClientRects()]})()){if(!rc.width||!rc.height)continue;const c=clip(pe,rc);if(c.right-c.left>1&&c.bottom-c.top>1)texts.push([n,c])}}
  for(const b of btns){const br=clip(b,b.getBoundingClientRect());if(br.right-br.left<2||br.bottom-br.top<2)continue;
    // a sticky or floating control lies over the list on purpose: only controls in the flow count
    if(['fixed','absolute','sticky'].includes(getComputedStyle(b).position)||b.closest('[style*="position: sticky"]'))continue;
    for(const [n,tr] of texts){if(b.contains(n)||n.parentElement.closest('button,a.btn,[role=button]')===b)continue;
      const ox=Math.min(br.right,tr.right)-Math.max(br.left,tr.left),oy=Math.min(br.bottom,tr.bottom)-Math.max(br.top,tr.top);
      if(ox>3&&oy>3){const o=n.parentElement.closest('button,a,[role=button]');if(o&&(o.contains(b)||b.contains(o)))continue;
        out.push({btn:(b.getAttribute('aria-label')||b.textContent).trim().slice(0,24)+' '+(b.className||'').toString().slice(0,30),text:n.textContent.trim().slice(0,24),ox:Math.round(ox),oy:Math.round(oy)});break}}}
  return out.slice(0,8);`;

// One page: drag every scroller, from a row inside it.
async function sweep(p, name) {
  // iPadOS: a draggable element, a link or an image lifts for drag and drop instead of scrolling (WebKit, not Chromium's emulation).
  const lift = await p.ev(`const v=document.querySelector('main .view.active');if(!v)return {};const shown=e=>e.getClientRects().length;
    return {draggable:[...v.querySelectorAll('[draggable=true]')].filter(shown).map(e=>e.localName+'.'+[...e.classList].join('.')).slice(0,3),
      links:[...v.querySelectorAll('a[href],img')].filter(shown).filter(e=>getComputedStyle(e).webkitUserDrag!=='none').map(e=>e.localName+'.'+[...e.classList].join('.')).slice(0,3)}`);
  check(!lift.draggable?.length && !lift.links?.length, `${name}: nothing on the page lifts for drag and drop under a finger (no draggable rows, links and images not draggable)`, lift);
  const cover = await p.ev(OVERLAP);
  check(cover.length === 0, `${name}: no button covers the text beside it`, cover);
  await p.ev(WATCH);
  const found = await p.ev(FIND);
  const tested = found.filter(f => f.x !== undefined);
  for (const f of found.filter(f => f.x === undefined)) console.log(`diag: ${name}: ${f.name} scrolls (${f.room} px) but no row to start on`);
  for (const f of tested) {
    await p.ev(`const e=document.querySelector('[data-tsc="${f.n}"]');if(e===document.scrollingElement)scrollTo(0,0);else if(e)e.scrollTop=0`);
    await sleep(150);
    const href = await p.ev(`return location.href`), open0 = await p.ev(OPEN);
    await p.ev(WATCH);
    // How the row it starts on looks (a tint is a background or an inset box-shadow on it or a parent row).
    const LOOK = `const h=document.elementFromPoint(${f.x},${f.y});const out=[];for(let e=h;e&&e!==document.body&&out.length<4;e=e.parentElement){const cs=getComputedStyle(e);out.push(cs.backgroundColor+'|'+cs.boxShadow)}return out.join(' / ')`;
    const look0 = await p.ev(LOOK);
    const before = await p.ev(pos(f.n));
    const dy = Math.min(260, Math.max(90, f.y - 90));
    await drag(p, f.x, f.y, dy);
    const prevented = await p.ev(`return window.__tsPD.slice(0,4)`);
    const room = await p.ev(`const e=document.querySelector('[data-tsc="${f.n}"]');return e===document.scrollingElement?e.scrollHeight-innerHeight:e.scrollHeight-e.clientHeight`);
    const after = await p.ev(pos(f.n)), seen = await p.ev(`return {...window.__ts}`), href1 = await p.ev(`return location.href`), open1 = await p.ev(OPEN);
    const what = { from: f.row, at: [f.x, f.y], dy, before, after, seen, open: open1 };
    // The list follows the finger about 1:1 (a few pixels and a stop is the sign of a handler that takes the gesture), unless it reached its end.
    const want = Math.min(dy * 0.6, room - before - 2);
    check(after !== null && after - before >= want, `${name}: a finger drag of ${dy} px on ${f.name} (from “${f.row}”) scrolls it about as far (${after - before} px)`, { ...what, room, want });
    check(prevented.length === 0, `${name}: no touch or pointer handler cancels the drag on ${f.name}`, prevented);
    check(!seen.click && !seen.contextmenu && !seen.dragstart && href1 === href && open1 === open0, `${name}: the drag on ${f.name} selects, opens or picks up nothing`, what);
    // After the drag the row at the start point is another row; the row the finger left must not keep a tint either.
    const tinted = await p.ev(`return [...document.querySelectorAll('main .view.active *')].filter(e=>e.matches(':hover')||e.matches(':active')).filter(e=>{const cs=getComputedStyle(e);return /inset/.test(cs.boxShadow)&&!/rgba\\(0, 0, 0, 0\\)|none/.test(cs.boxShadow)}).map(e=>(e.id?'#'+e.id:e.localName+'.'+[...e.classList].join('.'))+' '+(e.textContent||'').trim().slice(0,24)).slice(0,3)`);
    check(tinted.length === 0, `${name}: after the drag on ${f.name} no row stays tinted as pressed or hovered`, { tinted, look0 });
    if (href1 !== href) { await p.go(new URL(href).pathname + new URL(href).search); await sleep(600); await p.ev(WATCH) }
    if (open1 !== open0) { await p.ev(`document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`); await sleep(200) }
  }
  return tested.length;
}

async function run() {
  const p = await page(base);
  const d = await seedDemo(p, base, invite, bin, db);
  // Enough to scroll at every size: topics on the band's songs, proposals, more songs.
  const songIds = Object.values(d.ids);
  // Posting is rate limited per member (12 at once, then one per 3 s): wait for the next token on a 429.
  const post = async body => { for (let i = 0; ; i++) { try { return await call(p, 'POST', '/api/convs', body) } catch (e) { if (!/ 429 /.test(e.message) || i > 6) throw e; await sleep(3200) } } };
  for (let i = 0; i < 12; i++) await post({ kind: 'topic', title: `Onderwerp ${i + 1}: het intro`, song: songIds[i % songIds.length], text: 'Zullen we dit samen bekijken?' });
  for (let i = 0; i < 7; i++) await post({ kind: 'add', title: `Voorstel ${i + 1}`, artist: 'De Demoband', text: 'Een idee voor de tweede set.' });
  const extra = [];
  for (let i = 0; i < 14; i++) extra.push((await call(p, 'POST', '/api/songs', { body: `Title: Oefennummer ${i + 1}\nArtist: De Demoband\n\n[Couplet]\nC       G\nla la la la\n` })).id);
  // Per liedje fills a tablet: a rehearsal with a published take of every new song.
  const day0 = new Date(Date.now() - 9 * 864e5).toISOString().slice(0, 10);
  await p.ev(`return (${record.toString()})(${JSON.stringify({ name: 'Repetitie', day: day0 })},${JSON.stringify(extra.map((song, i) => ({ start: i * 6, end: i * 6 + 5, song, title: 'Take ' + (i + 1) })))},true)`);
  // Jams en losse stukken: two published pieces that belong to no song.
  const day = new Date(Date.now() - 5 * 864e5).toISOString().slice(0, 10);
  await p.ev(`return (${record.toString()})(${JSON.stringify({ name: 'Zondagjam', day })},${JSON.stringify([{ start: 0, end: 10, title: 'Jam in E' }, { start: 12, end: 22, title: 'Groove op de bas met een lange naam die doorloopt' }])},true)`);
  const take = (await p.ev(`return (await (await fetch('/api/recordings')).json())`)).find(r => r.take && r.song === d.song)?.id;
  check(take, 'setup: a published take of the song', take);

  const pages = [
    ['Vandaag', '/vandaag', `return !!document.querySelector('#vToday.active .tkop')`],
    ['Liedjes', '/liedjes', `return document.querySelectorAll('#sList li').length>10`],
    ['Setlijsten', `/setlijsten/${d.set}`, `return !!document.querySelector('#vSets.active .litems li')`],
    ['Agenda', '/agenda', `return !!document.querySelector('#vAgenda.active #agList a')`],
    ['Programma', `/afspraak/${d.rehearsal}`, `return (document.querySelector('#vAfspraak.active')?.innerText.length??0)>60`],
    ['Overleg', '/overleg', `return !!document.querySelector('#vTalk .tkside .tch')`],
    ['Onderwerpen', '/overleg/onderwerpen', `return document.querySelectorAll('#bTalk [data-c], #bTalk li, #bTalk a').length>8`],
    ['Voorstellen', '/overleg/onderwerpen?groep=Voorstellen', `return document.querySelectorAll('#bTalk [data-c], #bTalk li, #bTalk a').length>4`],
    ['Opnames per liedje', '/opnames', `return !!document.querySelector('#vRec .rs-row')`],
    ['Hele opnames', '/opnames?scope=whole', `return !!document.querySelector('#vRec .rs-wrow')`],
    ['Jams en losse stukken', '/opnames?scope=loose', `return !!document.querySelector('#vRec .rs-loose .rs-lrow, #vRec .rs-sec')`],
    ['Opnames van een liedje', `/opnames/liedje/${d.song}`, `return (document.querySelector('#vRec.active')?.innerText.length??0)>60`],
    ['Oefenen', '/oefenen', `return !!document.getElementById('prGrips')`],
    ['Band → Leden', '/band/leden', `return (document.querySelector('#vBand.active')?.innerText.length??0)>60`],
    ['Ik', '/ik', `return !!document.querySelector('#vIk.active a, #vIk.active button')`],
    ['Ik → Instellingen', '/ik/instellingen', `return !!document.querySelector('.view.active .srbtn')`],
    ['Scene', '/scene', `return (document.querySelector('#vScene.active')?.innerText.length??0)>60`],
  ];

  // Calibration: the emulated finger scrolls a plain box (otherwise every check below means nothing).
  await touch(p, 1024, 768);
  await p.go('/ik');
  await p.until(pages.find(x => x[0] === 'Ik')[2], 9000);
  await p.ev(`const b=document.createElement('div');b.id='tsCal';b.style.cssText='position:fixed;left:20px;top:120px;width:300px;height:300px;overflow:auto;z-index:9999;background:#eee';b.innerHTML='<div style="height:1200px">x</div>';document.body.append(b)`);
  await drag(p, 150, 380, 200);
  const cal = await p.ev(`const b=document.getElementById('tsCal'),t=b.scrollTop;b.remove();return t`);
  check(cal > 100, 'calibration: an emulated finger drag scrolls a plain box', cal);

  // Each list the leader named overflows its own pane at both tablet sizes, so the pane is what a finger scrolls.
  for (const [w, h] of [[1024, 768], [768, 1024]]) {
    await touch(p, w, h);
    for (const [name0, sel] of [['Onderwerpen', '#vTalk .tkmain'], ['Voorstellen', '#vTalk .tkmain'], ['Opnames per liedje', '#rList']]) {
      const [, path, ready] = pages.find(x => x[0] === name0);
      await p.go(path); await p.until(ready, 9000); await sleep(400);
      const m = await p.ev(`const e=document.querySelector(${JSON.stringify(sel)});if(!e)return null;return {ov:getComputedStyle(e).overflowY,sh:e.scrollHeight,ch:e.clientHeight}`);
      check(m && m.sh > m.ch + 40, `${name0} ${w}×${h}: the list overflows its pane, so the pane is what a finger scrolls`, m);
    }
  }

  // iPad Safari keeps a pane's touch scroller at its old size after its content is swapped (WebKit bugs 158342, 226195):
  // on a touch screen each list pane turns its overflow off and on once after a swap, and leaves no inline style behind.
  const SPY = `window.__rs=[];new MutationObserver(ms=>{for(const m of ms){const e=m.target;if(e.matches?.('.slist,.setl,.rl-body,.recm,.tkside,.tkmain')&&/overflow-y:\\s*hidden/.test(m.oldValue||''))__rs.push(e.id||e.className)}}).observe(document.querySelector('main'),{attributes:true,attributeOldValue:true,attributeFilter:['style'],subtree:true});return true`;
  const LEFT = `return [...document.querySelectorAll('main :is(.slist,.setl,.rl-body,.recm,.tkside,.tkmain)')].filter(e=>/overflow/.test(e.getAttribute('style')||'')).map(e=>(e.id||e.className)+': '+e.getAttribute('style'))`;
  for (const [w, h] of [[1024, 768], [768, 1024]]) {
    await touch(p, w, h);
    await p.go('/overleg'); await p.until(`return !!document.getElementById('tTopics')`, 9000); await sleep(600);
    await p.ev(SPY);
    await p.ev(`document.getElementById('tTopics').click()`);
    await p.until(pages.find(x => x[0] === 'Onderwerpen')[2], 9000); await sleep(700);
    const talk = await p.ev(`return __rs.slice()`);
    check(talk.some(x => /tkmain/.test(x)), `Overleg ${w}×${h}: after Inbox → Onderwerpen the pane rebuilds its touch scroller once (overflow off and on)`, talk);
    check((await p.ev(LEFT)).length === 0, `Overleg ${w}×${h}: the nudge leaves no inline overflow on any pane`, await p.ev(LEFT));
    await p.go('/opnames?scope=whole'); await p.until(pages.find(x => x[0] === 'Hele opnames')[2], 9000); await sleep(600);
    await p.ev(SPY);
    await p.ev(`[...document.querySelectorAll('#vRec .rs-scope button')][0]?.click()`);
    await p.until(`return !!document.querySelector('#vRec .rs-row')`, 9000); await sleep(700);
    const rec = await p.ev(`return __rs.slice()`);
    check(rec.some(x => /rList|rl-body/.test(x)), `Opnames ${w}×${h}: after Hele opnames → Per liedje the list rebuilds its touch scroller once`, rec);
    check((await p.ev(LEFT)).length === 0, `Opnames ${w}×${h}: the nudge leaves no inline overflow on any pane`, await p.ev(LEFT));
  }
  // With a mouse nothing is nudged.
  await mouse(p, 1440, 900);
  await p.go('/overleg'); await p.until(`return !!document.getElementById('tTopics')`, 9000); await sleep(400);
  await p.ev(SPY); await p.ev(`document.getElementById('tTopics').click()`);
  await p.until(pages.find(x => x[0] === 'Onderwerpen')[2], 9000); await sleep(700);
  check((await p.ev(`return __rs.length`)) === 0, 'Overleg 1440 (mouse): no pane is nudged', await p.ev(`return __rs`));

  // Overleg's side list is the same on its first open as after a tap on Onderwerpen: the Kanalen heading and the
  // channels are there at once (first load and from the rail), at every size where the side list shows.
  const SIDE = `const s=document.querySelector('#vTalk .tkside');if(!s||!s.getClientRects().length)return null;
    const vis=e=>e.getClientRects().length>0;return {kanalen:[...s.querySelectorAll('h4.tkch')].filter(vis).length,chans:[...s.querySelectorAll('a.tch[data-conv]')].filter(vis).map(a=>a.textContent.trim()),all:[...s.querySelectorAll('a.tch,h4')].filter(vis).map(a=>a.textContent.trim())}`;
  for (const [w, h, fine] of [[1440, 900, true], [1024, 768], [768, 1024], [390, 844]]) {
    if (fine) await mouse(p, w, h); else await touch(p, w, h);
    const label = `${w}×${h}${fine ? ' (mouse)' : ''}`;
    await p.go('/overleg');
    await p.until(`return !!document.querySelector('#vTalk .tkside .tch')`, 9000); await sleep(600);
    const first = await p.ev(SIDE);
    await p.go('/liedjes'); await p.until(pages.find(x => x[0] === 'Liedjes')[2], 9000);
    await p.ev(`document.querySelector('nav.rail a[data-nav=overleg]')?.click()`);
    await p.until(`return location.pathname.startsWith('/overleg')&&!!document.querySelector('#vTalk .tkside .tch')`, 9000); await sleep(600);
    const rail = await p.ev(SIDE);
    await p.ev(`document.getElementById('tTopics')?.click()`);
    await p.until(`return location.pathname==='/overleg/onderwerpen'`, 9000); await sleep(600);
    const after = await p.ev(SIDE);
    if (first === null && after === null) { console.log(`diag: Overleg ${label}: the side list is not on screen beside the page`); continue }
    if (first !== null) {
      check(first.kanalen === 1 && first.chans.length >= 1, `Overleg ${label}: on first open the side list shows Kanalen and its channels before any tap`, first);
      check(rail && rail.kanalen === 1 && rail.chans.length === first.chans.length, `Overleg ${label}: opened from the rail the side list shows Kanalen and its channels`, rail);
      if (after !== null) check(JSON.stringify(after.chans) === JSON.stringify(first.chans) && after.kanalen === first.kanalen, `Overleg ${label}: a tap on Onderwerpen adds nothing to the side list`, { first, after });
    }
  }

  let total = 0;
  for (const [w, h] of SIZES) {
    await touch(p, w, h);
    for (const [name0, path, ready] of pages) {
      const name = `${name0} ${w}×${h}`;
      await p.go(path);
      if (!ok(await p.until(ready, 9000), `${name}: the page opens`, await p.ev(`return location.pathname+location.search`))) continue;
      await sleep(500);
      total += await sweep(p, name);
    }
  }
  check(total >= 20, `the sweep dragged at least 20 lists (${total})`, total);

  // A finger that rests on a row (a long press) never selects the row's text: on a tablet a text selection
  // takes the drag that follows (the handles move instead of the list), and it looks like the row is chosen.
  await touch(p, 1024, 768);
  const rest = [
    ['Onderwerpen', '/overleg/onderwerpen', '#bTalk button.tkrow[data-open]'],
    ['Opnames per liedje', '/opnames', '#vRec .rs-row'],
    ['Hele opnames', '/opnames?scope=whole', '#vRec .rs-wrow .rs-ln'],
    ['Liedjes', '/liedjes', '#sList li button'],
    ['Overleg', '/overleg', '#vTalk .tkside a.tch'],
    ['Agenda', '/agenda', '#agList a'],
  ];
  for (const [name0, path, sel] of rest) {
    await p.go(path);
    await p.until(`return !!document.querySelector(${JSON.stringify(sel)})`, 9000); await sleep(400);
    const at = await p.ev(`const e=[...document.querySelectorAll(${JSON.stringify(sel)})].find(e=>{const r=e.getBoundingClientRect();return r.top>90&&r.bottom<innerHeight-90&&r.width>40});if(!e)return null;
      const w=document.createTreeWalker(e,NodeFilter.SHOW_TEXT,{acceptNode:n=>/\\p{L}{3}/u.test(n.textContent)?1:2});const n=w.nextNode();if(!n)return null;const r=document.createRange();r.selectNodeContents(n);const b=r.getClientRects()[0];
      return b?{x:Math.round(b.left+Math.min(b.width/2,30)),y:Math.round(b.top+b.height/2),t:n.textContent.trim().slice(0,30)}:null`);
    if (!at) { console.log(`diag: ${name0}: no row text on screen for the long press`); continue }
    await p.ev(`getSelection().removeAllRanges();` + WATCH);
    await p.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: at.x, y: at.y, id: 1, radiusX: 6, radiusY: 6, force: 0.5 }] });
    await sleep(900);
    await p.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await sleep(400);
    const sel1 = await p.ev(`return getSelection().toString().trim()`);
    check(!sel1, `${name0}: a long press on a row (“${at.t}”) selects none of its text`, { sel: sel1, at });
    await p.ev(`getSelection().removeAllRanges();document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
    await sleep(200);
  }

  // What a real tablet adds and a desktop browser's touch emulation does not draw: the browser's own tap highlight, a hover
  // tint that stays on the row a finger touched, and a long press that selects a row's text. The rows must ask for none.
  for (const [name0, path, sel] of rest) {
    await p.go(path);
    await p.until(`return !!document.querySelector(${JSON.stringify(sel)})`, 9000); await sleep(300);
    const st = await p.ev(`const e=document.querySelector(${JSON.stringify(sel)}),cs=getComputedStyle(e);return {tap:cs.webkitTapHighlightColor,sel:cs.webkitUserSelect||cs.userSelect,callout:cs.webkitTouchCallout??'(none)'}`);
    check(/rgba\(0, 0, 0, 0\)|transparent/.test(st.tap) && st.sel === 'none', `${name0}: a row asks the tablet for no tap highlight and no text selection`, st);
  }
  const hoverRule = await p.ev(`for(const sh of document.styleSheets){let rs;try{rs=[...sh.cssRules]}catch{continue}
    const walk=(list,media)=>{for(const r of list){if(r.cssRules&&r.conditionText!==undefined){const m=walk(r.cssRules,(media?media+' & ':'')+r.conditionText);if(m)return m}else if(r.selectorText&&r.selectorText.includes(':where(:hover)')&&/inset/.test(r.style.boxShadow))return {media:media||'',sel:r.selectorText.slice(0,60)}}return null};
    const m=walk(rs,'');if(m)return m}return null`);
  // iOS withholds the first tap when a hover shows or hides something: on a touch screen no rule may reveal another element on
  // :hover (a hover followed by a combinator into another element), only the control's own tint.
  const reveals = await p.ev(`const out=[];const walk=(list,on)=>{for(const r of list){if(r.cssRules&&r.conditionText!==undefined){walk(r.cssRules,on&&matchMedia(r.conditionText).matches)}else if(on&&r.selectorText)
      for(const sel of r.selectorText.split(/,(?![^(]*\\))/))if(/:hover[^,]*?[ >~+]\\s*[^ ]/.test(sel.replace(/\\([^)]*\\)/g,''))&&/display|visibility|opacity/.test(r.style.cssText))out.push(sel.trim().slice(0,70))}};
    for(const sh of document.styleSheets){try{walk(sh.cssRules,true)}catch{}}return out.slice(0,10)`);
  check(reveals.length === 0, 'on a touch screen no :hover rule shows or hides another element (iOS would eat the first tap)', reveals);
  const hoverOn = hoverRule?.media ? await p.ev(`return matchMedia(${JSON.stringify(hoverRule.media)}).matches`) : true;
  check(hoverRule && hoverRule.media && !hoverOn, 'the hover tint on every control stays off on a touch screen without hover (never stuck on the row a finger touched)', { hoverRule, hoverOn });

  // A tap still opens: a topic row at 1024×768.
  await touch(p, 1024, 768);
  await p.go('/overleg/onderwerpen');
  await p.until(pages.find(x => x[0] === 'Onderwerpen')[2], 9000); await sleep(400);
  const row = await p.ev(`const a=[...document.querySelectorAll('#bTalk button.tkrow[data-open]')].find(e=>/Onderwerp \\d/.test(e.textContent));if(!a)return null;a.scrollIntoView({block:'center'});await new Promise(r=>setTimeout(r,300));const r=a.getBoundingClientRect();return {x:Math.round(r.left+Math.min(60,r.width/2)),y:Math.round(r.top+r.height/2),t:a.textContent.trim().slice(0,40)}`);
  if (ok(row, 'Onderwerpen: a topic row on screen', row)) {
    const was = await p.ev(`return location.href`);
    await p.ev(WATCH);
    await tap(p, row.x, row.y);
    const now = await p.ev(`return {href:location.href,clicks:__ts.click||0,open:(document.getElementById('inspB')?.innerText.length??0)>20&&!document.getElementById('insp').hidden?1:0}`);
    check(now.clicks >= 1 && (now.href !== was || now.open), 'Onderwerpen: a tap on a topic still opens it', { row, now });
  }

  // Opnames rows line up and the play button stays in its column, with a finger and with a mouse.
  const GEO = `
    const rows=[...document.querySelectorAll('#vRec .rs-lrow')].filter(r=>r.getClientRects().length);
    const out={rows:rows.length,bad:[],names:[],plays:[]};
    for(const r of rows){
      const b=r.querySelector('.rl-play'),t=r.querySelector('.rs-li');if(!b||!t)continue;
      const br=b.getBoundingClientRect(),tr=t.getBoundingClientRect(),cs=getComputedStyle(r).gridTemplateColumns.split(' ')[0];
      out.names.push(Math.round(tr.left));out.plays.push(Math.round(br.left));
      if(br.right>tr.left+0.5)out.bad.push({row:t.textContent.trim().slice(0,30),play:[Math.round(br.left),Math.round(br.right)],text:Math.round(tr.left),col:cs});
    }
    const cards=[...document.querySelectorAll('#vRec .rs-card')].filter(c=>c.getClientRects().length).map(c=>{const b=c.querySelector('.rs-play,.rs-noplay'),t=c.querySelector('.rs-t');return t?{play:b?Math.round(b.getBoundingClientRect().left):null,name:Math.round(t.getBoundingClientRect().left)}:null}).filter(Boolean);
    out.cards=cards;
    return out;`;
  for (const [w, h, fine] of [[768, 1024], [1024, 768], [844, 390], [390, 844], [1440, 900, true]]) {
    if (fine) await mouse(p, w, h); else await touch(p, w, h);
    const geo = {};
    for (const scope of ['songs', 'whole', 'loose']) {
      await p.go(scope === 'songs' ? '/opnames' : `/opnames?scope=${scope}`);
      await p.until(`return !!document.querySelector('#vRec .rs-row, #vRec .rs-lrow')`, 9000); await sleep(400);
      geo[scope] = await p.ev(GEO);
    }
    const label = `${w}×${h}${fine ? ' (mouse)' : ''}`;
    if (SHOTS && (w === 390 || fine)) for (const scheme of ['light', 'dark']) for (const scope of ['whole', 'loose']) {
      if (fine) await mouse(p, w, h, scheme); else await touch(p, w, h, scheme);
      await p.go(`/opnames?scope=${scope}`); await p.until(`return !!document.querySelector('#vRec .rs-lrow')`, 9000); await sleep(400);
      await shot(p, `opnames-${scope}-${w}x${h}-${scheme}`);
    }
    if (fine) await mouse(p, w, h); else await touch(p, w, h);
    for (const scope of ['whole', 'loose']) {
      const g = geo[scope];
      if (!g.rows) { console.log(`diag: Opnames ${scope} ${label}: no rows`); continue }
      check(g.bad.length === 0, `Opnames ${scope} ${label}: the play button never covers the row's name`, g.bad);
      check(new Set(g.names).size <= 1 && new Set(g.plays).size <= 1, `Opnames ${scope} ${label}: every row's play button and name start at one x`, { names: g.names, plays: g.plays });
    }
    // Hele opnames and Jams line up with each other: the same columns in both tabs.
    const wn = geo.whole.names[0], ln = geo.loose.names[0];
    if (wn !== undefined && ln !== undefined) check(Math.abs(wn - ln) <= 1, `Opnames ${label}: Hele opnames and Jams en losse stukken put the names at the same x`, { whole: wn, loose: ln });
    // Per liedje's cards and the rows of the other tabs share their play column and name column.
    const card = geo.songs.cards[0];
    if (card && wn !== undefined && !fine) check(Math.abs(card.play - geo.whole.plays[0]) <= 14 && Math.abs(card.name - wn) <= 14, `Opnames ${label}: Per liedje's play buttons and names line up with the rows of the other tabs`, { card, whole: { play: geo.whole.plays[0], name: wn } });
  }

  // Shots of the touched lists, light and dark, at both tablet sizes.
  if (SHOTS) for (const scheme of ['light', 'dark']) for (const [w, h] of [[768, 1024], [1024, 768]]) {
    await touch(p, w, h, scheme);
    for (const [name0, path, ready] of pages.filter(x => ['Onderwerpen', 'Voorstellen', 'Opnames per liedje', 'Hele opnames', 'Jams en losse stukken', 'Opnames van een liedje', 'Overleg', 'Liedjes', 'Agenda'].includes(x[0]))) {
      await p.go(path); await p.until(ready, 9000); await sleep(500);
      await shot(p, `${name0}-${w}x${h}-${scheme}`);
    }
  }
}
try { await run(); finish() } catch (e) { finish(e) }
