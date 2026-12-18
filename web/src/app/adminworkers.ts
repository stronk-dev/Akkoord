// The role cards use the existing server snapshots. They never hold job
// capabilities, issue host commands or replace an open placement preview.
import { esc } from './core.ts';
import { icon } from './icons.ts';
import { deviceName, type StemInfo } from './stemload.ts';

export interface PlacementBand { id:number; band:string; override:string; Total:number; Local:number; Remote:number; Failed:number;
  OriginalBytes:number; RemoteBytes:number; LocalBytes:number;
  Sets:number; LocalSets:number; RemoteSets:number; PartBytes:number; LocalPartBytes:number; RemotePartBytes:number }
export interface StorageWorker {
  version?:string; enabled:boolean; connected:boolean; healthy:boolean; ready:boolean; revoked:boolean; session?:string;
  encrypted:boolean; remote_only:boolean; seen:number; expires:number;
  trust?:{app_expires:number;worker_expires:number;fingerprint:string};
  free:number; used:number; cache:number; limit:number; missing:number; unknown:number;
}

export interface PlacementReport {
  worker?:StorageWorker;
  space: { known:boolean; free:number; reserve:number; pending:number; paused:boolean };
  transfers: { queued:number; waiting:number; running:number; access:number; checksum:number; target:number; generation:number; other:number };
  default:string; s3:boolean; foreign:number; pending_delete:number; bands:PlacementBand[] }

export const workerCSS=`
#admWorkers .admcard{min-width:0}
#admWorkers dl{display:grid;grid-template-columns:auto minmax(0,1fr);margin:0;gap:6px 12px;line-height:1.45}
#admWorkers dd{margin:0;font-variant-numeric:tabular-nums}
#admWorkers .admrow:last-child{padding-top:6px}
#admWorkers :is(button,h3){min-height:40px}
#admWorkers .admworkerhint{display:block;line-height:1.5;text-wrap:pretty}
#admWorkers .admworkerhint.warn{border-left:3px solid var(--accent-text);padding-left:10px}
#admWorkers code{display:inline-block;max-width:100%;white-space:normal;overflow-wrap:anywhere;font-size:.92em}
@container admin (max-width:560px){
 #admWorkers button,#admJobs select{min-height:44px}
}
`;

const fact=(title:string,value:string)=>`<dt class="small">${title}</dt><dd>${esc(value)}</dd>`;
const contact=(s?:{seen?:number;version?:string})=>fact('Contact',s?.seen
  ? new Date(s.seen*1000).toLocaleString('nl-NL',{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit'})
  : 'Niet waargenomen')+fact('Versie',s?.version||'Niet gemeld');
const jump=(id:string,label:string)=>`<button type="button" class="sm" data-jump="${id}">${label}</button>`;
const jobs=(kind:string,label:string)=>`<button type="button" class="sm" data-work="${kind}">${label}</button>`;
const backlog=(waiting:number,running:number,failed:number)=>fact('Taken',`${waiting} in de wacht · ${running} bezig · ${failed} mislukt`);
type State=[label:string,action:string,warning?:boolean];

function heading(role:string,[label,action,warn]:State,capability:string) {
  return `<div class="admrow"><h3 class="grow">${icon(role==='Partijen'?'wave':'archive')} ${role}</h3>
    <span class="admpill${warn?' warn':''}">${esc(label)}</span></div>
    <p class="small">${capability}</p>${action?`<p class="admworkerhint${warn?' warn':''}">${action}</p>`:''}`;
}

export function processingCard(h:StemInfo, band?:string, low=false) {
  const {stems:s,stems_worker:w,stems_queue:q}=h;
  const state=():State=>{
    if(!w&&!q)return ['Niet gekoppeld','Controleer de lokale installatie met <code>make stems</code>.'];
    if(w?.paused)return ['Gepauzeerd','Controleer het bereik met <code>make stems</code>. Hervat met <code>make stems ACTION=resume</code>.'];
    if(w?.stale)return ['Contact verlopen','Al 90 seconden geen bericht. Controleer de dienst en het lokale token met <code>make stems</code>.',true];
    if(w?.model==='missing')return ['Model ontbreekt','Controleer de installatie en herstel de modelbestanden vóór je opnieuw start.',true];
    if(w?.model==='failed')return ['Modelcontrole mislukt','Controleer modelbestanden en stuurprogramma met <code>make stems</code>.',true];
    if(!s)return ['Geen contact','Controleer met <code>make stems</code> of de dienst draait en het token klopt.',true];
    if(s.model==='checking'||s.model==='pending'&&s.device)return ['Opstarten','De modelcontrole moet nog slagen.'];
    if(s.scratch_blocked)return ['Werkruimte','Controleer vrije ruimte en toegang tot de werkmap van de verwerker.',true];
    if(low)return ['Schijf vol','Maak ruimte vrij op de server. De wachtrij blijft bewaard.',true];
    if(s.active)return ['Bezig',`${deviceName(s.device)} · ${Math.round(s.progress*100)}% verwerkt.`];
    if(q?.failed)return ['Mislukt','Controleer de oorzaak. Probeer actuele taken opnieuw in de wachtrij.',true];
    if(!s.device)return ['Wacht op capaciteit','Bekijk de belasting per apparaat. De verwerker wacht op een rustig moment.'];
    if(!q?.queued&&!q?.running)return ['In rust','Geen taken die nu in aanmerking komen. Controleer bij onverwachte stilte het bereik en de bandinstellingen.'];
    return [s.short?'Alleen korte taken':'Verbonden',s.short?'Nu alleen opnames tot 10 minuten.':''];
  };
  const models:Record<string,string>={pending:'Nog niet gestart',checking:'Controle loopt',missing:'Bestand ontbreekt',failed:'Controle mislukt',ready:'Gecontroleerd'};
  const scope=w?.workspace?(band||'Band '+w.workspace):w?'Alle bands volgens hun instellingen':'Niet vastgesteld';
  return heading('Partijen',state(),'Scheidt opnames lokaal in zang en instrumenten.')
    +`<dl>${fact('Bereik',scope)}${contact(w)}
      ${fact('Toegang',w?'Lokaal token zonder vervaldatum':'Geen lokale koppeling')}
      ${fact('Modellen',models[w?.model||'']||'Niet gemeld')}
      ${s?fact('Apparaten',s.devices?.map(d=>deviceName(d.id)+(d.reason==='disabled'?' (meting)':'')).join(', ')||'Niet gemeld'):''}
      ${q?backlog(q.queued,q.running,q.failed):''}</dl>
    <div class="admrow">${q?jump('admStems','Belasting'):''}${jump('admPartPolicy','Instellingen')}${jobs('parts','Partijentaken')}</div>`;
}

export function storageCard(data:PlacementReport,size:(n:number)=>string) {
  const {worker:w,transfers:t}=data;
  const failed=t.access+t.checksum+t.target+t.generation+t.other;
  const state=():State=>{
    if(!w)return ['Niet gekoppeld',data.s3?'De server gebruikt een rechtstreekse S3-koppeling.':'Controleer een geplande koppeling met <code>make storage ACTION=plan</code>.'];
    if(w.revoked)return ['Ingetrokken','Toegang is ingetrokken. Laat de machinebeheerder de koppeling opnieuw instellen.',true];
    if(!w.enabled)return ['Uitgeschakeld','Controleer de koppeling met <code>make storage</code>.'];
    if(w.expires&&w.expires*1000<=Date.now())return ['Verlopen','Vernieuw beide certificaten met <code>make storage ACTION=renew</code>.',true];
    if(!w.connected)return [w.seen?'Contact verlopen':'Geen contact','Controleer de verbinding en certificaten met <code>make storage</code>.',true];
    if(!w.healthy)return ['Opslag onbereikbaar','Controleer de gekoppelde schijven en toegang tot de opslagmap.',true];
    if(w.missing)return ['Bestanden ontbreken','Controleer de inventaris en herstel de ontbrekende kopieën.',true];
    if(!w.ready)return ['Controle bezig','Wacht op de inventariscontrole.'];
    if(failed)return ['Kopiëren mislukt','Controleer de bestemming en probeer actuele taken opnieuw.',true];
    if(w.expires&&w.expires*1000<Date.now()+30*86400000)return ['Verloopt binnenkort','Controleer vernieuwing van de certificaten bij Opslag.',true];
    return ['Verbonden',''];
  };
  const n=data.bands.filter(b=>(b.override||data.default).includes('s3')).length;
  return heading('Opslagwerker',state(),'Bewaart en controleert originelen en partijen. Akkoord bepaalt de toegang.')
    +`<dl>${fact('Bereik',w?`${n} van ${data.bands.length} bands · ook privéopnames`:'Geen werker')}
      ${contact(w)}${fact('Toegang',w?.revoked?'Ingetrokken':w?.trust?'Wederzijdse TLS · tot '+new Date(w.expires*1000).toLocaleDateString('nl-NL'):'Niet vastgesteld')}
      ${w?.healthy?fact('Schijf',size(w.free)+' vrij'):''}
      ${w?fact('Bestanden',w.encrypted?'Versleuteld door Akkoord':'Onversleuteld bij de werker'):''}
      ${backlog(t.queued+t.waiting,t.running,failed)}</dl>
    <div class="admrow">${jump('admStorage',w?'Opslag en vertrouwen':'Opslag instellen')}${jobs('storage','Opslagtaken')}</div>`;
}
