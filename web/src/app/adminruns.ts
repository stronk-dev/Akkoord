// The job list with filters, retry and cancel, under Beheer → Machines →
// Taken and Server → Verwerking. Where each kind runs is the machines'
// checklists (adminmachines.ts). Machine names come from one lookup
// (machineName), never runner ids.
import { esc, toast, modal, type ApiRes } from './core.ts';
import { icon } from './icons.ts';

type Adm = <T = any>(method: string, path: string, body?: unknown) => Promise<ApiRes<T>>;

export interface AdminJob { id:number; kind:string; state:string; band:string; since:number; attempt:number; retry:boolean; cancel?:boolean; runner?:string; ran_ms?:number; reason?:string }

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
  align: 'Timing schatten', 'align-vocal':'Zang uitlijnen', probe: 'Duur en formaat lezen', peaks: 'Golfvorm maken', proxy: 'Luisterkopie maken', short: 'Ingekorte versie maken',
  chapter: 'Hoofdstuk exporteren', publish: 'Takes publiceren', parts: 'Partijen maken', storage: 'Opname kopiëren en controleren', mprep: 'Foto of video verwerken', mclean: 'Locatie weghalen', mstream: 'Videokopie maken'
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
  parts: 'Splitst een opname in partijen (zang, drums, bas, rest) met het AI-model op een machine.',
  storage: 'Kopieert een opname naar de tweede opslag en controleert of de kopie klopt.',
  mclean: 'Haalt de locatie uit een video of HEIC-foto, altijd op deze server, voordat iets anders ermee gebeurt.',
  mprep: 'Draait een foto of video recht, verkleint hem en maakt een voorbeeldbeeld; de locatie is er dan al uit.',
  mstream: 'Maakt een videokopie die op elke telefoon en browser afspeelt.',
};
const reasonLabels:Record<string,string> = { decode:'bestand kon niet gelezen worden', input:'bestand kon niet gelezen worden', encode:'kopie maken mislukte', gpu:'videokaart', disk:'schijf vol', timeout:'duurde te lang', cancelled:'geannuleerd' };
const states:Record<string,string> = { failed: 'Mislukt', queued: 'Wacht', leased: 'Bezig', done: 'Klaar' };
/** A run's length in words: "4 s", "2 min", "1,5 uur". */
export function duration(ms:number) {
  const s=ms/1000;
  if(s<1)return '< 1 s';
  if(s<90)return `${Math.round(s)} s`;
  if(s<5400)return `${Math.round(s/60)} min`;
  return `${(s/3600).toLocaleString('nl-NL',{maximumFractionDigits:1})} uur`;
}
/** "± 45 s per uur opname" or "± 6 s" from the medians, '' without runs. */
export function typical(p:{p50_ms?:number;p50_hour_ms?:number}) {
  if(p.p50_hour_ms)return `± ${duration(p.p50_hour_ms)} per uur opname`;
  return p.p50_ms?`± ${duration(p.p50_ms)} per keer`:'';
}

export const runsCSS=`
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
