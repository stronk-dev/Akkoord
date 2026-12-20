// Beheer → Machines: what the old role cards knew, kept as two states
// that the new page shows in place. partsState is the Partijen row of the
// machine that makes them (its model and device check); storageState is the
// status line of "Opslag van opnames" under Verplaatsen. Both read the
// existing server snapshots and never replace an open preview.
import { deviceName, type StemInfo } from './stemload.ts';

export interface PlacementBand { id:number; band:string; override:string; Total:number; Local:number; Remote:number; Failed:number;
  OriginalBytes:number; RemoteBytes:number; LocalBytes:number;
  Sets:number; LocalSets:number; RemoteSets:number; PartBytes:number; LocalPartBytes:number; RemotePartBytes:number;
  Media?:number; LocalMedia?:number; RemoteMedia?:number; KeptMedia?:number; MediaBytes?:number; LocalMediaBytes?:number; RemoteMediaBytes?:number }
export interface StorageWorker {
  version?:string; machine?:string; name?:string; enabled:boolean; connected:boolean; healthy:boolean; ready:boolean; revoked:boolean; session?:string;
  encrypted:boolean; remote_only:boolean; seen:number;
  free:number; used:number; cache:number; limit:number; missing:number; unknown:number;
}

export interface PlacementReport {
  worker?:StorageWorker;
  space: { known:boolean; free:number; reserve:number; pending:number; paused:boolean };
  transfers: { queued:number; waiting:number; running:number; access:number; checksum:number; target:number; generation:number; other:number };
  default:string; s3:boolean; foreign:number; pending_delete:number; bands:PlacementBand[] }

export interface Placement { kind:string; mode:'app'|'auto'|'worker'; fallback_s:number; rev:number; queued:number; leased:number; failed:number }
export interface JobPlacement { kinds:(Placement&{machines?:string[]})[]; worker:string[]; local?:string[]; supported:string[]; names?:Record<string,string> }
interface Disk { total?:number; path?:string; bytes:number; free?:number }
export interface ServerInfo extends StemInfo {
  version:string; go:string; started:number; uptime:number; ffmpeg:boolean; db:Disk; recordings:Disk; media:Disk;
  backup:{ configured:boolean; machine?:string; at?:number; age?:number; stale?:boolean; missing?:boolean; stale_after:number };
  bands?:{ id:number; name:string }[];
}

export const workerCSS=`
#admMove{display:grid;grid-template-columns:minmax(0,1fr);gap:12px;min-width:0}
#admMove .admworkerhint,#admMachines .admworkerhint{display:block;line-height:1.5;text-wrap:pretty}
#admMove .admworkerhint.warn,#admMachines .admworkerhint.warn{border-left:3px solid var(--accent-text);padding-left:10px}
#admMove code,#admMachines code{display:inline-block;max-width:100%;white-space:normal;overflow-wrap:anywhere;font-size:.92em}
#admMove [role=alert]{color:var(--accent-text)}
@container admin (max-width:620px){ #admMove button,#admMove select{min-height:44px} }
`;

type State=[label:string,action:string,warning?:boolean];

/** The Partijen machine's state, for its Partijen row: [label, what to do, needs attention]. */
export function partsState(h:ServerInfo|null|undefined, placement?:PlacementReport|null):State {
  if(!h)return ['Onbekend','Status laden lukte niet.',true];
  const {stems:s,stems_worker:w,stems_queue:q}=h;
  if(!w)return ['Geen contact','Nog geen bericht van de machine. Controleer of <code>akkoord-machine</code> draait.',true];
  if(w.paused)return ['Gepauzeerd',''];
  if(w.stale)return ['Contact verlopen','Al 90 seconden geen bericht. Controleer of <code>akkoord-machine</code> draait.',true];
  if(w.model==='missing')return ['Model ontbreekt','Controleer de installatie en herstel de modelbestanden op de machine vóór je opnieuw start.',true];
  if(w.model==='failed')return ['Modelcontrole mislukt','Controleer modelbestanden en stuurprogramma op de machine.',true];
  if(!s)return ['Geen contact','Controleer of <code>akkoord-machine</code> draait.',true];
  if(s.model==='checking'||s.model==='pending'&&s.device)return ['Opstarten','De modelcontrole moet nog slagen.'];
  if(s.scratch_blocked)return ['Werkruimte','Controleer vrije ruimte en toegang tot de werkmap van deze machine.',true];
  if(placement?.space.paused)return ['Schijf vol','Maak ruimte vrij op de server. De wachtrij blijft bewaard.',true];
  if(s.active)return ['Bezig',`${deviceName(s.device)} · ${Math.round(s.progress*100)}% verwerkt.`];
  if(q?.failed)return ['Mislukt','Controleer de oorzaak. Probeer actuele taken opnieuw in de wachtrij.',true];
  if(!s.device)return ['Wacht op capaciteit','Bekijk de belasting per apparaat onder Details.'];
  if(!q?.queued&&!q?.running)return ['In rust',''];
  return [s.short?'Alleen korte taken':'Klaar',s.short?'Nu alleen opnames tot 10 minuten.':''];
}

/** The machine that keeps copies of recordings, as one state for the
 *  storage box: [label, what to do, needs attention]. */
export function storageState(data:PlacementReport|null|undefined):State {
  if(!data)return ['Onbekend','Opslagstatus laden lukte niet.',true];
  const {worker:w,transfers:t}=data;
  const failed=t.access+t.checksum+t.target+t.generation+t.other;
  if(!w)return ['Geen machine',data.s3?'De server gebruikt een rechtstreekse S3-koppeling.':'Opnames staan alleen op deze server.'];
  if(!w.machine)return ['Geen machine','Opnames staan alleen op deze server. Wil je ze ook of alleen op een eigen machine, kies dan Kopie hier of Alleen hier bij Opnames op de kaart van die machine.'];
  if(!w.enabled)return ['Uitgeschakeld','Opslag op een machine staat uit in de opslaginstellingen van deze server.'];
  if(!w.connected)return [w.seen?'Contact verlopen':'Geen contact',`Controleer of <code>akkoord-machine</code> op ${w.name||'de machine'} draait.`,true];
  if(!w.healthy)return ['Opslag onbereikbaar','Lokale opnames blijven beschikbaar. Kopiëren gaat verder zodra de opslag terug is. Controleer de gekoppelde schijven en toegang tot de opslagmap.',true];
  if(w.missing)return ['Bestanden ontbreken',`${w.missing} ontbrekende kopieën. Controleer de schijven. Opruimen wacht op de controle.`,true];
  if(!w.ready)return ['Controle bezig','Wacht op de inventariscontrole.'];
  if(failed)return ['Kopiëren mislukt','Controleer de bestemming en probeer actuele taken opnieuw.',true];
  return ['Verbonden',''];
}
