// Operator-side only. No listener, discovery, network fetch, or default apply.
// The caller owns authorisation, compatibility, the installation lock, quiet
// period and per-target journal. Never accept target settings from the app.
import {createHash, randomBytes} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {lstatSync, readFileSync} from 'node:fs';
import {dirname, isAbsolute, join, normalize} from 'node:path';
import {fileURLToPath} from 'node:url';
import {verifyBundle} from './package.mjs';

const root=dirname(dirname(fileURLToPath(import.meta.url)));
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
function requireTrue(ok,reason) {
  if(!ok) throw Error(reason);
}
const fields=(t,allowed)=>requireTrue(t && Object.keys(t).every(k=>allowed.includes(k)),'unexpected target setting');
const valid=(value,pattern)=>typeof value==='string' && !/[\r\n]/.test(value) && pattern.test(value);

// Release identity and digest are independent operator inputs. The package
// directory itself cannot authorize a different commit, tag or manifest.
export function verifyCandidate({dir,tag,commit,pin}) {
  try {
    const m=verifyBundle(dir,tag,commit,pin);
    requireTrue(m.minimumUpdater<=1,'updater too old');
    return m;
  } catch {
    // No local paths, private manifest details or tool output to the journal.
    throw Error('unverified or unsupported release');
  }
}

function run(cmd,args,input,step,cwd=root) {
  try {
    return execFileSync(cmd,args,{cwd,input,stdio:['pipe','pipe','pipe'],timeout:300000,maxBuffer:256*1024*1024});
  } catch {
    throw Error('release step failed: '+step);
  }
}

// An approval is useful only until its short final quiet-window lease ends.
// Older boolean callbacks and missing, stale or malformed receipts fail closed.
function switchDeadline(grant) {
  const end=grant?.switch_by;
  requireTrue(Number.isSafeInteger(end) && end<=9999999999 && Date.now()<end*1000,'switch deferred');
  return end;
}

function payload(dir,m,arch) {
  const name='akkoord-linux-'+arch+'.tar.gz', file=join(dir,name);
  let bytes;
  try {
    requireTrue(lstatSync(file).isFile(),'expected package');
    bytes=readFileSync(file);
  } catch {throw Error('missing release package')}
  requireTrue(sha(bytes)===m.files[name],'package changed during preparation');
  // No archive path is ever written to disk. Select just the regular binary
  // from these exact bytes, retaining the already installed service unit.
  const list=run('tar',['-tzf','-'],bytes,'package contents').toString().trimEnd().split('\n');
  requireTrue(list.join(',')==='akkoord,akkoord.service.in,akkoord-machine.service.in,ROLES.md' && list.length===4,'unexpected package contents');
  const executable=run('tar',['-xOzf','-','akkoord'],bytes,'read executable');
  requireTrue(executable.length>0,'empty package executable');
  return {executable,digest:'sha256:'+m.files[name],hash:sha(executable)};
}

async function native(dir,m,target,apply,gate) {
  const machine=target.kind==='machine';
  fields(target,machine?['kind','arch','host']:['kind','arch','host','dir','addr']);
  const {arch,host}=target;
  const path=machine?'/opt/akkoord-machine':target.dir??'/var/www/akkoord';
  const addr=target.addr??'127.0.0.1:8080';
  requireTrue(m.architectures.includes(arch),'unsupported architecture');
  requireTrue(valid(host,/^([a-zA-Z0-9._][a-zA-Z0-9._-]*@)?([a-zA-Z0-9_][a-zA-Z0-9_.-]*|\[[0-9a-fA-F:]+\])$/),'invalid target');
  requireTrue(valid(path,/^\/[a-zA-Z0-9_./+-]+$/)&&normalize(path)===path&&!path.endsWith('/')&&!path.endsWith('/..'),'invalid service location');
  requireTrue(valid(addr,/^([a-zA-Z0-9_.-]+|\[[0-9a-fA-F:.]+\]):[0-9]{1,5}$/),'invalid service address');
  const {executable,digest,hash}=payload(dir,m,arch);
  const result={type:'package',digest,binary:'sha256:'+hash};
  const nonce=randomBytes(16).toString('hex');
  const cmd=(phase,input,deadline=0)=>run('bash',['deploy/'+target.kind+'.sh','--verified',phase,host,arch,path,addr,m.tag,hash,nonce,String(deadline)],
    input,target.kind+' '+phase).toString().trim();
  const state=cmd('inspect');
  if(state==='current')return {...result,state};
  requireTrue(state==='update','unknown installed role');
  if(!apply)return {...result,state:'planned'};
  cmd('stage',executable);
  try {
    const grant=await gate();
    cmd('switch',undefined,switchDeadline(grant));
  } finally {
    // Only the random file reserved by this attempt. If the role is
    // unreachable keep any candidate there for operator inspection.
    try {cmd('discard')} catch {}
  }
  requireTrue(cmd('inspect')==='current','running role mismatch');
  return {...result,state:'installed'};
}

function json(raw) {
  try{return JSON.parse(raw)}catch{throw Error('unknown container state')}
}

async function compose(m,target,apply,gate) {
  fields(target,['kind','files','project','repository','flavour']);
  const {files,project,repository='ghcr.io/stronk-dev/akkoord',flavour}=target;
  requireTrue(flavour==='full'||flavour==='slim','unknown container variant');
  requireTrue(valid(repository,/^[a-z0-9][a-z0-9.-]*(:[0-9]{1,5})?(\/[a-z0-9][a-z0-9_.-]*)+$/),'invalid image repository');
  requireTrue(project===undefined||valid(project,/^[a-z0-9][a-z0-9_-]*$/),'invalid compose project');
  requireTrue(Array.isArray(files)&&files.length>0&&files.every(f=>typeof f==='string'&&isAbsolute(f)&&normalize(f)===f),'invalid compose file list');
  const cwd=dirname(files[0]);
  const docker=(args,input)=>run('docker',args,input,'container '+args[0],cwd).toString().trim();
  const base=['compose',...(project?['-p',project]:[]),...files.flatMap(f=>['-f',f])];
  const digest=m.images[flavour], ref=repository+'@'+digest;
  const result={type:'image',digest};
  const override=JSON.stringify({services:{akkoord:{image:ref}}});
  const config=()=>json(docker([...base,'config','--format','json']));
  const active=()=>{
    const id=docker([...base,'ps','--all','-q','akkoord']);
    requireTrue(valid(id,/^[a-f0-9]{12,64}$/),'expected one existing service');
    const info=json(docker(['container','inspect','--format',
      '[{{json .Image}},{{json .State.Running}},{{json .Mounts}},{{json .Config.Image}}]',id]));
    requireTrue(Array.isArray(info)&&info[1]===true,'service is not running');
    return {id,image:info[0],mounts:info[2],ref:info[3]};
  };
  const doc=config(), service=doc.services?.akkoord;
  requireTrue(service && !service.entrypoint && !service.command,'unsupported service entrypoint');
  function variant(image) {
    requireTrue(typeof image==='string' && image.startsWith(repository+':'),'unrecognised configured image');
    const tag=image.slice(repository.length+1).split('@')[0];
    requireTrue((tag==='slim'||tag.endsWith('-slim')?'slim':'full')===flavour,'container variant mismatch');
  }
  variant(service.image);
  const old=active();
  if (!old.ref.startsWith(repository+'@sha256:')) variant(old.ref);
  const volumes=service.volumes??[];
  for (const mount of ['/data','/media','/recordings']) {
    const v=volumes.find(v=>v.target===mount), actual=old.mounts.find(x=>x.Destination===mount);
    requireTrue(actual && v && v.source && actual.Type===v.type &&
      (v.type==='volume'?doc.volumes?.[v.source]?.name===actual.Name:v.type==='bind'&&v.source===actual.Source),
      'unexpected service storage');
  }
  // image inspect fails closed for absent local images. No pull or build.
  const image=docker(['image','inspect','--format','{{.Id}}',ref]);
  requireTrue(valid(image,/^sha256:[a-f0-9]{64}$/),'expected local image');
  const binary='/usr/local/bin/akkoord';
  const check=live=>{
    requireTrue(live.image===image,'running image mismatch');
    requireTrue(docker(['exec',live.id,binary,'-version'])===m.tag,'running version mismatch');
    docker(['exec',live.id,binary,'healthcheck']);
  };
  if(old.image===image){check(old);return {...result,state:'current'}}
  if(!apply)return {...result,state:'planned'};
  const probe=['run','--rm','--pull','never','--network','none','--entrypoint',binary];
  requireTrue(docker([...probe,ref,'-version'])===m.tag,'candidate version mismatch');
  docker([...probe,'--volumes-from',old.id+':ro',ref,'-check-migrations','-data','/data/akkoord.db']);
  const grant=await gate();
  switchDeadline(grant);
  requireTrue(active().id===old.id && JSON.stringify(config())===JSON.stringify(doc),'service changed during preparation');
  switchDeadline(grant);
  docker([...base,'-f','-','up','-d','--no-deps','--no-build','--pull','never','--wait','--wait-timeout','90','akkoord'],override);
  const live=active();
  check(live);
  const storage=state=>state.mounts.map(x=>[x.Type,x.Source,x.Destination,x.RW].join('|')).sort().join('\n');
  requireTrue(storage(live)===storage(old),'service storage changed');
  return {...result,state:'installed'};
}

// Each invocation verifies a fresh snapshot of the requested identity, even
// on a retry. The callback must recheck the caller's authority and reservation.
export async function installTarget(ref,target,{apply=false,beforeSwitch}={}) {
  requireTrue(typeof apply==='boolean'&&(!apply||typeof beforeSwitch==='function'),'explicit switch gate required');
  requireTrue(['app','machine','compose'].includes(target?.kind),'unknown deployment target');
  const m=verifyCandidate(ref);
  return target.kind==='compose'?compose(m,target,apply,beforeSwitch):native(ref.dir,m,target,apply,beforeSwitch);
}
