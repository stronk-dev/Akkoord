// Produce local release files only. No registry, hosting or installation access.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, copyFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const git = (...args) => execFileSync('git', args, {encoding:'utf8'}).trim();
const read = file => readFileSync(file, 'utf8');
const digest = file => {
  assert(lstatSync(file).isFile(), 'expected regular file');
  return createHash('sha256').update(readFileSync(file)).digest('hex');
};
const architectures = ['amd64','arm64'];
const roles = ['app','compute','storage'];
const packages = architectures.map(arch => 'akkoord-linux-'+arch+'.tar.gz');
// Format 2 adds admin.json: the release's admin notes (and the earlier
// ones) from internal/version/adminnotes.md, shown with the offer in Beheer.
const assetsOf = format => [...packages,'developers.md','musicians.json',...(format>=2?['admin.json']:[])].sort();
const assets = assetsOf(2);
const checksum = files => Object.entries(files).map(([name,sha]) => sha+'  '+name+'\n').join('');
export const version = tag => {
  assert.match(tag, /^v\d{4}\.\d{2}\.\d{2}(?:\.(?:[2-9]|[1-9]\d+))?$/);
  return tag.slice(1).split('.').map(Number);
};
function source(tag, commit) {
  version(tag);
  assert.match(commit,/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/);
  const ref = 'refs/tags/'+tag;
  assert.equal(git('cat-file','-t',ref),'tag');
  assert.equal(git('rev-parse',ref+'^{}'),commit);
  assert.equal(git('rev-parse','HEAD'),commit);
  assert.equal(git('status','--porcelain'),'','use a clean checkout');
}
function compatibility(input) {
  const {schemaBefore,schemaAfter,minimumUpdater,images,models} = input;
  for (const n of [schemaBefore,schemaAfter,minimumUpdater]) assert(Number.isSafeInteger(n) && n>=0);
  assert(schemaBefore<=schemaAfter);
  assert.deepEqual(Object.keys(images).sort(),['full','slim']);
  for(const hash of Object.values(images))assert.match(hash,/^sha256:[a-f0-9]{64}$/);
  assert(Array.isArray(models));
  for (const model of models) assert.match(model,/^[a-f0-9]{64}$/);
  return {schemaBefore,schemaAfter,minimumUpdater,images,models};
}

export function prepare(dir, tag, commit, settings, build = buildLinux, notesOf = adminNotes) {
  source(tag, commit);
  const meta=compatibility(settings);
  const migrations=readdirSync('internal/db/migrations').filter(x=>/^\d+_.*\.sql$/.test(x));
  assert.equal(Math.max(...migrations.map(x=>parseInt(x,10))),meta.schemaAfter);
  const protocols = Object.fromEntries([...read('internal/version/version.go').matchAll(/const (\w+Protocol) = "([^"]+)"/g)].map(m=>[m[1],m[2]]));
  assert.deepEqual(Object.keys(protocols).sort(),['ComputeProtocol','JobsProtocol','StorageProtocol']);
  protocols.LinkProtocol=Number(read('internal/machine/link.go').match(/\bLinkProtocol\s*=\s*(\d+)/)[1]);
  const notes=read('docs/CHANGELOG.md').split(/^## /m).find(s=>s.startsWith(tag+' '));
  assert(notes?.includes('\n')&&notes.slice(notes.indexOf('\n')).trim(),'missing release notes');
  const news=JSON.parse(read('web/changelog.json'));
  assert(Array.isArray(news));
  // One executable per architecture. Both machine duties use the same binary.
  const manifest={format:2,tag,commit,architectures,roles,restart:['akkoord','akkoord-machine'],
    ...meta,protocols,goSum:digest('go.sum'),files:{}};
  mkdirSync(dir);
  const temp=mkdtempSync(join(tmpdir(),'akkoord-release-'));
  try {
    copyFileSync('deploy/akkoord.service.in',join(temp,'akkoord.service.in'));
    copyFileSync('deploy/machine/akkoord-machine.service.in',join(temp,'akkoord-machine.service.in'));
    copyFileSync('deploy/ROLES.md',join(temp,'ROLES.md'));
    for (const [i,arch] of architectures.entries()) {
      const file=join(temp,'akkoord');
      if(existsSync(file))rmSync(file);
      build(file,arch,tag);
      assert(lstatSync(file).isFile() && lstatSync(file).size>0);
      execFileSync('tar',['-czf',resolve(dir,packages[i]),'-C',temp,'akkoord','akkoord.service.in','akkoord-machine.service.in','ROLES.md']);
    }
    writeFileSync(join(dir,'developers.md'),'## '+notes);
    writeFileSync(join(dir,'musicians.json'),JSON.stringify(news,null,2)+'\n');
    const admin=checkNotes(notesOf(tag),tag);
    assert(admin.notes[0]?.version===tag,'missing admin note for '+tag);
    writeFileSync(join(dir,'admin.json'),JSON.stringify(admin,null,2)+'\n');
    for (const name of assets) manifest.files[name]=digest(join(dir,name));
    source(tag,commit);
    writeFileSync(join(dir,'SHA256SUMS'),checksum(manifest.files));
    writeFileSync(join(dir,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
    return digest(join(dir,'manifest.json'));
  } finally { rmSync(temp,{recursive:true,force:true}) }
}
// The notes as the release's own binary prints them (akkoord -admin-note).
function adminNotes(tag) {
  const out=execFileSync('go',['run','-trimpath','-mod=readonly','-ldflags','-X github.com/stronk-dev/akkoord/internal/version.Version='+tag,'./cmd/akkoord','-admin-note'],{encoding:'utf8'});
  return JSON.parse(out);
}
export function checkNotes(notes,tag) {
  assert.equal(notes.version,tag);
  assert(Array.isArray(notes.notes));
  for(const n of notes.notes){
    version(n.version);
    assert(typeof n.text?.nl==='string'&&n.text.nl.length>0,'admin note without Dutch text');
    for(const [lang,text] of Object.entries(n.text))assert(['nl','en','de','fr'].includes(lang)&&typeof text==='string'&&[...text].length<=600);
  }
  return notes;
}
function buildLinux(file,arch,tag) {
  execFileSync('go',['build','-trimpath','-mod=readonly','-ldflags','-s -w -X github.com/stronk-dev/akkoord/internal/version.Version='+tag,'-o',file,'./cmd/akkoord'],
    {env:{...process.env,CGO_ENABLED:'0',GOOS:'linux',GOARCH:arch},stdio:'inherit'});
}

// An operator can verify an independently pinned bundle on a different
// checkout. Pin and parse the very same bytes. Source provenance checks stay
// mandatory in verify(), used by the publisher before distributing a bundle.
export function verifyBundle(dir, tag, commit, pin) {
  version(tag);
  assert.match(commit,/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/);
  const path=join(dir,'manifest.json');
  assert(lstatSync(path).isFile(), 'expected a regular manifest file');
  const bytes=readFileSync(path);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),pin,'manifest differs from the independently approved digest');
  const m=JSON.parse(bytes.toString('utf8'));
  assert([1,2].includes(m.format));
  const assets=assetsOf(m.format);
  assert.equal(m.tag,tag);
  assert.equal(m.commit,commit);
  assert.deepEqual(m.architectures,architectures);
  assert.deepEqual(m.roles,roles);
  compatibility(m);
  assert.match(m.goSum,/^[a-f0-9]{64}$/);
  assert.deepEqual(m.restart,['akkoord','akkoord-machine']);
  assert.deepEqual(Object.keys(m.protocols).sort(),['ComputeProtocol','JobsProtocol','LinkProtocol','StorageProtocol']);
  for (const [name,value] of Object.entries(m.protocols))
    assert(name==='LinkProtocol' ? Number.isSafeInteger(value)&&value>0 : typeof value==='string'&&value.length>0);
  assert.deepEqual(readdirSync(dir).sort(),[...assets,'manifest.json','SHA256SUMS'].sort());
  assert.deepEqual(Object.keys(m.files).sort(),assets);
  for (const name of assets) assert.equal(digest(join(dir,name)),m.files[name],name);
  if(m.format>=2)checkNotes(JSON.parse(read(join(dir,'admin.json'))),tag);
  assert.equal(digest(join(dir,'SHA256SUMS')),createHash('sha256').update(checksum(m.files)).digest('hex'));
  return m;
}

export function verify(dir, tag, commit, pin) {
  source(tag,commit);
  const m=verifyBundle(dir,tag,commit,pin);
  assert.equal(m.goSum,digest('go.sum'));
  return m;
}

// The publisher supplies verified publication state and the current stable
// tag under its publication lock. A draft or a manual build cannot promote.
export function aliasPlan(manifest, {published,ref,current}) {
  if(!published || ref!=='refs/tags/'+manifest.tag)return null;
  const next=version(manifest.tag), prev=current?version(current):[0];
  const pos=[0,1,2,3].find(i=>(next[i]??1)!==(prev[i]??1));
  if(pos===undefined || (next[pos]??1)<(prev[pos]??1))return null;
  return {latest:manifest.images.full,slim:manifest.images.slim};
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const [mode,dir,tag,commit,arg]=process.argv.slice(2);
  if(mode==='prepare')console.log(prepare(dir,tag,commit,JSON.parse(read(arg))));
  else if(mode==='verify')console.log('Verified',verify(dir,tag,commit,arg).tag,commit);
  else throw Error('Expected prepare or verify');
}
