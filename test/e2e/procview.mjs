// The musician's view of processing (DESIGN §9, "Verwerking"): the
// recording page lists each step with its state, a failure in plain Dutch
// with "Opnieuw proberen" for the uploader (a bandmate sees who can retry,
// no button), the library badge, a step held while it can run nowhere
// (the original still plays), and a photo or video whose video copy failed:
// visible in the uploader's tray and lightbox, still shareable, retried.
// Failures are forced in the disposable database, as in jobs.mjs. Phone
// (390) and desktop (1440) at the failure and after recovery.
// usage: node test/e2e/procview.mjs <baseURL> <invite1> <invite2> <bin> <db>
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, INV1, INV2, , DB] = process.argv.slice(2);
const sql = q => execFileSync('sqlite3', ['-cmd', '.timeout 5000', DB, q], { encoding: 'utf8' }).trim();
const SHOTS = process.env.E2E_SHOTS;
const DAY = '2026-12-12', NIGHT = 'n2026-12-12_avond_0';
const H = `{'Content-Type':'application/json','X-Akkoord':'1'}`;
async function shots(P, name) {
  if (!SHOTS) return;
  for (const [w, h] of [[390, 844], [1440, 900]]) { await P.size(w, h); await sleep(300); await P.shot(`${SHOTS}/procview-${name}-${w}.png`) }
}
// Does the element fit the viewport horizontally (not clipped on a phone)?
const fits = sel => `const e=document.querySelector(${JSON.stringify(sel)});if(!e)return false;const r=e.getBoundingClientRect();return r.width>0&&r.left>=0&&r.right<=innerWidth`;

let clip = '';
const tmp = mkdtempSync(join(tmpdir(), 'procview-'));
try {
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=25:duration=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-y', join(tmp, 'clip.mp4')]);
  clip = readFileSync(join(tmp, 'clip.mp4')).toString('base64');
} catch { console.log('skip: no ffmpeg here, the video part is left out') }
rmSync(tmp, { recursive: true, force: true });

try {
  const A = await newPage(BASE), B = await newPage(BASE);
  await A.join(INV1, 'Anna'); await B.join(INV2, 'Bas');
  await A.size(1440, 900); await B.size(1440, 900);
  const ff = await A.ev(`return (await (await fetch('/api/recordings/caps')).json()).ffmpeg`);
  check(ff, 'the server makes waveforms here (ffmpeg)');

  // ----- Anna uploads: the steps run and finish -----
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
  check(await A.until(`const r=await (await fetch('${path}')).json();return (r.jobs||[]).some(j=>j.kind==='peaks'&&j.state==='done')&&!(r.jobs||[]).some(j=>j.state==='queued'||j.state==='running')`, 20000), 'the server finished its steps');
  await A.go(`/opnames/${rec.id}`);
  check(await A.until(`return document.querySelector('#rJobs details.rwork summary')?.textContent.includes('Verwerking · klaar')`), 'Verwerking: closed, says it is done');
  check(await A.ev(`const li=document.querySelector('#rJobs li[data-kind=peaks]');return li?.textContent.includes('Golfvorm')&&li.textContent.includes('Klaar')&&!!li.querySelector('[data-tip]')`), 'Golfvorm · Klaar, with an explanation on hover');
  const plain = await A.ev(`return document.getElementById('rJobs').textContent`);
  check(!/server|worker|verwerker|lokaal|machine/i.test(plain), 'no word about where it runs', plain);

  // ----- a step fails: the uploader sees why and retries -----
  sql(`UPDATE jobs SET state='failed',failures=3,error='unreadable input',reason='decode' WHERE recording_id=${rec.id} AND kind='peaks'`);
  await A.go(`/opnames/${rec.id}`);
  check(await A.until(`const d=document.querySelector('#rJobs details.rwork');return d?.open&&d.querySelector('summary').textContent.includes('1 mislukt')`), 'a failure opens Verwerking');
  check(await A.ev(`const li=document.querySelector('#rJobs li[data-kind=peaks]');return li.dataset.state==='failed'&&li.textContent.includes('Mislukt: het bestand kon niet gelezen worden')&&!!li.querySelector('[data-a=jobretry]')`), 'Mislukt: the reason in words, and Opnieuw proberen');
  check(await A.ev(`return document.getElementById('rJobs').textContent.includes('Je kunt al luisteren naar het origineel')`), 'listening to the original still works');
  check(await A.ev(`const l=await (await fetch('/api/recordings/library?kind=alles&group=flat')).json();return l.rows.find(r=>r.id===${rec.id})?.work==='failed'`), 'the library marks it Mislukt for the uploader');
  await A.go('/opnames');
  await A.until("return !!document.querySelector('#vRec.active [data-oscope=whole]')"); await A.click('#vRec.active [data-oscope=whole]'); // S54: whole recordings have their own tab
  check(await A.until(`return document.querySelector('#rList [data-whole="${rec.id}"] [data-work=failed]')?.textContent==='Mislukt'`),'the uploader sees Mislukt on the whole recording');
  await A.click(`[data-wopen="${rec.id}"]`);
  await A.until("return document.querySelector('#rJobs [data-a=jobretry]')");
  await A.size(390, 844); await sleep(300);
  check(await A.ev(fits('#rJobs [data-a=jobretry]')), 'phone: the retry button fits');
  await shots(A, 'failed');

  // Shared with the band: Bas sees the failure, not the button.
  check(await A.ev(`return (await fetch('${path}/share',{method:'POST',headers:${H},body:JSON.stringify({band:true})})).ok`), 'Anna shares the recording');
  await B.go('/opnames');
  await B.until("return !!document.querySelector('#vRec.active [data-oscope=whole]')"); await B.click('#vRec.active [data-oscope=whole]'); // S54: whole recordings have their own tab
  check(await B.until(`const row=document.querySelector('#rList [data-whole="${rec.id}"]');return row&&!row.querySelector('[data-work=failed]')`),'the other band member has no failure badge');
  await B.go(`/opnames/${rec.id}`);
  check(await B.until(`const li=document.querySelector('#rJobs li[data-kind=peaks]');return li?.textContent.includes('Mislukt')&&li.textContent.includes('Anna kan het opnieuw proberen')&&!li.querySelector('[data-a=jobretry]')`), 'Bas: the failure and who can retry, no button');
  check(await B.ev(`return (await fetch('${path}/jobs/peaks/retry',{method:'POST',headers:{'X-Akkoord':'1'}})).status`) === 403, 'Bas: the server refuses his retry');
  check(await B.ev(`const l=await (await fetch('/api/recordings/library?kind=alles&group=flat')).json();return l.rows.some(r=>r.id===${rec.id})&&!l.rows.find(r=>r.id===${rec.id}).work`), 'Bas: no Mislukt badge in his library');

  await A.size(1440, 900); await A.go(`/opnames/${rec.id}`);
  await A.until(`return document.querySelector('#rJobs [data-a=jobretry]')`);
  await A.click('#rJobs [data-a=jobretry]');
  check(await A.until(`const li=document.querySelector('#rJobs li[data-kind=peaks]');return li?.dataset.state==='done'&&li.textContent.includes('Klaar')`, 15000), 'retried: Golfvorm · Klaar (live)', await A.ev(`return document.getElementById('rJobs').textContent`));
  check(await B.until(`return document.querySelector('#rJobs li[data-kind=peaks]')?.dataset.state==='done'`, 8000), 'Bas sees it recover live');
  check(await A.ev(`return (await fetch('${path}/jobs/peaks/retry',{method:'POST',headers:{'X-Akkoord':'1'}})).status`) === 409, 'nothing left to retry');
  await shots(A, 'recovered');

  // ----- placed only on the processing worker, none connected -----
  sql(`UPDATE placement SET mode='worker' WHERE subject='job:proxy'`);
  sql(`UPDATE jobs SET state='failed',failures=3,reason='timeout' WHERE recording_id=${rec.id} AND kind='proxy'`);
  await A.size(1440, 900); await A.go(`/opnames/${rec.id}`);
  check(await A.until(`return document.querySelector('#rJobs li[data-kind=proxy]')?.textContent.includes('Mislukt: duurde te lang')`), 'Luisterkopie: Mislukt: duurde te lang');
  await A.click('#rJobs li[data-kind=proxy] [data-a=jobretry]');
  check(await A.until(`return document.querySelector('#rJobs li[data-kind=proxy]')?.textContent.includes('Wacht tot de verwerking weer beschikbaar is')`), 'held: waits until processing is available again');
  check(await A.ev(`return [200,206].includes((await fetch('${path}/audio',{headers:{Range:'bytes=0-99'}})).status)`), 'the original still plays');
  sql(`UPDATE placement SET mode='auto' WHERE subject='job:proxy'`);

  // Reopen late. The timing job has no public chapter key, recipe or diagnostics.
  sql(`DELETE FROM alignment_pending WHERE recording_id=${rec.id};
    UPDATE jobs SET updated_at=1 WHERE recording_id=${rec.id} AND kind='peaks';
    INSERT INTO jobs(workspace_id,recording_id,kind,chapter,spec_json,state,created_at,updated_at,reason,error)
    SELECT workspace_id,id,'align','hidden-chapter','{"clock":"hidden-clock"}','failed',1,1,'timeout','hidden-diagnostic'
    FROM recordings WHERE id=${rec.id}`);
  await A.go(`/opnames/${rec.id}`);
  check(await A.until(`const li=document.querySelector('#rJobs li[data-kind=align]');return li?.textContent.includes('Timing inschatten')&&li.textContent.includes('Mislukt: duurde te lang')&&!li.querySelector('button')&&document.querySelector('#rJobs li[data-kind=peaks]')?.dataset.state==='done'`), 'after reopening: the failed timing proposal and completed waveform, no unsupported retry');
  check(await A.ev(`return !(await (await fetch('${path}')).text()).includes('hidden-')`), 'no private chapter key, recipe or worker error in the response');
  await shots(A, 'timing');

  // ----- a video copy fails: visible, still shareable, retried -----
  if (clip) {
    const it = await A.ev(`const b=Uint8Array.from(atob(${JSON.stringify(clip)}),c=>c.charCodeAt(0));
      const m=await (await fetch('/api/media',{method:'POST',headers:${H},body:JSON.stringify({night:'${NIGHT}',name:'clip.mp4',size:b.length,type:'video/mp4',client_key:'clip'})})).json();
      await fetch('/api/media/'+m.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
      return (await (await fetch('/api/media/'+m.id+'/complete',{method:'POST',headers:{'X-Akkoord':'1'}})).json())`);
    check(it?.kind === 'video', 'a video uploaded', it);
    check(await A.until(`const m=await (await fetch('/api/media/${it.id}')).json();return m.state==='ready'&&!m.work`, 30000), 'the video is processed');
    sql(`UPDATE media SET stream='',error='stream' WHERE id=${it.id}`);
    sql(`INSERT OR IGNORE INTO jobs(workspace_id,media_id,kind,chapter,spec_json,state,created_at,updated_at)
      SELECT workspace_id,id,'mstream','','{}','failed',1,1 FROM media WHERE id=${it.id}`);
    sql(`UPDATE jobs SET state='failed',failures=3,error='timeout',reason='timeout' WHERE media_id=${it.id} AND kind='mstream'`);
    await A.go(`/opnames/album/${NIGHT}`);
    const tile = `.mtray .mtile[data-id="${it.id}"]`;
    check(await A.until(`return document.querySelector('${tile} .mbusy')?.textContent.includes('Videokopie mislukt: duurde te lang')`, 8000), 'tray: Videokopie mislukt, with the reason', await A.ev(`return document.querySelector('.malb')?.textContent`));
    check(await A.ev(`return !!document.querySelector('${tile} [data-m=retry]')&&!document.querySelector('${tile} input[data-m=pick]').disabled`), 'tray: Opnieuw proberen, and it can still be shared');
    await A.click(`${tile} .mth`);
    check(await A.until(`const f=document.querySelector('dialog.mlb .mlb-f');return f?.textContent.includes('Videokopie mislukt: duurde te lang')&&!!f.querySelector('[data-m=lbretry]')`), 'lightbox: the failure and Opnieuw proberen');
    await A.size(390, 844); await sleep(300);
    check(await A.ev(fits('dialog.mlb [data-m=lbretry]')), 'phone: the lightbox retry fits');
    await shots(A, 'video-failed');
    await A.click('dialog.mlb [data-m=lbclose]');
    await A.size(1440, 900);
    await A.click('.mtray [data-m=share]');
    check(await A.until(`return document.querySelector('.malb > .mgrid .mtile[data-id="${it.id}"]')`, 8000), 'shared with the failed copy: the original is fine');
    await B.go(`/opnames/album/${NIGHT}`);
    check(await B.until(`return document.querySelector('.malb .mtile[data-id="${it.id}"]')`, 8000), 'Bas sees the video');
    check(await B.ev(`return !document.querySelector('.malb .mtile[data-id="${it.id}"] .mbusy')&&!document.querySelector('.malb [data-m=retry]')`), 'Bas: no failure and no retry');
    await A.click(`.malb > .mgrid .mtile[data-id="${it.id}"] [data-m=retry]`);
    check(await A.until(`const m=await (await fetch('/api/media/${it.id}')).json();return m.stream==='copy'&&!m.work&&!m.error`, 30000), 'retried: the video copy is made');
    check(await A.until(`return !document.querySelector('.malb .mtile[data-id="${it.id}"].mfail')`, 8000), 'the tile clears');
    await shots(A, 'video-recovered');
  }
  finish();
} catch (e) { finish(e) }
