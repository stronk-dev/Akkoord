// The job list with filters, retry and cancel, under Beheer → Machines →
// Taken and Server → Verwerking. Where each kind runs is the machines'
// checklists (adminmachines.ts). Machine names come from one lookup
// (machineName), never runner ids.
import { esc, toast, modal, type ApiRes } from './core.ts';
import { icon } from './icons.ts';
import { duration, jobTimes, firstView, runViews, classLabels, type RunView } from './jobsview.ts';
export { duration };

type Adm = <T = any>(method: string, path: string, body?: unknown) => Promise<ApiRes<T>>;

export interface AdminJob { id:number; kind:string; class?:string; state:string; band:string; since:number; updated?:number; started?:number; next?:number; attempt:number; failures?:number; retry:boolean; cancel?:boolean; runner?:string; ran_ms?:number; reason?:string }

// Runner ids the queue records for this server, and for a processing
// machine from before the machine link. The job list shows a linked
// machine's runs as "machine:<name>" (its lanes "<id>" and "<id>:parts").
const runnerNames:Record<string,string> = { app:'Deze server', local:'Deze server', storage:'Deze server', 'fake-parts':'Deze server', worker:'Een machine', stems:'Een machine' };
/** The Dutch name of the machine behind a runner id ('' when none ran it). */
export function machineName(runner?:string) {
  if(!runner)return '';
  if(runner.startsWith('machine:'))return runner.slice(8); // a linked machine, by its name
  return runnerNames[runner]||runner;
}
/** The Plaats filter: this server, then each linked machine by its id
 *  (the server expands it to the machine's lanes, ?place=). */
export function placeOptions(ms:{id:string;name:string;state:string}[]) {
  const live=ms.filter(m=>m.state!=='revoked'&&m.id!=='app'), gone=ms.filter(m=>m.state==='revoked');
  return [{value:'app',label:'Deze server'},...live.map(m=>({value:m.id,label:m.name})),...gone.map(m=>({value:m.id,label:m.name+' (ingetrokken)'}))];
}

export const jobLabels:Record<string,string> = {
  align: 'Timing schatten', 'align-vocal':'Zang uitlijnen', probe: 'Duur en formaat lezen', peaks: 'Golfvorm maken', rlow: 'Zuinige luisterkopie maken', proxy: 'Luisterkopie maken', short: 'Ingekorte versie maken',
  chapter: 'Hoofdstuk exporteren', publish: 'Takes publiceren', parts: 'Partijen maken', storage: 'Opname kopiëren en controleren', mprep: 'Foto of video verwerken', mclean: 'Locatie weghalen', mstream: 'Videokopie maken'
};
// One line per kind: what it makes and why a member would notice it.
export const jobHelp:Record<string,string> = {
  probe: 'Leest na een upload de precieze duur en het formaat van het bestand.',
  peaks: 'Maakt de golfvorm die je boven een opname ziet en waarmee je zoekt.',
  rlow: 'Maakt een kleinere luisterkopie in Opus met 48 kbit/s.', proxy: 'Maakt een lichte, gelijkmatig luide kopie om te beluisteren; het origineel blijft bewaard.',
  short: 'Maakt een ingekorte versie zonder de stiltes en het gepraat tussen nummers.',
  chapter: 'Zet één hoofdstuk (een nummer uit een sessie) om naar een los bestand om te downloaden.',
  publish: 'Maakt van gekozen hoofdstukken losse takes die de band kan beluisteren.',
  align: 'Schat waar de secties en regels van het liedje in de opname vallen, als voorstel voor Uitlijnen.',
  'align-vocal': 'Gebruikt de zangpartij om de regels van het liedje preciezer op de opname te leggen.',
  parts: 'Splitst een opname in partijen (zang, drums, bas, rest) met het AI-model op een machine.',
  storage: 'Kopieert een opname naar de tweede opslag en controleert of de kopie klopt.',
  mclean: 'Haalt de locatie uit een video of HEIC-foto, altijd op deze server, voordat iets anders ermee gebeurt.',
  mprep: 'Draait een foto of video recht, verkleint hem en maakt een voorbeeldbeeld; de locatie is er dan al uit.',
  mstream: 'Maakt een videokopie die op elke telefoon en browser afspeelt.',
};
const reasonLabels:Record<string,string> = { decode:'bestand kon niet gelezen worden', input:'bestand kon niet gelezen worden', encode:'kopie maken mislukte', gpu:'videokaart', disk:'schijf vol', timeout:'duurde te lang', cancelled:'geannuleerd' };
const states:Record<string,string> = { failed: 'Mislukt', queued: 'Wacht', leased: 'Bezig', done: 'Klaar' };
/** "± 45 s per uur opname" or "± 6 s" from the medians, '' without runs. */
export function typical(p:{p50_ms?:number;p50_hour_ms?:number}) {
  if(p.p50_hour_ms)return `± ${duration(p.p50_hour_ms)} per uur opname`;
  return p.p50_ms?`± ${duration(p.p50_ms)} per keer`:'';
}

export const runsCSS=`
.admruns{display:grid;gap:12px}
.admrunviews{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px}
.admrunviews button{min-height:44px;display:flex;flex-direction:column;align-items:flex-start;justify-content:center;gap:0;padding:6px 10px;text-align:left;line-height:1.2}
.admrunviews button b{font-size:18px;font-variant-numeric:tabular-nums}
.admrunviews button[aria-pressed=true]{background:var(--ink);color:var(--bg);border-color:var(--ink)}
.admrunviews button[data-view=failed][data-n]:not([data-n="0"]) b{color:var(--accent-text)}
.admrunviews button[data-view=failed][aria-pressed=true][data-n]:not([data-n="0"]) b{color:inherit}
.admrunfilters{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center}
.admrunfilters label{display:inline-flex;align-items:center;gap:6px;min-height:40px;white-space:nowrap;max-width:100%}
.admrunfilters select{min-height:40px;max-width:100%;min-width:0}
.admjob{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr) 9em 10em;gap:8px 16px;align-items:center;padding:12px 0;border-top:1px solid var(--line)}
.admjob .admpill{justify-self:start}
.admjob .admjobacts{display:flex;flex-wrap:wrap;gap:6px;justify-content:flex-end}
.admjob b,.admjob .small{display:block}
.admjob b{line-height:1.35}
@container admin (max-width:740px){
 .admjob{grid-template-columns:minmax(0,1fr) auto}
 .admjob .admpill{grid-row:1;grid-column:2;justify-self:end}
 .admjob .admjobacts{grid-column:1/-1;justify-content:flex-start}
 .admjob button,.admrunfilters select{min-height:44px}
}
@container admin (max-width:460px){
 .admrunviews{grid-template-columns:repeat(2,minmax(0,1fr))}
 .admrunfilters label{flex:1 1 100%}
 .admrunfilters select{flex:1}
}
`;

export interface RunsOptions {
  adm:Adm; ago:(s:number)=>string;
  title:string;           // the box's heading
  after?:(box:HTMLElement)=>void; // runs after every draw (queue notes)
}

const emptyView:Record<RunView,string> = { running:'Er loopt nu niets.', queued:'Er wacht niets.', failed:'Niets mislukt.', today:'Vandaag is nog niets klaar.' };

/** The facts of one row, in words: where, how long, which attempt. */
export function jobFacts(j:AdminJob, now:number):string[] {
  const where=machineName(j.runner);
  const {took,tries,next}=jobTimes(j,now);
  return [where?`<span data-runner>${esc(where)}</span>`:'', took?`<span data-took${j.state==='done'?' data-ran':''}>${esc(took)}</span>`:'',
    tries?`<span data-tries>${esc(tries)}</span>`:'', next?`<span data-next>${esc(next)}</span>`:''].filter(Boolean);
}

/** Midnight of the admin's own day, for Klaar vandaag. */
const today=()=>{const d=new Date();d.setHours(0,0,0,0);return d.getTime()};

// The job list (Beheer → Bewaken → Taken): one view
// at a time (Bezig, Wachtend, Mislukt, Klaar vandaag) with live counts,
// filtered by machine and kind; at most 50 rows. Rows carry no subject,
// only its kind (opname, foto, video) and the band.
export async function drawRuns(box:HTMLElement, o:RunsOptions, kind=box.dataset.kind||'') {
  box.dataset.kind=kind;
  const machine=box.dataset.machine||'';
  const q=new URLSearchParams();
  if(kind)q.set('kind',kind);
  if(machine)q.set('place',machine);
  q.set('since',String(today()));
  const [counts, reg] = await Promise.all([o.adm<Record<RunView,number>>('GET','/api/admin/jobs/counts?'+q),
    o.adm<{machines:{id:string;name:string;state:string}[]}>('GET', '/api/admin/machines')]);
  let view=box.dataset.view as RunView|undefined;
  if(!view||!runViews.some(([v])=>v===view))view=firstView(counts.ok?counts.j:{});
  q.set('view',view);
  const r = await o.adm<AdminJob[]>('GET', '/api/admin/jobs?'+q);
  const places = placeOptions(reg.ok?reg.j.machines||[]:[]);
  if (!box.isConnected||box.dataset.kind!==kind||(box.dataset.machine||'')!==machine||(box.dataset.view&&box.dataset.view!==view)) return;
  box.dataset.view=view;
  const now=Date.now();
  const rows = r.ok ? r.j.map(j => {
    const facts=jobFacts(j,now);
    const at=j.state==='done'||j.state==='failed'?`${o.ago(Math.max(0, Math.floor((now - (j.updated||j.since))/1000)))} geleden`
      :'';
    return `<div class="admjob" data-job="${j.id}" data-state="${esc(j.state)}">
    <div><b${jobHelp[j.kind]?` title="${esc(jobHelp[j.kind])}"`:''}>${esc(jobLabels[j.kind] || j.kind)}</b><span class="small">${j.class&&classLabels[j.class]?`<span data-class>${esc(classLabels[j.class])}</span> · `:''}${esc(j.band)}</span></div>
    <div class="small">${at?esc(at):''}${facts.length?`<span class="small">${facts.join(' · ')}</span>`:''}</div>
    <span${j.state==='queued' && j.kind==='parts'?' data-parts-wait':''} class="admpill${j.state === 'failed' ? ' warn' : ''}">${esc(states[j.state] || j.state)}${j.state==='failed'&&j.reason&&reasonLabels[j.reason]?` · ${esc(reasonLabels[j.reason])}`:''}</span>
    <span class="admjobacts">${j.retry ? `<button type="button" class="sm" data-retry="${j.id}">${icon('redo')} Opnieuw</button>` : ''}${j.cancel ? `<button type="button" class="sm" data-cancel="${j.id}">Annuleren</button>` : ''}</span>
  </div>`;}).join('') : '';
  const kinds=Object.keys(jobLabels);
  const n=(v:RunView)=>counts.ok?counts.j[v]||0:0;
  box.innerHTML = `<div class="admrow"><h3 class="grow">${icon('list')} ${esc(o.title)}</h3><button class="sm" data-refresh>Vernieuwen</button></div>
    <div class="admrunviews" role="group" aria-label="Taken tonen">${runViews.map(([v,l])=>`<button type="button" class="sm" data-view="${v}" data-n="${n(v)}" aria-pressed="${v===view}"><b>${counts.ok?n(v):'–'}</b><span>${l}</span></button>`).join('')}</div>
    <div class="admrunfilters">
      <label class="small">Machine <select data-filter="machine"><option value="">Alle machines</option>${places.map(p=>`<option value="${esc(p.value)}">${esc(p.label)}</option>`).join('')}</select></label>
      <label class="small">Soort <select data-filter="kind"><option value="">Alle soorten</option>${kinds.map(k=>`<option value="${k}">${esc(jobLabels[k])}</option>`).join('')}</select></label>
    </div>
    <div aria-live="polite" class="admruns">${rows || `<p class="small" data-empty>${r.ok ? (kind||machine?'Geen taken met deze keuze.':emptyView[view]) : 'Laden lukte niet.'}</p>`}</div>
    ${r.ok && r.j.length === 50 ? `<p class="small">De nieuwste 50 van ${n(view)}.</p>` : ''}`;
  o.after?.(box);
  const kindSel=box.querySelector<HTMLSelectElement>('[data-filter=kind]')!, machineSel=box.querySelector<HTMLSelectElement>('[data-filter=machine]')!;
  kindSel.value=kind; machineSel.value=machine;
  kindSel.onchange=()=>void drawRuns(box,o,kindSel.value);
  machineSel.onchange=()=>{box.dataset.machine=machineSel.value;void drawRuns(box,o)};
  box.querySelectorAll<HTMLButtonElement>('[data-view]').forEach(b=>b.onclick=()=>{box.dataset.view=b.dataset.view;void drawRuns(box,o)});
  live(box,o);
  box.querySelectorAll<HTMLButtonElement>('button[data-retry],button[data-cancel],button[data-refresh]').forEach(btn => {
    btn.onclick = async () => {
      if (btn.dataset.cancel) {
        const row=btn.closest<HTMLElement>('.admjob');
        const running=row?.dataset.state==='leased';
        const ok=await modal({title:'Taak annuleren?', icon:'warn', ok:'Annuleren', cancel:'Laten doorgaan',
          note:(running?'De taak stopt meteen; wat al gemaakt is wordt niet bewaard. ':'')+'Het origineel blijft zoals het is. Je kunt de taak daarna opnieuw proberen.'});
        if (ok!=='ok' && ok!==true) return;
      }
      box.querySelectorAll<HTMLButtonElement>('button[data-retry],button[data-cancel],button[data-refresh]').forEach(b => b.disabled = true);
      if (btn.dataset.retry) {
        const res = await o.adm('POST', '/api/admin/jobs/'+btn.dataset.retry+'/retry', {});
        toast(res.ok ? 'Taak opnieuw ingepland. Je vindt hem bij Wachtend.' : 'Opnieuw starten lukte niet. Controleer of de taak nog actueel is.');
      }
      if (btn.dataset.cancel) {
        const res = await o.adm('POST', '/api/admin/jobs/'+btn.dataset.cancel+'/cancel', {});
        toast(res.ok ? 'Taak geannuleerd. Je vindt hem bij Mislukt.' : 'Annuleren lukte niet: de taak is al klaar of gestopt.');
      }
      await drawRuns(box,o);
    };
  });
}

// Counts and rows refresh every 10 s while the list is on screen, unless
// a dialog is open or something in the list has focus.
const ticking=new WeakSet<HTMLElement>();
function live(box:HTMLElement, o:RunsOptions) {
  if(ticking.has(box))return;
  ticking.add(box);
  const timer=setInterval(()=>{
    if(!box.isConnected){clearInterval(timer);ticking.delete(box);return}
    if(document.hidden||document.querySelector('dialog[open]')||box.contains(document.activeElement)&&document.activeElement!==document.body)return;
    void drawRuns(box,o);
  },10000);
}
