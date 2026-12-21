// Derived files and the operator's job view (DESIGN §9, "Bestanden" and
// "Operator view"). The uploader opens Bestanden on a recording: the
// original, listening copy and waveform with sizes and "Op deze server",
// never a machine name; Opnieuw maken re-queues the listening copy while the
// old one keeps playing; Nu opruimen removes a chapter download, which then
// answers "not rendered". A bandmate gets no panel and a 403. A photo's
// uploader sees its files in the lightbox. The admin sees the median run in
// Deze server's Details and, under Machines → Taken, the views Bezig,
// Wachtend, Mislukt and Klaar vandaag with a machine and kind filter; cancels
// a waiting job and retries it from Mislukt, and finds derived totals per
// band under Opslag van opnames. Phone (390) and desktop (1440).
// usage: node test/e2e/bestanden.mjs <baseURL> <invite1> <invite2> <bin> <db>
import { execFileSync } from 'node:child_process';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, INV1, INV2, BIN, DB] = process.argv.slice(2);
const sql = q => execFileSync('sqlite3', ['-cmd', '.timeout 5000', DB, q], { encoding: 'utf8' }).trim();
const SHOTS = process.env.E2E_SHOTS;
const DAY = '2026-12-12', NIGHT = 'n2026-12-12_avond_0';
const H = `{'Content-Type':'application/json','X-Akkoord':'1'}`;
async function shots(P, name, sel) {
  if (!SHOTS) return;
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await P.size(w, h); await sleep(300);
    if (sel) await P.ev(`document.querySelector(${JSON.stringify(sel)})?.scrollIntoView({block:'start',behavior:'instant'})`);
    await sleep(150); await P.shot(`${SHOTS}/bestanden-${name}-${w}.png`);
  }
}
// Every element matching sel lies within the viewport horizontally.
const fitAll = sel => `const es=[...document.querySelectorAll(${JSON.stringify(sel)})];return es.length>0&&es.every(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.left>=0&&r.right<=innerWidth+1})`;
const machineWords = /Bewerkingsmachine|Opslagmachine|worker|werker|machine|runner/i;

try {
  const A = await newPage(BASE), B = await newPage(BASE);
  await A.join(INV1, 'Anna'); await B.join(INV2, 'Bas');
  await A.size(1440, 900); await B.size(1440, 900);
  check(await A.ev(`return (await (await fetch('/api/recordings/caps')).json()).ffmpeg`), 'the server makes waveforms here (ffmpeg)');

  // ----- Anna uploads a recording; the derivations finish -----
  await A.go('/opnames');
  const rec = await A.ev(`const rate=8000,n=rate*6,b=new Uint8Array(44+n*2),v=new DataView(b.buffer),tag=(o,s)=>[...s].forEach((c,i)=>b[o+i]=c.charCodeAt(0));
    tag(0,'RIFF');v.setUint32(4,36+n*2,true);tag(8,'WAVE');tag(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);
    v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);tag(36,'data');v.setUint32(40,n*2,true);
    for(let i=0;i<n;i++)v.setInt16(44+i*2,Math.round(6000*Math.sin(2*Math.PI*220*i/rate)),true);
    let r=await (await fetch('/api/recordings',{method:'POST',headers:${H},body:JSON.stringify({name:'Repetitie',day:'${DAY}',part:'avond',size:b.length,type:'audio/wav'})})).json();
    await fetch('/api/recordings/'+r.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
    return (await (await fetch('/api/recordings/'+r.id+'/complete',{method:'POST',headers:{'X-Akkoord':'1'}})).json())`);
  check(rec?.id > 0, 'a recording uploaded', rec);
  const path = `/api/recordings/${rec.id}`;
  check(await A.until(`const r=await (await fetch('${path}')).json();return ['peaks','proxy','rlow'].every(k=>(r.jobs||[]).some(j=>j.kind===k&&j.state==='done'))&&!(r.jobs||[]).some(j=>j.state==='queued'||j.state==='running')`, 20000), 'the server made the waveform and listening copy');
  // One chapter, rendered as a download.
  const chapter = await A.ev(`const r=await (await fetch('${path}')).json();
    const e=await (await fetch('${path}',{method:'PUT',headers:${H},body:JSON.stringify({name:r.name,day:r.day,part:r.part,state:'draft',rev:r.rev,duration:r.duration,chapters:[{start:0.5,end:4,title:'Een'}],skips:[]})})).json();
    const ch=e.chapters[0].id;
    await fetch('${path}/render',{method:'POST',headers:${H},body:JSON.stringify({kind:'chapter',chapter:ch})});
    return ch`);
  check(await A.until(`return (await fetch('${path}/render/${chapter}')).status===200`, 20000), 'a chapter download exists');

  // ----- Bestanden on the recording page -----
  await A.go(`/opnames/${rec.id}`);
  check(await A.until(`return !!document.querySelector('#rFiles details.rfiles summary')`), 'Bestanden is offered to the uploader, closed');
  await A.click('#rFiles details.rfiles summary');
  check(await A.until(`const d=document.querySelector('#rFiles details.rfiles');return d.open&&!!d.querySelector('li[data-file=original]')&&!!d.querySelector('li[data-file=proxy]')&&!!d.querySelector('li[data-file=rlow]')&&!!d.querySelector('li[data-file=peaks]')&&!!d.querySelector('li[data-file=chapter]')`, 8000), 'rows: original, both listening copies, waveform, chapter downloads');
  const files = await A.ev(`return (await fetch('${path}/files')).json()`);
  const shown = await A.ev(`return document.querySelector('#rFiles details.rfiles').textContent`);
  check(/Bestanden · \d/.test(shown) && shown.includes('Op deze server'), 'total in the summary, the place in plain words', shown);
  check(!machineWords.test(shown) && !machineWords.test(JSON.stringify(files)), 'no machine name for musicians', shown);
  check(await A.ev(`const o=document.querySelector('#rFiles li[data-file=original]');return !o.querySelector('button')&&o.querySelector('[data-tip]')?.dataset.tip.includes('blijft altijd bewaard')`), 'the original: no action, a tooltip says it stays');
  check(await A.ev(`return !!document.querySelector('#rFiles li[data-file=proxy] [data-files-act=remake]')&&!!document.querySelector('#rFiles li[data-file=peaks] [data-files-act=remake]')&&!!document.querySelector('#rFiles li[data-file=chapter] [data-files-act=clean]')`), 'Opnieuw maken on derived files, Nu opruimen on downloads');
  await A.size(390, 844); await sleep(300);
  check(await A.ev(fitAll('#rFiles details.rfiles, #rFiles li, #rFiles button')), 'phone: the panel and its buttons fit');
  await shots(A, 'recording', '#rFiles');
  await A.size(1440, 900);

  // Opnieuw maken: queued again, the old listening copy keeps playing.
  await A.click('#rFiles li[data-file=proxy] [data-files-act=remake]');
  check(await A.until(`return document.getElementById('toast')?.textContent.includes('blijft werken')`), 'Opnieuw maken: told the current file keeps working');
  check(await A.ev(`return [200,206].includes((await fetch('${path}/audio?v=proxy',{headers:{Range:'bytes=0-99'}})).status)`), 'the listening copy plays meanwhile');
  check(sql(`SELECT count(*) FROM jobs WHERE recording_id=${rec.id} AND kind='proxy' AND json_extract(spec_json,'$.by')>0`) === '1', 'the job was queued again by Anna');
  check(await A.until(`const r=await (await fetch('${path}')).json();return !(r.jobs||[]).some(j=>j.state==='queued'||j.state==='running')`, 20000), 'and made again');
  check(await A.ev(`return (await fetch('${path}/files/proxy',{method:'POST',headers:{'X-Akkoord':'1'}})).status`) === 429, 'not again within ten minutes');
  check(await A.ev(`return (await fetch('${path}/files/original',{method:'DELETE',headers:{'X-Akkoord':'1'}})).status`) === 400, 'the original cannot be cleaned up');

  // Nu opruimen: the chapter download goes, its link answers "not rendered".
  await A.go(`/opnames/${rec.id}`);
  await A.until(`return !!document.querySelector('#rFiles details.rfiles summary')`);
  await A.click('#rFiles details.rfiles summary');
  check(await A.until(`return !!document.querySelector('#rFiles details.rfiles[open] li[data-file=chapter] [data-files-act=clean]')`, 8000), 'the chapter download is listed with Nu opruimen');
  await A.click('#rFiles li[data-file=chapter] [data-files-act=clean]');
  check(await A.until(`return !document.querySelector('#rFiles li[data-file=chapter]')&&!!document.querySelector('#rFiles li[data-file=original]')`, 8000), 'Nu opruimen: the downloads are gone, the original stays');
  check(await A.ev(`const r=await fetch('${path}/render/${chapter}');return r.status===404&&(await r.text()).includes('not rendered')`), 'the download link answers "not rendered"');
  check(await A.ev(`return [200,206].includes((await fetch('${path}/audio',{headers:{Range:'bytes=0-99'}})).status)`), 'the original still plays');

  // A bandmate sees the recording, not its files.
  check(await A.ev(`return (await fetch('${path}/share',{method:'POST',headers:${H},body:JSON.stringify({band:true})})).ok`), 'Anna shares the recording');
  await B.go(`/opnames/${rec.id}`);
  check(await B.until(`return !!document.querySelector('#rJobs')`) && await B.ev(`return !document.querySelector('#rFiles')`), 'Bas: no Bestanden panel');
  check(await B.ev(`return (await fetch('${path}/files')).status`) === 403, 'Bas: the server refuses the list');
  check(await B.ev(`return (await fetch('${path}/files/proxy',{method:'POST',headers:{'X-Akkoord':'1'}})).status`) === 403, 'Bas: and making it again');

  // ----- a photo: its files in the lightbox, for the uploader -----
  const photo = await A.ev(`const c=Object.assign(document.createElement('canvas'),{width:64,height:48});const g=c.getContext('2d');g.fillStyle='#4a8';g.fillRect(0,0,64,48);
    const b=new Uint8Array(await (await new Promise(r=>c.toBlob(r,'image/jpeg',0.9))).arrayBuffer());
    const m=await (await fetch('/api/media',{method:'POST',headers:${H},body:JSON.stringify({night:'${NIGHT}',name:'foto.jpg',size:b.length,type:'image/jpeg',client_key:'foto'})})).json();
    await fetch('/api/media/'+m.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
    return (await (await fetch('/api/media/'+m.id+'/complete',{method:'POST',headers:{'X-Akkoord':'1'}})).json())`);
  check(photo?.id > 0, 'a photo uploaded', photo);
  check(await A.until(`return (await (await fetch('/api/media/${photo.id}')).json()).state==='ready'`, 15000), 'the photo is ready');
  await A.go(`/opnames/album/${NIGHT}`);
  check(await A.until(`return !!document.querySelector('.mtray .mtile[data-id="${photo.id}"] .mth')`, 8000), 'the photo is in Anna’s tray');
  await A.click(`.mtray .mtile[data-id="${photo.id}"] .mth`);
  check(await A.until(`return !!document.querySelector('dialog.mlb details.rfiles summary')`), 'lightbox: Bestanden for the uploader');
  await A.click('dialog.mlb details.rfiles summary');
  check(await A.until(`const d=document.querySelector('dialog.mlb details.rfiles');return d?.open&&!!d.querySelector('li[data-file=original]')&&!!d.querySelector('li[data-file=thumb]')&&!d.querySelector('li[data-file=original] button')`, 8000), 'lightbox: original and thumbnail, the original untouched');
  await A.size(390, 844); await sleep(300);
  check(await A.ev(fitAll('dialog.mlb details.rfiles, dialog.mlb details.rfiles li')), 'phone: the lightbox panel fits');
  await shots(A, 'photo');
  await A.size(1440, 900);
  await A.click('dialog.mlb [data-m=lbclose]');
  check(await B.ev(`return (await fetch('/api/media/${photo.id}/files')).status`) === 404, 'Bas: a photo he cannot see stays hidden');

  // ----- the admin: Machines → Taken, cancel and retry, totals per band -----
  execFileSync(BIN, ['admin', 'grant', '-account', sql('SELECT id FROM accounts ORDER BY id LIMIT 1'), '-data', DB]);
  // A waiting job nobody will run soon, to cancel.
  sql(`INSERT INTO jobs(workspace_id,recording_id,kind,chapter,spec_json,state,not_before,created_at,updated_at)
    VALUES(1,${rec.id},'chapter','wacht','{}','queued',${Date.now() + 3600e3},${Date.now()},${Date.now()})`);
  const waiting = +sql(`SELECT id FROM jobs WHERE chapter='wacht'`);
  await A.go('/beheer?tab=machines');
  check(await A.until(`return !!document.querySelector('#admAllJobs')&&!!document.querySelector('#admMachineCards [data-machine=app] [data-row="job:peaks"]')`, 10000), 'Machines: Deze server\'s checklist and the job list');
  check(await A.until(`return /± .+ per (uur opname|keer)/.test(document.querySelector('#admMachineCards [data-machine=app] [data-typical=peaks]')?.textContent||'')`), 'a typical run per kind, in Deze server\'s Details',
    await A.ev(`return document.querySelector('#admMachineCards [data-machine=app] details')?.textContent`));
  // Taken: four views with counts, each row in plain words.
  await A.click('#admAllJobs');
  check(await A.until(`return !!document.querySelector('#admJobs .admjob')`),'the job list opens under Bewaken');
  const view = v => A.click(`#admJobs [data-view=${v}]`);
  const inView = v => `document.querySelector('#admJobs')?.dataset.view==='${v}'&&document.querySelector('#admJobs [data-view=${v}]')?.getAttribute('aria-pressed')==='true'`;
  check(await A.ev(`return [...document.querySelectorAll('#admJobs [data-view]')].map(b=>b.querySelector('span').textContent).join()==='Bezig,Wachtend,Mislukt,Klaar vandaag'`), 'Taken: Bezig, Wachtend, Mislukt, Klaar vandaag');
  await view('today');
  check(await A.until(`return ${inView('today')}&&[...document.querySelectorAll('#admJobs .admjob')].length>0&&[...document.querySelectorAll('#admJobs .admjob')].every(r=>r.dataset.state==='done')`), 'Klaar vandaag: only what finished today');
  check(await A.ev(`return [...document.querySelectorAll('#admJobs .admjob[data-state=done] [data-runner]')].some(e=>e.textContent==='Deze server')`), 'finished jobs name the machine: Deze server');
  check(await A.ev(`const r=[...document.querySelectorAll('#admJobs .admjob')];return r.some(x=>/duurde /.test(x.querySelector('[data-took]')?.textContent||''))&&r.every(x=>/^(opname|foto|video)$/.test(x.querySelector('[data-class]')?.textContent||''))`),
    'each row: how long it took, and the kind of subject only', await A.ev(`return document.querySelector('#admJobs .admruns')?.textContent`));
  check(await A.ev(`return !/Repetitie|foto\\.jpg|\\/srv|recordings\\//.test(document.querySelector('#admJobs').textContent)`), 'no titles, file names or paths in the job list');
  await view('queued');
  check(await A.until(`const r=document.querySelector('#admJobs .admjob[data-job="${waiting}"]');return ${inView('queued')}&&!!r&&/begint over (59|60) min/.test(r.querySelector('[data-next]')?.textContent||'')&&!!r.querySelector('[data-cancel]')`), 'Wachtend: the waiting job, when it starts, with Annuleren');
  // Filters: one kind, one machine.
  await A.ev(`const s=document.querySelector('#admJobs [data-filter=kind]');s.value='chapter';s.dispatchEvent(new Event('change'))`);
  check(await A.until(`const rows=[...document.querySelectorAll('#admJobs .admjob')];return rows.length>0&&rows.every(r=>r.querySelector('b').textContent==='Hoofdstuk exporteren')&&!!document.querySelector('#admJobs .admjob[data-job="${waiting}"] [data-cancel]')`), 'filter by kind: the waiting chapter job, with Annuleren');
  check(await A.ev(`return [...document.querySelectorAll('#admJobs [data-filter=machine] option')].map(o=>o.value).join()===',app'`), 'Machine: this server only, no linked machine');
  // Taken on Deze server's card filters the list to it.
  await A.go('/beheer?tab=machines');
  await A.until(`return !!document.querySelector('#admMachineCards [data-machine-jobs=app]')`);
  await A.click('#admMachineCards [data-machine-jobs=app]');
  check(await A.until(`return document.querySelector('#admJobs [data-filter=machine]')?.value==='app'&&document.activeElement?.id==='admRuns'&&!document.querySelector('#admJobs .admjob[data-job="${waiting}"]')`), 'Taken on a card: the list of that machine; the waiting job ran nowhere yet');
  await A.ev(`const s=document.querySelector('#admJobs [data-filter=machine]');s.value='';s.dispatchEvent(new Event('change'))`);
  await view('queued');
  await A.until(`return !!document.querySelector('#admJobs .admjob[data-job="${waiting}"] [data-cancel]')`);
  await A.size(390, 844); await sleep(300);
  check(await A.ev(fitAll('#admRuns select, #admJobs button, #admJobs .admjob')), 'phone: views, filters, rows and buttons fit');
  await shots(A, 'runs', '#admRuns');
  await A.size(1440, 900);
  await A.click(`#admJobs .admjob[data-job="${waiting}"] [data-cancel]`);
  check(await A.until(`return document.querySelector('dialog.dlg')?.textContent.includes('Het origineel blijft zoals het is')`), 'cancel asks first and says the original stays');
  await A.ev(`document.querySelector('dialog.dlg form').requestSubmit()`);
  check(await A.until(`return document.getElementById('toast')?.textContent.includes('bij Mislukt')&&!document.querySelector('#admJobs .admjob[data-job="${waiting}"]')&&document.querySelector('#admJobs [data-view=failed]')?.dataset.n==='1'`, 8000), 'cancelled: it leaves Wachtend, Mislukt counts it');
  check(sql(`SELECT count(*) FROM admin_log WHERE action='job_cancel'`) === '1', 'the cancel is in the audit log');
  await view('failed');
  check(await A.until(`const rows=[...document.querySelectorAll('#admJobs .admjob')],r=document.querySelector('#admJobs .admjob[data-job="${waiting}"]');return rows.length>0&&rows.every(x=>x.dataset.state==='failed')&&r?.textContent.includes('geannuleerd')&&r.querySelector('[data-retry]')?.textContent.trim()==='Opnieuw'&&!r.querySelector('[data-cancel]')`), 'Mislukt: Mislukt · geannuleerd, with Opnieuw');
  await shots(A, 'failed', '#admRuns');
  await A.size(1440, 900);
  await A.click(`#admJobs .admjob[data-job="${waiting}"] [data-retry]`);
  check(await A.until(`const j=(await (await fetch('/api/admin/jobs?kind=chapter')).json()).find(j=>j.id===${waiting});return !!j&&j.state!=='failed'&&document.getElementById('toast')?.textContent.includes('bij Wachtend')&&document.querySelector('#admJobs [data-view=failed]')?.dataset.n==='0'`, 8000), 'Opnieuw: back in the queue, Mislukt is empty');

  // Opslag van opnames: derived bytes per band, no titles.
  await A.go('/beheer?tab=machines&focus=admStorage');
  check(await A.until(`const d=document.querySelector('#admStorage [data-derived]');return d?.textContent.includes('Luisterkopieën')&&d.textContent.includes('Golfvormen')&&!!d.querySelector('[data-derive]')`, 10000), 'Opslag: derived files of the band, by kind', await A.ev(`return document.querySelector('#admStorage')?.textContent`));
  check(await A.ev(`return !document.querySelector('#admStorage').textContent.includes('Repetitie')`), 'no titles in the totals');
  await A.click('#admStorage [data-derive]');
  check(await A.until(`return document.getElementById('toast')?.textContent.includes('Ontbrekende bestanden')`), 'Opnieuw maken wat ontbreekt: queued');
  await shots(A, 'opslag', '#admStorage [data-derived]');
  finish();
} catch (e) { finish(e) }
