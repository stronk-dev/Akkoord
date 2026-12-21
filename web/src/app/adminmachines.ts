// Beheer → Machines (UX §4ac): one page, one model. A summary line says
// what runs where and what is stored where; the overview lists each subject
// against each machine; below it, every machine has the same card, Deze
// server first: what it can do, what it does and whether it is healthy,
// with one checklist (Bewaren / Maken) for everything it can store or make.
// Ticking a kind is the duty; a kind's mode follows from who holds it, so
// Deze server ticked next to a machine is the reserve. Every row that stays
// on Deze server says once why. "Machine toevoegen" makes a single-use join
// code (shown once, never stored). Reads GET /api/admin/machines/overview.
import { t as labelText } from './i18n.ts';
import { esc, toast, modal, formDialog, copy, type ApiRes } from './core.ts';
import { icon } from './icons.ts';
import { videoRow, videoCSS, bindVideo } from './adminvideo.ts';
import { bytes, freeOnDisk } from './units.ts';
import { cellText, delay, rowStatus, rowTitle, subjectTitle, summaryText, whyText, consequenceText,
  type OvMachine, type OvRow, type Overview } from './machinesview.ts';
import type { PlacementReport } from './adminworkers.ts';
import { typical } from './adminruns.ts';

type Admin=<T=any>(method:string,path:string,body?:unknown)=>Promise<ApiRes<T>>;
interface Pool { id:string; classes:string[]; path:string; free:number; total:number; ok:boolean; reason?:string }
interface Check { name:string; ok:boolean; reason?:string }
interface Space { id:string; mount:string; fs:string; total:number; free:number; catalogue_limit_mib?:number; store_limit_mib?:number }
interface Offers { spaces?:Space[]; version?:string; os?:string; arch?:string; cpus?:number; pools?:Pool[]; processing?:{ kinds:string[]; restricted?:boolean; checks:Check[] } }
interface Linked { id:string; name:string; state:string; offers:Offers }

export const linkedCSS=`${videoCSS}
[data-move-steps]{grid-column:1/-1;min-width:0;overflow-wrap:anywhere}
[data-move-steps] progress{display:block;width:100%;height:8px;accent-color:var(--accent)}
[data-move-steps] p{margin:4px 0}
#admFolder form{grid-template-columns:minmax(0,1fr);overflow-wrap:anywhere}
#admFolder fieldset{min-width:0;border:1px solid var(--line);border-radius:8px}
#admFolder fieldset label{display:flex;align-items:center;gap:12px;min-height:44px;padding-block:6px;cursor:pointer}
#admFolder fieldset input{flex:none;width:20px;height:20px}
#admFolder .small{display:block}
#admFolder button{min-height:44px}
#admFolder .dlga{flex-wrap:wrap}
[data-grant] code{overflow-wrap:anywhere;user-select:all}
#admMachinePlan li{margin-block:8px}
#admMachinePlan button{min-height:44px}
#admMachinePlan .dlga{flex-wrap:wrap}
#admStoragePlan form{grid-template-columns:minmax(0,1fr);overflow-wrap:anywhere}
#admStoragePlan .admMoveSizes{display:grid;gap:6px;border-block:1px solid var(--line);padding-block:10px}
#admStoragePlan summary,#admStoragePlan button,#admStoragePlan label{min-height:44px;cursor:pointer}
#admStoragePlan details p{margin-block:6px}
[data-storage-warning]{grid-column:1/-1;min-width:0;overflow-wrap:anywhere;border-left:3px solid var(--accent-text);padding-left:10px}
#admStoragePlan [role=alert]{border-left:3px solid var(--accent-text);padding-left:10px}

#admMachines{display:grid;gap:14px;min-width:0}
#admMachines h3,#admMachines h4{margin:0}
#admMachSummary{display:flex;gap:10px;align-items:flex-start;margin:0;font-size:15px;line-height:1.5;text-wrap:pretty}
#admMachSummary i{flex:none;width:10px;height:10px;border-radius:50%;background:#2e8540;margin-top:.45em}
#admMachSummary[data-level=warn] i{background:var(--accent-text)}
#admOverview summary{cursor:pointer;min-height:40px;line-height:40px;font-weight:600}
#admOverview table{width:100%;border-collapse:collapse;font-size:14px;font-variant-numeric:tabular-nums}
#admOverview th,#admOverview td{text-align:left;padding:6px 8px;border-top:1px solid var(--line);vertical-align:top}
#admOverview thead th{border-top:0;font-size:13px}
#admOverview tr.grp th{font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:var(--muted,inherit);padding-top:12px}
#admOverview td a{color:inherit;text-decoration:none;display:inline-flex;gap:6px;align-items:baseline}
#admOverview td a:hover{text-decoration:underline}
#admOverview [data-mark] b{font-size:12px}
#admOverview [data-mark=does] b,#admOverview [data-mark=fixed] b{color:var(--accent-text)}
#admOverview [data-mark=no]{color:var(--muted,inherit);opacity:.7}
#admOverview ul{list-style:none;margin:0;padding:0;display:none;gap:8px}
#admOverview li{line-height:1.5;padding:6px 0;border-top:1px solid var(--line)}
#admMachineCards{display:grid;container:machinecards / inline-size;gap:12px;grid-template-columns:repeat(auto-fit,minmax(min(100%,330px),1fr));align-items:start}
.admmach{display:grid;gap:10px;min-width:0;scroll-margin-top:70px}
.admmach.flash{outline:2px solid var(--accent-text);outline-offset:2px}
.admmach header{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.admmach header h4{flex:1;display:flex;gap:6px;align-items:center;min-width:0;overflow-wrap:anywhere}
.admmach p{margin:0}
.admmach fieldset{border:0;margin:0;padding:0;display:grid;gap:2px;min-width:0}
.admmach fieldset+fieldset{margin-top:12px}
/* A lone server has two checklists to compare. With peers, compare the machines instead. */
@container machinecards (min-width:740px){
  .admmach[data-builtin]:only-child [data-duties]{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px;align-items:start}
  .admmach[data-builtin]:only-child fieldset+fieldset{margin-top:0}
}
.admmach legend{font-size:12px;text-transform:uppercase;letter-spacing:.04em;padding:0;margin-bottom:2px}
.admduty{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:0 10px;align-items:center;min-height:40px;padding:2px 0;border-top:1px solid var(--line)}
.admduty.flash{background:color-mix(in srgb,var(--accent-text) 12%,transparent)}
.admduty label{display:flex;gap:8px;align-items:center;min-height:40px;min-width:0}
.admduty input{width:20px;height:20px;margin:0;flex:none}
.admduty [data-status]{font-size:13px;text-align:right;display:flex;gap:6px;align-items:center;justify-content:flex-end;flex-wrap:wrap}
.admduty select{min-height:34px;max-width:100%}
.admduty [data-status] label{white-space:nowrap;min-width:auto;gap:6px}
.admduty>p{grid-column:1/-1;margin:0 0 4px 28px}
.admduty:is([data-fixed],[data-locked])>p{margin-left:0}
.admdutyname{display:flex;gap:8px;align-items:center;min-height:40px;min-width:0}
.admrec{grid-template-columns:minmax(0,1fr);padding:6px 0 8px}
.admrec>p{margin:0}
.admseg{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));border:1px solid var(--line);border-radius:10px;overflow:hidden}
.admseg label{position:relative;display:flex;align-items:center;justify-content:center;min-height:40px;padding:0 6px;text-align:center;font-size:14px;cursor:pointer}
.admseg label+label{border-left:1px solid var(--line)}
.admseg input{position:absolute;opacity:0;inset:0;width:100%;height:100%;margin:0;cursor:pointer}
.admseg label:has(input:checked){background:color-mix(in srgb,var(--accent-text) 16%,transparent);font-weight:600}
.admseg label:has(input:focus-visible){outline:2px solid var(--accent-text);outline-offset:-2px}
.admrecnote{display:flex;gap:8px;align-items:center;justify-content:space-between;flex-wrap:wrap}
.admrecnote p{margin:0;flex:1 1 180px}
.admduty [data-catwhere]{grid-column:1/-1;margin:4px 0 6px}
.admmach details summary{cursor:pointer;min-height:40px;line-height:40px}
.admmach dl{display:grid;grid-template-columns:auto minmax(0,1fr);margin:0;gap:6px 12px;line-height:1.45}
.admmach dd{margin:0;overflow-wrap:anywhere}
.admmach .admacts{display:flex;gap:8px;flex-wrap:wrap}
#admMachines button{min-height:40px}
.admmach ul[data-consequences]{margin:0;padding-left:18px;line-height:1.5}
#admMachineDlg code{display:block;padding:8px 10px;border:1px solid var(--line);border-radius:8px;background:var(--card);overflow-wrap:anywhere;user-select:all;font-size:13px}
#admMachineDlg .route{display:grid;gap:4px}
#admMachineDlg .route>div{display:flex;gap:8px;align-items:start}
#admMachineDlg .route code{flex:1;min-width:0}
#admMachineDlg [data-wait]{display:flex;gap:8px;align-items:center}
@container admin (max-width:620px){
 #admOverview table{display:none}
 #admOverview ul{display:grid}
 .admduty,.admduty label,.admdutyname,.admseg label{min-height:44px}
 #admMachines button,.admduty select{min-height:44px}
}
`;

const statusLabel:Record<OvMachine['status'],[string,boolean]>={
  connected:['Verbonden',false], unreachable:['Niet bereikbaar',true], expiring:['Certificaat verloopt binnenkort',true],
  expired:['Certificaat verlopen',true], revoked:['Ingetrokken',false] };
const kindLabels:Record<string,string>={ peaks:'golfvormen', proxy:'luisterkopieën', rlow:'zuinige luisterkopieën', short:'ingekorte versies', chapter:'hoofdstukken', publish:'takes', mstream:'videokopieën', parts:'Sporen' };
const classLabels:Record<string,string>={ recordings:'opnames', media:'foto’s en video’s', catalogue:'catalogus', backups:'back-ups', db:'database' };
const checkLabels:Record<string,string>={ ffmpeg:'ffmpeg', h264:'H.264-video', libx264:'Video via CPU', nvenc:'Video via NVIDIA (NVENC)' };
const reasons:Record<string,string>={ missing:'ontbreekt', selfcheck:'zelftest mislukt', unavailable:'niet beschikbaar bij de zelftest', readonly:'niet schrijfbaar', path:'geen volledig pad' };
const when=(t:number)=>t?new Date(t*1000).toLocaleString('nl-NL',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',second:'2-digit'}):'Nog nooit';
const date=(t:number)=>new Date(t*1000).toLocaleDateString('nl-NL',{day:'numeric',month:'short',year:'numeric'});
const fact=(t:string,v:string)=>`<dt class="small">${t}</dt><dd>${v}</dd>`;
const reserves=[30,60,120,300,600,1800];

/** What a machine says it can do, in words (the add dialog). */
export function offerText(o:Offers) {
  const kinds=(o.processing?.kinds||[]).map(k=>kindLabels[k]||k);
  const pools=(o.pools||[]).map(p=>`${p.id==='catalogue'?'Catalogusmap':'Opslagmap'} voor ${p.classes.map(c=>classLabels[c]||c).join(', ')}`+
    (p.ok?` · ${freeOnDisk(p.free)}`:` · ${reasons[p.reason||'']||'niet bruikbaar'}`));
  const checks=(o.processing?.checks||[]).map(c=>`${checkLabels[c.name]||c.name} ${c.ok?'werkt':reasons[c.reason||'']||'mislukt'}`);
  return { make:kinds.length?'Kan maken: '+kinds.join(', ')+(o.processing?.restricted?' (beperkt op de machine)':''):'Maakt niets: geen werkende ffmpeg gevonden',
    pools:pools.length?pools.join(' · '):'Geen mappen aangeboden', checks:checks.join(' · '),
    host:[o.os&&o.arch?`${o.os}/${o.arch}`:'',o.cpus?`${o.cpus} kernen`:''].filter(Boolean).join(' · ') };
}

/** What a pause means for this machine's duties, in words. */
export function pauseText(m:Pick<OvMachine,'duties'>) {
  const d=m.duties||[], out=['Krijgt geen nieuw werk; wat al loopt maakt hij af.'];
  if(d.some(x=>x.startsWith('job:')))out.push('Deze server neemt zijn taken over na de reservetijd, waar Deze server aangevinkt staat.');
  if(d.includes('class:recordings'))out.push('Opnames die erop staan blijven leesbaar; nieuwe kopieën wachten op deze server.');
  if(d.includes('class:catalogue'))out.push('Liedjes zoeken gebeurt zolang online.');
  if(d.includes('class:backups'))out.push('Er worden geen nieuwe back-ups gemaakt; Beheer waarschuwt als de laatste te oud wordt.');
  return out.join(' ');
}

export function machinesLayout() {
  return `<section id="admMachines" aria-labelledby="admMachinesH">
      <div class="admrow"><h3 id="admMachinesH" class="grow">${icon('device')} Machines</h3>
        <button type="button" class="sm pri" data-machine-add>${icon('plus')} Machine toevoegen</button></div>
      <p id="admMachSummary" role="status"><i></i><span>Machines laden…</span></p>
      <div data-listener></div>
      <details id="admOverview" hidden><summary>Overzicht</summary><div data-overview></div></details>
      <div id="admMachineCards" aria-live="polite"></div>
      <div data-revoked></div></section>
    <section id="admMove" aria-labelledby="admMoveH"><div><h3 id="admMoveH">${icon('archive')} Verplaatsen</h3>
      <p class="small">Hoe ver het kopiëren en terughalen is. Waar iets staat, kies je op de kaart van de machine.</p></div>
      <section class="admcard" id="admStorage"></section></section>
    <div><a id="admAllJobs" href="/beheer?tab=bewaken&amp;view=taken">Alle taken bekijken</a></div>`;
}

// ---------- the overview ----------

function overview(o:Overview) {
  const ms=o.machines.filter(m=>m.state!=='revoked');
  const first=(sub:string)=>({db:'class:db',recordings:'class:recordings',media:'class:media',video_original:'class:video',catalogue:'class:catalogue',backups:'class:backups',audio:'job:peaks',renders:'job:short',
    parts:'job:parts',video:'job:mstream',align:'job:align',mprep:'job:mprep',mclean:'job:mclean',probe:'job:probe'} as Record<string,string>)[sub]||sub;
  const mark={does:'●',reserve:'○',can:'○',fixed:'●',off:'–',no:'–'};
  const group=(g:string)=>o.subjects.filter(s=>s.group===g);
  const rowsFor=(g:string,title:string)=>`<tr class="grp"><th colspan="${ms.length+1}">${title}</th></tr>`+group(g).map(s=>`<tr data-subject="${s.subject}">
      <th scope="row">${esc(subjectTitle(s.subject))}${s.waiting?` <span class="admpill warn">${s.waiting} wachten</span>`:''}</th>
      ${ms.map(m=>{const c=s.cells[m.id]||{mark:'no' as const};return `<td data-cell="${esc(m.id)}" data-mark="${c.mark}">
        <a href="#admMachine-${esc(m.id)}" data-goto="${esc(m.id)}" data-row="${first(s.subject)}"${c.mark==='off'?` data-tip="${c.why==='none'?'Geen datasets aan':'Uit'}: zie de kaart van ${esc(m.name)}"`:''}><b aria-hidden="true">${mark[c.mark]}</b> ${esc(cellText(c))}</a></td>`}).join('')}</tr>`).join('');
  // The list at 390: one line per subject, who does it and who is reserve.
  const line=(s:Overview['subjects'][number])=>{
    const by=(k:string)=>ms.filter(m=>s.cells[m.id]?.mark===k);
    const does=[...by('does'),...by('fixed')].map(m=>m.name);
    const res=by('reserve').map(m=>`reserve ${m.name} na ${delay(s.cells[m.id].delay_s||0)}`);
    return `<li data-subject="${s.subject}"><b>${esc(subjectTitle(s.subject))}</b>: ${esc([does.length?does.join(', '):s.waiting?`wacht (${s.waiting})`:'niemand',...res].join(' · '))}</li>`;
  };
  return `<table><thead><tr><th></th>${ms.map(m=>`<th scope="col">${esc(m.name)}</th>`).join('')}</tr></thead>
      <tbody>${rowsFor('keep','Bewaren')}${rowsFor('make','Maken')}</tbody></table>
    <ul>${o.subjects.map(line).join('')}</ul>
    <p class="small">● doet het · ○ reserve of kan · – kan niet. Een cel opent die rij in de kaart van die machine.</p>`;
}

// ---------- the cards ----------

// A row nobody can change here: the reason in words, no control (and a
// link to the row that owns the setting when there is one).
const folderLabel:Record<string,string>={catalogue:'catalogus',backups:'back-ups',recordings:'opnames, Sporen, foto’s en video’s'};
const folderState:Record<string,string>={pending:'Wacht op de machine…',removing:'De machine controleert of de map leeg is…',budget:'Dit budget past niet op deze schijf.',unavailable:'Schijf of map niet beschikbaar. Controleer de rechten op de machine.',notempty:'De map is niet leeg.',busy:'Deze map is in gebruik.'};

function folderReason(m:OvMachine,r:OvRow,why:string) {
  if(m.builtin||r.why!=='no_folder')return esc(why);
  const kind=r.subject.slice(6),f=m.folders?.find(f=>f.class===kind);
  if(f)return esc(folderState[f.state]||'De machine controleert de map.');
  if(m.offers?.pools?.some((p:Pool)=>p.classes.includes(kind)))return 'De ingestelde map is niet bruikbaar. Controleer de rechten op de machine.';
  const reason=kind==='catalogue'?'Nog geen catalogusmap.':'Nog geen opslagmap.';
  return m.offers?.spaces?.length?`${reason} <button class="sm" type="button" data-folder="${esc(kind)}" aria-label="Map kiezen voor ${esc(folderLabel[kind])}">Map kiezen</button>`:reason;
}

const grantIntro='Wil je straks hier zelf mappen kiezen? Geef bij de installatie een schijf vrij met <code>SPACES=/srv</code>.';
function grantHelp(m:OvMachine,o:Offers){
  if(m.builtin||o.spaces?.length||Object.keys(folderLabel).every(k=>o.pools?.some(p=>p.classes.includes(k))))return '';
  const host=/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(m.name)?m.name:'machine';
  return `<details data-grant><summary>Schijfruimte vrijgeven</summary>
    <p class="small">Geef op ${esc(m.name)} eerst een schijf vrij. Pas de host en het pad aan en neem de bestaande instellingen van de machine over, ook de vaste mappen.</p>
    <code>make machine HOST=beheer@${esc(host)} ACTION=upgrade SPACES=/srv</code> <button type="button" class="sm" data-copy-grant>Kopiëren</button></details>`;
}

function managedFolders(m:OvMachine,o:Offers){
  return (m.folders||[]).map(f=>{
    const g=o.spaces?.find(g=>g.id===f.space), name=esc(folderLabel[f.class]);
    const edit=g&&!['pending','removing'].includes(f.state);
    const remove=edit&&f.empty&&f.state==='ready'&&!m.duties?.includes('class:'+f.class);
    return fact(`Map · ${name}`,`${g?esc(g.mount)+'/akkoord/'+esc(f.class):'Schijf niet beschikbaar'} · budget ${bytes(f.budget_mib*2**20)}
      ${f.state!=='ready'?`<p role="status">${esc(folderState[f.state])}</p>`:''}
      ${edit?`<div class="admacts"><button class="sm" type="button" data-folder="${esc(f.class)}" aria-label="Budget wijzigen voor ${name}">Budget wijzigen</button>
      ${remove?`<button class="sm" type="button" data-remove-folder="${esc(f.class)}" aria-label="Map weghalen voor ${name}">Weghalen</button>`:''}</div>`:''}`);
  }).join('');
}

async function chooseFolder(adm:Admin,m:OvMachine,kind:string,remove:boolean){
  const f=m.folders?.find(f=>f.class===kind), name=folderLabel[kind], url=`/api/admin/machines/${encodeURIComponent(m.id)}/folders`;
  if(remove&&f){
    if(!await modal({title:`Map voor ${name} weghalen?`,note:esc(`${m.name} haalt de map alleen weg als die nog leeg is.`),ok:'Weghalen'}))return false;
    const r=await adm('PUT',url,{space:f.space,class:kind,budget_mib:f.budget_mib,rev:m.rev,remove:true});
    toast(r.ok?'De machine controleert de map.':'De map veranderde of is in gebruik.');
    return true;
  }
  const grants:Space[]=(m.offers.spaces||[]).filter((g:Space)=>!f||g.id===f.space);
  if(!grants.length)return false;
  const {dialog:d,show}=formDialog('ask');
  d.id='admFolder';d.className='dlg';d.setAttribute('aria-labelledby','admFolderTitle');
  d.innerHTML=`<form><h2 id="admFolderTitle">${f?'Budget':'Map'} voor ${esc(name)} op ${esc(m.name)}</h2>
    <fieldset><legend>Schijf</legend>${grants.map((g,i)=>{
      const held=(m.folders||[]).filter(x=>x.space===g.id).map(x=>folderLabel[x.class]);
      return `<label><input type="radio" name="space" value="${esc(g.id)}" ${i?'':'checked'}><span>${esc(g.mount)} · ${esc(g.fs)}
        <span class="small">${freeOnDisk(g.free)} van ${bytes(g.total)}${held.length?' · al in gebruik voor '+esc(held.join(', ')):''}</span></span></label>`;
    }).join('')}</fieldset>
    <label class="dlgf"><span>Budget (GB)</span><input type="number" step="0.001" min="0.001" inputmode="decimal" name="budget" required aria-describedby="admFolderHint"></label>
    <p class="small" id="admFolderHint"></p>
    <p class="small">${f?'Een kleiner budget wist geen bestanden.':`${esc(m.name)} maakt <code>akkoord/${esc(kind)}</code> op deze schijf. Vink daarna de taak aan om de map te gebruiken.`}</p>
    <p role="alert" hidden></p>
    <div class="dlga"><button type="button" data-cancel>Annuleren</button><button class="pri" type="submit">${f?'Budget wijzigen':'Map maken'}</button></div></form>`;
  document.body.append(d);
  return new Promise<boolean>(resolve=>{
    let changed=false;
    d.onclose=()=>{d.remove();resolve(changed)};
    const form=d.querySelector('form')!,budget=form.querySelector<HTMLInputElement>('[name=budget]')!,save=form.querySelector<HTMLButtonElement>('.pri')!;
    const select=()=>{
      const g=grants.find(g=>g.id===new FormData(form).get('space'))!;
      const used=(m.folders||[]).filter(x=>x.space===g.id&&x.class!==kind).reduce((n,x)=>n+x.budget_mib,0);
      const cap=kind==='catalogue'?g.catalogue_limit_mib:g.store_limit_mib;
      const max=Math.min(cap||Infinity, Math.floor(g.total/2**20)-used, Math.floor(g.free/2**20)+(f?.budget_mib||0));
      budget.max=String(Math.round(max*2**20/1e6)/1000);
      budget.value=String(f?Math.round(f.budget_mib*2**20/1e6)/1000:Math.min(kind==='catalogue'?60:100,Number(budget.max)));
      d.querySelector('#admFolderHint')!.textContent=`Maximaal ${bytes(max*2**20)} op deze schijf.`;
    };
    for(const radio of form.querySelectorAll<HTMLInputElement>('[name=space]'))radio.onchange=select;
    select();
    form.onsubmit=async e=>{
      e.preventDefault();
      if(save.disabled)return;
      save.disabled=true;
      const r=await adm('PUT',url,{space:new FormData(form).get('space'),class:kind,budget_mib:Math.round(budget.valueAsNumber*1e9/2**20),rev:m.rev});
      if(r.ok||r.status===409){
        changed=true;d.close();
        toast(r.ok?'De machine controleert de map.':'De machine veranderde intussen. Bekijk de map opnieuw.');
      }else{
        save.disabled=false;
        const err=d.querySelector<HTMLElement>('[role=alert]')!;
        err.hidden=false;err.textContent='Opslaan lukt niet. Controleer de schijf en het budget.';
      }
    };
    const surface=show({busy:()=>save.disabled});
    d.querySelector<HTMLButtonElement>('[data-cancel]')!.onclick=()=>{void surface.dismiss()};
  });
}

function textRow(m:OvMachine, r:OvRow, label:string, status:string, why:string, goto?:{id:string;name:string;row:string}) {
  return `<div class="admduty" data-row="${esc(r.subject)}" ${r.fixed?'data-fixed':'data-locked'}>
    <span class="admdutyname"><span>${esc(label)}</span></span>
    <span data-status class="small">${status}</span>
    ${why||goto?`<p class="small" data-why>${folderReason(m,r,why)}${goto?` <a href="#admMachine-${esc(goto.id)}" data-goto="${esc(goto.id)}" data-row="${esc(goto.row)}">Wijzigen bij ${esc(goto.name)}</a>`:''}</p>`:''}</div>`;
}

/** Who holds a data class, among the live machines (not Deze server). */
function holderOf(o:Overview, subject:string) {
  return o.machines.find(x=>!x.builtin&&x.state!=='revoked'&&x.duties?.includes(subject));
}

const recModes:[string,string][]=[['none','Niet hier'],['copy','Kopie hier'],['only','Alleen hier']];
const recHint:Record<string,string>={
  none:'Originelen staan alleen op Deze server.',
  returning:'Wordt teruggehaald naar Deze server',
  copy:'Originelen op Deze server, een gecontroleerde kopie hier.',
  only:'Originelen staan alleen hier; Deze server houdt een cache voor afspelen.',
};

// Warn before a move, including when a machine is currently offline.
function storageWarning(o:Overview) {
  return o.storage && o.storage_encrypted===false
    ? `<p class="small" data-storage-warning>${icon('warn')} <strong>Opslag zonder versleuteling.</strong> Wie bij de bestanden op de machine kan, kan ook privéopnames en Sporen beluisteren en foto’s en video’s bekijken. Dit geldt voor nieuwe bestanden die je daar bewaart. De verbinding blijft beveiligd.</p>`
    : '';
}

// Opnames on a machine with a store: one choice for the whole server.
function recordingsRow(m:OvMachine, r:OvRow, o:Overview) {
  const other=holderOf(o,'class:recordings');
  if(other&&other.id!==m.id)return textRow(m,r,'Opnames','',`${other.name} bewaart de opnames al; er kan er één tegelijk.`,{id:other.id,name:other.name,row:'class:recordings'});
  if(!r.can&&!r.held)return textRow(m,r,'Opnames','',whyText(r.why,r.subject,m.name));
  const mode=r.held?r.mode||'none':'none', pick=mode==='returning'?'none':mode;
  const files=(n:number)=>`${n} ${n===1?'bestand':'bestanden'}`;
  const status=mode==='returning'?`${recHint.returning} · nog ${files(r.left||0)}`
    :mode==='none'&&r.held&&r.cleanup?`Alles staat weer op Deze server. Opruimen op ${m.name}: nog ${files(r.cleanup)}; Sporen wachten daar 7 uur voor wie ze nog afspeelt.`:recHint[mode];
  return `<div class="admduty admrec" data-row="class:recordings" data-mode="${esc(mode)}">
    <span class="admdutyname"><span>Opnames</span></span>
    <div class="admseg" role="radiogroup" aria-label="Opnames op ${esc(m.name)}">${recModes.map(([v,l])=>`<label><input type="radio" name="rec-${esc(m.id)}" value="${v}" data-rec="${esc(m.id)}"${v===pick?' checked':''}><span>${l}</span></label>`).join('')}</div>
    <p class="small" data-status>${esc(status)}</p>
    ${storageWarning(o)}
    <div class="admrecnote"><p class="small" data-rec-note>Inclusief Sporen en foto’s zonder locatie. De opslag van foto’s en video’s kan verschillen. Kies bij Video’s wat met opnames meegaat.${r.bands?` <b data-rec-bands-n>${r.bands} ${r.bands===1?'band kiest':'banden kiezen'} zelf.</b>`:''}</p>
      <button type="button" class="sm" data-rec-bands="${esc(m.id)}">Per band anders…</button></div>
    ${r.held?'<div class="small" data-move-steps aria-live="polite"></div>':''}</div>`;
}

// Count only the copies each band's policy calls for. Local exceptions
// should never leave the meter stuck below 100%.
export function paintMove(root:HTMLElement,data:PlacementReport|null){
  const box=root.querySelector<HTMLElement>('[data-move-steps]');
  if(!box)return;
  const id=box.closest<HTMLElement>('[data-machine]')?.dataset.machine;
  if(!data||data.worker?.machine!==id){box.textContent='Wachten op de opslagcontrole…';return}
  let total=0,done=0;
  for(const band of data.bands){
    const local=(band.override||data.default)==='local';
    total+=band.Total+band.Sets+(band.Media||0);
    done+=local?band.Local+band.LocalSets+(band.LocalMedia||0):band.Remote+band.RemoteSets+(band.RemoteMedia||0);
  }
  const t=data.transfers,failed=t.access+t.checksum+t.target+t.generation+t.other;
  const remaining=t.running+t.queued+t.waiting;
  const status=failed?`${failed} overdrachten mislukt. Controleer de opslag bij Verplaatsen.`:
    !data.worker?.connected?'Geen verbinding. Kopiëren gaat verder zodra de machine terug is.':
    remaining?`${t.running} bezig · ${t.queued+t.waiting} in de wachtrij`:
    done<total?'Wachten op de volgende controle.':total?'Alle gekozen kopieën zijn gecontroleerd.':'Nog geen bestanden om te verplaatsen.';
  const html=`${total?`<progress max="${total}" value="${done}" aria-label="Bestanden op de gekozen bestemming"></progress>
    <p>${done} van ${total} op de gekozen bestemming</p>`:''}<p${failed?' role="alert"':''}>${status}</p>`;
  if(box.innerHTML!==html)box.innerHTML=html;
}

function dutyRow(m:OvMachine, r:OvRow, o:Overview) {
  const label=rowTitle(r,m.builtin);
  if(r.subject==='class:video'&&o.video){
    if(m.builtin)return videoRow(o.video, o.video.target==='worker'?storageWarning(o):'');
    return textRow(m,r,label,'','Kies de opslag van video’s bij Deze server.',{id:'app',name:'Deze server',row:'class:video'});
  }
  if(!m.builtin&&r.subject==='class:recordings')return recordingsRow(m,r,o);
  // Deze server's data rows say where it lives and link to the machine that has the setting.
  if(m.builtin&&['class:recordings','class:media','class:catalogue','class:backups'].includes(r.subject)){
    const holder=holderOf(o,r.subject==='class:media'?'class:recordings':r.subject);
    const row=textRow(m,r,label,esc(rowStatus(r,true)),whyText(r.why,r.subject,m.name),holder?{id:holder.id,name:holder.name,row:r.subject==='class:media'?'class:recordings':r.subject}:undefined);
    // The catalogue's place and moves sit with whoever serves it: here
    // while no machine has the duty.
    return r.subject==='class:catalogue'&&!holder?row.replace(/<\/div>$/,'<div data-catwhere></div></div>'):row;
  }
  if(r.subject==='class:catalogue'&&!r.held){
    const holder=holderOf(o,r.subject);
    if(holder)return textRow(m,r,label,'',`Verplaats de catalogus eerst terug vanaf ${holder.name}.`,{id:holder.id,name:holder.name,row:r.subject});
  }
  const locked=!!r.fixed||!!r.with||!r.can&&!r.held||m.status==='revoked';
  let status=esc(rowStatus(r,m.builtin));
  if(locked){
    const why=r.with&&r.can?`Volgt ${rowTitle({subject:r.with},m.builtin)}.`:whyText(r.why,r.subject,m.name);
    return textRow(m,r,label,status,why);
  }
  // Deze server's reserve delay is set in its own row.
  if(m.builtin&&r.held&&r.reserve_s&&r.subject.startsWith('job:')){
    const opts=[...new Set([...reserves,r.reserve_s])].sort((a,b)=>a-b);
    status=`<label class="small">reserve na <select data-reserve="${esc(r.subject.slice(4))}" data-rev="${r.rev||0}" aria-label="${esc(label)}: Deze server springt in na">
      ${opts.map(n=>`<option value="${n}"${n===r.reserve_s?' selected':''}>${delay(n)}</option>`).join('')}</select></label>${r.running?` · ${r.running} bezig`:''}`;
  }
  const why=!r.can?whyText(r.why,r.subject,m.name):'';
  return `<div class="admduty" data-row="${esc(r.subject)}">
    <label><input type="checkbox" data-duty="${esc(r.subject)}"${r.held?' checked':''}> <span>${esc(label)}</span></label>
    <span data-status class="small">${status}</span>
    ${why?`<p class="small" data-why>${esc(why)}</p>`:''}
    ${r.subject==='class:catalogue'&&r.held?'<div data-catwhere></div>':''}</div>`;
}

function card(m:OvMachine, o:Overview, extra:(m:OvMachine,o:Overview)=>string) {
  const [label,warn]=statusLabel[m.status];
  const paused=m.state!=='revoked'&&!!m.paused;
  const offers:Offers=m.offers||{};
  const t=offerText(offers);
  // On a machine card photos and videos are part of Opnames (one choice).
  const keep=m.rows.filter(r=>r.group==='keep'&&(m.builtin||r.subject!=='class:media')), make=m.rows.filter(r=>r.group==='make');
  const doing=m.rows.some(r=>r.held);
  const space=m.health.folders.filter(f=>f.ok&&f.disk_free>0);
  const spaceLine=space.length?space.filter((f,i)=>space.findIndex(g=>g.disk_free===f.disk_free)===i)
    .map(f=>`${freeOnDisk(f.disk_free)} (${classLabels[f.class]||f.class})`).join(' · '):'';
  const facts=[m.version?esc(m.version):'',m.health.cpus?`${m.health.cpus} kernen`:'',m.health.ffmpeg?'ffmpeg':m.builtin?'zonder ffmpeg':''].filter(Boolean).join(' · ');
  const bulk=!m.builtin&&m.state!=='revoked'?make.filter(r=>r.can&&!r.held):[];
  const consequences=m.consequences?.length?`<ul class="small" data-consequences>${m.consequences.map(c=>`<li>${esc(consequenceText(c))}</li>`).join('')}</ul>`:'';
  const typicals=m.builtin?make.filter(r=>typical(r)).map(r=>fact(esc(rowTitle(r,true)),`<span data-typical="${esc(r.subject.slice(4))}">${esc(typical(r))}</span>`)).join(''):'';
  return `<article class="admcard admmach" id="admMachine-${esc(m.id)}" data-machine="${esc(m.id)}" data-status="${m.status}"${m.builtin?' data-builtin':''}>
    <header><h4>${icon(m.builtin?'device':'link')} ${esc(m.name)}</h4>${paused?`<span class="admpill" data-paused>Gepauzeerd</span>`:''}<span class="admpill${warn?' warn':''}">${label}</span></header>
    ${facts?`<p class="small" data-facts>${facts}</p>`:''}
    ${spaceLine?`<p class="small" data-space>${esc(spaceLine)}</p>`:''}
    ${m.builtin?'<p class="small">Hier draait Akkoord, met de database en de sleutels. Alles werkt ook met alleen deze server.</p>':''}
    ${paused?`<p class="small admworkerhint" data-pause-note>Gepauzeerd sinds ${esc(when(m.paused!))}. ${esc(pauseText(m))} De taken blijven aangevinkt.</p>`:''}
    ${m.status==='unreachable'?`<p class="small admworkerhint warn">Al 20 seconden geen contact. Draait <code>akkoord-machine</code> en is ${esc((o.listen||[]).join(' of ')||'deze server')} bereikbaar?</p>`:''}
    ${consequences}
    ${m.state==='revoked'?'':`<div data-duties="${esc(m.id)}">
      ${!m.builtin&&!doing?`<p class="small" data-idle>Doet nog niets. Kies hieronder wat ${esc(m.name)} doet.</p>`:''}
      ${keep.length?`<fieldset><legend>Bewaren</legend>${keep.map(r=>dutyRow(m,r,o)).join('')}${grantHelp(m,offers)}</fieldset>`:''}
      <fieldset><legend>Maken</legend>${make.length?make.map(r=>dutyRow(m,r,o)).join(''):`<p class="small">${esc(t.make)}.</p>`}</fieldset>
      ${bulk.length>1?`<button type="button" class="sm" data-all="${esc(m.id)}">Alles wat ${esc(m.name)} kan</button>`:''}
    </div>`}
    <details data-details="${esc(m.id)}"><summary class="small">Details</summary>
      <dl>${m.builtin?fact('Versie',esc(m.version)):fact('Versie',esc(m.version||'Niet gemeld'))+fact('Laatste contact',esc(when(m.seen)))}
        ${!m.builtin&&t.host?fact('Machine',esc(t.host)):''}
        ${!m.builtin?fact('Kan',esc(t.make))+fact('Mappen',esc(t.pools)):''}
        ${t.checks?fact('Zelftest',esc(t.checks)):''}
        ${managedFolders(m,offers)}
        ${m.health.folders.filter(f=>!m.folders?.some(g=>g.class===f.class)).map(f=>fact(esc('Map · '+(classLabels[f.class]||f.class)),f.ok?`${esc(freeOnDisk(f.disk_free))}${f.total?` van ${esc(bytes(f.total))}`:''}`:esc(reasons[f.reason||'']||'niet bruikbaar'))).join('')}
        ${m.builtin?'':m.state==='revoked'?fact('Ingetrokken',esc(m.revoked?date(m.revoked):'')):fact('Toegang',`Wederzijdse TLS · certificaat tot ${esc(date(m.cert_not_after))}, vernieuwt zichzelf`)}
        ${m.allow_from&&m.state!=='revoked'?fact('Vanaf',esc(m.allow_from)):''}
        ${m.builtin?'':fact('Gekoppeld',esc(date(m.created)+(m.created_by?' · code van '+m.created_by:'')))}
        ${typicals}</dl>
      ${!m.builtin&&m.state==='active'?`<p class="small">Mijn machine in Ik · ${m.status_account?'Account #'+m.status_account:'Nog niet gekoppeld'}</p>
        <button type="button" class="sm" data-machine-reader="${esc(m.id)}">${m.status_account?'Eigenaar wijzigen':'Eigenaar koppelen'}</button>`:''}
      ${extra(m,o)}</details>
    ${m.state!=='revoked'?`<div class="admacts"><button type="button" class="sm" data-machine-jobs="${esc(m.id)}">${icon('list')} Taken</button>${m.builtin?'':`<button type="button" class="sm${paused?' pri':''}" data-machine-pause="${esc(m.id)}" data-on="${paused?'':'1'}">${icon(paused?'play':'pause')} ${paused?'Hervatten':'Pauzeren'}</button><button type="button" class="sm" data-machine-retire="${esc(m.id)}">Uitfaseren</button><button type="button" class="sm" data-machine-revoke="${esc(m.id)}">Toegang intrekken</button>`}</div>`:''}
  </article>`;
}

export interface PageHooks {
  /** Extra details in a card (the Sporen devices), as HTML. */
  extra:(m:OvMachine,o:Overview)=>string;
  /** After every draw: mount what extra() left room for. */
  drawn:(o:Overview)=>void;
  /** After a change: refresh the boxes that read the same state. */
  changed:()=>void;
  /** Mount the catalogue's place and moves under its row on the card. */
  catalogue?:(box:HTMLElement)=>void;
}

const dutyErr:Record<string,string>={
  datasets:'Kies eerst minstens één bron bij Server → Liedjes → Catalogus.',
  offline:'De machine is gepauzeerd of niet bereikbaar. Hervat de machine of wacht tot die weer verbonden is.',
  stale:'De keuze is intussen gewijzigd. Bekijk het voorstel opnieuw.',  offer:'Die machine biedt dat (nu) niet aan.', storage:'Opnames op een machine staan op deze server niet aan. Zet AKKOORD_MACHINES_LISTEN en deploy opnieuw.',
  held:'Een andere machine bewaart dit al. Haal het daar eerst weg.', in_use:'Er staan nog opnames op deze machine. Kies bij Opnames eerst Niet hier, ook per band, en wacht tot alles terug is.', session:'De opslag veranderde intussen. Herlaad de pagina.',
  last:'Niemand anders doet dit. Vink het eerst aan op een andere machine of op Deze server.', fixed:'Dit blijft altijd op deze server.', builtin:'Deze server kan niet weg.' };

// The open state of details and the scroll position survive a redraw.
function keepOpen(root:HTMLElement) {
  const open=new Set([...root.querySelectorAll<HTMLDetailsElement>('details[data-details]')].filter(d=>d.open).map(d=>d.dataset.details!));
  const ov=root.querySelector<HTMLDetailsElement>('#admOverview');
  const ovOpen=ov&&!ov.hidden?ov.open:undefined;
  return ()=>{
    for(const d of root.querySelectorAll<HTMLDetailsElement>('details[data-details]'))d.open=open.has(d.dataset.details!);
    const o=root.querySelector<HTMLDetailsElement>('#admOverview');
    if(o&&ovOpen!==undefined)o.open=ovOpen;
  };
}

/** Draws the Machines section from one snapshot; returns it, or null. */
export async function drawMachineCards(root:HTMLElement, adm:Admin, hooks:PageHooks, given?:Overview):Promise<Overview|null> {
  const r=given?{ok:true,j:given}:await adm<Overview>('GET','/api/admin/machines/overview');
  if(!root.isConnected)return null;
  const summary=root.querySelector<HTMLElement>('#admMachSummary')!;
  if(!r.ok){summary.querySelector('span')!.textContent='Machines laden lukte niet.';summary.dataset.level='warn';return null}
  const o=r.j as Overview;
  const restore=keepOpen(root);
  const s=summaryText(o);
  summary.dataset.level=s.level;
  summary.querySelector('span')!.textContent=s.text;
  root.querySelector<HTMLElement>('[data-listener]')!.innerHTML=o.listener==='off'
    ?'<p class="small admworkerhint" data-machines-off>Koppelen staat uit. Zet <code>AKKOORD_MACHINES_LISTEN</code> in de deploy-instellingen (een privé adres, bijvoorbeeld <code>127.0.0.1:42090</code>) en deploy opnieuw.</p>'
    :o.listener==='failed'?'<p class="small admworkerhint warn" role="alert">De koppelpoort kon niet open. Controleer het adres in <code>AKKOORD_MACHINES_LISTEN</code> en het serverlog.</p>'
    :`<p class="small" data-listen>Machines maken zelf verbinding met deze server via wederzijdse TLS op ${esc(o.listen.join(' · '))}. Een nieuwe machine doet niets tot je kiest wat hij doet.</p>`;
  const live=o.machines.filter(m=>m.state!=='revoked'), gone=o.machines.filter(m=>m.state==='revoked');
  const ov=root.querySelector<HTMLDetailsElement>('#admOverview')!;
  const first=ov.hidden;
  ov.hidden=live.length<2;
  ov.querySelector<HTMLElement>('[data-overview]')!.innerHTML=live.length<2?'':overview(o);
  if(first&&!ov.hidden)ov.open=root.getBoundingClientRect().width>620;
  root.querySelector<HTMLElement>('#admMachineCards')!.innerHTML=live.map(m=>card(m,o,hooks.extra)).join('');
  root.querySelector<HTMLElement>('[data-revoked]')!.innerHTML=gone.length?`<details><summary class="small">Ingetrokken (${gone.length})</summary><div id="admMachineGone">${gone.map(m=>card(m,o,hooks.extra)).join('')}</div></details>`:'';
  restore();
  bind(root,adm,o,hooks);
  const cat=root.querySelector<HTMLElement>('#admMachineCards [data-catwhere]');
  if(cat&&hooks.catalogue){cat.id='admCatWhere';hooks.catalogue(cat)}
  hooks.drawn(o);
  return o;
}

/** Scrolls to a machine's card (and a row in it) and outlines it once. */
export function showCard(root:HTMLElement, id:string, row?:string) {
  const c=root.querySelector<HTMLElement>(`[data-machine="${CSS.escape(id)}"]`);
  if(!c)return;
  const target=row&&c.querySelector<HTMLElement>(`[data-row="${CSS.escape(row)}"]`)||c;
  target.scrollIntoView({block:'center'});
  target.classList.add('flash');
  setTimeout(()=>target.classList.remove('flash'),1600);
}

function bind(root:HTMLElement, adm:Admin, o:Overview, hooks:PageHooks) {
  const redraw=async()=>{ await drawMachineCards(root,adm,hooks); hooks.changed() };
  bindVideo(root,adm,redraw);
  const find=(id:string)=>o.machines.find(m=>m.id===id)!;
  for(const b of root.querySelectorAll<HTMLButtonElement>('[data-machine-reader]'))b.onclick=async()=>{
    const m=find(b.dataset.machineReader!);
    const raw=await modal({title:`Eigenaar van ${m.name}`,field:{label:'Accountnummer',type:'number',min:1,optional:!!m.status_account,value:m.status_account?.toString()},
      note:'Zoek het nummer op in Beheer → Accounts. De eigenaar ziet in Ik alleen de machinenaam, aantallen, vrije ruimte en of de machine uit kan.'+(m.status_account?' Maak het veld leeg om te ontkoppelen.':''),ok:'Controleren'});
    if(typeof raw!=='string')return;
    const account=Number(raw);
    if(account===(m.status_account||0))return;
    let note='Het huidige account ziet de machine niet meer in Ik.';
    if(account){
      const res=await adm<{items:{id:number;name:string}[]}>('GET','/api/admin/accounts?page=1&account='+account);
      const person=res.ok&&res.j.items.find(a=>a.id===account);
      if(!person){toast('Dit account is niet gevonden.');return}
      note=esc(`${person.name} (#${account}) kan de status van ${m.name} bekijken. Dit geeft geen beheerrechten.`);
    }
    if(!await modal({title:account?'Eigenaar koppelen?':'Eigenaar ontkoppelen?',note,ok:account?'Koppelen':'Ontkoppelen'}))return;
    const res=await adm('PUT','/api/admin/machines/'+encodeURIComponent(m.id)+'/status-account',{account,rev:m.rev});
    toast(res.ok?(account?'Eigenaar gekoppeld.':'Eigenaar ontkoppeld.'):res.status===409?'Iemand anders wijzigde de machine. Controleer de nieuwe gegevens.':'Opslaan lukte niet.');
    await redraw();
  };
  for(const b of root.querySelectorAll<HTMLButtonElement>('[data-folder],[data-remove-folder]'))b.onclick=async()=>{
    const m=find(b.closest<HTMLElement>('[data-machine]')!.dataset.machine!);
    if(await chooseFolder(adm,m,b.dataset.folder||b.dataset.removeFolder!,!!b.dataset.removeFolder))await redraw();
  };
  for(const b of root.querySelectorAll<HTMLButtonElement>('[data-copy-grant]'))b.onclick=async()=>{
    toast(await copy(b.closest('[data-grant]')!.querySelector('code')!.textContent||'')?'Gekopieerd.':'Selecteer en kopieer de opdracht.',2500);
  };
  for(const a of root.querySelectorAll<HTMLAnchorElement>('a[data-goto]'))a.onclick=e=>{e.preventDefault();showCard(root,a.dataset.goto!,a.dataset.row)};
  for(const c of root.querySelectorAll<HTMLInputElement>('input[data-rec]'))c.onchange=async()=>{
    const m=find(c.dataset.rec!);
    const row=m.rows.find(r=>r.subject==='class:recordings');
    const was=row?.held?(row.mode==='returning'?'none':row.mode||'none'):'none';
    if(!await setRecordings(adm,o,m,c.value,was)){
      const back=root.querySelector<HTMLInputElement>(`input[data-rec="${CSS.escape(m.id)}"][value="${was}"]`);
      if(back)back.checked=true;
      return;
    }
    await redraw();
  };
  for(const b of root.querySelectorAll<HTMLButtonElement>('[data-rec-bands]'))b.onclick=()=>void perBand(adm,o,find(b.dataset.recBands!),redraw);
  for(const box of root.querySelectorAll<HTMLElement>('[data-duties]'))for(const c of box.querySelectorAll<HTMLInputElement>('[data-duty]'))c.onchange=async()=>{
    const m=find(box.dataset.duties!), on=c.checked, subject=c.dataset.duty!;
    c.disabled=true;
    const ok=await setDuty(adm,o,m,subject,on);
    if(!ok)c.checked=!on;
    await redraw();
  };
  for(const b of root.querySelectorAll<HTMLButtonElement>('[data-all]'))b.onclick=async()=>{
    const m=find(b.dataset.all!), rows=m.rows.filter(r=>r.group==='make'&&r.can&&!r.held);
    const names=rows.map(r=>rowTitle(r,false).toLowerCase());
    const go=await modal({title:`Alles wat ${m.name} kan?`,note:esc(`${m.name} gaat dit maken: ${names.join(', ')}. Waar Deze server het ook doet, blijft die reserve. Opslag en de catalogus vink je apart aan.`),ok:'Aanvinken'});
    if(go!=='ok'&&go!==true)return;
    b.disabled=true;
    let rev=m.rev;
    for(const r of rows){
      const res=await adm<{rev:number}>('PUT',`/api/admin/machines/${encodeURIComponent(m.id)}/duties`,{subject:r.subject,on:true,rev});
      if(!res.ok){toast('Niet alles lukte. Bekijk de machine opnieuw.',6000,'shake');break}
      rev=res.j.rev;
    }
    if(rev!==m.rev)toast(`${m.name} maakt nu ${names.join(', ')}.`);
    await redraw();
  };
  for(const sel of root.querySelectorAll<HTMLSelectElement>('select[data-reserve]'))sel.onchange=async()=>{
    sel.disabled=true;
    const res=await adm('PUT','/api/admin/job-placement/'+encodeURIComponent(sel.dataset.reserve!),{fallback_s:Number(sel.value),rev:Number(sel.dataset.rev)});
    toast(res.ok?`Deze server springt nu in na ${delay(Number(sel.value))}.`:res.status===409?'Iemand anders wijzigde dit. Opnieuw geladen.':'Opslaan lukte niet.');
    await redraw();
  };
  for(const b of root.querySelectorAll<HTMLButtonElement>('[data-machine-pause]'))b.onclick=async()=>{
    const m=find(b.dataset.machinePause!), on=b.dataset.on==='1';
    b.disabled=true;
    const res=await adm('POST',`/api/admin/machines/${encodeURIComponent(m.id)}/pause`,{paused:on,rev:m.rev});
    if(res.ok)toast(on?`${m.name} is gepauzeerd. Waar Deze server reserve is, neemt die het werk over.`:`${m.name} doet weer mee.`);
    else toast(res.status===409?'De machine veranderde intussen. Bekijk hem opnieuw.':on?'Pauzeren lukte niet.':'Hervatten lukte niet.',6000,'shake');
    await redraw();
  };
  for(const b of root.querySelectorAll<HTMLButtonElement>('[data-machine-retire]'))b.onclick=async()=>{
    const m=find(b.dataset.machineRetire!);
    b.disabled=true;
    const chk=await adm<{blockers:string[]}>('GET',`/api/admin/machines/${encodeURIComponent(m.id)}/retire`);
    b.disabled=false;
    if(!chk.ok){toast('Controleren lukte niet.',6000,'shake');return}
    const left=chk.j.blockers||[];
    const steps=(m.duties||[]).map(subject=>{
      const blocked=left.includes(subject.slice(6));
      const hint=subject==='class:recordings'?blocked?'Kies Niet hier, controleer ook de keuzes per band. Wacht tot alles terug is.':'Alles is terug.':
        subject==='class:catalogue'?blocked?'Kies Terug naar Deze server of Uit.':'Zoekt hier niet meer.':
        subject==='class:backups'?'Nieuwe back-ups stoppen. Controleer je andere back-up.':
        subject==='job:parts'?'Zonder andere machine wachten de sporen.':'Nieuwe taken gaan naar een andere machine of Deze server.';
      return `<li><strong>${esc(rowTitle({subject},false))}</strong> · ${hint}${blocked?` <button class="sm" value="${esc(subject)}">Bekijk stap</button>`:''}</li>`;
    });
    const action=await machinePlan(`${m.name} uitfaseren?`,`${steps.length?`<ul>${steps.join('')}</ul>`:''}<p>${left.length?'Rond de stappen eerst af. De machine blijft verbonden.':'Er staat niets meer op dat deze server nodig heeft. Opnieuw koppelen kan met een nieuwe code.'}</p>`,left.length?'':'Loskoppelen');
    if(action.startsWith('class:')){showCard(root,m.id,action);return}
    if(action!=='approve'||left.length)return;
    const res=await adm('POST',`/api/admin/machines/${encodeURIComponent(m.id)}/retire`,{rev:m.rev});
    if(res.ok)toast(`${m.name} is uitgefaseerd.`);
    else toast(res.status===409?'Er kwam intussen iets bij op de machine. Kijk opnieuw.':'Uitfaseren lukte niet.',6000,'shake');
    await redraw();
  };
  for(const b of root.querySelectorAll<HTMLButtonElement>('[data-machine-revoke]'))b.onclick=async()=>{
    const m=find(b.dataset.machineRevoke!);
    if(!await modal({title:`Toegang van ${m.name} intrekken?`,note:'Voor noodgevallen. De machine wordt direct losgekoppeld en het certificaat werkt nooit meer; wat alleen hij deed, doet Deze server weer. Kopieën op de machine blijven daar en zijn vanaf nu onbereikbaar. Netjes stoppen doe je met Uitfaseren.',ok:'Toegang intrekken'}))return;
    if(!b.isConnected)return;
    b.disabled=true;
    const res=await adm('POST',`/api/admin/machines/${encodeURIComponent(m.id)}/revoke`,{rev:m.rev});
    if(res.ok)toast(`Toegang van ${m.name} ingetrokken.`);
    else toast(res.status===409?'De machine veranderde intussen. Bekijk hem opnieuw.':'Intrekken lukte niet.',6000,'shake');
    await redraw();
  };
  const add=root.querySelector<HTMLButtonElement>('[data-machine-add]')!;
  add.onclick=()=>{
    if(o.listener!=='on'){
      void modal({title:'Koppelen staat uit',note:'Zet <code>AKKOORD_MACHINES_LISTEN</code> in de deploy-instellingen (een privé adres, bijvoorbeeld <code>127.0.0.1:42090</code>) en deploy opnieuw. Daarna kun je hier een machine toevoegen. <span data-grant-intro>'+grantIntro+'</span>',ok:'Begrepen'});
      return;
    }
    void addMachine(adm,async id=>{await redraw(); if(id)showCard(root,id)});
  };
}

const modeWords:Record<string,string>={none:'Niet hier',copy:'Kopie hier',only:'Alleen hier',inherit:'Zoals de server'};
const modeOf:Record<string,string>={local:'none','local+s3':'copy','s3+local':'copy',s3:'only','':'inherit'};
interface MoveSize {bytes:number; local:number; remote:number}
interface MovePlan {
  from:string; to:string; band?:string; exceptions:{band:string;policy:string}[];
  originals:MoveSize; parts:MoveSize; media:MoveSize;
  to_local:number; to_remote:number; retain:number; verify:number; retire_local:number; retire_remote:number;
  running:number; queued:number; cache:number; limit:number;
  space:{free:number;reserve:number;pending:number;known:boolean};
  local_peak:number; remote_peak:number; media_peak:number; media_free:number; remote_free:number;
  blocked?:string; plan?:string;
}
const moveBlocked:Record<string,string>={
  paused:'De machine is gepauzeerd. Hervat haar taken en bekijk de wijziging opnieuw.',
  offline:'De machine of opslagmap is onbereikbaar. Probeer opnieuw zodra de verbinding terug is.',
  inventory:'Wacht tot de controle van de opslagmap klaar is. Controleer ontbrekende of onbekende bestanden.',
  receipt:'Er ontbreekt een geldige kopie of de bestemming klopt niet. Controleer de opslag.',
  mirror:'Kies eerst Kopie hier. Zodra de machine haar opslagmap heeft gecontroleerd, kun je Alleen hier kiezen.',
  remote_space:'Op de machine is te weinig ruimte of de vrije ruimte is onbekend.',
  local_space:'Op Deze server is te weinig ruimte of de vrije ruimte is onbekend. Laat ook ruimte over voor lopende uploads.',
  media_space:'Controleer de beschikbare ruimte voor foto’s en video’s op Deze server.',
};

// A native dialog so the detail rows and the explicit backup confirmation
// stay together, including over the band picker on a phone.
function reviewMove(p:MovePlan,m:OvMachine,mode:string,o:Overview):Promise<boolean>{
  const name=esc(m.name), only=p.to==='s3', local=p.to==='local';
  const place=(policy:string)=>policy==='local'?'Deze server':policy==='s3'?name:'Deze server en '+name;
  const title=only?`Alleen op ${name}?`:local?'Terug naar Deze server?':`Kopie op ${name}?`;
  const size=(label:string,x:MoveSize)=>`<div><b>${label} · ${bytes(x.bytes)}</b><br>${bytes(x.local)} lokaal · ${bytes(x.remote)} gecontroleerd op ${name}</div>`;
  const back=document.activeElement as HTMLElement|null;
  const {dialog:d,show}=formDialog('ask');
  d.className='dlg';d.id='admStoragePlan';d.setAttribute('aria-labelledby','admStoragePlanTitle');
  d.innerHTML=`<form method="dialog"><h2 id="admStoragePlanTitle">${icon('archive')}<span>${title}</span></h2>
    <p>${p.band?`<b>${esc(p.band)}</b>`:'<b>Alle bands zonder eigen keuze</b>'}<br>${place(p.from)} → ${place(p.to)}${mode==='inherit'?' (zoals de server)':''}</p>
    ${local?'':storageWarning(o)}
    ${p.blocked?`<p role="alert">${esc(moveBlocked[p.blocked]||dutyErr[p.blocked]||'Opnieuw controleren is nodig.')}</p>`:''}
    <p data-move-bytes>${p.to_remote?`<b>${bytes(p.to_remote)}</b> naar ${name}. `:''}${p.to_local?`<b>${bytes(p.to_local)}</b> naar Deze server. `:''}
      ${!p.to_local&&!p.to_remote?'Er hoeven nu geen bestanden gekopieerd te worden. ':''}
      ${bytes(p.verify)} controleren. ${bytes(p.retain)} aan bestaande kopieën blijft staan.
      ${p.retire_local?`Na controle verdwijnt ${bytes(p.retire_local)} van Deze server. `:''}${p.retire_remote?`Na controle verdwijnt ${bytes(p.retire_remote)} van ${name}.`:''}</p>
    <div class="small admMoveSizes">${size('Originelen',p.originals)}${size('Sporen',p.parts)}${size('Foto’s en video’s',p.media)}</div>
    ${p.exceptions.length?`<details data-exceptions><summary>Eigen keuze blijft gelden (${p.exceptions.length})</summary>${p.exceptions.map(b=>`<p class="small">${esc(b.band)} · ${place(b.policy)}</p>`).join('')}</details>`:''}
    <details data-move-space><summary>Schijfruimte, cache en lopend werk</summary>
      <p class="small">Deze server · ${p.space.known?freeOnDisk(p.space.free):'Vrije ruimte onbekend'} · ${bytes(p.space.reserve)} reserve · ${bytes(p.space.pending)} voor uploads. Extra nodig voor audio en Sporen tot ${bytes(p.local_peak)}.</p>
      ${p.media_peak?`<p class="small">Foto’s en video’s · ${freeOnDisk(p.media_free)} · extra nodig ${bytes(p.media_peak)}.</p>`:''}
      <p class="small">${name} · ${bytes(p.remote_free)} beschikbaar · extra nodig tot ${bytes(p.remote_peak)}, inclusief verpakking.</p>
      <p class="small">Afspeelcache · ${bytes(p.cache)} van maximaal ${bytes(p.limit)}. ${p.running} overdrachten bezig · ${p.queued} in de wachtrij.</p>
    </details>
    <p class="small" data-rollback>${only?`Zonder ${name} kun je deze originelen niet openen. De afspeelcache biedt geen garantie. Kies <b>Niet hier</b> om de bestanden eerst terug te halen en te controleren op Deze server.`:local?`De kopie op ${name} blijft tot het terughalen gelukt is. Kies later <b>Kopie hier</b> om weer een kopie te maken.`:`Deze server houdt een afspeelbaar origineel, ook als ${name} uitvalt. Met <b>Niet hier</b> haal je de kopie na controle weer weg.`}
      Toegang en delen blijven gelijk. Volg de voortgang bij Verplaatsen.</p>
    ${only?`<p class="small">De databaseback-up bevat deze bestanden niet. Controleer een aparte back-up van de opslagmap, inclusief het herstel met de juiste sleutels.</p>`:''}
    ${only&&!p.blocked?'<label class="check"><input type="checkbox" name="backup" required><span>Ik heb het herstel uit een aparte back-up getest. De lokale originelen mogen na controle weg.</span></label>':''}
    <div class="dlga"><button type="button" data-cancel>${p.blocked?'Sluiten':'Annuleren'}</button>${p.plan?`<button class="pri" value="approve">${modeWords[mode]}</button>`:''}</div></form>`;
  document.body.append(d);
  return new Promise(resolve=>{
    d.querySelector<HTMLButtonElement>('[data-cancel]')!.onclick=()=>{void surface.dismiss()};
    d.onclose=()=>{d.remove();back?.focus?.({preventScroll:true});resolve(d.returnValue==='approve')};
    const surface=show({opener:back});
  });
}

async function setRecordings(adm:Admin,o:Overview,m:OvMachine,mode:string,was:string,band=0){
  if(mode===was)return false;
  const url=`/api/admin/machines/${encodeURIComponent(m.id)}/recordings`;
  const input={mode,band,rev:m.rev,session:o.storage_session};
  const r=await adm<MovePlan>('PUT',url,{...input,preview:true});
  if(!r.ok){toast('De opslag kon niet worden gecontroleerd. Open Machines opnieuw.',6000,'shake');return false}
  if(!await reviewMove(r.j,m,mode,o))return false;
  const res=await adm<{reason?:string;mode:string;rev:number}>('PUT',url,{...input,plan:r.j.plan,backup:r.j.to==='s3'});
  if(!res.ok){
    toast(dutyErr[res.j?.reason||'']||(res.status===409?'De controle is verlopen of er is iets gewijzigd. Bekijk de wijziging opnieuw.':'Opslaan lukte niet.'),8000,'shake');
    return false;
  }
  m.rev=res.j.rev;
  toast(`${r.j.band||'Standaardopslag'} · ${modeWords[mode]}. De voortgang staat bij Opnames.`,4000,'nod');
  return true;
}

// Per band anders…: a band that chose its own place. The server's choice
// stays the default; nothing here is disabled.
async function perBand(adm:Admin, o:Overview, m:OvMachine, done:()=>Promise<void>) {
  const r=await adm<{default:string;bands:{id:number;band:string;override:string}[]}>('GET','/api/admin/storage');
  if(!r.ok){toast('Banden laden lukte niet.',6000,'shake');return}
  const words:Record<string,string>={local:'Niet hier','local+s3':'Kopie hier','s3+local':'Kopie hier',s3:'Alleen hier'};
  const def=words[r.j.default]||'Niet hier';
  const back=document.activeElement as HTMLElement|null;
  const {dialog:d,show}=formDialog('panel');
  d.className='dlg'; d.id='admPerBand'; d.setAttribute('aria-labelledby','admPerBandH');
  d.innerHTML=`<form method="dialog"><h2 id="admPerBandH">${icon('archive')}<span>Opnames per band op ${esc(m.name)}</span></h2>
    <p class="small">Een band zonder eigen keuze volgt de server: <b>${esc(def)}</b>.</p>
    ${r.j.bands.length?`<div class="admperband">${r.j.bands.map(b=>`<label class="dlgf"><span>${esc(b.band)}</span><select data-band="${b.id}">
      <option value=""${b.override?'':' selected'}>Zoals de server · ${esc(def)}</option>
      <option value="local"${b.override==='local'?' selected':''}>Niet hier</option>
      <option value="local+s3"${b.override==='local+s3'||b.override==='s3+local'?' selected':''}>Kopie hier</option>
      <option value="s3"${b.override==='s3'?' selected':''}>Alleen hier</option></select></label>`).join('')}</div>`:'<p class="small">Nog geen banden.</p>'}
    <div class="dlga"><button class="pri" value="">${labelText('runband.finish')}</button></div></form>`;
  document.body.append(d);
  let changed=false;
  d.onclose=()=>{d.remove();back?.focus?.({preventScroll:true});if(changed)void done()};
  for(const sel of d.querySelectorAll<HTMLSelectElement>('select[data-band]'))sel.onchange=async()=>{
    const band=Number(sel.dataset.band), b=r.j.bands.find(x=>x.id===band)!, policy=sel.value;
    const was=b.override==='s3+local'?'local+s3':b.override;
    if(await setRecordings(adm,o,m,modeOf[policy],modeOf[was],band)){
      b.override=policy;changed=true;
    }else sel.value=was;
  };
  show({opener:back,dirty:()=>false});
}

function machinePlan(title:string,html:string,ok:string,alt=''):Promise<string>{
  const {dialog:d,show}=formDialog('ask');
  d.id='admMachinePlan'; d.className='dlg';d.setAttribute('aria-labelledby','admMachinePlanTitle');
  d.innerHTML=`<form method="dialog"><h2 id="admMachinePlanTitle">${esc(title)}</h2>${html}
    <div class="dlga"><button value="cancel" autofocus>Annuleren</button>${alt?`<button value="off">${esc(alt)}</button>`:''}
      ${ok?`<button class="pri" value="approve">${esc(ok)}</button>`:''}</div></form>`;
  document.body.append(d);
  return new Promise(resolve=>{d.onclose=()=>{d.remove();resolve(d.returnValue)};show()});
}

interface CataloguePlan {plan:string;where:string;pending?:string;datasets:string[];need:number;free:number;reason?:string}
async function setCatalogue(adm:Admin,m:OvMachine,on:boolean){
  const url=`/api/admin/machines/${encodeURIComponent(m.id)}/duties`;
  const body={subject:'class:catalogue',on,rev:m.rev,where:on?'worker':'local'};
  const review=async()=>adm<CataloguePlan>('PUT',url,{...body,preview:true});
  let r=await review();
  const fail=(reason?:string)=>{toast(dutyErr[reason||'']||dutyErr.stale,7000,'shake');return false};
  if(!r.ok)return fail(r.j?.reason);
  const p=r.j,serving=p.where==='worker',moving=p.pending==='worker';
  const info=on?`<p>${esc((p.datasets||[]).join(' · '))}</p><p>Voor de bouw is naar schatting ${bytes(p.need)} nodig. ${p.free?freeOnDisk(p.free):'Vrije ruimte onbekend'}.</p>
    <p>${p.where==='off'?'Zoeken gaat voorlopig online.':'Deze server blijft zoeken tot de nieuwe index is gecontroleerd.'} Je kunt de verhuizing hier stoppen.</p>`:
    serving?'<p>Deze server bouwt de index op en controleert hem. Tot die tijd blijft de machine zoeken. Met Uit zoek je direct alleen via online zoekdiensten.</p>':
    moving?'<p>De bouw op de machine stopt. De huidige zoekmethode blijft werken.</p>':'<p>De catalogus wordt hier niet gebruikt. De zoekmethode blijft hetzelfde.</p>';
  const choice=await machinePlan(on?`Catalogus naar ${m.name}?`:`Catalogus van ${m.name} halen?`,info,on?'Verhuizen':serving?'Terug naar Deze server':moving?'Verhuizing stoppen':'Taak weghalen',serving?'Uit':'');
  if(choice==='off'){
    body.where='off';r=await review();
    if(!r.ok||r.j.where!=='worker')return fail(r.j?.reason);
    if(!await modal({title:'Catalogus uitzetten?',note:'Zoeken gebruikt alleen online zoekdiensten. De bestaande index blijft op de machine.',ok:'Uitzetten'}))return false;
  }else if(choice!=='approve')return false;
  const saved=await adm<{reason?:string}>('PUT',url,{...body,plan:r.j.plan});
  if(!saved.ok)return fail(saved.j?.reason);
  toast(on?'De catalogus wordt op de machine opgebouwd.':body.where==='off'?'De catalogus staat uit.':serving?'Deze server neemt het zoeken over zodra de index klaar is.':'De taak is weggehaald.');
  return true;
}

// One duty change, with the reasons the server can give in words.
async function setDuty(adm:Admin, o:Overview, m:OvMachine, subject:string, on:boolean) {
  const url=`/api/admin/machines/${encodeURIComponent(m.id)}/duties`;
  if(subject==='class:catalogue')return setCatalogue(adm,m,on);
  const label=rowTitle({subject},m.builtin).toLowerCase();
  let res=await adm<{reason?:string}>('PUT',url,{subject,on,rev:m.rev});
  if(res.status===409&&(res.j as any)?.reason==='confirm'){
    const go=await modal({title:'Alleen op machines?',icon:'warn',note:esc(`Geen machine kan nu ${label} maken. Zonder Deze server wachten die taken tot een machine weer verbonden is. Musici zien dat het wacht.`),ok:'Toch weghalen'});
    if(go!=='ok'&&go!==true)return false;
    res=await adm<{reason?:string}>('PUT',url,{subject,on,rev:m.rev,confirm:true});
  }
  if(!res.ok){
    toast(dutyErr[(res.j as any)?.reason||'']||(res.status===409?'De machine veranderde intussen. Bekijk hem opnieuw.':'Opslaan lukte niet.'),8000,'shake');
    return false;
  }
  const reserve=o.machines.find(x=>x.builtin)?.rows.find(r=>r.subject===subject&&r.held);
  if(m.builtin)toast(on?`Deze server maakt weer ${label}.`:`${label.replace(/^./,c=>c.toUpperCase())} alleen nog op machines.`);
  else if(subject.startsWith('class:'))toast(on?`${m.name} mag nu ${label} bewaren.`:`${m.name} bewaart geen ${label} meer.`);
  else if(on)toast(`${m.name} maakt nu ${label}.`+(reserve?` Deze server springt in na ${delay(reserve.fallback_s||60)}.`:''));
  else toast(`${m.name} maakt geen ${label} meer.`);
  return true;
}

/** Machine toevoegen: a name, then a single-use code with the ways to
 *  install, then wait until the machine reports in and go to its card. */
async function addMachine(adm:Admin, done:(id?:string)=>void) {
  const back=document.activeElement as HTMLElement|null;
  const {dialog:d,show}=formDialog('ask');
  d.className='dlg'; d.id='admMachineDlg'; d.setAttribute('aria-labelledby','admMachineDlgH');
  d.innerHTML=`<form><h2 id="admMachineDlgH">${icon('device')}<span>Machine toevoegen</span></h2>
    <label class="dlgf"><span>Naam</span><input name="name" required maxlength="40" autocomplete="off" spellcheck="false" placeholder="bijvoorbeeld kelder"></label>
    <p class="small">Letters, cijfers, spaties, punten en streepjes. De koppelcode werkt 30 minuten en één keer.</p>
    <p class="small" data-grant-intro>${grantIntro}</p>
    <p class="small" role="alert" data-error hidden></p>
    <div class="dlga"><button type="button" data-close>Annuleren</button><button class="pri" data-make>Code maken</button></div></form>`;
  document.body.append(d);
  let timer=0, closed=false, linked='';
  const end=()=>{ if(closed)return; closed=true; clearInterval(timer); if(d.open)d.close(); d.remove(); back?.focus?.({preventScroll:true}); done(linked||undefined) };
  d.onclose=end;
  const form=d.querySelector('form')!;
  form.querySelector<HTMLButtonElement>('[data-close]')!.onclick=()=>{void surface.dismiss()};
  const surface=show({opener:back});
  form.querySelector<HTMLInputElement>('[name=name]')!.focus();
  form.onsubmit=async e=>{
    e.preventDefault();
    const name=form.querySelector<HTMLInputElement>('[name=name]')!.value.trim();
    const make=form.querySelector<HTMLButtonElement>('[data-make]')!, err=form.querySelector<HTMLElement>('[data-error]')!;
    if(!name||make.disabled)return;
    make.disabled=true;
    const r=await adm<{code:string;name:string;expires:number}>('POST','/api/admin/machines/codes',{name});
    if(closed)return;
    if(!r.ok){
      make.disabled=false; err.hidden=false;
      err.textContent=(r.j as any)?.taken?'Er is al een gekoppelde machine met deze naam.':(r.j as any)?.off?'Koppelen staat uit op deze server.':r.status===400?'Kies een naam met letters, cijfers, spaties, punten of streepjes.':'Een code maken lukte niet.';
      return;
    }
    const {code,name:n,expires}=r.j;
    const until=new Date(expires*1000).toLocaleTimeString('nl-NL',{hour:'2-digit',minute:'2-digit'});
    const route=(label:string,text:string,id:string)=>`<div class="route"><span class="small">${label}</span><div><code data-copy-text="${id}">${esc(text)}</code>
      <button type="button" class="sm" data-copy="${id}" aria-label="${esc(label)} kopiëren">${icon('copy')}</button></div></div>`;
    form.onsubmit=e=>{e.preventDefault(); end()};
    d.querySelector('#admMachineDlgH span')!.textContent=n+' toevoegen';
    form.innerHTML=`
      ${route(`Koppelcode · één keer te gebruiken, geldig tot ${until}`,code,'code')}
      <p class="small">Installeer Akkoord op die machine. Kies wat bij je past:</p>
      ${route('Vanaf je beheerlaptop (checkout)',`make machine HOST=beheer@${n.replace(/\s+/g,'-')} CODE=${code}`,'make')}
      ${route('Al geïnstalleerd: zet de code in /etc/akkoord-machine/join en herstart',`sudo sh -c 'echo ${code} > /etc/akkoord-machine/join && systemctl restart akkoord-machine'`,'join')}
      <p class="small">De code staat alleen hier. Akkoord bewaart hem niet en toont hem niet nog eens.</p>
      <p class="small" data-wait role="status" aria-live="polite">${icon('auto')} Wacht tot ${esc(n)} zich meldt…</p>
      <p class="small">Een nieuwe machine doet niets tot jij kiest wat hij doet.</p>
      <div class="dlga"><button class="pri" data-close>Sluiten</button></div>`;
    for(const b of form.querySelectorAll<HTMLButtonElement>('[data-copy]'))b.onclick=async()=>{
      const text=form.querySelector<HTMLElement>(`[data-copy-text="${b.dataset.copy}"]`)!.textContent||'';
      toast(await copy(text)?'Gekopieerd.':'Kopiëren lukte niet. Selecteer de tekst.',2500);
    };
    const close=form.querySelector<HTMLButtonElement>('[data-close]')!;
    close.onclick=end;
    const wait=form.querySelector<HTMLElement>('[data-wait]')!;
    const poll=async()=>{
      const l=await adm<{machines:Linked[]}>('GET','/api/admin/machines');
      if(closed||!l.ok)return;
      const m=l.j.machines.find(x=>x.name===n&&x.state==='active');
      if(m){
        clearInterval(timer);
        linked=m.id;
        const t=offerText(m.offers||{});
        wait.innerHTML=`${icon('check')} <span><b>${esc(n)} is gekoppeld</b>${t.host?' · '+esc(t.host):''} · ${esc(t.make)} · ${esc(t.pools)}</span>`;
        wait.dataset.linked='';
        close.textContent=`Naar ${n}`;
        close.dataset.goto=m.id;
      } else if(Date.now()/1000>expires) {
        clearInterval(timer);
        wait.textContent='De code is verlopen. Maak een nieuwe.';
      }
    };
    timer=window.setInterval(()=>void poll(),2000);
  };
}
