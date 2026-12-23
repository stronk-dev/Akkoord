// The tour's music chapters (I20 design §3 chapters 2–7, row F12): Liedjes
// erin, Het liedblad, Thuis oefenen, Samen kiezen, De set en het podium,
// Opnemen en terugluisteren. Each chapter runs from start to end in an empty
// band (on the examples) and in a full band (the sample songs and a set, no
// example), at 390 and 1440: every step is drawn with its own title and a
// ring, every probeer step answers the real tap with its done text, and Nu
// echt opens the real action with no example left. The network log (CDP)
// shows no writing request but the tour's own progress, no example id, no
// other host; the only sound is this server's /api/tour/audio after a tap
// (Kortjakje on the sheet, Oh Susanna on the take); no microphone, no player
// from outside.
// usage: node test/e2e/rondleidingmuziek.mjs <base> <invite (empty band)> <invite (full band)>
import { page, check, finish, sleep, listeners } from './cdp.mjs';
import { mkdirSync, readFileSync } from 'node:fs';

const [base, empty, full] = process.argv.slice(2);
const shots = process.env.E2E_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const nl = JSON.parse(readFileSync(new URL('../../web/i18n/nl.json', import.meta.url)));
const origin = new URL(base).origin;

// What each probeer step taps, by chapter and step index (the real controls, rule 5).
const TRY = {
  liedjes: { 1: ['#vSongs.active #sAdd'] },
  liedblad: { 1: ['#vSongs.active #sLinks [data-play]'], 2: ['#vSongs.active #sUp'] },
  oefenen: { 1: ['MORE', '.pop [data-a=practice]'], 2: ['#vPrac.active [data-tab=wissels]'] },
  kiezen: { 1: ['#vSongs.active [data-kz-vote]'] },
  set: { 1: ['#vSets.active .slotKey[data-a=keyopen]'], 2: ['#vSets.active [data-a=playall]'] },
  opnemen: { 3: ['#vRec.active #rPlay'] },
};
// Nu echt: what must be open afterwards.
const REAL = {
  liedjes: `!!document.querySelector('#bulkImport[open]')`,
  liedblad: `location.pathname.endsWith('/liedjes')&&!!document.querySelector('#vSongs.active #sList')`,
  oefenen: `document.activeElement?.id==='prAddQ'`,
  kiezen: `!!document.querySelector('dialog[open]')`,
  set: `location.pathname.endsWith('/setlijsten')&&document.activeElement?.id==='lNew'`,
  opnemen: `location.pathname.endsWith('/opnames')&&!!document.querySelector('#vRec.active #rForm')`,
};
const ORDER = ['liedjes', 'liedblad', 'oefenen', 'kiezen', 'set', 'opnemen'];

// ---------- the network and the devices ----------
const reqs = [];
let watching = null;
async function watch(p) {
  await p.send('Network.enable');
  watching = p.sessionId;
  listeners.add(m => {
    if (m.sessionId !== watching || m.method !== 'Network.requestWillBeSent') return;
    const r = m.params.request;
    reqs.push({ method: r.method, url: r.url, type: m.params.type });
  });
  // The microphone: count every ask.
  await p.send('Page.addScriptToEvaluateOnNewDocument', { source: `(()=>{window.__mic=0;const md=navigator.mediaDevices;if(md&&md.getUserMedia){const g=md.getUserMedia.bind(md);md.getUserMedia=c=>{window.__mic++;return g(c)}};window.__blocked=[];addEventListener('akkoord-tour-blocked',e=>window.__blocked.push(e.detail.path))})()` });
  await p.ev(`location.reload()`).catch(() => {});
  await p.until(`return document.body?.dataset.ready==='1'`, 15000);
}
// The band's own recordings may play along on its own sheet (a full band); nothing else is media.
const wrong = (from, own, to) => reqs.slice(from, to).filter(r => {
  const u = new URL(r.url);
  if (u.protocol === 'data:' || u.protocol === 'blob:') return false;
  if (u.origin !== origin) return true;
  if (/9007199254740\d{3}/.test(r.url)) return true;
  if (!['GET', 'HEAD', 'OPTIONS'].includes(r.method)) return !/^\/api\/(b\/[\w-]+\/)?me\/tour$/.test(u.pathname);
  return r.type === 'Media' && !u.pathname.startsWith('/api/tour/audio/') && !(own && /^\/api\/(b\/[\w-]+\/)?recordings\/\d+\/audio$/.test(u.pathname));
}).map(r => r.method + ' ' + r.url.replace(origin, ''));
const sounds = from => reqs.slice(from).filter(r => new URL(r.url).pathname.startsWith('/api/tour/audio/')).map(r => new URL(r.url).pathname.split('/').pop());

const openBook = p => p.ev(`const b=document.createElement('button');b.type='button';b.setAttribute('data-tour-start','');document.body.append(b);b.click();b.remove()`);
const rect = sel => `(()=>{const r=document.querySelector(${JSON.stringify(sel)})?.getBoundingClientRect();return r&&[r.left,r.top,r.width,r.height].map(Math.round)})()`;
async function tap(p, sel) {
  if (sel === 'MORE') sel = await p.ev(`return document.querySelector('#vSongs.active .objhead .objmore')?.offsetWidth?'#vSongs.active .objhead .objmore':'#vSongs.active #sInfo'`);
  const ok = await p.until(`return !![...document.querySelectorAll(${JSON.stringify(sel)})].find(e=>e.getClientRects().length)`, 8000);
  if (!ok) return false;
  // The tap lands where a finger would: the point must reach the control through the tour's shade.
  // The shade follows a control that still moves (its poll is 200 ms); a person taps once it settled.
  await p.until(`const e=[...document.querySelectorAll(${JSON.stringify(sel)})].find(e=>e.getClientRects().length);if(!e)return false;
    const b=e.getBoundingClientRect(),hit=document.elementFromPoint(b.left+b.width/2,b.top+b.height/2);
    return !!hit&&(e.contains(hit)||hit.contains(e)||!hit.closest('#appTour'))`, 3000);
  return p.ev(`const e=[...document.querySelectorAll(${JSON.stringify(sel)})].find(e=>e.getClientRects().length);
    const b=e.getBoundingClientRect(),x=b.left+b.width/2,y=b.top+b.height/2,hit=document.elementFromPoint(x,y);
    const through=!!hit&&(e.contains(hit)||hit.contains(e)||!hit.closest('#appTour'));
    const what=h=>h?h.tagName.toLowerCase()+(h.id?'#'+h.id:'')+(typeof h.className==='string'&&h.className?'.'+h.className.trim().replace(/\s+/g,'.'):''):'none';
    e.click();return through||[what(hit),what(hit?.parentElement),[b.left,b.top,b.width,b.height].map(Math.round),document.querySelector('#appTour')?.className]`);
}

async function chapter(p, id, w, band) {
  const tag = `${band} ${w} ${id}`;
  await p.go('/vandaag');
  // What the page asks on loading (live, the bell) is not the chapter's.
  await sleep(1500);
  const from = reqs.length;
  await openBook(p);
  if (!await p.until(`return !!document.querySelector('#tourBook [data-chapter=${id}]')`, 10000)) { check(false, `${tag}: the chapter is in the book`); return }
  await p.ev(`document.querySelector('#tourBook [data-chapter=${id}]').click()`);
  let real = false, last = -1;
  for (let guard = 0; guard < 14; guard++) {
    const st = await p.until(`const d=document.querySelector('#appTour');if(!d)return 'gone';
      // The wayfinder (390: the place is behind Meer) waits for the person's tap, never a timer (F22).
      if(d.dataset.step==='wayfinder'){const b=d.querySelector('[data-next]');if(b&&!b.disabled)b.click();return false}
      if(d.dataset.looking||d.dataset.ready===undefined)return false;
      return d.dataset.step.startsWith(${JSON.stringify(id + '.')})&&+d.dataset.step.split('.')[1]>${last}?d.dataset.step:false`, 25000);
    if (!st || st === 'gone') { check(false, `${tag}: step after ${last} is drawn`, [st, await p.ev(`return [location.pathname,document.querySelector('#appTour')?.dataset.step,document.querySelector('#tourTitle')?.textContent]`)]); return }
    const i = +st.split('.')[1];
    last = i;
    const title = nl[`tour.${id}${i + 1}Title`];
    const drawn = await p.until(`const d=document.querySelector('#appTour');const r=d?.querySelector('.tourRing');
      return d?.querySelector('#tourTitle')?.textContent===${JSON.stringify(title)}&&!!r&&!r.hidden&&r.getBoundingClientRect().width>0`, 6000);
    check(!!drawn, `${tag} step ${i + 1}: "${title}" with the ring on its control`, drawn ? undefined : await p.ev(`return [location.pathname,document.querySelector('#tourTitle')?.textContent,${rect('#appTour .tourRing')}]`));
    const taps = TRY[id]?.[i];
    if (taps) {
      const s = reqs.length;
      const ready = await p.until(`return document.querySelector('#appTour')?.classList.contains('trying')`, 5000);
      check(!!ready, `${tag} step ${i + 1}: the page opens for the try`);
      const blocked = [];
      for (const sel of taps) { const r = await tap(p, sel); if (r !== true) blocked.push([sel, r]); await sleep(300) }
      const done = nl[`tour.${id}${i + 1}Done`];
      const ok = await p.until(`return (document.querySelector('#appTour #tourTry')?.textContent||'').includes(${JSON.stringify(done)})`, 8000);
      check(!!ok, `${tag} step ${i + 1}: the try answers "${done.slice(0, 40)}…"`, ok ? undefined : await p.ev(`return [location.pathname,document.querySelector('#tourTry')?.textContent]`));
      check(!blocked.length, `${tag} step ${i + 1}: the control to try is reachable through the shade`, blocked);
      if (shots) await p.shot(`${shots}/muziek-${band}-${w}-${id}-${i + 1}-done.png`);
      await sleep(400);
      const heard = sounds(s);
      if (band === 'leeg' && id === 'liedblad' && i === 1) check(heard.includes('kortjakje'), `${tag}: Luisteren on the example Kortjakje sounds Kortjakje from this server`, heard);
      else if (band === 'leeg' && id === 'opnemen' && i === 3) check(heard.includes('oh-susanna'), `${tag}: Afspelen on the example take sounds Oh Susanna from this server`, heard);
      else check(!heard.length, `${tag} step ${i + 1}: no tour sound here`, heard);
    } else if (shots) await p.shot(`${shots}/muziek-${band}-${w}-${id}-${i + 1}.png`);
    const end = await p.ev(`const e=document.querySelector('#appTour .tcEnd');return !!e&&!e.hidden`);
    if (end) {
      real = await p.ev(`const b=document.querySelector('#appTour [data-real]');return !!b&&!b.hidden`);
      break;
    }
    if (guard === 13) check(false, `${tag}: the chapter reaches its end`);
    await p.ev(`document.querySelector('#appTour [data-next]').click()`);
  }
  // In a band with examples the chapter is on them; in a full band, never.
  const vb = await p.ev(`return document.querySelectorAll('.vbchip').length`);
  if (band === 'vol') check(vb === 0, `${tag}: a full band sees no example`, vb);
  const to = reqs.length;
  if (real) {
    const label = nl['tour.cardReal'].replace('{action}', nl[`tour.${id}Real`]);
    check(await p.ev(`return document.querySelector('#appTour [data-real]').textContent`) === label, `${tag}: the end offers "${label}"`);
    await p.ev(`document.querySelector('#appTour [data-real]').click()`);
    await sleep(1500);
    const ok = await p.until(`return document.readyState==='complete'&&!document.querySelector('#appTour')&&!document.querySelector('.vbchip,#vbStrip,[data-vb-frame]')&&document.body.dataset.ready==='1'&&(${REAL[id]})`, 15000);
    check(!!ok, `${tag}: Nu echt opens the real action, no example left`, ok ? undefined : await p.ev(`return [location.pathname,document.activeElement?.id,!!document.querySelector('#appTour'),document.querySelectorAll('.vbchip,#vbStrip').length,[...document.querySelectorAll('dialog[open]')].map(d=>d.id)]`));
    if (shots) await p.shot(`${shots}/muziek-${band}-${w}-${id}-echt.png`);
    // Close what it opened.
    await p.ev(`for(const d of document.querySelectorAll('dialog[open]'))d.close();document.querySelector('.pop')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  } else {
    // Without songs there is no sheet to open and nothing to put on the worklist.
    check(band === 'leeg' && ['liedblad', 'oefenen'].includes(id), `${tag}: the end offers Nu echt`);
    await p.ev(`document.querySelector('#appTour [data-next]')?.click()`);
    await p.until(`return !document.querySelector('#appTour')`, 8000);
  }
  await sleep(500);
  // After the chapter the app is itself again (presence resumes): only no example and no other host.
  const bad = [...wrong(from, band === 'vol', to),
    ...reqs.slice(to).filter(r => /9007199254740\d{3}/.test(r.url) || !/^(data|blob):/.test(r.url) && new URL(r.url).origin !== origin).map(r => 'after: ' + r.method + ' ' + r.url)];
  check(!bad.length, `${tag}: the network stays silent (no write but the tour's own, no example id, no other host, no media but the tour's sound)`, bad.slice(0, 8));
  const refused = await p.ev(`return window.__blocked.splice(0)`);
  check(!refused.length, `${tag}: no write is refused on the way (every try is answered in the page)`, refused);
  check(await p.ev(`return window.__mic===0&&![...document.querySelectorAll('iframe')].some(f=>f.src&&!f.src.startsWith(location.origin))`), `${tag}: no microphone and no player from outside`);
}

try {
  // ---------- an empty band: the examples ----------
  const a = await page(base);
  await a.size(390, 844);
  await a.join(empty, 'Merel');
  await watch(a);
  check(await a.ev(`return (await (await fetch('/api/songs')).json()).length===0`), 'the empty band starts without songs');
  for (const w of [390, 1440]) {
    await a.size(w, w < 700 ? 844 : 900);
    for (const id of ORDER) await chapter(a, id, w, 'leeg');
  }
  // Nothing of a chapter reached the band.
  const left = await a.ev(`const s=await (await fetch('/api/songs')).json(),r=await (await fetch('/api/recordings')).json();return [s.length,r.length]`);
  check(left[0] === 0 && left[1] === 0, 'after every chapter the empty band still has no song and no recording', left);

  // ---------- a full band: the sample songs and a set ----------
  const b = await page(base);
  await b.size(390, 844);
  await b.join(full, 'Joris');
  const post = (path, body) => b.ev(`const r=await fetch(${JSON.stringify(path)},{method:'POST',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${JSON.stringify(JSON.stringify(body ?? {}))}});return r.status`);
  check([200, 201].includes(await post('/api/songs/samples')), 'the full band takes the sample songs');
  check([200, 201].includes(await post('/api/threads', { kind: 'add', title: 'Wilgenlaan', artist: 'De Vossen', link: '', text: '' })), 'a suggestion of its own');
  const songs = await b.ev(`return (await fetch('/api/songs')).json()`);
  check([200, 201].includes(await post('/api/setlists', { name: 'Kroeg', items: songs.filter(s => s.status !== 'suggestie').slice(0, 3).map(s => ({ song: s.id })) })), 'a set');
  check([200, 201].includes(await post('/api/practice/work', { song: songs[0].id, section: '' })), 'and a song on Joris\'s worklist');
  await watch(b);
  for (const w of [390, 1440]) {
    await b.size(w, w < 700 ? 844 : 900);
    for (const id of ORDER) await chapter(b, id, w, 'vol');
  }
  const after = await b.ev(`return (await fetch('/api/songs')).json()`);
  check(JSON.stringify(after.map(s => [s.id, s.status, s.rev])) === JSON.stringify(songs.map(s => [s.id, s.status, s.rev])), 'the full band\'s songs are as they were', [songs.length, after.length]);
} catch (e) { finish(e) }
finish();
