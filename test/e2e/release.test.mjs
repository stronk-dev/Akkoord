// make release's README image decision (deploy/release.sh --shots-plan) in a
// throwaway repository: refresh only when a gallery input changed since the
// last commit that touched docs/img, and never with RELEASE_SHOTS=0.
import { prepare, verify, aliasPlan } from '../../deploy/package.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../../deploy/release.sh', import.meta.url));

test('release refreshes README images only when their inputs changed', t => {
  const root = mkdtempSync(join(tmpdir(), 'release-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...a) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...a], { cwd: root, encoding: 'utf8' });
  const put = (path, text) => { mkdirSync(join(root, dirname(path)), { recursive: true }); writeFileSync(join(root, path), text); };
  const commit = (path, text) => { put(path, text); git('add', path); git('commit', '-qm', 'change ' + path, '--no-verify'); };
  const plan = (env = {}) => execFileSync('sh', [join(root, 'deploy/release.sh'), '--shots-plan'], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } }).trim();
  git('init', '-q', '-b', 'master');
  mkdirSync(join(root, 'deploy'));
  copyFileSync(script, join(root, 'deploy/release.sh'));
  git('add', 'deploy/release.sh');
  commit('README.md', 'x');
  assert.match(plan(), /^refresh: docs\/img has no earlier commit/);

  commit('docs/img/today-phone-dark.png', 'png');
  assert.match(plan(), /^skip: nothing the gallery shows changed/);
  commit('internal/server/x.go', 'package server');
  commit('docs/CHANGELOG.md', '## Onuitgebracht');
  assert.match(plan(), /^skip:/, 'Go code and docs alone keep the images');

  commit('web/app.html', '<main>');
  assert.match(plan(), /^refresh: 1 gallery input files changed/);
  commit('test/e2e/demo-band.mjs', '//');
  assert.match(plan(), /^refresh: 2 gallery input files changed/);
  assert.equal(plan({ SKIP_SHOTS: '1' }), 'skip: SKIP_SHOTS=1');
  assert.equal(plan({ RELEASE_SHOTS: '0' }), 'skip: RELEASE_SHOTS=0');

  commit('docs/img/today-phone-dark.png', 'png2');
  assert.match(plan(), /^skip:/, 'a refresh resets the reference point');
  commit('testdata/songs/zomerregen.txt', 'Title: Zomerregen');
  assert.match(plan(), /^refresh: 1 /);

  // Go reports failed assertions on stdout. Preserve them even when the
  // nested make writes its own generic error to stderr.
  commit('docs/CHANGELOG.md', '## Onuitgebracht\n\n- Test change\n');
  commit('Makefile', '.PHONY: verify-remote\nverify-remote:\n\t@echo "--- FAIL: TestReleaseExample"\n\t@exit 1\n');
  // No version without a Dutch note for the admins, refused before testing.
  for (const note of [null, '# Admin notes\n\n## Onuitgebracht\n\nen: English only.\n\n## v2026.12.01 (2026-12-01)\n\nnl: Oud.\n']) {
    if (note) commit('internal/version/adminnotes.md', note);
    const head = git('rev-parse', 'HEAD');
    const refused = spawnSync('sh', ['deploy/release.sh'], { cwd: root, encoding: 'utf8' });
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /admin note/);
    assert.doesNotMatch(refused.stdout, /FAIL/, 'refused before the tests');
    assert.equal(git('rev-parse', 'HEAD'), head);
    assert.equal(git('tag', '--list'), '');
  }
  commit('internal/version/adminnotes.md', '# Admin notes\n\n## Onuitgebracht\n\nmarkers: action\nnl: Maak eerst een back-up.\n');
  const before = git('rev-parse', 'HEAD');
  const failed = spawnSync('sh', ['deploy/release.sh'], { cwd: root, encoding: 'utf8', env: { ...process.env, RELEASE_VERIFY: '1' } });
  assert.equal(failed.status, 1);
  assert.match(failed.stdout + failed.stderr, /--- FAIL: TestReleaseExample/);
  assert.equal(git('rev-parse', 'HEAD'), before);
  assert.equal(git('status', '--porcelain'), '');
  assert.equal(git('tag', '--list'), '');

  // The runner stub fails before any image is installed. Without
  // RELEASE_VERIFY no make target runs: a failing one proves it.
  commit('Makefile', '.PHONY: test verify-remote\ntest verify-remote:\n\t@false\n');
  commit('test/e2e/remote.sh', 'test "$1" = gallery || exit 12\nif [ "$FAILURE" = 75 ]; then exit 75; fi\necho "FAIL scene-phone-dark.png: missing event" >&2\nexit 1\n');
  const head = git('rev-parse', 'HEAD');
  for (const status of [75,1]) {
    const run = spawnSync('sh', ['deploy/release.sh'], { cwd: root, encoding: 'utf8',
      env: { ...process.env, RELEASE_VERIFY: '', RELEASE_SHOTS: '1', SKIP_SHOTS: '', FAILURE: String(status) } });
    assert.equal(run.status,status,run.stderr);
    assert.match(run.stderr,status===75?/runner unavailable/:/FAIL scene-phone-dark\.png/);
    assert.match(run.stderr,/SKIP_SHOTS=1/);
    assert.equal(git('rev-parse','HEAD'),head);
    assert.equal(git('status','--porcelain'),'');
    assert.equal(git('tag','--list'),'');
  }
});

// Only local filesystem remotes. Each maintainer has their own identity
// and clone. The remote ref update serializes publication, even after a retry.
test('reviewed release keeps one immutable tag when two maintainers race', async t => {
  const root=mkdtempSync(join(tmpdir(),'release-race-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const env={...process.env,GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_NOSYSTEM:'1',GIT_ALLOW_PROTOCOL:'file',
    SKIP_SHOTS:'1',RELEASE_VERIFY:'',GIT_DEFAULT_HASH:'sha256'};
  const git=(cwd,...args)=>execFileSync('git',args,{cwd,env,encoding:'utf8'}).trim();
  const remote=join(root,'upstream.git');
  git(root,'init','--bare','-q','-b','master',remote);
  const clone=name=>{
    const dir=join(root,name);
    git(root,'clone','-q',remote,dir);
    git(dir,'config','user.name',name);
    git(dir,'config','user.email',name+'@example.invalid');
    return dir;
  };
  const a=clone('Robin');
  mkdirSync(join(a,'docs'));mkdirSync(join(a,'deploy'));
  copyFileSync(script,join(a,'deploy/release.sh'));
  // make test always fails: a release runs no suite on this machine; only
  // RELEASE_VERIFY=1 runs the (remote) verify-remote target first.
  writeFileSync(join(a,'Makefile'),'.PHONY: test verify-remote\ntest:\n\t@false\nverify-remote:\n\t@test "$$BROKEN" != 1\n');
  writeFileSync(join(a,'docs/CHANGELOG.md'),'## Onuitgebracht\n\n- A rehearsal view\n');
  mkdirSync(join(a,'internal/version'),{recursive:true});
  writeFileSync(join(a,'internal/version/adminnotes.md'),'# Admin notes\n\n## Onuitgebracht\n\nnl: Niets te doen.\n');
  for (const [file,body] of Object.entries({
    'internal/db/migrations/0003_room.sql':'SELECT 1;',
    'internal/version/version.go':'const ComputeProtocol = "v1"\nconst StorageProtocol = "v2"\nconst JobsProtocol = "v3"',
    'internal/machine/link.go':'const LinkProtocol = 1',
    'web/changelog.json':'[{"id":"demo","title":"Samen oefenen"}]',
    'deploy/akkoord.service.in':'app','deploy/machine/akkoord-machine.service.in':'machine',
    'deploy/ROLES.md':'app, compute, storage','go.sum':'dependency lock'
  })){
    mkdirSync(dirname(join(a,file)),{recursive:true});writeFileSync(join(a,file),body);git(a,'add',file);
  }
  git(a,'add','Makefile','deploy/release.sh','docs/CHANGELOG.md','internal/version/adminnotes.md');
  git(a,'commit','-qsm','A rehearsal view');
  git(a,'push','-q','origin','master');
  const start=git(a,'rev-parse','HEAD');
  const run=(cwd,mode,extra={})=>spawnSync('sh',['deploy/release.sh',mode],{cwd,encoding:'utf8',env:{...env,...extra}});
  git(a,'switch','-qc','review');
  const staged=run(a,'--prepare');
  assert.equal(staged.status,0,staged.stderr);
  assert.equal(git(a,'tag','--list'),'');
  assert.equal(git(a,'rev-parse','HEAD'),start);
  git(a,'commit','-qsm','Review the release notes');
  git(a,'switch','-q','master');
  git(a,'merge','-q','--ff-only','review');
  git(a,'push','-q','origin','master');
  const b=clone('Lou');
  const sha=git(a,'rev-parse','HEAD');
  const review=(cwd,extra)=>run(cwd,'--reviewed',{REVIEWED_SHA:sha,...extra});
  assert.notEqual(review(a,{REVIEWED_SHA:start}).status,0);
  assert.notEqual(review(a,{BROKEN:'1',RELEASE_VERIFY:'1'}).status,0);
  assert.equal(git(a,'tag','--list'),'');
  for(const dir of [a,b]){
    const result=review(dir);
    assert.equal(result.status,0,result.stderr);
  }
  const tag=git(a,'tag','--list');
  assert.match(tag,/^v\d{4}\.\d\d\.\d\d$/);
  // The release commit dated the admin note under the tag, ready for the next one.
  assert.match(readFileSync(join(a,'internal/version/adminnotes.md'),'utf8'),new RegExp('## Onuitgebracht\\n\\n## '+tag.replaceAll('.','\\.')+' \\(\\d{4}-\\d\\d-\\d\\d\\)\\n\\nnl: Niets te doen\\.'));
  assert.equal(git(b,'tag','--list'),tag);
  const push=cwd=>new Promise(resolve=>execFile('git',['push','origin','refs/tags/'+tag],{cwd,env},err=>resolve(!err)));
  const results=await Promise.all([push(a),push(b)]);
  assert.equal(results.filter(Boolean).length,1);
  assert.equal(git(remote,'tag','--list'),tag);
  assert.equal(git(remote,'rev-parse',tag+'^{}'),sha);
  const published=git(remote,'rev-parse',tag);
  for(const dir of [a,b]){
    const retry=review(dir);
    assert.equal(retry.status,0,retry.stderr);
    assert.match(retry.stdout,/already has/);
  }
  assert.equal(git(remote,'rev-parse',tag),published);

  // Verify a fresh clone of the winning annotated tag, including all roles.
  const reader=clone('Reader'), cwd=process.cwd();
  try {
    process.chdir(reader);
    const dir=join(root,'draft');
    const config={schemaBefore:2,schemaAfter:3,minimumUpdater:1,models:[],
      images:{full:'sha256:'+'1'.repeat(64),slim:'sha256:'+'2'.repeat(64)}};
    const built=[];
    const note={version:tag,notes:[{version:tag,action:true,text:{nl:'Lees dit voor je bijwerkt.'}}]};
    const pin=prepare(dir,tag,sha,config,(path,arch,v)=>{
      built.push(arch);writeFileSync(path,v+' '+arch,{mode:0o755});
    },v=>({...note,version:v}));
    assert.deepEqual(built,['amd64','arm64']);
    const manifest=verify(dir,tag,sha,pin);
    assert.equal(manifest.format,2);
    assert.deepEqual(JSON.parse(readFileSync(join(dir,'admin.json'),'utf8')),note,'the bundle carries the admin notes for the offer in Beheer');
    assert.throws(()=>prepare(join(root,'no-note'),tag,sha,config,path=>writeFileSync(path,'x',{mode:0o755}),()=>({version:tag,notes:[]})),/admin note/);
    for(const arch of built){
      const path=join(dir,'akkoord-linux-'+arch+'.tar.gz');
      assert.equal(execFileSync('tar',['-xOzf',path,'akkoord'],{encoding:'utf8'}),tag+' '+arch);
      assert.match(execFileSync('tar',['-tzf',path],{encoding:'utf8'}),/akkoord-machine.service.in/);
    }
    const published={published:true,ref:'refs/tags/'+tag,current:null};
    assert.deepEqual(aliasPlan(manifest,published),{latest:config.images.full,slim:config.images.slim});
    for(const options of [{published:false},{ref:'refs/heads/master'},{current:tag},{current:tag+'.2'}])
      assert.equal(aliasPlan(manifest,{...published,...options}),null);
    const newer={...manifest,tag:tag+'.10'};
    assert(aliasPlan(newer,{...published,ref:'refs/tags/'+newer.tag,current:tag+'.9'}));
    assert.throws(()=>verify(dir,tag,sha,'wrong'));
    assert.throws(()=>verify(dir,tag,start,pin));
    assert.throws(()=>prepare(dir,tag,sha,config));
    writeFileSync(join(dir,'developers.md'),'changed');
    assert.throws(()=>verify(dir,tag,sha,pin),/developers.md/);
    rmSync(join(dir,'akkoord-linux-arm64.tar.gz'));
    assert.throws(()=>verify(dir,tag,sha,pin),/arm64/);
  } finally { process.chdir(cwd) }
});
