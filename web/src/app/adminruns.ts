// Beheer → Machines → "Wat draait waar": where each kind of job may run,
// where it runs now, how long a run takes, and the job list with filters,
// retry and cancel. Machine names come from one lookup (machineName) so a
// machine registry can replace it without touching these views. The same
// job list is mounted under Server → Verwerking.
import { esc, toast, modal, type ApiRes } from './core.ts';
import { icon } from './icons.ts';
import type { Placement as BasePlacement, JobPlacement as BaseJobPlacement } from './adminworkers.ts';

type Adm = <T = any>(method: string, path: string, body?: unknown) => Promise<ApiRes<T>>;

/** A kind's placement with where it runs now and its median run. */
export interface Placement extends BasePlacement { running?:string[]; machines?:string[]; p50_ms?:number; p50_hour_ms?:number }
export interface JobPlacement extends Omit<BaseJobPlacement,'kinds'> { kinds:Placement[]; paused?:string[] }
export interface AdminJob { id:number; kind:string; state:string; band:string; since:number; attempt:number; retry:boolean; cancel?:boolean; runner?:string; ran_ms?:number; reason?:string }

// Runner ids the queue records for this server, and for a processing
// worker from before the machine link. The job list shows a linked machine's
// runs as "machine:<name>" (its lanes "<id>" and "<id>:parts").
const runnerNames:Record<string,string> = { local:'Deze server', storage:'Deze server', 'fake-parts':'Deze server', worker:'Bewerkingsmachine', stems:'Bewerkingsmachine' };
/** The Dutch name of the machine behind a runner id ('' when none ran it). */
export function machineName(runner?:string) {
  if(!runner)return '';
  if(runner.startsWith('machine:'))return runner.slice(8); // a linked machine, by its name
  return runnerNames[runner]||runner;
}
/** The Plaats filter: this server, then each linked machine by its id
 *  (the server expands it to the machine's lanes, ?place=). */
export function placeOptions(ms:{id:string;name:string;state:string}[]) {
  const live=ms.filter(m=>m.state!=='revoked'), gone=ms.filter(m=>m.state==='revoked');
  return [{value:'app',label:'Deze server'},...live.map(m=>({value:m.id,label:m.name})),...gone.map(m=>({value:m.id,label:m.name+' (ingetrokken)'}))];
}

export const jobLabels:Record<string,string> = {
  align: 'Timing schatten', 'align-vocal':'Zang uitlijnen', probe: 'Duur en formaat lezen', peaks: 'Golfvorm maken', proxy: 'Luisterkopie maken', short: 'Ingekorte versie maken',
  chapter: 'Hoofdstuk exporteren', publish: 'Takes publiceren', parts: 'Partijen maken', storage: 'Opname kopiëren en controleren', mprep: 'Foto of video verwerken', mstream: 'Videokopie maken'
};
// One line per kind: what it makes and why a member would notice it.
export const jobHelp:Record<string,string> = {
  probe: 'Leest na een upload de precieze duur en het formaat van het bestand.',
  peaks: 'Maakt de golfvorm die je boven een opname ziet en waarmee je zoekt.',
  proxy: 'Maakt een lichte, gelijkmatig luide kopie om te beluisteren; het origineel blijft bewaard.',
  short: 'Maakt een ingekorte versie zonder de stiltes en het gepraat tussen nummers.',
  chapter: 'Zet één hoofdstuk (een nummer uit een sessie) om naar een los bestand om te downloaden.',
  publish: 'Maakt van gekozen hoofdstukken losse takes die de band kan beluisteren.',
  align: 'Schat waar de secties en regels van het liedje in de opname vallen, als voorstel voor Uitlijnen.',
  'align-vocal': 'Gebruikt de zangpartij om de regels van het liedje preciezer op de opname te leggen.',
  parts: 'Splitst een opname in partijen (zang, drums, bas, rest) met het AI-model op de bewerkingsmachine.',
  storage: 'Kopieert een opname naar de tweede opslag en controleert of de kopie klopt.',
  mprep: 'Draait een foto of video recht, verkleint hem en haalt locatiegegevens weg.',
  mstream: 'Maakt een videokopie die op elke telefoon en browser afspeelt.',
};
// Why a kind cannot move to the processing machine (yet).
const stayReason:Record<string,string> = {
  probe: 'Draait waar het bestand binnenkomt: leest alleen het begin van het bestand.',
  align: 'Blijft voorlopig op deze server.',
  'align-vocal': 'Blijft voorlopig op deze server.',
  mprep: 'Blijft op deze server: foto’s en video’s met locatiegegevens gaan niet naar een andere machine.',
  mstream: 'Kan later naar een machine met videokaart.',
};
const reasonLabels:Record<string,string> = { decode:'bestand kon niet gelezen worden', input:'bestand kon niet gelezen worden', encode:'kopie maken mislukte', gpu:'videokaart', disk:'schijf vol', timeout:'duurde te lang', cancelled:'geannuleerd' };
const modeLabels:Record<Placement['mode'],string> = { app:'Deze server', auto:'Machine, anders deze server', worker:'Alleen op een machine' };
const states:Record<string,string> = { failed: 'Mislukt', queued: 'Wacht', leased: 'Bezig', done: 'Klaar' };
const fallbacks=[30,60,120,300,600,1800];
const secs=(n:number)=>n<60?`${n} s`:`${Math.round(n/60)} min`;
/** A run's length in words: "4 s", "2 min", "1,5 uur". */
export function duration(ms:number) {
  const s=ms/1000;
  if(s<1)return '< 1 s';
  if(s<90)return `${Math.round(s)} s`;
  if(s<5400)return `${Math.round(s/60)} min`;
  return `${(s/3600).toLocaleString('nl-NL',{maximumFractionDigits:1})} uur`;
}
/** "± 45 s per uur opname" or "± 6 s" from the medians, '' without runs. */
export function typical(p:Pick<Placement,'p50_ms'|'p50_hour_ms'>) {
  if(p.p50_hour_ms)return `± ${duration(p.p50_hour_ms)} per uur opname`;
  return p.p50_ms?`± ${duration(p.p50_ms)} per keer`:'';
}

export const runsCSS=`
.admplacement{margin-block:12px}
.admplace{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.4fr) minmax(0,1fr) minmax(0,1fr);gap:8px 16px;align-items:center;padding:8px 0;border-top:1px solid var(--line)}
.admplace select{min-height:40px;max-width:100%}
.admplacename,.admstay,.admplacecount{display:flex;flex-direction:column;gap:2px;min-width:0}
.admfb{display:block;min-width:0}
@container admin (max-width:740px){
 .admplace{grid-template-columns:minmax(0,1fr)}
 .admplace select{min-height:44px;width:100%}
 .admfb:has(>[hidden]){display:none}
}
.admruns{display:grid;gap:12px}
.admrunfilters{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center}
.admrunfilters select{min-height:40px;max-width:100%}
.admrunfilters label:has(input){display:inline-flex;align-items:center;gap:6px;min-height:40px}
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
`;

// Where each kind may run: one select per kind, saved on change with its
// revision, with the median run and where it runs now.
export async function drawPlacement(box:HTMLElement, adm:Adm, loaded:(j:JobPlacement|null)=>void) {
  const r = await adm<JobPlacement>('GET', '/api/admin/job-placement');
  loaded(r.ok?r.j:null);
  if (!box.isConnected) return;
  if (!r.ok) { box.innerHTML='<p class="small">Plaatsing laden lukte niet.</p>'; return }
  const {kinds, worker, supported} = r.j, names = r.j.names||{}, paused = new Set(r.j.paused||[]);
  const can = worker.map(k=>jobLabels[k]||k);
  // A linked machine's duty and its runs carry its id ("<id>" or "<id>:parts").
  const on = (p:Placement)=>(p.machines||[]).map(id=>(names[id]||id)+(paused.has(id)?' (gepauzeerd)':''));
  const pausedNames = [...paused].map(id=>names[id]||id);
  const now = (p:Placement)=>{
    const where=[...new Set((p.running||[]).map(id=>names[id.split(':')[0]]||machineName(id)))];
    return where.length?`Nu op ${where.join(' en ')}`:'';
  };
  box.innerHTML = `<p class="small" data-worker-kinds>${can.length?`Machines kunnen nu: ${esc(can.join(' · '))}.`:'Geen machine die bewerkingen aanbiedt. Alles draait op deze server.'}</p>
    ${pausedNames.length?`<p class="small admworkerhint" data-paused>${icon('pause')} Gepauzeerd: ${esc(pausedNames.join(', '))}. Krijgt geen nieuw werk; deze server neemt het over na de terugvaltijd.</p>`:''}
    ${kinds.map(p=>`<div class="admplace" data-kind="${esc(p.kind)}">
      <span class="admplacename"><b>${esc(jobLabels[p.kind]||p.kind)}</b>${jobHelp[p.kind]?`<span class="small" data-help>${esc(jobHelp[p.kind])}</span>`:''}${on(p).length?`<span class="small" data-on>Taak van ${esc(on(p).join(', '))}</span>`:''}</span>
      ${p.kind==='parts'?`<span class="admstay" data-stay><b>Alleen op machines</b><span class="small">${on(p).length?'Met de modellen op de machine.':'Geef een machine de taak Partijen bij Gekoppelde machines.'}</span></span><span></span>`
      :supported.includes(p.kind)?`<select aria-label="Plaats voor ${esc(jobLabels[p.kind]||p.kind)}" data-mode>${(Object.keys(modeLabels) as Placement['mode'][]).map(m=>`<option value="${m}"${m===p.mode?' selected':''}>${esc(modeLabels[m])}</option>`).join('')}</select>
      <span class="admfb"><select aria-label="Terugvallen na" data-fallback${p.mode==='auto'?'':' hidden'}>${[...new Set([...fallbacks,p.fallback_s])].sort((a,b)=>a-b).map(n=>`<option value="${n}"${n===p.fallback_s?' selected':''}>Terugvallen na ${secs(n)}</option>`).join('')}</select></span>`
      :`<span class="admstay" data-stay><b>Deze server</b><span class="small">${esc(stayReason[p.kind]||'Kan niet naar een machine.')}</span></span><span></span>`}
      <span class="admplacecount small"><span>${p.queued} wacht · ${p.leased} bezig · ${p.failed} mislukt</span>
        ${typical(p)?`<span data-typical title="Mediaan van de laatste geslaagde keren">${esc(typical(p))}</span>`:''}
        ${now(p)?`<span data-now>${esc(now(p))}</span>`:''}</span>
    </div>`).join('')}
    <p class="small">Wijzigen raakt lopende taken niet. Welke machine wat doet, kies je bij Gekoppelde machines; een taak geven zet de plek op Automatisch.</p>`;
  for (const row of box.querySelectorAll<HTMLElement>('.admplace')) {
    if (row.querySelector('[data-stay]')) continue;
    const p = kinds.find(k=>k.kind===row.dataset.kind)!;
    const mode = row.querySelector<HTMLSelectElement>('[data-mode]')!, fb = row.querySelector<HTMLSelectElement>('[data-fallback]')!;
    const save = async () => {
      const body = {mode:mode.value, fallback_s:Number(fb.value), rev:p.rev};
      let res = await adm<any>('PUT', '/api/admin/job-placement/'+encodeURIComponent(p.kind), body);
      if (res.status===409 && res.j?.confirm) {
        const ok = await modal({title:'Alleen op een machine?', icon:'warn', note:'Deze taken wachten tot een machine ze kan doen. Musici zien dat het wacht.', ok:'Toch instellen'});
        if (ok!=='ok' && ok!==true) { void drawPlacement(box, adm, loaded); return }
        res = await adm<any>('PUT', '/api/admin/job-placement/'+encodeURIComponent(p.kind), {...body, confirm:true});
      }
      toast(res.ok?'Plaats opgeslagen.':res.status===409?'Iemand anders wijzigde dit. Opnieuw geladen.':'Opslaan lukte niet.');
      void drawPlacement(box, adm, loaded);
    };
    mode.onchange = save; fb.onchange = save;
  }
}

export interface RunsOptions {
  adm:Adm; ago:(s:number)=>string;
  title:string;           // the box's heading
  after?:(box:HTMLElement)=>void; // runs after every draw (queue notes)
}

// The job list: newest problems first, at most 50, filtered by kind,
// machine and failures. Rows carry no subject, only the band.
export async function drawRuns(box:HTMLElement, o:RunsOptions, kind=box.dataset.kind||'') {
  box.dataset.kind=kind;
  const machine=box.dataset.machine||'', failed=box.dataset.failed==='1';
  const q=new URLSearchParams();
  if(kind)q.set('kind',kind);
  if(machine)q.set('place',machine);
  if(failed)q.set('failed','1');
  const [r, reg] = await Promise.all([o.adm<AdminJob[]>('GET', '/api/admin/jobs'+(q.toString()?'?'+q:'')),
    o.adm<{machines:{id:string;name:string;state:string}[]}>('GET', '/api/admin/machines')]);
  const places = placeOptions(reg.ok?reg.j.machines||[]:[]);
  if (!box.isConnected||box.dataset.kind!==kind||(box.dataset.machine||'')!==machine||(box.dataset.failed==='1')!==failed) return;
  const rows = r.ok ? r.j.map(j => {
    const where=machineName(j.runner);
    const facts=[j.attempt?`Poging ${j.attempt}`:'', where?`<span data-runner>${esc(where)}</span>`:'', j.state==='done'&&j.ran_ms?`<span data-ran>duurde ${esc(duration(j.ran_ms))}</span>`:''].filter(Boolean);
    return `<div class="admjob" data-job="${j.id}" data-state="${esc(j.state)}">
    <div><b${jobHelp[j.kind]?` title="${esc(jobHelp[j.kind])}"`:''}>${esc(jobLabels[j.kind] || j.kind)}</b><span class="small">${esc(j.band)}</span></div>
    <div class="small">${o.ago(Math.max(0, Math.floor((Date.now() - j.since)/1000)))} geleden${facts.length?`<span class="small">${facts.join(' · ')}</span>`:''}</div>
    <span${j.state==='queued' && j.kind==='parts'?' data-parts-wait':''} class="admpill${j.state === 'failed' ? ' warn' : ''}">${esc(states[j.state] || j.state)}${j.state==='failed'&&j.reason&&reasonLabels[j.reason]?` · ${esc(reasonLabels[j.reason])}`:''}</span>
    <span class="admjobacts">${j.retry ? `<button type="button" class="sm" data-retry="${j.id}">Opnieuw proberen</button>` : ''}${j.cancel ? `<button type="button" class="sm" data-cancel="${j.id}">Annuleren</button>` : ''}</span>
  </div>`;}).join('') : '';
  const kinds=Object.keys(jobLabels);
  box.innerHTML = `<div class="admrow"><h3 class="grow">${icon('list')} ${esc(o.title)}</h3><button class="sm" data-refresh>Vernieuwen</button></div>
    <div class="admrunfilters">
      <select aria-label="Taken tonen" data-filter="kind"><option value="">Alle taken</option>${kinds.map(k=>`<option value="${k}">${esc(jobLabels[k])}</option>`).join('')}</select>
      <select aria-label="Plaats" data-filter="machine"><option value="">Alle plaatsen</option>${places.map(p=>`<option value="${esc(p.value)}">${esc(p.label)}</option>`).join('')}</select>
      <label class="small"><input type="checkbox" data-filter="failed"${failed?' checked':''}> Alleen mislukt</label>
    </div>
    <div aria-live="polite" class="admruns">${rows || `<p class="small">${r.ok ? (kind||machine||failed?'Geen taken met deze keuze.':'Nog geen taken.') : 'Laden lukte niet.'}</p>`}</div>
    ${r.ok && r.j.length === 50 ? '<p class="small">Maximaal 50 taken. Mislukte taken staan bovenaan.</p>' : ''}`;
  o.after?.(box);
  const [kindSel, machineSel] = box.querySelectorAll<HTMLSelectElement>('select');
  kindSel.value=kind; machineSel.value=machine;
  kindSel.onchange=()=>void drawRuns(box,o,kindSel.value);
  machineSel.onchange=()=>{box.dataset.machine=machineSel.value;void drawRuns(box,o)};
  box.querySelector<HTMLInputElement>('[data-filter=failed]')!.onchange=e=>{box.dataset.failed=(e.target as HTMLInputElement).checked?'1':'';void drawRuns(box,o)};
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
        toast(res.ok ? 'Taak opnieuw ingepland.' : 'Opnieuw starten lukte niet. Controleer of de taak nog actueel is.');
      }
      if (btn.dataset.cancel) {
        const res = await o.adm('POST', '/api/admin/jobs/'+btn.dataset.cancel+'/cancel', {});
        toast(res.ok ? 'Taak geannuleerd.' : 'Annuleren lukte niet: de taak is al klaar of gestopt.');
      }
      await drawRuns(box,o);
    };
  });
}
