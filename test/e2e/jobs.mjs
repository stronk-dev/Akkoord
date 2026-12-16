// Server administration: no private data in the queue, retry with the
// existing row and real audio. The disposable fixture simulates a failure.
import { copyFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { page, check, finish, sleep } from './cdp.mjs';
let server;
const [base, invite, bin, db, addr] = process.argv.slice(2);
const sql = query => execFileSync('sqlite3', ['-cmd', '.timeout 5000', db, query], { encoding:'utf8' }).trim();

try {
  const p = await page(base);
  await p.join(invite, 'Anna');
  check(await p.ev(`return (await fetch('/api/admin/jobs')).status===404 &&
    (await fetch('/api/admin/jobs/1/retry',{method:'POST',headers:{'X-Akkoord':'1'}})).status===404`), 'a member cannot read or retry jobs');
  check(await p.ev(`return (await fetch('/api/admin/storage')).status===404 &&
    (await fetch('/api/admin/storage',{method:'PUT',headers:{'X-Akkoord':'1'}})).status===404`), 'a member cannot read or change storage');
  const ff = await p.ev(`return (await (await fetch('/api/recordings/caps')).json()).ffmpeg`);
  if (ff) {
    // One second, 16-bit mono silence.
    const ok = await p.ev(`const b=new Uint8Array(16044), d=new DataView(b.buffer), tag=(i,s)=>[...s].forEach((c,j)=>b[i+j]=c.charCodeAt(0));
      tag(0,'RIFF');d.setUint32(4,b.length-8,true);tag(8,'WAVEfmt ');d.setUint32(16,16,true);d.setUint16(20,1,true);d.setUint16(22,1,true);
      d.setUint32(24,8000,true);d.setUint32(28,16000,true);d.setUint16(32,2,true);d.setUint16(34,16,true);tag(36,'data');d.setUint32(40,16000,true);
      const headers={'X-Akkoord':'1','Content-Type':'application/json'};
      const rec=await (await fetch('/api/recordings',{method:'POST',headers,body:JSON.stringify({name:'Secret source',day:'2026-12-12',size:b.length})})).json();
      const path='/api/recordings/'+rec.id;
      return (await fetch(path+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b})).ok && (await fetch(path+'/complete',{method:'POST',headers})).ok`);
    check(ok, 'private upload');
    check(await p.until(`const r=await (await fetch('/api/recordings/1')).json();return r.jobs.some(j=>j.kind==='proxy'&&j.state==='done')`,15000), 'the local runner finishes');
    check(await p.until(`const r=await (await fetch('/api/recordings/1/parts')).json();return !r.available&&r.state==='queued'`),
      'no parts worker installed: the original remains queued separately');
    sql(`UPDATE jobs SET state='failed',failures=3,error='Secret source' WHERE kind='proxy'`);
  }
  execFileSync(bin,['admin','grant','-account',sql('SELECT id FROM accounts LIMIT 1'),'-data',db]);
  // A non-GPU test host can still exercise a week of activity and a
  // disappearing device. Keep the actual admin checks and health request.
  const fixture = await p.send('Page.addScriptToEvaluateOnNewDocument', {source:`
    (() => {
      const real = window.fetch;
      window.restoreFetch = () => { window.fetch = real };
      window.fetch = async (...args) => {
        const response = await real(...args);
        if (!response.ok || !String(args[0]).endsWith('/api/admin/health')) return response;
        const h = await response.json();
        const card = (id, reason) => ({id,reason,busy:15,encode:reason==='video'?35:0,decode:0,free:17280,
          week:Array.from({length:168},(_,i)=>i<24?-1:i%24>=16&&i%24<22?72:5)});
        const active = window.fixtureWorker === 'active';
        h.stems_queue = {queued:24,running:+active,done:133,failed:1};
        h.stems = window.fixtureWorker === 'offline' ? null : {
          device:active?'cuda:0':'',slot:42,active,short:false,progress:active ? 0.47 : 0,
          devices:[card('cuda:0',active?'':'video'),card('cuda:1','memory'),card('cpu','disabled')]
        };
        return Response.json(h);
      };
    })();`});
  await p.go('/beheer?tab=server');
  check(await p.until(`return document.querySelector('#admStems dd')?.textContent==='24' &&
    document.querySelector('#admStems')?.textContent.includes('Videoverwerking bezig')`),'Partijen shows aggregate backlog and live veto');
  await p.click('#admStems summary');
  check(await p.ev(`return document.querySelectorAll('#admStems details[open] .admweek i').length===168 &&
    document.querySelector('#admStems details[open]').textContent.includes('di 22:00')`),'hourly week and next quiet slot');
  check(await p.until(`return !!document.querySelector('#admJobs [data-refresh]')`), 'jobs panel on server tab');
  check(await p.until(`return document.querySelector('#admStorage [name=policy]')?.value==='local' && document.querySelector('#admStorage [value=s3]').disabled`),'local default, unconfigured S3 disabled');
  check(await p.ev(`const d=await (await fetch('/api/admin/storage')).json();return !d.s3&&!JSON.stringify(d).includes('Secret')&&d.bands.length>0`),'storage only shows aggregate metadata');
  const change=async v=>{
    await p.ev(`const f=document.querySelector('#admStorage form:last-of-type'),s=f.querySelector('[name=policy]');s.value=${JSON.stringify(v)};s.dispatchEvent(new Event('change'));f.requestSubmit()`);
    check(await p.until(`const d=await (await fetch('/api/admin/storage')).json();return d.bands[0].override===${JSON.stringify(v)}&&document.querySelector('#admStorage form:last-of-type [name=policy]')?.value===${JSON.stringify(v)}`),'band override '+(v||'inherits again'));
  };
  await change('local');
  await sleep(100);
  await change('');
  await p.ev(`document.querySelector('#secAlerts [data-kind=admin_granted] [data-seen]')?.click()`);
  const jobs = await p.ev(`return (await fetch('/api/admin/jobs')).json()`);
  check(Array.isArray(jobs)&&jobs.every(j=>Object.keys(j).every(k=>['id','kind','band','state','since','attempt','retry'].includes(k))) && !JSON.stringify(jobs).includes('Secret'), 'admin gets only operational metadata', jobs);
  if (ff) check(await p.until(`const j=document.querySelector('.admjob');return j?.textContent.includes('Testband')&&j.textContent.includes('Mislukt')&&!!j.querySelector('[data-retry]')`), 'failed tasks first with retry');
  else check(!jobs.length,'no ffmpeg, no encoder jobs');
  for (const [w,h] of [[1440,900],[390,844]]) {
    await p.size(w,h);
    await p.ev(`document.getElementById('admStems').scrollIntoView({block:'center',behavior:'instant'})`);
    await sleep(160);
    check(await p.ev(`return [...document.querySelectorAll('#admStems, #admStems dl, #admStems details[open] .admweek, #admStems summary')].every(e=>{const r=e.getBoundingClientRect();return r.right<=innerWidth+1&&r.left>=0&&e.scrollWidth<=e.clientWidth+1})`),'Partijen queue and profile fit at '+w);
    if(process.env.JOB_SHOTS) await p.shot(process.env.JOB_SHOTS+'/stems-'+w+'.png');
    await p.ev(`document.getElementById('admStorage').scrollIntoView({block:'center',behavior:'instant'})`);
    await sleep(160);
    check(await p.ev(`return [...document.querySelectorAll('#admStorage,.admpl,#admStorage button,#admStorage select')].every(e=>{const r=e.getBoundingClientRect();return r.right<=innerWidth+1&&r.left>=0&&e.scrollWidth<=e.clientWidth+1})`),'storage fits at '+w);
    if(process.env.JOB_SHOTS) await p.shot(process.env.JOB_SHOTS+'/storage-'+w+'.png');
    await p.ev(`document.getElementById('admJobs').scrollIntoView({block:'center',behavior:'instant'})`);
    await sleep(160);
    check(await p.ev(`return [...document.querySelectorAll('#admJobs,.admjob,#admJobs button')].every(e=>{const r=e.getBoundingClientRect();return r.right<=innerWidth+1&&r.left>=0&&e.scrollWidth<=e.clientWidth+1})`),'jobs fit at '+w);
    if(process.env.JOB_SHOTS) await p.shot(process.env.JOB_SHOTS+'/jobs-'+w+'.png');
  }
  await p.ev(`window.fixtureWorker='active';document.querySelector('#admStems button').click()`);
  check(await p.until(`return document.querySelector('#admStems progress')?.value===.47 && !!document.querySelector('#admStems details[open]')`),'refresh shows active separation and retains the expanded profile');
  await p.ev(`window.fixtureWorker='offline';document.querySelector('#admStems button').click()`);
  check(await p.until(`return document.querySelector('#admStems').textContent.includes('Geen verbinding') && !document.querySelector('#admStems progress')`),'offline worker clears stale progress');
  await p.ev('window.restoreFetch()');
  await p.send('Page.removeScriptToEvaluateOnNewDocument', {identifier:fixture.identifier});
  if(ff){
    const j=jobs.find(j=>j.kind==='proxy');
    await p.click('#admJobs [data-retry]');
    check(await p.until(`const j=(await (await fetch('/api/admin/jobs')).json()).find(x=>x.id===${j.id});return j.state==='done'&&j.attempt===${j.attempt}+1`,15000),'same task succeeds on retry');
    await p.click('#admJobs [data-refresh]');
    check(await p.until(`return !document.querySelector('#admJobs [data-retry]') && document.querySelector('#admJobs').textContent.includes('Poging 2')`),'successful task cannot be retried');
    check(sql("SELECT count(*) FROM admin_log WHERE action='job_retry'")==='1','retry audited');
    // Restart the disposable server with an expired lease. Both bands
    // have pending work, plus a stale worker that must back off.
    process.kill(Number(process.env.SERVER_PID));
    await sleep(400);
    const dir = join(dirname(db),'recordings');
    copyFileSync(join(dir,'1.wav'),join(dir,'2.wav'));
    sql(`INSERT INTO recordings (workspace_id,day,ext,state,size,received,probed,peak_rate,proxy_ext)
      VALUES(2,'2026-12-12','wav','draft',16044,16044,1,8000,'webm');
      UPDATE jobs SET state='queued' WHERE kind='peaks';
      UPDATE jobs SET state='leased',runner_id='local',lease_until=1 WHERE kind='proxy';
      INSERT INTO jobs (workspace_id,recording_id,kind,spec_json,created_at,updated_at)
      VALUES (2,2,'peaks','{}',1,1),(2,2,'proxy','{}',2,2);`);
    server = spawn(bin,['-addr',addr,'-data',db],{stdio:'ignore'});
    for(let i=0;i<100 && sql("SELECT count(*) FROM jobs WHERE state!='done' AND kind!='parts'")!=='0';i++) await sleep(100);
    check(sql("SELECT count(*) FROM jobs WHERE state!='done' AND kind!='parts'")==='0', 'restarted server finishes queued and expired jobs');
    check(sql("SELECT count(*) FROM jobs WHERE kind='parts' AND state='queued' AND attempt=0")==='2',
      'startup backfills the second original and the encoder leaves both parts jobs untouched');
    check(sql("SELECT group_concat(workspace_id) FROM (SELECT workspace_id FROM jobs WHERE kind IN ('proxy','peaks') ORDER BY served)")==='2,1,2,1','the least recently served band gets the next turn');
    check(sql("SELECT attempt FROM jobs WHERE recording_id=1 AND kind='proxy'")==='3','restart reclaimed the expired lease on the same row');
  }
} catch(e){finish(e)}
finally { server?.kill() }
finish();
