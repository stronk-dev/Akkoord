// Server administration: no private data in the queue, retry with the
// existing row and real audio. The disposable fixture simulates a failure.
import { copyFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { page, check, finish, sleep } from './cdp.mjs';
import { fakeMachine } from './fakemachine.mjs';
let server, machine;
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
  // A linked machine with the Sporen duty sends synthetic telemetry on
  // the real jobs lane (mutual TLS). Its key stays outside the browser.
  machine = fakeMachine(bin, db, 'kelder', ['parts']);
  await machine.ready();
  machine.duty('job:parts');
  const send = (route, payload, lease='') => machine.jobs('POST', route, JSON.stringify(payload),
    {'X-Model':'mel-ht-v1','X-Lease':lease,'Content-Type':'application/json'})
    .then(r=>({ok:r.status>=200&&r.status<300,status:r.status,json:async()=>JSON.parse(r.body)}));
  const card = (id, reason) => ({id,reason,busy:15,encode:reason==='video'?35:0,decode:0,free:17280,
    week:Array.from({length:168},(_,i)=>i<24?-1:i%24>=16&&i%24<22?72:5)});
  const report = active => send('/status',{
    device:active?'cuda:0':'',slot:42,active,short:false,progress:active ? 0.47 : 0,
    devices:[card('cuda:0',active?'':'video'),card('cuda:1','memory'),card('cpu','disabled')]
  });
  // Beheer → Machines holds the machine cards, the device load and the
  // storage choice; Beheer → Server keeps the Sporen policy and the queue.
  // The device load sits in the Details of the machine that makes Sporen.
  const openLoad = () => p.ev(`const d=document.getElementById('admLoad')?.closest('details');if(d)d.open=true;return !!d`);
  const tab = async name => {
    const group=name==='taken'?'bewaken':name==='partijen'?'inrichten':name;
    await p.ev(`document.querySelector('#admWrap [data-tab=${group}]').click()`);
    if(group!==name)await p.click(`.admsubs [data-view=${name}]`);
    const ready=name==='machines'?'#admLoad button':name==='taken'?'#admJobs [data-refresh]':'#admPartPolicy [name=rule] option';
    check(await p.until(`return !!document.querySelector('${ready}')`), 'Beheer → '+name);
    if (name==='machines') await openLoad();
  };
  await p.go('/beheer');
  check(await p.until(`return !!document.querySelector('#admSummary [data-machines-line] a[href*="admMachSummary"]')`),'the machines are reachable from the overview');
  await p.click('#admSummary [data-machines-line] a');
  check(await p.until(`return document.activeElement?.id==='admMachSummary' && location.search.includes('tab=machines')`),'the link opens the Machines summary');
  check(await p.until(`return document.querySelector('#admLoad')?.textContent.includes('Geen verbinding')`, 10000),'waiting for the first device sample',
    await p.ev(`return (document.querySelector('#admLoad')?.textContent??'no #admLoad')+' | '+[...document.querySelectorAll('#admMachineCards [data-machine]')].map(c=>c.dataset.machine+':'+c.dataset.status).join()`));
  await tab('partijen');
  check(await p.until(`return document.querySelector('#admPartPolicy [data-parts-queue]')?.textContent.includes('offline')`),'the policy editor explains offline processing');
  await tab('taken');
  const waiting = async () => { await p.until(`return !!document.querySelector('#admJobs [data-view=queued]')`); await p.click('#admJobs [data-view=queued]') };
  await waiting();
  check(await p.until(`return (!${ff}||document.querySelector('#admJobs [data-parts-wait]')?.textContent.includes('offline'))`),'offline machine explains the queue before the first sample');
  check((await report(false)).ok,'loopback accepts synthetic device measurements');
  await tab('machines');
  await p.click('#admLoad button');
  check(await p.until(`return document.querySelector('#admLoad dd')?.textContent==='${ff?1:0}' &&
    document.querySelector('#admLoad')?.textContent.includes('Videoverwerking bezig')`),'Sporen shows aggregate backlog and live veto');
  await p.click('#admLoad summary');
  check(await p.ev(`return document.querySelectorAll('#admLoad details[open] .admweek i').length===168 &&
    document.querySelector('#admLoad details[open]').textContent.includes('di 22:00')`),'hourly week and next quiet slot');
  check(await p.until(`const b=document.querySelector('#admStorage');return !!b&&!b.querySelector('[name=policy],:disabled')&&b.textContent.includes('Alles staat op deze server')&&!!b.querySelector('a[href*="tab=machines"]')`),'no S3 and no machine: everything here, said in words with the way to a machine, no disabled choice');
  check(await p.ev(`const d=await (await fetch('/api/admin/storage')).json();return !d.s3&&!JSON.stringify(d).includes('Secret')&&d.bands.length>0`),'storage only shows aggregate metadata');
  check(await p.ev(`const d=await (await fetch('/api/admin/storage')).json();
    return d.space.reserve>0 && d.space.pending>=0 && d.transfers.waiting===0 &&
      document.querySelector('#admStorage [data-space]')?.textContent.includes('reserve')`),'upload reservations and copy backlog are visible to admins');
  const change=async v=>{
    await p.ev(`const d=await (await fetch('/api/admin/storage')).json();
      await fetch('/api/admin/storage',{method:'PUT',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({band:d.bands[0].id,policy:${JSON.stringify(v)},session:d.worker?.session||''})})`);
    check(await p.until(`const d=await (await fetch('/api/admin/storage')).json();return d.bands[0].override===${JSON.stringify(v)}`),'band override '+(v||'inherits again'));
  };
  await change('local');
  await sleep(100);
  await change('');
  await tab('partijen');
  check(await p.until(`return document.querySelector('#admPartPolicy [data-parts-queue]')?.hidden`),'the policy editor clears the offline notice');
  await tab('taken');
  await waiting();
  check(await p.until(`return (!${ff}||document.querySelector('#admJobs [data-parts-wait]')?.textContent==='Wacht')`),'connection clears offline labels in both queue views');
  await p.click('#admJobs [data-view=failed]');
  await p.ev(`document.querySelector('#secAlerts [data-kind=admin_granted] [data-seen]')?.click()`);
  const jobs = await p.ev(`return (await fetch('/api/admin/jobs')).json()`);
  check(Array.isArray(jobs)&&jobs.every(j=>Object.keys(j).every(k=>['id','kind','class','band','state','since','updated','started','next','attempt','failures','retry','runner','ran_ms','reason','cancel'].includes(k))) && !JSON.stringify(jobs).includes('Secret'), 'admin gets only operational metadata', jobs);
  if (ff) check(await p.until(`const j=document.querySelector('.admjob');return j?.textContent.includes('Testband')&&j.textContent.includes('Mislukt')&&!!j.querySelector('[data-retry]')`), 'failed tasks first with retry');
  else check(!jobs.length,'no ffmpeg, no encoder jobs');
  for(const kind of ['parts','storage']){
    await p.go(`/beheer?tab=server&focus=admJobs&kind=${kind}`);
    check(await p.until(`return document.querySelector('#admJobs [data-filter=kind]')?.value==='${kind}'&&document.activeElement?.id==='admJobs'`),'open the '+kind+' queue');
    // The open view lists this kind only; the view counts add up to all of it.
    check(await p.ev(`const box=document.querySelector('#admJobs'),rows=await (await fetch('/api/admin/jobs?kind=${kind}&view='+box.dataset.view)).json();
      const sum=[...box.querySelectorAll('[data-view]')].reduce((n,b)=>n+Number(b.dataset.n),0);
      return rows.length===box.querySelectorAll('.admjob').length&&rows.every(j=>j.kind==='${kind}')&&sum===${jobs.filter(j=>j.kind===kind).length}`),'only jobs for '+kind);
  }
  await p.ev(`const s=document.querySelector('#admJobs [data-filter=kind]');s.value='';s.dispatchEvent(new Event('change'))`);
  check(await p.until(`return document.querySelector('#admJobs [data-filter=kind]')?.value===''&&[...document.querySelectorAll('#admJobs [data-view]')].reduce((n,b)=>n+Number(b.dataset.n),0)===${jobs.filter(j=>j.kind!=='storage').length}`),'all jobs restored, copies left to their own kind');
  const shots=process.env.JOB_SHOTS||process.env.E2E_SHOTS;
  const sizes = [[1440,900],[390,844]];
  for (const [w,h] of sizes) {
    await p.size(w,h);
    await p.ev(`document.getElementById('admJobs').scrollIntoView({block:'center',behavior:'instant'})`);
    await sleep(160);
    check(await p.ev(`return [...document.querySelectorAll('#admJobs,.admjob,#admJobs button')].every(e=>{const r=e.getBoundingClientRect();return r.right<=innerWidth+1&&r.left>=0&&e.scrollWidth<=e.clientWidth+1})`),'jobs fit at '+w);
    if(shots) await p.shot(shots+'/jobs-'+w+'.png');
  }
  await tab('partijen');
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
  for (const [w,h] of sizes) {
    await p.size(w,h);
    await p.ev(`document.getElementById('admPartPolicy').scrollIntoView({block:'center',behavior:'instant'})`);
    check(await p.ev(`return !!document.querySelector('${impact}')&&[...document.querySelectorAll('#admPartPolicy,#admPartPolicy select,#admPartPolicy button,${impact}')].every(e=>{const r=e.getBoundingClientRect();return r.right<=innerWidth+1&&r.left>=0&&e.scrollWidth<=e.clientWidth+1})`),'policy controls and preview fit at '+w);
    if(shots) await p.shot(shots+'/parts-policy-'+w+'.png');
  }
  await p.click(impact+' [type=button]');
  check(await p.ev(`return !document.querySelector('${impact}')&&document.querySelector('#admPartPolicy [name=rule]').value==='all'`),'cancel returns to saved policy');
  await tab('machines');
  await p.click('#admLoad summary');
  for (const [w,h] of sizes) {
    await p.size(w,h);
    await p.ev(`document.getElementById('admLoad').scrollIntoView({block:'center',behavior:'instant'})`);
    await sleep(160);
    check(await p.ev(`const chart=document.querySelector('#admLoad details[open] .admweek');return chart && chart.offsetHeight<=190 && chart.querySelectorAll('i').length===168 && [...chart.querySelectorAll('i')].every(e=>e.offsetWidth>=5 && e.offsetWidth<42 && e.offsetHeight===13) && [...document.querySelectorAll('#admLoad, #admLoad dl, #admLoad details[open] .admweek, #admLoad summary')].every(e=>{const r=e.getBoundingClientRect();return r.right<=innerWidth+1&&r.left>=0&&e.scrollWidth<=e.clientWidth+1})`),'Sporen queue and profile fit at '+w);
    if(shots) await p.shot(shots+'/stems-'+w+'.png');
    await p.ev(`document.getElementById('admStorage').scrollIntoView({block:'center',behavior:'instant'})`);
    await sleep(160);
    check(await p.ev(`return [...document.querySelectorAll('#admStorage,.admpl,#admStorage button,#admStorage select')].every(e=>{const r=e.getBoundingClientRect();return r.right<=innerWidth+1&&r.left>=0&&e.scrollWidth<=e.clientWidth+1})`),'storage fits at '+w);
    if(shots) await p.shot(shots+'/storage-'+w+'.png');
  }
  // Only the aggregate worker report is synthetic. The server integration
  // test exercises a paired disk, stale approvals and an actual revocation.
  await p.ev(`window.vaultFetch=window.fetch;
    window.workerSample={version:'v2026.12.17.3',machine:'m_fixture',name:'zolder',enabled:true,connected:true,healthy:true,ready:true,revoked:false,session:'fixture',encrypted:true,
      remote_only:false,seen:Date.now()/1000,free:2**40,used:2**36,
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
      const data=await r.json();const w=window.workerSample;return Response.json({...data,worker:w,encryption:{...(data.encryption||{store:'machine',counted:false,running:false,sealed:0,plain:0,failed:0}),on:w.encrypted}});
    }`);
  const refreshStorage=()=>p.click('#admStorage [data-refresh]');
  await refreshStorage();
  check(await p.until(`const root=document.querySelector('#admStorage');return root.querySelector('[data-storage-state]')?.textContent==='zolder · Verbonden'&&
    root.querySelector('[data-seal] [data-seal-line]')?.textContent.includes('Akkoord versleutelt nieuwe bestanden voordat ze naar zolder gaan')&&!root.querySelector('[name=policy],:disabled')&&
    root.textContent.includes('kies je bij Opnames op de kaart van zolder')`),'app encrypts before sending; the choice lives on zolder\'s card, not here');
  // The Sporen state is in the Sporen row of kelder's card.
  const partsRow=`[data-machine="${machine.id}"] [data-row="job:parts"]`;
  const showRole = async (sample,expected)=>{
    check(await p.until(`return document.querySelector('${partsRow} [data-parts-state]')?.textContent==='${expected}' &&
      !document.querySelector('#admMachines').textContent.includes('Secret')`),sample+' shows in the Sporen row without private data',
      await p.ev(`return document.querySelector('${partsRow}')?.textContent`));
    for(const [w,h] of sizes){
      await p.size(w,h);
      await p.ev(`document.querySelector('${partsRow}').scrollIntoView({block:'center',behavior:'instant'})`);
      check(await p.ev(`const c=document.querySelector('${partsRow}').closest('.admcard');return [...document.querySelectorAll('#admMachines')].concat(c,...c.querySelectorAll('dd,button,[data-row]')).every(e=>{
        const r=e.getBoundingClientRect();return !r.width||(r.right<=innerWidth+1&&r.left>=0&&e.scrollWidth<=e.clientWidth+1)
      })`),sample+' machine card and actions fit at '+w);
      if(sample==='stale')check(await p.ev(`const hint=document.querySelector('${partsRow} [data-parts-hint]');
        return !!hint && getComputedStyle(hint).display==='block' && hint.querySelectorAll('code').length &&
          [...hint.querySelectorAll('code')].every(c=>c.offsetWidth<=hint.clientWidth) && hint.offsetHeight<120`),
        sample+' recovery instructions stay together at '+w);
      if(shots)await p.shot(shots+'/workers-'+sample+'-'+w+'.png');
    }
  };
  const sample={version:'v2026.12.17.3',device:'cuda:0',devices:[card('cuda:0','')],slot:42};
  check((await send('/status',{...sample,model:'missing'})).ok,'the worker can report a missing model without a path');
  await p.click('#admLoad button');
  await showRole('missing','Model ontbreekt');
  check(await p.ev(`const h=await (await fetch('/api/admin/health')).json();
    return !h.stems&&h.stems_worker.seen>0&&h.stems_worker.model==='missing'&&!('workspace' in h.stems_worker)`),'failed preflight keeps authentication evidence but is unavailable');
  check((await send('/status',{...sample,model:'ready'})).ok,'the worker can recover');
  for(const [mode,label] of [['idle','In rust'],['stale','Contact verlopen']]){
    await p.ev(`window.workerState='${mode}'`);
    await p.click('#admLoad button');
    await showRole(mode,label);
  }
  // A machine that no longer holds recordings: this server keeps them.
  await p.ev(`delete window.workerState;window.workerSample.machine=''`);
  await refreshStorage();
  check(await p.until(`const c=document.getElementById('admStorage');return c.querySelector('[data-storage-state]')?.textContent==='Geen machine'&&c.querySelector('[data-storage-hint]').textContent.includes('bij Opnames op de kaart van die machine')`),'no machine holds recordings: the box says how to give one the duty');
  await p.ev(`window.workerSample.machine='m_fixture'`);
  await refreshStorage();
  check(await p.until(`return document.querySelector('#admStorage [data-storage-state]')?.textContent==='zolder · Verbonden'`),'storage machine restored in the fixture');
  await report(false);
  await p.click('#admLoad button');
  check(await p.until(`return document.querySelector('#admLoad')?.textContent.includes('Videoverwerking bezig')`),'measurement restored');
  await p.click('#admStorage [data-audit]');
  check(await p.until(`return document.querySelector('[data-audit-results]').textContent.includes('verwijdert niets')`),'compare local recording files without a deletion');
  check(await p.ev(`const box=document.querySelector('#admStorage');return box.querySelector('[data-storage-state]').textContent.includes('zolder')&&
    !box.querySelector('[data-trust],[data-revoke]')&&!box.querySelector('[value="s3+local"]')&&box.textContent.includes('op zolder')`),'the storage box names the machine, a single machine copy, no separate trust or revoke');
  for(const [w,h] of sizes){
    await p.size(w,h);
    await p.ev(`document.querySelector('#admStorage').scrollIntoView({block:'start',behavior:'instant'});window.scrollBy(0,-65)`);
    await sleep(160);
    check(await p.ev(`return [...document.querySelectorAll('#admStorage,#admStorage [data-storage-state],#admStorage button,#admStorage select')].every(e=>{const r=e.getBoundingClientRect();return r.right<=innerWidth+1&&r.left>=0&&e.scrollWidth<=e.clientWidth+1})`),'storage machine status and actions fit at '+w);
    if(shots){
      await p.shot(shots+'/worker-'+w+'.png');
      await p.ev(`document.querySelector('[data-audit-results]').scrollIntoView({block:'center',behavior:'instant'})`);
      await p.shot(shots+'/audit-'+w+'.png');
    }
  }
  await p.ev(`Object.assign(window.workerSample,{healthy:false,connected:false,ready:false,encrypted:false})`);
  await refreshStorage();
  check(await p.until(`const box=document.querySelector('#admStorage');return box.querySelector('[data-storage-state]')?.textContent==='zolder · Contact verlopen'&&
    box.querySelector('[data-seal] [data-seal-line]')?.textContent.includes('beluisteren')&&box.querySelector('[data-seal] [data-seal-switch]')?.textContent==='Aanzetten'`),'offline: the box explains plaintext access');
  await p.ev(`window.fetch=window.vaultFetch;delete window.vaultFetch;delete window.workerSample`);
  await refreshStorage();
  check(await p.until(`return document.querySelector('#admStorage [data-storage-state]')?.textContent==='Geen machine'`),'without a machine holding recordings the real view is restored');
  await report(true);
  await p.click('#admLoad button');
  check(await p.until(`return document.querySelector('#admLoad progress')?.value===.47 && !!document.querySelector('#admLoad details[open]')`),'refresh shows active separation and retains the expanded profile');
  await report(false);
  await p.click('#admLoad button');
  check(await p.until(`return !document.querySelector('#admLoad progress')`),'idle machine clears stale progress');
  if(ff){
    await tab('taken');
    const j=jobs.find(j=>j.kind==='proxy');
    await p.click('#admJobs [data-retry]');
    check(await p.until(`const j=(await (await fetch('/api/admin/jobs')).json()).find(x=>x.id===${j.id});return j.state==='done'&&j.attempt===${j.attempt}+1`,15000),'same task succeeds on retry');
    await p.click('#admJobs [data-view=today]');
    check(await p.until(`const r=document.querySelector('#admJobs .admjob[data-job="${j.id}"]');return !!r&&!r.querySelector('[data-retry]')&&r.querySelector('[data-tries]')?.textContent==='Poging 2'`),'successful task is in Klaar vandaag, on its second attempt, and cannot be retried');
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
    server = spawn(bin,['-addr',addr,'-data',db,'-machines-listen','127.0.0.1:'+(+new URL(base).port+3)],{stdio:'ignore'});
    for(let i=0;i<100 && sql("SELECT count(*) FROM jobs WHERE state!='done' AND kind!='parts'")!=='0';i++) await sleep(100);
    check(sql("SELECT count(*) FROM jobs WHERE state!='done' AND kind!='parts'")==='0', 'restarted server finishes queued and expired jobs');
    check(sql("SELECT count(*) FROM jobs WHERE kind='parts' AND state='queued' AND attempt=0")==='2',
      'startup backfills the second original and the encoder leaves both parts jobs untouched');
    check(sql("SELECT group_concat(workspace_id) FROM (SELECT workspace_id FROM jobs WHERE kind IN ('proxy','peaks') ORDER BY served)")==='2,1,2,1','the least recently served band gets the next turn');
    check(sql("SELECT attempt FROM jobs WHERE recording_id=1 AND kind='proxy'")==='3','restart reclaimed the expired lease on the same row');
    // The machine reconnects with the same certificate after the restart.
    let st=0;
    for(let i=0;i<50&&st!==204;i++){ try{ st=(await send('/status',{device:'cpu',devices:[{id:'cpu',free:12345,week:Array(168).fill(-1)}]})).status }catch{} if(st!==204)await sleep(200) }
    check(st===204,'the machine reports readiness after the restart');
    const {lease}=await (await send('/claim',{short:false})).json();
    check(!!lease && (await send('/heartbeat',{progress:.4},lease)).ok,'the worker picks up a pre-existing original');
    await p.go('/beheer?tab=machines');
    await p.until(`return !!document.querySelector('#admLoad dd')`);
    await openLoad();
    check(await p.until(`return [...document.querySelectorAll('#admLoad dd')].map(e=>e.textContent).join()==='1,1,0,0'`),'real admin counts include the running backfill and queued recording');
    check((await send('/yield',{},lease)).ok && (await send('/heartbeat',{progress:.8},lease)).status===409, 'released lease cannot write progress');
    check(sql("SELECT count(*) FROM jobs WHERE kind='parts' AND state='queued' AND failures=0")==='2','backfill yields without burning retries');
    await p.click('#admLoad button');
    check(await p.until(`return [...document.querySelectorAll('#admLoad dd')].map(e=>e.textContent).join()==='2,0,0,0'`),'refreshed counts reflect released work');
  }
  // A concurrent save must invalidate the admin's preview. Clear the override
  // through the UI and apply the narrower server default to existing jobs.
  await tab('partijen');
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
finally { server?.kill(); machine?.stop() }
finish();
