// An internal part decision, including a deadline nobody is online to watch.
import { page, check, finish, sleep } from './cdp.mjs';
const [base,one,two]=process.argv.slice(2);
const call=(p,method,path,body)=>p.ev(`const r=await fetch(${JSON.stringify(path)},{method:'${method}',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body?JSON.stringify(JSON.stringify(body)):'undefined'}});if(!r.ok)throw Error('fixture ${path} '+r.status);return r.json()`);
const root='.songRoles[open] ', panel='#inspB .tkDecision';
const seen=(p,sel)=>p.until(`return !!document.querySelector(${JSON.stringify(sel)})`);
async function shot(p,sel,name){
 for(const [w,h] of [[1440,900],[390,844]]){
   await p.size(w,h);
   await sleep(220);
   check(await p.ev(`const el=document.querySelector('${sel}'),r=el.getBoundingClientRect();
     return r.width>0&&r.left>=-1&&r.right<=innerWidth+1&&el.scrollWidth<=el.clientWidth+1`),name+' fits '+w);
   // S69: the sticky composer sits inside the inspector before any scroll, at every width.
   if(name==='objection')check(await p.ev(`const d=document.querySelector('#inspB .cvdock')?.getBoundingClientRect(),b=document.getElementById('inspB').getBoundingClientRect();
     return !!d&&d.height>0&&d.bottom<=b.bottom+1&&d.top>=b.top-1`),'the composer sits inside the inspector before scrolling at '+w,
     await p.ev(`const out=[];for(let e=document.querySelector('#inspB .cvdock');e&&e!==document.body;e=e.parentElement){const c=getComputedStyle(e),r=e.getBoundingClientRect();
       out.push([e.id||e.className.toString().slice(0,30)||e.nodeName,Math.round(r.top),Math.round(r.bottom),c.position,c.overflowX+'/'+c.overflowY,c.display,c.paddingBottom,e.scrollHeight,e.clientHeight,e.scrollTop].join(' '));if(e.id==='insp')break}
       return {vh:innerHeight,vv:visualViewport?.height,chain:out,cls:document.body.className}`));
   if(process.env.E2E_SHOTS&&name==='objection'&&w===390)await p.shot(process.env.E2E_SHOTS+'/consent-objection-390-unscrolled.png');
   // The reply sits at the end of the decision panel: the person scrolls to it (S48's one-row composer).
   if(name==='objection'&&w===390)await p.ev(`document.querySelector('#inspB .cvf textarea')?.scrollIntoView({block:'nearest'})`);
   if(name==='objection'&&w===390)check(await p.ev(`const reply=document.querySelector('#inspB .cvf textarea').getBoundingClientRect(),
     toast=document.querySelector('#toast').getBoundingClientRect();
     return reply.height>0&&reply.top>=0&&reply.bottom<=innerHeight+1&&(!toast.height||toast.bottom<=reply.top||toast.top>=reply.bottom)`),
     'phone reply is visible without an overlapping toast', await p.ev(`const b=s=>{const e=document.querySelector(s);if(!e)return '-';const r=e.getBoundingClientRect();return Math.round(r.top)+'/'+Math.round(r.bottom)};
       return [innerHeight,'ta',b('#inspB .cvf textarea'),'dock',b('#inspB .cvdock'),'form',b('#inspB .cvf'),'inspB',b('#inspB'),'insp',b('#insp'),'st',document.getElementById('inspB')?.scrollTop,document.getElementById('inspB')?.scrollHeight,document.getElementById('inspB')?.clientHeight].join(' ')`));
   if(process.env.E2E_SHOTS)await p.shot(process.env.E2E_SHOTS+'/consent-'+name+'-'+w+'.png');
   if(process.env.E2E_SHOTS&&name==='objection'){await p.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:'dark'}]});await sleep(200);await p.shot(process.env.E2E_SHOTS+'/consent-'+name+'-'+w+'-dark.png');await p.send('Emulation.setEmulatedMedia',{features:[]})}
 }
}
async function twice(p,action){
 const s=panel+' [data-decision='+action+']';
 await p.click(s); await p.click(s);
}
try{
 const a=await page(base),b=await page(base);
 await a.join(one,'Anna');await b.join(two,'Pim');
 const pim=(await call(b,'GET','/api/me')).id;
 const song=(await call(a,'POST','/api/songs',{body:'Title: Wind op het water\n\n[Refrein]\nC G\n'})).id;
 const path='/api/songroles/'+song;
 await a.size(1440,900);
 await a.go('/liedjes/'+song);
 await a.click('#sRoles');
 await a.until(`return !!document.querySelector('#ownPart[open] [data-own=lineup]')`); await a.click('#ownPart[open] [data-own=lineup]'); // the chip opens Jouw partij (G25 B9); the whole Bezetting is one tap on
 await seen(a,root+'[data-role=add]');
 await a.click(root+'[data-role=add]');
 await a.type(root+'[name=label]','Tweede stem');
 await a.click(root+'.srExtra summary');
 await a.type(root+'select[name=instrument]','zang');
  await a.click(root+'[name=voiceKind][value=own]');
 await a.until(`return !document.querySelector('${root}select[data-entry]')?.disabled`); await a.type(root+'select[data-entry]','0'); // Inzet writes the cue in the text (M46)
 await a.type(root+'select[data-member="'+pim+'"]','yes');
 await a.click(root+'[name=mode][value=later]');
 check(await a.ev("return !!document.querySelector('.srDue input:enabled')"),'deadline only in proposal mode');
 await a.ev("document.querySelector('.srDue').scrollIntoView({block:'center'})");
 await shot(a,'.songRoles[open]','create');
 await a.click(root+'[type=submit]');
 check(await seen(a,panel+' [data-vote=nee]'),'proposal opens in Overleg');
 const first=await a.ev("return Number(new URLSearchParams(location.search).get('onderwerp'))");
 check(first>0&&!(await call(a,'GET',path)).parts.length,'no direct save or automatic vote');
 await b.go('/overleg/onderwerpen');
 await seen(b,'#bTalk [data-filter=voorstellen]');
 await b.click('#bTalk [data-filter=voorstellen]');
 check(await seen(b,'#bTalk [data-open="'+first+'"]'),'another member finds the proposal');
 await b.click('#bTalk [data-open="'+first+'"]');
 await seen(b,panel+' [data-vote=nee]');
 await b.click(panel+' [data-vote=nee]');
 check(await seen(b,panel+' .tkObjection'),'objection brings up the discussion');
 check(await b.ev("return document.querySelector('.tkObjection').textContent.includes('Pim')&&!!document.querySelector('.cvf textarea')"),'names objector and retains composer');
 await shot(b,panel,'objection');
 await b.click(panel+' [data-decision=mute]');
 check(await seen(b,panel+' [data-decision=unmute]')&&await seen(b,panel+' .tkObjection'),'muting leaves the objection intact');
 await b.click(panel+' [data-vote=neutraal]');
 check(await seen(b,panel+' [data-vote=nee]'),'member can retract their objection');
 await a.go('/overleg/onderwerpen?onderwerp='+first);
 await seen(a,panel+' [data-decision=withdraw]');
 await twice(a,'withdraw');
 check(await seen(a,panel+'[data-state=withdrawn]'),'author can withdraw before the deadline');

 const roles=await call(a,'GET',path);
 const decision=await a.ev(`const r=await fetch('/api/threads/part',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},
 body:JSON.stringify({target:{song:${song}},deadline:Date.now()+6500,edit:{base:'${roles.base}',key:'',part:{label:'Tweede stem',instrument:'Zang',cue:'Vanaf het refrein',state:'assigned',players:[{id:${pim}}]}}})});if(!r.ok)throw Error('proposal '+r.status);return r.json()`);
 const link='/overleg/onderwerpen?onderwerp='+decision.id;
 const bass=await call(b,'PUT',path,{base:roles.base,key:'',part:{label:'Bas',state:'open'}});
 await a.go(link);
 check(await seen(a,panel+'[data-state=pending]'),'pending on the original device');
 for(const p of [a,b]){
   await p.send('Network.enable');
   await p.send('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:-1,uploadThroughput:-1});
 }
 check(await a.ev("try{await fetch('/healthz',{cache:'no-store'});return false}catch{return true}"),'device offline');
 await sleep(11900);
 await a.send('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
 const applied=await call(a,'GET',path);
 check(applied.parts[0]?.label==='Bas'&&applied.parts[1]?.players[0]?.id===pim&&applied.history?.length===2,'offline deadline keeps an independent part and applies once');
 await a.go(link);
 check(await seen(a,panel+'[data-state=applied]'),'reconnecting shows applied state');
 await a.click(panel+' [data-decision=home]');
 check(await a.until("return document.querySelector('.songRoles[open] .srRows')?.textContent.includes('Pim')"),'link opens the affected Bezetting');
 await a.click(root+'[data-close]');
 await twice(a,'undo');
 await seen(a,panel+'[data-state=undone]');
 const undone=await call(a,'GET',path);
 check(undone.parts.length===1&&undone.parts[0].key===bass.parts[0].key,'undo from Overleg keeps the independent part');
 await call(a,'PUT',path,{base:undone.base,key:bass.parts[0].key,part:null});
 await b.send('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
 const proposeOpen=async(label='Sologitaar')=>{
   const q=await call(a,'GET',path);
   const p=await call(a,'POST','/api/threads/part',{target:{song},deadline:Date.now()+3600000,edit:{base:q.base,key:'',part:{label,instrument:'gitaar',cue:'Losse noten',state:'open',players:[]}}});
   return '/overleg/onderwerpen?onderwerp='+p.id;
 };
 const next=await proposeOpen();
 await a.go(next);
 check(await seen(a,panel+' [data-decision=volunteer]'),'unassigned part offers a separate volunteer action');
 check(await a.ev(`const panel=document.querySelector('.tkDecision');return panel.textContent.includes('Nieuwe partij')&&panel.textContent.includes('Nog niemand toegewezen')&&panel.textContent.includes('0 van 2 akkoord')`),'explicit new part, vacancy and voting progress');
 await a.click(panel+' [data-decision=volunteer]');
 check(await seen(a,panel+' [data-decision=retract]')&&await seen(a,panel+' [data-vote=ja]'),'volunteering does not vote');
 await a.click(panel+' [data-vote=ja]');
 check(await a.until(`return document.querySelector('.tkDecision')?.textContent.includes('1 van 2 akkoord')`),'first approval shows progress');
 await a.ev(`document.querySelector('.tkDecision').scrollIntoView({block:'start',behavior:'instant'})`);
 await shot(a,panel,'open');
 await b.go(next);
 await seen(b,panel+' [data-vote=ja]');
 await b.click(panel+' [data-vote=ja]');
 check(await seen(b,panel+'[data-state=applied] [data-decision=assign]'),'last vote immediately applies and offers assignment');
 check((await call(b,'GET',path)).parts[0]?.state==='open','consent never assigns a volunteer');
 await b.click(panel+' [data-decision=assign]');
 check(await b.until(`return document.querySelector('.songRoles[open] [name=label]')?.value==='Sologitaar'&&document.querySelector('.srPeople').textContent.includes('Wil dit spelen')`),'choose a player directly for the affected part');
 await b.type(root+'select[data-member="'+pim+'"]','yes');
 await b.click(root+'[type=submit]');
 check(await b.until(`return document.querySelector('.songRoles[open] .srRows')?.textContent.includes('Pim')`),'player assigned');
 await b.click(root+'[data-close]');
 const forced=await proposeOpen();
 await a.go(forced);
 await seen(a,panel+' [data-vote=nee]');
 await a.click(panel+' [data-vote=nee]');
 await seen(a,panel+' .tkObjection');
 await b.go(forced);
 await seen(b,panel+' .tkResolve summary');
 await b.click(panel+' [data-arrangement] summary');
 check(await b.until(`return document.querySelector('[data-arrangement]')?.textContent.includes('Pim')`),'other parts shown in context');
 await b.click(panel+' .tkResolve summary');
 await b.click(panel+' [data-decision=reject]');
 check(await b.until(`const d=document.querySelector('.tkConfirm[open]');return d?.textContent.includes('Anna')&&d.textContent.includes('Pim')`),'confirm names objector and deciding member');
 await shot(b,'.tkConfirm[open]','override');
 await b.click('.tkConfirm[open] [value=cancel]');
 await b.until(`return !document.querySelector('.tkConfirm')`);
 check(await seen(b,panel+'[data-state=pending]'),'cancelling leaves the decision open');
 await b.click(panel+' [data-decision=reject]');
 await seen(b,'.tkConfirm[open]');
 await b.click('.tkConfirm[open] [value=confirm]');
 await b.until(`return !document.querySelector('.tkConfirm')`);
 const rejected=await b.until(`return document.querySelector('.tkDecision[data-state=blocked]')?.textContent.includes('Afgewezen door Pim')`);
 if(!rejected)console.log('FAIL resolution result',await b.ev(`return [document.querySelector('.tkDecision')?.innerText,document.querySelector('#toast')?.innerText,document.querySelector('.tkConfirm')?.open]`));
 check(rejected,'another full member can reject early with attribution');

 const conflict=await proposeOpen('Intro');
 const same=await call(b,'PUT',path,{base:(await call(b,'GET',path)).base,key:'',part:{label:'INTRO',state:'open'}});
 const id=new URLSearchParams(conflict.split('?')[1]).get('onderwerp');
 const stale=await call(a,'POST','/api/threads/'+id+'/decision',{action:'apply',review:1});
 check(stale.decision.state==='stale','a new namesake blocks a duplicate');
 await a.go(conflict);
 await seen(a,panel+' [data-decision=revisit]');
 await a.click(panel+' [data-decision=revisit]');
 check(await a.until(`return document.querySelector('.songRoles[open]')?.textContent.includes('staat al in de bezetting')`),'review detects an existing part');
 await a.click(root+'[data-close]');
 await call(b,'PUT',path,{base:same.base,key:same.parts.find(p=>p.label==='INTRO').key,part:null});
 await a.click(panel+' [data-decision=revisit]');
 check(await a.until(`return document.querySelector('.songRoles[open] [name=label]')?.value==='Intro'&&document.querySelector('.songRoles[open] .srEntryNote').textContent.includes('Losse noten')&&document.querySelector('.songRoles[open] [value=later]').checked`),'stale addition opens as a fresh review with its cue');
 await a.click(root+'[name=mode][value=now]');
 await a.click(root+'[type=submit]');
 await seen(a,root+' .srRows');
 const recovered=await call(a,'GET',path);
 check(recovered.parts.length===2&&recovered.parts[1].label==='Intro'&&recovered.parts[0].players[0].id===pim,'review saves once alongside the existing player');
 await a.click(root+'[data-close]');

 await a.go('/overleg/onderwerpen');
 await seen(a,'#bTalk [data-new=part]');
 await a.click('#bTalk [data-new=part]');
 await seen(a,'.tknew [name=song]');
 await a.type('.tknew [name=song]',String(song));
 await a.click('.tknew .pri');
 await seen(a,root+'[data-role=add]');
 await a.click(root+'[data-role=add]');
 check(await seen(a,root+'[name=mode][value=later]:checked'),'starting in Overleg defaults to proposing');
 // Each change starts at its real entry, uses the same resolution
 // controls and checks the actual object both before and after undo.
 const source='Title: Ochtendlicht\nKey: C\nTempo: 94\n\n[Intro]\nC    G\nla la\n';
 const chart=await call(b,'POST','/api/songs',{body:source});
 const set=await call(b,'POST','/api/setlists',{name:'De haven',items:[{song:chart.id,transpose:2},{break:true}]});
 const subject=await call(b,'POST','/api/threads',{kind:'topic',song:chart.id,title:'Ons slot'});
 const form='.tkChange[open] ', fields=form+'[data-fields] ';
 const songNow=()=>call(b,'GET','/api/songs/'+chart.id);
 const listNow=()=>call(b,'GET','/api/setlists/'+set.id);
 const refs=()=>call(b,'GET','/api/recordings/refs?song='+chart.id);
 await b.size(1440,900);
 // A tiny original WAV and one explicitly shared chapter.
 const clip=await b.ev(`const n=24000,u=new Uint8Array(44+n*2),v=new DataView(u.buffer);
   const tag=(i,s)=>[...s].forEach((c,j)=>u[i+j]=c.charCodeAt(0));
   tag(0,'RIFF');v.setUint32(4,u.length-8,true);tag(8,'WAVE');tag(12,'fmt ');v.setUint32(16,16,true);
   v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,8000,true);v.setUint32(28,16000,true);
   v.setUint16(32,2,true);v.setUint16(34,16,true);tag(36,'data');v.setUint32(40,u.length-44,true);
   for(let i=0;i<n;i++)v.setInt16(44+2*i,5000*Math.sin(i/6),true);
   const headers={'X-Akkoord':'1','Content-Type':'application/json'};
   const rec=await (await fetch('/api/recordings',{method:'POST',headers,body:JSON.stringify({name:'Concert',day:'2026-04-04',size:u.length,type:'audio/wav'})})).json();
   const path='/api/recordings/'+rec.id;
   await fetch(path+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:u});
   return (await fetch(path+'/complete',{method:'POST',headers})).json()`);
 await call(b,'PUT','/api/recordings/'+clip.id,{name:'Concert',day:'2026-04-04',state:'published',duration:3,rev:clip.rev,chapters:[{start:0.5,end:2.5,title:'Eerste',song:chart.id}]});
 await call(b,'POST','/api/recordings/'+clip.id+'/share',{band:true});
 for(const kind of ['key','tempo','ending','reference','setlist','stop']){
   const isSet=kind==='setlist';
   await b.size(1440,900);
   if(isSet){
     await b.go('/setlijsten/'+set.id);
     await seen(b,'#lMain [data-a=options]');
     await b.click('#lMain [data-a=options]');
     await b.click('#lOptions [data-a=proposal]');
     await seen(b,fields+'[name=to]');
     await b.type(fields+'[name=to]','2');
   }else{
     if(kind==='ending')await b.go('/overleg/onderwerpen?onderwerp='+subject.id);
     else {
       await b.go('/liedjes/'+chart.id);
       await seen(b,'#sTalk:not([hidden])');
       await b.click('#sTalk');
     }
     await seen(b,'#inspB [data-new=change]');
     await b.click('#inspB [data-new=change]');
     await seen(b,form+'[name=kind]');
     await b.type(form+'[name=kind]',kind);
     const input={key:['steps','-2'],tempo:['bpm','116'],ending:['ending','Stop op vier'],reference:['take','0']}[kind];
     if(input){
       const sel=fields+'[name='+input[0]+']';
       check(await seen(b,sel),kind+' editor ready',await b.text(form+'[data-fields]'));
       await b.type(sel,input[1]);
     }
   }
   if(kind==='key'||isSet)await shot(b,'.tkChange[open]','change-'+kind);
   check(await b.ev(`const f=document.querySelector('.tkChange[open] form');return f.checkValidity()&&!f.querySelector('[type=submit]').disabled`),kind+' valid proposal and future deadline');
   await b.click(form+'[type=submit]');
   check(await seen(b,panel+'[data-state=pending] .tkDelta'),kind+' opens an internal proposal',await b.ev(`return document.querySelector('.tkChange [role=alert]')?.textContent`));
   if(kind==='key'){
     check((await songNow()).body===source&&await seen(b,panel+' .tkwait'),'nothing applied yet and missing replies visible');
     await b.click(panel+' [data-remind]');
     check(await b.until(`return document.querySelector('.tkDecision [data-remind]')?.textContent.includes('herinnerd')`),'manual reminder acknowledged');
   }
   if(kind==='reference')check(await seen(b,panel+' a[href*="?t=0.5"]'),'exact proposed chapter can be heard');
   await b.click(panel+' .tkResolve summary');
   await b.click(panel+' [data-decision=apply]');
   await seen(b,'.tkConfirm[open]');
   await b.click('.tkConfirm[open] [value=confirm]');
   check(await seen(b,panel+'[data-state=applied]'),kind+' applied');
   const d=await songNow();
   if(kind==='key')check(d.body.includes('Key: Bb')&&d.body.includes('Bb   F'), 'key and chords change together');
   if(kind==='tempo')check(d.body.includes('Tempo: 116'),'tempo on chart');
   if(kind==='ending')check(d.body.includes('Notes: Einde: Stop op vier')&&(await call(b,'GET','/api/threads/'+subject.id)).thread.title==='Ons slot','ending becomes a note, original topic stays intact');
   if(kind==='reference')check((await refs())[0]?.recording===clip.id,'reference in Opnames');
   if(isSet)check((await listNow()).items[1]?.transpose===2,'item moved with set-only settings');
   if(kind==='stop')check(d.status==='nietmeer','stopped song stays in repertoire history');
   await twice(b,'undo');
   check(await seen(b,panel+'[data-state=undone]'),kind+' undone');
   const restored=await songNow();
   check(restored.body===source&&restored.status===chart.status&&!(await refs()).length&&(await listNow()).items[0]?.transpose===2,kind+' restored in place');
 }
 finish();
}catch(e){finish(e)}
