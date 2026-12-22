// Run on the operator's management host. Only this private directory defines
// the targets, local probes and channel to the installed admin command.
import {createHash,randomBytes} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {openSync,closeSync,fsyncSync,readFileSync,writeFileSync,lstatSync,renameSync,unlinkSync} from 'node:fs';
import {isAbsolute,join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {aliasPlan,checkNotes,version} from './package.mjs';

const hash = data => createHash('sha256').update(data).digest('hex');
const id = /^[a-zA-Z0-9_-]{1,48}$/;
const hex = /^[a-f0-9]{64}$/;
class Stop extends Error {}
function need(ok,why) { if(!ok) throw new Stop(why); }
function privatePath(path,directory=false) {
  const stat=lstatSync(path);
  need((directory?stat.isDirectory():stat.isFile())&&!(stat.mode&0o077)&&stat.uid===process.getuid(),'use a private operator directory and files');
}
function read(root,name) {
  const path=join(root,name);
  privatePath(path);
  return JSON.parse(readFileSync(path,'utf8'));
}
function save(root,journal) {
  const tmp=join(root,'.journal-'+randomBytes(12).toString('hex'));
  const fd=openSync(tmp,'wx',0o600);
  try { writeFileSync(fd,JSON.stringify(journal)+'\n');fsyncSync(fd) } finally { closeSync(fd) }
  renameSync(tmp,join(root,'journal.json'));
  const directory=openSync(root,'r');
  try { fsyncSync(directory) } finally { closeSync(directory) }
}
function locked(root,work) {
  privatePath(root,true);
  const path=join(root,'update.lock');
  let fd;
  try {fd=openSync(path,'wx',0o600)} catch {throw new Stop('installation locked, inspect the active operator job')}
  writeFileSync(fd,String(process.pid)+'\n');
  closeSync(fd);
  return Promise.resolve().then(work).finally(()=>unlinkSync(path));
}

// Both adapters are installed by the operator. They receive only the action
// and JSON on stdin. Never copy error output, remote paths or config to logs.
function adapter(file,action,body) {
  need(isAbsolute(file),'local adapter must be an absolute path');
  try {
    const raw=execFileSync(file,[action],{input:JSON.stringify(body),timeout:30000,maxBuffer:65536,stdio:['pipe','pipe','pipe']});
    return JSON.parse(raw.toString());
  } catch {throw new Stop('operator check unavailable')}
}
function configuration(root) {
  const c=read(root,'installation.json');
  need(id.test(c.installation)&&typeof c.installation==='string'&&Array.isArray(c.targets)&&c.targets.length>0,'invalid installation');
  const keys=new Set();
  for(const x of c.targets){
    need(typeof x.id==='string'&&id.test(x.id)&&!keys.has(x.id)&&typeof x.enabled==='boolean','invalid or duplicate target');
    keys.add(x.id);
    need(['compose','app','machine'].includes(x.service?.kind),'unknown role');
  }
  const enabled=c.targets.filter(x=>x.enabled);
  need(enabled.length&&enabled[0].service.kind!=='machine'&&enabled.slice(1).every(x=>x.service.kind==='machine'),'require one enabled application first');
  return c;
}
function identity(m,target) {
  const {kind,flavour,arch}=target.service;
  const digest=kind==='compose'?m.images[flavour]:'sha256:'+m.files['akkoord-linux-'+arch+'.tar.gz'];
  need(/^sha256:[0-9a-f]{64}$/.test(digest),'missing artifact for enabled role');
  return digest;
}
function compatible(x,m,digest) {
  need(x&&x.enabled===true&&x.reachable===true,'unavailable role');
  need(Number.isSafeInteger(x.schema)&&x.schema>=m.schemaBefore&&x.schema<=m.schemaAfter,'incompatible schema');
  need(isDeepStrictEqual(x.protocols,m.protocols),'incompatible protocol');
  need(Array.isArray(x.models)&&m.models.every(k=>x.models.includes(k)),'missing models');
  need(x.space===true&&x.recoverable===true,'check space and independent recovery first');
  need(x.healthy===true&&x.inventory===true,'unhealthy role or stale inventory');
  if(x.tag===m.tag) need(x.digest===digest,'release identity mismatch');
  else need(aliasPlan(m,{published:true,ref:'refs/tags/'+m.tag,current:x.tag})&&x.tag,'downgrade refused');
}
function current(x,m,digest) {
  return x.tag===m.tag&&x.digest===digest&&x.healthy===true&&x.inventory===true&&x.schema===m.schemaAfter;
}

// The notes after the running release up to the offered one, as
// internal/version ReleaseNotes.Since does.
const newer=(a,b)=>{
  const x=version(a),y=version(b);
  for(let i=0;i<4;i++){const p=x[i]??1,q=y[i]??1;if(p!==q)return p>q}
  return false;
};
const release=tag=>/^v\d{4}\.\d{2}\.\d{2}(?:\.(?:[2-9]|[1-9]\d+))?$/.test(tag??'');
export function since(notes,running,tag){
  return notes.filter(n=>release(n.version)&&!newer(n.version,tag)&&(release(running)?newer(n.version,running):n.version===tag));
}

export async function update(root,action,args=[],io={}) {
  return locked(root,async()=>{
    if(action==='local') return read(root,'journal.json');
    const config=configuration(root);
    const bridge=io.bridge??((op,body)=>{
      if(typeof config.bridge==='string')return adapter(config.bridge,op,body);
      const {binary,data}=config.bridge;
      need(config.targets.find(t=>t.enabled).service.kind==='app'&&data==='/var/lib/akkoord/akkoord.db','use the native service database or a fixed adapter');
      need(isAbsolute(binary)&&isAbsolute(data),'specify the installed app and its database');
      try{
        const out=execFileSync(binary,['admin','update',op,'-data',data],{input:JSON.stringify(body),timeout:30000,maxBuffer:65536,stdio:['pipe','pipe','pipe']});
        return JSON.parse(out.toString());
      }catch{throw new Stop('installed admin command unavailable or decision refused')}
    });
    const probe=io.probe??((target,phase)=>adapter(config.probe,phase,{target}));
    if (action==='status') return bridge('status',{});
    if (action==='designate') {
      const account=Number(args[0]);
      need(args.length===1&&/^\d+$/.test(args[0])&&Number.isSafeInteger(account),'specify one account number');
      return bridge(action,{account});
    }
    if(action==='policy'){
      need(args.length===5&&['manual','auto'].includes(args[0])&&['hold','resume'].includes(args[1]),'expected manual|auto hold|resume from until timezone');
      return bridge('policy',{auto:args[0]==='auto',hold:args[1]==='hold',from:args[2],until:args[3],timezone:args[4]});
    }
    if (['approve','retry','withdraw'].includes(action)) {
      need(hex.test(args[0])&&args.length===(action==='retry'?2:1),'specify the exact plan');
      if(action==='retry')need(config.targets.some(t=>t.enabled&&t.id===args[1]),'unknown retry target');
      return bridge(action,{plan:args[0],target:args[1]});
    }
    need(['plan','offer','run'].includes(action)&&!args.length,'expected plan, offer, status, local, designate, approve, withdraw, retry or run');
    const {tag,commit,pin,expires}=read(root,'desired.json');
    need(typeof tag==='string'&&/^v\d{4}\.\d{2}\.\d{2}(?:\.\d+)?$/.test(tag)&&typeof commit==='string'&&/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit)&&hex.test(pin),'invalid release identity');
    need(Number.isSafeInteger(expires)&&expires>Date.now()/1000,'release expired');
    const ref={tag,commit,pin,dir:join(root,'releases',tag)};
    const {verifyCandidate,installTarget}=io.installer??await import('./install.mjs');
    const m=verifyCandidate(ref);
    const enabled=config.targets.filter(x=>x.enabled);
    const ids=enabled.map(x=>x.id);
    const artifact=hash(JSON.stringify([config,enabled.map(t=>identity(m,t))]));
    const installed=await probe(ids[0],'before');
    compatible(installed,m,identity(m,enabled[0]));
    if(action==='plan'||action==='offer') {
      const renewal=installed.tag===tag;
      if(renewal){
        const previous=read(root,'journal.json');
        need(previous.tag===tag&&previous.commit===commit&&previous.pin===pin&&previous.artifact===artifact&&
          previous.expires<=Date.now()/1000&&previous.targets.some(x=>x.state!=='done'&&x.state!=='disabled')&&
          current(installed,m,identity(m,enabled[0])),'only an expired partial installation may be renewed');
      }
      for(const {id,service} of enabled){
        const info=id===ids[0]?installed:await probe(id,'before');
        compatible(info,m,identity(m,{service}));
        const snapshot=await installTarget(ref,service,{apply:false});
        if(info.tag===tag)need(snapshot.state==='current','installed release does not match');
        need(snapshot.digest===identity(m,{service}),'target identity mismatch');
      }
      const notes=readFileSync(join(ref.dir,'developers.md'));
      need(hash(notes)===m.files['developers.md'],'release notes changed');
      const offer={tag,commit,manifest:pin,installation:config.installation,artifact,expires,newer:!renewal,targets:ids,notes:notes.toString('utf8').slice(0,1400)};
      // Format 2: the admin notes of the offered version and of every version
      // the app skips, newest first, for Beheer in the admin's language.
      if(m.files['admin.json']){
        const raw=readFileSync(join(ref.dir,'admin.json'));
        need(hash(raw)===m.files['admin.json'],'admin notes changed');
        let admin;
        try{admin=checkNotes(JSON.parse(raw.toString('utf8')),tag)}catch{throw new Stop('invalid admin notes')}
        offer.admin_notes=since(admin.notes,installed.tag,tag).slice(0,25);
      }
      if(action==='plan')return offer;
      const result=await bridge('publish',offer);
      need(hex.test(result.plan),'candidate was not accepted');
      const journal={tag,commit,pin,artifact,expires,plan:result.plan,targets:config.targets.map(t=>({target:t.id,state:t.enabled?'pending':'disabled'}))};
      save(root,journal);
      return result;
    }

    const journal=read(root,'journal.json');
    const plan=journal.plan;
    need(hex.test(plan)&&journal.tag===tag&&journal.commit===commit&&journal.pin===pin&&journal.artifact===artifact&&journal.expires===expires,'release or local configuration changed, offer again');
    for (const t of enabled) {
      const target=t.id, digest=identity(m,t);
      const entry=journal.targets.find(x=>x.target===target);
      const status=await bridge('status',{});
      need(status.plan===plan,'superseded release, inspect the new plan');
      const row=status.targets.find(x=>x.target===target);
      need(row,'missing target');
      if(row.state==='done'){
        need(current(await probe(target,'after'),m,digest),'completed target changed');
        entry.state='done';
        continue;
      }
      if(row.state!=='pending')return {plan,target,state:row.state};
      const reservation=await bridge('reserve',{plan,target});
      if(!reservation.ready)return {plan,target,state:'deferred',reason:reservation.reason};
      need(typeof reservation.reservation==='string'&&reservation.reservation.length>0,'empty reservation');
      const ticket={plan,target,reservation:reservation.reservation};
      let state='offline',deferred=false;
      try {
        entry.state='checking';save(root,journal);
        const x=await probe(target,'before');
        need(x.reachable===true,'offline');
        state='failed';
        compatible(x,m,digest);
        if(t!==enabled[0])need(current(await probe(ids[0],'after'),m,identity(m,enabled[0])),'application is not ready');
        const beforeSwitch=async()=>{
          need(isDeepStrictEqual(config,configuration(root))&&isDeepStrictEqual({tag,commit,pin,expires},read(root,'desired.json')),'local approval inputs changed');
          compatible(await probe(target,'before'),m,digest);
          entry.state='switching';save(root,journal);
          const gate=await bridge('confirm',ticket);
          deferred=gate.ready!==true;
          if(deferred)return false;
          need(Number.isSafeInteger(gate.switch_by)&&Date.now()<gate.switch_by*1000&&gate.switch_by<=expires,'invalid switch deadline');
          return {switch_by:gate.switch_by};
        };
        const result=await installTarget(ref,t.service,{apply:true,beforeSwitch});
        if(result.state==='current')need(await beforeSwitch(),'pending confirmation');
        need(['installed','current'].includes(result.state)&&result.digest===digest,'unexpected target identity');
        need(current(await probe(target,'after'),m,digest),'health or inventory failed');
        state='done';
      } catch {
        if(deferred){entry.state='deferred';save(root,journal);return {plan,target,state:'deferred'}}
      }
      // A lost final receipt must remain recoverable even after offer expiry.
      entry.state=state==='done'?'reporting':state;
      save(root,journal);
      const ack=await bridge('finish',{plan,reservation:ticket.reservation,results:[{target,state}]});
      need(ack.plan===plan&&ack.targets?.some(x=>x.target===target&&x.state===state),'unconfirmed receipt');
      entry.state=state;
      save(root,journal);
      if(state!=='done') return {plan,target,state};
    }
    save(root,journal);
    return {plan,state:'complete'};
  });
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const [root,action,...args]=process.argv.slice(2);
    need(root&&action,'specify a private installation directory and action');
    const result=await update(resolve(root),action,args);
    console.log(JSON.stringify(result));
    if(['failed','offline'].includes(result.state))process.exitCode=1;
  }catch(e){console.error(e instanceof Stop?e.message:'Update stopped. Check local configuration and the verified release.');process.exitCode=1}
}
