import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,writeFileSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {update} from './update.mjs';

const tag='v2026.01.01.2', plan='b'.repeat(64), pin='f'.repeat(64);
const hash=x=>createHash('sha256').update(x).digest('hex');
const digest='sha256:'+hash('package');
const notes='Release\n';
function rig(t,admin){
  const root=mkdtempSync(join(tmpdir(),'release-run-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const local=(name,data)=>writeFileSync(join(root,name),JSON.stringify(data),{mode:0o600});
  mkdirSync(join(root,'releases',tag),{recursive:true});
  writeFileSync(join(root,'releases',tag,'developers.md'),notes);
  const desired={tag,commit:'a'.repeat(40),pin,expires:Math.floor(Date.now()/1000)+3600};
  const protocols={LinkProtocol:1};
  const config={installation:'one',targets:[
    {id:'web',enabled:true,service:{kind:'app',arch:'amd64',host:'private-app'}},
    {id:'audio',enabled:true,service:{kind:'machine',arch:'amd64',host:'private-worker'}},
    {id:'spare',enabled:false,service:{kind:'machine',arch:'arm64',host:'disabled'}},
  ]};
  const manifest={tag,images:{full:digest,slim:digest},files:{'developers.md':hash(notes),'akkoord-linux-amd64.tar.gz':digest.slice(7)},models:[],protocols,schemaBefore:3,schemaAfter:4};
  if(admin){
    const text=JSON.stringify(admin);
    writeFileSync(join(root,'releases',tag,'admin.json'),text);
    manifest.files['admin.json']=hash(text);
  }
  local('desired.json',desired);local('installation.json',config);
  const calls=[],switched=[],live=new Set(),probes=[];
  const flags={};
  let status={},confirmed=false;
  const io={
    probe(target,phase){
      probes.push([target,phase]);
      const active=live.has(target);
      return {enabled:true,reachable:target!==flags.offline,schema:active?4:3,space:true,recoverable:true,protocols,models:[],
        tag:active?tag:'v2026.01.01',digest:active?digest:'earlier',healthy:true,inventory:target!==flags.invalid,...flags.override};
    },
    bridge(op,body){
      calls.push(op);
      if(op==='publish'){
        assert.deepEqual(body.targets,['web','audio']);
        assert.ok(!JSON.stringify(body).includes('private-'));
        status={plan,targets:body.targets.map(target=>({target,state:'pending'}))};
      }
      if(op==='reserve'){confirmed=false;return {ready:!flags.busy,reason:'recording',reservation:'ticket'}}
      if(op==='confirm'){
        assert.equal(body.reservation,'ticket');
        confirmed=!flags.late;
        return {ready:confirmed,reason:'session',switch_by:Math.floor(Date.now()/1000)+(flags.expired?0:20)};
      }
      if(op==='finish'){
        const {target,state}=body.results[0];
        if(state==='done')assert.ok(confirmed);
        if(flags.disconnect===true||flags.disconnect===target)throw Error('response lost');
        status.targets.find(x=>x.target===target).state=state;
      }
      if(op==='retry')status.targets.find(x=>x.target===body.target).state='pending';
      return status;
    },
    installer:{
      verifyCandidate(ref){assert.equal(ref.pin,pin);return manifest},
      async installTarget(ref,target,{apply,beforeSwitch}){
        const id=target.kind==='app'?'web':'audio';
        if(live.has(id))return {state:'current',digest};
        if(!apply)return {state:'planned',digest};
        if(flags.race)await flags.race();
        if(!await beforeSwitch())throw Error('held');
        switched.push(id);
        if(flags.fail===id)throw Error('stopped');
        live.add(id);
        return {state:'installed',digest};
      },
    },
  };
  return {root,switched,flags,local,config,calls,desired,run:(action,...args)=>update(root,action,args,io)};
}

test('planning is read-only, one switch per enabled target and the local record contains no hosts',async t=>{
  const r=rig(t);
  await r.run('plan');assert.deepEqual(r.calls,[]);
  await r.run('offer');assert.deepEqual(r.switched,[]);
  assert.equal((await r.run('run')).state,'complete');
  assert.equal((await r.run('run')).state,'complete');
  assert.deepEqual(r.switched,['web','audio']);
  assert.deepEqual((await r.run('local')).targets.map(x=>x.state),['done','done','disabled']);
  assert.doesNotMatch(readFileSync(join(r.root,'journal.json'),'utf8'),/private-|ticket/);
});
test('a concurrent operator or late performance cannot enter the switch',async t=>{
  const r=rig(t);await r.run('offer');
  r.flags.busy=true;
  assert.equal((await r.run('run')).reason,'recording');
  r.flags.busy=false;r.flags.late=true;
  r.flags.race=()=>assert.rejects(r.run('run'),/locked/);
  assert.equal((await r.run('run')).state,'deferred');
  assert.deepEqual(r.switched,[]);
});
test('a lost finish reply reconciles the running version without restarting it',async t=>{
  const r=rig(t);await r.run('offer');r.flags.disconnect=true;
  await assert.rejects(r.run('run'),/response lost/);
  assert.deepEqual(r.switched,['web']);
  r.flags.disconnect=false;
  assert.equal((await r.run('run')).state,'complete');
  assert.deepEqual(r.switched,['web','audio']);
});
test('a failed app stops dependent work and a partial machine failure retries only the machine',async t=>{
  const r=rig(t);await r.run('offer');
  r.flags.fail='web';
  assert.equal((await r.run('run')).state,'failed');
  assert.deepEqual(r.switched,['web']);
  r.flags.fail='';r.flags.offline='audio';
  await r.run('retry',plan,'web');
  assert.equal((await r.run('run')).state,'offline');
  r.flags.offline='';
  await r.run('retry',plan,'audio');
  assert.equal((await r.run('run')).state,'complete');
  assert.deepEqual(r.switched,['web','web','audio']);
});
test('changed configuration, release or readiness needs another preflight',async t=>{
  const r=rig(t);await r.run('offer');
  for(const override of [{schema:2},{protocols:{}},{tag:'v2026.02.01'},{space:false},{recoverable:false},{healthy:false},{inventory:false},{tag,digest:'wrong'}]){
    r.flags.override=override;await assert.rejects(r.run('run'));
  }
  r.flags.override={};
  r.local('desired.json',{...r.desired,expires:r.desired.expires+1});
  await assert.rejects(r.run('run'),/changed/);
  r.local('desired.json',r.desired);
  r.config.targets[0].service.host='another';
  r.local('installation.json',r.config);
  await assert.rejects(r.run('run'),/changed/);
  assert.deepEqual(r.switched,[]);
});

test('an expired confirmation cannot switch even when ready is true',async t=>{
  const r=rig(t);await r.run('offer');r.flags.expired=true;
  assert.equal((await r.run('run')).state,'failed');
  assert.deepEqual(r.switched,[]);
});

test('renew just an expired partial release with a fresh manual decision',async t=>{
  const r=rig(t);await r.run('offer');r.flags.fail='audio';
  assert.equal((await r.run('run')).state,'failed');
  await assert.rejects(r.run('offer'),/expired partial/);
  const old=await r.run('local');
  r.local('journal.json',{...old,expires:Math.floor(Date.now()/1000)-1});
  r.local('desired.json',{...r.desired,expires:r.desired.expires+100});
  assert.equal((await r.run('plan')).newer,false);
  await r.run('offer');r.flags.fail='';
  assert.equal((await r.run('run')).state,'complete');
  assert.deepEqual(r.switched,['web','audio','audio']);
  await assert.rejects(r.run('offer'),/expired partial/);
});

test('a lost final receipt remains recoverable past the offer deadline',async t=>{
  const r=rig(t);await r.run('offer');r.flags.disconnect='audio';
  await assert.rejects(r.run('run'),/response lost/);
  const old=await r.run('local');
  assert.equal(old.targets[1].state,'reporting');
  r.local('journal.json',{...old,expires:Math.floor(Date.now()/1000)-1});
  r.local('desired.json',{...r.desired,expires:r.desired.expires+100});
  assert.equal((await r.run('plan')).newer,false);
  r.flags.disconnect=false;
  await r.run('offer');
  assert.equal((await r.run('run')).state,'complete');
  assert.deepEqual(r.switched,['web','audio']);
  assert.equal((await r.run('local')).targets[1].state,'done');
});

test('direct administration is confined to the installed native database',async t=>{
  const r=rig(t);
  const binary=join(r.root,'fixture');
  writeFileSync(binary, '#!/bin/sh\ntest "$*" = "admin update status -data /var/lib/akkoord/akkoord.db" || exit 1\necho \'{"reason":"hold"}\'\n',{mode:0o700});
  const status=async()=>{
    r.local('installation.json',r.config);
    return update(r.root,'status');
  };
  r.config.bridge={binary,data:'/var/lib/akkoord/akkoord.db'};
  assert.deepEqual(await status(),{reason:'hold'});
  r.config.bridge.data='/other.db';
  await assert.rejects(status(),/native service database/);
  r.config.bridge.data='/var/lib/akkoord/akkoord.db';
  r.config.targets[0].service.kind='compose';
  await assert.rejects(status(),/native service database/);
});

test('use the full Git object ID for both supported repository formats',async t=>{
  const r=rig(t);
  for(const size of [40,64]){
    const commit='a'.repeat(size);
    r.local('desired.json',{...r.desired,commit});
    assert.equal((await r.run('plan')).commit,commit);
  }
  for(const size of [39,41,63,65]){
    r.local('desired.json',{...r.desired,commit:'a'.repeat(size)});
    await assert.rejects(r.run('plan'),/release identity/);
  }
});

test('the offer carries the admin notes of the versions the app skips, from the verified bundle',async t=>{
  const admin={version:tag,notes:[
    {version:tag,action:true,text:{nl:'Zet eerst de back-up aan.',en:'Switch on the backup first.'}},
    {version:'v2026.01.01',text:{nl:'Al geïnstalleerd.'}},
    {version:'v2025.12.31',text:{nl:'Ouder.'}},
  ]};
  const r=rig(t,admin);
  const offer=await r.run('plan');
  assert.deepEqual(offer.admin_notes,[admin.notes[0]]);
  writeFileSync(join(r.root,'releases',tag,'admin.json'),JSON.stringify({...admin,notes:[]}));
  await assert.rejects(r.run('plan'),/admin notes changed/);
});
test('a bundle without admin notes still offers, without them',async t=>{
  const offer=await rig(t).run('plan');
  assert.equal(offer.admin_notes,undefined);
});
