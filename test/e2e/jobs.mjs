// Server administration: no private data in the queue, retry with the
// existing row and real audio. The disposable fixture simulates a failure.
import { copyFileSync, readFileSync } from 'node:fs';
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
  check(await p.ev(`for(const method of ['GET','POST','PUT']){
    if((await fetch('/api/admin/parts-policy',{method,headers:{'X-Akkoord':'1'}})).status!==404)return false;
  }return true`),'a member cannot read, preview or change automatic separation policy');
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
  // The actual loopback service accepts synthetic telemetry. Keep the
  // credential and job capabilities outside the browser process.
  const key = readFileSync(db+'.token','utf8'), worker = '127.0.0.1:' + (+new URL(base).port + 1);
  const send = (route, payload, lease='') => fetch('http://'+worker+route, {
    method:'POST', headers:{Authorization:'Bearer '+key,'X-Model':'mel-ht-v1','X-Lease':lease},
    body:JSON.stringify(payload)
  });
  const card = (id, reason) => ({id,reason,busy:15,encode:reason==='video'?35:0,decode:0,free:17280,
    week:Array.from({length:168},(_,i)=>i<24?-1:i%24>=16&&i%24<22?72:5)});
  const report = active => send('/status',{
    device:active?'cuda:0':'',slot:42,active,short:false,progress:active ? 0.47 : 0,
    devices:[card('cuda:0',active?'':'video'),card('cuda:1','memory'),card('cpu','disabled')]
  });
  // Beheer → Machines holds the machine cards, the device load and the
  // storage choice; Beheer → Server keeps the Partijen policy and the queue.
  const tab = async name => {
    await p.ev(`document.querySelector('#admWrap [data-tab=${name}]').click()`);
    check(await p.until(`return !!document.querySelector('${name==='machines'?'#admLoad:not([hidden]) button':'#admJobs [data-refresh]'}')`), 'Beheer → '+name);
  };
  await p.go('/beheer');
  check(await p.until(`return !!document.querySelector('#admSummary a[href*="admCompute"]') && !!document.querySelector('#admSummary a[href*="admMirror"]')`),'both machines are reachable from the overview');
  await p.click('#admSummary a[href*="admCompute"]');
  check(await p.until(`return document.activeElement?.id==='admCompute' && location.search.includes('tab=machines')`),'the processing link focuses the machine');
  check(await p.until(`return document.querySelector('#admLoad')?.textContent.includes('Geen verbinding')`),'waiting for the first device sample');
  await tab('server');
  check(await p.until(`return document.querySelector('#admPartPolicy [data-parts-queue]')?.textContent.includes('offline') &&
    (!${ff}||document.querySelector('#admJobs [data-parts-wait]')?.textContent.includes('offline'))`),'offline machine explains the queue before the first sample');
  check((await report(false)).ok,'loopback accepts synthetic device measurements');
  await tab('machines');
  await p.click('#admLoad button');
  check(await p.until(`return document.querySelector('#admLoad dd')?.textContent==='${ff?1:0}' &&
    document.querySelector('#admLoad')?.textContent.includes('Videoverwerking bezig')`),'Partijen shows aggregate backlog and live veto');
  await p.click('#admLoad summary');
  check(await p.ev(`return document.querySelectorAll('#admLoad details[open] .admweek i').length===168 &&
    document.querySelector('#admLoad details[open]').textContent.includes('di 22:00')`),'hourly week and next quiet slot');
  check(await p.until(`return document.querySelector('#admStorage [name=policy]')?.value==='local' && document.querySelector('#admStorage [value=s3]').disabled`),'local default, unconfigured S3 disabled');
  check(await p.ev(`const d=await (await fetch('/api/admin/storage')).json();return !d.s3&&!JSON.stringify(d).includes('Secret')&&d.bands.length>0`),'storage only shows aggregate metadata');
  check(await p.ev(`const d=await (await fetch('/api/admin/storage')).json();
    return d.space.reserve>0 && d.space.pending>=0 && d.transfers.waiting===0 &&
      document.querySelector('#admStorage [data-space]')?.textContent.includes('reserve')`),'upload reservations and copy backlog are visible to admins');
  const change=async v=>{
    await p.ev(`const f=document.querySelector('#admStorage form:last-of-type'),s=f.querySelector('[name=policy]');s.value=${JSON.stringify(v)};s.dispatchEvent(new Event('change'));f.requestSubmit()`);
    check(await p.until(`const d=await (await fetch('/api/admin/storage')).json();return d.bands[0].override===${JSON.stringify(v)}&&document.querySelector('#admStorage form:last-of-type [name=policy]')?.value===${JSON.stringify(v)}`),'band override '+(v||'inherits again'));
  };
  await change('local');
  await sleep(100);
  await change('');
  await tab('server');
  check(await p.until(`return document.querySelector('#admPartPolicy [data-parts-queue]')?.hidden &&
    (!${ff}||document.querySelector('#admJobs [data-parts-wait]')?.textContent==='Wacht')`),'connection clears offline labels in both queue views');
  await p.ev(`document.querySelector('#secAlerts [data-kind=admin_granted] [data-seen]')?.click()`);
  const jobs = await p.ev(`return (await fetch('/api/admin/jobs')).json()`);
  check(Array.isArray(jobs)&&jobs.every(j=>Object.keys(j).every(k=>['id','kind','band','state','since','attempt','retry','runner','ran_ms','reason','cancel'].includes(k))) && !JSON.stringify(jobs).includes('Secret'), 'admin gets only operational metadata', jobs);
  if (ff) check(await p.until(`const j=document.querySelector('.admjob');return j?.textContent.includes('Testband')&&j.textContent.includes('Mislukt')&&!!j.querySelector('[data-retry]')`), 'failed tasks first with retry');
  else check(!jobs.length,'no ffmpeg, no encoder jobs');
  for(const kind of ['parts','storage']){
    await tab('machines');
    await p.click(`#${kind==='parts'?'admCompute':'admMirror'} a[href*="kind=${kind}"]`);
    check(await p.until(`return document.querySelector('#admJobs select')?.value==='${kind}'&&document.activeElement?.id==='admJobs'`),'open the '+kind+' queue from its machine');
    check(await p.ev(`const rows=await (await fetch('/api/admin/jobs?kind=${kind}')).json();
      return rows.length===document.querySelectorAll('#admJobs .admjob').length&&rows.every(j=>j.kind==='${kind}')&&
        rows.length===${jobs.filter(j=>j.kind===kind).length}`),'only jobs for '+kind);
  }
  await p.ev(`const s=document.querySelector('#admJobs select');s.value='';s.dispatchEvent(new Event('change'))`);
  check(await p.until(`return document.querySelectorAll('#admJobs .admjob').length===${jobs.length}`),'all jobs restored');
  const choose = (key,v)=>p.ev(`const s=document.querySelector('#admPartPolicy [name=${key}]');
    s.value=${JSON.stringify(String(v))};s.dispatchEvent(new Event('change',{bubbles:true}))`);
  const policy = `(await (await fetch('/api/admin/parts-policy')).json())`;
  const impact = '#admPartPolicy [data-impact]';
  const review = async rule=>{
    await choose('rule',rule);
    check(await p.until(`return !!document.querySelector('${impact} [type=submit]')`),'preview '+(rule||'inheritance')+' before saving');
  };
  check(await p.until(`return document.querySelector('#admPartPolicy [name=rule]')?.value==='all'`),'all recordings processed by default');
  await review('takes');
  check(await p.ev(`const d=${policy}, t=document.querySelector('${impact}').textContent;
    return d.default==='all'&&!JSON.stringify(d).includes('Secret')&&
      t.includes('${ff?'1 opname uit de wachtrij':'De wachtrij blijft gelijk'}')`),'preview shows aggregate impact without applying');
  const shots=process.env.JOB_SHOTS||process.env.E2E_SHOTS;
  const sizes = [[1440,900],[390,844]];
  for (const [w,h] of sizes) {
    await p.size(w,h);
    await p.ev(`document.getElementById('admPartPolicy').scrollIntoView({block:'center',behavior:'instant'})`);
    check(await p.ev(`return !!document.querySelector('${impact}')&&[...document.querySelectorAll('#admPartPolicy,#admPartPolicy select,#admPartPolicy button,${impact}')].every(e=>{const r=e.getBoundingClientRect();return r.right<=innerWidth+1&&r.left>=0&&e.scrollWidth<=e.clientWidth+1})`),'policy controls and preview fit at '+w);
    if(shots) await p.shot(shots+'/parts-policy-'+w+'.png');
    await p.ev(`document.getElementById('admJobs').scrollIntoView({block:'center',behavior:'instant'})`);
    await sleep(160);
    check(await p.ev(`return [...document.querySelectorAll('#admJobs,.admjob,#admJobs button')].every(e=>{const r=e.getBoundingClientRect();return r.right<=innerWidth+1&&r.left>=0&&e.scrollWidth<=e.clientWidth+1})`),'jobs fit at '+w);
    if(shots) await p.shot(shots+'/jobs-'+w+'.png');
  }
  await p.click(impact+' [type=button]');
  check(await p.ev(`return !document.querySelector('${impact}')&&document.querySelector('#admPartPolicy [name=rule]').value==='all'`),'cancel returns to saved policy');
  await tab('machines');
  await p.click('#admLoad summary');
  for (const [w,h] of sizes) {
    await p.size(w,h);
    await p.ev(`document.getElementById('admLoad').scrollIntoView({block:'center',behavior:'instant'})`);
    await sleep(160);
    check(await p.ev(`const chart=document.querySelector('#admLoad details[open] .admweek');return chart && chart.offsetHeight<=190 && chart.querySelectorAll('i').length===168 && [...chart.querySelectorAll('i')].every(e=>e.offsetWidth>=5 && e.offsetWidth<42 && e.offsetHeight===13) && [...document.querySelectorAll('#admLoad, #admLoad dl, #admLoad details[open] .admweek, #admLoad summary')].every(e=>{const r=e.getBoundingClientRect();return r.right<=innerWidth+1&&r.left>=0&&e.scrollWidth<=e.clientWidth+1})`),'Partijen queue and profile fit at '+w);
    if(shots) await p.shot(shots+'/stems-'+w+'.png');
    await p.ev(`document.getElementById('admStorage').scrollIntoView({block:'center',behavior:'instant'})`);
    await sleep(160);
    check(await p.ev(`return [...document.querySelectorAll('#admStorage,.admpl,#admStorage button,#admStorage select')].every(e=>{const r=e.getBoundingClientRect();return r.right<=innerWidth+1&&r.left>=0&&e.scrollWidth<=e.clientWidth+1})`),'storage fits at '+w);
    if(shots) await p.shot(shots+'/storage-'+w+'.png');
  }
  // Only the aggregate worker report is synthetic. The server integration
  // test exercises a paired disk, stale approvals and an actual revocation.
  await p.ev(`window.vaultFetch=window.fetch;
    window.workerSample={version:'v2026.12.17.3',enabled:true,connected:true,healthy:true,ready:true,revoked:false,session:'fixture',encrypted:true,
      trust:{app_expires:Date.now()/1000+86400*90,worker_expires:Date.now()/1000+86400*90,fingerprint:'a1'.repeat(32)},remote_only:false,seen:Date.now()/1000,expires:Date.now()/1000+86400*90,free:2**40,used:2**36,
      cache:2**29,limit:30*2**30,missing:0,unknown:0};
    window.fetch=async(path,options)=>{
      const r=await window.vaultFetch.call(window,path,options);
      if(path==='/api/admin/health'&&r.ok&&window.workerState){
        const h=await r.json();
        if(window.workerState==='paused'){h.stems=null;h.stems_worker.paused=true}
        if(window.workerState==='stale'){h.stems=null;h.stems_worker.stale=true;h.stems_worker.seen-=120}
        if(window.workerState==='idle')h.stems_queue.queued=0;
        return Response.json(h);
      }
      if(path!='/api/admin/storage' ||(options?.method||'GET')!=='GET'||!r.ok) return r;
      const data=await r.json();return Response.json({...data,worker:window.workerSample});
    }`);
  const refreshStorage=()=>p.click('#admStorage [data-refresh]');
  await refreshStorage();
  check(await p.until(`const root=document.querySelector('#admStorage'),card=document.querySelector('#admMirror');return card.textContent.includes('Verbonden')&&
    card.textContent.includes('Akkoord versleutelt de bestanden vóór verzending')&&root.querySelector('[value=s3]').disabled&&
    !root.querySelector('[value="local+s3"]').disabled`),'app encrypts before sending to the storage machine');
  const showRole = async (sample,role,expected)=>{
    check(await p.until(`return document.querySelector('#${role} .admpill')?.textContent==='${expected}' &&
      document.getElementById('${role}').textContent.includes('v2026.12.17.3') &&
      !document.querySelector('#admMachines').textContent.includes('Secret')`),sample+' reports last contact and release without private data');
    for(const [w,h] of sizes){
      await p.size(w,h);
      await p.ev(`document.getElementById('${role}').scrollIntoView({block:'center',behavior:'instant'})`);
      check(await p.ev(`return [...document.querySelectorAll('#admMachines,.admcard#${role},#${role} dd,#${role} button')].every(e=>{
        const r=e.getBoundingClientRect();return r.right<=innerWidth+1&&r.left>=0&&e.scrollWidth<=e.clientWidth+1
      })`),sample+' worker card and actions fit at '+w);
      if(sample==='paused'||sample==='stale')check(await p.ev(`const hint=document.querySelector('#${role} .admworkerhint');
        return !!hint && getComputedStyle(hint).display==='block' && hint.querySelectorAll('code').length &&
          [...hint.querySelectorAll('code')].every(c=>c.offsetWidth<=hint.clientWidth) && hint.offsetHeight<120`),
        sample+' recovery instructions stay together at '+w);
      if(shots)await p.shot(shots+'/workers-'+sample+'-'+w+'.png');
    }
  };
  const sample={version:'v2026.12.17.3',device:'cuda:0',devices:[card('cuda:0','')],slot:42};
  check((await send('/status',{...sample,model:'missing'})).ok,'the worker can report a missing model without a path');
  await p.click('#admLoad button');
  await showRole('missing','admCompute','Model ontbreekt');
  check(await p.ev(`const h=await (await fetch('/api/admin/health')).json();
    return !h.stems&&h.stems_worker.seen>0&&h.stems_worker.model==='missing'&&h.stems_worker.workspace===0`),'failed preflight keeps authentication evidence but is unavailable');
  check((await send('/status',{...sample,model:'ready'})).ok,'the worker can recover');
  for(const [mode,label] of [['idle','In rust'],['paused','Gepauzeerd'],['stale','Contact verlopen']]){
    await p.ev(`window.workerState='${mode}'`);
    await p.click('#admLoad button');
    await showRole(mode,'admCompute',label);
  }
  await p.ev(`delete window.workerState;window.workerSample.revoked=true`);
  await refreshStorage();
  await showRole('revoked','admMirror','Ingetrokken');
  await p.ev(`window.workerSample.revoked=false`);
  await refreshStorage();
  check(await p.until(`return document.querySelector('#admMirror .admpill')?.textContent==='Verbonden'`),'storage access restored in the fixture');
  await report(false);
  await p.click('#admLoad button');
  check(await p.until(`return document.querySelector('#admLoad')?.textContent.includes('Videoverwerking bezig')`),'measurement restored');
  await p.click('#admStorage [data-audit]');
  check(await p.until(`return document.querySelector('[data-audit-results]').textContent.includes('verwijdert niets')`),'compare local recording files without a deletion');
  await p.click('#admMirror [data-trust] summary');
  check(await p.ev(`const card=document.querySelector('#admMirror');return card.querySelector('[data-trust]').open &&
    card.querySelector('.admPin').textContent==='a1'.repeat(32)&&!document.querySelector('#admStorage [value="s3+local"]')&&card.textContent.includes('TLS 1.3')`),'trust details and a single storage machine copy');
  for(const [w,h] of sizes){
    await p.size(w,h);
    await p.ev(`document.querySelector('#admMirror').scrollIntoView({block:'start',behavior:'instant'});window.scrollBy(0,-65)`);
    await sleep(160);
    check(await p.ev(`return [...document.querySelectorAll('#admStorage,#admMirror,#admMirror dd,#admMirror .admPin,#admMirror button,#admStorage button,#admStorage select')].every(e=>{const r=e.getBoundingClientRect();return r.right<=innerWidth+1&&r.left>=0&&e.scrollWidth<=e.clientWidth+1})`),'storage machine status and actions fit at '+w);
    if(shots){
      await p.shot(shots+'/worker-'+w+'.png');
      await p.ev(`document.querySelector('[data-audit-results]').scrollIntoView({block:'center',behavior:'instant'})`);
      await p.shot(shots+'/audit-'+w+'.png');
    }
  }
  await p.ev(`const f=document.querySelector('#admStorage form:last-of-type'),s=f.querySelector('[name=policy]');s.value='local+s3';s.dispatchEvent(new Event('change'));f.requestSubmit()`);
  check(await p.until(`return document.querySelector('.dlg[open]')?.textContent.includes('De toegangsrechten in Akkoord blijven gelijk')`),'confirm before copying existing recordings');
  await p.click('.dlg[open] [type=button]');
  await p.click('#admMirror [data-revoke]');
  check(await p.until(`return document.querySelector('.dlg[open]')?.textContent.includes('Bestanden blijven bewaard')`),'revocation requires confirmation');
  await p.click('.dlg[open] [type=button]');
  await p.ev(`Object.assign(window.workerSample,{healthy:false,connected:false,ready:false,encrypted:false})`);
  await refreshStorage();
  check(await p.until(`const card=document.querySelector('#admMirror');return card.textContent.includes('Contact verlopen')&&
    card.textContent.includes('beluisteren')&&document.querySelector('#admStorage [value="local+s3"]').disabled`),'offline blocks new copies and explains plaintext access');
  await p.ev(`window.fetch=window.vaultFetch;delete window.vaultFetch;delete window.workerSample`);
  await refreshStorage();
  check(await p.until(`return document.querySelector('#admMirror .admpill')?.textContent==='Niet gekoppeld' && !document.querySelector('#admMirror [data-trust]')`),'unpaired view restored');
  await report(true);
  await p.click('#admLoad button');
  check(await p.until(`return document.querySelector('#admLoad progress')?.value===.47 && !!document.querySelector('#admLoad details[open]')`),'refresh shows active separation and retains the expanded profile');
  await report(false);
  await p.click('#admLoad button');
  check(await p.until(`return !document.querySelector('#admLoad progress')`),'idle machine clears stale progress');
  if(ff){
    await tab('server');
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
    server = spawn(bin,['-addr',addr,'-data',db,'-stems-listen',worker,'-stems-token-file',db+'.token'],{stdio:'ignore'});
    for(let i=0;i<100 && sql("SELECT count(*) FROM jobs WHERE state!='done' AND kind!='parts'")!=='0';i++) await sleep(100);
    check(sql("SELECT count(*) FROM jobs WHERE state!='done' AND kind!='parts'")==='0', 'restarted server finishes queued and expired jobs');
    check(sql("SELECT count(*) FROM jobs WHERE kind='parts' AND state='queued' AND attempt=0")==='2',
      'startup backfills the second original and the encoder leaves both parts jobs untouched');
    check(sql("SELECT group_concat(workspace_id) FROM (SELECT workspace_id FROM jobs WHERE kind IN ('proxy','peaks') ORDER BY served)")==='2,1,2,1','the least recently served band gets the next turn');
    check(sql("SELECT attempt FROM jobs WHERE recording_id=1 AND kind='proxy'")==='3','restart reclaimed the expired lease on the same row');
    check((await send('/status',{device:'cpu',devices:[{id:'cpu',free:12345,week:Array(168).fill(-1)}]})).status===204,'loopback worker reports readiness');
    const {lease}=await (await send('/claim',{short:false})).json();
    check(!!lease && (await send('/heartbeat',{progress:.4},lease)).ok,'the worker picks up a pre-existing original');
    await p.go('/beheer?tab=machines');
    check(await p.until(`return [...document.querySelectorAll('#admLoad dd')].map(e=>e.textContent).join()==='1,1,0,0'`),'real admin counts include the running backfill and queued recording');
    check((await send('/yield',{},lease)).ok && (await send('/heartbeat',{progress:.8},lease)).status===409, 'released lease cannot write progress');
    check(sql("SELECT count(*) FROM jobs WHERE kind='parts' AND state='queued' AND failures=0")==='2','backfill yields without burning retries');
    await p.click('#admLoad button');
    check(await p.until(`return [...document.querySelectorAll('#admLoad dd')].map(e=>e.textContent).join()==='2,0,0,0'`),'refreshed counts reflect released work');
  }
  // A concurrent save must invalidate the admin's preview. Clear the override
  // through the UI and apply the narrower server default to existing jobs.
  await tab('server');
  check(await p.until(`return document.querySelector('#admPartPolicy [name=rule]')?.value==='all'`),'policy ready');
  await review('takes');
  const band=await p.ev(`const d=${policy}, band=(await (await fetch('/api/me')).json()).workspace.id;
    const r=await fetch('/api/admin/parts-policy',{method:'PUT',headers:{'X-Akkoord':'1','Content-Type':'application/json'},
      body:JSON.stringify({band,policy:'all',rev:d.rev})});return r.ok&&band`);
  check(!!band,'another administrator sets a band override');
  await p.click(impact+' [type=submit]');
  check(await p.until(`return document.querySelector('#admPartPolicy [role=status]')?.textContent.includes('Iemand heeft')&&
    document.querySelector('#admPartPolicy [name=rule]').value==='all'&&!document.querySelector('${impact}')`),'stale preview rejected and latest policy shown');
  await choose('scope',band);
  check(await p.ev(`return document.querySelector('#admPartPolicy [name=rule]').value==='all'`),'latest band override shown');
  await review('');
  await p.click(impact+' [type=submit]');
  check(await p.until(`return !document.querySelector('#admPartPolicy [name=scope]').disabled&&
    ${policy}.bands.find(b=>b.id===${band}).override===''`),'band inherits the default again');
  await choose('scope',0);
  await review('takes');
  await p.click(impact+' [type=submit]');
  check(await p.until(`return ${policy}.default==='takes'&&document.querySelector('#admPartPolicy [name=rule]')?.value==='takes'&&
    !document.querySelector('#admPartPolicy [name=rule]').disabled`),'apply the reviewed server default');
  await review('all');
  check(await p.ev(`return document.querySelector('${impact}').textContent.includes('${ff?'2 opnames extra in de wachtrij':'De wachtrij blijft gelijk'}')`),'returning to all previews the deferred backlog');
  await p.click(impact+' [type=button]');
  if(ff){
    await report(false);
    await p.go('/opnames/1');
    const request='#rParts [data-parts-request]';
    check(await p.until(`return !!document.querySelector('${request}')`),'uploader can request the deferred session');
    for(const [w,h] of sizes){
      await p.size(w,h);
      await p.ev(`document.querySelector('${request}').scrollIntoView({block:'center',behavior:'instant'})`);
      check(await p.ev(`const b=document.querySelector('${request}'),r=b.getBoundingClientRect();
        return r.left>=0&&r.right<=innerWidth+1&&r.width>0&&b.scrollWidth<=b.clientWidth+1`),'request fits at '+w);
      if(shots) await p.shot(shots+'/parts-manual-'+w+'.png');
    }
    await p.click(request);
    await p.click('.dlg[open] [type=button]');
    check(await p.ev(`return (await (await fetch('/api/recordings/1/parts')).json()).state==='deferred'`),'cancel leaves full session deferred');
    await p.click(request);
    await p.click('.dlg[open] .pri');
    check(await p.until(`return !!document.querySelector('#rParts [data-parts-state=queued]')&&
      (await (await fetch('/api/recordings/1/parts')).json()).state==='queued'`),'explicit request queues the full recording');
  }
} catch(e){finish(e)}
finally { server?.kill() }
finish();
