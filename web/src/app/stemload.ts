import { t as uiText, uiAttribute, uiTable } from './i18n.ts';
// Operational telemetry only. No recording names, card UUIDs or worker logs.
import { esc } from './core.ts';
import { icon } from './icons.ts';

interface Device {
  id: string; busy: number; free: number; encode: number; decode: number;
  reason: string; week: number[];
}
export interface StemInfo {
  stems?: StemLoad | null;
  stems_worker?: {seen?:number;stale?:boolean;paused?:boolean;model?:string;version?:string;machine?:string;name?:string};
  stems_queue?: { queued: number; running: number; done: number; failed: number };
}
interface StemLoad {
  model?:string; scratch_blocked?:boolean;
  device: string; active: boolean; progress: number; short: boolean;
  slot: number; devices: Device[] | null;
}

export const stemLoadCSS = `
#admHealthBox,#admStemList{display:grid;grid-template-columns:minmax(0,1fr);gap:12px}
#admLoad h4{margin:0;display:flex;align-items:center;gap:8px}
#admLoad dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,110px),1fr));gap:8px;margin:0}
#admLoad dl div{padding:10px 12px;border-radius:10px;background:var(--bg)}
#admLoad dd{margin:2px 0 0;font-weight:700;font-size:18px;font-variant-numeric:tabular-nums}
#admStemList details{border-top:1px solid var(--line);min-width:0}
#admStemList summary{cursor:pointer;min-height:44px;padding-block:12px 4px;line-height:1.55}
#admStemList summary .small{display:block}
#admStemList summary b{margin-right:8px}
#admStemList progress{display:block;width:100%;height:8px;accent-color:var(--acc);margin-top:8px}
.admweek{display:grid;grid-template-columns:24px repeat(24,minmax(0,1fr));gap:3px;margin:12px 0;align-items:center;font-size:12px;font-variant-numeric:tabular-nums}
.admweek span{grid-column:span 6}
.admweek i{height:13px;border-radius:2px;background:var(--line)}
.admweek .sw-quiet{background:color-mix(in srgb,var(--ink) 35%,transparent)}
.admweek .sw-busy{background:var(--accent-text)}
.admweek .sw-now{outline:2px solid var(--ink);outline-offset:1px}
.admweek .sw-empty{background:repeating-linear-gradient(45deg,transparent 0 2px,var(--line) 2px 4px)}
@container admin (max-width:500px){.admweek{column-gap:2px}#admLoad button{min-height:44px}}
`;

const reasons: Record<string,string> = uiTable(() => ({
  measuring: uiText('uiOpnames.eersteMetingLoopt'), unknown: uiText('uiOpnames.geenMeetgegevens'), video: uiText('uiOpnames.videoverwerkingBezig'),
  memory: uiText('uiOpnames.teWeinigVrijGeheugen'), busy: uiText('uiOpnames.hogeBelasting'), rising: uiText('uiOpnames.wachtOpEenRustigeMinuut'),
  short: uiText('uiOpnames.alleenKorteTaken'), disabled: uiText('uiOpnames.alleenMeten'),
}));
const days = uiTable(() => (['Ma','Di','Wo','Do','Vr','Za',uiText('uiOpnames.zo')]));
const stamp = (i:number) => days[Math.floor(i/24)]+' '+String(i%24).padStart(2,'0')+':00';
export const deviceName = (id:string) => id==='cpu' ? 'CPU' : 'GPU '+esc(id.slice(5));

function profile(d:Device, slot:number) {
  if (!d.week.some(n=>n>=0)) return `<p class="small">${uiText('uiOpnames.nogTeWeinigMetingenVoor')}</p>`;
  const labels = d.week.map((n,i)=>n<0?'':stamp(i)+' '+n+'% bezet').filter(Boolean).join(', ');
  const cells = d.week.map((n,i)=>{
    const tip = stamp(i)+(n<0?` ${uiText('uiOpnames.geenMetingen')}`:' · '+n+'% bezet');
    return (i%24===0?'<b>'+days[i/24]+'</b>':'')+
      `<i title="${tip}" class="${n<0?'sw-empty':n<40?'sw-quiet':'sw-busy'}${i===slot?' sw-now':''}"></i>`;
  }).join('');
  return `<div class="admweek" role="img" aria-label="${uiAttribute('uiOpnames.weekprofielInServertijd')} ${labels}">
    <b></b><span>00</span><span>06</span><span>12</span><span>18</span>${cells}</div>
    <p class="small">${uiText('uiOpnames.grijsIsRustigOranjeIs')}</p>`;
}

function row(d:Device, s:StemLoad, open:boolean) {
  const running = s.active && d.id===s.device;
  const why = running ? s.model==='checking'?'Modelcontrole':uiText('music.create') : reasons[d.reason] || uiText('landing.pinAvail');
  const stats = d.reason==='unknown' ? '' : d.busy+'% belast · '+(d.free/1024).toLocaleString('nl-NL',{maximumFractionDigits:1})+
    ' GiB vrij'+(d.id==='cpu'?'':` · video in ${d.decode}${uiText('uiOpnames.uit')} ${d.encode}%`);
  let next = '';
  if (d.reason && d.reason!=='disabled' && !running) {
    for(let i=1;i<168;i++) {
      const hour = (s.slot+i)%168, n=d.week[hour];
      if(n>=0 && n<40){ next='Meestal rustig vanaf '+stamp(hour).toLowerCase()+'.'; break }
    }
  }
  return `<details data-card="${esc(d.id)}" ${open?'open':''}>
    <summary><b>${deviceName(d.id)}</b>${why}${stats?`<span class="small">${stats}</span>`:''}</summary>
    ${next?`<p class="small">${next}</p>`:''}${profile(d,s.slot)}</details>`;
}

export function drawStemLoad(el: HTMLElement, s: StemInfo, reload:()=>Promise<StemInfo | null>) {
  el.innerHTML = `<div class="admrow"><h4 class="grow">${icon('wave')} ${uiText('uiOpnames.partijenWachtrijEnApparaten')}</h4><button class="sm">${uiText('uiLiedjes.vernieuwen')}</button></div><div id="admStemList"></div>`;
  const list=el.querySelector<HTMLElement>('#admStemList')!;
  const open=new Set<string>();
  function paint({stems: status, stems_worker:w, stems_queue: q}: StemInfo) {
    const count = (label:string, n:number) => `<div><dt class="small">${label}</dt><dd>${n.toLocaleString('nl-NL')}</dd></div>`;
    const queue = q ? `<dl>${count(uiText('uiAgenda.wacht'),q.queued)}${count(uiText('uiOpnames.bezig'),q.running)}${count(uiText('uiOpnames.klaar'),q.done)}${count(uiText('uiLiedjes.mislukt'),q.failed)}</dl>` : '';
    for(const d of list.querySelectorAll<HTMLDetailsElement>('details[data-card]')){
      if(d.open)open.add(d.dataset.card!);
      else open.delete(d.dataset.card!);
    }
    if (!status) {
      const why=w?.paused?uiText('uiOpnames.machineGepauzeerd'):w?.stale?uiText('uiOpnames.laatsteContactVerlopen'):w?.model==='missing'?uiText('uiOpnames.modelOntbreekt'):w?.model==='failed'?uiText('uiOpnames.modelcontroleMislukt'):uiText('uiOpnames.geenVerbindingMetDeMachine');
      list.innerHTML = queue+`<p role="status">${why}${uiText('uiOpnames.takenBlijvenInDeWachtrij')}</p>`;
      return;
    }
    const {device,active,short,progress} = status;
    const label = status.model==='checking'?uiText('uiOpnames.modelcontroleBezig'):status.scratch_blocked?uiText('uiOpnames.controleerDeWerkruimte'):active ? `${uiText('uiOpnames.partijenMakenOp')} ${deviceName(device)} · ${Math.round(progress*100)}%` :
      !device ? uiText('uiOpnames.wachtOpVrijeCapaciteit') : short ? `${deviceName(device)} ${uiText('uiOpnames.isVrijVoorOpnamesTot')}` : `${deviceName(device)} ${uiText('uiOpnames.staatKlaarVoorDeVolgende')}`;
    list.innerHTML = `${queue}<div role="status">${label}${active&&status.model!=='checking'?`<progress value="${progress}" aria-label="${uiAttribute('uiOpnames.voortgang')}"></progress>`:''}</div>
      <p class="small">${uiText('uiOpnames.openEenApparaatVoorHet')}</p>
      ${(status.devices || []).map(d=>row(d,status,open.has(d.id))).join('')}`;
  }
  paint(s);
  const button = el.querySelector('button')!;
  button.onclick = async () => {
    button.disabled = true;
    try {
      const next = await reload();
      if (next) paint(next);
      else list.innerHTML = `<p role="status">${uiText('uiOpnames.vernieuwenLukteNiet')}</p>`;
    } finally { button.disabled = false }
  };
}
