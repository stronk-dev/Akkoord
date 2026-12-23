// The tour shows only the real app (I20, row F22). A founder of an empty band
// walks every chapter of her book, at 390 and 1440, step by step. For each
// step the script logs a STEP line (chapter.step, path, title, the element
// under the ring) and checks that:
//   - the ring stands on an element of the page's own DOM: inside the active
//     view, the top bar, the rail, an open dialog or menu, never on markup the
//     example layer drew itself (a frame, a panel of its own);
//   - the example layer adds nothing but its labels (the Voorbeeld chip and
//     the strip): no frame, list, card or screen the real view does not draw.
// The same for Samen kiezen in a band with real songs but no suggestion (the
// case where the layer drew a list of its own above the real list).
// A step stays put while the person reads: 20 s with a resize, scrolling and
// the page's own updates change neither the step nor where the ring stands.
// Nu echt ends only the example mode: the real action happens on the real
// page, and Verder met de rondleiding stays on Vandaag and in Hulp (pinned,
// dismissible) with the next chapter and the chapter list.
// usage: node test/e2e/rondleidingecht.mjs <base> <invite (empty band)> <invite (band with songs)>
import { page, check, finish, sleep } from './cdp.mjs';
import { mkdirSync, appendFileSync, readFileSync } from 'node:fs';
const nl = JSON.parse(readFileSync(new URL('../../web/i18n/nl.json', import.meta.url)));

const [base, empty, full] = process.argv.slice(2);
const shots = process.env.E2E_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const ONLYCH = (process.env.ECHT_CHAPTERS || '').split(',').filter(Boolean);

// What the example layer may add on its own: the label on an example and the strip on top.
const LABELS = '.vbchip,[data-vb-chip],#vbStrip,#vbCss';
// Where a ringed control may live: the page's own DOM.
const REAL = '.view.active, header.top, nav.rail, dialog[open], .pop, #insp:not([hidden]), #stage:not([hidden])';

const ended = p => p.until(`return document.readyState==='complete'&&document.body.dataset.ready==='1'&&!document.querySelector('#appTour')&&!document.documentElement.dataset.tourEnding`, 20000);
// The wayfinder (a place behind Meer at 390) waits for the person: the script taps Volgende there, as a reader would.
const ready = (p, not = '') => p.until(`const d=document.querySelector('#appTour');if(!d)return 'gone';
  if(d.dataset.step==='wayfinder'){const b=d.querySelector('[data-next]');if(b&&!b.disabled)b.click();return ''}
  return d.dataset.ready&&d.dataset.step&&d.dataset.step!==${JSON.stringify(not)}?d.dataset.step:''`, 30000);

/** The element under the ring, and what the layer drew itself. */
const look = p => p.ev(`const d=document.querySelector('#appTour');if(!d)return null;
  const ring=d.querySelector('.tourRing'), r=ring&&!ring.hidden?ring.getBoundingClientRect():null;
  let hit=null;
  if(r){for(const y of [r.top+r.height/2, r.top+Math.min(18,r.height/2)]){const e=document.elementsFromPoint(r.left+r.width/2,y).find(e=>!e.closest('#appTour')&&!e.matches('html,body,main'));if(e){hit=e;break}}}
  const desc=e=>e?(e.tagName.toLowerCase()+(e.id?'#'+e.id:'')+(typeof e.className==='string'&&e.className.trim()?'.'+e.className.trim().split(/\\s+/).slice(0,2).join('.'):'')):'';
  const own=[...document.querySelectorAll('[data-vb-frame], .vbframe')].filter(e=>!e.matches(${JSON.stringify(LABELS)}));
  return {step:d.dataset.step,path:location.pathname+location.search,title:d.querySelector('#tourTitle')?.textContent,anchor:d.dataset.anchor,
    ring:!!r,box:r?[r.left,r.top,r.width,r.height].map(Math.round).join():'',hit:desc(hit),view:hit?.closest('.view')?.id||'',
    real:!hit||!!hit.closest(${JSON.stringify(REAL)}),inOwn:!!hit?.closest('[data-vb-frame],.vbframe'),
    own:own.map(desc),last:d.querySelector('[data-next]')?.dataset.fw==='done',
    // F23: the ring never runs into the app's header (a control under the header keeps its ring below it).
    head:(()=>{const h=document.querySelector('header.top')?.getBoundingClientRect();return h&&h.height&&h.bottom>0?Math.round(h.bottom):0})(),
    // A ringed control of the app bar or the rail itself (kijk steps make the page inert, so hit testing finds
    // nothing there): the ring's centre lies in the header or the rail.
    ringTop:r?Math.round(r.top):null,chrome:!!r&&[...document.querySelectorAll('header.top,nav.rail')].some(e=>{const k=e.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;return k.width&&x>=k.left&&x<=k.right&&y>=k.top&&y<=k.bottom}),
    // F23: nothing of the card is cut off: every button it shows is inside the card, its scroll box and the screen.
    cut:[...d.querySelectorAll('.tourCard button')].filter(b=>b.getClientRects().length&&!b.closest('[hidden]')&&getComputedStyle(b).visibility!=='hidden').filter(b=>{
      const k=b.getBoundingClientRect(),box=[b.closest('.tcBody'),b.closest('.tourCard')].filter(Boolean).map(e=>e.getBoundingClientRect());
      return [...box,{left:0,top:0,right:innerWidth,bottom:innerHeight}].some(c=>k.top<c.top-1||k.bottom>c.bottom+1||k.left<c.left-1||k.right>c.right+1)}).map(b=>b.textContent.trim()),
    // F23: Wat komt waar on a phone: the column's name on one line, not squeezed over three.
    ntHead:(()=>{const th=document.querySelector('.view.active #ntGrid thead th:nth-child(2)');if(!th)return null;const n=th.firstChild;if(!n||n.nodeType!==3)return null;
      const rg=document.createRange();rg.selectNodeContents(n);return new Set([...rg.getClientRects()].filter(x=>x.width>1).map(x=>Math.round(x.top))).size})(),
    inAdd:(()=>{const a=document.querySelector('.view.active #sAdd')?.getBoundingClientRect();if(!r||!a||!a.width)return false;const x=a.left+a.width/2,y=a.top+a.height/2;
      return x>r.left&&x<r.right&&y>r.top&&y<r.bottom&&r.width*r.height<4*(a.width+12)*(a.height+12)})()}`);

async function open(p, id) {
  await p.go('/hulp');
  if (!await p.until(`return !!document.querySelector('#hulpTour [data-chapter="${id}"]')`, 10000)) return false;
  await p.ev(`document.querySelector('#hulpTour [data-chapter="${id}"]').click()`);
  return true;
}

async function walk(p, w, id, label) {
  if (!await open(p, id)) { check(false, `${label} ${w}: chapter ${id} is in Hulp`); return }
  let seen = '', n = 0;
  for (let k = 0; k < 10; k++) {
    const at = await ready(p, seen);
    if (!at || at === 'gone') break;
    seen = at;
    // Every refused or missing answer while the chapter runs: a step must not stand on a broken page.
    await p.ev(`if(window.fetch!==window.__f22w){const f=window.fetch;window.__f22w=window.fetch=async(...a)=>{const r=await f(...a);if(r.status>=400&&String(a[0]?.url??a[0]).includes('/api/'))(window.__f22bad||=[]).push(r.status+' '+String(a[0]?.url??a[0]).replace(location.origin,''));return r}}`);
    await sleep(500); // the ring follows a control that settles
    const s = await look(p);
    if (!s) break;
    n++;
    s.toast = await p.ev(`return [document.getElementById('toast'),document.getElementById('vbStrip')].filter(t=>t&&t.getClientRects().length&&getComputedStyle(t).opacity!=='0').map(t=>t.textContent.trim()).join(' | ')`);
    s.bad = await p.ev(`const b=window.__f22bad||[];window.__f22bad=[];return b`);
    check(!s.toast.includes(nl['tourmock.blocked']), `${label} ${w} ${s.step}: no "Niet in de rondleiding" error on the step`, [s.toast, s.bad]);
    console.log('STEP ' + JSON.stringify({ label, w, ...s }));
    if (shots) appendFileSync(`${shots}/echt-steps.jsonl`, JSON.stringify({ label, w, ...s }) + '\n');
    check(s.ring && s.real && !s.inOwn, `${label} ${w} ${s.step} (${s.title}): the ring stands on the real page (${s.hit} in ${s.view || 'shell'})`, s);
    check(s.own.length === 0, `${label} ${w} ${s.step}: the example layer drew nothing of its own (only the Voorbeeld label and the strip)`, s.own);
    if (s.ring && s.head && !s.chrome) check(s.ringTop >= s.head - 1, `${label} ${w} ${s.step}: the ring stays below the app header`, [s.ringTop, s.head, s.hit]);
    check(!s.cut.length, `${label} ${w} ${s.step}: no button of the step card is cut off`, s.cut);
    if (s.anchor === 'account-meldingen' && w === 390) check(s.ntHead === 1, `${label} ${w} ${s.step}: Wat komt waar keeps its column name on one line`, s.ntHead);
    // The text says + Liedje → Voorstellen: on a phone the ring stands on + Liedje at the top of the list, not on a row scrolled half under the header.
    if (s.step === 'kiezen.0' && w === 390) check(s.inAdd, `${label} ${w} kiezen.0: the ring stands on + Liedje, as the text says`, s.hit);
    if (shots) await p.shot(`${shots}/echt-${label}-${w}-${s.step.replace('.', '-')}.png`);
    await p.ev(`document.querySelector('#appTour [data-next]')?.click()`);
    if (s.last) break;
  }
  check(n > 0, `${label} ${w} ${id}: the chapter shows at least one step`);
  await ended(p);
}

/** 20 s on one step while the page lives: the step and the ring stay where they are. */
async function stays(p, w, id, idx) {
  await open(p, id);
  let at = await ready(p);
  for (let k = 0; k < idx && at && at !== 'gone'; k++) { await p.ev(`document.querySelector('#appTour [data-next]').click()`); at = await ready(p, at) }
  await sleep(500);
  const before = await look(p);
  for (let k = 0; k < 10; k++) {
    await sleep(2000);
    if (k === 2) await p.size(w === 390 ? 400 : 1400, w === 390 ? 844 : 900);
    if (k === 4) await p.size(w, w === 390 ? 844 : 900);
    await p.ev(`dispatchEvent(new Event('scroll'));document.querySelector('.view.active')?.dispatchEvent(new Event('scroll'));document.dispatchEvent(new Event('visibilitychange',{bubbles:true}))`);
  }
  await sleep(600);
  const after = await look(p);
  check(before && after && before.step === after.step && before.hit === after.hit, `${w} ${id}.${idx}: 20 s with a resize, scrolling and updates, the step and its ring stay put`, [before?.step, before?.hit, after?.step, after?.hit]);
  await p.ev(`document.querySelector('#appTour [data-later]')?.click()`);
  await ended(p);
}

const LID = ['akkoord', 'liedjes', 'liedblad', 'oefenen', 'kiezen', 'set', 'opnemen', 'plannen', 'optreden', 'geld', 'band', 'overleg', 'buiten', 'account', 'hoognodige', 'avond'];

try {
  const A = await page(base);
  await A.join(empty, 'Noor');
  const B = await page(base);
  await B.join(full, 'Anna');
  for (const t of ['Riet langs de rivier', 'Haven bij nacht', 'Mist over het veld'])
    await B.ev(`await fetch('/api/songs',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({body:'Title: ${t}\\nKey: G\\n\\n[Intro]\\nG D\\n'})})`);

  // ---- a step stays while the person reads (Waar alles zit has a second ring; Thuis oefenen starts behind Meer) ----
  for (const w of [390, 1440]) {
    await A.size(w, w === 390 ? 844 : 900);
    await stays(A, w, 'akkoord', 2);
    await stays(A, w, 'plannen', 0);
  }

  // ---- Nu echt ends the examples, not the tour ----
  const bar = (p, sel) => p.until(`const b=document.querySelector(${JSON.stringify(sel)});if(!b||!b.getClientRects().length)return null;
    const r=b.getBoundingClientRect(), nav=document.querySelector('nav.rail')?.getBoundingClientRect();
    const under=!!nav&&innerWidth<=700&&r.bottom>nav.top+1&&r.top<nav.bottom;
    return {text:b.textContent.replace(/\\s+/g,' ').trim(),next:!!b.querySelector('[data-goon=next]'),book:!!b.querySelector('[data-goon=book]'),x:!!b.querySelector('[data-goon=hide]'),
      small:[...b.querySelectorAll('button')].filter(e=>e.offsetHeight<44).length,under}`, 10000);
  for (const w of [390, 1440]) {
    await A.size(w, w === 390 ? 844 : 900);
    await open(A, 'set');
    let real = null, at = '';
    for (let k = 0; k < 10 && !real; k++) {
      at = await ready(A, at);
      if (!at || at === 'gone') break;
      await sleep(300);
      real = await A.ev(`const b=document.querySelector('#appTour [data-real]');return b&&!b.hidden?b.textContent:null`);
      if (!real) await A.ev(`document.querySelector('#appTour [data-next]').click()`);
    }
    check(!!real, `${w}: the last step of De set en het podium offers Nu echt`, real);
    if (!real) continue;
    await A.ev(`document.querySelector('#appTour [data-real]').click()`);
    await ended(A);
    const there = await A.until(`return /\\/setlijsten/.test(location.pathname)&&!document.querySelector('.vbchip,#vbStrip')`, 10000);
    check(!!there, `${w}: Nu echt opens the real Setlijsten without examples`, await A.ev('return location.pathname'));
    await A.go('/vandaag');
    let v = await bar(A, '#vToday.active #tourGoOn');
    check(v?.text.includes('Verder met de rondleiding') && v.next && v.book && v.x && v.small === 0, `${w}: Vandaag keeps Verder met de rondleiding, with the next chapter, the chapters and ×`, v);
    if (shots) await A.shot(`${shots}/echt-goon-vandaag-${w}.png`);
    await A.go('/hulp');
    const h = await bar(A, '#vHulp.active #hulpGoOn');
    check(h?.text.includes('Verder met de rondleiding') && h.next && h.book && h.x && !h.under, `${w}: Hulp keeps Verder met de rondleiding at the top`, h);
    if (shots) await A.shot(`${shots}/echt-goon-hulp-${w}.png`);
    if (!h) continue;
    await A.ev(`document.querySelector('#hulpGoOn [data-goon=book]').click()`);
    check(!!await A.until(`return !!document.querySelector('#tourBook [data-chapter]')`, 6000), `${w}: Hoofdstukken on the bar opens the chapter list`);
    await A.ev(`document.querySelector('#tourBook [data-close]')?.click()`);
    await A.until(`return !document.querySelector('#tourBook')`, 4000);
    await A.ev(`document.querySelector('#hulpGoOn [data-goon=next]').click()`);
    check(!!await A.until(`return document.querySelector('#appTour')?.dataset.ready`, 30000), `${w}: Volgend hoofdstuk on the bar starts the next chapter`);
    await A.ev(`document.querySelector('#appTour [data-later]').click()`);
    await ended(A);
  }
  await A.size(390, 844);
  await A.go('/vandaag');
  if (await A.until(`return !!document.querySelector('#tourGoOn [data-goon=hide]')`, 6000)) {
    await A.ev(`document.querySelector('#tourGoOn [data-goon=hide]').click()`);
    await A.go('/vandaag');
    await sleep(1500);
    check(await A.ev(`return !document.querySelector('#tourGoOn')`), '× on Verder met de rondleiding hides it, also after a reload');
  } else check(false, 'Vandaag has Verder met de rondleiding with × after Nu echt');

  // ---- every chapter of the book, step by step ----
  for (const w of [390, 1440]) {
    await A.size(w, w === 390 ? 844 : 900);
    for (const id of LID) if (!ONLYCH.length || ONLYCH.includes(id)) await walk(A, w, id, 'leeg');
    await B.size(w, w === 390 ? 844 : 900);
    for (const id of ['kiezen', 'liedblad', 'set', 'opnemen', 'plannen', 'optreden', 'hoognodige']) if (!ONLYCH.length || ONLYCH.includes(id)) await walk(B, w, id, 'vol');
  }
  // The visual review (F23): the chapters whose screens changed, again in the dark theme.
  if (shots) for (const w of [390, 1440]) {
    for (const p of [A, B]) {
      await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
      await p.size(w, w === 390 ? 844 : 900);
    }
    for (const id of ['kiezen', 'liedblad', 'avond', 'account']) await walk(A, w, id, 'leegdark');
    for (const id of ['kiezen', 'liedblad']) await walk(B, w, id, 'voldark');
  }
} catch (e) { finish(e); process.exit(1) }
finish();
