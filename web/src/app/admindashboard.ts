import { t as uiText, uiTable } from './i18n.ts';
import { api, esc, menu, toast, undoToast, type ApiRes } from './core.ts';
import { beginStyle, bindHow, hasHowTo, progress } from './beginhier.ts';
import { basis, journeys, publicLine, MANUAL_ADVANCED, PROXY_TEST, type Basics, type Journey, type PublicFacts, type SetupFacts, type SetupState } from './serversetup.ts';
import { icon } from './icons.ts';
import { link, path, type Tab } from './adminlists.ts';
import { netCheck, netCheckStyle } from './netcheckview.ts';
import { summaryText, type Overview as MachinesOverview } from './machinesview.ts';
import { type VersionNotes } from './adminversion.ts';

export interface Attention {
  open_requests:number; open_musicians?:number; open_reports:number; open_problems:number; held_invites:number; open_plan_requests?:number;
  attention: { failed_jobs:number; offline_machines?:{id:string;name:string;since?:number}[]; stale_backup:boolean; no_backup?:boolean; no_sheet?:boolean; disks?:string[]; new_version?:string;
    backup_check?:'failed'|'never'; backup_away?:boolean; backup_one_disk?:boolean; modules?:{what:string;label?:string}[] };
}
interface Check {
  ffmpeg:boolean; stems_worker?:{paused?:boolean;model?:string;stale?:boolean}; version:string; notes?:VersionNotes; uptime:number; ffmpeg:boolean; backup:{configured:boolean;stale?:boolean;missing?:boolean};
}
interface About { notice?:{message:string}; about: { operator_name:string; operator_contact:string } }
interface Placement { default:string; s3:boolean; worker?:{healthy:boolean;revoked:boolean} }
type Fetch = <T>(method:string,path:string,body?:unknown)=>Promise<ApiRes<T>>;

// "Vraagt de server iets van mij?": the queues with their counts, then the
// conditions (one each, with a warning sign instead of a count). The same
// conditions reach the admins as notices (server/opsnotices.go).
interface Task { n:number; title:string; url:string; key:string; flag?:boolean }
// Where each module condition is answered: the same landings as the
// notices (store.OpsPath).
const MODULE_TO:Record<string,(label?:string)=>string> = {
  mail:()=>path('inrichten',{focus:'admMailBox'}), frameworks:()=>path('inrichten',{focus:'admFWBox'}), catalogue:()=>path('inrichten',{focus:'admIndex'}),
  spotify_app:()=>path('inrichten',{view:'spotify',focus:'admSpotify'}), s3_down:()=>path('machines',{focus:'admStorage'}),
  storage_full:l=>l==='S3'?path('machines',{focus:'admStorage'}):path('machines',{focus:'admMachSummary'}),
  provider_key:()=>path('inrichten',{view:'spotify',focus:'admSpotify'}),
};
const CATALOGUE:Record<string,string> = {musicbrainz:'MusicBrainz', chordonomicon:'Chordonomicon', choco:'ChoCo'};
function moduleTitle(m:{what:string;label?:string}):string {
  switch (m.what) {
    case 'mail': return uiText('opsAttn.mail');
    case 'frameworks': return uiText('opsAttn.frameworks');
    case 'catalogue': return uiText('opsAttn.catalogue',{name:CATALOGUE[m.label||'']||m.label||''});
    case 'spotify_app': return uiText('opsAttn.spotifyApp');
    case 's3_down': return uiText('opsAttn.s3Down');
    case 'storage_full': return uiText('opsAttn.storageFull',{name:m.label||uiText('uiBeheer.eenMachine')});
    case 'provider_key': return uiText('opsAttn.providerKey');
  }
  return m.what;
}
function tasks(o: Attention):Task[] {
  const a = o.attention;
  const disks:Record<string,string> = {db:'Database',recordings:uiText('rail.opnames'),media:uiText('adminMsg.media')};
  const list:Task[] = [
    {n:o.open_musicians||0,title:uiText('uiBeheer.aanvragenVanMuzikanten'),url:path('toelaten',{view:'aanvragen',category:'open',focus:'admReqs'}),key:'musicians'},
    {n:o.open_requests-(o.open_musicians||0),title: uiText('copy.requests'),url:path('toelaten',{view:'aanvragen',category:'open',focus:'admReqs'}),key:'requests'},
    {n:o.open_plan_requests||0,title: uiText('copy.plans'),url:path('plannen',{focus:'admPlanReqs'}),key:'plans'},
    {n:o.held_invites,title: uiText('copy.reviewInvites'),url:path('toelaten',{view:'uitnodigingen'}),key:'held'},
    {n:o.open_reports,title: uiText('copy.reports'),url:path('moderatie',{view:'meldingen',category:'open',focus:'admReports'}),key:'reports'},
    {n:o.open_problems,title: uiText('copy.issues'),url:path('bewaken',{view:'problemen',category:'open'}),key:'problems'},
    {n:a?.failed_jobs,title: uiText('copy.jobs'),url:path('bewaken',{view:'taken',focus:'admRuns',jobs:'failed'}),key:'failed'},
    ...(a?.offline_machines || []).map(m=>({n:1,flag:true,title:`${m.name||uiText('uiBeheer.eenMachine')} is offline`,url:path('machines',{focus:'admMachSummary'}),key:'machine'})),
    {n:a?.no_backup?1:0,flag:true,title:uiText('uiBeheer.geenBackUpIngesteld'),url:path('bewaken',{focus:'admBackup'}),key:'backup_none'},
    {n:a?.stale_backup?1:0,flag:true,title: uiText('copy.age'),url:path('bewaken',{focus:'admBackup'}),key:'backup_stale'},
    {n:a?.no_sheet?1:0,flag:true,title:uiText('recsheet.attention'),url:path('bewaken',{focus:'admBackup',row:'recovery'}),key:'backup_sheet'},
    ...(a?.disks || []).map(k=>({n:1,flag:true,title: uiText('copy.diskLimit') + ' '+(disks[k]||k),url:path('bewaken',{focus:'admDisk-'+k}),key:'disk'})),
    {n:a?.new_version?1:0,flag:true,title:uiText('versionCheck.overview',{tag:a?.new_version||''}),url:path('bewaken',{view:'status',focus:'admVersionCheck'}),key:'version'},
    // A backup that does not open or misses originals (OPR-2), and the
    // modules failing in the background (OPR-5): the operator's notices.
    {n:a?.backup_check?1:0,flag:true,title:a?.backup_check==='never'?uiText('opsAttn.checkNever'):uiText('opsAttn.checkFailed'),url:path('bewaken',{focus:'admBackup'}),key:'backup_check'},
    {n:a?.backup_away?1:0,flag:true,title:uiText('opsAttn.away'),url:path('bewaken',{focus:'admBackup'}),key:'backup_away'},
    {n:a?.backup_one_disk?1:0,flag:true,title:uiText('opsAttn.oneDisk'),url:path('bewaken',{focus:'admBackup'}),key:'backup_one_disk'},
    ...(a?.modules || []).map(m=>({n:1,flag:true,title:moduleTitle(m),url:MODULE_TO[m.what]?.(m.label)||path('overzicht',{}),key:m.what})),
  ];
  return list.filter(x=>x.n>0);
}
export const attentionCount = (o:Attention) => tasks(o).reduce((n,t)=>n+t.n,0);
export function count(o:Attention,tab:Tab):number {
  if (tab==='toelaten') return o.open_requests + o.held_invites;
  if (tab==='moderatie') return o.open_reports;
  if (tab==='plannen') return o.open_plan_requests||0;
  if (tab==='machines') return (o.attention?.offline_machines || []).length;
  if (tab==='bewaken') return attentionCount(o)-count(o,'toelaten')-count(o,'moderatie')-count(o,'plannen')-count(o,'machines');
  return 0;
}
/** The answer to "Vraagt de server iets van mij?", first on Overzicht at every width. */
export function attentionHtml(o:Attention) {
  const items=tasks(o);
  return `<section id="admAttention" aria-labelledby="admAttnH" data-count="${items.length}">
    <div class="admrow"><h3 class="grow" id="admAttnH">${items.length?`${icon('warn')} ${uiText('journeyAdmin.attention')}`:`${icon('check')} ${uiText('uiBeheer.allesInOrde')}`}</h3><button type="button" class="sm" data-refresh>${uiText('uiLiedjes.vernieuwen')}</button></div>
    <p class="small">${items.length?uiText('uiBeheer.ditVraagtDeServerNu'):uiText('uiBeheer.deServerVraagtNuNiets')} ${uiText('uiBeheer.wilJeHetOokHoren')} <a href="/ik/instellingen#meldingen">${uiText('uiBeheer.serverpunten')}</a> ${uiText('uiBeheer.aanBijJeMeldingen')}</p>
    <div class="admattention">${items.map(t=>`<a href="${esc(t.url)}" data-attn="${t.key}">${t.flag?icon('warn'):`<b>${t.n}</b>`} ${esc(t.title)} ${icon('right')}</a>`).join('')}</div></section>`;
}
const STATE:Record<SetupState,string>=uiTable(() => ({aan:uiText('common.on'),deels:uiText('journeyAdmin.partial'),uit:uiText('firstday.off'),onbekend:uiText('uiBeheer.onbekend')}));
const NEED:Record<string,string>=uiTable(() => ({sleutel:uiText('journeyAdmin.sleutel'),schijfruimte:uiText('journeyAdmin.schijfruimte'),machine:uiText('journeyAdmin.machine'),instelling:uiText('journeyAdmin.instelling'),serverprogramma:uiText('journeyAdmin.serverprogramma'),netwerk:uiText('journeyAdmin.netwerk')}));
const external=(to:string)=>/^https?:/.test(to)&&!to.startsWith(location.origin+'/');
const go=(to:string,label:string,attrs='')=>`<a class="btn sm" data-setup-action${attrs} href="${esc(to)}"${external(to)?' target="_blank" rel="noopener noreferrer"':''}>${esc(label)} ${icon('right')}</a>`;
function card(j:Journey, required:boolean) {
  if(required)beginStyle();
  // Uitbreidingen are optional: Uit is a plain fact, only Deels (set up but
  // something it needs is missing) asks for attention. Basis gives every
  // missing item its own step, so they can be done in any order.
  const warn = required ? j.state!=='aan' : j.state==='deels';
  const step=(i:Journey['items'][number])=>!required?'':i.to===PROXY_TEST
    ?`<button type="button" class="sm" data-setup-action data-proxy-test>${esc(i.action)}</button><p class="small" role="status" data-proxy-status hidden></p>`
    :i.on?'':go(i.to,i.action,' data-item-action')+(hasHowTo()?` <button type="button" class="sm bghow" data-how="21" data-place="basis" data-href="${esc(i.to)}" aria-label="${esc(uiText('begin.how')+': '+i.label)}">${uiText('begin.how')}</button>`:'');
  // Basis has the shape of Begin hier (UX §4ad): "3 van 5", the bar, Hoe? per step, and Niet meer tonen.
  const on=j.items.filter(i=>i.on).length;
  return `<article class="admcard" data-journey="${j.id}" data-state="${j.state}">
      <div class="admrow"><h4 class="grow">${esc(j.title)}</h4><span class="admpill${warn?' warn':''}">${STATE[j.state]}</span>${required?`<button type="button" class="sm bgmore" data-basis-menu aria-haspopup="menu" aria-label="${esc(uiText('begin.menu'))}">${icon('dots')}</button>`:''}</div>
      ${required?progress(on,j.items.length):''}
      <ul>${j.items.map(i=>`<li data-item="${esc(i.label)}" data-on="${i.on}"${i.optional?' data-optional':''}>${icon(i.on?'check':i.optional?'info':'warn')}
        <div><b>${esc(i.label)}</b>${i.partial?` <span class="small" data-partial>· ${STATE.deels}</span>`:!i.on&&!i.optional&&i.need?` <span class="small">· ${NEED[i.need]}</span>`:''}${!i.on&&i.optional?` <span class="small">· ${uiText('journeyAdmin.optional')}</span>`:''}${i.note?`<div class="small">${esc(i.note)}</div>`:''}${step(i)}</div></li>`).join('')}</ul>
      ${required?'':go(j.action.to,j.action.label)}</article>`;
}
// Basis first; the card closes once every Basis item is on. Uitbreidingen
// never keep it open: they are optional and say so.
function setup(list:HTMLElement, base:Journey, all:Journey[], open?:boolean, pub?:PublicFacts, hidden=false) {
  const done=base.items.filter(i=>i.on).length, green=base.state==='aan';
  list.dataset.basis=base.state;
  // Niet meer tonen hides only the card: the items stay in Bewaken, and one line brings it back.
  const basisCard=hidden?`<p class="small" data-basis-hidden>${uiText('begin.basisHide')} <button type="button" class="sm" data-basis-again>${icon('undo')} ${uiText('begin.basisAgain')}</button></p>`:card(base,true);
  list.innerHTML=`<details${(open??!green)?' open':''}><summary><h3>${uiText('uiBeheer.serverInrichten')} <span class="small" data-basis-summary>· ${green?uiText('basis.summaryDone'):uiText('basis.summary',{on:done,all:base.items.length})}</span></h3></summary>
    <p class="small">${uiText('basis.intro')}</p>
    <div class="admsetup" data-basis>${basisCard}</div>
    ${pub?`<p class="small" data-public-line>${esc(publicLine(pub))} ${link(uiText('modr.publicLink'),'publiek',{focus:'admAbout'})}</p>`:''}
    <h4 id="admExtH">${uiText('basis.extensions')}</h4>
    <p class="small"><span>${uiText('basis.extensionsIntro')}</span> <span>${uiText('uiBeheer.perOnderdeelWatAanStaat')}</span></p>
    <div class="admsetup" data-extensions aria-labelledby="admExtH">${all.map(j=>card(j,false)).join('')}</div>
    <p class="small" data-advanced-line>${uiText('basis.advanced')} <a href="${MANUAL_ADVANCED}" target="_blank" rel="noopener noreferrer">${uiText('basis.advancedLink')}</a></p></details>`;
}
// The proxy test, run from this browser on the admin's tap: a short event
// stream must arrive in two parts (a buffering proxy delivers both at the
// end), then one upload chunk must pass. The server keeps the result.
async function streamArrives():Promise<boolean> {
  return new Promise(done=>{
    const es=new EventSource('/api/admin/basics/stream');
    let first=0, over=false;
    const end=(ok:boolean)=>{if(over)return;over=true;clearTimeout(timer);es.close();done(ok)};
    const timer=setTimeout(()=>end(false),10000);
    es.addEventListener('first',()=>{first=performance.now()});
    es.addEventListener('second',()=>end(first>0&&performance.now()-first>=1000));
    es.onerror=()=>end(false);
  });
}
export async function proxyTest(chunk:number):Promise<boolean> {
  const stream=await streamArrives();
  const send=(q:string,body?:BodyInit)=>fetch('/api/admin/basics/check?'+q,{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/octet-stream'},body}).catch(()=>null);
  const r=await send('stream='+(stream?1:0),new Uint8Array(chunk));
  if(r?.ok)return true;
  // The proxy refused the chunk (413) or cut it off: say so with an empty body.
  return !!(await send(`stream=${stream?1:0}&status=${r?.status||0}`))?.ok;
}
export async function dashboard(el:HTMLElement,o:Attention & {me:number;config:{push:boolean;public_agenda:boolean};ceilings:{parts:boolean;parts_online:boolean};advanced?:{machines:boolean;video:boolean};public?:PublicFacts},adm:Fetch,ago:(s:number)=>string,after='') {
  // The weekly question first, the one-off setup below it (UX §4j, Overzicht).
  el.innerHTML=`${attentionHtml(o)}
    <p class="small" id="admSummary" role="status">${uiText('uiBeheer.serverControleren')}</p>
    <p id="admBroadcast" class="small"></p>
    ${after}
    <section id="admSetup" aria-busy="true"><p class="small">${uiText('uiBeheer.serverInrichtenLaden')}</p></section>
    <section class="admcard" id="admNetCheck"><h4>${uiText('uiBeheer.verbindingTesten')}</h4>
      <p class="small">${uiText('uiBeheer.probeertEenKeerElkeVaste')}</p>
      <div data-netcheck-box></div></section>`;
  const hiddenP=api<{hidden:{kind:string}[]}>('GET','/api/me/begin/hidden',undefined,true);
  const [health,info,storage,lookup,catalogue,mail,machines,frameworks,basics]=await Promise.all([adm<Check>('GET','/api/admin/health'),adm<About>('GET','/api/admin/about'),adm<Placement>('GET','/api/admin/storage'),
    adm<SetupFacts['lookup']>('GET','/api/admin/song-lookup'),adm<SetupFacts['catalogue']>('GET','/api/admin/catalogue'),adm<SetupFacts['mail']>('GET','/api/admin/mail'),
    adm<MachinesOverview>('GET','/api/admin/machines/overview'),adm<SetupFacts['frameworks']>('GET','/api/admin/frameworks'),adm<Basics>('GET','/api/admin/basics')]);
  const hiddenNow=await hiddenP;
  if(!el.isConnected)return;
  const summary=el.querySelector('#admSummary')!;
  const notice = info.ok ? info.j.notice?.message || uiText('uiBeheer.geenMededelingActief') : uiText('uiBeheer.mededelingNietBeschikbaar');
  el.querySelector('#admBroadcast')!.innerHTML = esc(notice) + ' ' + link(uiText('journeyAdmin.notice'),'publiek',{focus:'admNotice'});
  const list=el.querySelector<HTMLElement>('#admSetup')!;
  list.removeAttribute('aria-busy');
  const facts:SetupFacts={
    lookup:lookup.ok?lookup.j:undefined, catalogue:catalogue.ok?catalogue.j:undefined,
    frameworks:frameworks.ok?frameworks.j:undefined,
    push:o.config.push, agenda:o.config.public_agenda, mail:mail.ok?mail.j:undefined, about:info.ok?info.j.about:undefined,
    health:health.ok?health.j:undefined, storage:storage.ok?storage.j:undefined,
    parts:{available:o.ceilings.parts,online:o.ceilings.parts_online}, origin:location.origin,
    basics:basics.ok?basics.j:undefined, advanced:o.advanced, parts_ready:o.ceilings.parts,
  };
  let basisHidden=hiddenNow.ok&&hiddenNow.j.hidden.some(h=>h.kind==='basis');
  const hideBasis=async(hide:boolean)=>{
    const r=await api('PUT','/api/me/begin/hidden',{kind:'basis',hidden:hide},true);
    if(!r.ok){toast(uiText('begin.hideFail'),6000,'shake');return false}
    basisHidden=hide;draw(facts,true);return true;
  };
  const draw=(f:SetupFacts,open?:boolean)=>{
    setup(list,basis(f),journeys(f),open,o.public,basisHidden);
    const more=list.querySelector<HTMLButtonElement>('[data-basis-menu]');
    if(more)more.onclick=()=>menu(more,[{label:uiText('begin.hide'),icon:'x',run:()=>void hideBasis(true).then(ok=>{if(ok)undoToast(uiText('begin.basisHide'),async()=>{if(!await hideBasis(false))throw Error('basis')},15000)})}],uiText('begin.menu'),'end');
    const again=list.querySelector<HTMLButtonElement>('[data-basis-again]');
    if(again)again.onclick=()=>void hideBasis(false);
    bindHow(list);
    const button=list.querySelector<HTMLButtonElement>('[data-proxy-test]');
    if(button)button.onclick=async()=>{
      const line=button.nextElementSibling as HTMLElement;
      button.disabled=true;line.hidden=false;line.textContent=uiText('basis.testing');
      const ok=await proxyTest(f.basics?.chunk||16<<20);
      const fresh=await adm<Basics>('GET','/api/admin/basics');
      if(!list.isConnected)return;
      if(!ok||!fresh.ok){button.disabled=false;line.textContent=uiText('basis.testFailed');return}
      facts.basics=fresh.j;
      draw(facts,true);
    };
  };
  draw(facts);
  // A finished test marks the journeys whose hosts in use are out of reach.
  netCheck(el.querySelector<HTMLElement>('#admNetCheck [data-netcheck-box]')!,adm,{done:results=>{
    if(!list.isConnected)return;
    facts.net=results;
    draw(facts,list.querySelector('details')?.open);
  }});
  if(!health.ok){summary.textContent=uiText('uiBeheer.serverstatusLadenLukteNiet');return}
  const h=health.j;
  // The same line as the top of Beheer → Machines.
  const m=machines.ok?summaryText(machines.j):null;
  // The running version's note marked Actie nodig or Beveiliging: one link to it.
  const own=h.notes?.own;
  const marked=own&&(own.action||own.security)?` <span data-version-marked>${icon('warn')} ${link(uiText('adminNote.overview'),'bewaken',{view:'status',focus:'admVersionNote'})}</span>`:'';
  summary.innerHTML=`${esc(uiText('journeyAdmin.summary',{version:h.version,time:ago(h.uptime),state:h.ffmpeg?uiText('common.on'):uiText('firstday.off')}))}${marked}${o.advanced&&!o.advanced.machines&&!o.advanced.video?'':`<br>
    <span data-machines-line data-level="${m?.level||'warn'}">${link(uiText('uiBeheer.machines'),'machines',{focus:'admMachSummary'})} · ${esc(m?m.text:uiText('uiBeheer.machinesLadenLukteNiet'))}</span>`}`;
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
.admattention a svg:first-child{width:20px;height:20px;color:var(--accent-text)}
#admAttention{display:grid;gap:6px}
#admAttention h3{display:flex;align-items:center;gap:6px;margin:0}
#admAttention h3 svg{width:20px;height:20px}
#admAttention>p{margin:0}
.admattention b{font-size:20px;color:var(--accent-text);font-variant-numeric:tabular-nums}
#admSetup summary{cursor:pointer;padding:6px 0}
#admSetup summary h3{display:inline;margin:0}
#admSetup>details>p{margin:6px 0 10px}
#admSetup>details>h4{margin:16px 0 0;font-size:15px}
#admSetup [data-advanced-line]{margin-top:12px}
#admSetup [data-basis] .admcard{border-width:2px}
#admSetup .bgmore{flex:none;min-width:44px;min-height:44px;display:inline-grid;place-items:center;padding:0}
#admSetup .bgmore svg{width:20px;height:20px}
#admSetup [data-proxy-status]:empty{display:none}
#admSetup li [data-setup-action]{margin-top:6px;display:inline-flex;align-items:center;gap:6px;min-height:40px;max-width:100%}
.admsetup{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr));gap:10px}
.admsetup article{display:grid;gap:8px;align-content:start;min-width:0;overflow-wrap:anywhere}
.admsetup h4{margin:0;font-size:15px}
.admsetup ul{list-style:none;margin:0;padding:0;display:grid;gap:6px}
.admsetup li{display:grid;grid-template-columns:18px minmax(0,1fr);gap:8px;align-items:start;font-size:14px}
.admsetup li svg{width:18px;height:18px;margin-top:2px}
.admsetup li[data-on=true] svg{color:var(--accent-text)}
#admSetup [data-setup-action]{justify-self:start;display:inline-flex;align-items:center;gap:6px;min-height:40px;max-width:100%}

`;
