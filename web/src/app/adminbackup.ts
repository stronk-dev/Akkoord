import { t as uiText, uiTable } from './i18n.ts';
// Beheer → Server → Laatste back-up, when a linked machine holds database
// backups (backup.go): how old the last good backup is, its size, the
// machine and its health, "Nu back-up maken", the restore drill, what is
// kept and the backup key to keep a copy of.
import { esc, toast, type ApiRes } from './core.ts';
import { icon } from './icons.ts';

export interface BackupSnap { key:string; at:number; bytes:number; db_bytes:number; schema:number }
export interface BackupStatus {
  configured:boolean; machine?:string; name?:string; connected:boolean; running:boolean;
  policy:{ interval_min:number; keep:number; daily:number; weekly:number; budget_mib:number };
  stale_after:number; last:BackupSnap|null; good:number; stale:boolean; count:number; bytes:number; free:number;
  attempt:number; error?:string; key_id?:string;
  drill?:{ at:number; key:string; ok:boolean; error?:string; schema?:number };
  snapshots:BackupSnap[];
}

type Adm=<T = any>(method:string, path:string, body?:unknown)=>Promise<ApiRes<T>>;

const reasons:Record<string,string>=uiTable(() => ({
  no_machine:uiText('uiBeheer.geenMachineHeeftDeTaak'), offline:uiText('uiBeheer.deMachineIsNietVerbonden'),
  busy:uiText('uiBeheer.erLooptAlEenBack'), no_file:uiText('uiBeheer.deDatabaseStaatNietIn'), failed:uiText('uiBeheer.misluktZieHetServerlogboek'),
  corrupt:uiText('uiBeheer.deBackUpIsBeschadigd'), key:uiText('adminMsg.key'),
  newer:uiText('uiBeheer.dezeBackUpKomtVan'), missing:uiText('uiBeheer.dezeBackUpBestaatNiet'),
}));
const reason=(e?:string)=>e?reasons[e]||reasons.failed:'';

/** Draw the card body into box and wire its buttons. */
export async function drawBackup(box:HTMLElement, adm:Adm, h:{ size:(n:number)=>string; day:(t?:number)=>string; ago:(s:number)=>string }) {
  const r=await adm<BackupStatus>('GET','/api/admin/backups');
  if(!r.ok){ box.innerHTML=`<p class="small">${uiText('firstday.load')}</p>`; return }
  render(box,r.j,adm,h);
}

function render(box:HTMLElement, b:BackupStatus, adm:Adm, h:{ size:(n:number)=>string; day:(t?:number)=>string; ago:(s:number)=>string }) {
  const card=box.closest<HTMLElement>('#admBackup');
  card?.classList.toggle('on',b.stale||!!b.error);
  card?.setAttribute('data-stale',String(b.stale));
  const now=Math.floor(Date.now()/1000);
  const p=b.policy;
  const health=!b.connected?`${icon('warn')} ${uiText('uiBeheer.nietVerbonden')}`:b.error?`${icon('warn')} ${esc(reason(b.error))}`:b.running?uiText('adminMsg.working'):uiText('adminMsg.healthy');
  // The status strip: one word for the state, then the last good run.
  const [state,word]=!b.connected?['warn',uiText('uiBeheer.nietVerbonden')]:b.error?['warn',uiText('uiLiedjes.mislukt')]:!b.good?['warn',uiText('uiBeheer.nogGeenBackUp')]:b.stale?['warn',uiText('uiBeheer.teOud')]:b.running?['ok',uiText('uiBeheer.backUpLoopt')]:['ok',uiText('ov.accOk')];
  const when=b.good?`${uiText('uiBeheer.laatste')} <b>${uiText('adminMsg.elapsed', {time:h.ago(Math.max(now-b.good,0))})}</b> · ${h.day(b.good)}${b.last?' · '+h.size(b.last.bytes):''}`:uiText('uiBeheer.nogGeenGeslaagdeBackUp');
  const last=`<div class="admstrip" data-state="${state}" data-backup-strip><span class="admstripword">${state==='ok'?icon('check'):icon('warn')} ${word}</span><span class="admstriplast">${when}</span></div>`;
  const drill=b.drill?(b.drill.ok?uiText('adminMsg.drill', {date:h.day(b.drill.at),schema:b.drill.schema??''}):`${icon('warn')} ${uiText('uiLiedjes.mislukt')} ${h.day(b.drill.at)}: ${esc(reason(b.drill.error))}`):uiText('uiBeheer.nogNietGedaan');
  box.innerHTML=`${last}
    ${b.stale?`<p class="small" data-backup-stale>${uiText('adminMsg.stale', {minutes:Math.round(b.stale_after/60)})}</p>`:''}
    <dl>
      <dt class="small">${uiText('uiBeheer.machine')}</dt><dd data-backup-machine>${esc(b.name||'')} · <span data-backup-health>${health}</span><br><a class="small" data-backup-setting href="/beheer?tab=machines&amp;card=${encodeURIComponent(b.machine||'')}&amp;row=class%3Abackups">${uiText('uiBeheer.instellenBij')} ${esc(b.name||uiText('adminMsg.machine'))}</a></dd>
      <dt class="small">${uiText('uiAgenda.wat')}</dt><dd>${uiText('uiBeheer.deDatabaseEnDeSleutels')}</dd>
      <dt class="small">${uiText('uiBeheer.hoeVaak')}</dt><dd>${uiText('uiBeheer.elke')} ${p.interval_min} ${uiText('uiBeheer.minutenJeVerliestHoogstensZo')}</dd>
      <dt class="small">${uiText('uiOpnames.bewaard')}</dt><dd data-backup-count>${b.count} ${b.count===1?uiText('adminMsg.one'):uiText('adminMsg.many')} · ${h.size(b.bytes)} ${uiText('uiBeheer.van')} ${h.size(p.budget_mib*(1<<20))}${b.free?` · ${uiText('adminMsg.available', {size:h.size(b.free)})}`:''}<br><span class="small">${uiText('adminMsg.keep', {n:p.keep,day:p.daily,week:p.weekly})}</span></dd>
      <dt class="small">${uiText('uiBeheer.hersteltest')}</dt><dd data-backup-drill-result>${drill}</dd>
      ${b.key_id?`<dt class="small">${uiText('live.key')}</dt><dd><code>${esc(b.key_id)}</code><br><span class="small">${uiText('uiBeheer.bewaarEenKopieVan')} <code>backup.key</code> ${uiText('uiBeheer.naastDeDatabaseBuitenDeze')}</span></dd>`:''}
    </dl>
    <div class="admrow">${b.connected&&!b.running?`<button type="button" class="primary" data-backup-run>${uiText('uiBeheer.nuBackUpMaken')}</button>`:''}
      ${b.connected&&b.count&&!b.running?`<button type="button" data-backup-drill>${uiText('uiBeheer.hersteltest')}</button>`:''}
      ${!b.connected?`<p class="small" data-backup-wait>${uiText('adminMsg.wait', {name:esc(b.name||uiText('adminMsg.machine'))})}</p>`:b.running?`<p class="small" data-backup-wait>${uiText('uiBeheer.erLooptAlEenBack2')}</p>`:!b.count?`<p class="small" data-backup-wait>${uiText('uiBeheer.eenHersteltestKanNaDe')}</p>`:''}</div>`;
  const act=async(btn:HTMLButtonElement, path:string, done:(j:any)=>string)=>{
    for(const x of box.querySelectorAll<HTMLButtonElement>('button'))if(x!==btn)x.hidden=true;
    btn.style.pointerEvents='none';
    btn.textContent=btn.hasAttribute('data-backup-run')?uiText('uiBeheer.bezig'):uiText('adminMsg.run');
    const res=await adm<any>('POST',path,{});
    const j=res.j||{};
    toast(res.ok?done(j):reason(j.drill?.error||j.reason)||uiText('uiLiedjes.mislukt'),5000,res.ok?'nod':'shake');
    if(j.status)render(box,j.status,adm,h);
    else await drawBackup(box,adm,h);
  };
  const runBtn=box.querySelector<HTMLButtonElement>('[data-backup-run]'), drillBtn=box.querySelector<HTMLButtonElement>('[data-backup-drill]');
  if(runBtn)runBtn.onclick=e=>act(e.currentTarget as HTMLButtonElement,'/api/admin/backups/run',()=>uiText('adminMsg.created'));
  if(drillBtn)drillBtn.onclick=e=>act(e.currentTarget as HTMLButtonElement,'/api/admin/backups/drill',()=>uiText('adminMsg.passed'));
}
