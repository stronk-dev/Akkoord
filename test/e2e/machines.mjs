// Beheer → Machines (M10a, UX §4ac): one page, one model. The admin first
// sees only Deze server: one summary line, one card with its checklist, and
// every kind that stays on it says once why. A linked machine (fakemachine
// .mjs, real mutual TLS) gets the same card; ticking a kind there keeps
// Deze server ticked as the reserve, with its delay in Deze server's row.
// The overview matrix appears with a second machine (a table at 1440, a
// list at 390). Unticking the last holder of a kind is refused, unticking
// Deze server while no machine can take the kind asks first. A pause shows
// in the summary with what happens meanwhile; Overzicht shows the same line.
// Sizes are decimal and say "vrij op schijf". The old role cards, "Wat
// draait waar" and "Gekoppelde machines" are gone. A machine on another
// network (E66): Machine toevoegen names each listener address by its
// network and checks it answers; `akkoord machine -check`, run with the
// code, reaches it without using the code, and the dialog hears it; an
// expired code is reached and refused. 1440 and 390 px.
// usage: node test/e2e/machines.mjs <baseURL> <setup invite> <akkoord binary> <db>   (see run.sh)
import { mkdirSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { page, check, finish, sleep } from './cdp.mjs';
import { fakeMachine } from './fakemachine.mjs';
const [base, invite, bin, db] = process.argv.slice(2);
const sql = q => execFileSync('sqlite3', ['-cmd', '.timeout 5000', db, q], { encoding: 'utf8' }).trim();
const shots = process.env.E2E_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const card = id => `#admMachineCards [data-machine="${id}"]`;
const row = (id, sub) => `${card(id)} [data-row="${sub}"]`;
const summary = `return document.querySelector('#admMachSummary span')?.textContent||''`;
const fits = `return vAdmin.scrollWidth<=vAdmin.clientWidth+1&&[...document.querySelectorAll('#admMachines,#admMachines .admcard,#admMachines button,#admMachines select,#admMachines label,#admOverview table,#admOverview li,#admMove')]
  .every(e=>{const r=e.getBoundingClientRect();return !r.width||(r.right<=innerWidth+1&&r.left>=0&&e.scrollWidth<=e.clientWidth+1)})`;

let machine;
// The cards redraw while a placement settles: tap a row's box once it is there.
const tapWhenThere = (p, sel) => p.until(`const e=document.querySelector(${JSON.stringify(sel)});if(!e)return false;e.click();return true`, 10000);
try {
  const p = await page(base);
  await p.join(invite, 'Anna');
  execFileSync(bin, ['admin', 'grant', '-account', sql('SELECT min(id) FROM accounts'), '-data', db]);

  // ---- J1: only Deze server ----
  await p.go('/beheer?tab=machines');
  check(await p.until(`return document.querySelector('#admMachSummary span')?.textContent==='Alles draait op deze server.'`, 10000), 'the summary: everything runs on this server', await p.ev(summary));
  check(await p.ev(`const cs=[...document.querySelectorAll('#admMachineCards [data-machine]')];return cs.length===1&&cs[0].dataset.machine==='app'&&cs[0].hasAttribute('data-builtin')&&cs[0].querySelector('h4').textContent.includes('Deze server')&&cs[0].querySelector('.admpill').textContent==='Verbonden'`),
    'one card: Deze server, as a machine, connected');
  check(await p.ev(`return document.getElementById('admOverview').hidden`), 'no overview with one machine: the card says it all');
  check(await p.ev(`return !document.querySelector('${row('app', 'class:db')} input')&&document.querySelector('${row('app', 'class:db')}').hasAttribute('data-fixed')&&document.querySelector('${row('app', 'class:db')} [data-why]').textContent.startsWith('Altijd hier')`),
    'Bewaren: database and keys, always here, as a sentence without a control');
  check(await p.ev(`return !document.querySelector('#admMachines input:disabled,#admMachines select:disabled,#admMachines button:disabled,#admMachines option:disabled')`), 'no disabled control anywhere on the machines page');
  const why = sub => p.ev(`return document.querySelector('${row('app', sub)} [data-why]')?.textContent||''`);
  check((await why('job:probe')).includes('altijd eerst hier binnenkomt') && (await why('job:mclean')).includes('locatiegegevens uit foto’s en video’s'),
    'the two kinds that stay here say once why', await p.ev(`return [...document.querySelectorAll('${card('app')} [data-why]')].map(e=>e.textContent)`));
  check(await p.ev(`return [...document.querySelectorAll('${card('app')} [data-row^="job:"][data-fixed]')].map(r=>r.dataset.row).sort().join()==='job:mclean,job:probe'&&
    !/Nu alleen hier/.test(document.querySelector('${card('app')}').textContent)`),
    'only Locatie weghalen and Duur en formaat lezen are fixed; video copies, preparation and timing can move',
    await p.ev(`return [...document.querySelectorAll('${card('app')} [data-fixed]')].map(r=>r.dataset.row)`));
  check(await p.ev(`return !document.querySelector('${row('app', 'job:parts')} input')&&document.querySelector('${row('app', 'job:parts')} [data-why]').textContent.includes('geen Partijen-model')`),
    'Partijen: cannot, with the reason and who can');
  check(await p.ev(`return document.querySelectorAll('${card('app')} [data-why]').length===new Set([...document.querySelectorAll('${card('app')} [data-why]')].map(e=>e.closest('[data-row]').dataset.row)).size`), 'one reason per row');
  check(await p.ev(`const t=document.querySelector('${card('app')} [data-space]')?.textContent||'';return /^\\d+(,\\d)? (kB|MB|GB|TB) vrij op schijf/.test(t)&&!/[KMGT]iB/.test(document.getElementById('admMachines').textContent)`),
    'sizes are decimal and say vrij op schijf', await p.ev(`return document.querySelector('${card('app')} [data-space]')?.textContent`));
  check(await p.ev(`return !document.querySelector('#admCompute,#admMirror,#admPlacement,#admLinked,#admThis,#admWhere,[data-where-rows]')&&
    !/Wat draait waar|Gekoppelde machines|Wat staat waar|Bewerkingen op machines|Opslag op een machine|terugval|Bewerkingsmachine|werker|Wacht op capaciteit|Eerste meting loopt/i.test(document.getElementById('admMachines').textContent)`),
    'the old role cards, Wat draait waar and Gekoppelde machines are gone');
  check(await p.until(`const b=document.querySelector('#admMove #admStorage');return b?.querySelector('[data-durable]')?.textContent.includes('Partijen')&&b.querySelector('[data-space]')?.textContent.includes('reserve')`), 'permanent bytes and remaining reserve before a machine is linked');
  check(await p.ev(`return !!document.querySelector('#admMove #admStorage')&&!document.querySelector('#admMove [name=policy],#admMove #admCatWhere')&&!!document.querySelector('#admAllJobs')&&!document.querySelector('#admJobs')`),
    'Verplaatsen shows progress only, no choices; links to the one job list');
  check(await p.until(`return !!document.querySelector('${card('app')} [data-machine-jobs=app]')`),
    'Taken on Deze server\'s card');
  // The last holder of a kind cannot be unticked.
  check(await p.ev(`return (await (await fetch('/api/admin/machines/app/duties',{method:'PUT',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({subject:'job:peaks',on:false})})).json()).reason==='last'`),
    'the API refuses to take the last holder away');
  await tapWhenThere(p, `${row('app', 'job:peaks')} input`);
  check(await p.until(`return (document.getElementById('toast')?.textContent||'').includes('Niemand anders doet dit')&&document.querySelector('${row('app', 'job:peaks')} input')?.checked`, 8000),
    'unticking the last holder: refused in words, still ticked');
  check(await p.ev(`return (await fetch('/api/admin/machines/app/duties',{method:'PUT',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({subject:'job:probe',on:false})})).status===409`),
    'a fixed kind cannot be unticked');
  if (shots) for (const [w, h] of [[1440, 900], [390, 844]]) { await p.size(w, h); await p.ev(`document.getElementById('admMachines').scrollIntoView({block:'start',behavior:'instant'})`); await sleep(200); await p.shot(`${shots}/machines-only-app-${w}.png`) }
  await p.size(1440, 900);

  // Measure the checklists themselves. A full-width header can mask an unused card track.
  for (const [w,h] of [[1366,768],[1440,900],[1536,864],[1920,1080],[390,844],[320,640]]) {
    await p.size(w,h);
    const layout = await p.ev(`const grid=document.getElementById('admMachineCards');
      const host=grid.querySelector('[data-builtin]'), rect=host.getBoundingClientRect();
      const [a,b]=[...host.querySelectorAll('[data-duties] fieldset')].map(e=>e.getBoundingClientRect());
      return {gap:Math.round(grid.clientWidth-rect.width),
        beside:b.left>=a.right && Math.abs(a.top-b.top)<2,
        stacked:b.top>=a.bottom && Math.abs(a.left-b.left)<2,
        fit:host.scrollWidth<=host.clientWidth+1 && rect.right<=innerWidth+1}`);
    check(layout && Math.abs(layout.gap)<=1 && layout.fit && (w>=1366 ? layout.beside : layout.stacked),
      `${w}: the sole server uses the card area and its checklists fit`,layout);
  }
  await p.size(1440,900);

  // ---- J2: a linked machine with the same card ----
  machine = fakeMachine(bin, db, 'kelder', ['parts', 'peaks', 'proxy', 'rlow', 'mstream']);
  await machine.ready();
  const kid = machine.id;
  await p.go('/beheer?tab=machines');
  check(await p.until(`return !!document.querySelector('${card(kid)}')&&document.querySelectorAll('#admMachineCards [data-machine]')[0].dataset.machine==='app'`, 10000),
    'kelder gets a card, after Deze server');
  check(await p.ev(`const [a,b]=[...document.querySelectorAll('#admMachineCards [data-machine]')].map(e=>e.getBoundingClientRect());
    return b.left>=a.right && Math.abs(a.top-b.top)<2 && b.right<=innerWidth+1`),
    'with two machines the two cards can be compared side by side');
  check(await p.ev(`const c=document.querySelector('${card(kid)}');return c.querySelector('[data-idle]')?.textContent.includes('Doet nog niets')&&
    [...c.querySelectorAll('[data-duty]')].every(i=>!i.checked)&&!!c.querySelector('[data-duty="job:peaks"]')&&!!c.querySelector('[data-duty="job:rlow"]')&&!!c.querySelector('[data-duty="job:mstream"]')&&
    !c.querySelector('[data-row="job:mclean"],[data-row="job:probe"]')&&
    c.querySelector('[data-row="class:catalogue"] [data-why]')?.textContent.includes('geen catalogusmap')`),
    'its checklist: nothing ticked, what it offers (video copies too), no kind that stays on Deze server, and why it cannot keep the catalogue',
    await p.ev(`return document.querySelector('${card(kid)}')?.textContent`));
  check(await p.ev(`const o=document.getElementById('admOverview');return !o.hidden&&[...o.querySelectorAll('thead th')].map(t=>t.textContent).join('|')==='|Deze server|kelder'`), 'the overview: one column per machine');
  check(await p.ev(`const c=document.querySelector('#admOverview tr[data-subject=catalogue] [data-cell=app]');return c?.dataset.mark==='off'&&c.textContent.trim().endsWith('Uit')&&!c.textContent.includes('kan')&&
    c.querySelector('a').dataset.row==='class:catalogue'&&(c.querySelector('a').dataset.tip||'').includes('zie de kaart van Deze server')&&
    ['geen datasets aan','uit · kies waar het draait'].includes(document.querySelector('${row('app', 'class:catalogue')} [data-status]').textContent)`),
    'the overview: the catalogue on Deze server is Uit, pointing to the card row that says why', await p.ev(`return document.querySelector('#admOverview tr[data-subject=catalogue]')?.textContent.replace(/\\s+/g,' ')`));
  check(await p.ev(`const r=s=>document.querySelector('#admOverview tr[data-subject='+s+']');return !!r('media')&&!!r('backups')&&
    !document.querySelector('${row(kid, 'class:media')}')&&!!document.querySelector('${row(kid, 'class:recordings')}')&&!!document.querySelector('${row(kid, 'class:backups')}')&&
    !document.querySelector('${row('app', 'class:backups')} [data-duty]')&&document.querySelector('${row('app', 'class:backups')}').textContent.includes('Niet hier')`),
    'Bewaren has back-ups, and photos and videos in the overview; on kelder they are part of Opnames, on Deze server a sentence');
  check(await p.ev(`return !document.querySelector('${row(kid, 'class:recordings')} input')&&document.querySelector('${row(kid, 'class:recordings')} [data-why]').textContent.includes('geen opslagmap')`),
    'kelder without a store: Opnames says why, no control');
  check(await p.ev(`const fs=[...document.querySelectorAll('${card(kid)} fieldset')];return fs.length===2&&fs[1].getBoundingClientRect().top-fs[0].getBoundingClientRect().bottom>=10`), 'Maken sits apart from the last Bewaren row');
  await tapWhenThere(p, `${row(kid, 'job:peaks')} input`);
  check(await p.until(`return (document.getElementById('toast')?.textContent||'').includes('kelder maakt nu golfvormen. Deze server springt in na 1 min')`, 8000),
    'ticking a kind on kelder keeps Deze server as reserve, and says so', await p.ev(`return document.getElementById('toast')?.textContent`));
  check(await p.until(`return document.querySelector('${row(kid, 'job:peaks')} input')?.checked&&document.querySelector('${row('app', 'job:peaks')} input')?.checked&&
    document.querySelector('${row('app', 'job:peaks')} select[data-reserve]')?.value==='60'`, 8000), 'Deze server stays ticked with its reserve delay in its own row');
  check(sql(`SELECT mode FROM placement WHERE subject='job:peaks'`) === 'auto', 'the mode follows: auto');
  check(await p.until(`const m=s=>document.querySelector('#admOverview tr[data-subject="job:peaks"] [data-cell="'+s+'"]')?.dataset.mark;return m('${kid}')==='does'&&m('app')==='reserve'&&
    document.querySelector('#admOverview tr[data-subject="job:peaks"] [data-cell=app]').textContent.includes('reserve na 1 min')&&
    document.querySelector('#admOverview tr[data-subject="job:proxy"] [data-cell=app]')?.dataset.mark==='does'&&!document.querySelector('#admOverview tr[data-subject=audio]')`),
    'the overview splits waveforms and listening copies: kelder does waveforms, Deze server is reserve', await p.ev(`return document.querySelector('#admOverview table')?.textContent.replace(/\\s+/g,' ')`));
  check(await p.until(`const t=(${summary.replace('return ', '')});return t.startsWith('Alles in orde.')&&t.includes('kelder maakt golfvormen')&&t.includes('Deze server doet de rest en springt in')`),
    'the summary says what runs where', await p.ev(summary));
  // The reserve delay, in Deze server's row.
  await p.ev(`const s=document.querySelector('${row('app', 'job:peaks')} select[data-reserve]');s.value='300';s.dispatchEvent(new Event('change'))`);
  check(await p.until(`return (await (await fetch('/api/admin/job-placement')).json()).kinds.find(k=>k.kind==='peaks').fallback_s===300`, 8000), 'the reserve delay is saved');
  // Unticking Deze server: no machine can take waveforms now, so it asks.
  await p.until(`return !!document.querySelector('${row('app', 'job:peaks')} input')`, 8000);
  await tapWhenThere(p, `${row('app', 'job:peaks')} input`);
  check(await p.until(`return document.querySelector('.dlg[open]')?.textContent.includes('Alleen op machines?')`, 8000), 'unticking Deze server while no machine can take it asks first');
  await p.click('.dlg[open] .pri');
  check(await p.until(`return document.querySelector('${row('app', 'job:peaks')} input')?.checked===false`, 8000) && sql(`SELECT mode FROM placement WHERE subject='job:peaks'`) === 'worker',
    'waveforms on machines only', sql(`SELECT mode FROM placement WHERE subject='job:peaks'`));
  await tapWhenThere(p, `${row(kid, 'job:peaks')} input`);
  check(await p.until(`return (document.getElementById('toast')?.textContent||'').includes('Niemand anders doet dit')&&document.querySelector('${row(kid, 'job:peaks')} input')?.checked`, 8000),
    'kelder is now the last holder: refused');
  await tapWhenThere(p, `${row('app', 'job:peaks')} input`);
  check(await p.until(`return document.querySelector('${row('app', 'job:peaks')} input')?.checked`, 8000) && sql(`SELECT mode FROM placement WHERE subject='job:peaks'`) === 'auto', 'Deze server back as reserve');
  // Sporen: no holder, then kelder.
  await tapWhenThere(p, `${row(kid, 'job:parts')} input`);
  check(await p.until(`return document.querySelector('#admOverview tr[data-subject=parts] [data-cell="${kid}"]')?.dataset.mark==='does'&&document.querySelector('#admOverview tr[data-subject=parts] [data-cell=app]')?.textContent.includes('geen model')`, 8000),
    'Sporen: kelder does them, Deze server has no model');
  // The device load sits in the Details of the machine that makes Sporen.
  const device = { id: 'cpu', reason: '', busy: 10, encode: 0, decode: 0, free: 8192, week: Array(168).fill(5) };
  check((await machine.jobs('POST', '/status', JSON.stringify({ version: 'v2026.12.18.1', model: 'ready', device: 'cpu', slot: 3, active: false, short: false, progress: 0, devices: [device] }),
    { 'X-Model': 'mel-ht-v1', 'Content-Type': 'application/json' })).status === 204, 'kelder reports its Sporen device');
  await p.go('/beheer?tab=machines');
  // The card draws #admLoad empty; the device load (and its button) fills it after.
  await p.until(`return !!document.querySelector('${card(kid)} #admLoad button')`, 10000);
  // Open and click in one step: a card redrawn in between would lose both.
  await p.until(`const d=document.querySelector('${card(kid)} details[data-details]'),b=d?.querySelector('#admLoad button');if(!b)return false;d.open=true;b.click();return true`, 10000);
  check(await p.until(`return !!document.querySelector('${card(kid)} details[open] #admLoad #admStemList')&&!!document.querySelector('${row(kid, 'job:parts')} [data-parts-state]')`, 10000),
    'devices in the Details of kelder, its Sporen state in its row', await p.ev(`return document.querySelector('${card(kid)}')?.textContent`));

  // ---- J3: a GPU host's readiness, in its Details ----
  // kelder reports what the GPU journey needs (E67): the NVIDIA driver and
  // the CUDA it supports, free NVENC sessions per GPU, the Partijen models
  // present, and why work waits now. Before: a NAS without a GPU shows no
  // block. Each state redraws the card on the next poll.
  check(await p.ev(`return !document.querySelector('${card(kid)} [data-ready]')`), 'no readiness block while the machine reports none (a NAS, an older machine)');
  const gpu = (o = {}) => ({ index: 0, name: 'NVIDIA GeForce RTX 3060', busy: 12, encode: 0, decode: 0, free: 10240, nvenc_used: 1, video: '', parts: 'memory', ...o });
  const parts = ok => ({ script: true, python: true, models: [{ name: 'mel-roformer.fp16.onnx', ok: true }, { name: 'htdemucs_fp16weights.onnx', ok }] });
  const openReady = () => p.until(`const d=document.querySelector('${card(kid)} details[data-details]');if(!d?.querySelector('[data-ready]'))return false;d.open=true;return true`, 15000);
  const readyText = `return document.querySelector('${card(kid)} [data-ready]')?.textContent.replace(/\\s+/g,' ')||''`;
  await machine.report({ ready: { at: Math.floor(Date.now() / 1000), nvidia: 'ok', driver: '570.86.15', cuda: '12.8', nvenc_limit: 3, gpus: [gpu()], parts: parts(false) } });
  check(await openReady(), 'a GPU host gets a readiness block in its Details', await p.ev(`return document.querySelector('${card(kid)}')?.textContent`));
  let t = await p.ev(readyText);
  check(t.includes('570.86.15') && t.includes('CUDA 12.8'), 'readiness: the NVIDIA driver and the CUDA it supports', t);
  check(t.includes('NVIDIA GeForce RTX 3060') && t.includes('2 van 3 NVENC-sessies vrij'), 'readiness: free NVENC sessions per GPU', t);
  check(t.includes('Nog nodig: htdemucs_fp16weights.onnx') && t.includes('1 van 2'), 'readiness: which Partijen model is missing', t);
  check(await p.ev(`return !!document.querySelector('${card(kid)} [data-ready] [data-ready-models] code')`), 'readiness: how to put the models in place, as a line to copy');
  check(/Partijen wachten: te weinig vrij geheugen/i.test(t) && /Video: kan nu/i.test(t), 'readiness: the yield reason per kind of work', t);
  check(/Gemeten/.test(t), 'readiness: when it was measured', t);
  if (shots) for (const [w, h] of [[1440, 900], [390, 844]]) { await p.size(w, h); await openReady(); await p.ev(`document.querySelector('${card(kid)} [data-ready]').scrollIntoView({block:'center',behavior:'instant'})`); await sleep(200); await p.shot(`${shots}/machines-ready-${w}.png`) }
  await p.size(1440, 900);
  // Every NVENC session in use, models complete.
  await machine.report({ ready: { at: Math.floor(Date.now() / 1000), nvidia: 'ok', driver: '570.86.15', cuda: '12.8', nvenc_limit: 3, gpus: [gpu({ nvenc_used: 3, encode: 70, video: 'sessions', parts: 'video' })], parts: parts(true) } });
  check(await p.until(`const t=(${readyText.replace('return ', '')});return t.includes('0 van 3 NVENC-sessies vrij')`, 15000), 'readiness follows the machine: no session free', await p.ev(readyText));
  await openReady();
  t = await p.ev(readyText);
  check(/Video wacht: alle NVENC-sessies in gebruik/i.test(t) && /Partijen wachten: videoverwerking bezig/i.test(t) && t.includes('Partijen-modellen aanwezig (2 van 2)'), 'readiness: video and Sporen wait, with the reason; both models present', t);
  // No driver visible (a container started without --gpus all).
  await machine.report({ ready: { at: Math.floor(Date.now() / 1000), nvidia: 'missing', gpus: [], parts: parts(true) } });
  check(await p.until(`const t=(${readyText.replace('return ', '')});return t.includes('Geen NVIDIA-stuurprogramma zichtbaar')&&t.includes('--gpus all')`, 15000), 'readiness: no driver visible, and what to do', await p.ev(readyText));
  await openReady();
  check(await p.ev(fits), 'the readiness block fits at 1440');
  await p.size(390, 844); await sleep(250);
  check(await p.ev(fits), 'the readiness block fits at 390');
  await p.size(1440, 900);
  await machine.report({ ready: { at: Math.floor(Date.now() / 1000), nvidia: 'ok', driver: '570.86.15', cuda: '12.8', nvenc_limit: 3, gpus: [gpu()], parts: parts(true) } });

  // ---- fits, and screenshots at 1440 and 390 ----
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await p.size(w, h);
    await sleep(250);
    await p.ev(`document.getElementById('admOverview').open=true`);
    check(await p.ev(fits), 'the Machines page fits at ' + w);
    if (w === 1440) check(await p.ev(`const t=document.querySelector('#admOverview table');const cs=[...document.querySelectorAll('#admMachineCards>.admcard')].map(c=>c.getBoundingClientRect().top);
      return t.getBoundingClientRect().width>0&&cs.length===2&&Math.abs(cs[0]-cs[1])<2`), 'at 1440: the overview table and the cards side by side');
    else check(await p.ev(`return document.querySelector('#admOverview table').getBoundingClientRect().width===0&&document.querySelector('#admOverview li[data-subject="job:peaks"]')?.textContent.includes('kelder')&&
      document.querySelector('#admOverview li[data-subject="job:peaks"]').textContent.includes('reserve Deze server na 5 min')&&
      [...document.querySelectorAll('#admMachineCards .admduty label')].every(l=>l.getBoundingClientRect().height>=44||!l.getBoundingClientRect().width)`),
      'at 390: the overview as a list, rows of 44 px', await p.ev(`return document.querySelector('#admOverview ul')?.textContent`));
    if (shots) {
      await p.ev(`document.getElementById('admMachines').scrollIntoView({block:'start',behavior:'instant'})`);
      await sleep(150);
      await p.shot(`${shots}/machines-${w}.png`);
      await p.ev(`document.getElementById('admMachineCards').scrollIntoView({block:'start',behavior:'instant'})`);
      await sleep(150);
      await p.shot(`${shots}/machines-cards-${w}.png`);
    }
  }
  await p.size(1440, 900);
  // A cell opens that row in that machine's card.
  await p.click(`#admOverview tr[data-subject=parts] [data-cell="${kid}"] a`);
  check(await p.until(`return document.querySelector('${row(kid, 'job:parts')}')?.classList.contains('flash')`), 'an overview cell opens the row in the card');

  // ---- J5: a pause, in the summary and on the card ----
  await p.click(`${card(kid)} [data-machine-pause]`);
  check(await p.until(`const t=(${summary.replace('return ', '')});return document.getElementById('admMachSummary').dataset.level==='warn'&&t.startsWith('kelder is gepauzeerd sinds')&&
    t.includes('Deze server neemt golfvormen over na 5 min')&&t.includes('Partijen wachten')`, 10000), 'the summary names the pause and what happens meanwhile', await p.ev(summary));
  check(await p.ev(`const c=document.querySelector('${card(kid)}');return !!c.querySelector('[data-paused]')&&c.querySelector('[data-consequences]')?.textContent.includes('Deze server neemt golfvormen over na 5 min')`),
    'the card lists the consequence per duty');
  if (shots) { await p.ev(`document.getElementById('admMachines').scrollIntoView({block:'start',behavior:'instant'})`); await sleep(150); await p.shot(`${shots}/machines-paused-1440.png`) }

  // ---- Overzicht shows the same line and links here ----
  await p.go('/beheer');
  check(await p.until(`return (document.querySelector('#admSummary [data-machines-line]')?.textContent||'').includes('kelder is gepauzeerd')`, 10000), 'Overzicht: the same summary line',
    await p.ev(`return document.querySelector('#admSummary')?.textContent`));
  check(await p.until(`return document.querySelector('#admSetup [data-journey=partijen] [data-setup-action]')?.getAttribute('href').includes('tab=machines')`), 'Server inrichten: Bewerkingen en Sporen opens Machines');
  await p.click('#admSummary [data-machines-line] a');
  check(await p.until(`return location.search.includes('tab=machines')&&document.activeElement?.id==='admMachSummary'`, 10000), 'and opens the Machines summary');
  await p.click(`${card(kid)} [data-machine-pause]`);
  check(await p.until(`return (${summary.replace('return ', '')}).startsWith('Alles in orde.')`, 10000), 'Hervatten: all fine again');

  // ---- The machine card leads to the filtered queue ----
  await p.click(`${card('app')} [data-machine-jobs=app]`);
  check(await p.until(`return location.search.includes('tab=bewaken')&&document.querySelector('#admJobs [data-filter=machine]')?.value==='app'&&
    [...document.querySelectorAll('#admJobs [data-view]')].map(b=>b.dataset.view).join()==='running,queued,failed,today'`,10000),'all four job views with the machine selected');
  await p.click('.admsubs [data-view=status]');
  check(await p.until(`return !!document.querySelector('#admHealth')`),'Bewaken status loaded');
  check(await p.ev(`return !document.querySelector('#admMachineCards,#admCatWhere,#admStorage,#admPlacement')&&!/werker/i.test(document.getElementById('admWrap').textContent)`),
    'no machine cards or placement on the status page');
  check(await p.ev(`return !/[KMGT]iB/.test(document.getElementById('admWrap').textContent)`), 'Server status in decimal units too');
  await p.ev(`document.querySelector('#admWrap [data-tab=inrichten]').click()`);
  check(await p.until(`return !!document.querySelector('#admIndex')&&!document.querySelector('#admJobs,#admStorage')`),'Inrichten opens the catalogue without a duplicate queue');

  // ---- J6 (E66): a machine on another network, tested before the code is used ----
  // The dialog names each listener address by its network and dials it
  // itself; the line it shows runs `akkoord machine -check` on that machine
  // with the code, which stays unused, and the dialog hears the check.
  await p.go('/beheer?tab=machines');
  await p.until(`return !!document.querySelector('[data-machine-add]:enabled')`, 10000);
  await p.click('[data-machine-add]');
  await p.until(`return !!document.querySelector('#admMachineDlg[open] [name=name]')`);
  await p.type('#admMachineDlg [name=name]', 'studio');
  await p.click('#admMachineDlg [data-make]');
  const code = await p.until(`return document.querySelector('#admMachineDlg [data-copy-text=code]')?.textContent`);
  const port = +new URL(base).port + 3;
  const reachRow = `#admMachineDlg [data-reach] [data-reach-addrs] li[data-addr="127.0.0.1:${port}"]`;
  check(await p.until(`const l=document.querySelector('${reachRow}');return l?.dataset.kind==='loopback'&&l.dataset.ok==='1'&&l.textContent.includes('alleen deze server zelf')&&l.textContent.includes('antwoordt')`, 10000),
    'the listener address: this server only, and it answers here', await p.ev(`return document.querySelector('#admMachineDlg [data-reach]')?.textContent`));
  check(await p.ev(`return document.querySelector('#admMachineDlg [data-reach-hint]').hidden&&document.querySelector('#admMachineDlg [data-loopback]')?.textContent.includes('WireGuard')`),
    'loopback only: the dialog says how a machine elsewhere gets in (WireGuard, Tailscale or a LAN address), no failure');
  const checkText = await p.ev(`return document.querySelector('#admMachineDlg [data-copy-text=check]')?.textContent`);
  check(new RegExp(`^docker run --rm --network host -e AKKOORD_MACHINE_CODE=${code} ghcr\\.io/stronk-dev/akkoord-machine:(latest|v[0-9.]+) -check$`).test(checkText || ''),
    'the test line: the code, the machine image, -check, removed afterwards', checkText);
  const binText = await p.ev(`return document.querySelector('#admMachineDlg [data-copy-text=checkbin]')?.textContent`);
  check((binText || '').endsWith(`AKKOORD_MACHINE_CODE=${code} ./akkoord machine -check`), 'without Docker: the same test with the release binary', binText);
  check(await p.ev(`return document.querySelector('#admMachineDlg [data-heard]').textContent.startsWith('Nog geen test gehoord')`), 'before the test: nothing heard yet, and what a fail means');
  if (shots) for (const [w, h] of [[1440, 900], [390, 844]]) { await p.size(w, h); await sleep(200); await p.ev(`document.querySelector('#admMachineDlg [data-reach]').scrollIntoView({block:'start'})`); await p.shot(`${shots}/machines-reach-before-${w}.png`) }
  await p.size(1440, 900);
  // On that machine: the binary in machine mode with -check (what both lines run).
  const run = spawnSync(bin, ['machine', '-check', '-join', '/nonexistent/join'], { env: { ...process.env, AKKOORD_MACHINE_CODE: code }, encoding: 'utf8', timeout: 20000 });
  check(run.status === 0 && run.stdout.includes(`ok   127.0.0.1:${port}: reached the app; the code is for "studio"`) && !run.stdout.includes(code) && !run.stderr.includes(code),
    'the check reaches the listener with the code and never prints it', run.stdout + run.stderr);
  check(await p.until(`const h=document.querySelector('#admMachineDlg [data-heard]');return h.dataset.heardFrom==='127.0.0.1'&&h.textContent.includes('via 127.0.0.1:${port}')&&h.textContent.includes('die machine bereikt deze server')`, 10000),
    'the dialog hears the test: when, from where, on which address', await p.ev(`return document.querySelector('#admMachineDlg [data-heard]').textContent`));
  check(sql(`SELECT used_at FROM machine_codes WHERE name='studio'`) === '0', 'the code is still unused after the test');
  await p.click('#admMachineDlg [data-reach-test]');
  check(await p.until(`return document.querySelector('${reachRow}')?.dataset.ok==='1'`, 10000), 'Opnieuw testen redraws the addresses');
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await p.size(w, h);
    await sleep(200);
    check(await p.ev(`const d=document.getElementById('admMachineDlg');const r=d.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1&&d.scrollWidth<=d.clientWidth+1&&
      [...d.querySelectorAll('[data-reach] button,[data-reach] code,[data-reach] li')].every(b=>{const q=b.getBoundingClientRect();return q.width===0||q.right<=r.right+1})`), `the reach block fits at ${w}px`);
    if (shots) { await p.ev(`document.querySelector('#admMachineDlg [data-heard]').scrollIntoView({block:'center'})`); await p.shot(`${shots}/machines-reach-heard-${w}.png`) }
  }
  await p.size(1440, 900);
  await p.click('#admMachineDlg [data-close]');
  // An expired code: the test reaches the app and says the code is no use.
  const old = execFileSync(bin, ['admin', 'machine', 'code', '-name', 'zolder', '-ttl', '1s', '-data', db], { encoding: 'utf8' }).trim();
  await sleep(2100);
  const stale = spawnSync(bin, ['machine', '-check', '-join', '/nonexistent/join'], { env: { ...process.env, AKKOORD_MACHINE_CODE: old }, encoding: 'utf8', timeout: 20000 });
  check(stale.status !== 0 && stale.stdout.includes('used, expired or unknown'), 'an expired code: reached, refused, a new code is the way', stale.stdout + stale.stderr);
  finish();
} catch (e) { finish(e) } finally { machine?.stop() }
