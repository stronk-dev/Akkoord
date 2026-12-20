// Beheer → Machines (UX §4ac): one page, one model. A summary line says
// what runs where and what is stored where; the overview lists each subject
// against each machine; below it, every machine has the same card, Deze
// server first: what it can do, what it does and whether it is healthy,
// with one checklist (Bewaren / Maken) for everything it can store or make.
// Ticking a kind is the duty; a kind's mode follows from who holds it, so
// Deze server ticked next to a machine is the reserve. Every row that stays
// on Deze server says once why. "Machine toevoegen" makes a single-use join
// code (shown once, never stored). Reads GET /api/admin/machines/overview.
import { esc, toast, modal, copy, type ApiRes } from './core.ts';
import { icon } from './icons.ts';
import { bytes, freeOnDisk } from './units.ts';
import { cellText, delay, rowStatus, rowTitle, subjectTitle, summaryText, whyText, consequenceText,
  type OvMachine, type OvRow, type Overview } from './machinesview.ts';
import { typical } from './adminruns.ts';

type Admin=<T=any>(method:string,path:string,body?:unknown)=>Promise<ApiRes<T>>;
interface Pool { id:string; classes:string[]; path:string; free:number; total:number; ok:boolean; reason?:string }
interface Check { name:string; ok:boolean; reason?:string }
interface Offers { version?:string; os?:string; arch?:string; cpus?:number; pools?:Pool[]; processing?:{ kinds:string[]; restricted?:boolean; checks:Check[] } }
interface Linked { id:string; name:string; state:string; offers:Offers }

export const linkedCSS=`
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
#admMachineCards{display:grid;gap:12px;grid-template-columns:repeat(auto-fill,minmax(min(100%,330px),1fr));align-items:start}
.admmach{display:grid;gap:10px;min-width:0;scroll-margin-top:70px}
.admmach.flash{outline:2px solid var(--accent-text);outline-offset:2px}
.admmach header{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.admmach header h4{flex:1;display:flex;gap:6px;align-items:center;min-width:0;overflow-wrap:anywhere}
.admmach p{margin:0}
.admmach fieldset{border:0;margin:0;padding:0;display:grid;gap:2px;min-width:0}
.admmach fieldset+fieldset{margin-top:12px}
.admmach legend{font-size:12px;text-transform:uppercase;letter-spacing:.04em;padding:0;margin-bottom:2px}
.admduty{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:0 10px;align-items:center;min-height:40px;padding:2px 0;border-top:1px solid var(--line)}
.admduty.flash{background:color-mix(in srgb,var(--accent-text) 12%,transparent)}
.admduty label{display:flex;gap:8px;align-items:center;min-height:40px;min-width:0}
.admduty input{width:20px;height:20px;margin:0;flex:none}
.admduty [data-status]{font-size:13px;text-align:right;display:flex;gap:6px;align-items:center;justify-content:flex-end;flex-wrap:wrap}
.admduty select{min-height:34px;max-width:100%}
.admduty [data-status] label{white-space:nowrap;min-width:auto;gap:6px}
.admduty>p{grid-column:1/-1;margin:0 0 4px 28px}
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
 .admduty,.admduty label{min-height:44px}
 #admMachines button,.admduty select{min-height:44px}
}
`;

const statusLabel:Record<OvMachine['status'],[string,boolean]>={
  connected:['Verbonden',false], unreachable:['Niet bereikbaar',true], expiring:['Certificaat verloopt binnenkort',true],
  expired:['Certificaat verlopen',true], revoked:['Ingetrokken',false] };
const kindLabels:Record<string,string>={ peaks:'golfvormen', proxy:'luisterkopieën', short:'ingekorte versies', chapter:'hoofdstukken', publish:'takes', mstream:'videokopieën', parts:'Partijen' };
const classLabels:Record<string,string>={ recordings:'opnames', media:'foto’s en video’s', catalogue:'catalogus', backups:'back-ups', db:'database' };
const checkLabels:Record<string,string>={ ffmpeg:'ffmpeg', h264:'H.264-video' };
const reasons:Record<string,string>={ missing:'ontbreekt', selfcheck:'zelftest mislukt', readonly:'niet schrijfbaar', path:'geen volledig pad' };
const when=(t:number)=>t?new Date(t*1000).toLocaleString('nl-NL',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',second:'2-digit'}):'Nog nooit';
const date=(t:number)=>new Date(t*1000).toLocaleDateString('nl-NL',{day:'numeric',month:'short',year:'numeric'});
const fact=(t:string,v:string)=>`<dt class="small">${t}</dt><dd>${v}</dd>`;
const reserves=[30,60,120,300,600,1800];

/** What a machine says it can do, in words (the add dialog). */
export function offerText(o:Offers) {
  const kinds=(o.processing?.kinds||[]).map(k=>kindLabels[k]||k);
  const pools=(o.pools||[]).map(p=>`${p.id==='main'?'Opslagmap':'Catalogusmap'} voor ${p.classes.map(c=>classLabels[c]||c).join(', ')}`+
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
      <p class="small">Kopieën van opnames en de catalogus verhuis je hier, nadat de machine de taak heeft.</p></div>
      <section class="admcard" id="admStorage"></section><section class="admcard" id="admCatWhere" aria-live="polite"></section></section>
    <section class="admcard" id="admRuns"><section id="admRunList"></section></section>`;
}

// ---------- the overview ----------

function overview(o:Overview) {
  const ms=o.machines.filter(m=>m.state!=='revoked');
  const first=(sub:string)=>({db:'class:db',recordings:'class:recordings',media:'class:media',catalogue:'class:catalogue',backups:'class:backups',audio:'job:peaks',renders:'job:short',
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

function dutyRow(m:OvMachine, r:OvRow) {
  const label=rowTitle(r,m.builtin);
  const locked=!!r.fixed||!!r.with||!r.can&&!r.held||m.status==='revoked';
  const why=r.with&&r.can?`Volgt ${rowTitle({subject:r.with},m.builtin)}.`:r.fixed||!r.can?whyText(r.why,r.subject,m.name):'';
  let status=esc(rowStatus(r,m.builtin));
  // Deze server's reserve delay is set in its own row.
  if(m.builtin&&r.held&&r.reserve_s&&r.subject.startsWith('job:')){
    const opts=[...new Set([...reserves,r.reserve_s])].sort((a,b)=>a-b);
    status=`<label class="small">reserve na <select data-reserve="${esc(r.subject.slice(4))}" data-rev="${r.rev||0}" aria-label="${esc(label)}: Deze server springt in na">
      ${opts.map(n=>`<option value="${n}"${n===r.reserve_s?' selected':''}>${delay(n)}</option>`).join('')}</select></label>${r.running?` · ${r.running} bezig`:''}`;
  }
  return `<div class="admduty" data-row="${esc(r.subject)}"${r.fixed?' data-fixed':''}>
    <label><input type="checkbox" data-duty="${esc(r.subject)}"${r.held?' checked':''}${locked?' disabled':''}> <span>${esc(label)}</span></label>
    <span data-status class="small">${status}</span>
    ${why?`<p class="small" data-why>${esc(why)}</p>`:''}</div>`;
}

function card(m:OvMachine, o:Overview, extra:(m:OvMachine,o:Overview)=>string) {
  const [label,warn]=statusLabel[m.status];
  const paused=m.state!=='revoked'&&!!m.paused;
  const offers:Offers=m.offers||{};
  const t=offerText(offers);
  const keep=m.rows.filter(r=>r.group==='keep'), make=m.rows.filter(r=>r.group==='make');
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
      ${keep.length?`<fieldset><legend>Bewaren</legend>${keep.map(r=>dutyRow(m,r)).join('')}</fieldset>`:''}
      <fieldset><legend>Maken</legend>${make.length?make.map(r=>dutyRow(m,r)).join(''):`<p class="small">${esc(t.make)}.</p>`}</fieldset>
      ${bulk.length>1?`<button type="button" class="sm" data-all="${esc(m.id)}">Alles wat ${esc(m.name)} kan</button>`:''}
    </div>`}
    <details data-details="${esc(m.id)}"><summary class="small">Details</summary>
      <dl>${m.builtin?fact('Versie',esc(m.version)):fact('Versie',esc(m.version||'Niet gemeld'))+fact('Laatste contact',esc(when(m.seen)))}
        ${!m.builtin&&t.host?fact('Machine',esc(t.host)):''}
        ${!m.builtin?fact('Kan',esc(t.make))+fact('Mappen',esc(t.pools)):''}
        ${t.checks?fact('Zelftest',esc(t.checks)):''}
        ${m.health.folders.map(f=>fact(esc('Map · '+(classLabels[f.class]||f.class)),f.ok?`${esc(freeOnDisk(f.disk_free))}${f.total?` van ${esc(bytes(f.total))}`:''}`:esc(reasons[f.reason||'']||'niet bruikbaar'))).join('')}
        ${m.builtin?'':m.state==='revoked'?fact('Ingetrokken',esc(m.revoked?date(m.revoked):'')):fact('Toegang',`Wederzijdse TLS · certificaat tot ${esc(date(m.cert_not_after))}, vernieuwt zichzelf`)}
        ${m.allow_from&&m.state!=='revoked'?fact('Vanaf',esc(m.allow_from)):''}
        ${m.builtin?'':fact('Gekoppeld',esc(date(m.created)+(m.created_by?' · code van '+m.created_by:'')))}
        ${typicals}</dl>
      ${extra(m,o)}</details>
    ${m.state!=='revoked'?`<div class="admacts"><button type="button" class="sm" data-machine-jobs="${esc(m.id)}">${icon('list')} Taken</button>${m.builtin?'':`<button type="button" class="sm${paused?' pri':''}" data-machine-pause="${esc(m.id)}" data-on="${paused?'':'1'}">${icon(paused?'play':'pause')} ${paused?'Hervatten':'Pauzeren'}</button><button type="button" class="sm" data-machine-retire="${esc(m.id)}">Uitfaseren</button><button type="button" class="sm" data-machine-revoke="${esc(m.id)}">Toegang intrekken</button>`}</div>`:''}
  </article>`;
}

export interface PageHooks {
  /** Extra details in a card (the Partijen devices), as HTML. */
  extra:(m:OvMachine,o:Overview)=>string;
  /** After every draw: mount what extra() left room for. */
  drawn:(o:Overview)=>void;
  /** After a change: refresh the boxes that read the same state. */
  changed:()=>void;
}

const dutyErr:Record<string,string>={ offer:'Die machine biedt dat (nu) niet aan.', storage:'Opnames op een machine staan op deze server niet aan. Zet AKKOORD_MACHINES_LISTEN en deploy opnieuw.',
  held:'Een andere machine bewaart dit al. Haal het daar eerst weg.', in_use:'Er staan nog kopieën op deze machine. Zet eerst onder Verplaatsen alle banden op Alleen lokaal en wacht tot alles terug is.',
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
  const find=(id:string)=>o.machines.find(m=>m.id===id)!;
  for(const a of root.querySelectorAll<HTMLAnchorElement>('#admOverview a[data-goto]'))a.onclick=e=>{e.preventDefault();showCard(root,a.dataset.goto!,a.dataset.row)};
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
    if(left.length){
      toast(`${m.name} kan nog niet weg. `+left.map(x=>x==='recordings'?'Er staan nog opnames op. Zet onder Verplaatsen alle banden op Alleen lokaal en wacht tot alles terug is.':'De catalogus draait erop. Kies onder Verplaatsen eerst Deze server.').join(' '),10000,'shake');
      return;
    }
    if(!await modal({title:`${m.name} uitfaseren?`,note:'Er staat niets meer op dat deze server nodig heeft. De machine krijgt geen taken meer en wordt losgekoppeld; wat alleen hij deed, doet Deze server weer. Opnieuw koppelen kan met een nieuwe code.',ok:'Uitfaseren'}))return;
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
      void modal({title:'Koppelen staat uit',note:'Zet <code>AKKOORD_MACHINES_LISTEN</code> in de deploy-instellingen (een privé adres, bijvoorbeeld <code>127.0.0.1:42090</code>) en deploy opnieuw. Daarna kun je hier een machine toevoegen.',ok:'Begrepen'});
      return;
    }
    void addMachine(adm,async id=>{await redraw(); if(id)showCard(root,id)});
  };
}

// One duty change, with the reasons the server can give in words.
async function setDuty(adm:Admin, o:Overview, m:OvMachine, subject:string, on:boolean) {
  const url=`/api/admin/machines/${encodeURIComponent(m.id)}/duties`;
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
  else if(subject.startsWith('class:'))toast(on?`${m.name} mag nu ${label} bewaren. Verhuizen gaat onder Verplaatsen.`:`${m.name} bewaart geen ${label} meer.`);
  else if(on)toast(`${m.name} maakt nu ${label}.`+(reserve?` Deze server springt in na ${delay(reserve.fallback_s||60)}.`:''));
  else toast(`${m.name} maakt geen ${label} meer.`);
  return true;
}

/** Machine toevoegen: a name, then a single-use code with the ways to
 *  install, then wait until the machine reports in and go to its card. */
async function addMachine(adm:Admin, done:(id?:string)=>void) {
  const back=document.activeElement as HTMLElement|null;
  const d=document.createElement('dialog');
  d.className='dlg'; d.id='admMachineDlg'; d.setAttribute('aria-labelledby','admMachineDlgH');
  d.innerHTML=`<form><h2 id="admMachineDlgH">${icon('device')}<span>Machine toevoegen</span></h2>
    <label class="dlgf"><span>Naam</span><input name="name" required maxlength="40" autocomplete="off" spellcheck="false" placeholder="bijvoorbeeld kelder"></label>
    <p class="small">Letters, cijfers, spaties, punten en streepjes. De koppelcode werkt 30 minuten en één keer.</p>
    <p class="small" role="alert" data-error hidden></p>
    <div class="dlga"><button type="button" data-close>Annuleren</button><button class="pri" data-make>Code maken</button></div></form>`;
  document.body.append(d);
  let timer=0, closed=false, linked='';
  const end=()=>{ if(closed)return; closed=true; clearInterval(timer); if(d.open)d.close(); d.remove(); back?.focus?.({preventScroll:true}); done(linked||undefined) };
  d.onclose=end;
  const form=d.querySelector('form')!;
  form.querySelector<HTMLButtonElement>('[data-close]')!.onclick=end;
  d.showModal();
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
    form.innerHTML=`<h2 id="admMachineDlgH">${icon('device')}<span>${esc(n)} toevoegen</span></h2>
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
