import { t as uiText, uiTable } from './i18n.ts';
// Beheer → Bewaken → Status en back-ups, the Back-up card (backup.go,
// backupfolder.go, backupdest.go). Backups are a policy (E86): the admin
// picks any mix of targets, a folder on this server, the server's S3
// bucket and every machine with the duty Back-ups, and each keeps the same
// scope (database, keys, recordings and media) sealed under backup.key.
// Without any, a short form to pick a folder (the one-box way), with S3
// and a machine as the other ways. With two or more, one strip says how
// many copies are in order and names the one that is not; then a part per
// target with its own state, Hersteltest and way back, and "Nog een kopie
// maken" to add another. Every state is drawn: none, the first copy
// running with its progress, in order, too old, not reachable (the disk
// not mounted, the bucket or the machine not answering: red at once, the
// copy stays chosen), full, a damaged file, a missing or wrong original
// named by Hersteltest's check-recordings.
import { esc, modal, toast, type ApiRes } from './core.ts';
import { icon } from './icons.ts';
import { recoveryPart, sheetHtml, fileText, type RecoveryStatus, type Sheet } from './recoverysheet.ts';

export interface BackupSnap { key:string; at:number; bytes:number; db_bytes:number; schema:number }
export interface RecFinding { name:string; issue:string; band?:string }
export interface RestoreCheck {
  at:number; key:string; ok:boolean; files:number; bytes:number; bad?:string[]; error?:string; schema?:number;
  recordings?:{ originals:number; verified:number; no_digest:number; derived:number; bad?:RecFinding[]; more?:number; derived_bad?:number };
}
/** One chosen target: the folder on this server, the S3 bucket or a machine. */
export interface TargetStatus {
  kind:'folder'|'s3'|'machine'; dest:string; name?:string; where?:string; path?:string; since:number;
  same_disk:boolean; ready:boolean; connected:boolean; error?:string; running:boolean; checking:boolean;
  progress?:{ done:number; total:number; bytes:number; total_bytes:number };
  attempt:number; last:BackupSnap|null; good:number; stale:boolean; count:number; files:number; file_bytes:number; stored:number; free:number;
  classes:string[];
  check?:RestoreCheck;
}
export interface BackupStatus {
  policy:{ interval_min:number; keep:number; daily:number; weekly:number; budget_mib:number };
  stale_after:number; key_id?:string; classes?:string[];
  folder?:TargetStatus; s3?:TargetStatus; machines:TargetStatus[];
  copies:number; fresh:number; s3_can?:boolean; s3_where?:string;
  machines_on?:boolean;
  recovery:RecoveryStatus; own?:boolean;
  restored?:{ at:number; snapshot:string; taken:number };
  left_behind?:{ to:string; from:string; from_name:string; at:number; snapshots:number[]; files:number };
}

type Adm=<T = any>(method:string, path:string, body?:unknown)=>Promise<ApiRes<T>>;
type Fmt={ size:(n:number)=>string; day:(t?:number)=>string; ago:(s:number)=>string };

const reasons:Record<string,string>=uiTable(() => ({
  no_machine:uiText('uiBeheer.geenMachineHeeftDeTaak'), offline:uiText('uiBeheer.deMachineIsNietVerbonden'),
  busy:uiText('uiBeheer.erLooptAlEenBack'), no_file:uiText('uiBeheer.deDatabaseStaatNietIn'), failed:uiText('uiBeheer.misluktZieHetServerlogboek'),
  corrupt:uiText('uiBeheer.deBackUpIsBeschadigd'), key:uiText('adminMsg.key'),
  newer:uiText('uiBeheer.dezeBackUpKomtVan'), missing:uiText('uiBeheer.dezeBackUpBestaatNiet'),
  folder_missing:uiText('bfolder.why_folder_missing'), not_mounted:uiText('bfolder.why_not_mounted'), other_key:uiText('bfolder.why_other_key'),
  full:uiText('bfolder.why_full'), corrupt_files:uiText('bfolder.why_corrupt_files'), no_folder:uiText('bfolder.why_no_folder'),
  not_absolute:uiText('bfolder.why_not_absolute'), not_dir:uiText('bfolder.why_not_dir'), inside_data:uiText('bfolder.why_inside_data'),
  not_writable:uiText('bfolder.why_not_writable'), restored:uiText('brestored.why'), recordings_bad:uiText('bcheck.why_recordings_bad'), work_full:uiText('bcheck.why_work_full'), originals_away:uiText('bcheck.why_originals_away'),
  s3_down:uiText('bs3.why_down'), s3_access:uiText('bs3.why_access'), s3_missing:uiText('bs3.why_missing'), s3_other:uiText('bs3.why_otherBucket'), no_s3:uiText('bs3.why_missing'),
  no_target:uiText('bpolicy.why_none'),
}));
const issues:Record<string,string>=uiTable(() => ({
  missing:uiText('bcheck.issue_missing'), size_mismatch:uiText('bcheck.issue_size'), digest_mismatch:uiText('bcheck.issue_digest'), unavailable:uiText('bcheck.issue_unavailable'),
}));
const reason=(e?:string)=>e?reasons[e]||reasons.failed:'';
// The target cannot be written now: the disk is away, another server's or
// full; the bucket or the machine does not answer. Red at once.
const unreachable=(e?:string)=>['folder_missing','not_mounted','other_key','full','offline','s3_down','s3_access','s3_missing','s3_other'].includes(e||'');

const strip=(state:'ok'|'warn'|'none', word:string, last:string, attr:string)=>
  `<div class="admstrip" data-state="${state}" ${attr}><span class="admstripword">${state==='ok'?icon('check'):icon('warn')} ${word}</span><span class="admstriplast">${last}</span></div>`;

/** A target's short name: the folder, S3 or the machine. */
const targetName=(t:TargetStatus)=>t.kind==='folder'?uiText('bpolicy.folderName'):t.kind==='s3'?uiText('bs3.name'):t.name||uiText('adminMsg.machine');
/** A target that needs the admin: too old, not reachable, failed, or its Hersteltest failed. */
const targetBad=(t:TargetStatus)=>t.stale||!!t.error&&t.error!=='busy'||t.check?.ok===false;
const allTargets=(b:BackupStatus)=>[...(b.folder?[b.folder]:[]),...(b.s3?[b.s3]:[]),...(b.machines||[])];

let poll=0;

/** Draw the card body into box and wire its buttons. */
export async function drawBackup(box:HTMLElement, adm:Adm, h:Fmt) {
  const r=await adm<BackupStatus>('GET','/api/admin/backups');
  if(!r.ok){ box.innerHTML=`<p class="small">${uiText('firstday.load')}</p>`; return }
  render(box,r.j,adm,h);
  // Basis and Overzicht lead straight to the recovery sheet.
  if(new URLSearchParams(location.search).get('row')==='recovery'){
    const part=box.querySelector<HTMLElement>('[data-recovery]');
    part?.scrollIntoView({block:'center'});
    part?.querySelector<HTMLElement>('[data-recovery-print]')?.focus({preventScroll:true});
  }
}

function render(box:HTMLElement, b:BackupStatus, adm:Adm, h:Fmt) {
  const card=box.closest<HTMLElement>('#admBackup');
  const all=allTargets(b);
  const many=all.length>1;
  card?.classList.toggle('on',all.some(targetBad)||!all.length);
  card?.setAttribute('data-stale',String(all.some(t=>t.stale)));
  card?.setAttribute('data-configured',String(all.length>0));
  card?.setAttribute('data-copies',String(all.length));
  // The recovery sheet, once any backup is set up (or its sheet was kept).
  const rec=all.length||b.own||b.recovery?.confirmed_at?recoveryPart(b.recovery):'';
  card?.classList.toggle('on',card.classList.contains('on')||!!rec&&!b.recovery.confirmed_at);
  // After a restore into place the old host may still write to the same
  // folder, bucket or machine: nothing is backed up until an admin confirms.
  const paused=b.restored?`<div data-restored-pause><div class="admworkerhint warn" role="alert"><p><strong>${uiText('brestored.title')}</strong></p><p class="small">${uiText('brestored.lead').replace('{when}',h.day(b.restored.taken))}</p><p class="small">${uiText('brestored.how')}</p></div><p><button type="button" class="primary" data-restored-confirm>${uiText('brestored.confirm')}</button></p></div>`:'';
  card?.classList.toggle('on',card.classList.contains('on')||!!paused);
  const parts=all.length
    ?copiesPart(b,all)
      +(b.folder?`<div data-folder-backup>${folderPart(b.folder,b,h,many)}</div>`:'')
      +(b.s3?`<div data-s3-part>${s3Part(b.s3,b,h,many)}</div>`:'')
      +(b.machines||[]).map(m=>`<div data-machine-part="${esc(m.dest)}">${machinePart(m,b,h,many)}</div>`).join('')
      +addPart(b)
    :`<div data-folder-backup>${pickPart(b)}</div>`;
  box.innerHTML=paused+parts+rec;
  wireFolder(box,b,adm,h);
  wireS3(box,b,adm,h);
  wireMachines(box,adm,h);
  const confirm=box.querySelector<HTMLButtonElement>('[data-restored-confirm]');
  if(confirm)confirm.onclick=async()=>{
    confirm.style.pointerEvents='none'; confirm.textContent=uiText('uiBeheer.bezig');
    const res=await adm<BackupStatus>('POST','/api/admin/backups/restored',{});
    toast(res.ok?uiText('brestored.done'):uiText('uiLiedjes.mislukt'),4000,res.ok?'nod':'shake');
    if(res.ok)render(box,res.j,adm,h); else await drawBackup(box,adm,h);
  };
  wireRecovery(box,adm,async status=>{ if(status)render(box,status,adm,h); else await drawBackup(box,adm,h) });
  // While a copy or a check runs, follow it. Otherwise look again every
  // 15 s, so a copy that stops answering turns the card red on an open page
  // (rule 7); redrawn only when a target's state changed and nobody is
  // typing or choosing inside the card.
  clearTimeout(poll);
  if(all.some(t=>t.running||t.checking)){ poll=window.setTimeout(async()=>{ if(box.isConnected)await drawBackup(box,adm,h) },1500); return }
  const seen=targetsSig(all);
  const idle=async()=>{
    if(!box.isConnected)return;
    const typing=document.activeElement?.matches('input,select,textarea')&&box.contains(document.activeElement);
    const busy=typing||!!box.querySelector('[data-backup-add][open]')||!!document.querySelector('dialog[open]');
    if(document.visibilityState==='visible'&&!busy){
      const r=await adm<BackupStatus>('GET','/api/admin/backups');
      if(!box.isConnected)return;
      if(r.ok){
        const now=allTargets(r.j);
        if(targetsSig(now)!==seen||now.some(t=>t.running||t.checking)){ render(box,r.j,adm,h); return }
      }
    }
    poll=window.setTimeout(idle,15000);
  };
  poll=window.setTimeout(idle,15000);
}

// targetsSig: what the card shows of each target's state.
function targetsSig(all:TargetStatus[]):string {
  return JSON.stringify(all.map(t=>[t.dest,t.error||'',!!t.stale,!!t.ready,t.good||0,t.count||0]));
}

// ---------- the copies: one line over every target ----------

function copiesPart(b:BackupStatus, all:TargetStatus[]):string {
  if(all.length<2)return '';
  const names=all.map(targetName);
  const bad=all.filter(targetBad);
  if(b.restored)return strip('warn',uiText('brestored.strip'),uiText('bpolicy.copies',{n:all.length,list:esc(names.join(', '))}),'data-backup-copies');
  if(!bad.length)return strip('ok',uiText('ov.accOk'),uiText('bpolicy.copies',{n:all.length,list:esc(names.join(', '))}),'data-backup-copies');
  // Name each copy that is not in order and why, in a few words.
  const why=bad.map(t=>`${esc(targetName(t))}: ${unreachable(t.error)?uiText('bpolicy.unreachable').toLowerCase():t.running?uiText('uiBeheer.backUpLoopt').toLowerCase():!t.good?uiText('uiBeheer.nogGeenBackUp').toLowerCase():t.error?uiText('uiLiedjes.mislukt').toLowerCase():t.stale?uiText('uiBeheer.teOud').toLowerCase():uiText('uiBeheer.hersteltest').toLowerCase()+' '+uiText('uiLiedjes.mislukt').toLowerCase()}`);
  return strip('warn',uiText('bpolicy.attention'),`${uiText('bpolicy.fresh',{fresh:all.length-bad.length,n:all.length})} · ${why.join(' · ')}`,'data-backup-copies');
}

// ---------- add another copy ----------

function addPart(b:BackupStatus):string {
  const items:string[]=[];
  if(!b.folder)items.push(`<div data-add-folder><h4>${uiText('bpolicy.folderTitle')}</h4><div data-folder-backup>${pickPart(b,true)}</div></div>`);
  if(!b.s3)items.push(s3AddPart(b));
  if(b.machines_on)items.push(`<div data-add-machine><h4>${uiText('bpolicy.machineTitle')}</h4><p class="small">${uiText('bpolicy.addMachine',{duty:`<b>${uiText('uiBeheer.backUpsDuty')}</b>`})} <a href="/beheer?tab=machines">${uiText('bfolder.toMachines')}</a></p></div>`);
  if(!items.length)return '';
  return `<details data-backup-add><summary>${uiText('bpolicy.add')}</summary><p class="small">${uiText('bpolicy.addLead')}</p>${items.join('')}</details>`;
}

function s3AddPart(b:BackupStatus):string {
  if(!b.s3_can)return `<div data-add-s3><h4>${uiText('bs3.name')}</h4><p class="small" data-s3-how>${uiText('bs3.how')}</p></div>`;
  return `<div data-add-s3><h4>${uiText('bs3.name')}</h4><p class="small">${uiText('bs3.addLead')} <code class="admpath">${esc(b.s3_where||'')}</code></p>
    <p><button type="button" data-s3-use>${uiText('bs3.use')}</button></p><p class="small" data-s3-error role="alert" hidden></p></div>`;
}

// ---------- no backup yet: pick a folder (the one-box way) ----------

function pickPart(b:BackupStatus, again=false):string {
  return `${again?'':strip('none',uiText('uiBeheer.nietIngesteld'),uiText('uiBeheer.nogGeenBackUpBekend'),'data-folder-strip')}
    ${again?'':`<p class="small">${uiText('bfolder.intro',{minutes:b.policy.interval_min})}</p>`}
    <form class="admrow" data-folder-form novalidate>
      <label class="grow field"><span class="small">${uiText('bfolder.path')}</span>
        <input name="path" required autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="/mnt/backup" aria-describedby="bfolderHint${again?'2':''}"></label>
      <button class="primary" data-folder-use>${uiText('bfolder.use')}</button>
    </form>
    <p class="small" id="bfolderHint${again?'2':''}">${uiText('bfolder.pathHint')}</p>
    <p class="small" data-folder-error role="alert" hidden></p>
    ${again?'':`${b.machines_on?`<p class="small" data-folder-or-machine>${uiText('bfolder.orMachine',{duty:`<b>${uiText('uiBeheer.backUpsDuty')}</b>`})} <a href="/beheer?tab=machines">${uiText('bfolder.toMachines')}</a></p>`:''}
    ${b.s3_can?`<div data-add-s3><p class="small">${uiText('bs3.orS3')} <code class="admpath">${esc(b.s3_where||'')}</code></p><p><button type="button" data-s3-use>${uiText('bs3.use')}</button></p><p class="small" data-s3-error role="alert" hidden></p></div>`:''}
    <p class="small">${uiText('bfolder.orStamp')}</p>`}`;
}

// ---------- shared by every target ----------

// What a backup holds: the same scope wherever it goes.
const whatLine=(classes:string[]=[])=>classes.length===2?uiText('bfolder.whatAll'):classes.includes('recordings')?uiText('bfolder.whatRec'):classes.includes('media')?uiText('bfolder.whatMedia'):uiText('bfolder.whatDb');

const progressPart=(pr:{done:number;total:number;bytes:number;total_bytes:number}|undefined, h:Fmt, attr:string)=>{
  if(!pr)return '';
  const pct=pr.total_bytes?Math.round(pr.bytes/pr.total_bytes*100):0;
  return `<div class="admmeter" ${attr}><p class="small">${pr.total?uiText('bfolder.progress',{done:pr.done,total:pr.total,bytes:h.size(pr.bytes),all:h.size(pr.total_bytes)}):uiText('bfolder.progressStart')}</p>
      <div class="admbar" role="progressbar" aria-label="${esc(uiText('uiBeheer.backUpLoopt'))}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><i class="mine" style="width:${pct}%"></i></div></div>`;
};

// Hersteltest: the restore, every file, and check-recordings on what came
// back, naming each missing or wrong original with its band.
function checkLine(c:RestoreCheck|undefined, checking:boolean, h:Fmt):string {
  if(checking)return uiText('bfolder.checking');
  if(!c)return uiText('uiBeheer.nogNietGedaan');
  const r=c.recordings;
  const recs=!r?'':r.bad?.length
    ?`<br><span class="small" data-check-recordings="bad">${icon('warn')} ${uiText('bcheck.recBad',{list:esc(r.bad.map(x=>`${x.band?x.band+' · ':''}${x.name} (${issues[x.issue]||x.issue})`).join(', ')+(r.more?' '+uiText('bcheck.recMore',{n:r.more}):''))})}</span>`
    :`<br><span class="small" data-check-recordings="ok">${r.originals?uiText('bcheck.recOk',{n:r.originals}):uiText('bcheck.recNone')}${r.no_digest?' '+uiText('bcheck.recSizeOnly',{n:r.no_digest}):''}</span>`;
  const derived=r?.derived_bad?`<br><span class="small" data-check-derived>${uiText('bcheck.recDerived',{n:r.derived_bad})}</span>`:'';
  if(c.ok)return `${uiText('bfolder.checkOk',{date:h.day(c.at),files:c.files,size:h.size(c.bytes)})}${recs}${derived}`;
  return `${icon('warn')} ${uiText('uiLiedjes.mislukt')} ${h.day(c.at)}: ${esc(reason(c.error))}${c.bad?.length?`<br><span class="small" data-folder-bad>${uiText('bfolder.bad',{names:esc(c.bad.join(', '))})}</span>`:''}${recs}${derived}`;
}

// Terugzetten (OPR-1): the server is gone and a new one starts. The real
// restore goes into the new server's own place: first the browser page
// /herstel, then the command line with -in-place and its Docker form; the
// drill's -to comes last. The key is the recovery code on the sheet, never
// backup.key, which was lost with the old host. dir: the backup folder as
// this server sees it ('' for a copy fetched from S3 or a machine).
function restorePart(dir:string, attr:string, lead:string):string {
  const folder=dir?esc(dir):`&lt;${esc(uiText('recsheet.argFolder'))}&gt;`;
  const docker=dir?folder:'/backup';
  return `<dt class="small">${uiText('bfolder.back')}</dt><dd class="small" ${attr}>${lead}
      <br><span data-restore-way="herstel">${uiText('brestore.browser',{url:`<code>${esc(location.origin)}/herstel</code>`})}</span>
      <br><span data-restore-way="cli">${uiText('brestore.cli')}</span><br><code class="admpath">akkoord admin backup restore -dir ${folder} -code … -in-place -data &lt;${esc(uiText('recsheet.argDb'))}&gt;</code>
      <br><span data-restore-way="docker">${uiText('brestore.docker')}</span><br><code class="admpath">docker compose run --rm --entrypoint akkoord akkoord admin backup restore -dir ${docker} -code … -in-place -data /data/akkoord.db -recordings /recordings -media /media</code>
      <br><span data-restore-way="drill">${uiText('brestore.drill')}</span></dd>`;
}

// The status strip of a target: one word for the state, then the last good run.
function targetStrip(t:TargetStatus, b:BackupStatus, h:Fmt, attr:string, last:string):string {
  const [state,word]:['ok'|'warn',string]=b.restored?['warn',uiText('brestored.strip')]
    :t.running?['ok',uiText('uiBeheer.backUpLoopt')]
    :t.kind==='machine'&&t.error==='offline'?['warn',uiText('uiBeheer.nietVerbonden')]
    :unreachable(t.error)?['warn',t.kind==='folder'?uiText('bfolder.unreachable'):uiText('bpolicy.unreachable')]
    :t.error&&t.error!=='busy'?['warn',uiText('uiLiedjes.mislukt')]
    :!t.good?['warn',uiText('uiBeheer.nogGeenBackUp')]
    :t.stale?['warn',uiText('uiBeheer.teOud')]
    // A backup that did not pass its Hersteltest is no good copy (OPR-2).
    :t.check?.ok===false?['warn',uiText('bcheck.stripFailed')]:['ok',uiText('ov.accOk')];
  const now=Math.floor(Date.now()/1000);
  const when=t.good?`${last} <b>${uiText('adminMsg.elapsed',{time:h.ago(Math.max(now-t.good,0))})}</b> · ${h.day(t.good)}${t.kind==='machine'&&t.last?' · '+h.size(t.last.bytes):''}`:uiText('uiBeheer.nogGeenGeslaagdeBackUp');
  return strip(state,word,when,attr);
}

// ---------- the folder ----------

function folderPart(f:TargetStatus, b:BackupStatus, h:Fmt, many=false):string {
  const p=b.policy;
  const progress=f.running?progressPart(f.progress,h,'data-folder-progress'):'';
  const why=f.error&&!f.running&&f.error!=='busy'?`<p class="small" data-folder-why>${icon('warn')} ${esc(reason(f.error))}</p>`:'';
  const what=whatLine(f.classes);
  const check=checkLine(f.check,f.checking,h);
  const busy=f.running||f.checking;
  return `${many?`<h4>${uiText('bpolicy.folderTitle')}</h4>`:''}${targetStrip(f,b,h,'data-folder-strip',uiText('bfolder.lastGood'))}${progress}${why}
    <dl>
      <dt class="small">${uiText('bfolder.where')}</dt><dd data-folder-path><code class="admpath">${esc(f.path||'')}</code>${f.same_disk?`<br><span class="small" data-folder-same-disk>${icon('warn')} ${uiText('bfolder.sameDisk')}</span>`:''}</dd>
      <dt class="small">${uiText('uiAgenda.wat')}</dt><dd data-folder-what>${what}${f.files?`<br><span class="small">${uiText('bfolder.files',{n:f.files,size:h.size(f.file_bytes)})}</span>`:''}</dd>
      <dt class="small">${uiText('uiBeheer.hoeVaak')}</dt><dd>${uiText('uiBeheer.elke')} ${p.interval_min} ${uiText('uiBeheer.minutenJeVerliestHoogstensZo')}<br><span class="small">${uiText('bfolder.incremental')}</span></dd>
      <dt class="small">${uiText('bfolder.space')}</dt><dd data-folder-space>${uiText('bfolder.spaceLine',{stored:h.size(f.stored),free:f.free?h.size(f.free):'?'})}<br><span class="small">${uiText('bfolder.snaps',{n:f.count})} · ${uiText('adminMsg.keep',{n:p.keep,day:p.daily,week:p.weekly})}</span></dd>
      <dt class="small">${uiText('uiBeheer.hersteltest')}</dt><dd data-folder-check>${check}<br><span class="small">${uiText('bfolder.checkWeekly')}</span></dd>
      ${b.key_id?`<dt class="small">${uiText('live.key')}</dt><dd><code>${esc(b.key_id)}</code><br><span class="small">${uiText('bfolder.keyNote')}</span></dd>`:''}
      ${restorePart(f.path||'','data-folder-restore',uiText('bfolder.backLine'))}
    </dl>
    <div class="admrow">${busy?`<p class="small" data-folder-wait>${f.checking?uiText('bfolder.checking'):uiText('uiBeheer.erLooptAlEenBack2')}</p>`
      :`${f.ready?`<button type="button" class="primary" data-folder-run>${uiText('uiBeheer.nuBackUpMaken')}</button>`:''}
      ${f.ready&&f.count?`<button type="button" data-folder-check-run>${uiText('uiBeheer.hersteltest')}</button>`:''}
      <button type="button" data-folder-change>${uiText('bfolder.change')}</button>
      <button type="button" data-folder-stop>${uiText('bfolder.stop')}</button>`}</div>
    <div data-folder-repick hidden></div>`;
}

function wireFolder(box:HTMLElement, b:BackupStatus, adm:Adm, h:Fmt) {
  const part=box.querySelector<HTMLElement>('[data-folder-backup]');
  if(!part)return;
  const wirePick=(scope:HTMLElement)=>{
    const form=scope.querySelector<HTMLFormElement>('[data-folder-form]');
    if(!form)return;
    const input=form.querySelector<HTMLInputElement>('[name=path]')!, err=scope.querySelector<HTMLElement>('[data-folder-error]')!;
    const btn=form.querySelector<HTMLButtonElement>('[data-folder-use]')!;
    form.onsubmit=async e=>{
      e.preventDefault();
      const path=input.value.trim();
      if(!path){ err.hidden=false; err.textContent=uiText('bfolder.why_not_absolute'); input.focus(); return }
      btn.style.pointerEvents='none'; btn.textContent=uiText('uiBeheer.bezig');
      const res=await adm<any>('PUT','/api/admin/backups/folder',{path});
      if(!res.ok){
        btn.style.pointerEvents=''; btn.textContent=uiText('bfolder.use');
        err.hidden=false; err.textContent=reason(res.j?.reason); input.setAttribute('aria-invalid','true'); input.focus();
        return;
      }
      toast(uiText('bfolder.chosen'),4000,'nod');
      render(box,res.j,adm,h);
    };
  };
  wirePick(part);
  const run=part.querySelector<HTMLButtonElement>('[data-folder-run]'), check=part.querySelector<HTMLButtonElement>('[data-folder-check-run]');
  if(run)run.onclick=()=>act(box,adm,h,run,'/api/admin/backups/folder/run',{},uiText('bfolder.started'));
  if(check)check.onclick=()=>act(box,adm,h,check,'/api/admin/backups/folder/check',{},uiText('bfolder.checkStarted'));
  const change=part.querySelector<HTMLButtonElement>('[data-folder-change]');
  if(change)change.onclick=()=>{
    const slot=part.querySelector<HTMLElement>('[data-folder-repick]')!;
    slot.hidden=false; slot.innerHTML=pickPart(b,true); change.hidden=true;
    wirePick(slot);
    slot.querySelector<HTMLInputElement>('[name=path]')?.focus();
  };
  const stop=part.querySelector<HTMLButtonElement>('[data-folder-stop]');
  if(stop)stop.onclick=async()=>{
    if(!await modal({title:uiText('bfolder.stopTitle'),note:esc(uiText('bfolder.stopNote',{path:b.folder?.path||''})),ok:uiText('bfolder.stop')})||!box.isConnected)return;
    const res=await adm<BackupStatus>('DELETE','/api/admin/backups/folder');
    toast(res.ok?uiText('bfolder.stopped'):reason((res.j as any)?.reason),4000,res.ok?'nod':'shake');
    if(res.ok)render(box,res.j,adm,h);
  };
}

// A run or a check on one target, in the background: a toast, then the card follows it.
async function act(box:HTMLElement, adm:Adm, h:Fmt, btn:HTMLButtonElement, path:string, body:unknown, msg:string) {
  const scope=btn.closest<HTMLElement>('.admrow');
  for(const x of scope?.querySelectorAll<HTMLButtonElement>('button')||[])if(x!==btn)x.hidden=true;
  btn.style.pointerEvents='none'; btn.textContent=uiText('uiBeheer.bezig');
  const res=await adm<any>('POST',path,body);
  const j=res.j||{};
  toast(res.ok?msg:reason(j.reason)||uiText('uiLiedjes.mislukt'),5000,res.ok?'nod':'shake');
  if(j.status)render(box,j.status,adm,h); else await drawBackup(box,adm,h);
}

// ---------- the S3 bucket ----------

function s3Part(t:TargetStatus, b:BackupStatus, h:Fmt, many=false):string {
  const p=b.policy;
  const busy=t.running||t.checking;
  const progress=t.running?progressPart(t.progress,h,'data-s3-progress'):'';
  const why=t.error&&!t.running&&t.error!=='busy'?`<p class="small" data-s3-why>${icon('warn')} ${esc(reason(t.error))}</p>`:'';
  return `${many?`<h4>${uiText('bs3.name')}</h4>`:''}${targetStrip(t,b,h,'data-s3-strip',uiText('bfolder.lastGood'))}${progress}${why}
    <dl>
      <dt class="small">${uiText('bs3.where')}</dt><dd data-s3-where><code class="admpath">${esc(t.where||'')}</code><br><span class="small">${uiText('bs3.whereNote')}</span></dd>
      <dt class="small">${uiText('uiAgenda.wat')}</dt><dd data-s3-what>${whatLine(t.classes)}${t.files?`<br><span class="small">${uiText('bfolder.files',{n:t.files,size:h.size(t.file_bytes)})}</span>`:''}<br><span class="small">${uiText('bs3.sealed')}</span></dd>
      <dt class="small">${uiText('uiBeheer.hoeVaak')}</dt><dd>${uiText('uiBeheer.elke')} ${p.interval_min} ${uiText('uiBeheer.minutenJeVerliestHoogstensZo')}<br><span class="small">${uiText('bfolder.incremental')}</span></dd>
      <dt class="small">${uiText('uiOpnames.bewaard')}</dt><dd data-s3-count>${uiText('bfolder.snaps',{n:t.count})} · ${h.size(t.stored)}<br><span class="small">${uiText('adminMsg.keep',{n:p.keep,day:p.daily,week:p.weekly})}</span></dd>
      <dt class="small">${uiText('uiBeheer.hersteltest')}</dt><dd data-s3-check>${checkLine(t.check,t.checking,h)}<br><span class="small">${uiText('bfolder.checkWeekly')}</span></dd>
      ${restorePart('',"data-s3-restore",uiText('bs3.back'))}
    </dl>
    <div class="admrow">${busy?`<p class="small" data-s3-wait>${t.checking?uiText('bfolder.checking'):uiText('uiBeheer.erLooptAlEenBack2')}</p>`
      :`${t.ready?`<button type="button" class="primary" data-s3-run>${uiText('uiBeheer.nuBackUpMaken')}</button>`:''}
      ${t.ready&&t.count?`<button type="button" data-s3-check-run>${uiText('uiBeheer.hersteltest')}</button>`:''}
      <button type="button" data-s3-stop>${uiText('bfolder.stop')}</button>`}</div>`;
}

function wireS3(box:HTMLElement, b:BackupStatus, adm:Adm, h:Fmt) {
  for(const use of box.querySelectorAll<HTMLButtonElement>('[data-s3-use]'))use.onclick=async()=>{
    const err=use.closest('[data-add-s3]')?.querySelector<HTMLElement>('[data-s3-error]');
    use.style.pointerEvents='none'; use.textContent=uiText('uiBeheer.bezig');
    const res=await adm<any>('PUT','/api/admin/backups/s3',{});
    if(!res.ok){
      use.style.pointerEvents=''; use.textContent=uiText('bs3.use');
      if(err){ err.hidden=false; err.textContent=reason(res.j?.reason) }
      return;
    }
    toast(uiText('bs3.chosen'),4000,'nod');
    render(box,res.j,adm,h);
  };
  const part=box.querySelector<HTMLElement>('[data-s3-part]');
  if(!part||!b.s3)return;
  const dest=b.s3.dest;
  const run=part.querySelector<HTMLButtonElement>('[data-s3-run]'), check=part.querySelector<HTMLButtonElement>('[data-s3-check-run]');
  if(run)run.onclick=()=>act(box,adm,h,run,'/api/admin/backups/run',{target:dest},uiText('bfolder.started'));
  if(check)check.onclick=()=>act(box,adm,h,check,'/api/admin/backups/drill',{target:dest},uiText('bfolder.checkStarted'));
  const stop=part.querySelector<HTMLButtonElement>('[data-s3-stop]');
  if(stop)stop.onclick=async()=>{
    if(!await modal({title:uiText('bs3.stopTitle'),note:esc(uiText('bs3.stopNote',{where:b.s3?.where||''})),ok:uiText('bfolder.stop')})||!box.isConnected)return;
    const res=await adm<BackupStatus>('DELETE','/api/admin/backups/s3');
    toast(res.ok?uiText('bs3.stopped'):reason((res.j as any)?.reason),4000,res.ok?'nod':'shake');
    if(res.ok)render(box,res.j,adm,h);
  };
}

// ---------- a machine with the duty Backups (any number of them) ----------

// What Vervangen door could not take along from the machine it replaced:
// each snapshot left behind by its date, and the sealed file copies the
// next backup makes again. Named on the machine it moved to, until the next move.
function leftPart(m:TargetStatus, b:BackupStatus, h:Fmt):string {
  const l=b.left_behind;
  if(!l||l.to!==m.dest)return '';
  const from=esc(l.from_name||uiText('adminMsg.machine')), to=esc(m.name||uiText('adminMsg.machine'));
  const snaps=l.snapshots.length?`<p class="small" data-backup-left-snapshots>${uiText('bleft.snapshots',{from,date:h.day(l.at),list:l.snapshots.map(t=>h.day(t)).join(', ')})}</p>`:'';
  const files=l.files?`<p class="small" data-backup-left-files>${uiText('bleft.files',{n:l.files,from,to})}</p>`:'';
  return `<dt class="small">${uiText('bleft.title')}</dt><dd data-backup-left role="note">${snaps}${files}</dd>`;
}

function machinePart(m:TargetStatus, b:BackupStatus, h:Fmt, many=false):string {
  const p=b.policy;
  const busy=m.running||m.checking;
  const name=m.name||uiText('adminMsg.machine');
  const health=!m.connected?`${icon('warn')} ${uiText('uiBeheer.nietVerbonden')}`:m.error&&!busy?`${icon('warn')} ${esc(reason(m.error))}`:busy?uiText('adminMsg.working'):uiText('adminMsg.healthy');
  const progress=m.running?progressPart(m.progress,h,'data-backup-progress'):'';
  return `${many?`<h4>${esc(name)}</h4>`:''}${targetStrip(m,b,h,'data-backup-strip',uiText('uiBeheer.laatste'))}${progress}
    ${m.stale&&!m.running&&m.connected?`<p class="small" data-backup-stale>${uiText('adminMsg.stale', {minutes:Math.round(b.stale_after/60)})}</p>`:''}
    <dl>
      <dt class="small">${uiText('uiBeheer.machine')}</dt><dd data-backup-machine>${esc(m.name||'')} · <span data-backup-health>${health}</span><br><a class="small" data-backup-setting href="/beheer?tab=machines&amp;card=${encodeURIComponent(m.dest)}&amp;row=class%3Abackups">${uiText('uiBeheer.instellenBij')} ${esc(name)}</a></dd>
      <dt class="small">${uiText('uiAgenda.wat')}</dt><dd data-backup-what>${whatLine(m.classes)}${m.files?`<br><span class="small">${uiText('bfolder.files',{n:m.files,size:h.size(m.file_bytes||0)})}</span>`:''}<br><span class="small">${uiText('bcheck.machineSealed')}</span></dd>
      <dt class="small">${uiText('uiBeheer.hoeVaak')}</dt><dd>${uiText('uiBeheer.elke')} ${p.interval_min} ${uiText('uiBeheer.minutenJeVerliestHoogstensZo')}<br><span class="small">${uiText('bcheck.machineIncremental')}</span></dd>
      <dt class="small">${uiText('uiOpnames.bewaard')}</dt><dd data-backup-count>${m.count} ${m.count===1?uiText('adminMsg.one'):uiText('adminMsg.many')} · ${h.size(m.stored)}${m.free?` · ${uiText('adminMsg.available', {size:h.size(m.free)})}`:''}<br><span class="small">${uiText('adminMsg.keep', {n:p.keep,day:p.daily,week:p.weekly})}</span></dd>
      ${leftPart(m,b,h)}<dt class="small">${uiText('uiBeheer.hersteltest')}</dt><dd data-backup-drill-result>${checkLine(m.check,m.checking,h)}<br><span class="small">${uiText('bfolder.checkWeekly')}</span></dd>
      ${b.key_id&&!b.folder&&!b.s3&&m===b.machines[0]?`<dt class="small">${uiText('live.key')}</dt><dd><code>${esc(b.key_id)}</code><br><span class="small">${uiText('uiBeheer.bewaarEenKopieVan')} <code>backup.key</code> ${uiText('uiBeheer.naastDeDatabaseBuitenDeze')}</span></dd>`:''}
      ${restorePart('','data-backup-restore',uiText('bcheck.machineBack'))}
    </dl>
    <div class="admrow">${m.connected&&!busy?`<button type="button" class="primary" data-backup-run>${uiText('uiBeheer.nuBackUpMaken')}</button>`:''}
      ${m.connected&&m.count&&!busy?`<button type="button" data-backup-drill>${uiText('uiBeheer.hersteltest')}</button>`:''}
      ${!m.connected?`<p class="small" data-backup-wait>${uiText('adminMsg.wait', {name:esc(name)})}</p>`:busy?`<p class="small" data-backup-wait>${m.checking?uiText('bfolder.checking'):uiText('uiBeheer.erLooptAlEenBack2')}</p>`:!m.count?`<p class="small" data-backup-wait>${uiText('uiBeheer.eenHersteltestKanNaDe')}</p>`:''}</div>`;
}

function wireMachines(box:HTMLElement, adm:Adm, h:Fmt) {
  for(const part of box.querySelectorAll<HTMLElement>('[data-machine-part]')){
    const target=part.dataset.machinePart!;
    const runBtn=part.querySelector<HTMLButtonElement>('[data-backup-run]'), drillBtn=part.querySelector<HTMLButtonElement>('[data-backup-drill]');
    if(runBtn)runBtn.onclick=()=>act(box,adm,h,runBtn,'/api/admin/backups/run',{target},uiText('bfolder.started'));
    if(drillBtn)drillBtn.onclick=()=>act(box,adm,h,drillBtn,'/api/admin/backups/drill',{target},uiText('bfolder.checkStarted'));
  }
}

// ---------- the recovery sheet (recoverysheet.ts draws it) ----------

/** Wire the part's buttons. redraw: draw the card again with a new status. */
function wireRecovery(box:HTMLElement, adm:Adm, redraw:(status?:any)=>void) {
  const part=box.querySelector<HTMLElement>('[data-recovery]');
  if(!part||part.dataset.recoveryState==='kept')return;
  const err=part.querySelector<HTMLElement>('[data-recovery-error]')!;
  const say=(msg:string)=>{ err.hidden=false; err.textContent=msg };
  const fetchSheet=async():Promise<Sheet|null>=>{
    const r=await adm<Sheet>('GET','/api/admin/backups/recovery');
    if(r.ok)return r.j;
    if(r.status===410){ toast(uiText('recsheet.gone'),5000,'shake'); redraw(); return null }
    if(r.status===403)return null; // the sign-in check was cancelled
    say(uiText('recsheet.loadFailed'));
    return null;
  };
  part.querySelector<HTMLButtonElement>('[data-recovery-print]')!.onclick=async()=>{
    const s=await fetchSheet();
    if(!s)return;
    const paper=document.getElementById('print')!;
    paper.innerHTML=sheetHtml(s,location.origin);
    // The sheet leaves the page once printed.
    const clear=()=>{ if(paper.querySelector('[data-recovery-sheet]'))paper.replaceChildren(); removeEventListener('afterprint',clear) };
    addEventListener('afterprint',clear);
    window.print();
    part.querySelector<HTMLInputElement>('[name=check]')?.focus();
  };
  part.querySelector<HTMLButtonElement>('[data-recovery-save]')!.onclick=async()=>{
    const s=await fetchSheet();
    if(!s)return;
    const url=URL.createObjectURL(new Blob([fileText(s,location.origin)],{type:'text/plain;charset=utf-8'}));
    const a=document.createElement('a');
    a.href=url; a.download=`${uiText('recsheet.fileName')}-${s.key_id.slice(0,8)}.txt`; a.click();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
    toast(uiText('recsheet.saved'),5000,'nod');
    part.querySelector<HTMLInputElement>('[name=check]')?.focus();
  };
  const form=part.querySelector<HTMLFormElement>('[data-recovery-form]')!;
  const input=form.querySelector<HTMLInputElement>('[name=check]')!, btn=form.querySelector<HTMLButtonElement>('[data-recovery-confirm]')!;
  form.onsubmit=async e=>{
    e.preventDefault();
    const check=input.value.trim();
    if(!check){ say(uiText('recsheet.checkEmpty')); input.focus(); return }
    btn.style.pointerEvents='none'; btn.textContent=uiText('uiBeheer.bezig');
    const r=await adm<any>('POST','/api/admin/backups/recovery',{check});
    btn.style.pointerEvents=''; btn.textContent=uiText('recsheet.confirm');
    if(r.ok){ document.getElementById('print')?.replaceChildren(); toast(uiText('recsheet.confirmed'),5000,'nod'); redraw(r.j.status); return }
    const reason=(r.j as any)?.reason;
    if(reason==='confirmed'){ redraw((r.j as any).status); return }
    input.setAttribute('aria-invalid','true'); input.focus();
    say(reason==='not_served'?uiText('recsheet.notServed'):reason==='wrong_check'?uiText('recsheet.wrong'):uiText('uiLiedjes.mislukt'));
  };
}
