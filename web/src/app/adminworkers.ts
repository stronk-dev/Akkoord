import type { SealReport } from './adminseal.ts';
import { t as uiText } from './i18n.ts';
// Beheer → Machines: what the old role cards knew, kept as two states
// that the new page shows in place. partsState is the Sporen row of the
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
  default:string; s3:boolean; foreign:number; pending_delete:number; bands:PlacementBand[];
  encryption?:SealReport; encryption_s3?:SealReport;
  // Both stores at once (M65, adminstores.ts).
  both?:boolean; store_default?:string; store_bands?:Record<string,string>;
  s3_copies?:{id:number; remote:number; remote_bytes:number; remote_sets:number; remote_part_bytes:number; remote_media:number; remote_media_bytes:number}[] }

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

/** The Sporen machine's state, for its Sporen row: [label, what to do, needs attention]. */
export function partsState(h:ServerInfo|null|undefined, placement?:PlacementReport|null):State {
  if(!h)return [uiText('uiBeheer.onbekend'),uiText('uiBeheer.statusLadenLukteNiet'),true];
  const {stems:s,stems_worker:w,stems_queue:q}=h;
  if(!w)return [uiText('uiBeheer.geenContact'),uiText('uiBeheer.nogGeenBerichtMachineDraait',{cmd:'<code>akkoord-machine</code>'}),true];
  if(w.paused)return ['Gepauzeerd',''];
  if(w.stale)return [uiText('uiBeheer.contactVerlopen'),uiText('uiBeheer.al90SecondenMachineDraait',{cmd:'<code>akkoord-machine</code>'}),true];
  if(w.model==='missing')return [uiText('uiOpnames.modelOntbreekt'),uiText('uiBeheer.controleerDeInstallatieEnHerstel'),true];
  if(w.model==='failed')return [uiText('uiBeheer.modelcontroleMislukt'),uiText('uiBeheer.controleerModelbestandenEnStuurprogrammaOp'),true];
  if(!s)return [uiText('uiBeheer.geenContact'),uiText('uiBeheer.controleerOfDraait',{cmd:'<code>akkoord-machine</code>'}),true];
  if(s.model==='checking'||s.model==='pending'&&s.device)return [uiText('uiBeheer.opstarten'),uiText('uiBeheer.deModelcontroleMoetNogSlagen')];
  if(s.scratch_blocked)return [uiText('uiBeheer.werkruimte'),uiText('uiBeheer.controleerVrijeRuimteEnToegang'),true];
  if(placement?.space.paused)return [uiText('copy.fullDisk'),uiText('copy.freeSpace'),true];
  if(s.active)return [uiText('uiBeheer.bezig2'),`${deviceName(s.device)} · ${uiText('copy.processed', {progress: Math.round(s.progress*100)})}`];
  if(q?.failed)return [uiText('uiLiedjes.mislukt'),uiText('uiBeheer.controleerDeOorzaakProbeerActuele'),true];
  if(!s.device)return [uiText('uiBeheer.wachtOpCapaciteit'),uiText('uiBeheer.bekijkDeBelastingPerApparaat')];
  if(!q?.queued&&!q?.running)return [uiText('copy.idle'),''];
  return [s.short?uiText('uiOpnames.alleenKorteTaken'):uiText('uiBeheer.klaar'),s.short?uiText('uiBeheer.nuAlleenOpnamesTot10'):''];
}

/** The machine that keeps copies of recordings, as one state for the
 *  storage box: [label, what to do, needs attention]. */
export function storageState(data:PlacementReport|null|undefined):State {
  if(!data)return [uiText('uiBeheer.onbekend'),uiText('uiBeheer.opslagstatusLadenLukteNiet'),true];
  const {worker:w,transfers:t}=data;
  const failed=t.access+t.checksum+t.target+t.generation+t.other;
  if(!w)return [uiText('uiBeheer.geenMachine'),data.s3?uiText('uiBeheer.deServerGebruiktEenRechtstreekse'):uiText('uiBeheer.opnamesStaanAlleenOpDeze')];
  if(!w.machine)return [uiText('uiBeheer.geenMachine'),uiText('uiBeheer.opnamesStaanAlleenOpDeze2')];
  if(!w.enabled)return [uiText('uiBeheer.uitgeschakeld'),uiText('uiBeheer.opslagOpEenMachineStaat')];
  if(!w.connected)return [w.seen?uiText('uiBeheer.contactVerlopen'):uiText('uiBeheer.geenContact'),uiText('uiBeheer.controleerOfDraaitOp',{cmd:'<code>akkoord-machine</code>',name:w.name||uiText('adminMsg.machine')}),true];
  if(!w.healthy)return [uiText('uiBeheer.opslagOnbereikbaar'),uiText('uiBeheer.lokaleOpnamesBlijvenBeschikbaarKopieren'),true];
  if(w.missing)return [uiText('uiBeheer.bestandenOntbreken'),`${w.missing} ${uiText('uiBeheer.ontbrekendeKopieenControleerDeSchijven')}`,true];
  if(!w.ready)return [uiText('uiBeheer.controleBezig'),uiText('uiBeheer.wachtOpDeInventariscontrole')];
  if(failed)return [uiText('uiBeheer.kopierenMislukt'),uiText('uiBeheer.controleerDeBestemmingEnProbeer'),true];
  return ['Verbonden',''];
}
