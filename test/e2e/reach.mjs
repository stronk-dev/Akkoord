// Journey reachability (U46, UX "Tap budgets"): for each journey in
// reach-journeys.mjs, sign in as its persona, start where that person would
// start (`/`, and the journey's natural trigger such as a notice link), take
// the shortest real path through the UI and record per step what was tapped,
// whether the target was on screen without scrolling at 390×844 and
// 1440×900, and whether it sat behind a menu (Meer, a context menu, a
// details element, a dialog or the inspector). On arrival it records how the
// answer is presented: above the fold or not, horizontal scroll, the words on
// screen, and a screenshot of each width.
//
// The harness records; it judges only two things. A path that should exist
// broke (the goal is the answer itself, never a heading or a tab: K20). And
// the moment: every journey names when it happens (moment: hands-free while
// playing or singing, one-hand standing with an instrument, glance on stage or
// on the bus, desk at home with both hands), and a hands-free journey that
// needs a single tap or key press in that moment is a FAIL, whatever its tap
// budget. Steps marked pre: true happen before the moment (opening Podium
// before the first song) and do not count for it. A journey without a path
// today is listed as noPath with its reason, so the gap stays visible.
// Tap budgets live in the catalogue and in the report (notes, private).
// A journey may carry prep (run before each measurement, e.g. new chat) and
// start (a path other than `/`, e.g. /uitagenda for a visitor). A journey with gigDay: true is
// measured on the day of a gig, an hour before it starts (UX §4af): after the
// other journeys, one at a time, since the whole band sees that day.
// A FAIL means a path that should exist broke.
// A journey that has no path today is listed with the reason and not run.
//
// The fixture is the demo band (demo-band.mjs) plus personas, all fictional:
// Sanne (founder lid, leads), Jules (lid), Kees (a lid who just joined),
// Vera (invaller until a date, with a leerlijst), Ruben (a lid who went
// quiet seven weeks ago), Joris (aanhang), Femke
// (oud-lid only: a musician without a band), Anna (lid of Koperkapel and
// invaller in the demo band), Noor (lid and server admin), Finn (lid and
// plein moderator), Marit (bemiddelaar, in Bemiddelband), Bo (asked to join
// through Jules's invite, waits for a second lid), Olaf (server admin in
// no band: he left the demo band), Ruud (coach of the demo band and seven
// popschool bands, where Ilse is lid), and three people
// without an account: a visitor, an organiser with a request code and a
// pupil with a Lesbrief link.
//
// Output: reach.json (and PNGs) in REACH_OUT, else E2E_SHOTS (the remote
// runner returns that folder with REMOTE_SHOTS=1), else bin/e2e/reach.
// REACH_ONLY=id,id runs a selection; REACH_EXPLORE=1 also dumps what each
// persona can tap on each page (explore.json), for writing paths.
// usage: node test/e2e/reach.mjs <baseURL> <newDemoband> <bin> <db> <newKoperkapel> <newBemiddelband>
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { browserSend, page as newPage, check, finish, sleep, errors, listeners } from './cdp.mjs';
import { MAKE_WAV, uploadRound } from './listenshots.mjs';
import { seedDemo } from './demo-band.mjs';
import { JOURNEYS, countStep, overMoment, stageEffect, EXPLORE_PATHS, OWED_JOURNEYS } from './reach-journeys.mjs';

const [BASE, NEW_DEMO, BIN, DB, NEW_KOPER, NEW_MED] = process.argv.slice(2);
const OUT = process.env.REACH_OUT || process.env.E2E_SHOTS || 'bin/e2e/reach';
const SHOTS = process.env.REACH_CAPTURE !== '0' && !!(process.env.REACH_OUT || process.env.E2E_SHOTS);
const shard = process.env.REACH_SHARD || 'reach';
let peakMiB = 0, sampling = false;
// Sample only this browser, test process and server. RSS includes shared mappings.
async function measure() {
  if (sampling || process.platform !== 'linux') return;
  sampling = true;
  try {
    const { processInfo } = await browserSend('SystemInfo.getProcessInfo');
    let kb = 0;
    for (const id of new Set([process.pid, +process.env.REACH_SERVER, ...processInfo.map(p => p.id)])) {
      if (!id) continue;
      try { kb += Number(/^VmRSS:\s+(\d+)/m.exec(readFileSync(`/proc/${id}/status`, 'utf8'))?.[1] || 0) }
      catch { /* a renderer may already have exited */ }
    }
    peakMiB = Math.max(peakMiB, Math.ceil(kb / 1024));
  } finally { sampling = false }
}
const sampler = setInterval(() => measure().catch(() => {}), 500);
const ONLY = (process.env.REACH_ONLY || '').split(',').filter(Boolean);
const EXPLORE = process.env.REACH_EXPLORE === '1';
const LENIENT = !!process.env.REACH_LENIENT;
mkdirSync(OUT, { recursive: true });
const VPS = [[390, 844], [1440, 900]];

const cli = (...a) => execFileSync(BIN, a, { encoding: 'utf8' }).trim();
const admin = (...a) => cli('admin', ...a, '-data', DB);
const sql = q => execFileSync('sqlite3', ['-cmd', '.timeout 5000', DB, q], { encoding: 'utf8' }).trim();
const acct = name => sql(`SELECT account_id FROM members WHERE display_name='${name}' LIMIT 1`);
const memberId = (name, ws) => sql(`SELECT id FROM members WHERE display_name='${name}' AND workspace_id=${ws}`);
const direct = ws => cli('invite', '-direct', '-workspace-id', String(ws), '-base-url', BASE, '-data', DB);
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body === undefined ? 'undefined' : JSON.stringify(JSON.stringify(body))}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const must = async (p, method, path, body) => { const r = await call(p, method, path, body); if (r.status >= 300) throw Error(`fixture ${method} ${path}: ${r.status} ${JSON.stringify(r.j)}`); return r.j };
const day = n => { const d = new Date(); d.setDate(d.getDate() + n); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(x => String(x).padStart(2, '0')).join('-') };
const visible = p => p.send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(Document.prototype,'hidden',{get:()=>false});Object.defineProperty(Document.prototype,'visibilityState',{get:()=>'visible'});window.open=()=>null` }); // a link that opens outside (Luisteren) stays a no-op: no new tab steals the front

// ---------------------------------------------------------------------------
// In-page helpers: find a target, describe it, sample what is on screen.
// ---------------------------------------------------------------------------
const HELP = String.raw`
const CLICKABLE='a[href],button,summary,[role=tab],[role=menuitem],[role=button],[role=switch],[role=option],label,input,select,textarea,[data-nav],[tabindex]:not([tabindex="-1"])';
const shown=e=>{if(!e||!e.isConnected)return false;const r=e.getClientRects();if(!r.length)return false;const s=getComputedStyle(e);return s.visibility!=='hidden'&&s.display!=='none'&&+s.opacity!==0&&!e.closest('[hidden],[inert]')};
const txt=e=>[e.getAttribute('aria-label'),e.innerText||e.value,e.title,e.dataset?.tip].filter(Boolean).join(' ').replace(/\s+/g,' ').trim();
const inView=e=>{const r=e.getBoundingClientRect();if(r.bottom<=0||r.right<=0||r.top>=innerHeight||r.left>=innerWidth)return false;
  // also clipped by a scrolling ancestor?
  for(let a=e.parentElement;a&&a!==document.body;a=a.parentElement){const s=getComputedStyle(a);if(/(auto|scroll|hidden)/.test(s.overflow+s.overflowY+s.overflowX)){const q=a.getBoundingClientRect();if(r.top>=q.bottom-2||r.bottom<=q.top+2||r.left>=q.right-2||r.right<=q.left+2)return false}}
  const cx=Math.min(Math.max(r.left+r.width/2,0),innerWidth-1),cy=Math.min(Math.max(r.top+Math.min(r.height/2,12),0),innerHeight-1);const t=document.elementFromPoint(cx,cy);return !!t&&(t===e||e.contains(t)||t.contains(e)||!!t.closest('.pop,[role=menu],dialog')===!!e.closest('.pop,[role=menu],dialog'))};
const where=e=>e.closest('.pop,[role=menu]')?'menu':e.closest('details')?'details':e.closest('dialog')?'dialog':e.closest('#insp')?'panel':e.closest('nav.rail')?'nav':e.closest('header.top')?'top':'page';
const find=spec=>{
  if(typeof spec==='string'){const all=[...document.querySelectorAll(spec)].filter(shown);return all.find(inView)||all[0]||null}
  const root=spec.in?[...document.querySelectorAll(spec.in)].filter(shown):[document];
  const re=spec.t?new RegExp(spec.t,spec.f??'i'):null;
  let all=root.flatMap(r=>[...r.querySelectorAll(spec.sel||CLICKABLE)]).filter(shown);
  if(re)all=all.filter(e=>re.test(txt(e).replace(/\s+/g,' ')));
  if(spec.not)all=all.filter(e=>!e.closest(spec.not));
  // the innermost match: a label inside a button counts as the button
  all=all.filter(e=>!all.some(o=>o!==e&&e.contains(o)));
  if(spec.last)all.reverse();
  return all.find(inView)||all[0]||null};
const sample=()=>{const out=[];const w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);let n,len=0;
  while((n=w.nextNode())&&len<1800){const s=n.textContent.replace(/\s+/g,' ').trim();if(!s)continue;const e=n.parentElement;if(!e||!shown(e)||e.closest('nav.rail,script,style,#toast'))continue;
    const r=document.createRange();r.selectNodeContents(n);const q=r.getBoundingClientRect();if(q.bottom<=0||q.top>=innerHeight||q.right<=0||q.left>=innerWidth||!q.width)continue;out.push(s);len+=s.length+1}
  return out.join(' ')};
const hscroll=()=>{const v=document.querySelector('.view.active');return document.scrollingElement.scrollWidth>innerWidth+1||!!(v&&v.scrollWidth>v.clientWidth+2)};
const desc=e=>({tag:e.tagName.toLowerCase(),text:txt(e).replace(/\s+/g,' ').trim().slice(0,70),id:e.id||undefined,href:e.getAttribute('href')||undefined,
  data:Object.entries(e.dataset||{}).slice(0,3).map(([k,v])=>k+'='+String(v).slice(0,24)).join(' ')||undefined,inView:inView(e),where:where(e),
  r:(r=>[Math.round(r.left),Math.round(r.top),Math.round(r.width),Math.round(r.height)])(e.getBoundingClientRect())});
`;
const inPage = (p, body) => p.ev(HELP + body);

// Navigation that does not wait on the app for pages outside it (/p/, /lesbrief/, /podiumplan/).
async function open(p, path) {
  await p.send('Page.bringToFront');
  await p.ev('window.__leaving=true');
  await p.send('Page.navigate', { url: BASE + path });
  // Wait for the new document, including a same-URL reload. The old
  // document can still report ready after Page.navigate returns.
  const end = Date.now() + 8000;
  while (Date.now() < end) {
    if (await p.ev(`return !window.__leaving && location.origin===${JSON.stringify(BASE)} && document.readyState==='complete' &&
      (document.body.dataset.ready==='1'||!document.querySelector('nav.rail'))`).catch(() => false)) return;
    await sleep(35);
  }
  throw Error('navigation timed out: ' + path);
}
// Wait until the page stops changing for a moment (after a tap).
const settle = p => p.ev(`const end=Date.now()+4000;
  do { const n=document.body.innerHTML.length;await new Promise(r=>setTimeout(r,55));
    if(document.body.innerHTML.length===n&&document.readyState==='complete')return true;
  } while(Date.now()<end)`).catch(() => false);

// ---------------------------------------------------------------------------
// Steps. Each counts its interactions; typing counts as one.
//   nav(name)        the rail item, or Meer → the item on a phone
//   tap(spec)        a click; spec is CSS or {t: regex, in: css, sel: css}
//   ctx(spec)        a context menu (long press / right click)
//   paste(spec, text) dispatches a clipboard event, one interaction
//   replace(spec, text) one text edit on a named lyric
//   undo(spec)        the editor shortcut, verified against the source
//   type(spec, text) one field, one interaction ({enter: true}: the field's
//                    Enter is part of typing it, as on a phone keyboard's Ga)
//   hover(spec)      the mouse over it (desk only; no tap, counts 0)
//   stroke(spec)     a stylus line across it (pointerType pen): one interaction, the
//                    stroke itself (drawing on the sheet, P55)
// Options on any step: vp: 390|1440 (only at that width), why: a label,
// pre: true (done before the moment begins; counted in taps, not in the
// moment's taps: opening Podium before the first song).
// press: { op: 'press', key, input: 'pedal', until, max }: a key press on Podium
// as a page-turn pedal sends it (PageDown by default), repeated until the page
// condition `until` holds (at most max presses). A pedal press is the foot, not
// a hand: it counts in taps but never against a hands-free moment. A key
// without input: 'pedal' counts like a tap.
// ---------------------------------------------------------------------------
// How long a step's target and a journey's goal may take to appear. A full
// run shares the host with 15 other lanes: a busy page renders late, and a
// person waits for it. Only absence counts against a journey, never time.
const STEP_WAIT = 8000, GOAL_WAIT = 10000;
async function locate(p, spec, ms = 4000) {
  // The tour first looks for each step on its own screen (tour.ts plan, #appTour[data-looking]); on a busy runner
  // that alone can pass the wait. While it is still looking, the person sees "Even kijken…": wait for it, up to 30 s more.
  let end = Date.now() + ms, grace = Date.now() + ms + 30000, d = null;
  while (Date.now() < end) {
    d = await inPage(p, `const e=find(${JSON.stringify(spec)});return e?desc(e):(document.querySelector('#appTour[data-looking]')?'looking':null)`).catch(() => null);
    if (d && d !== 'looking') return d;
    if (d === 'looking' && Date.now() + 1000 > end && end < grace) end = Math.min(grace, Date.now() + 1000);
    await sleep(55);
  }
  return null;
}
async function act(p, spec, how, value) {
  if (spec.trusted) {
    // Clipboard writes need a real user gesture. Measure the same scroll
    // and hit target as the ordinary tap, then dispatch a pointer click.
    const {x,y,scrolled}=await inPage(p,`
      const e=find(${JSON.stringify(spec)}),scrolled=!inView(e);
      if(scrolled)e.scrollIntoView({block:'center',behavior:'instant'});
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      const r=e.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
      if(!e.contains(document.elementFromPoint(x,y)))throw Error('copy button is covered');
      return {x,y,scrolled}`);
    for(const type of ['mousePressed','mouseReleased'])await p.send('Input.dispatchMouseEvent',{type,x,y,button:'left',clickCount:1});
    return {scrolled};
  }
  if (spec.sectionHead) {
    // Aim at the rendered title. A folded part may put it several
    // display lines above its position in the saved text.
    const { x, y, scrolled } = await inPage(p, `
      const e=find(${JSON.stringify(spec)}), before=e.scrollTop;
      const title=()=>[...document.querySelectorAll('#srcHl .h-s')].find(el=>el.textContent==='['+${JSON.stringify(spec.sectionHead)}+']');
      const settle=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      await settle();
      if(!title())throw Error('section missing');
      const rect=e.getBoundingClientRect();
      e.scrollTop+=title().getBoundingClientRect().top-rect.top-50;
      await settle();
      const r=title().getBoundingClientRect(), x=r.left+r.width/2, y=r.top+r.height/2;
      if(document.elementFromPoint(x,y)!==e) throw Error('editor header is covered');
      return {x,y,scrolled:before!==e.scrollTop}`);
    for(const type of ['mousePressed','mouseReleased'])
      await p.send('Input.dispatchMouseEvent',{ type, x, y, button:'left', clickCount:1 });
    if(!await p.until(`return !!document.querySelector('#secBar:not([hidden]) .sb-nm')`,1000)){
      const state=await p.ev(`const t=document.getElementById('src');return [t.scrollTop,t.selectionStart,t.selectionEnd,t.readOnly,document.getElementById('vSongs').className,document.getElementById('secBar')?.hidden,document.activeElement?.id]`);
      throw Error('no section editor at '+JSON.stringify([x,y,state]));
    }
    return { scrolled };
  }
  return inPage(p, `let e=find(${JSON.stringify(spec)});if(!e)throw Error('target disappeared');let scrolled=false;
    // A person scrolls, then taps: let the scroll settle so it cannot close a menu the tap opens.
    if(!inView(e)){e.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});scrolled=true;await new Promise(r=>setTimeout(r,100))}
    // A menu closes on any later scroll. Under load a timer can finish
    // before Chrome has dispatched the scroll at the next paint, so every
    // scrolled tap waits for that paint (a menu opener as much as ctx).
    if(scrolled) await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    // A live refresh can replace the scrolled element before the tap: a
    // person waits for the list to come back and taps the same row.
    if(!e.isConnected){const end=Date.now()+4000;while(!(e=find(${JSON.stringify(spec)}))&&Date.now()<end)await new Promise(r=>setTimeout(r,55));
      if(e&&!inView(e)){e.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))}}
    if(!e)throw Error('target disappeared after scrolling');
    // Synthetic keydown does not perform native implicit form submission.
    ${how === 'type' || how === 'enter' ? `e.focus();e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));${how === 'enter' ? `await new Promise(r=>setTimeout(r,120));const submit=e.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));if(submit && e.form?.id==='gFind')e.form.requestSubmit();` : ''}`
    : how === 'replace' ? `const {from,to}=${JSON.stringify(value)},before=e.value,at=before.indexOf(from);
      if(at<0)throw Error('original text missing');
      e.focus();e.setSelectionRange(at,at+from.length);
      if(!document.execCommand('insertText',false,to)||e.value!==before.slice(0,at)+to+before.slice(at+from.length))throw Error('text replacement failed');`
    : how === 'undo' ? `const before=e.value;e.focus();
      e.dispatchEvent(new KeyboardEvent('keydown',{key:'z',ctrlKey:true,bubbles:true,cancelable:true}));
      if(e.value===before)throw Error('undo made no change');`
    : how === 'paste' ? `e.focus();const data=new DataTransfer();data.setData('text/plain',${JSON.stringify(value)});
      e.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:data}));`
    : how === 'ctx' ? `const r=e.getBoundingClientRect();e.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+r.width/2,clientY:r.top+r.height/2}));`
    : `e.click();`}
    return {scrolled}`);
}
// A pedal is an input even when the player's hands stay free. Read the
// settled sheet on each side of the press, retaining no chart text.
const stagePlace = p => p.until(`
  if (stage.hidden || stage.classList.contains('moving')) return;
  const rows = [...stage.querySelectorAll('.ak-b[data-seq] > :is(.ak-ly,.ak-cl,.ak-tb,.ak-lb)')].filter(e=>e.textContent.trim());
  const end = rows.at(-1), r = end?.getBoundingClientRect(), box = stage.getBoundingClientRect();
  const lastVisible = !!(r?.height && r.width && !end.closest('[hidden]') &&
    r.top>=Math.max(0,box.top)-1 && r.bottom<=Math.min(innerHeight,box.bottom)+1 &&
    r.left>=Math.max(0,box.left)-1 && r.right<=Math.min(innerWidth,box.right)+1);
  return {slot:parseInt(stageQ.textContent)||0, chunk:stage.dataset.cur,
    page:stage.querySelector(':scope > [data-page]:not([hidden])')?.dataset.page,
    section:stage.querySelector('.ak-now')?.dataset.seq, lastSection:end?.parentElement.dataset.seq, lastVisible};
`,3000);

async function stageEvidence(p, kind, out) {
  const turns = out.steps.flatMap(r=>r.turns || []);
  const evidence = out.stage = {
    setup:out.steps.filter(s=>s.pre).reduce((n,s)=>n+s.taps,0),
    pedal:turns.length, hand:out.momentTaps, inputFree:!turns.length && !out.momentTaps,
  };
  if (kind==='turn') {
    const final = turns.at(-1);
    evidence.finalLine = final?.from.lastVisible && final.from.section!==undefined && final.from.section===final.from.lastSection;
    if (!evidence.finalLine || final.from.slot!==1 || final.to.slot!==2)
      throw Error('did not show the final line in the last section before the next song: '+JSON.stringify(final));
  } else if (kind==='lead') {
    evidence.sharedTurns = turns.filter(t=>t.effect==='chunk').length;
    evidence.songChanges = turns.filter(t=>t.effect==='slot').length;
    if (!evidence.sharedTurns && !evidence.songChanges) throw Error('pedal did not move the shared chart');
  } else if (kind==='playback') {
    // A pending play request lights the same button. Require the band's
    // recorded audio to have advanced, not a pending request or a click.
    const running = `const audio=document.querySelector('#plAudio');
      if(!audio||audio.paused||audio.seeking||audio.readyState<2||!audio.currentSrc.includes('/recordings/'))return;`;
    const start = await p.until(running+'return {seconds:audio.currentTime}');
    if (!start) throw Error('the ready band recording did not start');
    const end = await p.until(running+'return audio.currentTime>'+ (start.seconds+0.15) +'&&audio.currentTime');
    if (!end) throw Error('the band recording did not advance');
    evidence.audioSeconds = [start.seconds,end];
  } else if (kind==='setdoor') {
    // E34: the first song's recording plays to its end; the next song comes up
    // and, after the wait, its own recording starts with the count-in. The
    // page counts every pointer and key in between: zero.
    await p.ev(`window.__doorInputs=0;for(const t of ['pointerdown','keydown'])addEventListener(t,()=>window.__doorInputs++,true)`);
    await p.ev(`window.__doorFirst=document.querySelector('#plAudio')`);
    // The take is the demo night's chapter: skip to its last two seconds (a
    // seek of the element, no input) so the end comes without a long wait.
    // Nu speelt's clock reads chapter time "m:ss / m:ss".
    await p.until(`const a=document.querySelector('#plAudio'),parts=(document.getElementById('dkTime')?.textContent||'').split(' / ');
      if(!a||a.paused||parts.length!==2)return;const [t,L]=parts.map(x=>x.split(':').reduce((n,v)=>n*60+parseFloat(v),0));
      if(!(L>0))return;if(L-t>3)a.currentTime+=L-t-2;return true`, 8000);
    const next = await p.until(`return stageQ.textContent.startsWith('2/')&&stageQ.textContent`, 30000);
    if (!next) throw Error('the set did not move on when the recording ended');
    const counted = await p.until(`const a=document.querySelector('#plAudio');return !!a&&a.paused&&dkPlay.dataset.on==='true'&&a!==window.__doorFirst`, 14000);
    const running = `const a=document.querySelector('#plAudio');return !!a&&!a.paused&&a.currentTime>0.15&&a.currentSrc.includes('/recordings/')&&a!==window.__doorFirst&&stageQ.textContent.startsWith('2/')&&a.currentTime`;
    const started = await p.until(running, 6000);
    evidence.next = next; evidence.countIn = !!counted; evidence.nextAudioSeconds = started;
    evidence.betweenSongs = await p.ev('return window.__doorInputs');
    if (!started) throw Error('the next song\'s recording did not start with it');
    if (evidence.betweenSongs) throw Error('input between songs: '+evidence.betweenSongs);
  } else if (kind==='clock') {
    // This samples the opening of the existing estimated section clock.
    // It cannot tell whether the band is playing at the estimated pace.
    const progress = `if(stageBar.hidden||stage.hidden||!stage.querySelector('.ak-now:not([hidden])'))return;
      const progress=parseFloat(stageBar.firstElementChild.style.width);`;
    const first = await p.ev(progress+'return progress');
    const next = await p.until(progress+'return progress>'+first+' && progress');
    if (!Number.isFinite(first) || !next) throw Error('no visible progress after starting Bladeren');
    evidence.clockPercent = [first,next];
  }
}

async function runStep(p, s, vp) {
  const rec = { step: s.op + (s.why ? ': ' + s.why : ''), target: null, inView: null, where: null, taps: 1, ok: false };
  if(s.op==='release-file'){
    const selected=await p.ev(`${MAKE_WAV}
      const i=document.querySelector('#releaseStart input[type=file]');if(!i)return false;
      const dt=new DataTransfer();dt.items.add(new File([b],${JSON.stringify(s.name)},{type:'audio/wav'}));
      i.files=dt.files;i.dispatchEvent(new Event('change',{bubbles:true}));return true`);
    rec.target=s.name;rec.where='file';rec.inView=true;
    rec.ok=selected&&!!await p.until(`return document.querySelector('#relDlg[open] [name=title]')?.value===${JSON.stringify(s.title)}
      &&!!document.querySelector('#relSave:enabled')`,15000);
    if(!rec.ok)rec.error='file did not reach the release sheet with a clean title';
    return rec;
  }
  if (s.op === 'press') {
    const key = s.key || 'PageDown', max = s.max || 1;
    let n = 0, done = false;
    if (s.input==='pedal') rec.turns = [];
    // A state the person sees before turning (Samen leading: the band's chunks are on screen); a start that
    // the server answers late otherwise turns the leader's own screens instead.
    if (s.ready) rec.ready = !!await p.until(s.ready, STEP_WAIT).catch(() => false);
    while (n < max && !done) {
      const from = rec.turns && await stagePlace(p);
      await inPage(p, `document.getElementById('stage').dispatchEvent(new KeyboardEvent('keydown',{key:${JSON.stringify(key)},code:${JSON.stringify(key)},bubbles:true,cancelable:true}))`);
      n++; await settle(p);
      if (rec.turns) {
        const to = await stagePlace(p);
        if (!from || !to) throw Error('stage did not settle during pedal turn '+n);
        rec.turns.push({from,to,effect:stageEffect(from,to)});
      }
      done = !s.until || !!await inPage(p, s.until).catch(() => false);
    }
    Object.assign(rec, { target: (s.input === 'pedal' ? 'pedal ' : 'key ') + key, where: s.input || 'key', taps: n, ok: done, input: s.input });
    if (!done) rec.error = `still not there after ${n} press(es): ${s.until}`;
    return rec;
  }
  if (s.op === 'nav') {
    const rail = await inPage(p, `const a=document.querySelector('nav.rail [data-nav=${s.name}]');return a&&a.offsetWidth&&shown(a)?desc(a):null`);
    if (rail) {
      Object.assign(rec, { target: rail.text, inView: rail.inView, where: 'nav' });
      await inPage(p, `document.querySelector('nav.rail [data-nav=${s.name}]').click()`);
      rec.ok = true;
    } else {
      const label = await inPage(p, `const a=document.querySelector('nav.rail [data-nav=${s.name}]');return a&&!a.hidden?[...a.childNodes].filter(n=>n.nodeType===3).map(n=>n.textContent).join('').trim():null`);
      const more = await inPage(p, `const b=document.getElementById('railMore');return b&&shown(b)?desc(b):null`);
      if (!label || !more) { rec.error = `no ${s.name} in the navigation`; return rec }
      // A step before may have started a reload (a band switch does): the marker tells a sheet that went with the
      // old page from a sheet that never had the item, and only then is Meer opened again on the new page.
      await inPage(p, `window.__reachMeer=1;document.getElementById('railMore').click()`);
      const spec = { t: '(^|\\s)' + label + '(\\s|$)', in: '.pop', sel: '[role=menuitem],button' };
      let item = await locate(p, spec, STEP_WAIT);
      if (!item && !await inPage(p, `return !!window.__reachMeer`).catch(() => true)) {
        await p.until(`return document.body.dataset.ready==='1'&&!!document.getElementById('railMore')`, STEP_WAIT);
        await inPage(p, `window.__reachMeer=1;document.getElementById('railMore').click()`);
        item = await locate(p, spec, STEP_WAIT);
      }
      if (!item) {
        // The bar's slots follow the band (bar3, the tier): right after a band switch the item can move from Meer
        // into the bar while the sheet is open. A person then taps it in the bar.
        await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }).catch(() => {});
        await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }).catch(() => {});
        const moved = await inPage(p, `const a=document.querySelector('nav.rail [data-nav=${s.name}]');return a&&a.offsetWidth&&shown(a)?desc(a):null`);
        if (!moved) {
          rec.error = `${label} not in Meer`;
          // What the person saw: the sheet's items, the bar and the page's state (traced in Q32).
          rec.seen = await inPage(p, `return {pop:[...document.querySelectorAll('.pop')].map(x=>(shown(x)?'shown ':'hidden ')+txt(x).slice(0,160)),bar:[...document.querySelectorAll('nav.rail [data-nav]')].map(a=>a.dataset.nav+(a.hidden?':hidden':a.offsetWidth?':bar':':more')),ready:document.body.dataset.ready,tier:document.body.dataset.tier,path:location.pathname}`).catch(e => String(e));
          return rec;
        }
        await inPage(p, `document.querySelector('nav.rail [data-nav=${s.name}]').click()`);
        Object.assign(rec, { target: moved.text, inView: moved.inView, where: 'nav', taps: 2, ok: true, movedToBar: true });
        await settle(p);
        return rec;
      }
      await act(p, spec, 'click');
      Object.assign(rec, { target: 'Meer → ' + label, inView: more.inView && item.inView, where: 'menu', taps: 2, ok: true });
    }
    await settle(p);
    return rec;
  }
  if (s.op === 'selword') {
    // Select one word of the rendered sheet as a person does: a double click on it (G25 B5).
    const where = () => p.until(`const frames=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      const w=document.createTreeWalker(document.querySelector(${JSON.stringify(s.in || '#pages')}),NodeFilter.SHOW_TEXT);
      for(let n=w.nextNode();n;n=w.nextNode()){const a=(' '+n.data.replace(/\u00a0/g,' ')+' ').indexOf(' '+${JSON.stringify(s.word)}+' ');if(a<0||!n.parentElement.closest('.ak-page .ak-ly'))continue;
        const rg=document.createRange();rg.setStart(n,a);rg.setEnd(n,a+${s.word.length});
        let r=rg.getBoundingClientRect();if(r.top<0||r.bottom>innerHeight){n.parentElement.scrollIntoView({block:'center'});await frames();r=rg.getBoundingClientRect()}
        return {x:r.left+r.width/2,y:r.top+r.height/2,inView:r.top>=0&&r.bottom<=innerHeight}}`, s.wait ?? STEP_WAIT).catch(() => null);
    let pt = await where();
    if (!pt) { rec.error = 'word not on the sheet: ' + s.word; return rec }
    // A redraw that lands right after the double click (the song's remarks or a live update on a busy
    // server) drops the selection and its bar; a person selects the word again (at most twice more).
    for (let n = 0; n < 3; n++) {
      for (const [type, clickCount] of [['mouseMoved', 0], ['mousePressed', 1], ['mouseReleased', 1], ['mousePressed', 2], ['mouseReleased', 2]])
        await p.send('Input.dispatchMouseEvent', { type, x: pt.x, y: pt.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount });
      if (await p.until(`const b=document.getElementById('rmSel');return !!b&&!b.hidden&&!!getSelection().toString().trim()`, 1500).catch(() => false)) break;
      if (n < 2) { console.log(`selword: ${s.word}: no selection bar after try ${n + 1}`); pt = (await where()) || pt }
    }
    Object.assign(rec, { target: 'word ' + s.word, inView: pt.inView, where: 'page', taps: 1, ok: true });
    await settle(p);
    return rec;
  }
  const d = await locate(p, s.spec, s.wait ?? STEP_WAIT);
  // A step for a state that may already have passed (Samen still to start, or already leading).
  if (!d && s.ifShown) { Object.assign(rec, { taps: 0, ok: true, skipped: 'not shown' }); return rec }
  if (!d) {
    rec.error = 'not found: ' + JSON.stringify(s.spec);
    rec.seen = await inPage(p, `return [...document.querySelectorAll(CLICKABLE)].filter(e=>shown(e)&&inView(e)&&!e.closest('header.top,nav.rail')).slice(0,60).map(e=>txt(e).slice(0,40)).filter(Boolean)`).catch(() => []);
    // A selector that matches only hidden elements says so.
    if (typeof s.spec === 'string') rec.seen.unshift(await inPage(p, `const a=[...document.querySelectorAll(${JSON.stringify(s.spec)})];return a.length+' hidden match(es)'+(a[0]?' in '+(a[0].closest('[hidden]')?.id||a[0].closest('[hidden]')?.className||a[0].closest('[inert]')?.id||'?'):'')`).catch(() => '?'));
    rec.url = await p.ev('return location.pathname+location.search').catch(() => '');
    return rec;
  }
  Object.assign(rec, { target: d.text || d.id || d.tag, inView: d.inView, where: s.opener ? 'menu' : d.where });
  if (s.opt && await inPage(p, `const e=find(${JSON.stringify(s.spec)});return e.getAttribute('aria-pressed')==='true'||e.getAttribute('aria-selected')==='true'||e.hasAttribute('aria-current')||e.classList.contains('on')||e.classList.contains('sel')`)) {
    Object.assign(rec, { taps: 0, ok: true, skipped: 'already selected' });
    return rec;
  }
  if (s.op === 'pick') {
    await inPage(p, `const e=find(${JSON.stringify(s.spec)});e.value=${JSON.stringify(s.value)};e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}))`);
    Object.assign(rec, { taps: 2, ok: true, where: 'select' });
    await settle(p);
    return rec;
  }
  if (s.op === 'stroke') {
    const d = await locate(p, s.spec, s.wait ?? STEP_WAIT);
    if (!d) { rec.error = 'not found: ' + JSON.stringify(s.spec); return rec }
    // A person puts the pen on the line they see: wait until the sheet has
    // stopped re-rendering and nothing covers the point, then measure.
    const pt = await inPage(p, `const frames=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      const end=Date.now()+6000;let last='',hit=null;
      while(Date.now()<end){
        const e=find(${JSON.stringify(s.spec)});
        if(e){if(!inView(e))e.scrollIntoView({block:'center'});await frames();
          const r=e.getBoundingClientRect(),x=r.left+Math.min(12,r.width/4),y=r.top+r.height/2,at=document.elementFromPoint(x,y);
          const key=[Math.round(x),Math.round(y),document.querySelectorAll('#pages .ak-page').length,e.closest('.ak-page')?.innerHTML.length].join();
          hit={x,y,on:at?.closest?.('.ak-page')===e.closest('.ak-page')&&!at.closest('button,a,input,textarea,select,[contenteditable]'),at:at?(at.tagName+'.'+at.className).slice(0,60):''};
          if(hit.on&&key===last)return hit;
          last=key;
        }
        await new Promise(r=>setTimeout(r,150));
      }
      return hit`);
    if (!pt?.on) { rec.error = 'pen point not on the sheet line: ' + JSON.stringify(pt); return rec }
    const pen = (type, x, y, down) => p.send('Input.dispatchMouseEvent', { type, x, y, pointerType: 'pen', clickCount: 1, button: down || type === 'mouseReleased' ? 'left' : 'none', buttons: down ? 1 : 0, force: down ? 0.5 : 0 });
    await pen('mouseMoved', pt.x, pt.y, false);
    await pen('mousePressed', pt.x, pt.y, true);
    for (let i = 1; i <= 6; i++) await pen('mouseMoved', pt.x + i * 12, pt.y + (i % 2 ? 2 : -2), true);
    await pen('mouseReleased', pt.x + 72, pt.y, false);
    // Evidence for a stroke that leaves no ink: where the pen landed and the
    // sheet's state after the lift (no retry: the goal still decides).
    rec.pen = await inPage(p, `return {at:${JSON.stringify(pt.at)},pages:document.querySelectorAll('#pages .ak-page').length,svg:document.querySelectorAll('#pages svg.ak-ink').length,paths:document.querySelectorAll('#pages svg.ak-ink path').length,live:document.querySelectorAll('#pages canvas.ak-ink-live').length,ctx:!!document.querySelector('.ctx,.ak-armed'),prefs:localStorage.getItem('akkoord.ink')}`).catch(() => null);
    Object.assign(rec, { target: 'pen stroke on ' + (d.text || d.tag), inView: d.inView, where: 'page', input: 'pen', ok: true });
    await settle(p);
    return rec;
  }
  if (s.op === 'hover') {
    await inPage(p, `const e=find(${JSON.stringify(s.spec)});const r=e.getBoundingClientRect();e.dispatchEvent(new PointerEvent('pointerover',{bubbles:true,pointerType:'mouse',clientX:r.left+r.width/2,clientY:r.top+r.height/2}))`);
    Object.assign(rec, { taps: 0, ok: true, where: 'hover' });
    await settle(p);
    return rec;
  }
  const nav = await navWatch(p), asked = nav.req;
  const r = await act(p, s.spec, s.op === 'type' ? (s.enter ? 'enter' : 'type') : ['paste','replace','undo','ctx'].includes(s.op) ? s.op : 'click', s.text);
  rec.scrolled = !!r?.scrolled;
  rec.ok = true;
  await settle(p);
  // The tap asked for a fresh page (a band switch does, bands.ts switchTo): a person waits for it to come
  // in before the next tap. On a busy runner it can take longer than settle's look at the old page.
  if (nav.req > asked) {
    const end = Date.now() + 20000;
    while (nav.loaded < nav.req && Date.now() < end) await sleep(100);
    await p.until(`return document.readyState==='complete'&&document.body.dataset.ready==='1'`, STEP_WAIT).catch(() => {});
    await settle(p);
  }
  return rec;
}

// Navigations the page itself asks for (location.assign, a reload), per tab: requested and loaded.
const navs = new Map();
async function navWatch(p) {
  let w = navs.get(p.sessionId);
  if (w) return w;
  w = { main: null, req: 0, loaded: 0 };
  navs.set(p.sessionId, w);
  listeners.add(m => {
    if (m.sessionId !== p.sessionId) return;
    if (m.method === 'Page.frameRequestedNavigation' && w.main && m.params.frameId === w.main && m.params.disposition === 'currentTab') w.req++;
    else if (m.method === 'Page.frameNavigated' && !m.params.frame.parentId) w.main = m.params.frame.id;
    else if (m.method === 'Page.loadEventFired') w.loaded = w.req;
  });
  w.main = (await p.send('Page.getFrameTree').catch(() => null))?.frameTree.frame.id ?? null;
  return w;
}

// The shortest of the journey's paths (steps, then any alts) from `from`.
async function best(p, j, vp, from, tag) {
  const paths = tag.startsWith('start') ? [j.steps, ...(j.alts || [])] : [j.trigger?.steps || []];
  let win = null;
  for (const [i, steps] of paths.entries()) {
    const r = await arrive(p, j, vp, from, tag + (i ? '-alt' + i : ''), steps);
    if (paths.length > 1) r.path = i;
    if (!win || (r.ok && (!win.ok || r.taps < win.taps || (r.taps === win.taps && win.hidden && !r.hidden)))) win = r;
  }
  if (paths.length > 1) win.tried = paths.length;
  return win;
}

// Reproduce a fast first tap while secondary data is still on its way.
// The home path holds the real response until the marked step. Direct
// entries exercise the normal request order at the same two widths.
async function holdResponse(p, path) {
  await p.ev(`const original=window.fetch;
    let resume, matched=0;
    const gate=new Promise(resolve=>{resume=resolve});
    window.fetch=async (input,init)=>{
      const hold=new URL(input.url||input,location.href).pathname===${JSON.stringify(path)}&&(init?.method||'GET')==='GET';
      if(hold)matched++;
      const response=await original(input,init);
      if(hold)await gate;
      return response;
    };
    window.releaseReachResponse=()=>{
      window.fetch=original;
      delete window.releaseReachResponse;
      resume();
      return matched;
    }`);
}

async function arrive(p, j, vp, from, tag, all) {
  // A start that is used up by the journey (an invite link: A2 FT-5) is minted fresh for each arrival.
  if (typeof from === 'function') from = await from();
  let pending = tag.startsWith('start') && j.holdResponse;
  const out = { from:from.startsWith('/geheim/')?'/geheim/…':from, steps: [], taps: 0, momentTaps: 0, ok: false };
  try {
    await p.size(vp[0], vp[1]);
    if (j.darkTheme) await p.send('Emulation.setEmulatedMedia', { features:[{name:'prefers-color-scheme', value:'dark'}] });
    // Independent start and trigger paths reuse one browser. A tab picked
    // by the previous task must not change this task's starting position.
    // sectiontabs.mjs exercises leaving and returning with that state intact.
    await p.ev(`if (location.origin === ${JSON.stringify(BASE)}) {
      for (const key of Object.keys(localStorage)) if (key.startsWith('akkoord.tabs.')) localStorage.removeItem(key);
    }`);
    if (j.prep) await j.prep(p);
    await open(p, from);
    if(j.afterOpen)await j.afterOpen(p);
    if(pending) await holdResponse(p, pending);
    const steps = all.filter(s => !s.vp || s.vp === vp[0]);
    for (const s of steps) {
      const r = await runStep(p, s, vp);
      out.steps.push(r);
      if (!r.ok) { out.error = `step ${out.steps.length}: ${r.error}`; if (r.seen) out.seen = r.seen; break }
      countStep(out, s, r);
      if (pending && s.releaseResponse) {
        if (!await p.ev('return window.releaseReachResponse()')) throw Error('missing delayed request: '+pending);
        pending = null;
      }
    }
    if (!out.error && pending) throw Error('missing release step for '+pending);
    if (!out.error) {
      const g = await locate(p, j.goal, GOAL_WAIT);
      if (!g) {
        out.error = 'goal not found: ' + JSON.stringify(j.goal);
        out.seen = await inPage(p, `return [...document.querySelectorAll(CLICKABLE)].filter(e=>shown(e)&&inView(e)&&!e.closest('header.top,nav.rail')).slice(0,60).map(e=>txt(e).slice(0,40)).filter(Boolean)`).catch(() => []);
        out.popGone = await inPage(p, `return window.__popGone||[]`).catch(() => null);
      } else {
        out.ok = true;
        out.goal = g;
        out.taps += (j.act ? 1 : 0);
        out.momentTaps += (j.act ? 1 : 0);
        if (j.stageCheck) await stageEvidence(p, j.stageCheck, out);
      }
    }
    out.url = from.startsWith('/geheim/') ? '/geheim/…' : await p.ev('return location.pathname+location.search');
    const pres = await inPage(p, `return {h:hscroll(),text:sample(),title:document.title,h1:(document.querySelector('.view.active h1,.view.active h2,main h1,h1')?.textContent||'').trim().slice(0,80),inViewTaps:[...document.querySelectorAll(CLICKABLE)].filter(e=>shown(e)&&inView(e)).length}`).catch(() => ({}));
    out.hscroll = pres.h; out.title = pres.title; out.heading = pres.h1; out.onScreen = pres.text; out.words = (pres.text || '').split(/\s+/).filter(Boolean).length; out.tappable = pres.inViewTaps;
    out.hidden = out.steps.some(s => ['menu', 'details', 'select'].includes(s.where) && s.taps);
    out.scrolled = out.steps.some(s => s.scrolled || s.inView === false) || (out.goal && !out.goal.inView);
    out.overMoment = overMoment(j, out);
    if (SHOTS || !out.ok || (j.hands === 'none' && out.overMoment)) {
      const r = await p.send('Page.captureScreenshot', { format: 'jpeg', quality: 55 });
      out.shot = `${j.id}-${tag}-${vp[0]}.jpg`;
      writeFileSync(`${OUT}/${out.shot}`, Buffer.from(r.data, 'base64'));
    }
  } catch (e) {
    out.ok = false;
    out.error = 'exception: ' + e.message;
    out.shot = `${j.id}-${tag}-${vp[0]}-error.png`;
    await p.shot(`${OUT}/${out.shot}`).catch(() => { delete out.shot });
  } finally {
    if (pending) await p.ev(`window.releaseReachResponse?.()`).catch(()=>{});
    if (j.cleanup) await j.cleanup(p);
    if (j.darkTheme) await p.send('Emulation.setEmulatedMedia', { features:[] });
  }
  return out;
}

// ---------------------------------------------------------------------------
// The fixture.
// ---------------------------------------------------------------------------
const people = {};
// Closing a tab leaves a context's service worker and renderer processes
// alive. Keep only the synthetic cookies and storage in this test process.
const snapshots = new Map();
async function snapshot(name, p) {
  const { cookies } = await browserSend('Storage.getCookies', { browserContextId: p.ctx });
  const local = await p.ev(`return location.origin===${JSON.stringify(BASE)} ? {...localStorage} : {}`);
  snapshots.set(name, { cookies, local });
}
async function park(...names) {
  for (const n of names) if (people[n]) {
    const p = people[n];
    await snapshot(n, p);
    await browserSend('Target.disposeBrowserContext', { browserContextId: p.ctx });
    delete people[n];
  }
}
// Evidence for a menu that went away before its goal was read (Q32): the event that was being handled
// (scroll, blur, resize, pointerdown, popstate, a mutation) and the call site, per removed menu.
const POP_TRACE = `(()=>{const rm=Element.prototype.remove;Element.prototype.remove=function(){
  if(this.classList&&this.classList.contains('ctx')){const l=window.__popGone||(window.__popGone=[]);
    l.push({ev:window.event?window.event.type+(window.event.target&&window.event.target.id?'#'+window.event.target.id:window.event.target===document?':document':''):'none',
      at:Math.round(performance.now()),stack:(new Error().stack||'').split('\\n').slice(2,7).map(x=>x.trim().slice(0,90))});if(l.length>8)l.shift()}
  return rm.apply(this,arguments)}})()`;
async function tracePops(p) { await p.send('Page.addScriptToEvaluateOnNewDocument', { source: POP_TRACE }).catch(() => {}) }
async function restore(name) {
  const p = await newPage(BASE);
  await tracePops(p);
  const { cookies, local } = snapshots.get(name);
  if (cookies.length) await browserSend('Storage.setCookies', { browserContextId: p.ctx, cookies });
  await open(p, '/healthz');
  await p.ev(`for(const [k,v] of Object.entries(${JSON.stringify(local)}))localStorage.setItem(k,v)`);
  return p;
}
async function resume(name) {
  if (!people[name]) people[name] = await restore(name);
}
// These accounts seed the state the journeys start from. Use the same
// join endpoint without booting the entire app for every fixture member.
// The actual sign-up journeys below still start from the invitation UI.
async function joinFixture(p, link, name) {
  await open(p, '/healthz');
  const token = new URL(link, BASE).pathname.replace(/^\/i\//, '');
  await must(p, 'POST', '/api/join', { token, name, age16: true });
}
async function person(name, link, opts = {}) {
  const p = await newPage(BASE);
  await tracePops(p);
  await visible(p);
  await p.size(1440, 900);
  if (link) await joinFixture(p, link, name);
  people[name] = p;
  return p;
}
async function fixture() {
  admin('set', '-pow-bits', '8');
  const S = await newPage(BASE); await visible(S); await S.size(1440, 900);
  const demo = await seedDemo(S, BASE, NEW_DEMO, BIN, DB, { keep: true });
  for (const [n, p] of Object.entries(demo.pages)) { people[n] = p; await visible(p) }
  people.Sanne = S;
  await park('Noor', 'Finn', 'Jules');
  console.log(`${shard}: demo ready`);
  const ws = 1;
  // People who join the demo band through a direct link (lid), then get their tier.
  for (const n of ['Vera', 'Joris', 'Kees', 'Femke', 'Ruben']) {
    await person(n, direct(ws));
    await park(n);
  }
  const A = await person('Anna', NEW_KOPER); // founder lid of Koperkapel (2)
  // A second lid (no account): a band's only lid is not asked Kom je? (E95), and Anna answers in both bands.
  sql(`INSERT INTO members(workspace_id, display_name, tier) SELECT id, 'Kobus', 'lid' FROM workspaces WHERE slug = 'koperkapel'`);
  // The personal agenda must open a specific rehearsal across the band boundary.
  const koperAsk = await must(A, 'POST', '/api/planner/events', { day:day(1), part:'avond', kind:'repetitie', state:'voorstel', start:'19:30', place:'Koperzaal' });
  await joinFixture(A, direct(ws), 'Anna');           // and joins the demo band
  await park('Anna');
  const M = await person('Marit', NEW_MED);   // Bemiddelband (3)
  sql(`UPDATE accounts SET probation_off=unixepoch()`); // every account created so far is an established fixture member
  sql(`UPDATE workspaces SET created_at=created_at-30*86400`);
  await must(M, 'PUT', '/api/me/muzikantkaart', { on: true, name: 'Marit', instruments: ['bas'], region: 'utrecht' });
  const id = n => memberId(n, ws);
  await must(S, 'PUT', `/api/members/${id('Vera')}/tier`, { tier: 'invaller' });
  await must(S, 'PUT', `/api/members/${id('Vera')}/invaller`, { until: day(12), after: 'aanhang' });
  await must(S, 'PUT', `/api/members/${id('Anna')}/tier`, { tier: 'invaller' });
  // A plain invaller is asked up to her last day (S93, G26 Q4): Anna deps for the demo band this season.
  await must(S, 'PUT', `/api/members/${id('Anna')}/invaller`, { until: day(60), after: 'aanhang' });
  await must(S, 'PUT', `/api/members/${id('Joris')}/tier`, { tier: 'aanhang' });
  // Vera's leerlijst: two songs of the gig's set.
  for (const k of ['zomerregen', 'nachtbus']) await must(S, 'POST', '/api/leerlijsten', { member: +id('Vera'), song: demo.ids[k] });
  await resume('Vera');
  await call(people.Vera, 'PUT', '/api/planner/roles', { roles: ['drums'] });
  await must(people.Vera, 'PATCH', '/api/me', { instrument: 'bass' });
  await must(people.Vera, 'PUT', '/api/me/muzikantkaart', { on: true, name: 'Vera', instruments: ['drums'], region: 'utrecht' });
  // A dep: on the invallerlijst for drums (E94's dep-vrij marks free days under it).
  await must(people.Vera, 'PUT', '/api/me/invaller', { instruments: ['drums'], region: 'utrecht' });
  const standIn = await must(people.Vera, 'GET', '/api/me');
  if (standIn.instrument !== 'bass') throw Error('Stand-in must have bass as band instrument: ' + standIn.instrument);
  await park('Vera');
  await resume('Jules');
  await resume('Noor');
  // The leden's instruments: the automatic line-up (K47 step 2) names a part per lid.
  for (const [n, r] of [['Sanne', 'gitaar'], ['Jules', 'drums'], ['Noor', 'zang']]) if (people[n]) await call(people[n], 'PUT', '/api/planner/roles', { roles: [r] });
  // Jules drums and keeps the band's chart (sections, kanttekeningen, Aanvullen, a chord on stage): he reads
  // Akkoorden. Automatisch would give him Vorm (W78), a reading view without on-sheet editing; Finn covers that.
  if (people.Jules) { const cur = (await call(people.Jules, 'GET', '/api/me/settings')).j; await call(people.Jules, 'PUT', '/api/me/settings', { rev: cur?.rev ?? 0, settings: { ...(cur?.settings ?? {}), sheetReading: 'chords' } }) }
  await park('Jules', 'Noor');
  await resume('Femke');
  // Femke: a Muzikantkaart, then she leaves; the demo band was her only band.
  await call(people.Femke, 'PUT', '/api/me/muzikantkaart', { on: true, name: 'Femke', instruments: ['gitaar'], region: 'utrecht', genres: ['folk'] });
  // On the invallerlijst too (before she leaves: her page reloads when the departure is done).
  await call(people.Femke, 'PUT', '/api/me/invaller', { instruments: ['gitaar'], region: 'utrecht' });
  // Her last private round goes through the actual departure. No direct insert into the personal library.
  const solo = await uploadRound(people.Femke, 'Solo thuis');
  check(!!solo.id, 'fixture: Femke completes her private recording');
  // E93: an own kanttekening on a band song before she goes; it stays hers under Ik (dep-notes).
  const fsong = await must(people.Femke, 'GET', `/api/songs/${demo.ids.zomerregen}`);
  await must(people.Femke, 'POST', `/api/margin/${demo.ids.zomerregen}`, { rev_id: fsong.rev, from: 0, to: 0, text: 'rustig inzetten' });
  const dep = await must(people.Femke, 'POST', '/api/departures', {});
  await must(S, 'POST', `/api/departures/${dep.id}/finish`, { afscheid: true });
  // On the invallerlijst; Bemiddelband (Marit, her only band) asks for a guitarist: Vandaag's Te doen (U35, nob-asked).
  const kev = await call(M, 'POST', '/api/planner/events', { day: day(10), part: 'avond', kind: 'optreden', state: 'bevestigd', start: '20:30', place: 'De Kade', details: {soundcheck: '18:00'} });
  const kask = kev.j?.id ? await call(M, 'POST', `/api/planner/events/${kev.j.id}/invaller`, { instruments: ['gitaar'], region: 'utrecht', fee: 12550 }) : null;
  let fq = null; // her page may still be reloading after the departure
  for (let i = 0; i < 10 && !fq; i++) { try { fq = await call(people.Femke, 'GET', '/api/invaller/vragen') } catch { await sleep(500) } }
  check(kask?.status === 201 && (fq.j ?? []).length > 0, 'fixture: Bemiddelband asks Femke (no band) to stand in', { ev: kev.status, ask: kask?.status, askj: kask?.j, vragen: fq?.status, n: fq?.j?.length });
  const card = (await must(people.Femke, 'GET', '/api/me/muzikantkaart')).card;
  await must(M, 'POST', '/api/contact', { card: card.id, text: 'Heb je zin om gitaar te spelen?' });
  // Reach runs without encoders. Seed a ready private video for the
  // editor route. livearchive and videostandalone exercise actual files.
  sql(`INSERT INTO media(owner_account,card_video,day,kind,state,name,ext,mime,size,received,duration,created_at,updated_at)
      SELECT account_id,1,'','video','ready','Avondlicht.mp4','mp4','video/mp4',200,200,12,1,1 FROM musician_cards WHERE id=${card.id};
    INSERT INTO card_recordings(kind,account_id,media_id,name,size,received,state,duration,ext,mime,derived,created_at,updated_at)
      SELECT 'video',owner_account,id,name,size,received,state,duration,ext,mime,1,1,1 FROM media WHERE id=last_insert_rowid()`);
  await park('Femke');
  console.log(`${shard}: stand-in ready`);
  // Last rehearsal's agenda: a note under Zomerregen · Refrein, carried to the next rehearsal with "Naar volgende repetitie" (U97b).
  await must(S, 'PUT', `/api/agenda/${demo.last}`, { rev: 0, items: [{ id: 'vk1', song: demo.ids.zomerregen, section: 'Refrein' }, { id: 'vk2', topic: 'Opener kiezen', done: true }] });
  await must(S, 'POST', `/api/agenda/${demo.last}/notes`, { item: 'vk1', song: demo.ids.zomerregen, section: 'Refrein', text: 'brug te snel' });
  await must(S, 'PUT', `/api/agenda/${demo.last}`, { rev: 1, items: [{ id: 'vk1', song: demo.ids.zomerregen, section: 'Refrein', moved: demo.rehearsal }, { id: 'vk2', topic: 'Opener kiezen', done: true }, { id: 'k19b', topic: 'Setlijst voor de kade' }] });
  // (K19: Setlijst voor de kade stays open, for Naar volgende repetitie.)
  await must(S, 'PUT', `/api/agenda/${demo.rehearsal}`, { rev: 0, items: [{ id: 'vk3', song: demo.ids.zomerregen, section: 'Refrein', from: demo.last }] });
  // Something new to answer: a proposed rehearsal nobody answered yet.
  const prop = await must(S, 'POST', '/api/planner/events', { day: day(4), part: 'avond', kind: 'repetitie', state: 'voorstel', start: '19:30', place: 'Studio aan de gracht', setlist: demo.set });
  // Sanne proposes a song with a link (Kiezen, K38): Vlinder on Suggestie, its proposal open for the others.
  const vlinder = await must(S, 'POST', '/api/threads', { kind: 'add', title: 'Vlinder', artist: 'De Rups', link: 'https://example.com/vlinder', text: 'Hoorde ik op de radio' });
  // Vera proposes a rehearsal of her own (an invaller may manage what she planned).
  const veraDay = day(7);
  await resume('Vera');
  const veraEv = await must(people.Vera, 'POST', '/api/planner/events', { day: veraDay, part: 'avond', kind: 'repetitie', state: 'voorstel', start: '20:00', place: 'Oefenhok' });
  sql(`INSERT INTO venue_pilot SELECT workspace_id FROM events WHERE id=${veraEv.id}`);
  // The visiting band sends a room code and shares a separate discussion
  // space. Keep the fixture names distinct from our own Algemeen channel.
  const selected = (...ids) => !ONLY.length || ids.some(id=>ONLY.includes(id));
  let roomCode, spaceChat, sharedPost;
  if (selected('ruimte-first')) {
    const room = await must(M, 'POST', '/api/rooms', { name:'De Studio', rent:32000 });
    roomCode = (await must(M, 'POST', `/api/rooms/${room.id}/code`)).code;
    if (!roomCode) throw Error('missing room code');
  }
  if (selected('buur-often','lid-space','lid-report-message')) {
    const space = await must(S, 'POST', '/api/spaces', {name:'Samen repeteren'});
    const link = await must(S, 'POST', `/api/spaces/${space.id}/invites`);
    await must(M, 'POST', `/api/space-invites/${link.token}`);
    spaceChat = (await must(M, 'GET', `/api/convs?space=${space.id}`))[0].id;
    await must(S, 'PUT', `/api/convs/${spaceChat}`, {title:'Gezamenlijke repetitie'});
    sharedPost = (await must(M, 'POST', `/api/convs/${spaceChat}/messages`, {text:'Kunnen jullie de mengtafel meenemen?'})).id;
  }
  // The band shares a rehearsal room (K17: an invaller books a slot in it).
  await must(S, 'POST', '/api/rooms', { name: 'De Kelder', rent: 25000 });
  // Unread chat for the start page's Te doen row: Sanne writes in Algemeen (again before each measurement, as reading clears it).
  const alg = ((await call(S, 'GET', '/api/convs?kind=channel')).j ?? []).find(c => c.title === 'Algemeen' || c.name === 'Algemeen')?.id;
  let said = 0;
  const unread = async () => {
    if (!alg) return;
    const sender = await restore('Sanne');
    try { await must(sender, 'POST', `/api/convs/${alg}/messages`, { text: `Wie neemt de versterker mee? (${++said})` }) }
    finally { await browserSend('Target.disposeBrowserContext', { browserContextId: sender.ctx }) }
  };
  // Repeat the incoming message for each width so opening a previous
  // notice never stands in for receiving a new one.
  const dmNotice = async () => {
    const sender = await restore('Sanne');
    try {
      const {conv} = await must(sender, 'POST', `/api/members/${id('Vera')}/gesprek`);
      await must(sender, 'POST', `/api/convs/${conv}/messages`, {text:'Kun je zaterdag meespelen?'});
    } finally { await browserSend('Target.disposeBrowserContext', { browserContextId: sender.ctx }) }
  };
  // A lid on stage with a song open on a phone: Sanne writes to Jules (P0-22).
  const stageNotice = async () => {
    const sender = await restore('Sanne');
    try {
      const {conv} = await must(sender, 'POST', `/api/members/${id('Jules')}/gesprek`);
      await must(sender, 'POST', `/api/convs/${conv}/messages`, {text:'Na dit nummer een korte pauze?'});
    } finally { await browserSend('Target.disposeBrowserContext', { browserContextId: sender.ctx }) }
  };
  // G25 B10 (J6): Sanne's remark at Zomerregen's Refrein names Jules; again for each width, so a
  // notice already opened never stands in for a new one.
  const remarkNotice = async () => {
    const sender = await restore('Sanne');
    try {
      const s = await must(sender, 'GET', `/api/songs/${demo.ids.zomerregen}`), rows = s.body.replace(/\r\n?/g, '\n').split('\n');
      const row = Math.max(rows.findIndex(l => l.trim() === '[Refrein]'), rows.findIndex(l => /^\[.+\]$/.test(l.trim())));
      await must(sender, 'POST', `/api/songs/${demo.ids.zomerregen}/comments`, { text: '@Jules hier samen inzetten, op de tel', anchor: { kind: 'section', rev: s.rev, row } });
    } finally { await browserSend('Target.disposeBrowserContext', { browserContextId: sender.ctx }) }
  };
  // Nothing heard yet of what the band shared (again before each measurement, as opening a recording marks it heard).
  const jules = acct('Jules');
  // These players joined after the demo's first rehearsal. Share fresh audio
  // with them now, using the same clock as an actual publication.
  const sharedNow = id => sql(`DELETE FROM recording_seen WHERE member_id IN (SELECT id FROM members WHERE account_id=${jules});
    UPDATE recordings SET shared_at=max(unixepoch(),coalesce(shared_at,0)+1) WHERE id=${id} AND workspace_id=${ws} AND visibility='band'`);
  const unheard = async () => { sharedNow(demo.recording) };
  const newTake = async () => { sharedNow(take) };
  // Noor runs the server; a regional plein owned by the band, Finn moderates it.
  admin('grant', '-account', acct('Noor'));
  // Olaf runs the server too but plays in no band on it (J61): he stops following the demo band, then the CLI makes him admin.
  await park('Vera');
  const olaf = await person('Olaf', direct(ws));
  const olafAcct = acct('Olaf');
  // A quiet same-origin page cannot reload on the tier change before the leave request is sent.
  await open(olaf, '/healthz');
  await must(S, 'PUT', `/api/members/${id('Olaf')}/tier`, { tier: 'aanhang' });
  await must(olaf, 'POST', '/api/band/leave');
  console.log(`${shard}: checked departures`);
  check((await call(olaf, 'GET', '/api/me')).j?.tier === 'geen', 'fixture: Olaf is in no band');
  admin('grant', '-account', olafAcct);
  // W27 bem-zonder-band: Olaf also mediates for that journey only (R18 in tier geen).
  const olafMediates=async()=>sql(`UPDATE accounts SET mediator_at=unixepoch() WHERE id=${olafAcct}`);
  const olafMediatesOff=async()=>sql(`UPDATE accounts SET mediator_at=NULL WHERE id=${olafAcct}`);
  await park('Olaf');
  await resume('Noor');
  await resume('Finn');
  const pl = await must(people.Noor, 'POST', '/api/admin/pleinen', { title: 'Utrecht', kind: 'onderwerp', moderator: +id('Finn') });
  const topic = await must(people.Noor, 'POST', `/api/pleinen/${pl.id}/topics`, { title: 'Snaren voor de bas', text: 'Welke snaren klinken warm?', region: 'utrecht' });
  // Restore only Jules's read mark before each width and route, since
  // opening the Café topic counts as read for this account everywhere.
  const cafe = (await must(people.Noor, 'GET', '/api/pleinen')).pleinen.find(p => p.kind === 'cafe');
  const cafePost = await must(people.Noor, 'POST', `/api/pleinen/${cafe.id}/topics`, { title: 'Samen naar een jamsessie?', text: 'Wie gaat er mee deze week?' });
  const cafeUnread = () => { sql(`DELETE FROM account_reads WHERE account_id=${jules} AND conversation_id=${cafePost.id}`) };
  // A daily visitor has already joined this plein. The general conversation
  // is in Alle gesprekken as well as under Scene → Pleinen.
  await resume('Jules');
  await must(people.Jules, 'POST', `/api/pleinen/${pl.id}/join`, { on: true });
  await must(people.Finn, 'POST', `/api/convs/${pl.conv}/messages`, { text: 'Wie heeft er zaterdag een PA te leen?' }); // something said in the plein (lid-plein)
  // A report about the plein waits for Finn, its moderator (mod-report, E63).
  const pleinSpam = await must(people.Jules, 'POST', `/api/convs/${pl.conv}/messages`, { text: 'Gratis volgers via mijn kanaal' });
  await must(people.Noor, 'POST', '/api/reports', { kind: 'message', id: pleinSpam.id, category: 'spam', note: 'Reclame in het plein' });
  // What waits for Noor (the operator's moments): a founder's band request and a member's report.
  sql(`INSERT INTO band_requests(status_hash,name,band_name,region,instruments_json,note,age16_at,created_at,expires_at) VALUES(randomblob(16),'Robin','','utrecht','["basgitaar"]','Ik speel bas en zoek een groep in de buurt.',unixepoch(),unixepoch(),unixepoch()+14*86400)`);
  // The report wakes the server's check, which puts both in Noor's bell (opsnotices.go).
  sql(`INSERT INTO band_requests(status_hash, name, band_name, note, created_at, expires_at) VALUES (randomblob(16), 'Lotte', 'De Nieuwe', 'Ik speel bas en wil een band beginnen.', unixepoch(), unixepoch()+14*86400)`);
  await park('Finn');
  await must(people.Jules, 'POST', '/api/reports', { kind: 'member', id: +id('Kees'), category: 'spam', note: 'Reclame in Algemeen' });
  // Marit mediates (the admin's switch in Beheer → Mensen).
  sql(`UPDATE accounts SET mediator_at=unixepoch() WHERE id=${acct('Marit')}`);
  // The public band page, with its gigs (the poster's QR answers "when do they play next?").
  await call(S, 'PUT', '/api/band/page', { public: { on: true, bio: true, takes: true, gigs: true } });
  // What a running band has, so each goal can be the answer itself rather than a heading (K20):
  // Jules's own werklijst, a bass amp Noor lends out, what the band needs per rehearsal,
  // a gig fee in the Pot shared with Vera, a YouTube link on Zomerregen, another band in the bandgids.
  await must(people.Jules, 'POST', '/api/practice/work', { song: demo.ids.zomerregen, section: 'Refrein', note: 'Baslijn in het refrein' });
  await must(people.Noor, 'POST', '/api/gear', { action: 'add', item: 0, base: 0, loan: 0, name: 'Basversterker', band: false });
  await park('Noor', 'Finn');
  const needs = (await call(S, 'GET', '/api/needs/profile')).j;
  await must(S, 'PUT', '/api/needs/profile', { suggested: true, rev: needs?.rev ?? 0 });
  await must(S, 'POST', '/api/pot/entries', { kind: 'inkomst', day: day(-9), description: 'Gage De Binnentuin', holder: +id('Sanne'), event: 0, category: 'gage', amount: 40000, split: 'equal',
    shares: ['Sanne', 'Jules', 'Noor', 'Finn', 'Vera'].map(n => ({ member: +id(n) })) });
  // Invalwerk (E92): Vera played a gig of the demo band last week with an invaller fee (K49); not paid yet.
  const depGig = await must(S, 'POST', '/api/planner/events', { day: day(-6), part: 'avond', kind: 'optreden', state: 'bevestigd', start: '21:00', place: 'Café De Hoek' });
  sql(`INSERT INTO event_invaller_fees(event_id, member_id, fee) VALUES (${depGig.id}, ${id('Vera')}, 12500)`);
  const costYear=day(-9).slice(0,4);
  await must(S,'POST',`/api/wbw/events/${demo.live}/expenses`,{description:'Huur microfoon',payer:+id('Sanne'),amount:2800,pot:true});
  // The link sits on Lantaarn: Zomerregen keeps its reference take as Meespelen's source (K77, lid-repeat-section).
  // The drummer needs the line after another player's staff without
  // expanding that part. Keep this song separate from the demo takes.
  const afterStaff = await must(S, 'POST', '/api/songs', {body:[
    'Title: Waterpoort','','[Couplet]','Bas:','G|-----|','D|-----|','A|-3---|','E|-----|','| D . G STOP |','De boot vaart uit',
    'Drums:','HH|x-x-x-x-|','SD|--o---o-|','BD|o---o---|'
  ].join('\n')});
  demo.ids.waterpoort=afterStaff.id;
  const noLabels=await must(S,'POST','/api/songs',{body:[
    'Title: Onverdeeld','','[Riff]','G|-----|','D|-----|','A|-3---|','E|-----|','','[Brug]','HH|x-x-x-|','SD|--o---|','BD|o---o-|'].join('\n')});
  demo.ids.onverdeeld=noLabels.id;
  const revise=await must(S,'POST','/api/songs',{body:[
    'Title: Heen en terug','','[Vers]','G','De boot vaart uit','Bas:','G|-----|','D|-----|','A|-3---|','E|-----|'].join('\n')});
  demo.ids.heenenterug=revise.id;
  // The same member switches instruments between songs. Keep these out
  // of the demo set and away from the hidden-part reading fixture.
  for (const [title,label,instrument] of [['Bastonen','Bas','bas'],['Blazerstraat','Altsax','altsax'],['Zes snaren','Gitaar','gitaar']]) {
    const score=await must(S,'POST','/api/songs',{body:[
      'Title: '+title,'','[Vers]','G','Aan het water','D','In de avond','Am','Langs de kade','',
      '[Riff]','Bas:','G|-3-----|','D|-------|','A|-------|','E|-------|'].join('\n')});
    demo.ids[title.toLowerCase().replaceAll(' ','')]=score.id;
    const path='/api/songroles/'+score.id, lineup=await must(S,'GET',path);
    await must(S,'PUT',path,{key:'',base:lineup.base,part:{label,instrument,cue:'',players:[{id:+id('Jules')}],state:'assigned'}});
  }
  const rolesPath='/api/songroles/'+afterStaff.id;
  const currentRoles=await must(S,'GET',rolesPath);
  // Replace the usual drum lineup for this song. Adding a second drum
  // part would leave both musicians assigned to the original one.
  const drums = currentRoles.parts.find(p => p.instrument === 'drums');
  await must(S,'PUT',rolesPath,{key:drums.key,base:currentRoles.base,part:{label:'Drums',instrument:'drums',cue:'',players:[{id:+id('Jules')}],state:'assigned'}});
  // W35 (G25 B8, leader Q3 "Blad + Podium, eigen rol, tot klaar"): Havenlicht's take from Thursday is
  // aligned with the sheet; Sanne said "stop op de 1" at 0:02.5 for the drums (Jules's part) and
  // "tweede stem erbij" at 0:05.5 for the singers. On Podium Jules reads the drums one at the line
  // sung then, not the singers'.
  const haven = await must(S, 'POST', '/api/songs', { body: ['Title: Havenlicht', '', '[Couplet]', 'G         C', 'De haven slaapt', 'D         G', 'het licht gaat aan'].join('\n') });
  demo.ids.havenlicht = haven.id;
  const havenRoles = await must(S, 'GET', '/api/songroles/' + haven.id);
  // As on Waterpoort: take over the usual drum part, so Jules has one Drums part, not two.
  const havenDrums = havenRoles.parts.find(p => p.instrument === 'drums');
  await must(S, 'PUT', '/api/songroles/' + haven.id, { key: havenDrums?.key ?? '', base: havenRoles.base, part: { label: 'Drums', instrument: 'drums', cue: '', players: [{ id: +id('Jules') }], state: 'assigned' } });
  const havenTake = +sql(`INSERT INTO recordings(workspace_id,song_id,kind,day,size,state,duration,visibility,shared_at)
    SELECT workspace_id,id,'home','${day(-2)}',10,'published',60,'band',unixepoch() FROM songs WHERE id=${haven.id} RETURNING id`);
  const havenAlign = (await must(S, 'GET', `/api/songs/${haven.id}/alignments`)).items.find(a => a.source === 't' + havenTake);
  await must(S, 'PUT', `/api/songs/${haven.id}/alignments`, { source: havenAlign.source, rev: havenAlign.rev, song_rev: havenAlign.song_rev, signature: havenAlign.signature, blocks: [{ seq: 0, start: 0, lines: [2, 5] }] });
  const podiumDrums = (await must(S, 'POST', `/api/songs/${haven.id}/comments`, { text: 'stop op de 1', role: 'Drums', anchor: { kind: 'take', rec: havenTake, at: 2.5 } })).id;
  const podiumZang = (await must(S, 'POST', `/api/songs/${haven.id}/comments`, { text: 'tweede stem erbij', role: 'Zang', anchor: { kind: 'take', rec: havenTake, at: 5.5 } })).id;
  const zr = (await call(S, 'GET', `/api/songs/${demo.ids.lantaarn}`)).j;
  if (zr?.body) await must(S, 'PUT', `/api/songs/${demo.ids.lantaarn}`, { body: zr.body.replace(/^(Duration: .*)$/m, '$1\nLink: https://www.youtube.com/watch?v=AkkoordDemo'), base: zr.rev, kind: 'text', label: '' });
  await call(M, 'PUT', '/api/directory/profile', { listed: true, city: 'Utrecht', style: 'Folk', about: '' });
  const supportCall = await must(M, 'POST', '/api/prikbord', { kind:'support', as:'band', region:'utrecht', title:'Een avond delen', text:'Wie opent met een korte set?' });
  // Another band's recurring jam. Keep the demo band's own jam single so its host can still set up a series.
  const regularJam = await must(M, 'POST', '/api/planner/events', { day: day(11), part: 'avond', kind: 'optreden', state: 'bevestigd', start: '20:00' });
  // Openbaar too (P0-40): its own public page with Ik wil meespelen, the link a musician gets in WhatsApp.
  await must(M, 'PUT', `/api/scene/events/${regularJam.id}`, { level: 'beginners', visibility: 'hub', kind: 'jam', region: 'utrecht', instruments: {gitaar: 3, bas: 2, drums: 2, zang: 3}, rev: regularJam.rev, scene_rev: 0, monthly_count: 2, public: true });
  // Same jam, different visibility for the host and a fan.
  await must(M, 'PUT', `/api/scene/events/${demo.jam}/rsvp`, { category: 'meespelen', instrument: 'gitaar', show_name: true, rules: true });
  // The Werf gig is public: on the poster page and on the uitagenda.
  // W32: the gig's draaiboek has an address and doors, as a regelaar fills it in (aanhang-waar-wanneer).
  sql(`UPDATE events SET details='{"doors":"20:00","address":"Werfkade 4, Utrecht"}' WHERE id=${demo.gig}`);
  await call(S, 'PUT', `/api/band/page/gigs/${demo.gig}`, { shared: true, public: true });
  await call(S, 'PUT', `/api/scene/events/${demo.gig}`, { visibility: 'public', kind: 'gig', region: 'utrecht', blurb: 'Live aan de kade. Twee sets met eigen werk en een paar traditionele liedjes.' });
  // The announcement journeys open this confirmed, private gig by id in
  // Agenda → Komend. The plein's Delen may only list the already public Werf
  // gig. Keep this one later so other journeys still see the same next gig.
  const announcedGig = await must(S, 'POST', '/api/planner/events', { day: day(40), part: 'avond', kind: 'optreden', state: 'bevestigd', start: '21:00', place: 'Het Paviljoen' });
  const slug = (await call(S, 'GET', '/api/band/page')).j?.page?.public?.slug || '';
  // E98: the press kit, with the parts a venue looks for first (zaal-perskit, leider-perskit).
  await must(S, 'PUT', '/api/band/presskit', { on: true, bio: true, photos: true, tracks: true, live: true, plot: true, contact: true, contact_text: 'Boekingen: Sanne, boek@demoband.example' });
  // A post for everyone, also without an account (U47): under Berichten on the public page.
  await call(S, 'POST', '/api/band/posts', { body: 'Zaterdag spelen we in de Kade. Kom langs!', audience: 'public', as_band: true });
  // The engineer has the gig's own plan through the brief, without a login.
  await must(S, 'PUT', `/api/stageplot?event=${announcedGig.id}`, {rev:0,body:{items:[{k:'drums',x:50,y:20}],inputs:[{ch:1,src:'Kick',who:'Jules',mic:'Beta 52'}]}});
  const engineerBrief = (await must(S,'POST',`/api/planner/events/${announcedGig.id}/briefs`,{plot:true})).path;
  // One link per outsider (E14): a later gig with the demo set and an open guitar part; a friend
  // found outside Akkoord gets the personal brief for it (inv-one-gig, leider-player-brief).
  const playerGig = await must(S, 'POST', '/api/planner/events', { day: day(60), part: 'avond', kind: 'optreden', state: 'bevestigd', start: '21:00', place: 'De Hoeve', setlist: demo.set });
  await must(S, 'PUT', `/api/planner/events/${playerGig.id}/lineup`, { slots: [{ role: 'zang', member: +memberId('Sanne', ws) }, { role: 'gitaar' }] });
  const playerBrief = (await must(S, 'POST', `/api/planner/events/${playerGig.id}/briefs`, { person: { name: 'Ruben', role: 'gitaar', fee: 5000 } })).path;
  // S87: Ruben got the link yesterday; today the band linked the set again (the gig's own copy, M18), so his page opens with
  // "Gewijzigd op …: set" on top (dep-set-gewijzigd). The triggers of migration 0264 stamp the change.
  sql(`UPDATE event_brief_links SET created_at=created_at-86400 WHERE event_id=${playerGig.id};
    UPDATE events SET setlist_id=NULL WHERE id=${playerGig.id}; UPDATE events SET setlist_id=${playerGig.setlist} WHERE id=${playerGig.id}`);
  // Before each run: Ruben has not said yes (his last answer was Toch niet), so Ik speel mee is the one tap.
  const playerUnsure = async () => { await fetch(BASE + playerBrief + '/antwoord', { method: 'POST', body: new URLSearchParams({ answer: 'nee' }), redirect: 'manual' }) };
  // A crew task at that gig with its link for a friend at the door (E15, O09 crew-link): the gig link
  // /optreden/{token} the leider puts in WhatsApp. crew-link measures up to Ik doe dit, never taps it.
  const crewBoard = await must(S, 'GET', `/api/crew?event=${playerGig.id}`);
  await must(S, 'POST', '/api/crew', { action: 'create', event: playerGig.id, rev: crewBoard.rev, role: 'door', brief: 'Kaartjes scannen bij de ingang vanaf 20:00.', contact: 'Sanne bij de bar' });
  const doorJob = (await must(S, 'GET', `/api/crew?event=${playerGig.id}`)).jobs.find(j => j.role === 'door');
  const crewLink = '/optreden/' + (await must(S, 'POST', '/api/crew', { action: 'invite', id: doorJob.id, rev: doorJob.rev })).token;
  // A Lesbrief from the setlist (the teacher's path, as lesbrief.mjs).
  let lesbrief = '';
  try {
    await S.go('/setlijsten/' + demo.set);
    await S.until(`return document.querySelector('[data-a=options]')`);
    await S.click('[data-a=options]');
    await S.until(`return document.querySelector('[data-a=lesbrief]')`);
    await S.click('[data-a=lesbrief]');
    await S.until(`return document.querySelector('#lbPanel [data-b=make]')`, 8000);
    await S.ev(`const t=document.querySelector('#lbPanel input[name=times]');t.value='Dinsdag 15:00-16:00';t.dispatchEvent(new Event('input',{bubbles:true}))`);
    // H21: the practice list for the next lesson, with the teacher's own take to play along when there is one.
    await S.ev(`const s=[...document.querySelectorAll('#lbPanel .lbtake select')].find(s=>s.querySelector('option[value=docent]'));if(s){s.value='docent';s.dispatchEvent(new Event('change',{bubbles:true}))}`);
    await S.click('#lbPanel [data-b=addtask]');
    await S.ev(`const s=document.querySelector('#lbPanel .lbtask [data-f=take]');if(s&&s.options.length>1){s.value=s.options[1].value}`);
    await S.click('#lbPanel [data-b=make]');
    lesbrief = new URL(await S.until(`return document.getElementById('lbUrl')?.value`, 8000)).pathname;
  } catch (e) { console.log('note: no Lesbrief link', e.message) }
  // Separate, already composed evenings, outside the regular rehearsal
  // window. The mediator's fresh request below stays untouched.
  const booking = expired => {
    const date = expired ? day(-350) : day(95);
    const event = +sql(`INSERT INTO events(workspace_id,day,part,kind,start,place,state,details)
      VALUES(${ws},'${date}','avond','optreden','22:15','${expired ? 'Bunnik' : 'Zaal De Ster'}','optie','{"set_start":"22:15"}') RETURNING id`);
    const request = +sql(`INSERT INTO evening_requests(status_hash,state,kind,day,start,end_time,place,town,name,phone,created_at,expires_at,proposal_at,card_rev,deleted_at,purged_at)
      VALUES(randomblob(32),'voorstel','feest','${date}','20:00','23:59','${expired ? '' : 'Zaal De Ster'}','Bunnik','','',1,2,1,1,${expired ? '3,3' : 'NULL,NULL'}) RETURNING id`);
    sql(`INSERT INTO evening_asks(request_id,workspace_id,asked_at,deadline,answer,role,event_id)
       VALUES(${request},${ws},1,2,'interesse','gekozen',${event});
      INSERT INTO evening_lines(request_id,workspace_id,party,label,set_start,set_end,fee)
       SELECT ${request},id,'band',name,'22:15','23:15',40000 FROM workspaces WHERE id=${ws}`);
    return event;
  };
  const mediatedGig = booking(false), expiredGig = booking(true);
  // S85 (bem-band-gevraagd): a mediator asked the band for another evening (store/mediation.go
  // AskBands): the open ask, and the notice NotifyAsked puts in each lid's bell, opening Vandaag.
  const askedDay = day(70);
  const askedRequest = +sql(`INSERT INTO evening_requests(status_hash,state,kind,day,start,end_time,town,region,name,phone,created_at,expires_at,called_at,mediator_name)
    VALUES(randomblob(32),'gebeld','cafe','${askedDay}','20:00','23:00','Bunnik','utrecht','','',1,2,1,'Marit') RETURNING id`);
  sql(`INSERT INTO evening_asks(request_id,workspace_id,asked_at,asked_by,deadline,fee_low,fee_high) VALUES(${askedRequest},${ws},unixepoch(),'Marit',unixepoch()+5*86400,30000,40000);
    INSERT INTO notices(member_id,kind,day,what,created_at) SELECT id,'bemiddeling','${askedDay}','ask:${askedRequest}',unixepoch()*1000 FROM members WHERE workspace_id=${ws} AND tier='lid' AND removed_at IS NULL`);
  // An organiser's request through /avond, with its private code.
  // One real, playable release outside the listener's band. Set follows
  // before each trip so following from the player remains repeatable.
  let listeningCard = 0, listeningRelease = 0;
  if (!ONLY.length || ONLY.some(id => ['lid-nu-live', 'lid-premiere', 'lid-luisteren', 'lid-tijdreactie', 'lid-aanraden', 'aan-luisteren-bus', 'aan-onderweg', 'nieuw-ontdekken'].includes(id))) {
    listeningCard = (await must(M, 'GET', '/api/me/muzikantkaart')).card.id;
    const upload = await M.ev(`${MAKE_WAV}
      const headers={'X-Akkoord':'1','Content-Type':'application/json'};
      const x=await (await fetch('/api/me/opnames',{method:'POST',headers,body:JSON.stringify({name:'De heuvel',size:b.length})})).json();
      await fetch('/api/me/opnames/'+x.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
      return x.id`);
    await must(M, 'POST', '/api/me/opnames/'+upload+'/complete', { duration:12 });
    listeningRelease = (await must(M, 'POST', '/api/me/releases', { recording:upload, title:'De heuvel', own_work:true, audience:'scene', replies:'on' })).id;
  }
  // The phone and desktop both enter the real video room. This suite
  // has no encoders. premiere.mjs covers playback with real media.
  let premiereFilm=0;
  if (!ONLY.length || ONLY.includes('lid-premiere-video')) {
    premiereFilm=Number(sql(`INSERT INTO media(owner_account,card_video,day,kind,state,name,ext,mime,size,received,duration,created_at,updated_at)
      SELECT account_id,1,'','video','ready','Duinen.mp4','mp4','video/mp4',200,200,90,1,1 FROM musician_cards WHERE id=${card.id};
    INSERT INTO card_recordings(kind,account_id,media_id,name,size,received,state,duration,ext,mime,derived,created_at,updated_at)
      SELECT 'video',owner_account,id,name,size,received,state,duration,ext,mime,1,1,1 FROM media WHERE id=last_insert_rowid();
    INSERT INTO releases(account_id,media_id,title,day,audience,own_work,created_at,updated_at,premiere,premiere_until)
      SELECT account_id,media_id,'Duinen',date('now'),'scene',1,1,1,1,2 FROM card_recordings WHERE id=last_insert_rowid() RETURNING id`));
  }
  const premiereVideo=()=>sql(`UPDATE releases SET created_at=unixepoch()*1000-1000,premiere_until=unixepoch()*1000+89000 WHERE id=${premiereFilm}`);
  // Set a fresh listening window per viewport in the isolated fixture.
  const premiere = () => sql(`UPDATE releases SET premiere=1, created_at=unixepoch()*1000-1000, premiere_until=unixepoch()*1000+11000 WHERE id=${listeningRelease}`);
  const listeningSave = on => p => must(p, 'PUT', '/api/releases/'+listeningRelease+'/save', { on });
  const listenFollow = on => p => must(p, 'PUT', '/api/muzikanten/'+listeningCard+'/follow', { on });
  await park('Marit');
  console.log(`${shard}: lesson link ready`);
  const O = await newPage(BASE); await visible(O); await O.size(1440, 900);
  let code = '';
  try {
    await open(O, '/avond');
    await O.until(`return !!document.getElementById('avForm')`, 8000);
    await O.ev(`const f=document.getElementById('avForm');f.elements.day.value=${JSON.stringify(day(40))};f.elements.place.value='Feestzaal De Linde';f.elements.town.value='Houten';
      f.elements.region.value='utrecht';f.elements.guests.value='120';f.querySelector('[name=present][value=stroom]').checked=true;f.elements.style.value='Folk';
      f.elements.budget.value='900';f.elements.name.value='Olga';f.elements.phone.value='06 1234 5678';document.getElementById('avAdult').checked=true;f.requestSubmit()`);
    code = await O.until(`return document.getElementById('avCode')?.textContent`, 15000) || '';
  } catch (e) { console.log('note: no evening request', e.message) }
  // W34: Olga also asked the band directly on its public page (Vraag het de band). The band answered, made
  // it a gig far ahead (outside every Komend and Straks window) and shared its agreement (org-aanvraag-tot-optreden).
  if (slug && (!ONLY.length || ONLY.includes('org-aanvraag-tot-optreden'))) try {
    await open(O, `/p/${slug}`);
    await O.ev(`const f=document.getElementById('askForm');f.name.value='Olga';f.contact.value='06 1234 5678';f.period.value='juni';f.body.value='Spelen jullie op ons zomerfeest?'`);
    await sleep(4300); // the form's token is at least 4 seconds old
    await O.ev(`window.__leaving=true;document.getElementById('askForm').submit()`);
    await O.until(`return !window.__leaving&&/^VRAAG-/.test(document.getElementById('avCode')?.textContent||'')`, 15000);
    const q = +sql(`SELECT max(id) FROM band_questions`);
    await must(S, 'POST', `/api/band/vragen/${q}/antwoord`, { answer: 'Graag! De afspraken staan hieronder.' });
    const qe = await must(S, 'POST', `/api/band/vragen/${q}/optreden`, { day: day(200), start: '21:00' });
    const qs = await must(S, 'POST', `/api/planner/events/${qe.id}/agreements`, { action: 'save', rev: 0, event_rev: qe.rev, terms: { label: 'Olga', set_start: '21:00', fee: 30000 } });
    await must(S, 'POST', `/api/planner/events/${qe.id}/agreements`, { action: 'share', rev: qs.card.rev, event_rev: qe.rev });
    sql(`UPDATE notices SET read_at=created_at WHERE kind='vraag'`);
  } catch (e) { console.log('note: no band question', e.message) }
  people.Olga = O;
  await park('Olga');
  console.log(`${shard}: evening request ready`);
  // The established members joined weeks ago; Kees, Vera and Mila are new (a newcomer's Vandaag, UX §4ad).
  // Their read marks stay where joining put them (unread chat and planner changes count from the join).
  const est = `SELECT id FROM members WHERE display_name NOT IN ('Kees','Vera')`;
  sql(`INSERT OR IGNORE INTO conversation_reads(member_id, conversation_id, seen_at) SELECT m.id, c.id, m.created_at*1000 FROM members m JOIN conversations c ON c.workspace_id=m.workspace_id WHERE m.id IN (${est})`);
  sql(`UPDATE members SET planner_seen_at=coalesce(planner_seen_at, created_at*1000), created_at=created_at-30*86400 WHERE id IN (${est})`);
  // Their accounts are as old (Voor jou's chores are quiet after two weeks, UX §4af).
  sql(`UPDATE accounts SET created_at=created_at-30*86400 WHERE id IN (SELECT account_id FROM members WHERE id IN (${est}))`);
  // Ruben, a lid who went quiet (DESIGN §10.2f): nothing answered or opened in seven weeks. Sanne has the one
  // Stil geworden notice the minute sweep gives (store/drift.go); the spell counts as told, so no other lid gets one.
  {
    const ruben = memberId('Ruben', ws), quiet = 'unixepoch()-49*86400';
    sql(`UPDATE members SET created_at=unixepoch()-90*86400, opened_at=${quiet} WHERE id=${ruben}; UPDATE messages SET created_at=(${quiet})*1000 WHERE author_id=${ruben};
      INSERT INTO notices(member_id, kind, day, what, created_at) SELECT s.id, 'stil', date(r.opened_at, 'unixepoch', 'localtime'), r.id || ':' || r.opened_at, unixepoch()*1000
        FROM members s, members r WHERE s.id=${memberId('Sanne', ws)} AND r.id=${ruben};
      UPDATE members SET drift_noticed_at=unixepoch() WHERE id=${ruben}`);
  }
  // Mila follows a fresh invite link on a phone: the invite lands on Vandaag, which welcomes her (U79).
  const L = await person('Mila');
  await L.size(390, 844);
  await L.join(direct(ws), 'Mila');
  const landing = await L.until(`return location.pathname.endsWith('/vandaag')&&document.querySelector('#vToday .tkop h2')?.textContent.startsWith('Welkom in')&&!!document.querySelector('#jdBegin')&&location.pathname`, 15000);
  check(!!landing, 'fixture: the invite link lands on Vandaag with Welkom and Begin hier', await L.ev(`return [location.pathname, document.querySelector('#vToday .tkop')?.textContent.trim().slice(0, 120)]`));
  sql(`UPDATE accounts SET probation_off=unixepoch() WHERE id=${acct('Mila')}`);
  for (const k of ['zomerregen', 'nachtbus']) await must(S, 'POST', '/api/leerlijsten', { member: +id('Mila'), song: demo.ids[k] });
  await park('Mila');
  const mila = memberId('Mila', ws);
  const unseen = async () => { sql(`DELETE FROM setlist_seen WHERE member_id=${mila}`) };
  // Bo asked to join as lid through Jules's link for several people (persona M2; a personal link would
  // admit him at once, DESIGN §6.1). Such a link needs approval: the join
  // gives Bo a check number and no session (store.Join) until a lid lets him in; until then his request
  // waits under Band → Leden → Wacht op jullie (leider-requests), and reopening Akkoord shows it (J36).
  let bandInvite = '';
  {
    const inv = await must(people.Jules, 'POST', '/api/invites', { tier: 'lid' });
    const B = await person('Bo');
    bandInvite = inv.path;
    await B.go(inv.path);
    await B.until(`return !!document.querySelector('#inbA .pri')`, 15000);
    await B.type('#inbName', 'Bo');
    await B.age16();
    await B.ev(`document.querySelector('#inbA .pri').click()`);
    const req = await people.Jules.until(`const r=await (await fetch('/api/requests')).json();return r.find(x=>x.name==='Bo')`, 15000);
    const bo = !!req && !!await B.until(`return !!localStorage.getItem('akkoord.pending')`, 8000);
    // A request lives at most 15 minutes; the run is longer, so the fixture keeps it open (server and browser alike).
    if (bo) { sql(`UPDATE join_requests SET expires_at = unixepoch() + 7200`); await B.ev(`const p=JSON.parse(localStorage.getItem('akkoord.pending'));p.expires=Math.floor(Date.now()/1000)+7200;localStorage.setItem('akkoord.pending',JSON.stringify(p))`) }
    check(bo, 'fixture: Bo asked to join and waits', { req: !!req, path: await B.ev('return location.pathname') });
  }
  await park('Bo');
  // A2 FT-5: the invite journeys start at the link as pasted, before the join. Each arrival (two widths,
  // a retry) uses up a personal link, so Jules makes a pool now; one group link takes every request.
  const invitePool = { personal: [], group: '' };
  try {
    for (let i = 1; i <= 12; i++) invitePool.personal.push((await must(people.Jules, 'POST', '/api/invites', { tier: 'lid', for: `Pien${i}` })).path);
    invitePool.group = (await must(people.Jules, 'POST', '/api/invites', { tier: 'lid' })).path;
  } catch (e) { console.log('note: no invite pool', e.message) }
  const freshPersonal = () => invitePool.personal.shift() || '/';
  // After a pre-join journey the visitor is signed out again and nothing it did stays in the band:
  // a waiting request is withdrawn, a newcomer from the pool leaves with the lids' notice about them.
  const unjoin = async p => {
    try { await p.ev(`const t=JSON.parse(localStorage.getItem('akkoord.pending')||'null')?.ticket;if(t)await fetch('/api/claim',{method:'POST',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({ticket:t,cancel:true})});localStorage.clear();sessionStorage.clear()`) } catch { /* another origin */ }
    await browserSend('Storage.clearCookies', { browserContextId: p.ctx });
    const ids = sql(`SELECT group_concat(id) FROM members WHERE display_name LIKE 'Pien%' AND removed_at IS NULL`);
    if (ids) sql(`DELETE FROM notices WHERE kind='aanvraag' AND what IN (${ids.split(',').map(i => `'m${i}'`).join(',')}); UPDATE members SET removed_at=unixepoch() WHERE id IN (${ids})`);
  };
  // A personal invite from Jules for Vera's friend Lotte (DESIGN §6.1, E16): single use, in at once.
  // The journey stops at Meedoen, so the link stays unused for both widths.
  let personalInvite = '';
  try { personalInvite = (await must(people.Jules, 'POST', '/api/invites', { tier: 'invaller', for: 'Lotte' })).path } catch (e) { console.log('note: no personal invite', e.message) }
  people.Bezoeker = await person('Bezoeker');
  // A musician invite from Jules (Ik → Uitnodigen, SC08): the signed-out newcomer's link.
  let musician = '';
  try { musician = (await must(people.Jules, 'POST', '/api/me/uitnodigingen', { note: 'voor Femke, gitaar' })).path } catch (e) { console.log('note: no musician invite', e.message) }
  // Femke is an established former band member. Day one starts with a
  // separate musician invitation, leaving the signed-out journey's link open.
  if (!ONLY.length || ONLY.includes('nob-day1')) {
    const welcome = await must(people.Jules, 'POST', '/api/me/uitnodigingen', { note: 'voor Puck' });
    await person('Puck', welcome.path);
    await park('Puck');
  }
  people.Leerling = await person('Leerling');
  await park('Bezoeker', 'Leerling', 'Jules');
  // Let live pushes settle.
  await sleep(500);
  // A published take of Zomerregen (the take page's own journeys, U90).
  const takeRec = ((await call(S, 'GET', '/api/recordings')).j ?? []).find(r => r.take && r.song === demo.ids.zomerregen);
  const take = takeRec?.id ?? 0;
  // W37 (A1 4C): a long remark typed under the take's lane, then the page left (a reload, a closed tab).
  const LONG_TAKE = 'Bij de tweede stem in het refrein gaan we samen omhoog, maar de bas blijft op de grondtoon hangen; donderdag eerst vanaf de brug langzaam.';
  const dropTakeDrafts = async p => { await p.ev(`for (const k of Object.keys(localStorage)) if (k.startsWith('akkoord.draft.') && k.includes('.take.')) localStorage.removeItem(k)`).catch(() => {}) };
  const longTake = async p => {
    await dropTakeDrafts(p);
    await open(p, `/opnames/${take}`);
    await p.until(`return !!document.querySelector('#rCf > form.rcbar textarea')`, 15000);
    await p.ev(`document.querySelector('#rCf > form.rcbar textarea').focus()`);
    await p.send('Input.insertText', { text: LONG_TAKE });
    await sleep(400);
  };
  // The song has a known attribution. Each route starts without a prior
  // release for this take, even when it runs twice at different widths.
  let previousRelease=0;
  const prepareRelease=async()=>{
    previousRelease=+sql(`SELECT coalesce(max(id),0) FROM releases`);
    sql(`UPDATE songs SET work='own' WHERE id=${demo.ids.zomerregen} AND workspace_id=${ws}`);
  };
  const draftRelease=async p=>{
    await prepareRelease();
    const d=await must(p,'POST','/api/band/releases/drafts',{source_kind:'take',source_id:take,
      fields:{title:'Zomerregen',song_id:demo.ids.zomerregen,work:'own',day:takeRec.day,kind:'live',release_at:Date.now()+86400000,
        audience:'aanhang',include_followers:true,source_name:takeRec.name}});
    if(!d?.id)throw Error('Missing band draft');
  };
  const clearRelease=async p=>{
    const ids=sql(`SELECT id FROM releases WHERE workspace_id=${ws} AND id>${previousRelease} AND state='live' AND song_id=${demo.ids.zomerregen}`);
    for(const n of ids.split('\n').filter(Boolean)) await must(p,'PUT','/api/band/releases/'+n,{state:'withdrawn'});
    sql(`DELETE FROM release_drafts WHERE workspace_id=${ws} AND source_id=${take} AND source_kind='take'`);
  };
  const restoreTitle=async p=>{await must(p,'PUT','/api/band/releases/'+secretID,{title:'Lantaarn'})};
  let secretPath='', secretID=0;
  if (!ONLY.length || ['leider-release-bewerken','lid-delen-insta','leider-geheime-link','vis-geheime-link','aan-luisteren-bus','vis-instagram','fan-volg-release'].some(id=>ONLY.includes(id))) {
    const second = (await must(S, 'GET', '/api/recordings')).find(r => r.take && r.song === demo.ids.lantaarn);
    const own=await must(S, 'POST', '/api/band/releases', { recording: second.id, audience: 'public', own_work: true, rights: true, title: 'Lantaarn' });
    secretID=own.id;
    if (!ONLY.length || ONLY.includes('vis-geheime-link')) secretPath=(await must(S,'POST','/api/band/releases/secret-links/'+secretID,{})).path;
  }
  // S84: Volgen per e-mail for the one journey that needs it (a relay that passed its test, the fans
  // use on); nothing is sent, and the server is back to having no mail afterwards.
  const mailFollowOn=async()=>sql(`INSERT OR REPLACE INTO server_settings(key,value) VALUES('mail_relay','{"host":"smtp.voorbeeld.nl","port":587,"mode":"starttls","from":"akkoord@voorbeeld.nl","test_ok":true,"fans":true}')`);
  const mailFollowOff=async()=>sql(`DELETE FROM server_settings WHERE key='mail_relay'`);
  // W27 lid-mail-meldingen: a relay whose notices use is on, so Wat komt waar has its e-mail column; nothing is sent.
  const mailNoticesOn=async()=>sql(`INSERT OR REPLACE INTO server_settings(key,value) VALUES('mail_relay','{"host":"smtp.voorbeeld.nl","port":587,"mode":"starttls","from":"akkoord@voorbeeld.nl","test_ok":true,"notices":true}')`);
  // K27: "that take from October": the month of the fixture's take, as a member would type it.
  const takeMonth = takeRec?.day ? ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'][+takeRec.day.slice(5, 7) - 1] : '';
  // K27: an idea without a song, Jules's own (a phone memo), for Jams en losse stukken.
  sql(`INSERT INTO recordings(workspace_id, uploaded_by, name, day, size, received, state, visibility, ext, mime, kind, origin, duration)
    VALUES (${ws}, ${id('Jules')}, 'Riffje', '${day(-1)}', 1000, 1000, 'draft', 'private', 'mp3', 'audio/mpeg', 'home', 'idee', 20)`);
  const idea = +sql(`SELECT id FROM recordings WHERE name='Riffje' AND workspace_id=${ws} LIMIT 1`) || 0;
  // J69: the last rehearsal's whole recording, Jules's own and not cut yet (an upload is private and a draft);
  // and one from two months ago, cut, with a piece that belongs to no song kept as a named jam.
  const whole = (name, dayPart, ev, state, chapters) => +sql(`INSERT INTO recordings(workspace_id, uploaded_by, name, day, part, event_id, size, received, state, visibility, ext, mime, kind, duration, chapters_json)
    VALUES (${ws}, ${id('Jules')}, '${name}', ${dayPart}, ${ev || 'NULL'}, 1000, 1000, '${state}', 'private', 'mp3', 'audio/mpeg', 'session', 5400, '${chapters}') RETURNING id`) || 0;
  const wholeNew = whole('Repetitie van Jules', `(SELECT day FROM events WHERE id=${demo.last}), (SELECT part FROM events WHERE id=${demo.last})`, demo.last, 'draft', '[]');
  // A past timing attempt remains visible on reopening this private recording.
  sql(`INSERT INTO jobs(workspace_id,recording_id,kind,chapter,spec_json,state,created_at,updated_at)
    VALUES (${ws},${wholeNew},'align','a','{}','done',1,1)`);
  const wholeOld = whole('Repetitie oktober', `'${day(-62)}', 'avond'`, 0, 'published', '[{"id":"a","title":"","song":' + demo.ids.zomerregen + ',"start":60,"end":300},{"id":"b","title":"Jam in E","start":400,"end":700}]');
  const jam = +sql(`INSERT INTO recordings(workspace_id, uploaded_by, name, day, part, size, received, state, visibility, ext, mime, kind, duration, chapters_json, source_id, source_chapter, source_rev)
    VALUES (${ws}, ${id('Jules')}, 'Jam in E', '${day(-62)}', 'avond', 1000, 1000, 'published', 'band', 'mp3', 'audio/mpeg', 'session', 300, '[{"id":"b","title":"Jam in E","start":0,"end":300}]', ${wholeOld}, 'b', 1) RETURNING id`) || 0;
  sql(`INSERT INTO publish_batches(workspace_id,source_id,uploader_id,created_at,updated_at)
    VALUES(${ws},${wholeOld},${id('Jules')},unixepoch()*1000,unixepoch()*1000)`);
  sql(`UPDATE recordings SET batch_id=(SELECT id FROM publish_batches WHERE source_id=${wholeOld}) WHERE id=${jam}`);
  const oldMonth = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'][+day(-62).slice(5, 7) - 1];
  // K27: a studio day is an appointment (20 Dec): last week's, with a mix and a stem of Zomerregen shared with the band.
  const studio = await must(S, 'POST', '/api/planner/events', { day: day(-12), part: 'middag', kind: 'studio', state: 'bevestigd', place: 'Studio Noord' });
  for (const [name, kind, label] of [['Zomerregen mix 1', 'session', ''], ['Zomerregen bas', 'stem', 'bas']])
    sql(`INSERT INTO recordings(workspace_id, uploaded_by, name, day, part, event_id, size, received, state, visibility, ext, mime, kind, origin, duration, song_id, stem_label)
      VALUES (${ws}, ${id('Sanne')}, '${name}', '${day(-12)}', 'middag', ${studio.id}, 1000, 1000, 'published', 'band', 'mp3', 'audio/mpeg', '${kind}', 'studio', 180, ${demo.ids.zomerregen}, '${label}')`);
  // S96 B4: that evening's jam was recorded without an afspraak; each measurement starts with it loose again.
  sql(`INSERT INTO recordings(workspace_id, uploaded_by, name, day, part, size, received, state, visibility, ext, mime, kind, duration, chapters_json)
    VALUES (${ws}, ${id('Sanne')}, 'Avondjam', '${day(-12)}', 'avond', 1000, 1000, 'published', 'band', 'mp3', 'audio/mpeg', 'session', 120, '[]')`);
  const looseJam = async () => { sql(`UPDATE nights SET merged_into=NULL, rev=rev+1 WHERE workspace_id=${ws} AND day='${day(-12)}' AND part='avond' AND merged_into IS NOT NULL`) };
  // One take is for the aanhang, so "is there anything new to hear?" has an answer for Joris.
  if (take) await must(S, 'PUT', `/api/recordings/${take}/aanhang`, { on: true });
  await resume('Joris');
  const joris = ((await call(people.Joris, 'GET', '/api/recordings')).j ?? []).map(r => r.id);
  check(!!take && joris.includes(take), 'fixture: a take of Zomerregen is shared with the aanhang', { take, joris });
  // The song page with the sheet shown (an earlier journey may have left a phone on the editor).
  // S50: the Pen rows show once a pen touched this device (ik.ts penSeen).
  const penSeen = async p => { await p.ev(`localStorage.setItem('akkoord.pen','1')`) };
  // W29 (G25 B7): the song's YouTube original plays in the dock without the network. Requests to YouTube's hosts on
  // this tab are answered here by a small IFrame API (a YT.Player with a clock), as embed.mjs does; nothing goes out.
  const ytTabs = new Set();
  const YT_MIN = `(function(){function P(el,o){var p=this;p.el=el;p.o=o;p.t=0;p.s=-1;p.iv=setInterval(function(){if(p.s===1)p.t+=0.1},100);setTimeout(function(){o.events.onReady&&o.events.onReady({target:p})},60)}
    P.prototype.getAvailablePlaybackRates=function(){return [1]};P.prototype.getPlaybackRate=function(){return 1};P.prototype.setPlaybackRate=function(){};
    P.prototype.getCurrentTime=function(){return this.t};P.prototype.getDuration=function(){return 200};P.prototype.getPlayerState=function(){return this.s};
    P.prototype.set=function(s){this.s=s;this.o.events.onStateChange&&this.o.events.onStateChange({target:this,data:s})};
    P.prototype.playVideo=function(){this.set(1)};P.prototype.pauseVideo=function(){this.set(2)};P.prototype.seekTo=function(t){this.t=t};
    P.prototype.setVolume=function(){};P.prototype.mute=function(){};P.prototype.unMute=function(){};P.prototype.destroy=function(){clearInterval(this.iv);this.el.remove()};
    window.YT={Player:P,PlayerState:{PLAYING:1,PAUSED:2}};window.onYouTubeIframeAPIReady&&window.onYouTubeIframeAPIReady()})();`;
  const ytStub = async p => {
    await p.ev(`try{localStorage.removeItem('akkoord.play.src')}catch(e){}`);
    if (ytTabs.has(p.sessionId)) return;
    ytTabs.add(p.sessionId);
    listeners.add(m => {
      if (m.method !== 'Fetch.requestPaused' || m.sessionId !== p.sessionId) return;
      const { requestId, request } = m.params, api = request.url.startsWith('https://www.youtube.com/iframe_api');
      if (!/youtube|ytimg|googlevideo/.test(new URL(request.url).hostname)) { p.send('Fetch.continueRequest', { requestId }).catch(() => {}); return }
      p.send('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: api ? 'text/javascript' : 'text/html' }], body: Buffer.from(api ? YT_MIN : '<!doctype html><title>embed</title>').toString('base64') }).catch(() => {});
    });
    await p.send('Fetch.enable', { patterns: [{ urlPattern: '*youtube*' }, { urlPattern: '*ytimg*' }, { urlPattern: '*googlevideo*' }] });
  };
  const sheetShown = async p => { await p.ev(`const v=JSON.parse(localStorage.getItem('akkoord.songs.view')||'{}');v.edit=false;v.prev=true;localStorage.setItem('akkoord.songs.view',JSON.stringify(v))`) };
  // Undo must start with an actual fold, even after the previous run opened all parts.
  const foldedStaff = async p => { await p.ev("localStorage.setItem('akkoord.ed.lanes','hide')") };
  // Podium remembers Bladeren per device (J40a): a journey that chooses it starts from off.
  // Restore a waiting device only for the signed-out countdown journey.
  // Leave the normal visitor's storage and the other fixtures alone.
  let wait;
  const waitingPhone = async () => {
    const p = people.Bezoeker;
    if (!wait) {
      const out = admin('recover', '-account', acct('Finn'), '-note', 'Telefonisch gecontroleerd');
      const code = out.match(/[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}/)?.[0];
      const r = await must(p, 'POST', '/api/reclaim/redeem', { code });
      wait = { kind: 'account', ticket: r.ticket, due: r.recovery.due };
    }
    await p.ev(`localStorage.setItem('akkoord.reclaim',${JSON.stringify(JSON.stringify(wait))})`);
  };
  // The machine link test exercises actual registration and permissions. The offer is
  // shaped as a real host reports it: Beheer → Machines lists it while the listener is on.
  const ownerStatus = () => sql(`INSERT OR IGNORE INTO machines(id,name,created_at,offers_json)
    VALUES('owner-test','Kelder',unixepoch(),'{"pools":[{"id":"store","classes":["class:recordings"],"ok":true,"free":5000000,"total":9000000}]}');
    INSERT OR REPLACE INTO server_settings(key,value) VALUES('machine_status:owner-test','${jules}')`);
  const stageFresh = async () => { await people.Jules.ev(`localStorage.removeItem('akkoord.stage.auto')`) };
  // The line on Vandaag (I20 F18) as a new member first sees it: no chapter paused (its button would say Verder), not wiped away.
  // A chapter still open from the last measurement first ends (its pause would land after the reset).
  const tourFresh = async p => {
    const later = await p.ev(`const b=document.querySelector('#appTour .tourCard [data-later],#appTour .tourStrip [data-later]');if(b)b.click();return !!b`).catch(() => false);
    await p.until(`return !document.querySelector('#appTour')`, 5000).catch(() => {});
    // Later saves the paused step on its way out: reset only once the server holds it, or the
    // save lands after the reset and the next width starts at "Verder: …, stap 3".
    for (let end = Date.now() + 5000; later && Date.now() < end && sql(`SELECT count(*) FROM tour_progress WHERE step IS NOT NULL`) === '0';) await new Promise(r => setTimeout(r, 150));
    await new Promise(r => setTimeout(r, 300));
    sql(`UPDATE tour_progress SET step = NULL, shown = NULL; DELETE FROM tour_line`);
  };
  // The day of a gig (UX §4af): the jam at De Muziekkamer, with the set, starts within the hour, so
  // Straks leads Vandaag. The journeys marked gigDay run on that day, after all others.
  const onDay = async () => { sql(`UPDATE events SET day=date('now','localtime'), start=CASE WHEN time('now','localtime') >= '22:59' THEN '23:59' ELSE strftime('%H:%M','now','localtime','+1 hour') END WHERE id=${demo.jam}`) };
  const offDay = async () => { sql(`UPDATE events SET day='${day(6)}', start='20:30' WHERE id=${demo.jam}`) };
  const songTopic = await must(S, 'POST', `/api/b/${slug}/convs`, {kind:'topic', song:demo.ids.zomerregen, title:'Na de brug', text:'Wie geeft het teken voor het slot?'});
  // The topic is new since the lid's last visit, as the store marks a new
  // topic. Without this, takes shared by personas running alongside could
  // come after it, so under load it fell below the three newest lines.
  const missedTopic = async () => sql(`UPDATE workspaces SET catchup_seq=catchup_seq+1 WHERE id=(SELECT workspace_id FROM conversations WHERE id=${songTopic.id});
    UPDATE conversations SET catchup_seq=(SELECT w.catchup_seq FROM workspaces w WHERE w.id=conversations.workspace_id) WHERE id=${songTopic.id}`);
  // W31 (lid-terug-na-week): Jules practised Terugweg a week ago; Sanne changed a chord in it since. The prep
  // puts Jules's last Gezien a month back, as after a week away.
  const back = await must(S, 'POST', `/api/b/${slug}/songs`, { body: 'Title: Terugweg\n\n[Vers]\nG        D\nlangs de dijk\n\n[Refrein]\nEm\nnaar huis\n' });
  sql(`UPDATE revisions SET created_at=unixepoch()-20*86400 WHERE song_id=${back.id};
    INSERT INTO practice_log(workspace_id,member_id,song_id,at) VALUES (${ws},${id('Jules')},${back.id},unixepoch()-8*86400)`);
  await must(S, 'PUT', `/api/b/${slug}/songs/${back.id}`, { body: 'Title: Terugweg\n\n[Vers]\nG        C\nlangs de dijk\n\n[Refrein]\nEm\nnaar huis\n', base: back.rev });
  const backFromWeek = async () => sql(`UPDATE members SET catchup_at=(unixepoch()-30*86400)*1000 WHERE id=${id('Jules')}`);
  // This set repeats a song. Only the second entry has the short arrangement.
  let pinnedSet;
  if (!ONLY.length || ONLY.includes('lid-j10-pin')) {
    const path = `/api/b/${slug}`;
    const body = 'Title: Zijlijn\n[Intro]\nC\nLangzaam aan\n';
    const root = await must(S, 'POST', path+'/songs', {body});
    const v = await must(S, 'POST', path+'/songs/'+root.id+'/versions', {base:root.rev,name:'Kort'});
    await must(S, 'PUT', path+'/songs/'+v.id, {base:v.rev,body:body.replace('Langzaam aan','Korte voorzet')});
    pinnedSet = (await must(S, 'POST', path+'/setlists', {name:'Dubbele inzet', items:[{song:root.id},{song:root.id,version:v.id}]})).id;
  }
  // sqlite3 defaults to foreign_keys=OFF. Cascade the reminder before the
  // next viewport reuses this release ID, just as the app would.
  const removeReminder = () => sql(`PRAGMA foreign_keys=ON; DELETE FROM releases WHERE workspace_id=${ws} AND recording_id=${jam} AND title='Morgenlicht'`);
  const prepareReminder = () => {
    if (!sql("SELECT name FROM pragma_table_info('releases') WHERE name='announce'")) return;
    sql(`INSERT INTO releases(workspace_id,recording_id,title,day,release_at,announce,created_at,updated_at)
      VALUES(${ws},${jam},'Morgenlicht',date('now'),(unixepoch()+3*86400)*1000,1,unixepoch()*1000,unixepoch()*1000)`);
  };
  // W23: the fixture planned every date today, which counts as today's ask (askDate); the regelaar's
  // weekly look comes later, when Herinner may go again.
  const askedYesterday = () => sql(`UPDATE reminder_days SET day=date('now','-1 day') WHERE workspace_id=${ws}`);
  // Each viewport starts with the same unread notice as a new supporter.
  const repeatAanhang = () => {
    if (!sql("SELECT name FROM sqlite_schema WHERE name='band_follow_off'")) return;
    const person = Number(sql('SELECT account_id FROM members WHERE id='+id('Joris')));
    sql(`BEGIN IMMEDIATE;
      DELETE FROM band_follow_off WHERE workspace_id=${ws} AND account_id=${person};
      INSERT OR IGNORE INTO band_follows(account_id,workspace_id,created_at,via) VALUES (${person},${ws},unixepoch()*1000,'aanhang');
      UPDATE scene_notices SET read_at=NULL WHERE kind='aanhang' AND workspace_id=${ws} AND account_id=${person};
      COMMIT;`);
  };
  // A coach of eight bands (E97, DESIGN §10.2 "Coach"): Ruud coaches the demo
  // band and seven bands of a popschool, where Ilse is lid. Each band invites
  // him by a personal coach invite, so he is in at once, one account.
  let coachBand = '';
  if (!ONLY.length || ONLY.includes('coach-acht')) {
    const links = [1, 2, 3, 4, 5, 6, 7].map(n => cli('invite', '-new-workspace', `Popschool ${n}`, '-base-url', BASE, '-data', DB));
    const I = await person('Ilse', links[0]);
    for (const l of links.slice(1)) await joinFixture(I, l, 'Ilse');
    sql(`UPDATE accounts SET probation_off=unixepoch() WHERE probation_off IS NULL; UPDATE workspaces SET created_at=created_at-30*86400 WHERE name LIKE 'Popschool %'`);
    const slugs = sql(`SELECT slug FROM workspaces WHERE name LIKE 'Popschool %' ORDER BY id`).split('\n');
    const coachLink = async (p, prefix) => (await must(p, 'POST', `${prefix}/invites`, { tier: 'coach', for: 'Ruud' })).path;
    const R = await person('Ruud', await coachLink(S, `/api/b/${sql('SELECT slug FROM workspaces WHERE id=1')}`));
    for (const slug of slugs) await joinFixture(R, await coachLink(I, `/api/b/${slug}`), 'Ruud');
    // Band five plans its next coaching evening.
    coachBand = slugs[4];
    await must(I, 'POST', `/api/b/${coachBand}/planner/events`, { day: day(2), part: 'avond', kind: 'repetitie', state: 'bevestigd', start: '19:00', place: 'Lokaal 3' });
    await park('Ilse', 'Ruud');
  }
  // Both widths publish a real demo. Remove just this upload and its
  // release afterwards to leave Femke's video and farewell folder intact.
  const cleanupDemo=async p=>{
    const {recordings}=await must(p,'GET','/api/me/opnames');
    const {releases,public_url}=await must(p,'GET','/api/me/releases');
    for(const rec of recordings.filter(x=>x.name==='zondagmiddag_demo_v3_FINAL')){
      const rel=releases.find(x=>x.recording===rec.id);
      if(rel)await must(p,'PUT','/api/me/releases/'+rel.id,{state:'withdrawn'});
      await must(p,'DELETE','/api/me/opnames/'+rec.id);
    }
    if(public_url)await must(p,'PUT','/api/me/muzikantkaart/public',{on:false});
  };
  return { askedYesterday, prepareRelease, draftRelease, clearRelease, restoreTitle, cleanupDemo, prepareReminder, removeReminder, repeatAanhang, pinnedSet, koperAsk:koperAsk.id, ownerStatus, dmNotice, stageNotice, roomCode, spaceChat, sharedPost, julesID:id('Jules'), sanneID:id('Sanne'), demo, slug, secretID, secretPath, mailFollowOn, mailFollowOff, mailNoticesOn, olafMediates, olafMediatesOff, costYear, listeningCard, premiere, premiereVideo, premiereFilm, premiereVideoCard:card.id, songTopic:songTopic.id, missedTopic, newTake, listeningRelease, listeningSave, listenFollow, engineerBrief, playerGig: playerGig.id, playerBrief, playerUnsure, supportCall:supportCall.id, mediatedGig, expiredGig, regularJam: regularJam.id, announcedGig: announcedGig.id, cafePost: cafePost.id, cafeUnread, topic: topic.id, plein: pl.id, lesbrief, code, ws, bandInvite, musician, onDay, offDay, prop: prop.id, vlinder: vlinder.song, veraDay, veraEv: veraEv.id, unread, unheard, unseen, take, takeMonth, idea, wholeNew, wholeOld, jam, oldMonth, studio: studio.id, looseJam, sheetShown, penSeen, foldedStaff, stageFresh, tourFresh, waitingPhone, personalInvite, freshPersonal, groupInvite: () => invitePool.group || '/', unjoin, crewLink, coachBand, backSong: back.id, backFromWeek, ytStub, podiumDrums, podiumZang, remarkNotice, longTake, dropTakeDrafts };
}

// ---------------------------------------------------------------------------
try {
  const watchdog = setTimeout(() => {
    console.error(shard, 'fixture timed out');
    finish(Error('reach fixture timed out'));
  }, 100000);
  const fx = await fixture();
  clearTimeout(watchdog);
  console.log(`${shard}: fixture ready, peak ${peakMiB} MiB`);
  await park(...Object.keys(people));
  check(!!fx.demo.set && !!fx.slug, 'fixture: the demo band, personas, a public page', { slug: fx.slug, lesbrief: fx.lesbrief, code: fx.code });
  const ctx = { ...fx, day, ids: fx.demo.ids };
  const journeys = JOURNEYS(ctx).filter(j => !ONLY.length || ONLY.includes(j.id));
  const PERSONA = { leider: 'Sanne', lid: 'Jules', nieuw: 'Kees', uitgenodigd: 'Mila', invaller: 'Vera', aanhang: 'Joris', zonderband: 'Femke', muzikantnieuw: 'Puck', tweebands: 'Anna', admin: 'Noor', moderator: 'Finn', bemiddelaar: 'Marit', organisator: 'Olga', bezoeker: 'Bezoeker', leerling: 'Leerling', wacht: 'Bo', beheerzonderband: 'Olaf', coach: 'Ruud' };

  if (EXPLORE) {
    const dump = {};
    for (const [who, paths] of Object.entries(EXPLORE_PATHS(ctx))) {
      const p = await restore(PERSONA[who]);
      await visible(p);
      for (const [i, path] of paths.entries()) {
        for (const vp of (i === 0 ? VPS : [[1440, 900]])) {
          await p.size(vp[0], vp[1]);
          await open(p, path);
          const key = `${who} ${path} ${vp[0]}`;
          dump[key] = await inPage(p, `return {url:location.pathname+location.search,text:sample().slice(0,600),items:[...document.querySelectorAll(CLICKABLE)].filter(shown).slice(0,220).map(desc)}`).catch(e => ({ error: e.message }));
          if (i === 0) for (const opener of ['#railMore', '#whoBtn', '#noticeBtn']) {
            const ok = await inPage(p, `const b=document.querySelector('${opener}');if(!b||!shown(b))return false;b.click();return true`).catch(() => false);
            if (!ok) continue;
            await sleep(300);
            dump[`${key} ${opener}`] = await inPage(p, `return [...document.querySelectorAll('.pop button,.pop a,.pop [role=menuitem],#insp button,#insp a')].filter(shown).map(desc)`).catch(() => []);
            await inPage(p, `document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));document.body.click()`).catch(() => {});
            await sleep(150);
            await open(p, path);
          }
        }
      }
      await browserSend('Target.disposeBrowserContext', { browserContextId: p.ctx });
    }
    writeFileSync(`${OUT}/${shard}-explore.json`, JSON.stringify(dump));
  }

  // Each persona walks its own journeys in its own browser; personas run side by side.
  const report = { base: 'master', when: new Date().toISOString(), viewports: VPS, journeys: [] };
  const exclusions = [];
  const byPersona = Map.groupBy(journeys.filter(j => !j.gigDay && !j.liveNow && !j.noMediator), j => j.persona);
  const gaps = [];
  const lanes = [...byPersona.entries()];
  const stalled = setTimeout(() => {
    console.error(shard, 'no journey completed in 100 seconds');
    finish(Error('reach stopped making progress'));
  }, 100000);
  const work = async ([who, list]) => {
    const n = PERSONA[who];
    let last;
    for (const j of list) {
      // One fresh context per persona. Reuse its tab with a full navigation
      // between journeys so closed renderers cannot accumulate.
      if (!j.noPath && !last) {
        last = await restore(n);
        await visible(last);
      }
      const p = j.noPath ? null : last;
      if (p) {
        people[n] = p;
        // Beheer asks for a credential from the last ten minutes (store.FreshFor).
        // The admin signed in at fixture time; on a slow run that is long ago.
        // An admin at the desk has just signed in: stand in for that.
        if (who === 'admin' || who === 'beheerzonderband') sql(`UPDATE sessions SET auth_at = unixepoch()`);
        if (j.prep === fx.sheetShown || j.prep === fx.penSeen || j.prep === fx.foldedStaff || j.prep === fx.stageFresh || j.prep === fx.waitingPhone) await open(p, '/healthz');
      }
      // Isolate the language of a signed-in member using the automatic
      // preference. Never change the account shared by the other journeys.
      if (j.language) await p.send('Emulation.setUserAgentOverride', {
        userAgent: await p.ev('return navigator.userAgent'), acceptLanguage: j.language,
      });
      const row = { id: j.id, persona: who, who: j.who, title: j.title, freq: j.freq, device: j.device, moment: j.moment, hands: j.hands, eyes: j.eyes, noise: j.noise, momentBudget: j.momentBudget, budget: j.budget, fold: j.fold, home: j.home, homeOk: j.homeOk, trigger: j.trigger?.kind || '/', now: j.now, noPath: j.noPath, none: j.noPath, results: {} };
      for (let attempt = 0; attempt < 2; attempt++) {
        const suffix = attempt ? '-retry' : '';
        for (const vp of VPS) {
          if (!j.noPath) row.results['start-' + vp[0]] = await best(p, j, vp, j.start || '/', 'start' + suffix);
          if (j.trigger?.path) row.results['trigger-' + vp[0]] = await best(p, j, vp, j.trigger.path, 'trigger' + suffix);
        }
        const broken = Object.values(row.results).some(v => !v.ok);
        // A known gap is not retried: its break is the expected result (O09).
        if (!broken || attempt || j.gap) {
          if (attempt && !broken) {
            row.flaky = true;
            console.log(`FLAKY ${shard} ${j.id}: passed on retry`);
          }
          break;
        }
        row.firstAttempt = row.results;
        row.results = {};
      }
      if (j.language) await p.send('Emulation.setUserAgentOverride', { userAgent: '' });
      if (j.prep === fx.foldedStaff) await p.ev(`localStorage.removeItem('akkoord.ed.lanes')`);
      if (j.prep === fx.waitingPhone) await p.ev(`localStorage.removeItem('akkoord.reclaim')`);
      stalled.refresh();
      report.journeys.push(row);
      if (report.journeys.length % 40 === 0) console.log(`${shard}: ${report.journeys.length}/${journeys.length}, peak ${peakMiB} MiB`);
      const r = row.results;
      const brk = Object.entries(r).filter(([, v]) => !v.ok);
      // A journey with maxTaps (a decided reach, P0-30) fails on any start path that takes more.
      if (j.maxTaps != null) for (const [k, v] of Object.entries(r)) if (v.ok && k.startsWith('start') && v.taps > j.maxTaps) brk.push([k, { error: `${v.taps} taps, at most ${j.maxTaps}: ${v.steps.filter(s => s.taps).map(s => s.target).concat(j.act ? ['the act'] : []).join(' → ')}` }]);
      // A trigger with its own maxTaps (W25: playing along on the song page) is held to it in its moment
      // (steps marked pre, such as opening the dock, come before it).
      if (j.trigger?.maxTaps != null) for (const [k, v] of Object.entries(r)) if (v.ok && k.startsWith('trigger') && v.momentTaps > j.trigger.maxTaps) brk.push([k, { error: `${v.momentTaps} taps in the moment, at most ${j.trigger.maxTaps}: ${v.steps.filter(s => s.taps && !s.pre).map(s => s.target).join(' → ')}` }]);
      // Hands-free: any tap or key press in the moment fails, on every path that arrived (start and trigger).
      const busy = j.hands === 'none' ? Object.entries(r).filter(([, v]) => v.ok && v.overMoment) : [];
      if (busy.length) row.handsFree = busy.map(([k, v]) => `${k}: ${v.momentTaps}`).join(', ');
      const why = [...brk.map(([k, v]) => k + ': ' + v.error + (v.seen ? ' | seen: ' + v.seen.slice(0, 25).join(' · ') : '')),
        ...busy.map(([k, v]) => `${k}: hands-free moment needs ${v.momentTaps} tap(s): ${v.steps.filter(s => !s.pre && s.taps).map(s => s.target).concat(j.act ? ['the act'] : []).join(' → ')}`)].join(' || ');
      if (j.noPath) { exclusions.push(j); console.log(`noPath ${j.id} (${who}${j.who ? ' ' + j.who : ''}, ${j.moment}): ${j.noPath}`) }
      else if (j.gap && !process.env.REACH_STRICT) {
        // O09: a measured gap stays red in the report and names the item that closes it.
        row.gap = j.gap;
        if (brk.length || busy.length) { const l = `GAP  ${j.id} (${who}, ${j.moment}): ${why.slice(0, 300)} (open: ${j.gap})`; gaps.push(l); console.log(l) }
        else check(false, `gap closed, drop gap from ${j.id}: ${['start-390', 'start-1440'].map(k => r[k]?.taps).join('/')} taps (${j.gap})`);
      }
      else (LENIENT ? (ok, m, x) => console.log(`${ok ? 'ok  ' : 'BRK '} ${m}${ok ? '' : ' :: ' + x}`) : check)(!brk.length && !busy.length, `${j.id} (${who}, ${j.moment}): ${['start-390', 'start-1440'].map(k => r[k]?.ok ? r[k].taps : 'x').join('/')} taps${r['trigger-390'] ? ', from ' + j.trigger.kind + ' ' + ['trigger-390', 'trigger-1440'].map(k => r[k]?.ok ? r[k].taps : 'x').join('/') : ''}`, why);
    }
    if (last) {
      await browserSend('Target.disposeBrowserContext', { browserContextId: last.ctx });
      // Later phases can resume this persona from its original snapshot.
      if (people[n] === last) delete people[n];
    }
  };
  const queue = [...lanes];
  await Promise.all([0, 1].map(async () => { while (queue.length) await work(queue.shift()) }));
  // The gig's day: the band's jam starts within the hour, for these journeys only, one persona at a time.
  const onGig = [...Map.groupBy(journeys.filter(j => j.gigDay), j => j.persona).entries()];
  if (onGig.length) {
    await fx.onDay();
    try { for (const lane of onGig) await work(lane) } finally { await fx.offDay() }
  }
  // A server without a mediator (O09 org-geen-bemiddelaar): after the other journeys, the
  // mediator role is off for these journeys only and comes back afterwards.
  const noMed = journeys.filter(j => j.noMediator);
  if (noMed.length) {
    const ids = sql('SELECT group_concat(id) FROM accounts WHERE mediator_at IS NOT NULL');
    sql('UPDATE accounts SET mediator_at=NULL WHERE mediator_at IS NOT NULL');
    try { for (const lane of Map.groupBy(noMed, j => j.persona)) await work(lane) }
    finally { if (ids) sql(`UPDATE accounts SET mediator_at=unixepoch() WHERE id IN (${ids})`) }
  }
  // Only connect the synthetic service after the disconnected admin
  // journey and the other personas are finished. A real broadcast gates
  // the link. The final tap is measured without starting a media client.
  const liveNow = journeys.filter(j => j.liveNow);
  if (liveNow.length) {
    await resume('Noor');
    // Beheer needs a sign-in from the last ten minutes (FreshStrict) and the
    // fixture's admin signed in when the run began, often longer ago. Noor
    // has no password or passkey to confirm with, so stand in for a fresh
    // sign-in on her sessions, as signin.mjs does, right before the call.
    sql(`UPDATE sessions SET auth_at=unixepoch() WHERE account_id=${+acct('Noor')}`);
    await must(people.Noor, 'POST', '/api/admin/frameworks', { action:'connect', endpoint:'https://frameworks.test/graphql', token:'fake', rev:0, confirm:true });
    await park('Noor');
    sql("UPDATE plans SET live=1,video=1 WHERE key='basis'");
    await resume('Marit');
    const host=people.Marit;
    const {id}=await must(host,'POST','/api/live/streams',{audience:'followers'});
    // E23: the band's own stream too, from a rehearsal of Sanne's band tonight,
    // so a lid who is not there finds it on Vandaag and in the bell.
    await resume('Sanne');
    const leader=people.Sanne;
    const night=await must(leader,'POST','/api/planner/events',{day:sql("SELECT date('now','localtime')"),part:'avond',kind:'repetitie',state:'bevestigd'});
    await must(leader,'PUT','/api/live/events/'+night.id,{enabled:true});
    // Recorded, so E27's lids can watch it back once it ends.
    const band=(await must(leader,'POST','/api/live/streams',{event:night.id,record:true})).id;
    // E24: tomorrow's public gig with Live on: its one watch link, opened by a
    // fan from WhatsApp before the night (Komend).
    let watchLink='/kijken/none',kijkLink='/kijken/none';
    // E79: a kijklink for tonight's band-only stream, sent to family in WhatsApp.
    try{kijkLink=(await must(leader,'POST','/api/live/events/'+night.id+'/kijklinks',{label:'Familie',term:'7d'})).path||kijkLink}
    catch(e){console.log('reach: E79 kijklink fixture: '+e.message)}
    try{
      sql("UPDATE plans SET may_public=1 WHERE key='basis'; UPDATE accounts SET probation_off=unixepoch() WHERE probation_off IS NULL");
      const gig=await must(leader,'POST','/api/planner/events',{day:day(1),part:'avond',start:'20:30',kind:'optreden',state:'bevestigd'});
      await must(leader,'PUT','/api/band/page/gigs/'+gig.id,{public:true});
      await must(leader,'PUT','/api/live/events/'+gig.id,{enabled:true,audience:'public'});
      watchLink=(await must(leader,'GET','/api/live/options?event='+gig.id)).watch||watchLink;
    }catch(e){console.log('reach: E24 watch link fixture: '+e.message)}
    try {
      if(!await host.until(`return (await (await fetch('/api/live/streams/${id}')).json()).state==='live'`,23000))throw Error('Live fixture did not receive a signal');
      if(!await leader.until(`return (await (await fetch('/api/live/streams/${band}')).json()).state==='live'`,23000))throw Error('Band live fixture did not receive a signal');
      const current=JOURNEYS({...ctx,liveId:id,bandLiveId:band,bandNightId:night.id,watchLink,kijkLink}).filter(j=>!j.afterLive&&liveNow.some(x=>x.id===j.id));
      for(const lane of Map.groupBy(current,j=>j.persona))await work(lane);
    } finally {
      await must(host,'POST',`/api/live/streams/${id}/stop`,{});
      await must(leader,'POST',`/api/live/streams/${band}/stop`,{});
      // E27: after the band's stream, its lids watch it back from the night.
      // Reach runs without ffmpeg, so the archive arrives as raw chapters; mark
      // the first one as the whole video (livearchive proves real playback).
      const after=JOURNEYS({...ctx,bandLiveId:band,bandNightId:night.id,watchLink}).filter(j=>j.afterLive&&liveNow.some(x=>x.id===j.id));
      if(after.length){
        stalled.refresh();
        let arrived=false;
        for(let i=0;i<80&&!arrived;i++){
          arrived=sql(`SELECT count(*) FROM media WHERE source_stream=${band} AND source_moment IS NULL AND state='ready'`)!=='0';
          if(!arrived)await new Promise(r=>setTimeout(r,1000));
        }
        stalled.refresh();
        sql(`UPDATE media SET warn='',source_part=0 WHERE id=(SELECT min(id) FROM media WHERE source_stream=${band} AND source_moment IS NULL)`);
        check(!!arrived&&await leader.until(`return (await (await fetch('/api/live/events/${night.id}/replays')).json()).some(a=>a.state==='ready')`,10000),'E27 replay fixture: the band stream’s archive arrived');
        for(const lane of Map.groupBy(after,j=>j.persona))await work(lane);
      }
      await park('Marit','Sanne');
    }
  }
  report.journeys.sort((a, b) => journeys.findIndex(j => j.id === a.id) - journeys.findIndex(j => j.id === b.id));
  clearTimeout(stalled);
  clearInterval(sampler);
  report.shard = shard;
  report.gaps = gaps;
  report.peakMiB = peakMiB;
  report.pageErrors = errors.splice(0);
  writeFileSync(`${OUT}/${shard}.json`, JSON.stringify(report, null, 1));
  // The gaps: personas, workflow-map steps and moments with no path today (K22).
  const by = Object.groupBy(exclusions, j => j.moment);
  console.log(`reach: ${exclusions.length} runtime exclusions (noPath): ${Object.entries(by).map(([m, l]) => `${m} ${l.length}`).join(', ')}`);
  console.log(`reach: ${gaps.length} known gaps open (GAP, O09)`);
  // W50: a journey an item owes and the catalogue does not have yet (OWED_JOURNEYS in reach-journeys.mjs).
  if (!ONLY.length) {
    const have = new Set(JOURNEYS(ctx).map(j => j.id));
    const owed = Object.entries(OWED_JOURNEYS).filter(([id]) => !have.has(id));
    for (const [id, item] of owed) console.log(`OWED ${id} (${item})`);
    for (const [id] of Object.entries(OWED_JOURNEYS).filter(([id]) => have.has(id))) console.log(`info: ${id} is in the catalogue: drop it from OWED_JOURNEYS`);
    console.log(`reach: ${owed.length} owed journeys missing (OWED, W50)`);
  }
  console.log(`reach: ${report.journeys.length} journeys, report in ${OUT}/${shard}.json`);
} catch (e) {
  console.log(shard, e.stack, e.stderr?.toString().slice(-300));
  finish(e);
  await new Promise(() => {}); // finish waits for browser shutdown
}
errors.length = 0; // recorded in the report; page errors are not this script's verdict
finish();
