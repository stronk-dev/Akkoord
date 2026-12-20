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

const reasons:Record<string,string>={
  no_machine:'Geen machine heeft de taak Back-ups.', offline:'De machine is niet verbonden of gepauzeerd.',
  busy:'Er loopt al een back-up of hersteltest.', no_file:'De database staat niet in een bestand.', failed:'Mislukt; zie het serverlogboek.',
  corrupt:'De back-up is beschadigd of onvolledig; hij wordt nooit teruggezet.', key:'Deze back-up hoort bij een andere backup.key.',
  newer:'Deze back-up komt van een nieuwere versie van Akkoord.', missing:'Deze back-up bestaat niet (meer).',
};
const reason=(e?:string)=>e?reasons[e]||reasons.failed:'';

/** Draw the card body into box and wire its buttons. */
export async function drawBackup(box:HTMLElement, adm:Adm, h:{ size:(n:number)=>string; day:(t?:number)=>string; ago:(s:number)=>string }) {
  const r=await adm<BackupStatus>('GET','/api/admin/backups');
  if(!r.ok){ box.innerHTML='<p class="small">Laden lukte niet.</p>'; return }
  render(box,r.j,adm,h);
}

function render(box:HTMLElement, b:BackupStatus, adm:Adm, h:{ size:(n:number)=>string; day:(t?:number)=>string; ago:(s:number)=>string }) {
  const card=box.closest<HTMLElement>('#admBackup');
  card?.classList.toggle('on',b.stale||!!b.error);
  card?.setAttribute('data-stale',String(b.stale));
  const now=Math.floor(Date.now()/1000);
  const p=b.policy;
  const health=!b.connected?`${icon('warn')} Niet verbonden`:b.error?`${icon('warn')} ${esc(reason(b.error))}`:b.running?'Back-up loopt…':'Gezond';
  // The status strip: one word for the state, then the last good run.
  const [state,word]=!b.connected?['warn','Niet verbonden']:b.error?['warn','Mislukt']:!b.good?['warn','Nog geen back-up']:b.stale?['warn','Te oud']:b.running?['ok','Back-up loopt']:['ok','In orde'];
  const when=b.good?`Laatste: <b>${h.ago(Math.max(now-b.good,0))} geleden</b> · ${h.day(b.good)}${b.last?' · '+h.size(b.last.bytes):''}`:'Nog geen geslaagde back-up';
  const last=`<div class="admstrip" data-state="${state}" data-backup-strip><span class="admstripword">${state==='ok'?icon('check'):icon('warn')} ${word}</span><span class="admstriplast">${when}</span></div>`;
  const drill=b.drill?(b.drill.ok?`Gelukt ${h.day(b.drill.at)}: database heel, schema ${b.drill.schema}`:`${icon('warn')} Mislukt ${h.day(b.drill.at)}: ${esc(reason(b.drill.error))}`):'Nog niet gedaan';
  box.innerHTML=`${last}
    ${b.stale?`<p class="small" data-backup-stale>Ouder dan ${Math.round(b.stale_after/60)} minuten: kijk of de machine verbonden is.</p>`:''}
    <dl>
      <dt class="small">Machine</dt><dd data-backup-machine>${esc(b.name||'')} · <span data-backup-health>${health}</span><br><a class="small" data-backup-setting href="/beheer?tab=machines&amp;card=${encodeURIComponent(b.machine||'')}&amp;row=class%3Abackups">Instellen bij ${esc(b.name||'de machine')}</a></dd>
      <dt class="small">Wat</dt><dd>De database en de sleutels buiten de database, versleuteld vóór verzending. Opnames en media hebben hun eigen kopieën.</dd>
      <dt class="small">Hoe vaak</dt><dd>Elke ${p.interval_min} minuten: je verliest hoogstens zo veel werk.</dd>
      <dt class="small">Bewaard</dt><dd data-backup-count>${b.count} ${b.count===1?'back-up':'back-ups'} · ${h.size(b.bytes)} van ${h.size(p.budget_mib*(1<<20))}${b.free?` · ${h.size(b.free)} vrij op de machine`:''}<br><span class="small">De laatste ${p.keep}, ${p.daily} per dag en ${p.weekly} per week.</span></dd>
      <dt class="small">Hersteltest</dt><dd data-backup-drill-result>${drill}</dd>
      ${b.key_id?`<dt class="small">Sleutel</dt><dd><code>${esc(b.key_id)}</code><br><span class="small">Bewaar een kopie van <code>backup.key</code> (naast de database) buiten deze server. Zonder die sleutel opent geen back-up.</span></dd>`:''}
    </dl>
    <div class="admrow">${b.connected&&!b.running?'<button type="button" class="primary" data-backup-run>Nu back-up maken</button>':''}
      ${b.connected&&b.count&&!b.running?'<button type="button" data-backup-drill>Hersteltest</button>':''}
      ${!b.connected?`<p class="small" data-backup-wait>Nu een back-up maken of testen kan zodra ${esc(b.name||'de machine')} verbonden is.</p>`:b.running?'<p class="small" data-backup-wait>Er loopt al een back-up; daarna kun je er weer een maken.</p>':!b.count?'<p class="small" data-backup-wait>Een hersteltest kan na de eerste back-up.</p>':''}</div>`;
  const act=async(btn:HTMLButtonElement, path:string, done:(j:any)=>string)=>{
    for(const x of box.querySelectorAll<HTMLButtonElement>('button'))if(x!==btn)x.hidden=true;
    btn.style.pointerEvents='none';
    btn.textContent=btn.hasAttribute('data-backup-run')?'Bezig…':'Test loopt…';
    const res=await adm<any>('POST',path,{});
    const j=res.j||{};
    toast(res.ok?done(j):reason(j.drill?.error||j.reason)||'Mislukt',5000,res.ok?'nod':'shake');
    if(j.status)render(box,j.status,adm,h);
    else await drawBackup(box,adm,h);
  };
  const runBtn=box.querySelector<HTMLButtonElement>('[data-backup-run]'), drillBtn=box.querySelector<HTMLButtonElement>('[data-backup-drill]');
  if(runBtn)runBtn.onclick=e=>act(e.currentTarget as HTMLButtonElement,'/api/admin/backups/run',()=>'Back-up gemaakt');
  if(drillBtn)drillBtn.onclick=e=>act(e.currentTarget as HTMLButtonElement,'/api/admin/backups/drill',()=>'Hersteltest gelukt');
}
