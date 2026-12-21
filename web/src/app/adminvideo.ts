import { t as uiText, uiTable } from './i18n.ts';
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
  if(policy==='local')return uiText('uiBeheer.dezeServer');
  if(policy==='follow')return uiText('uiBeheer.zoalsOpnames');
  if(!policy)return 'Zoals de server';
  const remote=policy.startsWith('frameworks')?'FrameWorks':policy.includes('worker')?v.machine||'Opslagmachine':'S3';
  return policy.includes('+')?remote+` ${uiText('uiBeheer.enDezeServer')}`:remote;
}

function totals(v:VideoReport,x:Size){
  return `${bytes(x.local)} ${uiText('uiLiedjes.opDezeServer')}${x.frameworks_bytes?` · ${bytes(x.frameworks_bytes)} op FrameWorks`:''}${x.remote||v.target?` · ${bytes(x.remote)} op ${targetName(v)}`:''}${x.kept?` · ${x.kept} ${uiText('uiBeheer.metLocatiegegevensBlijvenHier')}`:''}`;
}

export function videoRow(v:VideoReport, warning=''){
  const r=v.default;
  const rule=r.policy==='follow'?v.recordings:r.policy, where=rule==='local'?uiText('uiBeheer.dezeServer'):targetName(v)+(rule.includes('+')?` ${uiText('uiBeheer.enDezeServer')}`:'');
  return `<div class="admduty admrec" data-row="class:video">
    <strong>${uiText('uiBeheer.videoS')}</strong>${warning}
    <p class="small">${esc(label(v,r.policy))}${r.policy==='follow'?` (${esc(where)})`:''} · Via ${r.delivery?'FrameWorks':'Akkoord'} · ${r.small&&v.encoder?'met zuinige kopie':uiText('uiBeheer.zonderZuinigeKopie')}</p>
    <p class="small">${esc(totals(v,v))}</p>
    <div class="admacts"><button type="button" class="sm" data-video-settings>${uiText('uiBeheer.videoSInstellen')}</button>
    <button type="button" class="sm" data-video-bands>${uiText('uiBeheer.perBandAnders')}${v.exceptions?` (${v.exceptions})`:''}</button></div></div>`;
}

const errors:Record<string,string>=uiTable(() => ({
  frameworks:uiText('uiBeheer.zetDeGeverifieerdeVerbindingAan'),
  storage:uiText('uiBeheer.kiesEerstEenOpslagmachineBij'),
  receipt:uiText('uiBeheer.nietAlleKopieenZijnGeverifieerd'),
  offline:uiText('uiBeheer.deOpslagmachineIsNietBereikbaar'),
  inventory:uiText('uiBeheer.wachtTotDeControleVan2'),
  media_space:uiText('uiBeheer.opDezeServerIsOnvoldoende'),
  remote_space:'Op de opslagmachine is onvoldoende vrije ruimte.',
  stale:uiText('uiBeheer.deInstellingenOfBestandenZijn'),
}));

function fwRisk(days:number){
  return uiText('uiBeheer.ditWordtDeEnigeOpslagplek')+
    (days?` FrameWorks verwijdert elke video na ${days} ${uiText('uiBeheer.dagenAkkoordHaaltHemNiet')}`:'');
}

export async function chooseVideo(adm:Admin,perBand:boolean,redraw:()=>Promise<void>,restore=false){
  const res=await adm<VideoReport>('GET',url);
  if(!res.ok){toast(uiText('uiBeheer.videoInstellingenLadenLuktNiet'));return}
  const v=res.j,bands=(v.bands||[]).filter(b=>!restore||!perBand||b.override&&(b.policy.startsWith('frameworks')||b.delivery));
  if(perBand&&!bands.length){toast(uiText('uiBeheer.erZijnNogGeenBands'));return}
  const d=document.createElement('dialog');
  d.className='dlg';d.id='admVideo';
  d.innerHTML=`<form><h2>${restore?'Video’s terughalen':perBand?'Video’s per band':'Video’s instellen'}</h2>
    ${perBand?`<label class="dlgf"><span>${uiText('rail.band')}</span><select name="band">${bands.map(b=>`<option value="${b.band}">${esc(b.name)}${b.override?' · eigen keuze':''}</option>`).join('')}</select></label>
    <label data-choice><input type="checkbox" name="inherit">${uiText('uiBeheer.zoalsDeServer')}</label>`:''}
    <p class="small" data-location></p>
    <div data-rules>
      <label class="dlgf"><span>${restore?uiText('uiBeheer.terughalenNaar2'):uiText('tabsheet.where')}</span><select name="policy"></select></label>
      <p class="small" data-risk></p><p class="small" data-cost></p>
      <label data-choice><input type="checkbox" name="copy">${uiText('uiBeheer.ookEenOrigineelOpDeze')}</label>
      <label class="dlgf"><span>${uiText('uiBeheer.afspelenVoorLeden')}</span><select name="delivery"><option value="local">${uiText('uiBeheer.viaAkkoord')}</option>
      <option value="frameworks"${v.fw_ready?'':' disabled'}>${uiText('uiBeheer.viaFrameWorks')}</option></select></label>
      <p class="small" data-delivery></p>
      <label data-choice><input type="checkbox" name="small">${uiText('uiBeheer.zuinigeKopie480p')}</label>
      ${v.encoder?'':`<p class="small">${uiText('uiBeheer.zodraErEenVideoOmzetter')}</p>`}
      <label class="dlgf"><span>${uiText('uiBeheer.kopieenOpDezeServer')}</span><select name="cache">
        <option value="keep">${uiText('uiLiedjes.houden')}</option><option value="temporary">${uiText('uiBeheer.alleenZolangNodig')}</option></select></label>
      <p class="small">${uiText('uiBeheer.bijTijdelijkBewarenMaaktAkkoord')}</p>
    </div>
    <p role="alert" hidden></p>
    <div class="dlga"><button type="button" data-cancel>${uiText('firstsub.cancel')}</button><button type="submit" class="pri">${uiText('uiBeheer.wijzigingBekijken')}</button></div>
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
      `Met afspeelversies kost opslag ongeveer 1,5 tot 2 keer de videoruimte${storage?` (tot circa ${bytes(storage*2)})`:''}.${v.fw_days===30?` ${uiText('uiBeheer.controleerDeLimietVanJe')}`:''}`:'';
    form.querySelector('[data-delivery]')!.textContent=field('delivery').value==='frameworks'?
      (fw?uiText('uiBeheer.frameworksGebruiktHetBeveiligdeOrigineel'):uiText('uiBeheer.bijDelenStuurtAkkoordEen')):uiText('uiBeheer.akkoordSpeeltDeLokaleAfspeelkopie');
    form.querySelector('[data-risk]')!.textContent=fw?(field('copy').checked?
      (uiText('uiBeheer.alleenGedeeldeVideoSKrijgen')+(v.fw_days?` ${uiText('uiBeheer.datVervaltNa')} ${v.fw_days} dagen.`:'')):fwRisk(v.fw_days)):p==='follow'?uiText('uiBeheer.volgtDeOpslagkeuzeVanOpnames'):
      p==='local'?uiText('uiBeheer.hetOrigineelStaatAlleenOp'):field('copy').checked?uiText('uiBeheer.bijUitvalBlijftDeAndere'):
      uiText('uiBeheer.alsDeOpslagUitvaltIs');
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
    const fail=(reason?:string)=>{err.textContent=errors[reason||'stale']||uiText('uiBeheer.opslaanLuktNiet');err.hidden=false};
    save.disabled=true;
    try{
      const review=await adm<Preview>('PUT',url,{...body,preview:true});
      if(!review.ok){fail(review.j?.reason);return}
      const p=review.j.move;
      const note=`${esc(band()?.name||uiText('uiBeheer.standaardVoorAlleBands'))} · ${esc(label(v,policy))}<br>
        ${bytes(p.to_local)} ${uiText('uiBeheer.naarDezeServer2')} ${bytes(p.to_remote)} ${uiText('uiBeheer.naarExterneOpslag')}<br>
        ${bytes(p.verify)} controleren. Daarna pas ${bytes(p.retire_local+p.retire_remote)} ${uiText('uiBeheer.aanOudeOriginelenOpruimen')}
        ${review.j.sole_fw?`<br><b>${esc(fwRisk(review.j.fw_days))}</b>`:''}${review.j.backup?`<br><b>${uiText('uiBeheer.zorgVoorEenBackUp')}</b>`:''}`;
      const ok=await modal({title:uiText('uiBeheer.videoInstellingenOpslaan'),note,ok:review.j.backup?uiText('uiBeheer.ikHebEenBackUp'):uiText('firstday.save')});
      if(!ok||!d.open)return;
      const result=await adm<{reason?:string}>('PUT',url,{...body,plan:review.j.plan,backup:review.j.backup});
      if(!result.ok){fail(result.j?.reason);return}
      d.close();
      toast(uiText('uiBeheer.videoInstellingenBewaard'));
      await redraw();
    }finally{save.disabled=false}
  };
}

export function bindVideo(root:HTMLElement,adm:Admin,redraw:()=>Promise<void>){
  for(const b of root.querySelectorAll<HTMLButtonElement>('[data-video-settings],[data-video-bands]')){
    b.onclick=()=>void chooseVideo(adm,b.hasAttribute('data-video-bands'),redraw);
  }
}
