import { t as uiText, uiTable } from './i18n.ts';
// Beheer → Bewaken → Status en back-ups, the Back-up card (backup.go,
// backupfolder.go). First the backup to a folder on this server: without one,
// a short form to pick it (a second disk, USB disk or NAS share mounted
// here); with one, its state, the last good copy, what it holds, the space,
// Hersteltest and the way back. Then, when a linked machine holds the
// backups, that machine's part: the same scope (database, keys, recordings
// and media) in the same format (E22). Every state is drawn: none, the
// first copy running with its progress, in order, too old, the disk not
// mounted, full, a damaged file found, a missing or wrong original named by
// Hersteltest's check-recordings.
import { esc, modal, toast, type ApiRes } from './core.ts';
import { icon } from './icons.ts';
import { recoveryPart, sheetHtml, fileText, type RecoveryStatus, type Sheet } from './recoverysheet.ts';

export interface BackupSnap { key:string; at:number; bytes:number; db_bytes:number; schema:number }
export interface RecFinding { name:string; issue:string; band?:string }
export interface RestoreCheck {
  at:number; key:string; ok:boolean; files:number; bytes:number; bad?:string[]; error?:string; schema?:number;
  recordings?:{ originals:number; verified:number; no_digest:number; derived:number; bad?:RecFinding[]; more?:number; derived_bad?:number };
}
export interface FolderStatus {
  path:string; since:number; same_disk:boolean; ready:boolean; error?:string; running:boolean; checking:boolean;
  progress?:{ done:number; total:number; bytes:number; total_bytes:number };
  attempt:number; last:BackupSnap|null; good:number; stale:boolean; count:number; files:number; file_bytes:number; stored:number; free:number;
  classes:string[];
  check?:RestoreCheck;
}
export interface BackupStatus {
  configured:boolean; machine?:string; name?:string; connected:boolean; running:boolean; checking?:boolean;
  progress?:{ done:number; total:number; bytes:number; total_bytes:number };
  policy:{ interval_min:number; keep:number; daily:number; weekly:number; budget_mib:number };
  stale_after:number; last:BackupSnap|null; good:number; stale:boolean; count:number; bytes:number; free:number;
  files?:number; file_bytes?:number; classes?:string[];
  attempt:number; error?:string; key_id?:string;
  check?:RestoreCheck;
  snapshots:BackupSnap[];
  folder?:FolderStatus; machines_on?:boolean;
  recovery:RecoveryStatus; own?:boolean;
  restored?:{ at:number; snapshot:string; taken:number };
  left_behind?:{ from:string; from_name:string; at:number; snapshots:number[]; files:number };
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
}));
const issues:Record<string,string>=uiTable(() => ({
  missing:uiText('bcheck.issue_missing'), size_mismatch:uiText('bcheck.issue_size'), digest_mismatch:uiText('bcheck.issue_digest'), unavailable:uiText('bcheck.issue_unavailable'),
}));
const reason=(e?:string)=>e?reasons[e]||reasons.failed:'';
// The folder cannot be written now: the disk is away, another server's, or full.
const unreachable=(e?:string)=>e==='folder_missing'||e==='not_mounted'||e==='other_key'||e==='full';

const strip=(state:'ok'|'warn'|'none', word:string, last:string, attr:string)=>
  `<div class="admstrip" data-state="${state}" ${attr}><span class="admstripword">${state==='ok'?icon('check'):icon('warn')} ${word}</span><span class="admstriplast">${last}</span></div>`;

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
  const f=b.folder;
  const folderBad=!!f&&(f.stale||!!f.error||f.check?.ok===false);
  const machineBad=b.configured&&(b.stale||!!b.error||b.check?.ok===false);
  card?.classList.toggle('on',folderBad||machineBad||!f&&!b.configured);
  card?.setAttribute('data-stale',String(!!f&&f.stale||b.configured&&b.stale));
  card?.setAttribute('data-configured',String(!!f||b.configured));
  // A machine already keeps backups: the folder is an extra, folded away.
  const folder=f?folderPart(f,b,h):b.configured?`<details data-folder-extra><summary>${uiText('bfolder.extra')}</summary>${pickPart(b,true)}</details>`:pickPart(b);
  const machine=b.configured?`<div data-machine-part>${machinePart(b,h)}</div>`:'';
  // The recovery sheet, once any backup is set up (or its sheet was kept).
  const rec=f||b.configured||b.own||b.recovery?.confirmed_at?recoveryPart(b.recovery):'';
  card?.classList.toggle('on',card.classList.contains('on')||!!rec&&!b.recovery.confirmed_at);
  // After a restore into place the old host may still write to the same
  // folder or machine: nothing is backed up until an admin confirms.
  const paused=b.restored?`<div data-restored-pause><div class="admworkerhint warn" role="alert"><p><strong>${uiText('brestored.title')}</strong></p><p class="small">${uiText('brestored.lead').replace('{when}',h.day(b.restored.taken))}</p><p class="small">${uiText('brestored.how')}</p></div><p><button type="button" class="primary" data-restored-confirm>${uiText('brestored.confirm')}</button></p></div>`:'';
  card?.classList.toggle('on',card.classList.contains('on')||!!paused);
  box.innerHTML=paused+(f||!b.configured?`<div data-folder-backup>${folder}</div>${machine}`:`${machine}<div data-folder-backup>${folder}</div>`)+rec;
  wireFolder(box,b,adm,h);
  const confirm=box.querySelector<HTMLButtonElement>('[data-restored-confirm]');
  if(confirm)confirm.onclick=async()=>{
    confirm.style.pointerEvents='none'; confirm.textContent=uiText('uiBeheer.bezig');
    const res=await adm<BackupStatus>('POST','/api/admin/backups/restored',{});
    toast(res.ok?uiText('brestored.done'):uiText('uiLiedjes.mislukt'),4000,res.ok?'nod':'shake');
    if(res.ok)render(box,res.j,adm,h); else await drawBackup(box,adm,h);
  };
  wireRecovery(box,adm,async status=>{ if(status)render(box,status,adm,h); else await drawBackup(box,adm,h) });
  if(b.configured)wireMachine(box,adm,h);
  // While a copy or a check runs, follow it.
  clearTimeout(poll);
  if(f&&(f.running||f.checking)||b.configured&&(b.running||b.checking))poll=window.setTimeout(async()=>{ if(box.isConnected)await drawBackup(box,adm,h) },1500);
}

// ---------- no folder yet: pick one ----------

function pickPart(b:BackupStatus, again=false):string {
  return `${again?'':strip('none',uiText('uiBeheer.nietIngesteld'),uiText('uiBeheer.nogGeenBackUpBekend'),'data-folder-strip')}
    ${again?'':`<p class="small">${uiText('bfolder.intro',{minutes:b.policy.interval_min})}</p>`}
    <form class="admrow" data-folder-form novalidate>
      <label class="grow field"><span class="small">${uiText('bfolder.path')}</span>
        <input name="path" required autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="/mnt/backup" aria-describedby="bfolderHint"></label>
      <button class="primary" data-folder-use>${uiText('bfolder.use')}</button>
    </form>
    <p class="small" id="bfolderHint">${uiText('bfolder.pathHint')}</p>
    <p class="small" data-folder-error role="alert" hidden></p>
    ${again?'':`${b.machines_on&&!b.configured?`<p class="small" data-folder-or-machine>${uiText('bfolder.orMachine',{duty:`<b>${uiText('uiBeheer.backUpsDuty')}</b>`})} <a href="/beheer?tab=machines">${uiText('bfolder.toMachines')}</a></p>`:''}
    <p class="small">${uiText('bfolder.orStamp')}</p>`}`;
}

// ---------- shared by the folder and the machine ----------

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

// ---------- the folder ----------

function folderPart(f:FolderStatus, b:BackupStatus, h:Fmt):string {
  const now=Math.floor(Date.now()/1000);
  const p=b.policy;
  const [state,word]:['ok'|'warn',string]=b.restored?['warn',uiText('brestored.strip')]
    :f.running?['ok',uiText('uiBeheer.backUpLoopt')]
    :unreachable(f.error)?['warn',uiText('bfolder.unreachable')]
    :f.error&&f.error!=='busy'?['warn',uiText('uiLiedjes.mislukt')]
    :!f.good?['warn',uiText('uiBeheer.nogGeenBackUp')]
    :f.stale?['warn',uiText('uiBeheer.teOud')]:['ok',uiText('ov.accOk')];
  const when=f.good?`${uiText('bfolder.lastGood')} <b>${uiText('adminMsg.elapsed',{time:h.ago(Math.max(now-f.good,0))})}</b> · ${h.day(f.good)}`:uiText('uiBeheer.nogGeenGeslaagdeBackUp');
  const progress=f.running?progressPart(f.progress,h,'data-folder-progress'):'';
  const why=f.error&&!f.running&&f.error!=='busy'?`<p class="small" data-folder-why>${icon('warn')} ${esc(reason(f.error))}</p>`:'';
  const what=whatLine(f.classes);
  const check=checkLine(f.check,f.checking,h);
  const busy=f.running||f.checking;
  return `${strip(state,word,when,'data-folder-strip')}${progress}${why}
    <dl>
      <dt class="small">${uiText('bfolder.where')}</dt><dd data-folder-path><code class="admpath">${esc(f.path)}</code>${f.same_disk?`<br><span class="small" data-folder-same-disk>${icon('warn')} ${uiText('bfolder.sameDisk')}</span>`:''}</dd>
      <dt class="small">${uiText('uiAgenda.wat')}</dt><dd data-folder-what>${what}${f.files?`<br><span class="small">${uiText('bfolder.files',{n:f.files,size:h.size(f.file_bytes)})}</span>`:''}</dd>
      <dt class="small">${uiText('uiBeheer.hoeVaak')}</dt><dd>${uiText('uiBeheer.elke')} ${p.interval_min} ${uiText('uiBeheer.minutenJeVerliestHoogstensZo')}<br><span class="small">${uiText('bfolder.incremental')}</span></dd>
      <dt class="small">${uiText('bfolder.space')}</dt><dd data-folder-space>${uiText('bfolder.spaceLine',{stored:h.size(f.stored),free:f.free?h.size(f.free):'?'})}<br><span class="small">${uiText('bfolder.snaps',{n:f.count})} · ${uiText('adminMsg.keep',{n:p.keep,day:p.daily,week:p.weekly})}</span></dd>
      <dt class="small">${uiText('uiBeheer.hersteltest')}</dt><dd data-folder-check>${check}<br><span class="small">${uiText('bfolder.checkWeekly')}</span></dd>
      ${b.key_id?`<dt class="small">${uiText('live.key')}</dt><dd><code>${esc(b.key_id)}</code><br><span class="small">${uiText('bfolder.keyNote')}</span></dd>`:''}
      <dt class="small">${uiText('bfolder.back')}</dt><dd class="small" data-folder-restore>${uiText('bfolder.backLine')}<br><code class="admpath">akkoord admin backup restore -dir ${esc(f.path)} -code … -to …</code></dd>
    </dl>
    <div class="admrow">${busy?`<p class="small" data-folder-wait>${f.checking?uiText('bfolder.checking'):uiText('uiBeheer.erLooptAlEenBack2')}</p>`
      :`${f.ready?`<button type="button" class="primary" data-folder-run>${uiText('uiBeheer.nuBackUpMaken')}</button>`:''}
      ${f.ready&&f.count?`<button type="button" data-folder-check-run>${uiText('uiBeheer.hersteltest')}</button>`:''}
      <button type="button" data-folder-change>${uiText('bfolder.change')}</button>
      <button type="button" data-folder-stop>${uiText('bfolder.stop')}</button>`}</div>
    <div data-folder-repick hidden></div>`;
}

function wireFolder(box:HTMLElement, b:BackupStatus, adm:Adm, h:Fmt) {
  const part=box.querySelector<HTMLElement>('[data-folder-backup]')!;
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
  const act=async(btn:HTMLButtonElement, path:string, msg:string)=>{
    btn.style.pointerEvents='none'; btn.textContent=uiText('uiBeheer.bezig');
    const res=await adm<any>('POST',path,{});
    const j=res.j||{};
    toast(res.ok?msg:reason(j.reason)||uiText('uiLiedjes.mislukt'),4000,res.ok?'nod':'shake');
    if(j.status)render(box,j.status,adm,h); else await drawBackup(box,adm,h);
  };
  const run=part.querySelector<HTMLButtonElement>('[data-folder-run]'), check=part.querySelector<HTMLButtonElement>('[data-folder-check-run]');
  if(run)run.onclick=()=>act(run,'/api/admin/backups/folder/run',uiText('bfolder.started'));
  if(check)check.onclick=()=>act(check,'/api/admin/backups/folder/check',uiText('bfolder.checkStarted'));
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

// ---------- a machine with the duty Backups ----------

// What Vervangen door could not take along from the machine it replaced:
// each snapshot left behind by its date, and the sealed file copies the
// next backup makes again. Named until the next move.
function leftPart(b:BackupStatus, h:Fmt):string {
  const l=b.left_behind;
  if(!l)return '';
  const from=esc(l.from_name||uiText('adminMsg.machine')), to=esc(b.name||uiText('adminMsg.machine'));
  const snaps=l.snapshots.length?`<p class="small" data-backup-left-snapshots>${uiText('bleft.snapshots',{from,date:h.day(l.at),list:l.snapshots.map(t=>h.day(t)).join(', ')})}</p>`:'';
  const files=l.files?`<p class="small" data-backup-left-files>${uiText('bleft.files',{n:l.files,from,to})}</p>`:'';
  return `<dt class="small">${uiText('bleft.title')}</dt><dd data-backup-left role="note">${snaps}${files}</dd>`;
}

function machinePart(b:BackupStatus, h:Fmt):string {
  const now=Math.floor(Date.now()/1000);
  const p=b.policy;
  const busy=b.running||!!b.checking;
  const health=!b.connected?`${icon('warn')} ${uiText('uiBeheer.nietVerbonden')}`:b.error&&!busy?`${icon('warn')} ${esc(reason(b.error))}`:busy?uiText('adminMsg.working'):uiText('adminMsg.healthy');
  // The status strip: one word for the state, then the last good run.
  const [state,word]:['ok'|'warn',string]=b.restored?['warn',uiText('brestored.strip')]:!b.connected?['warn',uiText('uiBeheer.nietVerbonden')]:b.running?['ok',uiText('uiBeheer.backUpLoopt')]:b.error?['warn',uiText('uiLiedjes.mislukt')]:!b.good?['warn',uiText('uiBeheer.nogGeenBackUp')]:b.stale?['warn',uiText('uiBeheer.teOud')]:['ok',uiText('ov.accOk')];
  const when=b.good?`${uiText('uiBeheer.laatste')} <b>${uiText('adminMsg.elapsed', {time:h.ago(Math.max(now-b.good,0))})}</b> · ${h.day(b.good)}${b.last?' · '+h.size(b.last.bytes):''}`:uiText('uiBeheer.nogGeenGeslaagdeBackUp');
  const progress=b.running?progressPart(b.progress,h,'data-backup-progress'):'';
  return `${b.folder?`<h4>${esc(b.name||uiText('adminMsg.machine'))}</h4>`:''}${strip(state,word,when,'data-backup-strip')}${progress}
    ${b.stale&&!b.running?`<p class="small" data-backup-stale>${uiText('adminMsg.stale', {minutes:Math.round(b.stale_after/60)})}</p>`:''}
    <dl>
      <dt class="small">${uiText('uiBeheer.machine')}</dt><dd data-backup-machine>${esc(b.name||'')} · <span data-backup-health>${health}</span><br><a class="small" data-backup-setting href="/beheer?tab=machines&amp;card=${encodeURIComponent(b.machine||'')}&amp;row=class%3Abackups">${uiText('uiBeheer.instellenBij')} ${esc(b.name||uiText('adminMsg.machine'))}</a></dd>
      <dt class="small">${uiText('uiAgenda.wat')}</dt><dd data-backup-what>${whatLine(b.classes)}${b.files?`<br><span class="small">${uiText('bfolder.files',{n:b.files,size:h.size(b.file_bytes||0)})}</span>`:''}<br><span class="small">${uiText('bcheck.machineSealed')}</span></dd>
      <dt class="small">${uiText('uiBeheer.hoeVaak')}</dt><dd>${uiText('uiBeheer.elke')} ${p.interval_min} ${uiText('uiBeheer.minutenJeVerliestHoogstensZo')}<br><span class="small">${uiText('bcheck.machineIncremental')}</span></dd>
      <dt class="small">${uiText('uiOpnames.bewaard')}</dt><dd data-backup-count>${b.count} ${b.count===1?uiText('adminMsg.one'):uiText('adminMsg.many')} · ${h.size(b.bytes)}${b.free?` · ${uiText('adminMsg.available', {size:h.size(b.free)})}`:''}<br><span class="small">${uiText('adminMsg.keep', {n:p.keep,day:p.daily,week:p.weekly})}</span></dd>
      ${leftPart(b,h)}<dt class="small">${uiText('uiBeheer.hersteltest')}</dt><dd data-backup-drill-result>${checkLine(b.check,!!b.checking,h)}<br><span class="small">${uiText('bfolder.checkWeekly')}</span></dd>
      ${b.key_id&&!b.folder?`<dt class="small">${uiText('live.key')}</dt><dd><code>${esc(b.key_id)}</code><br><span class="small">${uiText('uiBeheer.bewaarEenKopieVan')} <code>backup.key</code> ${uiText('uiBeheer.naastDeDatabaseBuitenDeze')}</span></dd>`:''}
      <dt class="small">${uiText('bfolder.back')}</dt><dd class="small" data-backup-restore>${uiText('bcheck.machineBack')}<br><code class="admpath">akkoord admin backup restore -dir …/backups -key backup.key -to …</code></dd>
    </dl>
    <div class="admrow">${b.connected&&!busy?`<button type="button" class="primary" data-backup-run>${uiText('uiBeheer.nuBackUpMaken')}</button>`:''}
      ${b.connected&&b.count&&!busy?`<button type="button" data-backup-drill>${uiText('uiBeheer.hersteltest')}</button>`:''}
      ${!b.connected?`<p class="small" data-backup-wait>${uiText('adminMsg.wait', {name:esc(b.name||uiText('adminMsg.machine'))})}</p>`:busy?`<p class="small" data-backup-wait>${b.checking?uiText('bfolder.checking'):uiText('uiBeheer.erLooptAlEenBack2')}</p>`:!b.count?`<p class="small" data-backup-wait>${uiText('uiBeheer.eenHersteltestKanNaDe')}</p>`:''}</div>`;
}

function wireMachine(box:HTMLElement, adm:Adm, h:Fmt) {
  const part=box.querySelector<HTMLElement>('[data-machine-part]')!;
  const act=async(btn:HTMLButtonElement, path:string, msg:string)=>{
    for(const x of part.querySelectorAll<HTMLButtonElement>('button'))if(x!==btn)x.hidden=true;
    btn.style.pointerEvents='none';
    btn.textContent=uiText('uiBeheer.bezig');
    const res=await adm<any>('POST',path,{});
    const j=res.j||{};
    toast(res.ok?msg:reason(j.reason)||uiText('uiLiedjes.mislukt'),5000,res.ok?'nod':'shake');
    if(j.status)render(box,j.status,adm,h);
    else await drawBackup(box,adm,h);
  };
  const runBtn=part.querySelector<HTMLButtonElement>('[data-backup-run]'), drillBtn=part.querySelector<HTMLButtonElement>('[data-backup-drill]');
  if(runBtn)runBtn.onclick=e=>act(e.currentTarget as HTMLButtonElement,'/api/admin/backups/run',uiText('bfolder.started'));
  if(drillBtn)drillBtn.onclick=e=>act(e.currentTarget as HTMLButtonElement,'/api/admin/backups/drill',uiText('bfolder.checkStarted'));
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
