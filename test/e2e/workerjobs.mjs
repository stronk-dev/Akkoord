// A linked processing machine makes the waveform and listening copy, and
// renders the condensed version, a chapter's download and published takes
// (DESIGN §9, "Processing on machines"). The app runs without its own
// ffmpeg; a real `akkoord machine -kinds peaks,proxy,rlow,short,chapter,publish`
// with the real ffmpeg enrolls with a CLI code, gets those duties from the
// CLI (as make machine does) and claims the jobs over the machine link. A
// private round's results reach only its uploader; published takes reach
// the band. With more duties the same machine prepares an uploaded video
// (its location removed here first) and makes its playback copy, and
// decodes the alignment envelope of a chapter linked to a song (M16).
// usage: node test/e2e/workerjobs.mjs <base> <invite Anna> <invite Bas> <akkoord binary> <db>
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { page, check, finish, sleep } from './cdp.mjs';

const [base, invA, invB, bin, db] = process.argv.slice(2);
const sql = q => execFileSync('sqlite3', ['-cmd', '.timeout 5000', db, q], { encoding: 'utf8' }).trim();
let worker, state;

try {
  const ff = (() => { try { return execFileSync('sh', ['-c', 'command -v ffmpeg'], { encoding: 'utf8' }).trim() } catch { return '' } })();
  check(!!ff, 'the runner has a real ffmpeg for the worker');
  const cli = (...args) => execFileSync(bin, ['admin', 'machine', ...args, '-data', db], { encoding: 'utf8' });
  state = mkdtempSync(join(tmpdir(), 'akkoord-e2e-worker-'));
  const { code } = JSON.parse(cli('code', '-name', 'verwerker', '-json'));
  worker = spawn(bin, ['machine', '-state', join(state, 'state'), '-join', join(state, 'join'), '-devices', 'cpu',
    '-kinds', 'peaks,proxy,rlow,short,chapter,publish,mprep,mstream,align', '-models', 'none', '-ffmpeg', ff],
    // The runner's CPU is loaded by the other lanes of a full run, not by
    // this machine's band work: let its jobs run at any host load (a real
    // machine waits from 50 %, pinned in internal/stemload).
    { env: { ...process.env, AKKOORD_MACHINE_CODE: code, AKKOORD_TEST_CPU_BUSY: '101' }, stdio: ['ignore', 'inherit', 'inherit'] });
  let fresh = false;
  for (let i = 0; i < 80 && !fresh; i++) { fresh = JSON.parse(cli('list', '-json')).some(m => m.name === 'verwerker' && m.fresh); if (!fresh) await sleep(250) }
  check(fresh, 'the processing machine enrolled and reports in');
  // Nothing runs on it before the operator gives it duties.
  check(sql(`SELECT count(*) FROM placement_machines WHERE machine_id<>'app'`) === '0', 'a new machine has no duties');
  cli('duty', '-name', 'verwerker', '-add', 'job:peaks,job:proxy,job:rlow,job:short,job:chapter,job:publish');
  const mid = sql(`SELECT id FROM machines WHERE name='verwerker'`);

  const A = await page(base);
  await A.join(invA, 'Anna');
  const B = await page(base);
  await B.join(invB, 'Bas');
  // Bas listens to the band's live channel for the whole run.
  await B.go('/opnames');
  await B.ev(`window.__jobs=[];const es=new EventSource('/api/live?client=bas-e2e');es.onmessage=m=>{try{const e=JSON.parse(m.data);if(e.type==='job'||e.type==='changed'&&/recordings\\/1$/.test(e.path||''))window.__jobs.push(e)}catch{}}`);

  // The worker reports its capabilities after the ffmpeg self-check.
  check(await A.until(`return (await (await fetch('/api/recordings/caps')).json()).ffmpeg===true`, 30000), 'server renders are offered through the machine');
  const ok = await A.ev(`const n=8000,b=new Uint8Array(44+2*n),d=new DataView(b.buffer),tag=(i,s)=>[...s].forEach((c,j)=>b[i+j]=c.charCodeAt(0));
    tag(0,'RIFF');d.setUint32(4,b.length-8,true);tag(8,'WAVEfmt ');d.setUint32(16,16,true);d.setUint16(20,1,true);d.setUint16(22,1,true);
    d.setUint32(24,8000,true);d.setUint32(28,16000,true);d.setUint16(32,2,true);d.setUint16(34,16,true);tag(36,'data');d.setUint32(40,2*n,true);
    for(let i=0;i<n;i++)d.setInt16(44+2*i,Math.round(8000*Math.sin(2*Math.PI*440*i/8000)),true);
    const headers={'X-Akkoord':'1','Content-Type':'application/json'};
    const rec=await (await fetch('/api/recordings',{method:'POST',headers,body:JSON.stringify({name:'Prive ronde',day:'2026-12-12',size:b.length})})).json();
    const path='/api/recordings/'+rec.id;
    return rec.id===1&&(await fetch(path+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b})).ok&&(await fetch(path+'/complete',{method:'POST',headers})).ok`);
  check(ok, 'a private round uploaded');
  check(await A.until(`const r=await (await fetch('/api/recordings/1')).json();return r.peak_rate===16000&&r.proxy==='webm'&&r.rlow`, 60000),
    'the worker made the waveform and the listening copy', sql(`SELECT kind,state,runner_id,reason FROM jobs`));
  check(sql(`SELECT group_concat(kind||':'||runner_id||':'||state,',') FROM (SELECT * FROM jobs WHERE kind IN ('peaks','proxy','rlow') ORDER BY kind)`) === `peaks:${mid}:done,proxy:${mid}:done,rlow:${mid}:done`,
    'all three ran on the machine', sql(`SELECT kind,runner_id,state FROM jobs`));
  check(await A.ev(`const p=await (await fetch('/api/recordings/1/peaks')).json();return p.rate===16000&&p.levels.length===3&&p.levels[0].count>=62`), 'waveform levels are served');
  check(await A.ev(`const r=await fetch('/api/recordings/1/audio?v=proxy');return r.ok&&(r.headers.get('Content-Type')||'').includes('webm')`), 'the listening copy plays');
  await A.go('/opnames/1');
  await A.until(`return !!document.getElementById('rCanvas')&&!!document.getElementById('rPlay')`, 15000);
  await A.click('#rPlay');
  check(await A.until(`return !document.querySelector('[data-a=norm]')&&/\/recordings\/1\/audio\?v=(proxy|rlow)$/.test(document.getElementById('recAudio')?.currentSrc||'')`, 15000),
    'the recording page plays the server\'s listening copy');
  await A.ev(`document.getElementById('recAudio').pause()`);
  if (process.env.E2E_SHOTS) { await A.size(1440, 900); await A.shot(process.env.E2E_SHOTS + '/workerjobs-1440.png'); await A.size(390, 844); await A.shot(process.env.E2E_SHOTS + '/workerjobs-390.png') }

  // A bandmate sees nothing of a private round, live or by id.
  check(await B.ev(`return (await fetch('/api/recordings/1')).status===404&&(await fetch('/api/recordings/1/peaks')).status===404`), 'Bas gets 404 on the private round');
  await sleep(500);
  check(await B.ev(`return window.__jobs.length===0`), 'Bas got no job events', await B.ev(`return window.__jobs`));

  // The admin sees the runner and where each kind may run, without titles.
  execFileSync(bin, ['admin', 'grant', '-account', sql('SELECT min(id) FROM accounts'), '-data', db]);
  const jobs = await A.ev(`return (await fetch('/api/admin/jobs')).json()`);
  check(Array.isArray(jobs) && jobs.filter(j => j.kind === 'peaks' || j.kind === 'proxy' || j.kind === 'rlow').every(j => j.runner === 'machine:verwerker') && !JSON.stringify(jobs).includes('Prive') && !JSON.stringify(jobs).includes(mid),
    'admin rows name the machine and no title', jobs);
  const pl = await A.ev(`return (await fetch('/api/admin/job-placement')).json()`);
  check(pl.kinds.find(k => k.kind === 'peaks')?.mode === 'auto' && pl.kinds.find(k => k.kind === 'peaks')?.machines?.filter(m => m !== 'app').join() === mid &&
    pl.names?.[mid] === 'verwerker' && pl.worker.join() === 'peaks,proxy,rlow,short,chapter,publish', 'placement: a duty makes the kind automatic on that machine, else here', pl);
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await A.size(w, h);
    await A.go('/beheer?tab=bewaken&view=taken');
    await A.ev(`document.getElementById('admJobs')?.scrollIntoView({block:'start',behavior:'instant'})`);
    await A.until(`return !!document.querySelector('#admJobs [data-view=today]')`, 10000);
    await A.click('#admJobs [data-view=today]');
    check(await A.until(`const j=document.getElementById('admJobs');return j&&j.dataset.view==='today'&&[...j.querySelectorAll('.admjob [data-runner]')].some(e=>e.textContent==='verwerker')`, 10000), 'Beheer → Bewaken → Taken names the machine at ' + w);
    check(await A.ev(`return [...document.querySelectorAll('#admJobs .admjob b')].every(b=>b.title.length>10)`), 'job rows carry an explanation as tooltip at ' + w);
    if (process.env.E2E_SHOTS) await A.shot(process.env.E2E_SHOTS + '/workerjobs-jobs-' + w + '.png');
    await A.go('/beheer?tab=machines');
    const vcard = `#admMachineCards [data-machine="${mid}"]`, app = '#admMachineCards [data-machine=app]';
    check(await A.until(`return [...document.querySelectorAll('${vcard} [data-duty^="job:"]')].filter(c=>c.checked).length===6&&
      ['peaks','proxy','rlow','short','chapter','publish'].every(k=>document.querySelector('${app} [data-row="job:'+k+'"] select[data-reserve]'))`, 10000),
      'Machines: verwerker makes the six kinds, Deze server is reserve for each, at ' + w);
    await A.click(vcard+' details[data-details] > summary');
    check(await A.until(`const d=document.querySelector('${vcard} details[data-details][open]');return d&&d.innerText.includes('Video via CPU werkt')&&!d.innerText.includes('NVENC')`),
      'Machines shows the checked CPU encoder and honours the CPU-only device choice at ' + w);
    await A.click(vcard+' details[data-details] > summary');
    check(await A.ev(`return [...document.querySelectorAll('#admMachineCards select,#admMachineCards [data-duty]')].every(e=>{const r=e.getBoundingClientRect();return !r.width||r.right<=innerWidth+1&&r.left>=0})`), 'the checklists fit at ' + w);
    check(await A.ev(`return document.querySelector('${app} [data-row="job:probe"] [data-why]')?.textContent.includes('altijd eerst hier binnenkomt')&&!document.querySelector('${app} [data-row="job:probe"] input')&&
      !document.querySelector('${vcard} [data-row="job:probe"]')`), 'a kind that stays on Deze server says why, and is not offered on the machine, at ' + w);
    check(await A.ev(`return !!document.querySelector('#admAllJobs')&&!document.querySelector('#admJobs')`),'Machines points to the one job list at '+w);
    if (process.env.E2E_SHOTS) await A.shot(process.env.E2E_SHOTS + '/workerjobs-beheer-' + w + '.png');
  }
  // Renders on the worker: Anna cuts her private round into two chapters with
  // a skip, then asks for the short, a chapter's download and publishes.
  await B.ev(`window.__jobs=[]`);
  const ch = await A.ev(`const headers={'X-Akkoord':'1','Content-Type':'application/json'};
    const r=await (await fetch('/api/recordings/1')).json();
    const s=await fetch('/api/recordings/1',{method:'PUT',headers,body:JSON.stringify({name:r.name,day:r.day,state:r.state,rev:r.rev,
      chapters:[{start:0.05,end:0.45,title:'Eerste'},{start:0.5,end:0.95,title:'Tweede'}],skips:[{start:0.2,end:0.25}]})});
    const n=await s.json();if(!s.ok)return null;
    const ok=(await fetch('/api/recordings/1/render',{method:'POST',headers,body:JSON.stringify({kind:'short'})})).status===202&&
      (await fetch('/api/recordings/1/render',{method:'POST',headers,body:JSON.stringify({kind:'chapter',chapter:n.chapters[0].id})})).status===202;
    const p=await (await fetch('/api/recordings/1/publish',{method:'POST',headers,body:JSON.stringify({rev:n.rev,post:false})})).json();
    return ok&&p.state==='queued'?n.chapters.map(c=>c.id):null`);
  check(Array.isArray(ch), 'short, chapter and publish were queued for the server');
  check(await (async () => {
    for (let i = 0; i < 300; i++) {
      if (sql(`SELECT count(*) FROM jobs WHERE kind IN ('short','chapter','publish') AND state='done' AND runner_id='${mid}'`) === '3') return true;
      await sleep(200);
    }
    return false;
  })(), 'the machine rendered the short, the chapter and the takes', sql(`SELECT kind,state,runner_id,reason FROM jobs`));
  check(sql(`SELECT result FROM jobs WHERE kind='publish'`) === '2', 'both takes were handed in one by one');
  const takes = sql(`SELECT group_concat(id) FROM recordings WHERE source_id=1`).split(',').filter(Boolean);
  check(takes.length === 2, 'two takes exist', takes);
  check(await A.ev(`const r=await (await fetch('/api/recordings/1')).json();const c=await fetch('/api/recordings/1/render/${ch?.[0]}');
    return !!r.short&&c.ok&&(c.headers.get('Content-Type')||'').includes('webm')`), 'Anna has the short and the chapter download', await A.ev(`return (await fetch('/api/recordings/1')).json()`));
  check(await B.ev(`return (await fetch('/api/recordings/1/render/${ch?.[0]}')).status===404&&(await Promise.all(${JSON.stringify(takes)}.map(id=>fetch('/api/recordings/'+id)))).every(r=>r.ok)`),
    'Bas hears the published takes but not the private source or its chapter');
  check(await B.ev(`return window.__jobs.every(e=>!/recordings\\/1(\\/|$)/.test(e.path||''))`), 'Bas got no job events of the private round', await B.ev(`return window.__jobs`));
  if (process.env.E2E_SHOTS) { await A.size(1440, 900); await A.go('/opnames/1'); await sleep(800); await A.shot(process.env.E2E_SHOTS + '/workerjobs-renders-1440.png'); await A.size(390, 844); await A.shot(process.env.E2E_SHOTS + '/workerjobs-renders-390.png') }

  // Video and timing on the machine: the app has no ffmpeg at all.
  cli('duty', '-name', 'verwerker', '-add', 'job:mprep,job:mstream,job:align');
  check(await A.until(`const p=await (await fetch('/api/admin/job-placement')).json();return ['mprep','mstream','align'].every(k=>p.worker.includes(k))`, 30000),
    'the machine offers video preparation, video copies and timing', await A.ev(`return (await fetch('/api/admin/job-placement')).json()`));
  const vtmp = mkdtempSync(join(tmpdir(), 'akkoord-e2e-clip-'));
  // H.264 4:4:4 does not play everywhere: it needs a playback copy.
  execFileSync(ff, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=25:duration=2', '-f', 'lavfi', '-i', 'sine=duration=2',
    '-c:v', 'libx264', '-pix_fmt', 'yuv444p', '-c:a', 'aac', '-shortest', '-metadata', 'location=+52.0907+005.1214/', '-y', join(vtmp, 'clip.mp4')]);
  const clip = readFileSync(join(vtmp, 'clip.mp4')).toString('base64');
  rmSync(vtmp, { recursive: true, force: true });
  const vid = await A.ev(`const b=Uint8Array.from(atob(${JSON.stringify(clip)}),c=>c.charCodeAt(0));const headers={'X-Akkoord':'1','Content-Type':'application/json'};
    const it=await (await fetch('/api/media',{method:'POST',headers,body:JSON.stringify({night:'n2026-12-12_avond_0',name:'clip.mp4',size:b.length,client_key:'clip'})})).json();
    if(!it.id)return 0;
    if(!(await fetch('/api/media/'+it.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b})).ok)return 0;
    const done=await (await fetch('/api/media/'+it.id+'/complete',{method:'POST',headers})).json();return done.state==='processing'?it.id:-1`);
  check(vid > 0, 'a video uploaded and waits for processing', vid);
  check(await A.until(`const it=await (await fetch('/api/media/${vid}')).json();return it.state==='ready'&&it.stream==='copy'&&it.poster`, 90000),
    'the machine prepared the video and made its playback copy', sql(`SELECT kind,state,runner_id,reason FROM jobs WHERE media_id=${vid}`));
  check(sql(`SELECT group_concat(kind||':'||runner_id,',') FROM (SELECT * FROM jobs WHERE media_id=${vid} AND state='done' ORDER BY kind)`) === `mprep:${mid},mstream:${mid}`,
    'both ran on the machine', sql(`SELECT kind,runner_id,state FROM jobs WHERE media_id=${vid}`));
  for (const variant of ['s','z']) {
    check(await A.ev(`const r=await fetch('/api/media/${vid}/file?v=${variant}',{headers:{Range:'bytes=0-15'}});return r.status===206&&new TextDecoder().decode(new Uint8Array(await r.arrayBuffer())).includes('ftyp')`),
      'the playback copy is served (' + variant + ')');
  }
  const song = await A.ev(`const r=await fetch('/api/songs',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({body:'Title: Maanlicht\\n[Vers]\\nOnder de maan\\n'})});return (await r.json()).id`);
  const linked = await A.ev(`const headers={'X-Akkoord':'1','Content-Type':'application/json'};const r=await (await fetch('/api/recordings/1')).json();
    const chapters=r.chapters.map((c,i)=>i===0?{...c,song:${song}}:c);
    return (await fetch('/api/recordings/1',{method:'PUT',headers,body:JSON.stringify({name:r.name,day:r.day,state:r.state,rev:r.rev,chapters,skips:r.skips})})).ok`);
  check(linked, 'a chapter of the round is linked to a song');
  check(await (async () => {
    for (let i = 0; i < 300; i++) {
      if (sql(`SELECT count(*) FROM jobs WHERE kind='align' AND state='done' AND runner_id='${mid}'`) === '1') return true;
      await sleep(200);
    }
    return false;
  })(), 'the machine decoded the timing envelope', sql(`SELECT kind,state,runner_id,reason FROM jobs WHERE kind LIKE 'align%'`));

  // Unticking proxy on the machine's card hands it back to this server alone.
  await A.size(1440, 900);
  await A.go('/beheer?tab=machines');
  await A.until(`return !!document.querySelector('#admMachineCards [data-machine="${mid}"] [data-duty="job:proxy"]:checked')`, 10000);
  await A.click(`#admMachineCards [data-machine="${mid}"] [data-duty="job:proxy"]`);
  check(await A.until(`return (await (await fetch('/api/admin/job-placement')).json()).kinds.find(k=>k.kind==='proxy').mode==='app'`), 'listening copy moved to this server');
  check(await A.ev(`return (await fetch('/api/admin/job-placement/proxy',{method:'PUT',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({fallback_s:60,rev:1})})).status===409`), 'a stale revision is refused');
  check(await B.ev(`return (await fetch('/api/admin/job-placement')).status===404`), 'a member cannot read placement');
} catch (e) { finish(e) } finally {
  worker?.kill('SIGTERM');
  if (state) rmSync(state, { recursive: true, force: true });
}
finish();
