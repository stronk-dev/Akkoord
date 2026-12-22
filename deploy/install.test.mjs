// Disposable fixtures only. No real SSH, Docker, Go, registry or service
// manager on PATH while the installer runs, even if a double is missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {renameSync, existsSync, mkdirSync, mkdtempSync, writeFileSync, readFileSync, rmSync, symlinkSync, readdirSync, linkSync} from 'node:fs';
import {installTarget,verifyCandidate} from './install.mjs';

const hash=v=>createHash('sha256').update(v).digest('hex');
const tag='v2026.12.22',commit='a'.repeat(40);
const images={full:'sha256:'+'1'.repeat(64),slim:'sha256:'+'2'.repeat(64)};
const app={kind:'app',arch:'amd64',host:'app.invalid'};
const machine={kind:'machine',arch:'arm64',host:'worker.invalid'};
const permission=()=>({switch_by:Math.floor(Date.now()/1000)+20});
const approve={apply:true,beforeSwitch:async()=>permission()};
const db='/var/lib/akkoord/akkoord.db';
const commandLine=(...args)=>['/var/www/akkoord/akkoord','-addr','127.0.0.1:8080',...args,''].join('\0');
function fixture(t) {
  const root=mkdtempSync(join(tmpdir(),'role-update-'));
  const dir=join(root,'bundle'),bin=join(root,'bin');
  const original=process.env;
  t.after(()=>{process.env=original;rmSync(root,{recursive:true,force:true})});
  for(const name of ['bin','bundle','app','machine'])mkdirSync(join(root,name));
  const script=(name,text)=>writeFileSync(join(bin,name),text,{mode:0o700});
  const payload=arch=>'#!/bin/sh\n# '+arch+'\ncase "$1" in\n-version) echo '+tag+';;\n-check-migrations) echo checked >> "$FIX/calls"; test -z "$FAIL_MIGRATION";;\n*) exit 7;;\nesac\n';
  const files={};
  for(const arch of ['amd64','arm64']){
    const name='akkoord-linux-'+arch+'.tar.gz';
    writeFileSync(join(root,'akkoord'),payload(arch),{mode:0o755});
    const templates=['akkoord.service.in','akkoord-machine.service.in','ROLES.md'];
    for(const f of templates)writeFileSync(join(root,f),'unchanged');
    execFileSync('tar',['-czf',join(dir,name),'-C',root,'akkoord',...templates]);
    files[name]=hash(readFileSync(join(dir,name)));
  }
  for(const file of ['developers.md','musicians.json']){
    writeFileSync(join(dir,file),'[]');
    files[file]=hash('[]');
  }
  writeFileSync(join(dir,'SHA256SUMS'),Object.entries(files).map(([name,value])=>value+'  '+name+'\n').join(''));
  const manifest={format:1,tag,commit,files,goSum:'f'.repeat(64),architectures:['amd64','arm64'],
    roles:['app','compute','storage'],restart:['akkoord','akkoord-machine'],images,
    schemaBefore:2,schemaAfter:3,minimumUpdater:1,models:[],
    protocols:{ComputeProtocol:'a',JobsProtocol:'b',StorageProtocol:'c',LinkProtocol:1}};
  const seal=()=>{
    const text=JSON.stringify(manifest);
    writeFileSync(join(dir,'manifest.json'),text);
    return {dir,tag,commit,pin:hash(text)};
  };
  writeFileSync(join(root,'calls'),'');
  writeFileSync(join(root,'cmdline'),commandLine('-data',db,'-public-url',''));
  for(const name of ['app','machine']){
    const file=join(root,name,'akkoord');
    writeFileSync(file,'original',{mode:0o755});
    linkSync(file,join(root,name,'running'));
    writeFileSync(join(root,name,'unit'),'operator override');
  }
  mkdirSync(join(root,'fd'));
  writeFileSync(join(root,'data'),'live database');
  linkSync(join(root,'data'),join(root,'fd','1'));
  const calls=()=>readFileSync(join(root,'calls'),'utf8');
  for(const tool of ['bash','tar','dirname','cat','rm','chmod','ln','uname','mv','true']){
    const source=execFileSync('/bin/sh',['-c','command -v '+tool],{encoding:'utf8'}).trim();
    if(source.startsWith('/'))symlinkSync(source,join(bin,tool));
  }
  const node='#!'+process.execPath+'\n';
  const shell='#!/bin/sh\nset -e\n';
  // Run the actual remote role logic against temporary directories. The two
  // service paths and the process executable are replaced by local fixtures.
  script('ssh',node+String.raw`
const {spawnSync}=require('node:child_process'),fs=require('node:fs');
const args=process.argv.slice(2),cmd=args.at(-1),host=args.at(-2);
const role=host==='app.invalid'?'app':'machine';
if(!['app.invalid','worker.invalid'].includes(host))process.exit(41);
const dir=role==='app'?'/var/www/akkoord':'/opt/akkoord-machine';
if(!cmd.includes("cd '"+dir+"'"))process.exit(42);
const code=cmd.replace("cd '"+dir+"'","cd "+'"$FIX/'+role+'"').replaceAll('/proc/$(systemctl show -p MainPID --value "$unit")/exe','running')
  .replace('/proc/$pid/cmdline','$FIX/cmdline')
  .replace('db=/var/lib/akkoord/akkoord.db','db="$FIX/data"')
  .replace('/proc/$pid/fd/','"$FIX/fd"/');
const phase=cmd.match(/phase='([a-z]+)'/)[1];
fs.appendFileSync(process.env.FIX+'/calls',role+' '+phase+'\n');
const r=spawnSync('/bin/sh',['-c',code],{stdio:'inherit',env:{...process.env,CPU:role==='app'?'x86_64':'aarch64',NOW:process.env.NOW||String(Math.floor(Date.now()/1000))}});
process.exit(r.status??1);
`);
  symlinkSync(realTool('mv'),join(bin,'rename'));
  rmSync(join(bin,'mv'));rmSync(join(bin,'uname'));
  script('mv',shell+'[ "$1" = -fT ] && shift; exec rename "$@"\n');
  script('uname',shell+'echo "$CPU"\n');
  script('readlink',shell+'echo "/var/www/akkoord/akkoord (deleted)"\n');
  script('date',shell+'[ "$1" = +%s ] || exit 1; echo "$NOW"\n');
  script('systemctl',shell+`
if [ "$1" = "$LATE_STOP" ]; then
  [ ! -e "$FIX/seen" ] || exit 8
  : > "$FIX/seen"
fi
case "$1" in
show) echo 1234;;
is-enabled) [ -z "$DISABLED" ];;
is-active) exit 0;;
try-restart) echo restart >> "$FIX/calls"; [ -z "$RESTART_FAILURE" ]; rm running; ln akkoord running;;
*) exit 20;;
esac\n`);
  script('curl',shell+'echo "ok $(./akkoord -version)"\n');
  script('runuser',shell+'shift 3; exec "$@"\n');
  script('sha256sum',node+String.raw`
const fs=require('node:fs');
const [want,name]=fs.readFileSync(0,'utf8').trim().split('  ');
const digest=require('node:crypto').createHash('sha256').update(fs.readFileSync(name)).digest('hex');
process.exit(digest===want?0:1);
`);
  script('docker',node+docker);
  writeFileSync(join(root,'compose.yaml'),'services: {}');
  process.env={PATH:bin,FIX:root,COPYFILE_DISABLE:'1',TAG:tag};
  return {root,ref:seal(),manifest,seal,calls,payload,compose:{kind:'compose',files:[join(root,'compose.yaml')],flavour:'slim'}};
}
const realTool=name=>execFileSync('/bin/sh',['-c','command -v '+name],{encoding:'utf8'}).trim();

test('detached verification pins the package, notes, protocols and updater level without Git',async t=>{
  const {ref,manifest,seal,calls}=fixture(t);
  assert.deepEqual(verifyCandidate(ref),manifest);
  for(const patch of [{tag:tag+'.2'},{commit:'b'.repeat(40)},{pin:'3'.repeat(64)}]){
    await assert.rejects(installTarget({...ref,...patch},app,approve),/unverified/);
  }
  manifest.minimumUpdater=2;
  assert.throws(()=>verifyCandidate(seal()),/unsupported/);
  manifest.minimumUpdater=1;
  delete manifest.protocols.LinkProtocol;
  assert.throws(()=>verifyCandidate(seal()),/unsupported/);
  manifest.protocols.LinkProtocol=1;
  writeFileSync(join(ref.dir,'musicians.json'),'edited');
  assert.throws(()=>verifyCandidate(seal()),/unverified/);
  writeFileSync(join(ref.dir,'musicians.json'),'[]');
  writeFileSync(join(ref.dir,'akkoord-linux-arm64.tar.gz'),'substitute');
  await assert.rejects(installTarget(seal(),app,approve),/unverified/);
  assert.equal(calls(),'');
});

test('native approval stages verified bytes and preserves both installed units and active services on retry',async t=>{
  const {ref,payload,calls,root}=fixture(t);
  for(const target of [app,machine]) {
    const file=join(root,target.kind,'akkoord');
    assert.equal((await installTarget(ref,target)).state,'planned');
    assert.equal(readFileSync(file,'utf8'),'original');
    const r=await installTarget(ref,target,approve);
    assert.equal(r.state,'installed');
    assert.equal(r.binary,'sha256:'+hash(payload(target.arch)));
    assert.equal(readFileSync(file,'utf8'),payload(target.arch));
    assert.equal(readFileSync(join(root,target.kind,'unit'),'utf8'),'operator override');
    assert.equal((await installTarget(ref,target,{apply:true,beforeSwitch:()=>assert.fail('unexpected switch')})).state,'current');
  }
  assert.equal(calls().split('restart').length,3);
  assert.equal(calls().split('checked').length,2);
});

test('a failed restart after rename leaves an unfinished target on the next inspection',async t=>{
  const {ref,calls,root}=fixture(t);
  process.env.RESTART_FAILURE='1';
  await assert.rejects(installTarget(ref,app,approve),/switch/);
  assert.equal(readFileSync(join(root,'app','running'),'utf8'),'original');
  assert.equal((await installTarget(ref,app)).state,'planned');
  delete process.env.RESTART_FAILURE;
  assert.equal((await installTarget(ref,app,approve)).state,'installed');
  assert.equal(calls().split('restart').length,3);
});

test('invalid targets, disabled services, failed migration, revoked approval and changed staging bytes cannot switch',async t=>{
  const {ref,calls,root}=fixture(t);
  for(const patch of [{arch:'arm'},{host:'-Jother'},{kind:'storage'},{dir:'/foo/../tmp'},{code:'secret'}]){
    await assert.rejects(installTarget(ref,{...app,...patch},approve));
  }
  await assert.rejects(installTarget(ref,app,{apply:true}),/gate/);
  assert.equal(calls(),'');
  process.env.DISABLED='1';
  await assert.rejects(installTarget(ref,app,approve),/inspect/);
  delete process.env.DISABLED;
  process.env.FAIL_MIGRATION='1';
  await assert.rejects(installTarget(ref,app,approve),/stage/);
  delete process.env.FAIL_MIGRATION;
  await assert.rejects(installTarget(ref,app,{apply:true,beforeSwitch:async()=>false}),/deferred/);
  await assert.rejects(installTarget(ref,app,{apply:true,beforeSwitch:async()=>{
    const path=join(root,'app');
    writeFileSync(join(path,readdirSync(path).find(k=>k.startsWith('.akkoord-'))),'different');
    return permission();
  }}),/switch/);
  assert.doesNotMatch(calls(),/restart/);
  assert.equal(readFileSync(join(root,'app','akkoord'),'utf8'),'original');
  assert.deepEqual(readdirSync(join(root,'app')).sort(),['akkoord','running','unit']);
});

test('the app must name its actual default database unambiguously before rehearsal',async t=>{
  const {ref,calls,root}=fixture(t);
  const cmd=join(root,'cmdline');
  for(const flags of [[],['-data'],['--','-data',db],['-data','/other'],['-data',db,'--data=/other'],
    ['-data='+db,'-data',db],['-public-url','-data '+db]]){
    writeFileSync(cmd,commandLine(...flags));
    await assert.rejects(installTarget(ref,app,approve),/inspect/);
  }
  writeFileSync(cmd,commandLine('--data='+db));
  assert.equal((await installTarget(ref,app)).state,'planned');
  rmSync(join(root,'fd','1'));
  writeFileSync(join(root,'fd','1'),'another database');
  await assert.rejects(installTarget(ref,app,approve),/inspect/);
  assert.doesNotMatch(calls(),/checked|restart/);
});

test('native deadlines survive transfer and the role must remain enabled and running up to rename',async t=>{
  const {ref,root,calls}=fixture(t);
  const due=Math.floor(Date.now()/1000)+60;
  for(const target of [app,machine]){
    await assert.rejects(installTarget(ref,target,{apply:true,beforeSwitch:()=>{
      process.env.NOW=String(due);
      return {switch_by:due};
    }}),/switch/);
    delete process.env.NOW;
    assert.equal(readFileSync(join(root,target.kind,'akkoord'),'utf8'),'original');
  }
  for(const state of ['is-enabled','is-active']){
    await assert.rejects(installTarget(ref,app,{apply:true,beforeSwitch:()=>{
      process.env.LATE_STOP=state;
      return permission();
    }}),/switch/);
    delete process.env.LATE_STOP;
    rmSync(join(root,'seen'));
    assert.equal(readFileSync(join(root,'app','akkoord'),'utf8'),'original');
  }
  assert.doesNotMatch(calls(),/restart/);
});

test('expired or missing deadlines and time spent rechecking Compose cannot authorize a switch',async t=>{
  const {ref,compose,calls}=fixture(t);
  const now=Math.floor(Date.now()/1000);
  for(const [target,grant] of [[app,true],[app,{}],[app,{switch_by:now}],[compose,{switch_by:String(now+20)}]]){
    await assert.rejects(installTarget(ref,target,{apply:true,beforeSwitch:()=>grant}),/deferred/);
  }
  let before;
  t.mock.method(Date,'now',()=>1000*(calls()===before?now:now+20));
  await assert.rejects(installTarget(ref,compose,{apply:true,beforeSwitch:()=>{
    before=calls();
    return {switch_by:now+20};
  }}),/deferred/);
  assert.match(calls().slice(before.length),/config --format json/);
  assert.doesNotMatch(calls(),/ up |restart| switch/);
});

const docker=String.raw`
const fs=require('node:fs'),args=process.argv.slice(2),root=process.env.FIX;
const image='sha256:'+'7'.repeat(64),repo='ghcr.io/stronk-dev/akkoord',id='a'.repeat(64);
const pin=repo+'@sha256:'+'2'.repeat(64),updated=fs.existsSync(root+'/image');
const v=['data','media','recordings'],active=repo+':slim';
const line=args.join(' ');
fs.appendFileSync(root+'/calls',line+'\n');
if(line.startsWith('compose ')&&line.endsWith('config --format json')){
 const volumes=v.map(x=>({type:'volume',target:'/'+x,source:x}));
 console.log(JSON.stringify({services:{akkoord:{image:active,volumes}},volumes:Object.fromEntries(v.map(x=>[x,{name:'test_'+x}]))}));
}else if(line.endsWith('ps --all -q akkoord'))console.log(id);
else if(line.startsWith('container inspect')){
 const mounts=v.map(x=>({Type:'volume',Destination:'/'+x,Source:'/vol/'+x,Name:'test_'+x,RW:true}));
 if(process.env.WRONG_DATA)mounts[0].Name='other';
 console.log(JSON.stringify([updated?image:'old',true,mounts,updated?pin:active]));
}else if(line.startsWith('image inspect')&&args.at(-1)===pin && !process.env.ABSENT)console.log(image);
else if(args[0]==='run' && line.includes('--pull never --network none') && line.includes(pin)){
 if(args.at(-1)==='-version')console.log(process.env.TAG);
 else if(!line.includes('--volumes-from '+id+':ro')||!line.endsWith('-check-migrations -data /data/akkoord.db'))process.exit(3);
}else if(line.includes('-f - up -d --no-deps --no-build --pull never --wait')){
 const input=JSON.parse(fs.readFileSync(0));
 if(input.services.akkoord.image!==pin)process.exit(4);
 fs.writeFileSync(root+'/image',pin);
}else if(args[0]==='exec'&&args[1]===id&&updated){
 if(args.at(-1)==='-version') console.log(process.env.TAG);
 else if(args.at(-1)!=='healthcheck')process.exit(5);
}else process.exit(6);
`;

test('Compose uses only a preloaded pinned image and the existing volumes and variant',async t=>{
  const {ref,calls,root,compose}=fixture(t);
  await assert.rejects(installTarget(ref,{...compose,flavour:'full'},approve),/variant/);
  process.env.WRONG_DATA='1';
  await assert.rejects(installTarget(ref,compose,approve),/storage/);
  delete process.env.WRONG_DATA;
  process.env.ABSENT='1';
  await assert.rejects(installTarget(ref,compose,approve),/container/);
  delete process.env.ABSENT;
  assert.equal((await installTarget(ref,compose)).state,'planned');
  await assert.rejects(installTarget(ref,compose,{apply:true,beforeSwitch:async()=>false}),/deferred/);
  assert.doesNotMatch(calls(),/ up /);
  assert.deepEqual(await installTarget(ref,compose,approve),{state:'installed',digest:images.slim,type:'image'});
  assert.equal((await installTarget(ref,compose,approve)).state,'current');
  assert.equal(readFileSync(join(root,'compose.yaml'),'utf8'),'services: {}');
  assert.equal(calls().split(' up ').length,2);
});

import {update} from './update.mjs';

// A second invocation uses the on-disk plan and a fresh adapter. Exercise
// operator verification, real staging logic and receipts as one operation.
for (const mode of ['native','compose']) test('operator handover with '+mode+' and a disabled worker',async t=>{
  const {root,ref,manifest,compose,payload,calls}=fixture(t);
  const local=(path,data)=>writeFileSync(join(root,path),JSON.stringify(data),{mode:0o600});
  mkdirSync(join(root,'releases'));
  renameSync(ref.dir,join(root,'releases',tag));
  local('desired.json',{tag,commit,pin:ref.pin,expires:Math.floor(Date.now()/1000)+3600});
  local('installation.json',{installation:'isolated',targets:[
    {id:'web',enabled:true,service:mode==='compose'?compose:app},
    {id:'worker',enabled:true,service:machine},
    {id:'spare',enabled:false,service:{...machine,host:'spare.invalid'}},
  ]});
  const unknown=join(root,'app','unknown');
  writeFileSync(unknown,'keep');
  const plan='e'.repeat(64);
  const before='v2026.12.21';
  const adapter=()=>{
    const probe=target=>{
      const container=target==='web'&&mode==='compose';
      const role=target==='web'?app:machine;
      const updated=container?existsSync(join(root,'image')):readFileSync(join(root,role.kind,'running'),'utf8')===payload(role.arch);
      const digest=container?images.slim:'sha256:'+manifest.files['akkoord-linux-'+role.arch+'.tar.gz'];
      return {enabled:true,reachable:true,schema:updated?3:2,tag:updated?tag:before,models:[],protocols:manifest.protocols,space:true,
        recoverable:true,inventory:true,healthy:true,digest:updated?digest:'old'};
    };
    const bridge=(action,data)=>{
      const state=action==='publish'?{plan,targets:data.targets.map(target=>({target,state:'pending'}))}:JSON.parse(readFileSync(join(root,'receipt')));
      if(action==='reserve'||action==='confirm')return {ready:true,reservation:'private',switch_by:Math.floor(Date.now()/1000)+20};
      if(action==='finish')Object.assign(state.targets.find(x=>x.target===data.results[0].target),data.results[0]);
      local('receipt',state);
      return state;
    };
    return {bridge,probe};
  };
  await update(root,'plan',[],adapter());
  assert.doesNotMatch(calls(),/restart| up /);
  await update(root,'offer',[],adapter());
  assert.equal((await update(root,'run',[],adapter())).state,'complete');
  const log=calls();
  assert.equal((await update(root,'run',[],adapter())).state,'complete');
  assert.equal(calls(),log);
  assert.equal(readFileSync(unknown,'utf8'),'keep');
  assert.equal(readFileSync(join(root,'machine','unit'),'utf8'),'operator override');
  assert.equal((await update(root,'local',[],adapter())).targets[2].state,'disabled');
});

test('format 2 bundles carry verified admin notes with a Dutch text',async t=>{
  const {ref,manifest,seal}=fixture(t);
  const admin={version:tag,notes:[{version:tag,text:{nl:'Niets te doen.'}}]};
  const sums=()=>writeFileSync(join(ref.dir,'SHA256SUMS'),Object.entries(manifest.files).map(([name,value])=>value+'  '+name+'\n').join(''));
  const put=notes=>{
    const text=JSON.stringify(notes);
    writeFileSync(join(ref.dir,'admin.json'),text);
    manifest.files['admin.json']=hash(text);
    sums();
  };
  manifest.format=2;
  put(admin);
  assert.deepEqual(verifyCandidate(seal()),manifest);
  put({...admin,notes:[{version:tag,text:{en:'English only.'}}]});
  assert.throws(()=>verifyCandidate(seal()),/unverified|Dutch/);
  rmSync(join(ref.dir,'admin.json'));delete manifest.files['admin.json'];sums();
  assert.throws(()=>verifyCandidate(seal()),/unverified/);
});
