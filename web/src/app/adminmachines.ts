import { locale, localizeLabel, t as uiText, tn, uiAttribute, uiTable } from './i18n.ts';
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
import { bytes } from './units.ts';
import { cellText, delay, rowStatus, rowTitle, subjectTitle, summaryText, whyText, consequenceText,
  poolClasses, poolHolds, type OvMachine, type OvRow, type Overview } from './machinesview.ts';
import type { PlacementReport } from './adminworkers.ts';
import { typical } from './adminruns.ts';
import { binaryLine, dockerLine, folderOK, modelsLine, type InstallFrom } from './machineinstall.ts';
import { mountReach, reachBinaryRoute, reachCSS, reachHTML, advertiseCSS, advertiseHTML, bindAdvertise } from './machinereach.ts';
import { readyHTML, type Ready } from './machineready.ts';

type Admin=<T=any>(method:string,path:string,body?:unknown)=>Promise<ApiRes<T>>;
interface Pool { id:string; classes?:string[]|null; path:string; free:number; total:number; ok:boolean; reason?:string }
interface Check { name:string; ok:boolean; reason?:string }
interface Space { id:string; mount:string; fs:string; total:number; free:number; catalogue_limit_mib?:number; store_limit_mib?:number }
interface Offers { spaces?:Space[]; version?:string; os?:string; arch?:string; cpus?:number; pools?:Pool[]; processing?:{ kinds:string[]; restricted?:boolean; checks:Check[] }; ready?:Ready }
interface Linked { id:string; name:string; state:string; offers:Offers }

export const linkedCSS=`${videoCSS}${reachCSS}${advertiseCSS}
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
#admReplace form{grid-template-columns:minmax(0,1fr);overflow-wrap:anywhere}
#admReplace fieldset{min-width:0;border:1px solid var(--line);border-radius:8px;display:grid;gap:2px}
#admReplace fieldset label{display:flex;align-items:center;gap:12px;min-height:44px;cursor:pointer}
#admReplace fieldset input{flex:none;width:20px;height:20px;margin:0}
#admReplace [data-replace-plan]{display:grid;gap:6px;border-block:1px solid var(--line);padding-block:10px}
#admReplace [data-replace-plan]:empty{display:none}
#admReplace p{margin:0}
#admReplace [role=alert]{border-left:3px solid var(--accent-text);padding-left:10px}
#admReplace button{min-height:44px}
#admReplace .dlga{flex-wrap:wrap}
[data-replace]{grid-column:1/-1;min-width:0;display:grid;gap:6px;overflow-wrap:anywhere}
[data-replace] progress{display:block;width:100%;height:8px;accent-color:var(--accent)}
[data-replace] p{margin:0}
[data-replace][data-state=failed] [role=alert]{border-left:3px solid var(--accent-text);padding-left:10px}
[data-replace] .admacts{display:flex;gap:8px;flex-wrap:wrap}

#admMachines{display:grid;gap:14px;min-width:0}
#admMachines h3,#admMachines h4{margin:0}
#admMachines [data-repoint] p{margin:0 0 8px}#admMachines [data-repoint] p:last-child{margin:0}
#admMachines .admrepointcmd{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
#admMachines .admrepointcmd code{overflow-wrap:anywhere;min-width:0;flex:1 1 16em}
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
.admready{display:grid;gap:6px;margin-block:10px;padding-top:10px;border-top:1px solid var(--line);min-width:0}
.admready h5{margin:0;font-size:14px}
.admready p{margin:0}
.admready ul{list-style:none;margin:0;padding:0;display:grid;gap:8px}
.admready li{display:grid;gap:2px;min-width:0;overflow-wrap:anywhere}
.admready .warn,.admready [data-wait]{color:var(--accent-text)}
.admready code{overflow-wrap:anywhere;user-select:all}
.admreadycopy{display:flex;gap:8px;align-items:start;min-width:0}
.admreadycopy code{flex:1;min-width:0}
.admreadycopy button{min-height:44px;min-width:44px}
#admMachineDlg p code{display:inline;padding:1px 4px;user-select:text}
#admMachineDlg fieldset[data-install]{border:0;margin:0;padding:0;display:grid;gap:6px;min-width:0}
#admMachineDlg fieldset[data-install] p{margin:0}
#admMachineDlg .chk{display:flex;gap:8px;align-items:center;min-height:44px}
#admMachineDlg .chk input{flex:none}
#admMachineDlg [data-other-routes]{display:grid;gap:10px}
#admMachineDlg [data-other-routes] summary{cursor:pointer;min-height:44px;line-height:44px}
@container admin (max-width:620px){
 #admOverview table{display:none}
 #admOverview ul{display:grid}
 .admduty,.admduty label,.admdutyname,.admseg label{min-height:44px}
 #admMachines button,.admduty select{min-height:44px}
}
`;

const statusLabel:Record<OvMachine['status'],[string,boolean]>=uiTable(() => ({
  connected:[uiText('journeyAdmin.workerConnected'),false], unreachable:[uiText('uiBeheer.nietBereikbaar'),true], expiring:[uiText('uiBeheer.certificaatVerlooptBinnenkort'),true],
  expired:[uiText('journeyAdmin.workerExpired'),true], revoked:[uiText('journeyAdmin.workerRevoked'),false] }));
const kindLabels:Record<string,string>=uiTable(() => ({ peaks:uiText('journeyAdmin.workerWaves'), proxy:uiText('journeyAdmin.workerListening'), rlow:uiText('journeyAdmin.workerLow'), short:uiText('journeyAdmin.workerShort'), chapter:uiText('journeyAdmin.workerChapters'), publish:'takes', mstream:uiText('journeyAdmin.workerCopies'), parts:uiText('uiBeheer.sporen') }));
const classLabels:Record<string,string>=uiTable(() => ({ recordings:uiText('journeyAdmin.workerRec'), media:uiText('journeyAdmin.workerMedia'), catalogue:uiText('journeyAdmin.workerCatalog'), backups:uiText('journeyAdmin.workerBackups'), db:'database' }));
const checkLabels:Record<string,string>=uiTable(() => ({ ffmpeg:'ffmpeg', h264:'H.264-video', libx264:uiText('journeyAdmin.workerCpu'), nvenc:uiText('journeyAdmin.workerGpu') }));
const reasons:Record<string,string>=uiTable(() => ({ missing:uiText('journeyAdmin.workerMissing'), selfcheck:uiText('uiBeheer.zelftestMislukt'), unavailable:uiText('uiBeheer.nietBeschikbaarBijDeZelftest'), readonly:uiText('uiBeheer.nietSchrijfbaar'), path:uiText('uiBeheer.geenVolledigPad') }));
const when=(t:number)=>t?new Date(t*1000).toLocaleString(locale(),{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',second:'2-digit'}):uiText('uiBeheer.nogNooit');
const date=(t:number)=>new Date(t*1000).toLocaleDateString(locale(),{day:'numeric',month:'short',year:'numeric'});
const fact=(t:string,v:string)=>`<dt class="small">${t}</dt><dd>${v}</dd>`;
const freeOnDisk=(size:number)=>uiText('adminMsg.diskFree', {size:bytes(size)});
const reserves=[30,60,120,300,600,1800];

/** What a machine says it can do, in words (the add dialog). */
export function offerText(o:Offers) {
  const kinds=(o.processing?.kinds||[]).map(k=>kindLabels[k]||k);
  const pools=(o.pools||[]).map(p=>`${p.id==='catalogue'?uiText('journeyAdmin.workerCatFolder'):uiText('journeyAdmin.workerFolder')} ${uiText('uiBeheer.voor')} ${poolClasses(p).map(c=>classLabels[c]||c).join(', ')}`+
    (p.ok?` · ${freeOnDisk(p.free)}`:` · ${reasons[p.reason||'']||uiText('uiBeheer.nietBruikbaar')}`));
  const checks=(o.processing?.checks||[]).map(c=>`${checkLabels[c.name]||c.name} ${c.ok?uiText('journeyAdmin.workerWorks'):reasons[c.reason||'']||uiText('journeyAdmin.workerFailed')}`);
  return { make:kinds.length?`${uiText('uiBeheer.kanMaken')} `+kinds.join(', ')+(o.processing?.restricted?` (${uiText('journeyAdmin.workerRestricted')})`:''):uiText('uiBeheer.maaktNietsGeenWerkendeFfmpeg'),
    pools:pools.length?pools.join(' · '):uiText('uiBeheer.geenMappenAangeboden'), checks:checks.join(' · '),
    host:[o.os&&o.arch?`${o.os}/${o.arch}`:'',o.cpus?`${o.cpus} ${uiText('journeyAdmin.workerCores')}`:''].filter(Boolean).join(' · ') };
}

/** What a pause means for this machine's duties, in words. */
export function pauseText(m:Pick<OvMachine,'duties'>) {
  const d=m.duties||[], out=[uiText('uiBeheer.krijgtGeenNieuwWerkWat')];
  if(d.some(x=>x.startsWith('job:')))out.push(uiText('uiBeheer.dezeServerNeemtZijnTaken'));
  if(d.includes('class:recordings'))out.push(uiText('uiBeheer.opnamesDieEropStaanBlijven'));
  if(d.includes('class:catalogue'))out.push(uiText('uiBeheer.liedjesZoekenGebeurtZolangOnline'));
  if(d.includes('class:backups'))out.push(uiText('uiBeheer.erWordenGeenNieuweBack'));
  return out.join(' ');
}

export function machinesLayout() {
  return `<section id="admMachines" aria-labelledby="admMachinesH">
      <div class="admrow"><h3 id="admMachinesH" class="grow">${icon('device')} ${uiText('uiBeheer.machines')}</h3>
        <button type="button" class="sm pri" data-machine-add disabled>${icon('plus')} ${uiText('uiBeheer.machineToevoegen')}</button></div>
      <p id="admMachSummary" role="status"><i></i><span>${uiText('uiBeheer.machinesLaden')}</span></p>
      <div data-listener></div>
      <details id="admOverview" hidden><summary>${uiText('ik.tabOverzicht')}</summary><div data-overview></div></details>
      <div id="admMachineCards" aria-live="polite"></div>
      <div data-revoked></div></section>
    <section id="admMove" aria-labelledby="admMoveH"><div><h3 id="admMoveH">${icon('archive')} ${uiText('setlist.move')}</h3>
      <p class="small">${uiText('uiBeheer.hoeVerHetKopierenEn')}</p></div>
      <section class="admcard" id="admStorage"></section></section>
    <div><a id="admAllJobs" href="/beheer?tab=bewaken&amp;view=taken">${uiText('uiBeheer.alleTakenBekijken')}</a></div>`;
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
        <a href="#admMachine-${esc(m.id)}" data-goto="${esc(m.id)}" data-row="${first(s.subject)}"${c.mark==='off'?` data-tip="${c.why==='none'?uiText('uiBeheer.geenDatasetsAan'):uiText('firstday.off')}${uiText('uiBeheer.zieDeKaartVan')} ${esc(m.name)}"`:''}><b aria-hidden="true">${mark[c.mark]}</b> ${esc(cellText(c))}</a></td>`}).join('')}</tr>`).join('');
  // The list at 390: one line per subject, who does it and who is reserve.
  const line=(s:Overview['subjects'][number])=>{
    const by=(k:string)=>ms.filter(m=>s.cells[m.id]?.mark===k);
    const does=[...by('does'),...by('fixed')].map(m=>m.name);
    const res=by('reserve').map(m=>`reserve ${m.name} na ${delay(s.cells[m.id].delay_s||0)}`);
    return `<li data-subject="${s.subject}"><b>${esc(subjectTitle(s.subject))}</b>: ${esc([does.length?does.join(', '):s.waiting?`${uiText('uiBeheer.wacht')}${s.waiting})`:'niemand',...res].join(' · '))}</li>`;
  };
  return `<table><thead><tr><th></th>${ms.map(m=>`<th scope="col">${esc(m.name)}</th>`).join('')}</tr></thead>
      <tbody>${rowsFor('keep',uiText('firstcard.save'))}${rowsFor('make',uiText('uiOpnames.maken'))}</tbody></table>
    <ul>${o.subjects.map(line).join('')}</ul>
    <p class="small">${uiText('uiBeheer.doetHetReserveOfKan')}</p>`;
}

// ---------- the cards ----------

// A row nobody can change here: the reason in words, no control (and a
// link to the row that owns the setting when there is one).
const folderLabel:Record<string,string>=uiTable(() => ({catalogue:uiText('journeyAdmin.workerCatalog'),backups:uiText('journeyAdmin.workerBackups'),recordings:uiText('uiBeheer.opnamesSporenFotoSEn')}));
const folderState:Record<string,string>=uiTable(() => ({pending:uiText('uiBeheer.wachtOpDeMachine'),removing:uiText('uiBeheer.deMachineControleertOfDe'),budget:uiText('uiBeheer.ditBudgetPastNietOp'),unavailable:uiText('uiBeheer.schijfOfMapNietBeschikbaar'),notempty:uiText('uiBeheer.deMapIsNietLeeg'),busy:uiText('uiBeheer.dezeMapIsInGebruik')}));

function folderReason(m:OvMachine,r:OvRow,why:string) {
  if(m.builtin||r.why!=='no_folder')return esc(why);
  const kind=r.subject.slice(6),f=m.folders?.find(f=>f.class===kind);
  if(f)return esc(folderState[f.state]||uiText('journeyAdmin.workerChecking'));
  if(poolHolds(m.offers?.pools,kind))return uiText('uiBeheer.deIngesteldeMapIsNiet');
  const reason=kind==='catalogue'?uiText('uiBeheer.nogGeenCatalogusmap'):uiText('uiBeheer.nogGeenOpslagmap');
  return m.offers?.spaces?.length?`${reason} <button class="sm" type="button" data-folder="${esc(kind)}" aria-label="${uiAttribute('uiBeheer.mapKiezenVoor')} ${esc(folderLabel[kind])}">${uiText('uiBeheer.mapKiezen')}</button>`:reason;
}

let grantIntro: string;
localizeLabel(() => { grantIntro = `${uiText('uiBeheer.wilJeStraksHierZelf')} <code>SPACES=/srv</code>.` });
function grantHelp(m:OvMachine,o:Offers){
  if(m.builtin||o.spaces?.length||Object.keys(folderLabel).every(k=>poolHolds(o.pools,k)))return '';
  const host=/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(m.name)?m.name:'machine';
  return `<details data-grant><summary>${uiText('uiBeheer.schijfruimteVrijgeven')}</summary>
    <p class="small">${uiText('uiBeheer.geefOp')} ${esc(m.name)} ${uiText('uiBeheer.eerstEenSchijfVrijPas')}</p>
    <code>make machine HOST=${esc(`beheer@${host}`)} ACTION=upgrade SPACES=/srv</code> <button type="button" class="sm" data-copy-grant>${uiText('gigsub.copy')}</button></details>`;
}

function managedFolders(m:OvMachine,o:Offers){
  return (m.folders||[]).map(f=>{
    const g=o.spaces?.find(g=>g.id===f.space), name=esc(folderLabel[f.class]);
    const edit=g&&!['pending','removing'].includes(f.state);
    const remove=edit&&f.empty&&f.state==='ready'&&!m.duties?.includes('class:'+f.class);
    return fact(`${uiText('uiBeheer.map')} ${name}`,`${g?esc(g.mount)+'/akkoord/'+esc(f.class):uiText('uiBeheer.schijfNietBeschikbaar')} · budget ${bytes(f.budget_mib*2**20)}
      ${f.state!=='ready'?`<p role="status">${esc(folderState[f.state])}</p>`:''}
      ${edit?`<div class="admacts"><button class="sm" type="button" data-folder="${esc(f.class)}" aria-label="${uiAttribute('uiBeheer.budgetWijzigenVoor')} ${name}">${uiText('uiBeheer.budgetWijzigen')}</button>
      ${remove?`<button class="sm" type="button" data-remove-folder="${esc(f.class)}" aria-label="${uiAttribute('uiBeheer.mapWeghalenVoor')} ${name}">${uiText('firstbook.remove')}</button>`:''}</div>`:''}`);
  }).join('');
}

async function chooseFolder(adm:Admin,m:OvMachine,kind:string,remove:boolean){
  const f=m.folders?.find(f=>f.class===kind), name=folderLabel[kind], url=`/api/admin/machines/${encodeURIComponent(m.id)}/folders`;
  if(remove&&f){
    if(!await modal({title:`${uiText('uiBeheer.mapVoor')} ${name} weghalen?`,note:esc(`${m.name} ${uiText('uiBeheer.haaltDeMapAlleenWeg')}`),ok:uiText('firstbook.remove')}))return false;
    const r=await adm('PUT',url,{space:f.space,class:kind,budget_mib:f.budget_mib,rev:m.rev,remove:true});
    toast(r.ok?uiText('journeyAdmin.workerChecking'):uiText('uiBeheer.mapVeranderd'));
    return true;
  }
  const grants:Space[]=(m.offers.spaces||[]).filter((g:Space)=>!f||g.id===f.space);
  if(!grants.length)return false;
  const {dialog:d,show}=formDialog('ask');
  d.id='admFolder';d.className='dlg';d.setAttribute('aria-labelledby','admFolderTitle');
  d.innerHTML=`<form><h2 id="admFolderTitle">${f?'Budget':'Map'} ${uiText('uiBeheer.voor')} ${esc(name)} ${uiText('uiBeheer.op')} ${esc(m.name)}</h2>
    <fieldset><legend>${uiText('uiBeheer.schijf')}</legend>${grants.map((g,i)=>{
      const held=(m.folders||[]).filter(x=>x.space===g.id).map(x=>folderLabel[x.class]);
      return `<label><input type="radio" name="space" value="${esc(g.id)}" ${i?'':'checked'}><span>${esc(g.mount)} · ${esc(g.fs)}
        <span class="small">${freeOnDisk(g.free)} ${uiText('uiBeheer.van')} ${bytes(g.total)}${held.length?` ${uiText('uiBeheer.alInGebruikVoor')} `+esc(held.join(', ')):''}</span></span></label>`;
    }).join('')}</fieldset>
    <label class="dlgf"><span>${uiText('uiBeheer.budgetGB')}</span><input type="number" step="0.001" min="0.001" inputmode="decimal" name="budget" required aria-describedby="admFolderHint"></label>
    <p class="small" id="admFolderHint"></p>
    <p class="small">${f?uiText('uiBeheer.eenKleinerBudgetWistGeen'):`${esc(m.name)} maakt <code>akkoord/${esc(kind)}</code> ${uiText('uiBeheer.opDezeSchijfVinkDaarna')}`}</p>
    <p role="alert" hidden></p>
    <div class="dlga"><button type="button" data-cancel>${uiText('firstsub.cancel')}</button><button class="pri" type="submit">${f?uiText('uiBeheer.budgetWijzigen'):uiText('uiBeheer.mapMaken')}</button></div></form>`;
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
      d.querySelector('#admFolderHint')!.textContent=uiText('adminMsg.limit', {size:bytes(max*2**20)});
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
        toast(r.ok?uiText('uiBeheer.deMachineControleertDeMap'):uiText('uiBeheer.deMachineVeranderdeIntussenBekijk'));
      }else{
        save.disabled=false;
        const err=d.querySelector<HTMLElement>('[role=alert]')!;
        err.hidden=false;err.textContent=uiText('uiBeheer.opslaanLuktNietControleerDe');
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
    ${why||goto?`<p class="small" data-why>${folderReason(m,r,why)}${goto?` <a href="#admMachine-${esc(goto.id)}" data-goto="${esc(goto.id)}" data-row="${esc(goto.row)}">${uiText('uiBeheer.wijzigenBij')} ${esc(goto.name)}</a>`:''}</p>`:''}</div>`;
}

/** Who holds a data class, among the live machines (not Deze server). */
function holderOf(o:Overview, subject:string) {
  return o.machines.find(x=>!x.builtin&&x.state!=='revoked'&&x.duties?.includes(subject));
}

// Vervangen door (E68): the open or latest move of every duty from one
// machine to another, as GET /api/admin/machines/overview gives it.
interface ReplaceView { id:number; from:string; to:string; from_name:string; to_name:string; state:'copying'|'failed'|'done'|'stopped'|'cleaning'; reason?:string;
  total:number; done:number; failed:number; missing:number; bytes:number; bytes_done:number; backups:number; backups_done:number;
  phase?:'recordings'|'backups'|'catalogue'|'duties'; note?:string; waiting?:'from'|'to'; left?:{objects:number;bytes:number;catalogue?:boolean} }
const replaceOf=(o:Overview)=>(o as Overview&{replace?:ReplaceView|null}).replace||null;
const replaceOpen=(o:Overview)=>{const r=replaceOf(o);return !!r&&(r.state==='copying'||r.state==='failed'||r.state==='cleaning')};

// The move's state on the old machine's card: before, during each step,
// failing, stopped by the server, and done. Copies a stopped move left
// show on the new machine's card (leftBlock).
function replaceBlock(x:ReplaceView) {
  const from=esc(x.from_name), to=esc(x.to_name);
  const files=(n:number)=>tn('replace.files',n);
  if(x.state==='copying'){
    const wait=x.waiting?`<p>${uiText('replace.wait',{name:x.waiting==='from'?from:to})}</p>`:'';
    const phase=x.phase||'recordings';
    const bar=phase==='recordings'?`<progress max="${Math.max(1,x.total)}" value="${x.done}" aria-label="${uiAttribute('replace.progress')}"></progress>`
      :phase==='backups'?`<progress max="${Math.max(1,x.backups)}" value="${x.backups_done}" aria-label="${uiAttribute('replace.progress')}"></progress>`
      :`<progress aria-label="${uiAttribute('replace.progress')}"></progress>`;
    const step=phase==='recordings'?uiText('replace.copying',{done:x.done,total:x.total,bytes:bytes(x.bytes_done),all:bytes(x.bytes)})
      :phase==='backups'?uiText('replace.copyingBackups',{done:x.backups_done,total:x.backups})
      :phase==='catalogue'?`${uiText('replace.building',{from,to})}${x.note?` ${uiText('replace.buildingNote',{what:esc(x.note)})}`:''}`
      :uiText('replace.dutiesStep',{to});
    return `<div class="small" data-replace data-state="copying" data-phase="${esc(phase)}" aria-live="polite">
      <p><b>${uiText('replace.toTitle',{to})}</b></p>
      ${bar}<p>${step}</p>${wait}
      <div class="admacts"><button type="button" class="sm" data-replace-stop="${esc(x.from)}">${uiText('replace.stop')}</button></div></div>`;
  }
  if(x.state==='failed')return `<div class="small" data-replace data-state="failed">
      <p><b>${uiText('replace.toTitle',{to})}</b></p>
      <p role="alert">${tn('replace.failed',x.failed,{from})} ${uiText('replace.nothingChanged',{from})}</p>
      <div class="admacts"><button type="button" class="sm pri" data-replace-retry="${esc(x.from)}">${uiText('replace.retry')}</button><button type="button" class="sm" data-replace-stop="${esc(x.from)}">${uiText('replace.stop')}</button></div></div>`;
  if(x.state==='done')return `<div class="small" data-replace data-state="done">
      <p>${uiText('replace.done',{to,files:files(x.done+x.backups_done),from})}${x.missing?` ${uiText('replace.lost',{n:x.missing,from})}`:''}</p>
      <div class="admacts"><button type="button" class="sm" data-replace-retire="${esc(x.from)}">${uiText('replace.retire',{name:from})}</button></div></div>`;
  if(x.state==='stopped'&&x.reason&&x.reason!=='cleaned')return `<div class="small" data-replace data-state="stopped"><p role="alert">${uiText(x.reason==='to_gone'?'replace.stoppedTo':'replace.stoppedFrom',{from,to})}</p></div>`;
  return '';
}

// What a stopped move left on the new machine: kept for a later move,
// with Kopieën opruimen.
function leftBlock(x:ReplaceView) {
  const to=esc(x.to_name), l=x.left;
  if(!l)return '';
  if(x.state==='cleaning')return `<div class="small" data-replace-left data-state="cleaning" aria-live="polite">
      <p>${uiText('replace.cleaning',{to})}</p><progress aria-label="${uiAttribute('replace.cleaning',{to})}"></progress>
      ${x.waiting?`<p>${uiText('replace.wait',{name:to})}</p>`:''}</div>`;
  const what=[l.objects?tn('replace.left',l.objects,{bytes:bytes(l.bytes)}):'',l.catalogue?uiText('replace.leftCatalogue'):''].filter(Boolean).join(' · ');
  return `<div class="small" data-replace-left data-state="stopped">
      <p>${uiText('replace.leftOn',{to,what})} ${uiText('replace.leftKept',{to})}</p>
      <div class="admacts"><button type="button" class="sm" data-replace-cleanup="${esc(x.to)}">${uiText('replace.cleanup')}</button></div></div>`;
}

const recModes:[string,string][]=uiTable(() => ([['none',uiText('uiBeheer.nietHier')],['copy',uiText('uiBeheer.kopieHier')],['only',uiText('uiBeheer.alleenHier')]]));
const recHint:Record<string,string>=uiTable(() => ({
  none:uiText('uiBeheer.originelenStaanAlleenOpDeze'),
  returning:uiText('uiBeheer.wordtTeruggehaaldNaarDezeServer'),
  copy:uiText('uiBeheer.originelenOpDezeServerEen'),
  only:uiText('uiBeheer.originelenStaanAlleenHierDeze'),
}));

// Warn before a move, including when a machine is currently offline.
function storageWarning(o:Overview) {
  return o.storage && o.storage_encrypted===false
    ? `<p class="small" data-storage-warning>${icon('warn')} <strong>${uiText('uiBeheer.opslagZonderVersleuteling')}</strong> ${uiText('uiBeheer.wieBijDeBestandenOp')}</p>`
    : '';
}

// Opnames on a machine with a store: one choice for the whole server.
function recordingsRow(m:OvMachine, r:OvRow, o:Overview) {
  const other=holderOf(o,'class:recordings'), move=replaceOf(o);
  if(move&&(move.state==='copying'||move.state==='failed')&&move.to===m.id&&other?.id===move.from)return textRow(m,r,uiText('rail.opnames'),'',uiText('replace.incoming',{from:move.from_name}),{id:move.from,name:move.from_name,row:'class:recordings'});
  if(other&&other.id!==m.id)return textRow(m,r,uiText('rail.opnames'),'',`${other.name} ${uiText('uiBeheer.bewaartDeOpnamesAlEr')}`,{id:other.id,name:other.name,row:'class:recordings'});
  if(!r.can&&!r.held)return textRow(m,r,uiText('rail.opnames'),'',whyText(r.why,r.subject,m.name));
  const mode=r.held?r.mode||'none':'none', pick=mode==='returning'?'none':mode;
  const files=(n:number)=>`${n} ${n===1?'bestand':'bestanden'}`;
  const status=mode==='returning'?`${recHint.returning} ${uiText('uiLiedjes.nog')} ${files(r.left||0)}`
    :mode==='none'&&r.held&&r.cleanup?`${uiText('uiBeheer.allesStaatWeerOpDeze')} ${m.name}${uiText('uiBeheer.nog')} ${files(r.cleanup)}${uiText('uiBeheer.sporenWachtenDaar7Uur')}`:recHint[mode];
  return `<div class="admduty admrec" data-row="class:recordings" data-mode="${esc(mode)}">
    <span class="admdutyname"><span>${uiText('rail.opnames')}</span></span>
    <div class="admseg" role="radiogroup"${replaceOpen(o)?' hidden':''} aria-label="${uiAttribute('uiBeheer.opnamesOp')} ${esc(m.name)}">${recModes.map(([v,l])=>`<label><input type="radio" name="rec-${esc(m.id)}" value="${v}" data-rec="${esc(m.id)}"${v===pick?' checked':''}><span>${l}</span></label>`).join('')}</div>
    <p class="small" data-status>${esc(status)}</p>
    ${storageWarning(o)}
    <div class="admrecnote"><p class="small" data-rec-note>${uiText('uiBeheer.inclusiefSporenEnFotoS')}${r.bands?` <b data-rec-bands-n>${r.bands} ${r.bands===1?'band kiest':'banden kiezen'} zelf.</b>`:''}</p>
      <button type="button" class="sm" data-rec-bands="${esc(m.id)}">${uiText('uiBeheer.perBandAnders')}</button>${r.held&&(mode==='copy'||mode==='only')&&!replaceOpen(o)?`<button type="button" class="sm" data-rec-replace="${esc(m.id)}">${uiText('replace.button')}</button>`:''}</div>
    ${r.held?'<div class="small" data-move-steps aria-live="polite"></div>':''}</div>`;
}

// Count only the copies each band's policy calls for. Local exceptions
// should never leave the meter stuck below 100%.
export function paintMove(root:HTMLElement,data:PlacementReport|null){
  const box=root.querySelector<HTMLElement>('[data-move-steps]');
  if(!box)return;
  const id=box.closest<HTMLElement>('[data-machine]')?.dataset.machine;
  if(!data||data.worker?.machine!==id){box.textContent=uiText('adminMsg.waitCheck');return}
  let total=0,done=0;
  for(const band of data.bands){
    const local=(band.override||data.default)==='local';
    total+=band.Total+band.Sets+(band.Media||0);
    done+=local?band.Local+band.LocalSets+(band.LocalMedia||0):band.Remote+band.RemoteSets+(band.RemoteMedia||0);
  }
  const t=data.transfers,failed=t.access+t.checksum+t.target+t.generation+t.other;
  const remaining=t.running+t.queued+t.waiting;
  const status=failed?`${failed} ${uiText('uiBeheer.overdrachtenMisluktControleerDeOpslag')}`:
    !data.worker?.connected?uiText('uiBeheer.geenVerbindingKopierenGaatVerder'):
    remaining?`${t.running} ${uiText('uiLiedjes.bezig')} ${t.queued+t.waiting} ${uiText('adminMsg.queue')}`:
    done<total?uiText('uiBeheer.wachtenOpDeVolgendeControle'):total?uiText('uiBeheer.alleGekozenKopieenZijnGecontroleerd'):uiText('uiBeheer.nogGeenBestandenOmTe');
  const html=`${total?`<progress max="${total}" value="${done}" aria-label="${uiAttribute('uiBeheer.bestandenOpDeGekozenBestemming')}"></progress>
    <p>${uiText('adminMsg.dest', {n:done,total})}</p>`:''}<p${failed?' role="alert"':''}>${status}</p>`;
  if(box.innerHTML!==html)box.innerHTML=html;
}

function dutyRow(m:OvMachine, r:OvRow, o:Overview) {
  const label=rowTitle(r,m.builtin);
  if(r.subject==='class:video'&&o.video){
    if(m.builtin)return videoRow(o.video, o.video.target==='worker'?storageWarning(o):'');
    return textRow(m,r,label,'',uiText('uiBeheer.kiesDeOpslagVanVideo'),{id:'app',name:uiText('uiBeheer.dezeServer'),row:'class:video'});
  }
  if(!m.builtin&&r.subject==='class:recordings')return recordingsRow(m,r,o);
  // Deze server's data rows say where it lives and link to the machine that has the setting;
  // its own backups go to a folder, set on the Back-up card.
  if(m.builtin&&['class:recordings','class:media','class:catalogue','class:backups'].includes(r.subject)){
    const holder=holderOf(o,r.subject==='class:media'?'class:recordings':r.subject);
    const row=textRow(m,r,label,esc(rowStatus(r,true)),whyText(r.why,r.subject,m.name),holder?{id:holder.id,name:holder.name,row:r.subject==='class:media'?'class:recordings':r.subject}:undefined);
    // The catalogue's place and moves sit with whoever serves it: here
    // while no machine has the duty.
    if(r.subject==='class:backups')return row.replace(/<\/div>$/,`<p class="small"><a data-backup-folder-link href="/beheer?tab=bewaken&amp;focus=admBackup">${uiText('bfolder.machinesLink')}</a></p></div>`);
    return r.subject==='class:catalogue'&&!holder?row.replace(/<\/div>$/,'<div data-catwhere></div></div>'):row;
  }
  if(r.subject==='class:catalogue'&&!r.held){
    const holder=holderOf(o,r.subject);
    if(holder)return textRow(m,r,label,'',`${uiText('uiBeheer.verplaatsDeCatalogusEerstTerug')} ${holder.name}.`,{id:holder.id,name:holder.name,row:r.subject});
  }
  const locked=!!r.fixed||!!r.with||!r.can&&!r.held||m.status==='revoked';
  let status=esc(rowStatus(r,m.builtin));
  if(locked){
    const why=r.with&&r.can?uiText('adminMsg.follows', {name:rowTitle({subject:r.with},m.builtin)}):whyText(r.why,r.subject,m.name);
    return textRow(m,r,label,status,why);
  }
  // Deze server's reserve delay is set in its own row.
  if(m.builtin&&r.held&&r.reserve_s&&r.subject.startsWith('job:')){
    const opts=[...new Set([...reserves,r.reserve_s])].sort((a,b)=>a-b);
    status=`<label class="small">${uiText('journeyAdmin.workerReserve')} <select data-reserve="${esc(r.subject.slice(4))}" data-rev="${r.rev||0}" aria-label="${esc(label)}${uiAttribute('uiBeheer.dezeServerSpringtInNa')}">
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
  const facts=[m.version?esc(m.version):'',m.health.cpus?`${m.health.cpus} ${uiText('journeyAdmin.workerCores')}`:'',m.health.ffmpeg?'ffmpeg':m.builtin?uiText('uiBeheer.zonderFfmpeg'):''].filter(Boolean).join(' · ');
  const bulk=!m.builtin&&m.state!=='revoked'?make.filter(r=>r.can&&!r.held):[];
  const consequences=m.consequences?.length?`<ul class="small" data-consequences>${m.consequences.map(c=>`<li>${esc(consequenceText(c))}</li>`).join('')}</ul>`:'';
  const typicals=m.builtin?make.filter(r=>typical(r)).map(r=>fact(esc(rowTitle(r,true)),`<span data-typical="${esc(r.subject.slice(4))}">${esc(typical(r))}</span>`)).join(''):'';
  return `<article class="admcard admmach" id="admMachine-${esc(m.id)}" data-machine="${esc(m.id)}" data-status="${m.status}"${m.builtin?' data-builtin':''}>
    <header><h4>${icon(m.builtin?'device':'link')} ${esc(m.builtin?uiText('uiBeheer.dezeServer'):m.name)}</h4>${paused?`<span class="admpill" data-paused>${uiText('uiBeheer.gepauzeerd')}</span>`:''}<span class="admpill${warn?' warn':''}">${label}</span></header>
    ${facts?`<p class="small" data-facts>${facts}</p>`:''}
    ${spaceLine?`<p class="small" data-space>${esc(spaceLine)}</p>`:''}
    ${m.builtin?`<p class="small">${uiText('uiBeheer.hierDraaitAkkoordMetDe')}</p>`:''}
    ${paused?`<p class="small admworkerhint" data-pause-note>${uiText('uiBeheer.gepauzeerdSinds')} ${esc(when(m.paused!))}. ${esc(pauseText(m))} ${uiText('journeyAdmin.workerRunner')}</p>`:''}
    ${m.status==='unreachable'?`<p class="small admworkerhint warn">${uiText('uiBeheer.al20SecondenGeenContact')} <code>akkoord-machine</code> ${esc(uiText('journeyAdmin.workerCheckReach',{host:new Intl.ListFormat(locale(),{type:'disjunction'}).format(o.listen||[])||uiText('uiBeheer.dezeServer2')}))}</p>`:''}
    ${consequences}
    ${m.state==='revoked'?'':`<div data-duties="${esc(m.id)}">
      ${!m.builtin&&!doing?`<p class="small" data-idle>${esc(uiText('uiBeheer.doetNogNietsKiesHieronder',{name:m.name}))}</p>`:''}
      ${keep.length?`<fieldset><legend>${uiText('firstcard.save')}</legend>${keep.map(r=>dutyRow(m,r,o)).join('')}${grantHelp(m,offers)}</fieldset>`:''}
      <fieldset><legend>${uiText('uiOpnames.maken')}</legend>${make.length?make.map(r=>dutyRow(m,r,o)).join(''):`<p class="small">${esc(t.make)}.</p>`}</fieldset>
      ${bulk.length>1?`<button type="button" class="sm" data-all="${esc(m.id)}">${uiText('uiBeheer.allesWat')} ${esc(m.name)} ${uiText('uiBeheer.kan')}</button>`:''}
    </div>`}
    ${moveBlocks(m,o)}
    <details data-details="${esc(m.id)}"><summary class="small">${uiText('uiOpnames.details')}</summary>
      <dl>${m.builtin?fact(uiText('firstday.version'),esc(m.version)):fact(uiText('firstday.version'),esc(m.version||uiText('uiBeheer.nietGemeld')))+fact(uiText('uiBeheer.laatsteContact'),esc(when(m.seen)))}
        ${!m.builtin&&t.host?fact('Machine',esc(t.host)):''}
        ${!m.builtin?fact(uiText('firstsub.can'),esc(t.make))+fact(uiText('journeyAdmin.workerFolders'),esc(t.pools)):''}
        ${t.checks?fact(uiText('journeyAdmin.workerTest'),esc(t.checks)):''}
        ${managedFolders(m,offers)}
        ${m.health.folders.filter(f=>!m.folders?.some(g=>g.class===f.class)).map(f=>fact(esc('Map · '+(classLabels[f.class]||f.class)),f.ok?`${esc(freeOnDisk(f.disk_free))}${f.total?` ${uiText('uiBeheer.van')} ${esc(bytes(f.total))}`:''}`:esc(reasons[f.reason||'']||uiText('uiBeheer.nietBruikbaar')))).join('')}
        ${m.builtin?'':m.state==='revoked'?fact(uiText('journeyAdmin.workerRevoked'),esc(m.revoked?date(m.revoked):'')):fact(uiText('bandset.access'),uiText('journeyAdmin.workerTls',{date:esc(date(m.cert_not_after))}))}
        ${m.allow_from&&m.state!=='revoked'?fact(uiText('journeyAdmin.workerAllowed'),esc(m.allow_from)):''}
        ${m.builtin?'':fact(uiText('journeyAdmin.workerLinked'),esc(date(m.created)+(m.created_by?` ${uiText('uiBeheer.codeVan')} `+m.created_by:'')))}
        ${typicals}</dl>
      ${m.builtin||m.state==='revoked'?'':readyHTML(offers.ready,{stale:m.status==='unreachable'||m.status==='expired',image:o.image_parts||'ghcr.io/stronk-dev/akkoord-machine:parts',when,copyIcon:icon('copy')})}
      ${!m.builtin&&m.state==='active'?`<p class="small">${uiText('uiBeheer.mijnMachineInIk')} ${m.status_account?uiText('uiBeheer.account')+m.status_account:uiText('uiBeheer.nogNietGekoppeld')}</p>
        <button type="button" class="sm" data-machine-reader="${esc(m.id)}">${m.status_account?uiText('uiBeheer.eigenaarWijzigen'):uiText('uiBeheer.eigenaarKoppelen')}</button>`:''}
      ${extra(m,o)}</details>
    ${m.state!=='revoked'?`<div class="admacts"><button type="button" class="sm" data-machine-jobs="${esc(m.id)}">${icon('list')} ${uiText('beheer.jobsTitle')}</button>${m.builtin?'':`<button type="button" class="sm${paused?' pri':''}" data-machine-pause="${esc(m.id)}" data-on="${paused?'':'1'}">${icon(paused?'play':'pause')} ${paused?uiText('journeyAdmin.workerResume'):uiText('learn.pause')}</button>${m.duties?.length&&!replaceOpen(o)?`<button type="button" class="sm" data-machine-replace="${esc(m.id)}">${uiText('replace.button')}</button>`:''}<button type="button" class="sm" data-machine-retire="${esc(m.id)}">${uiText('uiBeheer.uitfaseren')}</button><button type="button" class="sm" data-machine-revoke="${esc(m.id)}">${uiText('uiBeheer.toegangIntrekken')}</button>`}</div>`:''}
  </article>`;
}

// The move on this machine's card: the old machine shows its progress,
// the new one what it takes over or what a stopped move left there.
function moveBlocks(m:OvMachine, o:Overview) {
  const x=replaceOf(o);
  if(!x||m.builtin)return '';
  if(x.from===m.id&&x.state!=='cleaning')return replaceBlock(x);
  if(x.to===m.id&&(x.state==='stopped'||x.state==='cleaning'))return leftBlock(x);
  if(x.to===m.id&&(x.state==='copying'||x.state==='failed'))return `<p class="small" data-replace-incoming>${uiText('replace.incomingAll',{from:esc(x.from_name)})}</p>`;
  return '';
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

const dutyErr:Record<string,string>=uiTable(() => ({
  datasets:uiText('uiBeheer.kiesEerstMinstensEenBron'),
  offline:uiText('uiBeheer.deMachineIsGepauzeerdOf'),
  stale:uiText('uiBeheer.deKeuzeIsIntussenGewijzigd'),  offer:uiText('uiBeheer.dieMachineBiedtDatNu'), storage:uiText('uiBeheer.opnamesOpEenMachineStaan'),
  held:uiText('uiBeheer.eenAndereMachineBewaartDit'), in_use:uiText('uiBeheer.erStaanNogOpnamesOp'), session:uiText('uiBeheer.deOpslagVeranderdeIntussenHerlaad'),
  last:uiText('uiBeheer.niemandAndersDoetDitVink'), fixed:uiText('uiBeheer.ditBlijftAltijdOpDeze'), builtin:uiText('uiBeheer.dezeServerKanNietWeg'), replacing:uiText('replace.busy') }));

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

/** After a restore onto another host (or a new -machines-listen): the machines
 * still dialling the old address and the one command that brings each here.
 * Derived from their last contact: a machine leaves the list once it reached
 * the new address, or when its access is taken away. */
export function repointStrip(o:Pick<Overview,'repoint'|'listen'>):string {
  const r=o.repoint;
  if(!r||!r.waiting.length)return '';
  const list=(xs:string[],type:'conjunction'|'disjunction'='conjunction')=>new Intl.ListFormat(locale(),{type}).format(xs);
  const cmd=`akkoord machine repoint -state /var/lib/akkoord-machine -code ${r.code}`;
  return `<div class="admworkerhint warn" data-repoint role="status">
    <p><strong>${esc(uiText('repoint.title'))}</strong></p>
    <p>${esc(uiText('repoint.lead',{to:list(o.listen),from:list(r.from,'disjunction'),names:list(r.waiting.map(m=>m.name))}))}</p>
    <p>${esc(uiText('repoint.how'))}</p>
    <p class="admrepointcmd"><code data-repoint-cmd>${esc(cmd)}</code> <button type="button" class="sm" data-repoint-copy>${icon('copy')} ${esc(uiText('repoint.copy'))}</button></p>
    <p class="small">${esc(uiText('repoint.docker'))} ${esc(uiText('repoint.safe'))} ${esc(uiText('repoint.gone'))}</p></div>`;
}

/** Draws the Machines section from one snapshot; returns it, or null. */
export async function drawMachineCards(root:HTMLElement, adm:Admin, hooks:PageHooks, given?:Overview):Promise<Overview|null> {
  const r=given?{ok:true,j:given}:await adm<Overview>('GET','/api/admin/machines/overview');
  if(!root.isConnected)return null;
  const summary=root.querySelector<HTMLElement>('#admMachSummary')!;
  if(!r.ok){summary.querySelector('span')!.textContent=uiText('uiBeheer.machinesLadenLukteNiet');summary.dataset.level='warn';return null}
  const o=r.j as Overview;
  const restore=keepOpen(root);
  const s=summaryText(o);
  summary.dataset.level=s.level;
  summary.querySelector('span')!.textContent=s.text;
  // Redrawn only when it changed: the address being typed survives a poll.
  const listener=root.querySelector<HTMLElement>('[data-listener]')!, lkey=JSON.stringify([o.listener,o.listen,o.bound,o.advertise,o.repoint]);
  const relisten=listener.dataset.key!==lkey;
  if(relisten){listener.dataset.key=lkey; listener.innerHTML=(o.listener==='off'
    ?`<p class="small admworkerhint" data-machines-off>${uiText('uiBeheer.koppelenStaatUitAdres',{env:'<code>AKKOORD_MACHINES_LISTEN</code>',flag:'<code>-machines-listen</code>',addr:'<code>127.0.0.1:42090</code>'})}</p>`
    :o.listener==='failed'?`<p class="small admworkerhint warn" role="alert">${uiText('uiBeheer.deKoppelpoortKonNietOpen')} <code>AKKOORD_MACHINES_LISTEN</code> ${uiText('uiBeheer.enHetServerlog')}</p>`
    :`<p class="small" data-listen>${uiText('uiBeheer.machinesMakenZelfVerbindingMet')} ${esc(o.listen.join(' · '))}${uiText('uiBeheer.eenNieuweMachineDoetNiets')}</p>${advertiseHTML(o)}`)
    +repointStrip(o);
    bindAdvertise(listener,adm,async()=>{ await drawMachineCards(root,adm,hooks); hooks.changed() });
    for(const b of listener.querySelectorAll<HTMLButtonElement>('[data-repoint-copy]'))b.onclick=async()=>{
      toast(await copy(root.querySelector('[data-repoint-cmd]')?.textContent||'')?uiText('repoint.copied'):uiText('uiBeheer.kopierenLukteNietSelecteerDe'),2500);
    };
  }
  const live=o.machines.filter(m=>m.state!=='revoked'), gone=o.machines.filter(m=>m.state==='revoked');
  const ov=root.querySelector<HTMLDetailsElement>('#admOverview')!;
  const first=ov.hidden;
  ov.hidden=live.length<2;
  ov.querySelector<HTMLElement>('[data-overview]')!.innerHTML=live.length<2?'':overview(o);
  if(first&&!ov.hidden)ov.open=root.getBoundingClientRect().width>620;
  root.querySelector<HTMLElement>('#admMachineCards')!.innerHTML=live.map(m=>card(m,o,hooks.extra)).join('');
  root.querySelector<HTMLElement>('[data-revoked]')!.innerHTML=gone.length?`<details><summary class="small">${uiText('uiBeheer.ingetrokken')}${gone.length})</summary><div id="admMachineGone">${gone.map(m=>card(m,o,hooks.extra)).join('')}</div></details>`:'';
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
    const raw=await modal({title:`${uiText('uiBeheer.eigenaarVan')} ${m.name}`,field:{label: uiText('copy.account'),type:'number',min:1,optional:!!m.status_account,value:m.status_account?.toString()},
      note:uiText('uiBeheer.zoekHetNummerOpIn')+(m.status_account?` ${uiText('uiBeheer.maakHetVeldLeegOm')}`:''),ok: uiText('uiBeheer.controleren')});
    if(typeof raw!=='string')return;
    const account=Number(raw);
    if(account===(m.status_account||0))return;
    let note=uiText('uiBeheer.hetHuidigeAccountZietDe');
    if(account){
      const res=await adm<{items:{id:number;name:string}[]}>('GET','/api/admin/accounts?page=1&account='+account);
      const person=res.ok&&res.j.items.find(a=>a.id===account);
      if(!person){toast(uiText('uiBeheer.ditAccountIsNietGevonden'));return}
      note=esc(`${person.name} (#${account}${uiText('uiBeheer.kanDeStatusVan')} ${m.name} ${uiText('uiBeheer.bekijkenDitGeeftGeenBeheerrechten')}`);
    }
    if(!await modal({title:account?uiText('uiBeheer.eigenaarKoppelen2'):uiText('uiBeheer.eigenaarOntkoppelen'),note,ok:account?uiText('invite.link'):'Ontkoppelen'}))return;
    const res=await adm('PUT','/api/admin/machines/'+encodeURIComponent(m.id)+'/status-account',{account,rev:m.rev});
    toast(res.ok?(account?uiText('uiBeheer.eigenaarGekoppeld'):uiText('uiBeheer.eigenaarOntkoppeld')):res.status===409?uiText('uiBeheer.iemandAndersWijzigdeDeMachine'):uiText('firstday.failedSave'));
    await redraw();
  };
  for(const b of root.querySelectorAll<HTMLButtonElement>('[data-folder],[data-remove-folder]'))b.onclick=async()=>{
    const m=find(b.closest<HTMLElement>('[data-machine]')!.dataset.machine!);
    if(await chooseFolder(adm,m,b.dataset.folder||b.dataset.removeFolder!,!!b.dataset.removeFolder))await redraw();
  };
  for(const b of root.querySelectorAll<HTMLButtonElement>('[data-copy-models]'))b.onclick=async()=>{
    toast(await copy(b.parentElement!.querySelector('code')!.textContent||'')?uiText('firstday.copied'):uiText('uiBeheer.kopierenLukteNietSelecteerDe'),2500);
  };
  for(const b of root.querySelectorAll<HTMLButtonElement>('[data-copy-grant]'))b.onclick=async()=>{
    toast(await copy(b.closest('[data-grant]')!.querySelector('code')!.textContent||'')?uiText('firstday.copied'):uiText('uiBeheer.selecteerOpdracht'),2500);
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
  for(const b of root.querySelectorAll<HTMLButtonElement>('[data-rec-replace]'))b.onclick=async()=>{if(await replaceMachine(adm,o,find(b.dataset.recReplace!)))await redraw()};
  for(const b of root.querySelectorAll<HTMLButtonElement>('[data-machine-replace]'))b.onclick=async()=>{if(await replaceMachine(adm,o,find(b.dataset.machineReplace!)))await redraw()};
  for(const b of root.querySelectorAll<HTMLButtonElement>('[data-replace-cleanup]'))b.onclick=async()=>{
    const x=replaceOf(o);if(!x)return;
    if(!await modal({title:uiText('replace.cleanupTitle',{to:x.to_name}),note:esc(uiText('replace.cleanupNote',{to:x.to_name,from:x.from_name})),ok:uiText('replace.cleanup')}))return;
    const res=await adm('POST',`/api/admin/machines/${encodeURIComponent(x.to)}/replace/cleanup`);
    toast(res.ok?uiText('replace.cleanupStarted',{to:x.to_name}):uiText('firstday.failedSave'),res.ok?3000:6000,res.ok?undefined:'shake');
    await redraw();
  };
  for(const b of root.querySelectorAll<HTMLButtonElement>('[data-replace-stop]'))b.onclick=async()=>{
    const x=replaceOf(o);if(!x)return;
    if(!await modal({title:uiText('replace.stopTitle',{to:x.to_name}),note:esc(uiText('replace.stopNote',{from:x.from_name,to:x.to_name})),ok:uiText('replace.stop')}))return;
    const res=await adm('DELETE',`/api/admin/machines/${encodeURIComponent(x.from)}/replace`);
    toast(res.ok?uiText('replace.stopped',{from:x.from_name}):uiText('firstday.failedSave'),res.ok?3000:6000,res.ok?undefined:'shake');
    await redraw();
  };
  for(const b of root.querySelectorAll<HTMLButtonElement>('[data-replace-retry]'))b.onclick=async()=>{
    const x=replaceOf(o);if(!x)return;
    b.disabled=true;
    const res=await adm('POST',`/api/admin/machines/${encodeURIComponent(x.from)}/replace/retry`);
    toast(res.ok?uiText('replace.retrying',{from:x.from_name}):uiText('firstday.failedSave'),res.ok?3000:6000,res.ok?undefined:'shake');
    await redraw();
  };
  for(const b of root.querySelectorAll<HTMLButtonElement>('[data-replace-retire]'))b.onclick=()=>root.querySelector<HTMLButtonElement>(`[data-machine-retire="${CSS.escape(b.dataset.replaceRetire!)}"]`)?.click();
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
    const go=await modal({title:`${uiText('uiBeheer.allesWat')} ${m.name} ${uiText('uiBeheer.kan2')}`,note:esc(`${m.name} ${uiText('uiBeheer.gaatDitMaken')} ${names.join(', ')}${uiText('uiBeheer.waarDezeServerHetOok')}`),ok: uiText('copy.check')});
    if(go!=='ok'&&go!==true)return;
    b.disabled=true;
    let rev=m.rev;
    for(const r of rows){
      const res=await adm<{rev:number}>('PUT',`/api/admin/machines/${encodeURIComponent(m.id)}/duties`,{subject:r.subject,on:true,rev});
      if(!res.ok){toast(uiText('uiBeheer.nietAllesLukteBekijkDe'),6000,'shake');break}
      rev=res.j.rev;
    }
    if(rev!==m.rev)toast(`${m.name} ${uiText('uiBeheer.maaktNu')} ${names.join(', ')}.`);
    await redraw();
  };
  for(const sel of root.querySelectorAll<HTMLSelectElement>('select[data-reserve]'))sel.onchange=async()=>{
    sel.disabled=true;
    const res=await adm('PUT','/api/admin/job-placement/'+encodeURIComponent(sel.dataset.reserve!),{fallback_s:Number(sel.value),rev:Number(sel.dataset.rev)});
    toast(res.ok?`${uiText('uiBeheer.dezeServerSpringtNuIn')} ${delay(Number(sel.value))}.`:res.status===409?uiText('uiBeheer.iemandAndersWijzigdeDitOpnieuw'):uiText('firstday.failedSave'));
    await redraw();
  };
  for(const b of root.querySelectorAll<HTMLButtonElement>('[data-machine-pause]'))b.onclick=async()=>{
    const m=find(b.dataset.machinePause!), on=b.dataset.on==='1';
    b.disabled=true;
    const res=await adm('POST',`/api/admin/machines/${encodeURIComponent(m.id)}/pause`,{paused:on,rev:m.rev});
    if(res.ok)toast(on?`${m.name} ${uiText('uiBeheer.isGepauzeerdWaarDezeServer')}`:`${m.name} doet weer mee.`);
    else toast(res.status===409?uiText('uiBeheer.deMachineVeranderdeIntussenBekijk2'):on?uiText('uiBeheer.pauzerenLukteNiet'):uiText('uiBeheer.hervattenLukteNiet'),6000,'shake');
    await redraw();
  };
  for(const b of root.querySelectorAll<HTMLButtonElement>('[data-machine-retire]'))b.onclick=async()=>{
    const m=find(b.dataset.machineRetire!);
    b.disabled=true;
    const chk=await adm<{blockers:string[]}>('GET',`/api/admin/machines/${encodeURIComponent(m.id)}/retire`);
    b.disabled=false;
    if(!chk.ok){toast(uiText('uiBeheer.controlerenLukteNiet'),6000,'shake');return}
    const left=chk.j.blockers||[];
    const steps=(m.duties||[]).map(subject=>{
      const blocked=left.includes(subject.slice(6));
      const hint=subject==='class:recordings'?blocked?uiText('uiBeheer.kiesNietHierControleerOok'):uiText('uiBeheer.allesIsTerug'):
        subject==='class:catalogue'?blocked?uiText('uiBeheer.kiesTerugNaarDezeServer'):uiText('uiBeheer.zoektHierNietMeer'):
        subject==='class:backups'?uiText('uiBeheer.nieuweBackUpsStoppenControleer'):
        subject==='job:parts'?uiText('uiBeheer.zonderAndereMachineWachtenDe'):uiText('uiBeheer.nieuweTakenGaanNaarEen');
      return `<li><strong>${esc(rowTitle({subject},false))}</strong> · ${hint}${blocked?` <button class="sm" value="${esc(subject)}">${uiText('uiBeheer.bekijkStap')}</button>`:''}</li>`;
    });
    // Vervangen door… takes every duty at once, nothing back to this server.
    const swap=steps.length&&!replaceOpen(o)?`<p class="small" data-retire-replace>${uiText('replace.orRetire')} <button class="sm" value="replace">${uiText('replace.button')}</button></p>`:'';
    const action=await machinePlan(`${m.name} uitfaseren?`,`${steps.length?`<ul>${steps.join('')}</ul>`:''}${swap}<p>${left.length?uiText('uiBeheer.rondDeStappenEerstAf'):uiText('uiBeheer.erStaatNietsMeerOp')}</p>`,left.length?'':'Loskoppelen');
    if(action.startsWith('class:')){showCard(root,m.id,action);return}
    if(action==='replace'){if(await replaceMachine(adm,o,m))await redraw();return}
    if(action!=='approve'||left.length)return;
    const res=await adm('POST',`/api/admin/machines/${encodeURIComponent(m.id)}/retire`,{rev:m.rev});
    if(res.ok)toast(`${m.name} is uitgefaseerd.`);
    else toast(res.status===409?uiText('uiBeheer.erKwamIntussenIetsBij'):uiText('uiBeheer.uitfaserenLukteNiet'),6000,'shake');
    await redraw();
  };
  for(const b of root.querySelectorAll<HTMLButtonElement>('[data-machine-revoke]'))b.onclick=async()=>{
    const m=find(b.dataset.machineRevoke!);
    if(!await modal({title:`${uiText('uiBeheer.toegangVan')} ${m.name} intrekken?`,note:uiText('uiBeheer.voorNoodgevallenDeMachineWordt'),ok: uiText('uiBeheer.toegangIntrekken')}))return;
    if(!b.isConnected)return;
    b.disabled=true;
    const res=await adm('POST',`/api/admin/machines/${encodeURIComponent(m.id)}/revoke`,{rev:m.rev});
    if(res.ok)toast(`${uiText('uiBeheer.toegangVan')} ${m.name} ingetrokken.`);
    else toast(res.status===409?uiText('uiBeheer.deMachineVeranderdeIntussenBekijk2'):uiText('uiBeheer.intrekkenLukteNiet'),6000,'shake');
    await redraw();
  };
  const add=root.querySelector<HTMLButtonElement>('[data-machine-add]')!;
  add.disabled=false;
  add.onclick=()=>{
    if(o.listener!=='on'){
      void modal({title:uiText('uiBeheer.koppelenStaatUit'),note:`<span data-listen-help>${uiText('uiBeheer.koppelenStaatUitAdres',{env:'<code>AKKOORD_MACHINES_LISTEN</code>',flag:'<code>-machines-listen</code>',addr:'<code>127.0.0.1:42090</code>'})}</span> ${uiText('uiBeheer.daarnaKunJeToevoegen')} <span data-grant-intro>`+grantIntro+'</span>',ok: uiText('uiIk.begrepen')});
      return;
    }
    void addMachine(adm,async id=>{await redraw(); if(id)showCard(root,id)});
  };
}

const modeWords:Record<string,string>=uiTable(() => ({none:uiText('uiBeheer.nietHier'),copy:uiText('uiBeheer.kopieHier'),only:uiText('uiBeheer.alleenHier'),inherit:uiText('uiBeheer.zoalsDeServer')}));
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
const moveBlocked:Record<string,string>=uiTable(() => ({
  paused:uiText('uiBeheer.deMachineIsGepauzeerdHervat'),
  offline:uiText('uiBeheer.deMachineOfOpslagmapIs'),
  inventory:uiText('uiBeheer.wachtTotDeControleVan'),
  receipt:uiText('uiBeheer.erOntbreektEenGeldigeKopie'),
  mirror:uiText('uiBeheer.kiesEerstKopieHierZodra'),
  remote_space:uiText('beheer.remoteSpace'),
  local_space:uiText('uiBeheer.opDezeServerIsTe'),
  media_space:uiText('uiBeheer.controleerDeBeschikbareRuimteVoor'),
}));

// A native dialog so the detail rows and the explicit backup confirmation
// stay together, including over the band picker on a phone.
function reviewMove(p:MovePlan,m:OvMachine,mode:string,o:Overview):Promise<boolean>{
  const name=esc(m.name), only=p.to==='s3', local=p.to==='local';
  const place=(policy:string)=>policy==='local'?uiText('uiBeheer.dezeServer'):policy==='s3'?name:`${uiText('uiBeheer.dezeServerEn')} `+name;
  const title=only?`${uiText('uiBeheer.alleenOp')} ${name}?`:local?uiText('uiBeheer.terugNaarDezeServer'):`${uiText('uiBeheer.kopieOp')} ${name}?`;
  const size=(label:string,x:MoveSize)=>`<div><b>${label} · ${bytes(x.bytes)}</b><br>${uiText('adminMsg.checked', {local:bytes(x.local),remote:bytes(x.remote),name})}</div>`;
  const back=document.activeElement as HTMLElement|null;
  const {dialog:d,show}=formDialog('ask');
  d.className='dlg';d.id='admStoragePlan';d.setAttribute('aria-labelledby','admStoragePlanTitle');
  d.innerHTML=`<form method="dialog"><h2 id="admStoragePlanTitle">${icon('archive')}<span>${title}</span></h2>
    <p>${p.band?`<b>${esc(p.band)}</b>`:`<b>${uiText('uiBeheer.alleBandsZonderEigenKeuze')}</b>`}<br>${place(p.from)} → ${place(p.to)}${mode==='inherit'?' '+uiText('beheer.likeServerParen'):''}</p>
    ${local?'':storageWarning(o)}
    ${p.blocked?`<p role="alert">${esc(moveBlocked[p.blocked]||dutyErr[p.blocked]||uiText('uiBeheer.opnieuwControlerenIsNodig'))}</p>`:''}
    <p data-move-bytes>${p.to_remote?`<b>${bytes(p.to_remote)}</b> ${uiText('uiBeheer.naar')} ${name}. `:''}${p.to_local?`<b>${bytes(p.to_local)}</b> ${uiText('uiBeheer.naarDezeServer')} `:''}
      ${!p.to_local&&!p.to_remote?`${uiText('uiBeheer.erHoevenNuGeenBestanden')} `:''}
      ${uiText('adminMsg.verify', {size:bytes(p.verify)})} ${bytes(p.retain)} ${uiText('uiBeheer.aanBestaandeKopieenBlijftStaan')}
      ${p.retire_local?`${uiText('adminMsg.retireHere', {size:bytes(p.retire_local)})} `:''}${p.retire_remote?uiText('adminMsg.retireThere', {size:bytes(p.retire_remote),name}):''}</p>
    <div class="small admMoveSizes">${size(uiText('adminMsg.originals'),p.originals)}${size(uiText('uiBeheer.sporen'),p.parts)}${size(uiText('adminMsg.media'),p.media)}</div>
    ${p.exceptions.length?`<details data-exceptions><summary>${uiText('uiBeheer.eigenKeuzeBlijftGelden')}${p.exceptions.length})</summary>${p.exceptions.map(b=>`<p class="small">${esc(b.band)} · ${place(b.policy)}</p>`).join('')}</details>`:''}
    <details data-move-space><summary>${uiText('uiBeheer.schijfruimteCacheEnLopendWerk')}</summary>
      <p class="small">${uiText('uiBeheer.dezeServer3')} ${p.space.known?freeOnDisk(p.space.free):uiText('ov.noFree')} · ${bytes(p.space.reserve)} reserve · ${bytes(p.space.pending)} ${uiText('uiBeheer.voorUploadsExtraNodigVoor')} ${bytes(p.local_peak)}.</p>
      ${p.media_peak?`<p class="small">${uiText('uiBeheer.fotoSEnVideoS')} ${freeOnDisk(p.media_free)} · ${uiText('adminMsg.more', {size:bytes(p.media_peak)})}</p>`:''}
      <p class="small">${name} · ${uiText('adminMsg.peak', {free:bytes(p.remote_free),peak:bytes(p.remote_peak)})}</p>
      <p class="small">${uiText('uiBeheer.afspeelcache')} ${bytes(p.cache)} ${uiText('uiBeheer.vanMaximaal')} ${bytes(p.limit)}. ${p.running} ${uiText('uiBeheer.overdrachtenBezig')} ${p.queued} ${uiText('adminMsg.queue')}.</p>
    </details>
    <p class="small" data-rollback>${only?`${uiText('uiBeheer.zonder')} ${name} ${uiText('uiBeheer.kunJeDezeOriginelenNiet')} <b>${uiText('uiBeheer.nietHier')}</b> ${uiText('uiBeheer.omDeBestandenEerstTerug')}`:local?`${uiText('uiBeheer.deKopieOp')} ${name} ${uiText('uiBeheer.blijftTotHetTerughalenGelukt')} <b>${uiText('uiBeheer.kopieHier')}</b> ${uiText('uiBeheer.omWeerEenKopieTe')}`:`${uiText('uiBeheer.dezeServerHoudtEenAfspeelbaar')} ${name} ${uiText('uiBeheer.uitvaltMet')} <b>${uiText('uiBeheer.nietHier')}</b> ${uiText('uiBeheer.haalJeDeKopieNa')}`}
      Toegang en delen blijven gelijk. Volg de voortgang bij Verplaatsen.</p>
    ${only?`<p class="small">${uiText('uiBeheer.deDatabasebackUpBevatDeze')}</p>`:''}
    ${only&&!p.blocked?`<label class="check"><input type="checkbox" name="backup" required><span>${uiText('uiBeheer.ikHebHetHerstelUit')}</span></label>`:''}
    <div class="dlga"><button type="button" data-cancel>${p.blocked?uiText('firstcard.close'):uiText('firstsub.cancel')}</button>${p.plan?`<button class="pri" value="approve">${modeWords[mode]}</button>`:''}</div></form>`;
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
  if(!r.ok){toast(uiText('uiBeheer.deOpslagKonNietWorden'),6000,'shake');return false}
  if(!await reviewMove(r.j,m,mode,o))return false;
  const res=await adm<{reason?:string;mode:string;rev:number}>('PUT',url,{...input,plan:r.j.plan,backup:r.j.to==='s3'});
  if(!res.ok){
    toast(dutyErr[res.j?.reason||'']||(res.status===409?uiText('uiBeheer.deControleIsVerlopenOf'):uiText('firstday.failedSave')),8000,'shake');
    return false;
  }
  m.rev=res.j.rev;
  toast(`${r.j.band||uiText('adminMsg.base')} · ${modeWords[mode]}${uiText('uiBeheer.deVoortgangStaatBijOpnames')}`,4000,'nod');
  return true;
}

// Per band anders…: a band that chose its own place. The server's choice
// stays the default; nothing here is disabled.
async function perBand(adm:Admin, o:Overview, m:OvMachine, done:()=>Promise<void>) {
  const r=await adm<{default:string;bands:{id:number;band:string;override:string}[]}>('GET','/api/admin/storage');
  if(!r.ok){toast(uiText('uiBeheer.bandenLadenLukteNiet'),6000,'shake');return}
  const words:Record<string,string>={local:uiText('uiBeheer.nietHier'),'local+s3':uiText('uiBeheer.kopieHier'),'s3+local':uiText('uiBeheer.kopieHier'),s3:uiText('uiBeheer.alleenHier')};
  const def=words[r.j.default]||uiText('uiBeheer.nietHier');
  const back=document.activeElement as HTMLElement|null;
  const {dialog:d,show}=formDialog('panel');
  d.className='dlg'; d.id='admPerBand'; d.setAttribute('aria-labelledby','admPerBandH');
  d.innerHTML=`<form method="dialog"><h2 id="admPerBandH">${icon('archive')}<span>${uiText('uiBeheer.opnamesPerBandOp')} ${esc(m.name)}</span></h2>
    <p class="small">${uiText('uiBeheer.eenBandZonderEigenKeuze')} <b>${esc(def)}</b>.</p>
    ${r.j.bands.length?`<div class="admperband">${r.j.bands.map(b=>`<label class="dlgf"><span>${esc(b.band)}</span><select data-band="${b.id}">
      <option value=""${b.override?'':' selected'}>${uiText('uiBeheer.zoalsDeServer2')} ${esc(def)}</option>
      <option value="local"${b.override==='local'?' selected':''}>${uiText('uiBeheer.nietHier')}</option>
      <option value="local+s3"${b.override==='local+s3'||b.override==='s3+local'?' selected':''}>${uiText('uiBeheer.kopieHier')}</option>
      <option value="s3"${b.override==='s3'?' selected':''}>${uiText('uiBeheer.alleenHier')}</option></select></label>`).join('')}</div>`:`<p class="small">${uiText('uiBeheer.nogGeenBanden')}</p>`}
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

interface ReplacePlan { objects:number; bytes:number; stored:number; audio:number; parts:number; media:number; cards:number; backups:number; backup_bytes:number;
  from_name:string; to_name:string; free:number; backup_free:number; duties:string[]; take:string[]; back:string[];
  catalogue?:{datasets:string[];need:number;free:number;rebuild:boolean}; blocked?:string; class?:string; plan?:string }
const replaceBlocked:Record<string,string>=uiTable(() => ({
  nothing:'replace.bNothing', same:'replace.bSame', open:'replace.bOpen', returning:'replace.bReturning', from_offline:'replace.bFromOffline',
  to_offline:'replace.bToOffline', to_paused:'replace.bToPaused', to_offer:'replace.bToOffer', to_offer_backups:'replace.bToOfferBackups', to_offer_catalogue:'replace.bToOfferCatalogue',
  to_space:'replace.bToSpace', to_space_backups:'replace.bToSpaceBackups', catalogue_moving:'replace.bCatalogue', storage:'replace.bStorage', stale:'replace.bStale' }));
const blockedKey=(reason?:string,cls?:string)=>replaceBlocked[cls&&cls!=='recordings'&&replaceBlocked[`${reason}_${cls}`]?`${reason}_${cls}`:reason||'']||'replace.bStale';
const datasetNames:Record<string,string>={musicbrainz:'MusicBrainz',chordonomicon:'Chordonomicon',choco:'ChoCo'};

/** Vervangen door…: pick the machine that takes over every duty, see what
 *  goes (files and room, sealed backups, the catalogue built anew, the
 *  processing kinds), that this server stores nothing meanwhile, then
 *  start. */
async function replaceMachine(adm:Admin,o:Overview,m:OvMachine):Promise<boolean>{
  const back=document.activeElement as HTMLElement|null;
  const others=o.machines.filter(x=>!x.builtin&&x.state!=='revoked'&&x.id!==m.id);
  // Each data class the old machine keeps needs a folder for it on the new one.
  const classes=(m.duties||[]).filter(d=>d.startsWith('class:')).map(d=>d.slice(6));
  const lacks=(x:OvMachine)=>classes.find(c=>!(x.offers?.pools||[]).some((p:Pool)=>p.ok&&p.classes.includes(c)));
  const can=others.filter(x=>!lacks(x));
  const cannot=others.filter(x=>!can.includes(x));
  const {dialog:d,show}=formDialog('ask');
  d.className='dlg';d.id='admReplace';d.setAttribute('aria-labelledby','admReplaceTitle');
  const from=esc(m.name);
  d.innerHTML=`<form method="dialog"><h2 id="admReplaceTitle">${icon('archive')}<span>${uiText('replace.title',{name:from})}</span></h2>
    <p class="small">${uiText('replace.intro',{name:from})}</p>
    ${can.length?`<fieldset><legend class="small">${uiText('replace.pick')}</legend>${can.map(x=>`<label><input type="radio" name="to" value="${esc(x.id)}"><span>${esc(x.name)}</span></label>`).join('')}</fieldset>`
      :`<p data-replace-none>${uiText('replace.none',{name:from})}</p>`}
    ${cannot.length?`<details><summary class="small">${tn('replace.cannot',cannot.length)}</summary>${cannot.map(x=>{const c=lacks(x)||'recordings', subject=`class:${c}`, r=x.rows.find(r=>r.subject===subject);return `<p class="small">${esc(x.name)} · ${whyText(r?.why,subject,x.name)}</p>`}).join('')}</details>`:''}
    <div data-replace-plan aria-live="polite"></div>
    <div class="dlga"><button type="button" data-cancel>${uiText('firstsub.cancel')}</button></div></form>`;
  document.body.append(d);
  const plan=d.querySelector<HTMLElement>('[data-replace-plan]')!, acts=d.querySelector<HTMLElement>('.dlga')!;
  let token='', to='';
  const list=(subjects:string[])=>esc(new Intl.ListFormat(locale(),{type:'conjunction'}).format(subjects.map(s=>rowTitle({subject:s},true).toLowerCase())));
  const review=async(id:string)=>{
    to=id;token='';acts.querySelector('.pri')?.remove();plan.innerHTML=`<p class="small">${uiText('adminMsg.waitCheck')}</p>`;
    const r=await adm<ReplacePlan>('PUT',`/api/admin/machines/${encodeURIComponent(m.id)}/replace`,{to:id,rev:m.rev,preview:true});
    if(to!==id)return;
    if(!r.ok){plan.innerHTML=`<p role="alert">${uiText('firstday.failedSave')}</p>`;return}
    const p=r.j, name=esc(p.to_name), has=(d:string)=>p.duties.includes(d);
    const rec=has('class:recordings')?`<p data-replace-sizes><b>${tn('replace.files',p.objects)} · ${bytes(p.bytes)}</b><br><span class="small">${uiText('replace.kinds',{a:p.audio,p:p.parts,m:p.media,c:p.cards})}</span></p>
      <p class="small" data-replace-space>${uiText('replace.space',{name,free:bytes(p.free),need:bytes(p.stored)})}</p>`:'';
    const bak=has('class:backups')?`<p class="small" data-replace-backups>${tn('replace.backups',p.backups,{bytes:bytes(p.backup_bytes)})} ${uiText('replace.backupsSealed',{to:name})}</p>`:'';
    const c=p.catalogue;
    const cat=c?`<p class="small" data-replace-catalogue>${c.rebuild?uiText('replace.catalogueRebuild',{to:name,from,list:esc(c.datasets.map(x=>datasetNames[x]||x).join(', ')),need:bytes(c.need),free:bytes(c.free)}):uiText('replace.catalogueDuty',{to:name})}</p>`:'';
    const kinds=p.take.length||p.back.length?`<p class="small" data-replace-kinds>${p.take.length?uiText('replace.kindsTo',{to:name,list:list(p.take)}):''}${p.back.length?` ${uiText('replace.kindsBack',{to:name,list:list(p.back)})}`:''}</p>`:'';
    plan.innerHTML=`${p.blocked?`<p role="alert">${uiText(blockedKey(p.blocked,p.class),{from,to:name})}</p>`:''}
      ${rec}${bak}${cat}${kinds}
      ${rec||bak?`<p class="small" data-replace-here>${uiText('replace.here',{from,to:name})}</p>`:''}
      <p class="small" data-replace-then>${uiText('replace.then',{from,to:name})}${rec?` ${uiText('replace.meanwhile')}`:''}</p>`;
    if(p.plan){token=p.plan;acts.insertAdjacentHTML('beforeend',`<button class="pri" value="approve">${uiText('replace.go')}</button>`)}
  };
  for(const i of d.querySelectorAll<HTMLInputElement>('input[name=to]'))i.onchange=()=>void review(i.value);
  return new Promise(resolve=>{
    d.querySelector<HTMLButtonElement>('[data-cancel]')!.onclick=()=>{void surface.dismiss()};
    d.onclose=async()=>{
      d.remove();back?.focus?.({preventScroll:true});
      if(d.returnValue!=='approve'||!token){resolve(false);return}
      const res=await adm<{reason?:string;class?:string}>('PUT',`/api/admin/machines/${encodeURIComponent(m.id)}/replace`,{to,rev:m.rev,plan:token});
      if(!res.ok){toast(uiText(blockedKey(res.j?.reason,res.j?.class),{from:m.name,to:o.machines.find(x=>x.id===to)?.name||''}),8000,'shake');resolve(false);return}
      toast(uiText('replace.started',{to:o.machines.find(x=>x.id===to)?.name||'',from:m.name}),4000,'nod');
      resolve(true);
    };
    const surface=show({opener:back});
  });
}

function machinePlan(title:string,html:string,ok:string,alt=''):Promise<string>{
  const {dialog:d,show}=formDialog('ask');
  d.id='admMachinePlan'; d.className='dlg';d.setAttribute('aria-labelledby','admMachinePlanTitle');
  d.innerHTML=`<form method="dialog"><h2 id="admMachinePlanTitle">${esc(title)}</h2>${html}
    <div class="dlga"><button value="cancel" autofocus>${uiText('firstsub.cancel')}</button>${alt?`<button value="off">${esc(alt)}</button>`:''}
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
  const info=on?`<p>${esc((p.datasets||[]).join(' · '))}</p><p>${uiText('uiBeheer.voorDeBouwIsNaar')} ${bytes(p.need)} nodig. ${p.free?freeOnDisk(p.free):uiText('ov.noFree')}.</p>
    <p>${p.where==='off'?uiText('uiBeheer.zoekenGaatVoorlopigOnline'):uiText('uiBeheer.dezeServerBlijftZoekenTot')} ${uiText('uiBeheer.jeKuntDeVerhuizingHier')}</p>`:
    serving?`<p>${uiText('uiBeheer.dezeServerBouwtDeIndex')}</p>`:
    moving?`<p>${uiText('uiBeheer.deBouwOpDeMachine')}</p>`:`<p>${uiText('uiBeheer.deCatalogusWordtHierNiet')}</p>`;
  const choice=await machinePlan(on?`${uiText('uiBeheer.catalogusNaar')} ${m.name}?`:`${uiText('uiBeheer.catalogusVan')} ${m.name} halen?`,info,on?uiText('adminMsg.move'):serving?uiText('uiBeheer.terugNaarDezeServer2'):moving?uiText('uiBeheer.verhuizingStoppen'):uiText('uiBeheer.taakWeghalen'),serving?uiText('firstday.off'):'');
  if(choice==='off'){
    body.where='off';r=await review();
    if(!r.ok||r.j.where!=='worker')return fail(r.j?.reason);
    if(!await modal({title:uiText('uiBeheer.catalogusUitzetten'),note:uiText('uiBeheer.zoekenGebruiktAlleenOnlineZoekdiensten'),ok: uiText('copy.disable')}))return false;
  }else if(choice!=='approve')return false;
  const saved=await adm<{reason?:string}>('PUT',url,{...body,plan:r.j.plan});
  if(!saved.ok)return fail(saved.j?.reason);
  toast(on?uiText('uiBeheer.deCatalogusWordtOpDe'):body.where==='off'?uiText('uiBeheer.deCatalogusStaatUit'):serving?uiText('uiBeheer.dezeServerNeemtHetZoeken'):uiText('uiBeheer.deTaakIsWeggehaald'));
  return true;
}

// One duty change, with the reasons the server can give in words.
async function setDuty(adm:Admin, o:Overview, m:OvMachine, subject:string, on:boolean) {
  const url=`/api/admin/machines/${encodeURIComponent(m.id)}/duties`;
  if(subject==='class:catalogue')return setCatalogue(adm,m,on);
  const label=rowTitle({subject},m.builtin).toLowerCase();
  let res=await adm<{reason?:string}>('PUT',url,{subject,on,rev:m.rev});
  if(res.status===409&&(res.j as any)?.reason==='confirm'){
    const go=await modal({title:uiText('uiBeheer.alleenOpMachines'),icon:'warn',note:esc(`${uiText('uiBeheer.geenMachineKanNu')} ${label} ${uiText('uiBeheer.makenZonderDezeServerWachten')}`),ok:uiText('uiBeheer.tochWeghalen')});
    if(go!=='ok'&&go!==true)return false;
    res=await adm<{reason?:string}>('PUT',url,{subject,on,rev:m.rev,confirm:true});
  }
  if(!res.ok){
    toast(dutyErr[(res.j as any)?.reason||'']||(res.status===409?uiText('uiBeheer.deMachineVeranderdeIntussenBekijk2'):uiText('firstday.failedSave')),8000,'shake');
    return false;
  }
  const reserve=o.machines.find(x=>x.builtin)?.rows.find(r=>r.subject===subject&&r.held);
  if(m.builtin)toast(on?`${uiText('uiBeheer.dezeServerMaaktWeer')} ${label}.`:`${label.replace(/^./,c=>c.toUpperCase())} ${uiText('uiBeheer.alleenNogOpMachines')}`);
  else if(subject.startsWith('class:'))toast(on?`${m.name} ${uiText('uiBeheer.magNu')} ${label} bewaren.`:`${m.name} ${uiText('uiBeheer.bewaartGeen')} ${label} meer.`);
  else if(on)toast(`${m.name} ${uiText('uiBeheer.maaktNu')} ${label}.`+(reserve?` ${uiText('uiBeheer.dezeServerSpringtInNa2')} ${delay(reserve.fallback_s||60)}.`:''));
  else toast(`${m.name} ${uiText('uiBeheer.maaktGeen')} ${label} meer.`);
  return true;
}

/** Machine toevoegen: a name, then a single-use code with the ways to
 *  install, then wait until the machine reports in and go to its card. */
async function addMachine(adm:Admin, done:(id?:string)=>void) {
  const back=document.activeElement as HTMLElement|null;
  const {dialog:d,show}=formDialog('ask');
  d.className='dlg'; d.id='admMachineDlg'; d.setAttribute('aria-labelledby','admMachineDlgH');
  d.innerHTML=`<form><h2 id="admMachineDlgH">${icon('device')}<span>${uiText('uiBeheer.machineToevoegen')}</span></h2>
    <label class="dlgf"><span>${uiText('set.name')}</span><input name="name" required maxlength="40" autocomplete="off" spellcheck="false" placeholder="bijvoorbeeld kelder"></label>
    <p class="small">${uiText('uiBeheer.lettersCijfersSpatiesPuntenEn')}</p>
    <p class="small" data-grant-intro>${grantIntro}</p>
    <p class="small" role="alert" data-error hidden></p>
    <div class="dlga"><button type="button" data-close>${uiText('firstsub.cancel')}</button><button class="pri" data-make>${uiText('uiBeheer.codeMaken')}</button></div></form>`;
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
    const r=await adm<InstallFrom&{expires:number}>('POST','/api/admin/machines/codes',{name});
    if(closed)return;
    if(!r.ok){
      make.disabled=false; err.hidden=false;
      err.textContent=(r.j as any)?.taken?uiText('uiBeheer.erIsAlEenGekoppelde'):(r.j as any)?.off?uiText('uiBeheer.koppelenStaatUitOpDeze'):r.status===400?uiText('uiBeheer.kiesEenNaamMetLetters'):uiText('uiBeheer.eenCodeMakenLukteNiet');
      return;
    }
    const {code,name:n,expires}=r.j, from:InstallFrom=r.j;
    const until=new Date(expires*1000).toLocaleTimeString(locale(),{hour:'2-digit',minute:'2-digit'});
    const route=(label:string,text:string,id:string)=>`<div class="route"><span class="small">${label}</span><div><code data-copy-text="${id}">${esc(text)}</code>
      <button type="button" class="sm" data-copy="${id}" aria-label="${esc(uiText('beheer.copyLabel', {label}))}">${icon('copy')}</button></div></div>`;
    form.onsubmit=e=>{e.preventDefault(); end()};
    d.querySelector('#admMachineDlgH span')!.textContent=uiText('beheer.addNamed', {name:n});
    form.innerHTML=`
      ${route(`${uiText('uiBeheer.koppelcodeEenKeerTeGebruiken')} ${until}`,code,'code')}
      <p class="small">${uiText('uiBeheer.installeerAkkoordOpDieMachine')}</p>
      <fieldset class="machinst" data-install>
        <label class="dlgf"><span>${uiText('uiBeheer.machineMap')}</span><input name="folder" autocomplete="off" spellcheck="false" inputmode="url" placeholder="/srv/akkoord" maxlength="180"></label>
        <p class="small" data-folder-hint>${uiText('uiBeheer.machineMapHint')}</p>
        <p class="small warn" role="alert" data-folder-error hidden>${uiText('uiBeheer.machineMapFout')}</p>
        <label class="chk"><input type="checkbox" name="gpu"> <span>${uiText('uiBeheer.machineGpu')}</span></label>
        ${from.image_parts?`<label class="chk" data-parts-choice><input type="checkbox" name="parts"> <span>${uiText('uiBeheer.machineParts')}</span></label>`:''}
      </fieldset>
      ${from.image_parts?`<div data-models-route hidden>${route(uiText('uiBeheer.machineModels'),modelsLine(from.image_parts),'models')}</div>`:''}
      ${route(uiText('uiBeheer.machineMetDocker'),dockerLine(from,{folder:'',gpu:false}),'docker')}
      ${from.loopback?`<p class="small" data-loopback>${uiText('uiBeheer.machineLoopback',{env:'<code>AKKOORD_MACHINES_LISTEN</code>'})}</p>`:''}
      ${reachHTML(from,route)}
      <details data-other-routes><summary class="small">${uiText('uiBeheer.machineZonderDocker')}</summary>
        ${route(uiText('uiBeheer.machineDownload'),binaryLine(from,{folder:'',gpu:false}),'binary')}
        ${reachBinaryRoute(from,route)}
        ${route(uiText('uiBeheer.vanafJeBeheerlaptopCheckout'),`make machine HOST=beheer@${n.replace(/\s+/g,'-')} CODE=${code}`,'make')}
        ${route(uiText('uiBeheer.alGeinstalleerdZetDeCode'),`sudo sh -c 'echo ${code} > /etc/akkoord-machine/join && systemctl restart akkoord-machine'`,'join')}
      </details>
      <p class="small">${uiText('uiBeheer.deCodeStaatAlleenHier')}</p>
      <p class="small" data-wait role="status" aria-live="polite">${icon('auto')} ${uiText('uiBeheer.wachtTot')} ${esc(n)} zich meldt…</p>
      <p class="small">${uiText('uiBeheer.eenNieuweMachineDoetNiets2')}</p>
      <div class="dlga"><button class="pri" data-close>${uiText('firstcard.close')}</button></div>`;
    // The folder and GPU choice rewrite the Docker and download lines; a
    // folder that is not a clean absolute path is explained and left out.
    // A GPU host may also make Sporen: the Sporen image, with its models
    // fetched once into a volume first. That image needs the GPU, so ticking
    // Sporen ticks NVIDIA and unticking NVIDIA unticks Sporen.
    const folderIn=form.querySelector<HTMLInputElement>('[name=folder]')!, gpuIn=form.querySelector<HTMLInputElement>('[name=gpu]')!;
    const partsIn=form.querySelector<HTMLInputElement>('[name=parts]'), modelsBox=form.querySelector<HTMLElement>('[data-models-route]');
    const lines=()=>{
      const parts=!!partsIn?.checked&&gpuIn.checked;
      if(modelsBox)modelsBox.hidden=!parts;
      const folder=folderIn.value.trim(), ok=folderOK(folder), c={folder,gpu:gpuIn.checked,parts};
      folderIn.setAttribute('aria-invalid',String(!ok));
      form.querySelector<HTMLElement>('[data-folder-error]')!.hidden=ok;
      form.querySelector<HTMLElement>('[data-copy-text=docker]')!.textContent=dockerLine(from,c);
      form.querySelector<HTMLElement>('[data-copy-text=binary]')!.textContent=binaryLine(from,c);
    };
    folderIn.oninput=lines;
    gpuIn.onchange=()=>{ if(partsIn&&!gpuIn.checked)partsIn.checked=false; lines() };
    if(partsIn)partsIn.onchange=()=>{ if(partsIn.checked)gpuIn.checked=true; lines() };
    folderIn.onkeydown=e=>{if(e.key==='Enter')e.preventDefault()};
    for(const b of form.querySelectorAll<HTMLButtonElement>('[data-copy]'))b.onclick=async()=>{
      const text=form.querySelector<HTMLElement>(`[data-copy-text="${b.dataset.copy}"]`)!.textContent||'';
      toast(await copy(text)?uiText('firstday.copied'):uiText('uiBeheer.kopierenLukteNietSelecteerDe'),2500);
    };
    const close=form.querySelector<HTMLButtonElement>('[data-close]')!;
    close.onclick=end;
    const wait=form.querySelector<HTMLElement>('[data-wait]')!;
    const reach=mountReach(form.querySelector<HTMLElement>('[data-reach]')!,adm,from);
    const poll=async()=>{
      void reach.poll();
      const l=await adm<{machines:Linked[]}>('GET','/api/admin/machines');
      if(closed||!l.ok)return;
      const m=l.j.machines.find(x=>x.name===n&&x.state==='active');
      if(m){
        clearInterval(timer);
        linked=m.id;
        const t=offerText(m.offers||{});
        wait.innerHTML=`${icon('check')} <span><b>${esc(uiText('adminMsg.machineLinked', { name: n }))}</b>${t.host?' · '+esc(t.host):''} · ${esc(t.make)} · ${esc(t.pools)}</span>`;
        wait.dataset.linked='';
        close.textContent=`${uiText('uiLiedjes.naar')} ${n}`;
        close.dataset.goto=m.id;
      } else if(Date.now()/1000>expires) {
        clearInterval(timer);
        wait.textContent=uiText('uiBeheer.deCodeIsVerlopenMaak');
      }
    };
    timer=window.setInterval(()=>void poll(),2000);
  };
}
