// Server administration: no private data in the queue, retry with the
// existing row and real audio. The disposable fixture simulates a failure.
import { execFileSync } from 'node:child_process';
import { page, check, finish, sleep } from './cdp.mjs';
const [base, invite, bin, db] = process.argv.slice(2);
const sql = query => execFileSync('sqlite3', ['-cmd', '.timeout 5000', db, query], { encoding:'utf8' }).trim();

try {
  const p = await page(base);
  await p.join(invite, 'Anna');
  check(await p.ev(`return (await fetch('/api/admin/jobs')).status===404 &&
    (await fetch('/api/admin/jobs/1/retry',{method:'POST',headers:{'X-Akkoord':'1'}})).status===404`), 'a member cannot read or retry jobs');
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
    sql(`UPDATE jobs SET state='failed',failures=3,error='Secret source' WHERE kind='proxy'`);
  }
  execFileSync(bin,['admin','grant','-account',sql('SELECT id FROM accounts LIMIT 1'),'-data',db]);
  await p.go('/beheer?tab=server');
  check(await p.until(`return !!document.querySelector('#admJobs [data-refresh]')`), 'jobs panel on server tab');
  const jobs = await p.ev(`return (await fetch('/api/admin/jobs')).json()`);
  check(Array.isArray(jobs)&&jobs.every(j=>Object.keys(j).every(k=>['id','kind','band','state','since','attempt','retry'].includes(k))) && !JSON.stringify(jobs).includes('Secret'), 'admin gets only operational metadata', jobs);
  if (ff) check(await p.until(`const j=document.querySelector('.admjob');return j?.textContent.includes('Testband')&&j.textContent.includes('Mislukt')&&!!j.querySelector('[data-retry]')`), 'failed tasks first with retry');
  else check(!jobs.length,'no ffmpeg, no encoder jobs');
  for (const [w,h] of [[1440,900],[390,844]]) {
    await p.size(w,h);
    await p.ev(`document.getElementById('admJobs').scrollIntoView({block:'center',behavior:'instant'})`);
    await sleep(160);
    check(await p.ev(`return [...document.querySelectorAll('#admJobs,.admjob,#admJobs button')].every(e=>{const r=e.getBoundingClientRect();return r.right<=innerWidth+1&&r.left>=0&&e.scrollWidth<=e.clientWidth+1})`),'jobs fit at '+w);
    if(process.env.JOB_SHOTS) await p.shot(process.env.JOB_SHOTS+'/jobs-'+w+'.png');
  }
  if(ff){
    const j=jobs.find(j=>j.kind==='proxy');
    await p.click('#admJobs [data-retry]');
    check(await p.until(`const j=(await (await fetch('/api/admin/jobs')).json()).find(x=>x.id===${j.id});return j.state==='done'&&j.attempt===${j.attempt}+1`,15000),'same task succeeds on retry');
    await p.click('#admJobs [data-refresh]');
    check(await p.until(`return !document.querySelector('#admJobs [data-retry]') && document.querySelector('#admJobs').textContent.includes('Poging 2')`),'successful task cannot be retried');
    check(sql("SELECT count(*) FROM admin_log WHERE action='job_retry'")==='1','retry audited');
  }
} catch(e){finish(e)}
finish();
