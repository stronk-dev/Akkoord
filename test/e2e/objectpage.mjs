// Browser test of object pages on a phone (U90, UX "Object pages on a phone"):
//   - at 390 and 360 the session page and a take drop the global top bar for
//     one compact object header: back, the title, and ⋯ (a bottom sheet);
//   - the header collapses to its title row on scroll and returns at the top;
//   - the recording comes first: play, position and chapters/takes take at
//     least 60% of the first screen; one back control, no duplicate back links;
//   - ⋯ holds the secondary actions as a bottom sheet;
//   - a take of a song offers "Op mijn werklijst": the song lands on the
//     member's werklijst (step 6 back to step 3);
//   - at 1440 the top bar stays and nothing changes.
// usage: node test/e2e/objectpage.mjs <base> <newDemoband> <bin> <db>
import { mkdirSync, writeFileSync } from 'node:fs';
import { page, check, finish, sleep } from './cdp.mjs';
import { seedDemo } from './demo-band.mjs';

const [BASE, NEW, BIN, DB] = process.argv.slice(2);
const SHOTS = process.env.E2E_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const shot = async (p, name) => { if (SHOTS) { await sleep(300); await p.shot(`${SHOTS}/objectpage-${name}.png`) } };
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);

// The first screen: the top bar, the object header, the back controls and how much of
// the screen (above the phone bar) the recording takes from where it starts.
const MEASURE = `const shown=e=>{if(!e)return false;const r=e.getBoundingClientRect();if(!r.width||!r.height)return false;const s=getComputedStyle(e);return s.visibility!=='hidden'&&s.display!=='none'&&!e.closest('[hidden]')};
  const top=document.querySelector('header.top'), bar=document.querySelector('nav.rail');
  const topH=shown(top)?Math.round(top.getBoundingClientRect().bottom):0;
  const barTop=shown(bar)?Math.round(bar.getBoundingClientRect().top):innerHeight;
  const view=document.querySelector('.view.active');
  const backs=[...view.querySelectorAll('a,button')].filter(e=>shown(e)&&e.getBoundingClientRect().top<barTop&&e.querySelector('svg path[d="M15 5l-7 7 7 7"]')).map(e=>(e.getAttribute('aria-label')||e.textContent.trim()).slice(0,30));
  const rec=document.getElementById('rnRec');
  const rr=shown(rec)?rec.getBoundingClientRect():null;
  const recTop=rr?Math.round(Math.max(rr.top,topH)):innerHeight;
  const recBottom=rr?Math.round(Math.min(rr.bottom,barTop)):innerHeight;
  const wave=[...document.querySelectorAll('#rnRec canvas, #rnRec .rwave')].find(shown);
  const play=[...document.querySelectorAll('#rnRec [data-a=play], #rnRec #rPlay, #rnRec .rn-play')].find(e=>shown(e)&&e.getBoundingClientRect().bottom<=barTop);
  const oh=document.querySelector('.view.active .objhead');
  return {w:innerWidth,h:innerHeight,topH,barTop,backs,recTop,recBottom,
    contentShare:Math.round(100*Math.max(0,barTop-recTop)/innerHeight),
    playerShare:Math.round(100*Math.max(0,recBottom-recTop)/innerHeight),
    waveTop:wave?Math.round(wave.getBoundingClientRect().top):null,
    waveShare:wave?Math.round(100*Math.max(0,barTop-Math.max(wave.getBoundingClientRect().top,topH))/innerHeight):0,
    playVisible:!!play,
    objhead:shown(oh)?Math.round(oh.getBoundingClientRect().height):0,
    title:document.title}`;
const measure = p => p.ev(MEASURE);
const settle = async p => { await sleep(500); await p.until(`const n=document.body.innerHTML.length;await new Promise(r=>setTimeout(r,250));return document.body.innerHTML.length===n`, 5000) };

const writeJson = (name, v) => { if (SHOTS) writeFileSync(`${SHOTS}/objectpage-${name}.json`, JSON.stringify(v, null, 1)) };
const sheet = async (p, want) => {
  await p.click('.view.active .objhead .objmore');
  const r = await p.until(`const m=document.querySelector('.pop.sheet[role=menu]');if(!m)return false;const b=m.getBoundingClientRect();
    return {labels:[...m.querySelectorAll('[role=menuitem]')].map(x=>x.querySelector('.mi-l').firstChild.textContent.trim()),heads:[...m.querySelectorAll('.ctxh')].map(x=>x.textContent),bottom:Math.round(b.bottom),h:innerHeight}`);
  await p.ev(`document.querySelector('.pop.sheet [role=menuitem]')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  await p.until(`return !document.querySelector('.pop.sheet')`);
  return r && want.every(w => r.labels.some(l => l.startsWith(w))) ? r : (console.log('sheet', JSON.stringify(r)), false);
};

try {
  const A = await page(BASE);
  await A.size(1440, 900);
  const demo = await seedDemo(A, BASE, NEW, BIN, DB);
  // A published take of Zomerregen from an earlier night, and Zomerregen off the werklijst.
  const list = (await call(A, 'GET', '/api/recordings')).j ?? [];
  const take = list.find(r => r.take && r.song === demo.song);
  check(take, 'setup: a published take of Zomerregen', list.length);
  for (const w of (await call(A, 'GET', '/api/practice')).j.work.filter(w => w.song === demo.song)) await call(A, 'DELETE', `/api/practice/work/${w.id}`);
  const results = {};
  for (const [w, h] of [[390, 844], [360, 740]]) {
    await A.size(w, h);
    // ---- the session: header, player first, one back, ⋯ sheet, collapse on scroll ----
    await A.go(`/opnames/sessie/${demo.night}`);
    check(await A.until(`return !!document.querySelector('#vRec.active #rnRec:not([hidden]) #rCanvas')`, 9000), `${w}: the session page opens with its recording`);
    await settle(A);
    const s = results[`session-${w}`] = await measure(A);
    await shot(A, `session-${w}`);
    check(!s.topH && s.objhead > 0 && /Repetitie/.test(await A.ev(`return document.querySelector('.view.active .objtitle').textContent`)), `${w}: session: no top bar, the object header names the session`, s);
    check(s.backs.length === 1, `${w}: session: one back control`, s.backs);
    check(s.contentShare >= 60 && s.playVisible && s.waveTop < s.barTop - 150, `${w}: session: the recording starts the page (content ${s.contentShare}%) with play and its chapter waveform`, s);
    check(await A.ev(`return document.querySelector('#rnBody .rtime')?.checkVisibility()&&document.querySelector('#rnBody .rtime').getBoundingClientRect().bottom<document.querySelector('nav.rail').getBoundingClientRect().top`), `${w}: session: the position shows on the first screen`);
    check(await sheet(A, ['Takes beoordelen', 'Archiveren', 'Downloaden', 'Ook voor aanhang']), `${w}: session: ⋯ opens a bottom sheet with the session's and the recording's actions`);
    await A.ev(`document.querySelector('#vRec .recm').scrollTop=400`);
    const scrolled = `const o=document.querySelector('.view.active .objhead'),r=document.querySelector('#vRec .recm'),v=document.getElementById('vRec');
      return {min:o.classList.contains('min'),sub:o.querySelector('.objsub').checkVisibility(),top:Math.round(o.getBoundingClientRect().top),recm:[r.scrollTop,r.scrollHeight,r.clientHeight],view:[v.scrollTop,v.scrollHeight,v.clientHeight]}`;
    check(await A.until(`const s=(()=>{${scrolled}})();return s.min&&!s.sub&&s.top>=0&&s.top<4`), `${w}: session: on scroll the header stays as one title row`, await A.ev(scrolled));
    await A.ev(`document.querySelector('#vRec .recm').scrollTop=0`);
    check(await A.until(`return !document.querySelector('.view.active .objhead').classList.contains('min')`), `${w}: session: back at the top the meta line returns`);
    // Opened directly (no app page behind it): back goes to Sessies.
    await A.click('.view.active .objhead .objback');
    check(await A.until(`return location.pathname.endsWith('/sessies')&&getComputedStyle(document.querySelector('header.top')).display!=='none'`), `${w}: session: back (opened directly) goes to Sessies, with the top bar again`);

    // ---- a take: header, player, Op mijn werklijst, back to where you came from ----
    await A.go(`/opnames/sessie/${demo.night}`);
    await A.until(`return !!document.querySelector('#vRec.active .objhead')`);
    await A.ev(`history.pushState(null,'','/opnames/${take.id}');dispatchEvent(new PopStateEvent('popstate'))`);
    check(await A.until(`return !!document.querySelector('#vRec.active #rnRec:not([hidden]) #rCanvas')&&/Zomerregen/.test(document.querySelector('.view.active .objtitle')?.textContent)`, 9000), `${w}: the take opens with its player`);
    await settle(A);
    const t = results[`take-${w}`] = await measure(A);
    await shot(A, `take-${w}`);
    check(!t.topH && t.backs.length === 1, `${w}: take: no top bar, one back control`, t);
    check(t.contentShare >= 60 && t.playVisible, `${w}: take: the player starts the page (content ${t.contentShare}%) with play`, t);
    const prac = '#rnBody [data-a=practiceTake]';
    check(await A.ev(`const b=document.querySelector('${prac}');b?.scrollIntoView({block:'nearest'});return b?.checkVisibility()&&/Op mijn werklijst/.test(b.textContent)`), `${w}: take: Op mijn werklijst is a visible action`);
    check(await sheet(A, ['Take bewerken', 'Downloaden']), `${w}: take: ⋯ holds the take's other actions`);
    if (w === 390) {
      await A.click(prac);
      check(await A.until(`return (await (await fetch('/api/practice')).json()).work.some(x=>x.song===${demo.song})`), 'take: Op mijn werklijst puts the song on my werklijst');
      check(await A.until(`return [...document.querySelectorAll('.toast,#toast,[role=status]')].some(e=>/werklijst/.test(e.textContent))`), 'take: a toast says so, with a way to Oefenen');
    }
    await A.click('.view.active .objhead .objback');
    check(await A.until(`return location.pathname.endsWith('/opnames/sessie/${demo.night}')`), `${w}: take: back returns to the session it was opened from`);
  }
  // ---- 1440: the top bar stays, no object header, Op mijn werklijst on the take ----
  await A.size(1440, 900);
  await A.go(`/opnames/${take.id}`);
  check(await A.until(`return !!document.querySelector('#vRec.active #rnRec:not([hidden]) #rCanvas')`, 9000), '1440: the take opens');
  await settle(A);
  results['take-1440'] = await measure(A);
  await shot(A, 'take-1440');
  check(results['take-1440'].topH > 0 && !results['take-1440'].objhead, '1440: the top bar stays and no object header shows', results['take-1440']);
  check(await A.ev(`return !!document.querySelector('#rnBody [data-a=practiceTake]')?.checkVisibility()`), '1440: Op mijn werklijst shows on the take');
  await A.go(`/opnames/sessie/${demo.night}`);
  check(await A.until(`return !!document.querySelector('#vRec.active #rnHead .rnhead')?.checkVisibility()&&!!document.querySelector('.sessBack')?.checkVisibility()`, 9000), '1440: the session keeps its own header and Sessies link');
  results['session-1440'] = await measure(A);
  await shot(A, 'session-1440');
  writeJson('measure', results);
  console.log('measure ' + JSON.stringify(results));
  finish();
} catch (e) {
  finish(e);
}
