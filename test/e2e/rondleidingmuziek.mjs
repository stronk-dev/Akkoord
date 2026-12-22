// The tour's music chapters (I20 design §3 chapters 2–7, row F12): Liedjes
// erin, Het liedblad, Thuis oefenen, Samen kiezen, De set en het podium,
// Opnemen en terugluisteren. PROBE: until the chapters exist this script
// dumps what each screen shows (empty band with examples, full band) so the
// chapters can anchor on the real controls; it fails because no chapter is
// in the book.
// usage: node test/e2e/rondleidingmuziek.mjs <base> <invite (empty band)> <invite (full band)>
import { page, check, finish, sleep } from './cdp.mjs';
import { mkdirSync, appendFileSync } from 'node:fs';
const shots = process.env.E2E_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const log = line => { console.log(line); if (shots) appendFileSync(shots + '/probe.txt', line + '\n') };

const [base, empty, full] = process.argv.slice(2);
const B = 9007199254740000, EX = { zomerregen: B + 1, kortjakje: B + 2, susanna: B + 3, nachtbus: B + 4, lantaarn: B + 6, set: B + 101, session: B + 301, take1: B + 302 };
const inApp = (p, path) => p.ev(`const a=document.createElement('a');a.href=${JSON.stringify(path)};document.body.append(a);a.click();a.remove()`);
const start = (p, needs) => p.ev(`dispatchEvent(new CustomEvent('akkoord-tour-mock',{detail:{start:${JSON.stringify(needs)}}}))`);
const DUMP = `const vis=e=>e.getClientRects().length&&getComputedStyle(e).visibility==='visible';
  const name=e=>e.tagName.toLowerCase()+(e.id?'#'+e.id:'')+(e.className&&typeof e.className==='string'?'.'+e.className.trim().split(/\\s+/).slice(0,3).join('.'):'')
    +[...e.attributes].filter(a=>a.name.startsWith('data-')&&a.name!=='data-tip'&&a.name!=='data-i18n-tip').map(a=>'['+a.name+(a.value&&a.value.length<30?'='+a.value:'')+']').join('');
  const roots=[...document.querySelectorAll('.view.active, dialog[open], .pop, #dock, header.top, #insp:not([hidden])')];
  const out=[];
  for(const r of roots)for(const e of r.querySelectorAll('button, a.btn, [role=tab], [data-tour], select, input, .stw, h1, h2, h3, li[data-id], [data-k]')){
    if(!vis(e))continue;const b=e.getBoundingClientRect();
    out.push(name(e)+' "'+(e.textContent||e.getAttribute('aria-label')||'').replace(/\\s+/g,' ').trim().slice(0,40)+'" @'+[b.left,b.top,b.width,b.height].map(Math.round).join(','));
  }
  return location.pathname+' :: '+out.slice(0,140).join(' | ')`;
async function dump(p, label) {
  await sleep(1500);
  log(`PROBE ${label} :: ` + await p.ev(DUMP).catch(e => 'ERR ' + e.message));
}
const post = (p, path, body, method = 'POST') => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${JSON.stringify(JSON.stringify(body ?? {}))}});return [r.status, await r.text().then(t=>t.slice(0,300))]`);

try {
  const a = await page(base);
  await a.size(390, 844);
  await a.join(empty, 'Merel');
  for (const w of [390, 1440]) {
    await a.size(w, w < 700 ? 844 : 900);
    await a.go('/');
    await inApp(a, '/liedjes'); await dump(a, `${w} empty liedjes`);
    await a.ev(`document.getElementById('sAdd')?.click()`); await dump(a, `${w} empty + Liedje menu`);
    await a.ev(`document.querySelector('.pop.ctx')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
    await start(a, ['songs', 'sheet', 'worklist', 'set', 'session']);
    for (const [label, path] of [['ex liedjes', '/liedjes'], ['ex nachtbus', '/liedjes/' + EX.nachtbus], ['ex kortjakje', '/liedjes/' + EX.kortjakje], ['ex lantaarn', '/liedjes/' + EX.lantaarn],
      ['ex oefenen', '/oefenen'], ['ex setlijsten', '/setlijsten'], ['ex set', '/setlijsten/' + EX.set], ['ex opnames', '/opnames'], ['ex take', '/opnames/' + EX.take1]]) {
      await inApp(a, path); await dump(a, `${w} ${label}`);
    }
    await inApp(a, '/liedjes/' + EX.kortjakje); await sleep(1200);
    await a.ev(`document.querySelector('#sInfo')?.offsetWidth?document.querySelector('#sInfo').click():document.querySelector('.view.active .objhead .objmore')?.click()`); await dump(a, `${w} ex kortjakje more menu`);
    await a.ev(`document.querySelector('.pop.ctx')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
    await a.ev(`document.querySelector('#sLinks [data-play]')?.click()`); await dump(a, `${w} ex kortjakje after Meespelen`);
    await a.ev(`document.getElementById('sUp')?.click()`); await sleep(500);
    log(`PROBE ${w} sUp :: ` + JSON.stringify(await a.ev(`return [document.getElementById('sKeyT')?.textContent, document.getElementById('sMine')?.hidden, document.getElementById('vbStrip')?.textContent]`)));
  }
  // ---- a full band: the sample songs, a set ----
  const b = await page(base);
  await b.size(390, 844);
  await b.join(full, 'Joris');
  log('PROBE samples ' + JSON.stringify(await post(b, '/api/songs/samples')));
  const songs = await b.ev(`return (await fetch('/api/songs')).json()`);
  log('PROBE songs ' + JSON.stringify(songs.map(s => [s.id, s.title, s.status])));
  log('PROBE set ' + JSON.stringify(await post(b, '/api/setlists', { name: 'Kroeg', items: songs.slice(0, 3).map(s => ({ song: s.id })) })));
  log('PROBE practice ' + JSON.stringify(await b.ev(`return (await fetch('/api/practice')).json().then(j=>JSON.stringify(j).slice(0,600))`)));
  log('PROBE recs ' + JSON.stringify(await b.ev(`return (await fetch('/api/recordings')).json().then(j=>JSON.stringify(j).slice(0,800))`)));
  const sets = await b.ev(`return (await fetch('/api/setlists')).json()`);
  for (const w of [390, 1440]) {
    await b.size(w, w < 700 ? 844 : 900);
    await b.go('/');
    for (const [label, path] of [['full liedjes', '/liedjes'], ['full song', '/liedjes/' + songs[0]?.id], ['full oefenen', '/oefenen'], ['full setlijsten', '/setlijsten'], ['full set', '/setlijsten/' + sets[0]?.id], ['full opnames', '/opnames']]) {
      await inApp(b, path); await dump(b, `${w} ${label}`);
    }
  }
  check(false, 'the music chapters are in the book (red until F12)');
} catch (e) { finish(e) }
finish();
