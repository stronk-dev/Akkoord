import { esc, load, store, type ApiRes } from './core.ts';
import { icon } from './icons.ts';
import { link, path, type Tab } from './adminlists.ts';

export interface Attention {
  open_requests:number; open_reports:number; open_problems:number; held_invites:number; open_plan_requests?:number;
  attention: { failed_jobs:number; offline_workers?:string[]; stale_backup:boolean; disks?:string[] };
}
interface Check {
  stems_worker?:{paused?:boolean;model?:string;stale?:boolean}; version:string; uptime:number; ffmpeg:boolean; backup:{configured:boolean;stale?:boolean;missing?:boolean};
}
interface About { about: { operator_name:string; operator_contact:string } }
interface Placement { default:string; worker?:{healthy:boolean;revoked:boolean} }
type Fetch = <T>(method:string,path:string)=>Promise<ApiRes<T>>;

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
    ...(a?.offline_workers || []).map(k=>({n:1,title:(k==='storage'?'Opslagwerker':'Partijenwerker')+' controleren',url:path('server',{focus:k==='storage'?'admMirror':'admCompute'})})),
    {n:a?.stale_backup?1:0,title:'Back-up controleren',url:path('server',{focus:'admBackup'})},
    ...(a?.disks || []).map(k=>({n:1,title:'Schijf boven 80% · '+(disks[k]||k),url:path('server',{focus:'admDisk-'+k})})),
  ].filter(x=>x.n>0);
}
export const attentionCount = (o:Attention) => tasks(o).reduce((n,t)=>n+t.n,0);
export function count(o:Attention,tab:Tab):number {
  if (tab==='mensen') return o.open_requests + o.held_invites;
  if (tab==='moderatie') return o.open_reports + o.open_problems;
  if (tab==='plannen') return o.open_plan_requests||0;
  if (tab==='server') return attentionCount(o)-count(o,'mensen')-count(o,'moderatie')-count(o,'plannen');
  return 0;
}
export async function dashboard(el:HTMLElement,o:Attention & {me:number;ceilings:{parts:boolean;parts_online:boolean}},adm:Fetch,ago:(s:number)=>string) {
  const items=tasks(o);
  el.innerHTML=`<div class="admrow"><h3 class="grow">${items.length?'Vraagt aandacht':'Alles bijgewerkt'}</h3><button type="button" class="sm" data-refresh>Vernieuwen</button></div>
    <div class="admattention">${items.map(t=>`<a href="${esc(t.url)}"><b>${t.n}</b> ${esc(t.title)} ${icon('right')}</a>`).join('')}</div>
    <p class="small" id="admSummary" role="status">Server controleren…</p>
    <div id="admChecklist"></div>`;
  const [health,info,storage]=await Promise.all([adm<Check>('GET','/api/admin/health'),adm<About>('GET','/api/admin/about'),adm<Placement>('GET','/api/admin/storage')]);
  if(!el.isConnected)return;
  const summary=el.querySelector('#admSummary')!;
  if(!health.ok){summary.textContent='Serverstatus laden lukte niet.';return}
  const h=health.j, a=info.ok?info.j.about:null, s=storage.ok?storage.j:null;
  const w=h.stems_worker;
  const processing=!o.ceilings.parts?'uit':w?.paused?'gepauzeerd':w?.stale?'contact verlopen':w?.model==='missing'?'model ontbreekt':w?.model==='failed'?'modelcontrole mislukt':o.ceilings.parts_online?'verbonden':'werker offline';
  const storageState=s?.worker?s.worker.revoked?'ingetrokken':s.worker.healthy?'verbonden':'niet beschikbaar':s?'niet gekoppeld':'onbekend';
  summary.innerHTML=`Akkoord ${esc(h.version)} · draait ${ago(h.uptime)} · ffmpeg ${h.ffmpeg?'aan':'uit'} · ${link('Partijen · '+processing,'server',{focus:'admCompute'})} · ${link('Opslagwerker · '+storageState,'server',{focus:'admMirror'})} · ${link('Server bekijken','server')}`;
  const list=el.querySelector<HTMLElement>('#admChecklist')!;
  const key='akkoord.admin.setup.'+o.me;
  const reviewed=load<Record<string,boolean>>(key,{});
  const rows:[string,string,string,boolean?][]=[
    ['claim','Beheerder aangesteld','/ik/account',true],
    ['contact','Naam en contact',path('publiek',{focus:'admAbout'}),!!(a?.operator_name && a.operator_contact)],
    ['backup','Recente back-up',path('server',{focus:'admBackup'}),h.backup.configured&&!h.backup.stale&&!h.backup.missing],
    ['ffmpeg','ffmpeg controleren',path('server',{focus:'admHealth'}),h.ffmpeg||undefined],
    ['storage','Opslag kiezen',path('server',{focus:'admStorage'})],
    ['workers','Werkers controleren',path('server',{focus:'admWorkers'})],
    ['access','Toegang kiezen',path('server',{focus:'admAccess'})],
    ['plan','Standaardplan controleren',path('plannen',{focus:'admBasis'})],
  ];
  const render=()=>{
    const done=rows.filter(([k,,,ok])=>ok??reviewed[k]).length;
    list.hidden=done===rows.length;
    if(list.hidden){list.replaceChildren();return}
    list.innerHTML=`<details${!reviewed.hidden?' open':''}><summary>Server inrichten · ${done} van ${rows.length}</summary>
      <p class="small">Vink handmatige controles zelf af. Deze vinkjes gelden alleen voor jou in deze browser. Optionele onderdelen mag je uit laten.</p>
      <div class="admchecks">${rows.map(([k,label,url,ok])=>`<div><input type="checkbox" data-checked="${k}" aria-label="${label} gecontroleerd"${(ok??reviewed[k])?' checked':''}${ok!=null?' disabled':''}>
      <div><a href="${esc(url)}">${label}</a><div class="small">${ok==null?'Handmatig':ok?'Automatisch gecontroleerd':'Automatisch · nog niet in orde'}</div></div></div>`).join('')}</div></details>`;
    const d=list.querySelector('details')!;
    d.ontoggle=()=>{reviewed.hidden=!d.open;store(key,reviewed)};
    list.querySelectorAll<HTMLInputElement>('[data-checked]').forEach(x=>x.onchange=()=>{
      reviewed[x.dataset.checked!]=x.checked;store(key,reviewed);render();list.querySelector<HTMLInputElement>('[data-checked="'+x.dataset.checked+'"]')?.focus();
    });
  };
  render();
}
export const dashboardStyle=`
#admDashboard{display:grid;gap:12px}
#admIncident{display:flex;align-items:center;gap:12px;flex-wrap:wrap;background:light-dark(#a51f21,#802022);color:white;padding:10px 14px;border-radius:12px}
#admIncident a{color:inherit;font-weight:600;min-height:32px;display:inline-flex;align-items:center}
#admIncident b{margin-right:auto;flex:1 1 200px}
.admattention,.admchecks{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,224px),1fr));gap:10px}
.admattention:empty{display:none}
.admattention a{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;border:1px solid var(--line);border-radius:12px;color:var(--ink);background:var(--card);padding:12px;text-decoration:none;gap:10px;font-size:14px;font-weight:550}
.admattention a:hover{border-color:var(--accent-text)}
.admattention b{font-size:20px;color:var(--accent-text);font-variant-numeric:tabular-nums}
#admChecklist{border-top:1px solid var(--line);padding-top:8px}
#admChecklist summary{font-weight:600;cursor:pointer;padding:10px 0}
#admChecklist p{margin-bottom:8px}
.admchecks>div{display:flex;align-items:center;gap:8px;min-height:40px}
.admchecks input{flex:none;width:20px;height:20px;margin:0}
.admchecks a{font-size:14px}
`;
