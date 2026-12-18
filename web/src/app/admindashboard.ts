import { esc, type ApiRes } from './core.ts';
import { journeys, type Journey, type SetupFacts, type SetupState } from './serversetup.ts';
import { icon } from './icons.ts';
import { link, path, type Tab } from './adminlists.ts';
import { netCheck, netCheckStyle } from './netcheckview.ts';

export interface Attention {
  open_requests:number; open_reports:number; open_problems:number; held_invites:number; open_plan_requests?:number;
  attention: { failed_jobs:number; offline_workers?:string[]; stale_backup:boolean; disks?:string[] };
}
interface Check {
  ffmpeg:boolean; stems_worker?:{paused?:boolean;model?:string;stale?:boolean}; version:string; uptime:number; ffmpeg:boolean; backup:{configured:boolean;stale?:boolean;missing?:boolean};
}
interface About { about: { operator_name:string; operator_contact:string } }
interface Placement { default:string; s3:boolean; worker?:{healthy:boolean;revoked:boolean} }
type Fetch = <T>(method:string,path:string,body?:unknown)=>Promise<ApiRes<T>>;

function tasks(o: Attention) {
  const a = o.attention;
  const disks:Record<string,string> = {db:'Database',recordings:'Opnames',media:'Foto’s en video’s'};
  return [
    {n:o.open_requests,title:'Bandaanvragen',url:path('mensen',{view:'aanvragen',category:'open'})},
    {n:o.open_plan_requests||0,title:'Planaanvragen',url:path('plannen',{focus:'admPlanReqs'})},
    {n:o.held_invites,title:'Uitnodigingen controleren',url:path('mensen',{view:'uitnodigingen'})},
    {n:o.open_reports,title:'Meldingen beoordelen',url:path('moderatie',{view:'meldingen',category:'open'})},
    {n:o.open_problems,title:'Problemen uitzoeken',url:path('moderatie',{view:'problemen',category:'open'})},
    {n:a?.failed_jobs,title:'Mislukte taken',url:path('server',{focus:'admJobs'})},
    ...(a?.offline_workers || []).map(k=>({n:1,title:(k==='storage'?'Opslagmachine':'Bewerkingsmachine')+' controleren',url:path('machines',{focus:k==='storage'?'admMirror':'admCompute'})})),
    {n:a?.stale_backup?1:0,title:'Back-up controleren',url:path('server',{focus:'admBackup'})},
    ...(a?.disks || []).map(k=>({n:1,title:'Schijf boven 80% · '+(disks[k]||k),url:path('server',{focus:'admDisk-'+k})})),
  ].filter(x=>x.n>0);
}
export const attentionCount = (o:Attention) => tasks(o).reduce((n,t)=>n+t.n,0);
export function count(o:Attention,tab:Tab):number {
  if (tab==='mensen') return o.open_requests + o.held_invites;
  if (tab==='moderatie') return o.open_reports + o.open_problems;
  if (tab==='plannen') return o.open_plan_requests||0;
  if (tab==='machines') return (o.attention?.offline_workers || []).length;
  if (tab==='server') return attentionCount(o)-count(o,'mensen')-count(o,'moderatie')-count(o,'plannen')-count(o,'machines');
  return 0;
}
const STATE:Record<SetupState,string>={aan:'Aan',deels:'Deels',uit:'Uit',onbekend:'Onbekend'};
const NEED:Record<string,string>={sleutel:'sleutel',schijfruimte:'schijfruimte',machine:'machine',instelling:'instelling',serverprogramma:'serverprogramma',netwerk:'netwerk'};
function setup(list:HTMLElement, all:Journey[], open?:boolean) {
  const done=all.filter(j=>j.state==='aan').length;
  list.innerHTML=`<details${(open??done<all.length)?' open':''}><summary><h3>Server inrichten <span class="small">· ${done} van ${all.length} aan</span></h3></summary>
    <p class="small">Per onderdeel wat aan staat, wat ontbreekt en wat daarvoor nodig is. Extra’s zijn optioneel. Afgeleid van de echte instellingen; niets start vanzelf.</p>
    <div class="admsetup">${all.map(j=>`<article class="admcard" data-journey="${j.id}" data-state="${j.state}">
      <div class="admrow"><h4 class="grow">${esc(j.title)}</h4><span class="admpill${j.state==='aan'?'':' warn'}">${STATE[j.state]}</span></div>
      <ul>${j.items.map(i=>`<li data-item="${esc(i.label)}" data-on="${i.on}"${i.optional?' data-optional':''}>${icon(i.on?'check':i.optional?'info':'warn')}
        <div><b>${esc(i.label)}</b>${!i.on&&!i.optional&&i.need?` <span class="small">· nodig: ${NEED[i.need]}</span>`:''}${!i.on&&i.optional?' <span class="small">· extra</span>':''}${i.note?`<div class="small">${esc(i.note)}</div>`:''}</div></li>`).join('')}</ul>
      <a class="btn sm" data-setup-action href="${esc(j.action.to)}">${esc(j.action.label)} ${icon('right')}</a></article>`).join('')}</div></details>`;
}
export async function dashboard(el:HTMLElement,o:Attention & {me:number;config:{push:boolean;public_agenda:boolean};ceilings:{parts:boolean;parts_online:boolean}},adm:Fetch,ago:(s:number)=>string) {
  const items=tasks(o);
  el.innerHTML=`<section id="admSetup" aria-busy="true"><p class="small">Server inrichten laden…</p></section>
    <section class="admcard" id="admNetCheck"><h4>Verbinding testen</h4>
      <p class="small">Probeert één keer elke vaste host die deze server mag bereiken: catalogusbronnen, zoekdiensten en pushdiensten. Er gaat niets over leden of bands mee. Handig als de catalogus of het zoeken niet lukt achter een firewall.</p>
      <div data-netcheck-box></div></section>
    <div class="admrow"><h3 class="grow">${items.length?'Vraagt aandacht':'Alles bijgewerkt'}</h3><button type="button" class="sm" data-refresh>Vernieuwen</button></div>
    <div class="admattention">${items.map(t=>`<a href="${esc(t.url)}"><b>${t.n}</b> ${esc(t.title)} ${icon('right')}</a>`).join('')}</div>
    <p class="small" id="admSummary" role="status">Server controleren…</p>`;
  const [health,info,storage,lookup,catalogue,mail]=await Promise.all([adm<Check>('GET','/api/admin/health'),adm<About>('GET','/api/admin/about'),adm<Placement>('GET','/api/admin/storage'),
    adm<SetupFacts['lookup']>('GET','/api/admin/song-lookup'),adm<SetupFacts['catalogue']>('GET','/api/admin/catalogue'),adm<SetupFacts['mail']>('GET','/api/admin/mail')]);
  if(!el.isConnected)return;
  const summary=el.querySelector('#admSummary')!;
  const list=el.querySelector<HTMLElement>('#admSetup')!;
  list.removeAttribute('aria-busy');
  const facts:SetupFacts={
    lookup:lookup.ok?lookup.j:undefined, catalogue:catalogue.ok?catalogue.j:undefined,
    push:o.config.push, agenda:o.config.public_agenda, mail:mail.ok?mail.j:undefined, about:info.ok?info.j.about:undefined,
    health:health.ok?health.j:undefined, storage:storage.ok?storage.j:undefined,
    parts:{available:o.ceilings.parts,online:o.ceilings.parts_online}, origin:location.origin,
  };
  setup(list,journeys(facts));
  // A finished test marks the journeys whose hosts in use are out of reach.
  netCheck(el.querySelector<HTMLElement>('#admNetCheck [data-netcheck-box]')!,adm,{done:results=>{
    if(!list.isConnected)return;
    setup(list,journeys({...facts,net:results}),list.querySelector('details')?.open);
  }});
  if(!health.ok){summary.textContent='Serverstatus laden lukte niet.';return}
  const h=health.j, s=storage.ok?storage.j:null;
  const w=h.stems_worker;
  const processing=!o.ceilings.parts?'uit':w?.paused?'gepauzeerd':w?.stale?'contact verlopen':w?.model==='missing'?'model ontbreekt':w?.model==='failed'?'modelcontrole mislukt':o.ceilings.parts_online?'verbonden':'machine offline';
  const storageState=s?.worker?s.worker.revoked?'ingetrokken':s.worker.healthy?'verbonden':'niet beschikbaar':s?'niet gekoppeld':'onbekend';
  summary.innerHTML=`Akkoord ${esc(h.version)} · draait ${ago(h.uptime)} · ffmpeg ${h.ffmpeg?'aan':'uit'} · ${link('Partijen · '+processing,'machines',{focus:'admCompute'})} · ${link('Opslagmachine · '+storageState,'machines',{focus:'admMirror'})} · ${link('Machines bekijken','machines')}`;
}
export const dashboardStyle=netCheckStyle+`
#admNetCheck{display:grid;gap:6px}
#admNetCheck h4{margin:0;font-size:15px}
#admNetCheck p{margin:0}
#admDashboard{display:grid;gap:12px}
#admIncident{display:flex;align-items:center;gap:12px;flex-wrap:wrap;background:light-dark(#a51f21,#802022);color:white;padding:10px 14px;border-radius:12px}
#admIncident a{color:inherit;font-weight:600;min-height:32px;display:inline-flex;align-items:center}
#admIncident b{margin-right:auto;flex:1 1 200px}
.admattention{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,224px),1fr));gap:10px}
.admattention:empty{display:none}
.admattention a{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;border:1px solid var(--line);border-radius:12px;color:var(--ink);background:var(--card);padding:12px;text-decoration:none;gap:10px;font-size:14px;font-weight:550}
.admattention a:hover{border-color:var(--accent-text)}
.admattention b{font-size:20px;color:var(--accent-text);font-variant-numeric:tabular-nums}
#admSetup summary{cursor:pointer;padding:6px 0}
#admSetup summary h3{display:inline;margin:0}
#admSetup>details>p{margin:6px 0 10px}
.admsetup{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr));gap:10px}
.admsetup article{display:grid;gap:8px;align-content:start;min-width:0;overflow-wrap:anywhere}
.admsetup h4{margin:0;font-size:15px}
.admsetup ul{list-style:none;margin:0;padding:0;display:grid;gap:6px}
.admsetup li{display:grid;grid-template-columns:18px minmax(0,1fr);gap:8px;align-items:start;font-size:14px}
.admsetup li svg{width:18px;height:18px;margin-top:2px}
.admsetup li[data-on=true] svg{color:var(--accent-text)}
#admSetup [data-setup-action]{justify-self:start;display:inline-flex;align-items:center;gap:6px;min-height:40px;max-width:100%}

`;
