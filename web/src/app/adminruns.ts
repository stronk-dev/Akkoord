import { t as uiText, uiAttribute, uiTable } from './i18n.ts';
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
const runnerNames:Record<string,string> = uiTable(() => ({ app:uiText('uiBeheer.dezeServer'), local:uiText('uiBeheer.dezeServer'), storage:uiText('uiBeheer.dezeServer'), 'fake-parts':uiText('uiBeheer.dezeServer'), worker:uiText('uiBeheer.eenMachine'), stems:uiText('uiBeheer.eenMachine') }));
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
  return [{value:'app',label:uiText('uiBeheer.dezeServer')},...live.map(m=>({value:m.id,label:m.name})),...gone.map(m=>({value:m.id,label:m.name+' (ingetrokken)'}))];
}

export const jobLabels:Record<string,string> = uiTable(() => ({
  align: uiText('uiBeheer.timingSchatten'), 'align-vocal':uiText('uiBeheer.zangUitlijnen'), probe: uiText('uiBeheer.duurEnFormaatLezen'), peaks: uiText('uiBeheer.golfvormMaken'), rlow: uiText('uiBeheer.zuinigeLuisterkopieMaken'), proxy: uiText('uiBeheer.luisterkopieMaken'), short: uiText('uiBeheer.ingekorteVersieMaken'),
  chapter: uiText('uiBeheer.hoofdstukExporteren'), publish: uiText('uiBeheer.takesPubliceren'), parts: uiText('uiBeheer.sporenMaken'), storage: uiText('uiBeheer.opnameKopierenEnControleren'), mprep: uiText('uiBeheer.fotoOfVideoVerwerken'), mclean: uiText('uiBeheer.locatieWeghalen'), mstream: uiText('uiBeheer.videokopieMaken')
}));
// One line per kind: what it makes and why a member would notice it.
export const jobHelp:Record<string,string> = uiTable(() => ({
  probe: uiText('uiBeheer.leestNaEenUploadDe'),
  peaks: uiText('uiBeheer.maaktDeGolfvormDieJe'),
  rlow: uiText('uiBeheer.maaktEenKleinereLuisterkopieIn'), proxy: uiText('uiBeheer.maaktEenLichteGelijkmatigLuide'),
  short: uiText('uiBeheer.maaktEenIngekorteVersieZonder'),
  chapter: uiText('uiBeheer.zetEenHoofdstukEenNummer'),
  publish: uiText('uiBeheer.maaktVanGekozenHoofdstukkenLosse'),
  align: uiText('uiBeheer.schatWaarDeSectiesEn'),
  'align-vocal': uiText('uiBeheer.gebruiktDeZangpartijOmDe'),
  parts: uiText('uiBeheer.splitstEenOpnameInSporen'),
  storage: uiText('uiBeheer.kopieertEenOpnameNaarDe'),
  mclean: uiText('uiBeheer.haaltDeLocatieUitEen'),
  mprep: uiText('uiBeheer.draaitEenFotoOfVideo'),
  mstream: uiText('uiBeheer.maaktEenVideokopieDieOp'),
}));
const reasonLabels:Record<string,string> = uiTable(() => ({ decode:uiText('uiBeheer.bestandKonNietGelezenWorden'), input:uiText('uiBeheer.bestandKonNietGelezenWorden'), encode:uiText('uiBeheer.kopieMakenMislukte'), gpu:'videokaart', disk:'schijf vol', timeout:'duurde te lang', cancelled:'geannuleerd' }));
const states:Record<string,string> = uiTable(() => ({ failed: uiText('uiLiedjes.mislukt'), queued: uiText('uiBeheer.wacht2'), leased: uiText('uiBeheer.bezig2'), done: uiText('uiBeheer.klaar') }));
/** "± 45 s per uur opname" or "± 6 s" from the medians, '' without runs. */
export function typical(p:{p50_ms?:number;p50_hour_ms?:number}) {
  if(p.p50_hour_ms)return `± ${duration(p.p50_hour_ms)} ${uiText('uiBeheer.perUurOpname')}`;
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

const emptyView:Record<RunView,string> = uiTable(() => ({ running:uiText('uiBeheer.erLooptNuNiets'), queued:uiText('uiBeheer.erWachtNiets'), failed:uiText('uiBeheer.nietsMislukt'), today:uiText('uiBeheer.vandaagIsNogNietsKlaar') }));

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
    <span class="admjobacts">${j.retry ? `<button type="button" class="sm" data-retry="${j.id}">${icon('redo')} ${uiText('uiBeheer.opnieuw')}</button>` : ''}${j.cancel ? `<button type="button" class="sm" data-cancel="${j.id}">${uiText('firstsub.cancel')}</button>` : ''}</span>
  </div>`;}).join('') : '';
  const kinds=Object.keys(jobLabels);
  const n=(v:RunView)=>counts.ok?counts.j[v]||0:0;
  box.innerHTML = `<div class="admrow"><h3 class="grow">${icon('list')} ${esc(o.title)}</h3><button class="sm" data-refresh>${uiText('uiLiedjes.vernieuwen')}</button></div>
    <div class="admrunviews" role="group" aria-label="${uiAttribute('uiBeheer.takenTonen')}">${runViews.map(([v,l])=>`<button type="button" class="sm" data-view="${v}" data-n="${n(v)}" aria-pressed="${v===view}"><b>${counts.ok?n(v):'–'}</b><span>${l}</span></button>`).join('')}</div>
    <div class="admrunfilters">
      <label class="small">${uiText('uiBeheer.machine')} <select data-filter="machine"><option value="">${uiText('uiBeheer.alleMachines')}</option>${places.map(p=>`<option value="${esc(p.value)}">${esc(p.label)}</option>`).join('')}</select></label>
      <label class="small">${uiText('firstday.type')} <select data-filter="kind"><option value="">${uiText('uiBeheer.alleSoorten')}</option>${kinds.map(k=>`<option value="${k}">${esc(jobLabels[k])}</option>`).join('')}</select></label>
    </div>
    <div aria-live="polite" class="admruns">${rows || `<p class="small" data-empty>${r.ok ? (kind||machine?uiText('uiBeheer.geenTakenMetDezeKeuze'):emptyView[view]) : uiText('firstday.load')}</p>`}</div>
    ${r.ok && r.j.length === 50 ? `<p class="small">${uiText('uiBeheer.deNieuwste50Van')} ${n(view)}.</p>` : ''}`;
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
        const ok=await modal({title:uiText('uiBeheer.taakAnnuleren'), icon:'warn', ok:uiText('firstsub.cancel'), cancel:uiText('uiBeheer.latenDoorgaan'),
          note:(running?`${uiText('uiBeheer.deTaakStoptMeteenWat')} `:'')+uiText('uiBeheer.hetOrigineelBlijftZoalsHet')});
        if (ok!=='ok' && ok!==true) return;
      }
      box.querySelectorAll<HTMLButtonElement>('button[data-retry],button[data-cancel],button[data-refresh]').forEach(b => b.disabled = true);
      if (btn.dataset.retry) {
        const res = await o.adm('POST', '/api/admin/jobs/'+btn.dataset.retry+'/retry', {});
        toast(res.ok ? uiText('uiBeheer.taakOpnieuwIngeplandJeVindt') : uiText('uiBeheer.opnieuwStartenLukteNietControleer'));
      }
      if (btn.dataset.cancel) {
        const res = await o.adm('POST', '/api/admin/jobs/'+btn.dataset.cancel+'/cancel', {});
        toast(res.ok ? uiText('uiBeheer.taakGeannuleerdJeVindtHem') : uiText('uiBeheer.annulerenLukteNietDeTaak'));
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
