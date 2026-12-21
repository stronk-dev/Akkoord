// Beheer → Machines → Bewaren. The location applies to originals only.
// FrameWorks playback is an independent opt-in. Show capped storage before consent.
import { esc, modal, overlay, toast, type ApiRes } from './core.ts';
import { bytes } from './units.ts';

type Admin=<T=any>(method:string,path:string,body?:unknown)=>Promise<ApiRes<T>>;
interface Rule {policy:string; delivery:boolean; small:boolean; temporary:boolean}
interface Size {frameworks_bytes:number; local:number; remote:number; kept:number}
interface Band extends Rule,Size {band:number; name:string; override:boolean; recordings:string}
export interface VideoReport extends Size {
  rev:number; fw_ready:boolean; fw_days:number; target:string; machine?:string; encoder:boolean; default:Rule; bands?:Band[]; exceptions:number; recordings:string;
}
interface Preview {
  plan:string; backup:boolean; sole_fw:boolean; fw_days:number; reason?:string;
  move:{to_local:number;to_remote:number;retire_remote:number;retire_local:number;verify:number};
}

const url='/api/admin/video-placement';
export const videoCSS=`
[data-row="class:video"] .admacts{margin-top:5px}
#admVideo form{grid-template-columns:minmax(0,1fr);overflow-wrap:anywhere;gap:12px}
#admVideo button,#admVideo select{min-height:44px}
#admVideo select{min-width:0;max-width:100%;width:100%}
#admVideo .dlga{flex-wrap:wrap}
#admVideo [data-choice]{display:flex;align-items:center;gap:10px;min-height:44px}
#admVideo [data-choice] input{width:20px;height:20px;flex:none}
#admVideo [hidden]{display:none}
#admVideo p{margin:0}
#admVideo [role=alert]{color:var(--accent-text)}
`;

const targetName=(v:VideoReport)=>v.target==='s3'?'S3':v.machine||'Opslagmachine';
function label(v:VideoReport,policy:string){
  if(policy==='local')return 'Deze server';
  if(policy==='follow')return 'Zoals opnames';
  if(!policy)return 'Zoals de server';
  const remote=policy.startsWith('frameworks')?'FrameWorks':policy.includes('worker')?v.machine||'Opslagmachine':'S3';
  return policy.includes('+')?remote+' en deze server':remote;
}

function totals(v:VideoReport,x:Size){
  return `${bytes(x.local)} op deze server${x.frameworks_bytes?` · ${bytes(x.frameworks_bytes)} op FrameWorks`:''}${x.remote||v.target?` · ${bytes(x.remote)} op ${targetName(v)}`:''}${x.kept?` · ${x.kept} met locatiegegevens blijven hier`:''}`;
}

export function videoRow(v:VideoReport, warning=''){
  const r=v.default;
  const rule=r.policy==='follow'?v.recordings:r.policy, where=rule==='local'?'Deze server':targetName(v)+(rule.includes('+')?' en deze server':'');
  return `<div class="admduty admrec" data-row="class:video">
    <strong>Video’s</strong>${warning}
    <p class="small">${esc(label(v,r.policy))}${r.policy==='follow'?` (${esc(where)})`:''} · Via ${r.delivery?'FrameWorks':'Akkoord'} · ${r.small&&v.encoder?'met zuinige kopie':'zonder zuinige kopie'}</p>
    <p class="small">${esc(totals(v,v))}</p>
    <div class="admacts"><button type="button" class="sm" data-video-settings>Video’s instellen</button>
    <button type="button" class="sm" data-video-bands>Per band anders…${v.exceptions?` (${v.exceptions})`:''}</button></div></div>`;
}

const errors:Record<string,string>={
  frameworks:'Zet de geverifieerde verbinding aan bij Video en live.',
  storage:'Kies eerst een opslagmachine bij Opnames of stel S3 in.',
  receipt:'Niet alle kopieën zijn geverifieerd. Controleer de opslag.',
  offline:'De opslagmachine is niet bereikbaar of staat op pauze.',
  inventory:'Wacht tot de controle van de opslagmap klaar is.',
  media_space:'Op deze server is onvoldoende vrije ruimte voor de video’s.',
  remote_space:'Op de opslagmachine is onvoldoende vrije ruimte.',
  stale:'De instellingen of bestanden zijn gewijzigd. Open de instellingen opnieuw.',
};

function fwRisk(days:number){
  return 'Dit wordt de enige opslagplek, ook voor privévideo’s. Bij uitval kun je ze niet bekijken. Als je abonnement stopt of wijzigt, kunnen ze verloren gaan.'+
    (days?` FrameWorks verwijdert elke video na ${days} dagen. Akkoord haalt hem niet automatisch terug.`:'');
}

export async function chooseVideo(adm:Admin,perBand:boolean,redraw:()=>Promise<void>,restore=false){
  const res=await adm<VideoReport>('GET',url);
  if(!res.ok){toast('Video-instellingen laden lukt niet.');return}
  const v=res.j,bands=(v.bands||[]).filter(b=>!restore||!perBand||b.override&&(b.policy.startsWith('frameworks')||b.delivery));
  if(perBand&&!bands.length){toast('Er zijn nog geen bands.');return}
  const d=document.createElement('dialog');
  d.className='dlg';d.id='admVideo';
  d.innerHTML=`<form><h2>${restore?'Video’s terughalen':perBand?'Video’s per band':'Video’s instellen'}</h2>
    ${perBand?`<label class="dlgf"><span>Band</span><select name="band">${bands.map(b=>`<option value="${b.band}">${esc(b.name)}${b.override?' · eigen keuze':''}</option>`).join('')}</select></label>
    <label data-choice><input type="checkbox" name="inherit">Zoals de server</label>`:''}
    <p class="small" data-location></p>
    <div data-rules>
      <label class="dlgf"><span>${restore?'Terughalen naar':'Waar'}</span><select name="policy"></select></label>
      <p class="small" data-risk></p><p class="small" data-cost></p>
      <label data-choice><input type="checkbox" name="copy">Ook een origineel op deze server houden</label>
      <label class="dlgf"><span>Afspelen voor leden</span><select name="delivery"><option value="local">Via Akkoord</option>
      <option value="frameworks"${v.fw_ready?'':' disabled'}>Via FrameWorks</option></select></label>
      <p class="small" data-delivery></p>
      <label data-choice><input type="checkbox" name="small">Zuinige kopie (480p)</label>
      ${v.encoder?'':'<p class="small">Zodra er een video-omzetter beschikbaar is, kan Akkoord afspeelkopieën maken.</p>'}
      <label class="dlgf"><span>Kopieën op deze server</span><select name="cache">
        <option value="keep">Houden</option><option value="temporary">Alleen zolang nodig</option></select></label>
      <p class="small">Bij tijdelijk bewaren maakt Akkoord afspeelkopieën bij de eerste keer afspelen. Na 30 dagen zonder afspelen vervallen ze, samen met de videoposter. Het origineel blijft.</p>
    </div>
    <p role="alert" hidden></p>
    <div class="dlga"><button type="button" data-cancel>Annuleren</button><button type="submit" class="pri">Wijziging bekijken</button></div>
    </form>`;
  document.body.append(d);
  const form=d.querySelector('form')!, save=form.querySelector<HTMLButtonElement>('.pri')!,err=form.querySelector<HTMLElement>('[role=alert]')!;
  const field=(key:string)=>form.elements.namedItem(key) as HTMLInputElement;
  const band=()=>perBand?bands.find(x=>x.band===Number(field('band').value)):undefined;
  const inherited=()=>perBand&&field('inherit').checked;
  const visible=()=>{
    form.querySelector<HTMLElement>('[data-rules]')!.hidden=inherited();
    const p=field('policy').value;
    field('copy').parentElement!.hidden=p==='follow'||p==='local';
    const b=band();
    form.querySelector('[data-location]')!.textContent=(inherited()?`${label(v,v.default.policy)} · `:'')+totals(v,b||v);
    const fw=p==='frameworks';
    const storage=(b||v).local+(b||v).remote+(b||v).frameworks_bytes;
    form.querySelector('[data-cost]')!.textContent=fw?
      `Met afspeelversies kost opslag ongeveer 1,5 tot 2 keer de videoruimte${storage?` (tot circa ${bytes(storage*2)})`:''}.${v.fw_days===30?' Controleer de limiet van je abonnement.':''}`:'';
    form.querySelector('[data-delivery]')!.textContent=field('delivery').value==='frameworks'?
      (fw?'FrameWorks gebruikt het beveiligde origineel voor het afspelen.':'Bij delen stuurt Akkoord een afspeelkopie naar FrameWorks. Het origineel blijft op de gekozen plek.'):'Akkoord speelt de lokale afspeelkopie af.';
    form.querySelector('[data-risk]')!.textContent=fw?(field('copy').checked?
      ('Alleen gedeelde video’s krijgen een extra origineel bij FrameWorks.'+(v.fw_days?` Dat vervalt na ${v.fw_days} dagen.`:'')):fwRisk(v.fw_days)):p==='follow'?'Volgt de opslagkeuze van opnames, ook als die per band verschilt.':
      p==='local'?'Het origineel staat alleen op deze server.':field('copy').checked?'Bij uitval blijft de andere kopie beschikbaar.':
      'Als de opslag uitvalt, is het origineel tijdelijk niet bereikbaar.';
  };
  const load=()=>{
    const b=band(),r=b||v.default;
    if(perBand){field('inherit').checked=!b!.override;field('inherit').parentElement!.hidden=restore}
    const dest=restore?'local':r.policy.split('+')[0];
    field('delivery').value=r.delivery&&!restore?'frameworks':'local';field('delivery').disabled=restore;
    const choices=[restore?'':'follow','local',v.target,v.fw_ready&&!restore?'frameworks':''].filter(Boolean);
    if(!choices.includes(dest))choices.push(dest);
    field('policy').innerHTML=choices.map(k=>`<option value="${esc(k)}">${esc(label(v,k))}</option>`).join('');
    field('policy').value=dest;field('copy').checked=r.policy.includes('+')||dest==='follow'||dest==='local';
    field('small').checked=r.small;
    field('cache').value=r.temporary?'temporary':'keep';
    visible();
  };
  load();
  const surface=overlay({kind:'ask',root:d,busy:()=>save.disabled});
  form.onchange=e=>{if(e.target===field('band'))load();else visible();err.hidden=true};
  form.querySelector<HTMLButtonElement>('[data-cancel]')!.onclick=()=>{void surface.dismiss()};
  d.onclose=()=>d.remove();
  form.onsubmit=async e=>{
    e.preventDefault();
    if(save.disabled)return;
    const dest=field('policy').value;
    const policy=inherited()?'':dest+(field('copy').checked&&['worker','s3','frameworks'].includes(dest)?'+local':'');
    const body={rev:v.rev,band:band()?.band||0,policy,delivery:!inherited()&&field('delivery').value==='frameworks',small:field('small').checked,temporary:field('cache').value==='temporary'};
    const fail=(reason?:string)=>{err.textContent=errors[reason||'stale']||'Opslaan lukt niet.';err.hidden=false};
    save.disabled=true;
    try{
      const review=await adm<Preview>('PUT',url,{...body,preview:true});
      if(!review.ok){fail(review.j?.reason);return}
      const p=review.j.move;
      const note=`${esc(band()?.name||'Standaard voor alle bands')} · ${esc(label(v,policy))}<br>
        ${bytes(p.to_local)} naar deze server · ${bytes(p.to_remote)} naar externe opslag.<br>
        ${bytes(p.verify)} controleren. Daarna pas ${bytes(p.retire_local+p.retire_remote)} aan oude originelen opruimen.
        ${review.j.sole_fw?`<br><b>${esc(fwRisk(review.j.fw_days))}</b>`:''}${review.j.backup?'<br><b>Zorg voor een back-up van de externe opslag.</b>':''}`;
      const ok=await modal({title:'Video-instellingen opslaan?',note,ok:review.j.backup?'Ik heb een back-up':'Opslaan'});
      if(!ok||!d.open)return;
      const result=await adm<{reason?:string}>('PUT',url,{...body,plan:review.j.plan,backup:review.j.backup});
      if(!result.ok){fail(result.j?.reason);return}
      d.close();
      toast('Video-instellingen bewaard.');
      await redraw();
    }finally{save.disabled=false}
  };
}

export function bindVideo(root:HTMLElement,adm:Admin,redraw:()=>Promise<void>){
  for(const b of root.querySelectorAll<HTMLButtonElement>('[data-video-settings],[data-video-bands]')){
    b.onclick=()=>void chooseVideo(adm,b.hasAttribute('data-video-bands'),redraw);
  }
}
