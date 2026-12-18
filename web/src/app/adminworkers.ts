// Beheer → Machines: one card per machine (this server, the processing
// machine and the storage machine), read from the existing server snapshots.
// The cards never hold job capabilities, never issue host commands and never
// replace an open placement or storage preview: those keep their own boxes.
import { esc } from './core.ts';
import { icon } from './icons.ts';
import { path } from './adminlists.ts';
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

export interface Placement { kind:string; mode:'app'|'auto'|'worker'; fallback_s:number; rev:number; queued:number; leased:number; failed:number }
export interface JobPlacement { kinds:Placement[]; worker:string[]; local?:string[]; supported:string[] }
interface Disk { total?:number; path?:string; bytes:number; free?:number }
export interface ServerInfo extends StemInfo {
  version:string; go:string; started:number; uptime:number; ffmpeg:boolean; db:Disk; recordings:Disk; media:Disk;
  backup:{ configured:boolean; at?:number; age?:number; stale?:boolean; missing?:boolean; stale_after:number };
  bands?:{ id:number; name:string }[];
}
export interface CatalogueWhere { where:'local'|'worker'|'off'; pending?:'local'|'worker'; offered:boolean; paired:boolean }
/** Everything the Machines page reads. undefined = not loaded yet, null = loading failed. */
export interface MachineFacts {
  health?:ServerInfo|null; placement?:PlacementReport|null; jobs?:JobPlacement|null; catalogue?:CatalogueWhere|null;
}
type Label = (kind:string)=>string;

export const workerCSS=`
#admMachines,#admWhere,#admRuns{display:grid;grid-template-columns:minmax(0,1fr);gap:12px;min-width:0}
#admMachines .admcard{min-width:0}
.admmachine{display:grid;gap:10px;min-width:0}
.admpanel>section#admWhere{background:none;border:0;padding:4px 0}
#admLoad{display:grid;gap:12px;border-top:1px solid var(--line);padding-top:10px;min-width:0}
#admMachines :is(article,.admmachine,[data-trust])>dl{display:grid;grid-template-columns:auto minmax(0,1fr);margin:0;gap:6px 12px;line-height:1.45}
#admMachines :is(article,.admmachine,[data-trust])>dl>dd{margin:0;font-variant-numeric:tabular-nums}
#admMachines :is(button,h3){min-height:40px}
#admMachines .admworkerhint{display:block;line-height:1.5;text-wrap:pretty}
#admMachines .admworkerhint.warn{border-left:3px solid var(--accent-text);padding-left:10px}
#admMachines code{display:inline-block;max-width:100%;white-space:normal;overflow-wrap:anywhere;font-size:.92em}
#admMachines .admPin{display:block;margin-block:4px;user-select:all}
#admMachines [data-trust] summary{cursor:pointer;min-height:40px;line-height:1.55;padding-block:9px;font-weight:600}
#admMachines [role=alert]{color:var(--accent-text)}
#admMachines .admjump{min-height:40px}
.admwhere:first-child{border-top:0}
.admwhere{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.4fr);gap:4px 16px;align-items:start;padding:10px 0;border-top:1px solid var(--line)}
.admwhere>div{display:grid;gap:2px;min-width:0}
.admwhere a{justify-self:start}
@container admin (max-width:620px){
 .admwhere{grid-template-columns:minmax(0,1fr)}
 #admMachines button,#admMachines .admjump,#admJobs select{min-height:44px}
}
`;

const fact=(title:string,value:string)=>`<dt class="small">${title}</dt><dd>${value}</dd>`;
const when=(t?:number)=>t?new Date(t*1000).toLocaleString('nl-NL',{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit'}):'';
const contact=(s?:{seen?:number;version?:string})=>fact('Contact',s?.seen?esc(when(s.seen)):'Niet waargenomen')+fact('Versie',esc(s?.version||'Niet gemeld'));
const jump=(id:string,label:string)=>`<button type="button" class="sm" data-jump="${id}">${label}</button>`;
const go=(tab:'server',focus:string,label:string,extra:Record<string,string>={})=>`<a class="admjump" href="${esc(path(tab,{focus,...extra}))}">${label}</a>`;
const backlog=(waiting:number,running:number,failed:number)=>fact('Taken',`${waiting} in de wacht · ${running} bezig · ${failed} mislukt`);
const list=(items:string[],none:string)=>esc(items.length?items.join(' · '):none);
type State=[label:string,action:string,warning?:boolean];

function heading(name:string,ic:string,[label,action,warn]:State,capability:string) {
  return `<div class="admrow"><h3 class="grow">${icon(ic)} ${name}</h3>
    <span class="admpill${warn?' warn':''}">${esc(label)}</span></div>
    <p class="small">${capability}</p>${action?`<p class="admworkerhint${warn?' warn':''}">${action}</p>`:''}`;
}

// Kinds a machine does now, from the job placement: the processing machine
// takes the kinds it offers unless they are pinned here; this server does
// everything else and is the fallback.
function duties(j:JobPlacement|null|undefined,label:Label) {
  const kinds=j?.kinds||[];
  const remote=kinds.filter(p=>p.mode!=='app'&&j!.supported.includes(p.kind)&&j!.worker.includes(p.kind));
  const here=kinds.filter(p=>!remote.includes(p)||p.mode==='auto');
  return {remote:remote.map(p=>label(p.kind)),here:here.map(p=>label(p.kind)+(p.mode==='auto'&&remote.includes(p)?' (terugval)':''))};
}

/** The one state per machine: [pill, what to do, needs attention]. */
export function machineState(machine:'server'|'processing'|'storage',f:MachineFacts):State {
  if(machine==='server') {
    const h=f.health;
    if(!h)return ['Onbekend','Serverstatus laden lukte niet.',true];
    return h.ffmpeg?['Draait','']:['Draait','Zonder ffmpeg maakt deze server geen golfvormen, luisterkopieën of videokopieën.',true];
  }
  if(machine==='processing') {
    const h=f.health;
    if(!h)return ['Onbekend','Status laden lukte niet.',true];
    const {stems:s,stems_worker:w,stems_queue:q}=h;
    if(!w&&!q)return ['Niet gekoppeld','Controleer de lokale installatie met <code>make stems</code>.'];
    if(w?.paused)return ['Gepauzeerd','Gepauzeerd op de machine zelf. Controleer het bereik met <code>make stems</code>. Hervat met <code>make stems ACTION=resume</code>.'];
    if(w?.stale)return ['Contact verlopen','Al 90 seconden geen bericht. Controleer de dienst en het lokale token met <code>make stems</code>.',true];
    if(w?.model==='missing')return ['Model ontbreekt','Controleer de installatie en herstel de modelbestanden vóór je opnieuw start.',true];
    if(w?.model==='failed')return ['Modelcontrole mislukt','Controleer modelbestanden en stuurprogramma met <code>make stems</code>.',true];
    if(!s)return ['Geen contact','Controleer met <code>make stems</code> of de dienst draait en het token klopt.',true];
    if(s.model==='checking'||s.model==='pending'&&s.device)return ['Opstarten','De modelcontrole moet nog slagen.'];
    if(s.scratch_blocked)return ['Werkruimte','Controleer vrije ruimte en toegang tot de werkmap van deze machine.',true];
    if(f.placement?.space.paused)return ['Schijf vol','Maak ruimte vrij op de server. De wachtrij blijft bewaard.',true];
    if(s.active)return ['Bezig',`${deviceName(s.device)} · ${Math.round(s.progress*100)}% verwerkt.`];
    if(q?.failed)return ['Mislukt','Controleer de oorzaak. Probeer actuele taken opnieuw in de wachtrij.',true];
    if(!s.device)return ['Wacht op capaciteit','Bekijk de belasting per apparaat. De machine wacht op een rustig moment.'];
    if(!q?.queued&&!q?.running)return ['In rust','Geen taken die nu in aanmerking komen. Controleer bij onverwachte stilte het bereik en de bandinstellingen.'];
    return [s.short?'Alleen korte taken':'Verbonden',s.short?'Nu alleen opnames tot 10 minuten.':''];
  }
  const data=f.placement;
  if(!data)return ['Onbekend','Opslagstatus laden lukte niet.',true];
  const {worker:w,transfers:t}=data;
  const failed=t.access+t.checksum+t.target+t.generation+t.other;
  if(!w)return ['Niet gekoppeld',data.s3?'De server gebruikt een rechtstreekse S3-koppeling.':'Controleer een geplande koppeling met <code>make storage ACTION=plan</code>.'];
  if(w.revoked)return ['Ingetrokken','Toegang is ingetrokken. Laat de machinebeheerder de koppeling opnieuw instellen.',true];
  if(!w.enabled)return ['Uitgeschakeld','Controleer de koppeling met <code>make storage</code>.'];
  if(w.expires&&w.expires*1000<=Date.now())return ['Verlopen','Vernieuw beide certificaten met <code>make storage ACTION=renew</code>.',true];
  if(!w.connected)return [w.seen?'Contact verlopen':'Geen contact','Controleer de verbinding en certificaten met <code>make storage</code>.',true];
  if(!w.healthy)return ['Opslag onbereikbaar','Lokale opnames blijven beschikbaar. Kopiëren gaat verder zodra de opslag terug is. Controleer de gekoppelde schijven en toegang tot de opslagmap.',true];
  if(w.missing)return ['Bestanden ontbreken',`${w.missing} ontbrekende kopieën. Controleer de schijven. Opruimen wacht op de controle.`,true];
  if(!w.ready)return ['Controle bezig','Wacht op de inventariscontrole.'];
  if(failed)return ['Kopiëren mislukt','Controleer de bestemming en probeer actuele taken opnieuw.',true];
  if(w.expires&&w.expires*1000<Date.now()+30*86400000)return ['Verloopt binnenkort','Vernieuw de koppeling binnen 30 dagen met <code>make storage ACTION=renew</code> op de beheermachine.',true];
  return ['Verbonden',''];
}

export function serverCard(f:MachineFacts,label:Label,size:(n:number)=>string,ago:(s:number)=>string) {
  const h=f.health;
  if(!h)return heading('Deze server','device',machineState('server',f),'De server waarop Akkoord draait.');
  const {here}=duties(f.jobs,label);
  const keeps=['database en sleutels','uploads','opnames','foto’s en video’s','afgeleide bestanden'];
  if(f.catalogue?.where==='local')keeps.push('catalogus');
  const disk=h.recordings.free!=null?`${size(h.recordings.free)} vrij${h.recordings.total?' van '+size(h.recordings.total):''}`:'Onbekend';
  return heading('Deze server','device',machineState('server',f),'De server waarop Akkoord draait. Alles werkt ook met alleen deze machine.')
    +`<dl>${fact('Versie',esc(h.version))}${fact('Draait',`${ago(h.uptime)} · ffmpeg ${h.ffmpeg?'aan':'uit'}`)}
      ${fact('Schijf',esc(disk))}
      ${fact('Bewaart',list(keeps,''))}
      ${fact('Maakt',list(f.jobs?here:[],f.jobs===undefined?'Laden…':'Niets'))}</dl>
    <div class="admrow">${go('server','admHealth','Status')}</div>`;
}

export function processingCard(f:MachineFacts,label:Label,band?:string) {
  const h=f.health;
  if(!h)return heading('Bewerkingsmachine','wave',machineState('processing',f),'Maakt Partijen en, als je dat kiest, golfvormen en kopieën.');
  const {stems:s,stems_worker:w,stems_queue:q}=h;
  const models:Record<string,string>={pending:'Nog niet gestart',checking:'Controle loopt',missing:'Bestand ontbreekt',failed:'Controle mislukt',ready:'Gecontroleerd'};
  const scope=w?.workspace?(band||'Band '+w.workspace):w?'Alle bands volgens hun instellingen':'Niet vastgesteld';
  const offers=[...(w||q?['Partijen maken']:[]),...(f.jobs?.worker||[]).map(label)];
  const does=[...(q?['Partijen maken']:[]),...duties(f.jobs,label).remote];
  return heading('Bewerkingsmachine','wave',machineState('processing',f),'Scheidt opnames in zang en instrumenten en kan golfvormen en kopieën overnemen.')
    +`<dl>${fact('Biedt',list(offers,'Niets'))}${fact('Doet',list(does,'Niets'))}
      ${fact('Bereik',esc(scope))}${contact(w)}
      ${fact('Toegang',w?'Lokaal token zonder vervaldatum':'Geen lokale koppeling')}
      ${fact('Modellen',models[w?.model||'']||'Niet gemeld')}
      ${s?fact('Apparaten',s.devices?.map(d=>deviceName(d.id)+(d.reason==='disabled'?' (meting)':'')).join(', ')||'Niet gemeld'):''}
      ${q?backlog(q.queued,q.running,q.failed):''}</dl>
    <div class="admrow">${go('server','admPartPolicy','Partijen per band')}${go('server','admJobs','Partijentaken',{kind:'parts'})}</div>`;
}

export function storageCard(f:MachineFacts,size:(n:number)=>string) {
  const data=f.placement;
  if(!data)return heading('Opslagmachine','archive',machineState('storage',f),'Bewaart kopieën van opnames en Partijen.');
  const {worker:w,transfers:t}=data;
  const failed=t.access+t.checksum+t.target+t.generation+t.other;
  const n=data.bands.filter(b=>(b.override||data.default).includes('s3')).length;
  const offers=w?['Opnames en Partijen bewaren',...(f.catalogue?.offered?['Catalogus bijhouden']:[])]:[];
  const does=w?[...(n?['Bewaart opnames']:[]),...(f.catalogue?.where==='worker'?['Houdt de catalogus bij']:[])]:[];
  const expiring=!!w?.expires&&w.expires<Date.now()/1000+30*86400;
  const expired=!!w?.expires&&w.expires<=Date.now()/1000;
  const day=(t:number)=>new Date(t*1000).toLocaleString('nl-NL',{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'});
  const protection=w?.encrypted?'Akkoord versleutelt de bestanden vóór verzending.':'De opslagbeheerder kan de bestanden beluisteren, ook privéopnames.';
  return heading('Opslagmachine','archive',machineState('storage',f),'Bewaart en controleert kopieën van originelen en Partijen. Akkoord bepaalt de toegang.')
    +`<dl>${fact('Biedt',list(offers,'Niets'))}${fact('Doet',list(does,'Niets'))}
      ${fact('Bereik',w?`${n} van ${data.bands.length} bands · ook privéopnames`:'Geen machine')}
      ${contact(w)}${fact('Toegang',w?.revoked?'Ingetrokken':w?.trust?'Wederzijdse TLS · tot '+new Date(w.expires*1000).toLocaleDateString('nl-NL'):'Niet vastgesteld')}
      ${w?.healthy?fact('Schijf',`${size(w.free)} vrij · ${size(w.used)} in gebruik`)+fact('Lokale cache',size(w.cache)+' / '+size(w.limit)):''}
      ${w?fact('Bestanden',w.encrypted?'Versleuteld door Akkoord':'Onversleuteld op de machine'):''}
      ${backlog(t.queued+t.waiting,t.running,failed)}</dl>
    ${w?.unknown?`<p class="small">${w.unknown} onbekende bestanden blijven staan.</p>`:''}
    ${w?`<p class="small" data-protection>${protection}</p>`:''}
    ${w?.trust?`<details data-trust ${expiring?'open':''}>
      <summary>Vertrouwen en certificaten · ${expired?'verlopen':'geldig tot '+day(w.expires)}</summary>
      <p class="small">${w.connected?'Verbonden met wederzijdse controle via TLS 1.3.':'Geen actieve verbinding.'} Akkoord accepteert alleen het gekoppelde certificaat vanaf het ingestelde adres.</p>
      <dl>${fact('Akkoord tot',day(w.trust.app_expires))}${fact('Machine tot',day(w.trust.worker_expires))}</dl>
      <p class="small">Vingerafdruk machine (SHA-256)<code class="admPin">${esc(w.trust.fingerprint)}</code>Vergelijk met <code>worker_sha256</code> in <code>make storage</code>.</p>
      <p class="small">Bij een gekoppelde uitrol vernieuwt Akkoord beide certificaten zodra er minder dan 30 dagen over zijn. Zonder uitrol kun je <code>make storage ACTION=renew</code> inplannen op de beheermachine.</p>
    </details>`:''}
    <div class="admrow">${jump('admStorage',w?'Waar opnames staan':'Opslag instellen')}${go('server','admJobs','Opslagtaken',{kind:'storage'})}
      ${w?.session?'<button type="button" class="sm" data-revoke>Toegang intrekken</button>':''}</div>`;
}

// "Wat staat waar": one line per kind of data, with where it lives now.
// The controls that change it are the storage and catalogue boxes below.
export function whereRows(f:MachineFacts,size:(n:number)=>string,ago:(s:number)=>string) {
  const s=f.placement, h=f.health, c=f.catalogue;
  const policy:Record<string,string>={local:'Op deze server','local+s3':s?.worker?'Hier + kopie op de opslagmachine':'Hier + kopie in S3',
    s3:s?.worker?'Alleen op de opslagmachine':'Alleen in S3','s3+local':'S3 + kopie hier'};
  const recordings=s===undefined?'Laden…':!s?'Onbekend':policy[s.default]||s.default;
  const own=s?s.bands.filter(b=>b.override).length:0;
  const catalogue=c===undefined?'Laden…':!c?'Onbekend':c.pending==='worker'?'Wordt gebouwd op de opslagmachine':c.pending==='local'?'Wordt weer op deze server gebouwd':
    c.where==='worker'?'Op de opslagmachine':c.where==='off'?'Uit · kies een plek':'Op deze server';
  const b=h?.backup;
  const backup=h===undefined?'Laden…':!b?'Onbekend':!b.configured?'Niet ingesteld':b.missing?'Nog nooit gemeld':`Laatste ${ago(b.age??0)} geleden${b.stale?' · te oud':''}`;
  const row=(id:string,title:string,help:string,value:string,action='')=>`<div class="admwhere" data-where="${id}">
    <div><b>${title}</b><span class="small">${help}</span></div><div><span data-value>${esc(value)}</span>${action}</div></div>`;
  return row('recordings','Opnames en Partijen','Originelen en Partijen. Luisterkopieën blijven op deze server.',
      recordings+(own?` · ${own} ${own===1?'band':'bands'} met eigen keuze`:''),jump('admStorage','Wijzigen'))
    +row('media','Foto’s en video’s','Originelen en afgeleide bestanden.',h?`Op deze server · ${size(h.media.bytes)}`:'Op deze server')
    +row('catalogue','Catalogus','De zoekindex voor liedjes en akkoorden.',catalogue,jump('admCatWhere','Wijzigen'))
    +row('backups','Back-ups','Van de database, opnames en media, buiten Akkoord.',backup,go('server','admBackup','Back-up bekijken'))
    +row('server','Database, sleutels, uploads en afgeleide bestanden','Blijven altijd hier.','Op deze server');
}

export function machinesLayout() {
  return `<section id="admMachines" aria-labelledby="admMachinesH"><div class="admheading"><h3 id="admMachinesH">${icon('device')} Machines</h3>
      <p class="small">Waar Akkoord draait, wat elke machine bewaart en wat ze maakt. Alles werkt ook met alleen deze server. Momentopname; opdrachten zijn voor de beheermachine.</p></div>
      <div class="admgrid"><article class="admcard" id="admThis">Deze server controleren…</article>
      <article class="admcard" id="admCompute"><div class="admmachine" data-summary>Bewerkingen controleren…</div><div id="admLoad" hidden></div></article>
      <article class="admcard" id="admMirror">Opslag controleren…</article></div>
      <section class="admcard" id="admLinked" aria-live="polite"><p class="small">Gekoppelde machines laden…</p></section></section>
    <section id="admWhere" aria-labelledby="admWhereH"><h3 id="admWhereH">${icon('archive')} Wat staat waar</h3><div class="admcard" data-where-rows></div>
      <section class="admcard" id="admStorage"></section><section class="admcard" id="admCatWhere" aria-live="polite"></section></section>
    <section class="admcard" id="admRuns"><div class="admrow"><h3 class="grow">${icon('list')} Wat draait waar</h3>${go('server','admJobs','Alle taken in Verwerking')}</div>
      <div id="admPlacement" class="admplacement"></div></section>`;
}
