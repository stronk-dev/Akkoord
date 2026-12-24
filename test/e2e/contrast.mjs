// Browser test of text contrast (WCAG 2.1 AA, 1.4.3): every visible text on
// the main pages of a band, the public pages and the landing page reaches
// 4.5:1 (3:1 for large text) against what lies under it, in the light and
// the dark theme, at 1440 and 390 px. The measurement is the audit crawler's
// own probe (audit-checks.mjs: text colour with opacity over the first opaque
// backgrounds up the tree), so this script and the crawler agree on a finding.
//   - the counters on the rail and in the header (white on the accent),
//     the planner's availability words and the faded rows of a quiet event,
//     the selected Overleg channel, Prikbord kinds, primaries and links that
//     look like buttons on /over and /uitagenda: the causes the audit found;
//   - the hatched optie chips (planner legend and cells, the day's state,
//     Ik → Agenda): every stripe under the words counts (O21 review);
//   - the logo keeps the brand accent and is not text over a fill.
// usage: node test/e2e/contrast.mjs <baseURL> <newDemoband> <bin> <db>
import { page, check, finish, sleep } from './cdp.mjs';
import { seedDemo } from './demo-band.mjs';
import { PROBE } from './audit-checks.mjs';

const [base, invite, bin, db] = process.argv.slice(2);
// Every sample, not only the crawler's first eight.
const PROBE_ALL = PROBE.replace('OUT.contrast.length<8', 'OUT.contrast.length<60');

async function measure(p, label, path, ready) {
  await p.go(path);
  check(await p.until(ready, 9000), `${label}: the page opens`, await p.ev(`return location.pathname`));
  await p.ev(`await document.fonts.ready`);
  await sleep(400);
  const r = await p.ev(PROBE_ALL);
  const seen = new Set();
  for (const c of r.contrast) {
    const k = c.el.replace(/\s*".*$/, '') + ' ' + c.fg;
    if (seen.has(k)) continue;
    seen.add(k);
    check(false, `${label}: ${c.el} ${c.ratio}:1 (${c.fg}) “${c.text}”`);
  }
  check(r.contrastChecked > 5 && r.contrast.length === 0, `${label}: every text reaches AA (${r.contrastChecked} measured, ${r.contrast.length} below)`);
}

async function run() {
  const p = await page(base);
  const { song, set, rehearsal, gig } = await seedDemo(p, base, invite, bin, db);
  // Two held dates (optie, hatched) this week: a rehearsal on the blue fill
  // and a gig on the action red, so the stripes under white words are measured.
  await p.ev(`const d=n=>{const x=new Date();x.setDate(x.getDate()+n);return x.getFullYear()+'-'+String(x.getMonth()+1).padStart(2,'0')+'-'+String(x.getDate()).padStart(2,'0')};
    for(const [n,kind] of [[1,'repetitie'],[3,'optreden']])await fetch('/api/planner/events',{method:'POST',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({day:d(n),part:'avond',kind,start:'20:00',place:'De Kelder',state:'optie'})})`);
  const take = (await p.ev(`return (await (await fetch('/api/recordings')).json())`)).find(r => r.take && r.song === song)?.id;
  const view = id => `const v=document.getElementById('${id}');return !!v&&v.classList.contains('active')&&v.innerText.trim().length>20`;
  const band = [
    ['Vandaag', '/', view('vToday')],
    ['Liedjes', '/liedjes', view('vSongs')],
    ['Liedje', `/liedjes/${song}`, `return !!document.getElementById('sTitle')?.textContent.trim()&&!!document.querySelector('#pages *')`],
    ['Setlijst', `/setlijsten/${set}`, `return document.querySelector('.view.active')?.innerText.trim().length>20`],
    ['Planner', '/planner', `return !!document.querySelector('.view.active .pp, .view.active .pday')`],
    ['Afspraak', `/afspraak/${rehearsal ?? gig}`, `return document.querySelector('.view.active')?.innerText.trim().length>20`],
    ['Agenda', '/agenda', view('vAgenda')],
    ['Oefenen', '/oefenen', `return !!document.getElementById('prGrips')`],
    ['Overleg', '/overleg', `return !!document.querySelector('#vTalk .tkside .tch, #tConv li[data-c]')`],
    ['Opnames', '/opnames', `return !!document.querySelector('#rList .rl-sh, #rList li, #rList .rs-row')`],
    ['Take', `/opnames/${take}`, `return document.getElementById('vRec')?.classList.contains('active')&&!!document.querySelector('#vRec button')`],
    ['Band', '/band', `return document.querySelector('.view.active')?.innerText.trim().length>20`],
    ['Band → Leden', '/band/leden', `return document.querySelector('.view.active')?.innerText.trim().length>20`],
    ['Bandpagina', '/band/bandpagina', `return document.querySelector('.view.active')?.innerText.trim().length>20`],
    ['Ik → Mijn agenda', '/ik/agenda', `return document.querySelector('.view.active')?.innerText.trim().length>20`],
    ['Muzikantkaart', '/ik/muzikantkaart', `return document.querySelector('.view.active')?.innerText.trim().length>20`],
    ['Scene → Spelen', '/scene/spelen', `return document.querySelector('.view.active')?.innerText.trim().length>20`],
    ['Prikbord', '/scene/prikbord', `return document.querySelector('.view.active')?.innerText.trim().length>20`],
    ['Over', '/over', `return document.querySelector('.view.active')?.innerText.trim().length>20`],
    ['Uitagenda', '/uitagenda', `return document.body.innerText.trim().length>20`],
  ];
  const out = await page(base); // signed out: the landing page and the public agenda
  const outside = [
    ['Landing', '/', `return !!document.querySelector('.lnd')&&document.body.innerText.trim().length>20`],
    ['Uitagenda signed out', '/uitagenda', `return document.body.innerText.trim().length>20`],
  ];
  for (const theme of ['light', 'dark']) for (const [w, h] of [[1440, 900], [390, 844]]) {
    for (const q of [p, out]) {
      await q.size(w, h);
      await q.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
    }
    for (const [label, path, ready] of band) await measure(p, `${label} ${w} ${theme}`, path, ready);
    for (const [label, path, ready] of outside) await measure(out, `${label} ${w} ${theme}`, path, ready);
  }
}
try { await run(); finish() } catch (e) { finish(e) }
