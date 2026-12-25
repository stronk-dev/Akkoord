import { t as uiText } from './i18n.ts';
import {esc,toast, type ApiRes} from './core.ts';
import { bytes } from './units.ts';
import {spotifyHint} from './serversetup.ts';
import {line, moveWait, type DatasetStatus} from './catstatus.ts';
import {icon} from './icons.ts';
import {netCheck, netCheckStyle} from './netcheckview.ts';
import {path} from './adminlists.ts';
import {spotifyAdmin} from './spotifyadmin.ts';

interface Config {
  rev:number; musicbrainz:boolean; scope:'links'|'all'; choco:boolean;
  chordonomicon:boolean; cadence:'weekly'|'monthly';
}
type Dataset=DatasetStatus;
interface WorkerStatus {configured:boolean;rev:number;datasets:Dataset[];used:number;free:number;budget:number}
interface Location {
  where:'local'|'worker'|'off'; pending?:'local'|'worker'; machine?:string; offered:boolean; paired:boolean; local_bytes:number;
  probes:number; worker?:WorkerStatus; unreachable?:boolean; p50_ms?:number; p95_ms?:number;
}
interface Status { config:Config;datasets:Dataset[];location?:Location;free?:number }
interface Keys {rev:number;spotify:boolean;youtube:boolean;youtube_remaining:number;youtube_limit:number;deezer:boolean}
type Admin=<T=any>(method:string,path:string,body?:unknown)=>Promise<ApiRes<T>>;
const index='/api/admin/catalogue',providers='/api/admin/song-lookup';
const names={musicbrainz:'MusicBrainz · CC0',choco:'ChoCo · CC BY',chordonomicon:'Chordonomicon · CC BY-NC'};
const checked=(v:boolean)=>v?' checked':'';
const css=`#admCatalogue{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(345px,100%),1fr));gap:16px;align-items:start}
#admCatalogue .admcard,#admCatalogue fieldset{display:grid;gap:12px;min-width:0;overflow-wrap:anywhere}
#admCatalogue fieldset{padding:0;border:none;margin:0}
#admCatalogue label{display:flex;align-items:center;gap:8px;min-height:32px}
#admCatalogue label.catField{display:grid;grid-template-columns:minmax(0,1fr);gap:4px}
#admCatalogue input[type=password],#admCatalogue input[type=number],#admCatalogue select{width:100%;min-width:0;font-size:16px}
#admCatalogue .catData{border-top:1px solid var(--line);padding-top:8px}
#admCatalogue h3,#admCatalogue p{margin:0}
#admCatalogue button{min-height:42px}
#admCatalogue summary{cursor:pointer;padding:7px 0}
#admCatalogue [role=alert]{color:var(--accent-text)}
#admCatalogue progress{width:100%;height:10px;accent-color:var(--accent-text)}
#admCatalogue [data-ds] p{margin:2px 0 0}
#admCatalogue [data-ds]{display:grid;gap:4px}
#admCatalogue .catRow{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px}
#admCatalogue .catRow button{min-height:36px}
#admCatalogue h4{margin:4px 0 0;font-size:inherit}
#admCatalogue [hidden]{display:none!important}
#admCatalogue .ic{width:16px;height:16px;vertical-align:-3px}`+netCheckStyle;

// The datasets that build: the worker's once the index lives (or is moving)
// there, otherwise this server's. Same fields either way.
function onWorker(l?:Location){return !!l&&(l.pending==='worker'||!l.pending&&l.where==='worker')}
function shown(st:Status):Dataset[]{
  const l=st.location,w=l?.worker;
  if(!w||!onWorker(l))return st.datasets||[];
  return (st.datasets||[]).map(d=>({...d,...w.datasets.find(x=>x.id===d.id),need:d.need}));
}
// One dataset's state in words (Bezig, Onderbroken, Mislukt, Klaar), its
// bar and measured facts, Opnieuw proberen when it failed or stopped, and
// the connection test right there when the cause is the network.
function dsStatus(d:Dataset,now=Date.now()/1000){
  const l=line(d,now);
  return `<div class="catRow"><p class="small" data-ds-head ${l.state==='failed'?'role="alert"':''}>${esc(l.head)}</p>
    ${l.retry?`<button type="button" class="sm" data-ds-retry="${esc(d.id)}">${icon('redo')} ${uiText('learn.retry')}</button>`:''}</div>
    ${l.pct!=null?`<progress max="100" value="${l.pct}" aria-label="${esc(l.head)}">${l.pct} %</progress>`:''}
    ${l.detail.length?`<p class="small" data-ds-detail>${esc(l.detail.join(' · '))}</p>`:''}
    ${l.network?'<div data-ds-net></div>':''}`;
}
// Where the index lives, once, at the top of the card.
function whereLine(l:Location,ds:Dataset[],c:Config){
  const machine=l.machine?`machine ${esc(l.machine)}`:uiText('adminMsg.storage');
  if(l.pending==='worker'){
    const wait=moveWait(ds,id=>!!c[id as keyof typeof names],Date.now()/1000);
    return `${uiText('adminMsg.from', {location:l.where==='off'?uiText('uiBeheer.nogNergens'):uiText('uiLiedjes.opDezeServer'),move:uiText('uiBeheer.verhuistNaar'),machine})} ${wait?`${uiText('uiBeheer.verhuizingWachtTotDeCatalogus')} ${machine} ${uiText('uiBeheer.klaarIs')}${esc(wait)}).`:uiText('uiBeheer.verhuizingWachtOpDeControlevragen')}`;
  }
  if(l.pending==='local')return `${uiText('uiBeheer.staatOp')} ${machine}${uiText('uiBeheer.wordtWeerOpDezeServer')}`;
  return l.where==='worker'?`${uiText('uiBeheer.staatOp')} ${machine}.`:l.where==='off'?uiText('uiBeheer.staatNergensKiesEenPlek'):uiText('uiBeheer.staatOpDezeServer');
}

export async function catalogueAdmin(root:HTMLElement,adm:Admin,saved:(r:ApiRes,ok?:string)=>boolean,spotify=false){
  root.innerHTML=`<style>${css}</style>${spotify?'':`<section class="admcard" id="admIndex">${uiText('uiBeheer.catalogusLaden')}</section>`}
    <section class="admcard" id="${spotify?'admSpotifyKeys':'admDiscovery'}">${uiText('uiBeheer.zoekdienstenLaden')}</section>
    ${spotify?`<section class="admcard" id="admSpotify">${uiText('uiBeheer.spotifyLaden')}</section>`:''}`;
  const left=root.querySelector<HTMLElement>('#admIndex')!,right=root.querySelector<HTMLElement>(spotify?'#admSpotifyKeys':'#admDiscovery')!;
  function bind(el:HTMLElement,send:(f:HTMLFormElement)=>Promise<boolean>,reload:()=>Promise<void>){
    const f=el.querySelector('form')!;
    const lock=f.querySelector('fieldset')!;
    f.onsubmit=async e=>{
      e.preventDefault();
      if(lock.disabled)return;
      lock.disabled=true;
      try{if(await send(f)&&el.isConnected)await reload()}finally{lock.disabled=false}
    };
  }
  let dirty=false;
  async function loadIndex(){
    const r=await adm<Status>('GET',index);
    if(!left.isConnected)return;
    if(!r.ok){left.textContent=uiText('uiBeheer.catalogusNietBereikbaar');return}
    const {config:c,free}=r.j;
    const datasets=shown(r.j);
    const enabled=c.musicbrainz||c.choco||c.chordonomicon;
    // Each source builds on its own: Alles nu bijwerken starts the ones not running.
    const idle=datasets?.some(d=>c[d.id as keyof typeof names]&&!d.running);
    const loc=r.j.location;
    dirty=false;
    left.innerHTML=`<h3>${uiText('uiBeheer.muziekcatalogus')}</h3>
      <p class="small" data-cat-what>${uiText('uiBeheer.hiermeeVindenLedenBijHet')}</p>
      ${loc?`<p class="small" data-where-line>${icon(onWorker(loc)?'link':'device')} ${whereLine(loc,datasets,c)} <a href="${esc(path('machines',{focus:'admCatWhere'}))}">${uiText('uiBeheer.wijzigenInMachines')}</a></p>`:''}
      <div data-ds-list>${Object.entries(names).map(([id,name])=>{
        const d=datasets?.find(d=>d.id===id);
        const on=c[id as keyof typeof names];
        return `<div class="catData" data-ds="${id}" data-running="${d?.running?'1':''}" data-on="${on?'1':''}"><strong>${name}</strong>
          <div data-ds-body>${!on?`<p class="small" data-ds-head>${uiText('firstday.off')}</p>`:d?dsStatus(d):`<p class="small">${uiText('uiBeheer.geenMetingBeschikbaar')}</p>`}</div></div>`;
      }).join('')}</div>
      <div class="admrow"><button type="button" data-refresh-index ${enabled&&idle?'':'disabled'}>${icon('download')} ${uiText('uiBeheer.allesNuBijwerken')}</button>
        <span class="small" data-poll aria-live="off"></span></div>
      <form><fieldset><h4>${uiText('menu.settings')}</h4>
        ${Object.entries(names).map(([id,name])=>{
          const d=datasets?.find(d=>d.id===id);
          return `<div><label><input type="checkbox" name="${id}"${checked(c[id as keyof typeof names])}> ${name}</label>
            <p class="small">${d?`${uiText('adminMsg.download', {download:bytes(d.download),disk:bytes(d.disk)})}
              ${d.need?`<br><span data-disk="${id}">${uiText('adminMsg.need', {size:bytes(d.need)})} · ${free==null?uiText('adminMsg.free'):uiText('adminMsg.diskFree',{size:bytes(free)})+(free<d.need?' · '+uiText('adminMsg.low'):'')}</span>`:''}`:uiText('uiBeheer.geenMetingBeschikbaar')}</p></div>`;
        }).join('')}
        <label class="catField">${uiText('uiBeheer.musicbrainz')}<select name="scope"><option value="links">${uiText('uiBeheer.alleenOpnamesMetISRCOf')}</option><option value="all" ${c.scope==='all'?'selected':''}>${uiText('firstday.allTakes')}</option></select></label>
        <label class="catField">${uiText('uiLiedjes.bijwerken')}<select name="cadence"><option value="monthly">${uiText('uiBeheer.maandelijks')}</option><option value="weekly" ${c.cadence==='weekly'?'selected':''}>${uiText('uiBeheer.wekelijks')}</option></select></label>
        <div class="admrow" data-save-row hidden><button class="pri" data-save-settings>${uiText('uiBeheer.instellingenOpslaan')}</button><button type="button" class="sm" data-undo-settings>${uiText('firstsub.cancel')}</button></div>
        <p class="small">${uiText('uiBeheer.eenBronAanzettenEnOpslaan')} <a href="/licenties" target="_blank" rel="noopener">${uiText('uiBeheer.licenties')}</a></p>
      </fieldset></form>`;
    wireRows();
    follow(busy(datasets));
    const f=left.querySelector('form')!;
    const input=(key:string)=>f.elements.namedItem(key) as HTMLInputElement;
    const refresh=left.querySelector<HTMLButtonElement>('[data-refresh-index]')!;
    const saveRow=left.querySelector<HTMLElement>('[data-save-row]')!;
    // Instellingen opslaan shows only while the form differs from what is saved.
    f.oninput=f.onchange=()=>{
      dirty=input('scope').value!==c.scope||input('cadence').value!==c.cadence||
        (['musicbrainz','choco','chordonomicon'] as const).some(k=>input(k).checked!==c[k]);
      saveRow.hidden=!dirty;
    };
    left.querySelector<HTMLButtonElement>('[data-undo-settings]')!.onclick=()=>{f.reset();dirty=false;saveRow.hidden=true};
    refresh.onclick=async()=>{
      refresh.disabled=true;
      if(saved(await adm('POST',index+'/refresh',{}),uiText('uiBeheer.bijwerkenAangevraagd')))await loadIndex();
      else refresh.disabled=false;
    };
    bind(left,async()=>{
      const config={...c,scope:input('scope').value,cadence:input('cadence').value};
      for(const key of ['musicbrainz','choco','chordonomicon'] as const)config[key]=input(key).checked;
      return saved(await adm('PUT',index,config),uiText('uiBeheer.instellingenOpgeslagen'));
    },loadIndex);
  }
  // Follow while a source builds, or one that stopped is about to resume.
  function busy(ds:Dataset[]){
    const now=Date.now()/1000;
    return ds.some(d=>d.running||!!d.error&&!!d.next&&d.next<=now+120);
  }
  // Each row's own buttons: Opnieuw proberen and the connection test.
  function wireRows(){
    for(const box of left.querySelectorAll<HTMLElement>('[data-ds-net]'))
      if(!box.dataset.netcheck)netCheck(box,adm,{groups:['catalogue']});
    for(const b of left.querySelectorAll<HTMLButtonElement>('[data-ds-retry]'))b.onclick=async()=>{
      b.disabled=true;
      const id=b.dataset.dsRetry!;
      if(saved(await adm('POST',index+'/retry',{id}),names[id as keyof typeof names].split(' · ')[0]+` ${uiText('uiBeheer.startOpnieuw')}`)){
        const head=b.closest('[data-ds]')?.querySelector('[data-ds-head]');
        if(head)head.textContent=uiText('uiBeheer.bezigOpnieuwStarten');
        b.remove();
        follow(true,2000);
      }else b.disabled=false;
    };
  }
  // While a build runs and the page is visible, re-read the status every
  // 10 s and redraw only the dataset rows, so the form keeps its edits.
  // Idle or hidden: no requests.
  let timer=0;
  function follow(active:boolean,soon=10000){
    clearTimeout(timer);
    const note=left.querySelector<HTMLElement>('[data-poll]');
    if(note)note.textContent=active?uiText('uiBeheer.ververstVanzelfZolangErEen'):'';
    if(active)timer=window.setTimeout(poll,soon);
  }
  async function poll(){
    if(!left.isConnected)return;
    if(document.visibilityState!=='visible'){
      document.addEventListener('visibilitychange',()=>{if(left.isConnected)void poll()},{once:true});
      return;
    }
    const r=await adm<Status>('GET',index);
    if(!left.isConnected||!r.ok)return;
    const ds=shown(r.j);
    let changed=false;
    for(const d of ds){
      const box=left.querySelector<HTMLElement>(`[data-ds="${d.id}"]`);
      if(!box||box.dataset.on!=='1')continue;
      if(box.dataset.running==='1'&&!d.running)changed=true;
      box.querySelector('[data-ds-body]')!.innerHTML=dsStatus(d);
      box.dataset.running=d.running?'1':'';
    }
    const where=left.querySelector<HTMLElement>('[data-where-line]');
    if(where&&r.j.location){
      const link=where.querySelector('a')!.outerHTML;
      where.innerHTML=`${icon(onWorker(r.j.location)?'link':'device')} ${whereLine(r.j.location,ds,r.j.config)} ${link}`;
    }
    // A build finished or failed: redraw the card once (sizes, buttons),
    // unless the admin is editing the settings.
    if(changed&&!dirty){await loadIndex();return}
    wireRows();
    follow(busy(ds));
  }
  async function loadKeys(){
    const r=await adm<Keys>('GET',providers);
    if(!right.isConnected)return;
    if(!r.ok){right.textContent=uiText('uiBeheer.zoekdienstenNietBereikbaar');return}
    const k=r.j;
    const secret=(name:string,label:string)=>`<label class="catField">${label}<input type="password" maxlength="256" name="${name}" autocomplete="new-password"></label>`;
    right.innerHTML=`<h3>${spotify?uiText('uiBeheer.spotifySleutels'):uiText('uiBeheer.zoekdienstenVoorLiedjes')}</h3>
      <p class="small">${spotify?uiText('uiBeheer.deSleutelsZijnVoorZoeken'):uiText('uiBeheer.eenLidStartDeZoekopdracht')} ${uiText('uiBeheer.sleutelsBlijvenOpDeServer')}</p>
      <form autocomplete="off"><fieldset>
      ${!spotify?`<div class="catData"><strong>${uiText('uiBeheer.youtube')} ${k.youtube?uiText('uiBeheer.ingesteld'):uiText('uiBeheer.geenSleutel')}</strong>
      <p class="small">${uiText('uiBeheer.lokaleDaglimiet')} ${k.youtube_remaining} ${uiText('uiBeheer.van')} ${k.youtube_limit} ${uiText('uiBeheer.zoekopdrachtenOver')}</p></div>
      ${secret('youtube_key','YouTube Data API-sleutel')}
      ${k.youtube?`<label><input type="checkbox" name="dropY"> ${uiText('uiBeheer.sleutelVerwijderen')}</label>`:''}
      <label class="catData"><input type="checkbox" name="deezer"${checked(k.deezer)}> ${uiText('uiBeheer.deezerGebruiken')}</label>`:`
      <strong>${uiText('uiBeheer.spotify')} ${k.spotify?uiText('uiBeheer.ingesteld'):uiText('uiBeheer.geenSleutels')}</strong>
      <p class="small" data-spotify-hint>${esc(spotifyHint(location.origin))}</p>
      ${secret('spotify_id','Spotify Client ID')}${secret('spotify_secret','Spotify Client Secret')}
      ${k.spotify?`<label><input type="checkbox" name="dropS"> ${uiText('uiBeheer.spotifySleutelsVerwijderen')}</label>`:''}`}
      <button class="pri">${spotify?uiText('uiBeheer.spotifySleutelsBewaren'):uiText('uiBeheer.zoekdienstenBewaren')}</button></fieldset></form>`;
    bind(right,async f=>{
      const val=(name:string)=>f.querySelector<HTMLInputElement>('[name='+name+']')!;
      const body:Record<string,string|boolean|number>={rev:k.rev,deezer:val('deezer')?.checked??k.deezer};
      if(val('dropY')?.checked)body.youtube_key='';
      else if(val('youtube_key')?.value)body.youtube_key=val('youtube_key').value;
      if(val('dropS')?.checked)body.spotify_id=body.spotify_secret='';
      else if(val('spotify_id')?.value||val('spotify_secret')?.value){
        if(!val('spotify_id').value||!val('spotify_secret').value){toast(uiText('adminMsg.both'));return false}
        body.spotify_id=val('spotify_id').value;body.spotify_secret=val('spotify_secret').value;
      }
      return saved(await adm('PUT',providers,body));
    },loadProviders);
  }
  async function loadProviders(){
    await loadKeys();
    if(spotify&&root.isConnected)await spotifyAdmin(root.querySelector<HTMLElement>('#admSpotify')!,adm,saved);
  }
  if(!spotify)await loadIndex();
  if(root.isConnected)await loadProviders();
}

// Where the index lives (Beheer → Machines → Verplaatsen): on this server
// or on the storage machine. A move builds on the target first, switches only
// after the canary queries match, and removes the local index only on a
// separate second confirmation. The dataset choices stay in the Liedjes card.
export async function catalogueWhere(box:HTMLElement,adm:Admin,saved:(r:ApiRes,ok?:string)=>boolean,report:(l:Location|null)=>void){
  box.innerHTML=`<style>${whereCSS}</style><p class="small">${uiText('uiBeheer.catalogusLaden')}</p>`;
  const load=async()=>{
    const r=await adm<Status>('GET',index);
    if(!box.isConnected)return;
    report(r.ok?r.j.location??null:null);
    if(!r.ok||!r.j.location){box.innerHTML=`<h3>${uiText('uiBeheer.catalogus')}</h3><p class="small">${r.ok?uiText('uiBeheer.dezeServerKanDeCatalogus'):uiText('uiBeheer.catalogusNietBereikbaar')}</p>`;return}
    drawWhere(box,r.j,adm,saved,load,load);
  };
  await load();
}
const whereCSS=`#admCatWhere{display:grid;gap:12px;min-width:0;overflow-wrap:anywhere}
#admCatWhere h3,#admCatWhere p{margin:0}
#admCatWhere button{min-height:42px}
#admCatWhere [role=alert]{color:var(--accent-text)}`;
let pollWhere=0;
function drawWhere(box:HTMLElement,st:Status,adm:Admin,saved:(r:ApiRes,ok?:string)=>boolean,reload:()=>Promise<void>,poll:()=>Promise<void>){
  const l=st.location!,c=st.config;
  const enabled=c.musicbrainz||c.choco||c.chordonomicon;
  const sum=(ds:Dataset[]|undefined,f:(d:Dataset)=>number)=>(ds||[]).filter(d=>c[d.id as keyof typeof names]).reduce((n,d)=>n+f(d),0);
  const w=l.worker;
  const machine=l.machine?`machine ${l.machine}`:uiText('adminMsg.storage');
  const wait=l.pending==='worker'&&w?moveWait(w.datasets,id=>!!c[id as keyof typeof names],Date.now()/1000):'';
  const state=l.pending==='worker'?`${uiText('uiBeheer.wordtGebouwdOp')} `+machine:l.pending==='local'?uiText('uiBeheer.wordtWeerLokaalGebouwd'):
    l.where==='worker'?uiText('uiBeheer.opDeOpslagmachine'):l.where==='off'?uiText('uiBeheer.uitKiesWaarDeCatalogus'):uiText('adminMsg.local');
  const facts:string[]=[];
  if(l.where==='local'||l.pending==='local')facts.push(uiText('adminMsg.idx', {size:bytes(l.local_bytes)}));
  if(w&&(l.where==='worker'||l.pending))facts.push(uiText('adminMsg.idxMachine', {size:bytes(sum(w.datasets,d=>d.disk))}));
  if(l.where==='worker'&&l.p50_ms)facts.push(uiText('adminMsg.search', {median:l.p50_ms,high:l.p95_ms??'–'}));
  const running=w?.datasets?.some(d=>d.running);
  // A build on the storage machine reports its step and share like a local one.
  const progress=(w&&(l.where==='worker'||l.pending==='worker')?w.datasets:[]).filter(d=>d.running&&c[d.id as keyof typeof names]).map(d=>{
    const x=line(d,Date.now()/1000);
    return [d.id,names[d.id as keyof typeof names]+' · '+x.head+(x.pct!=null?' · '+x.pct+' %':'')];
  });
  const errors=(w&&onWorker(l)?w.datasets:[]).filter(d=>d.error&&!d.running&&c[d.id as keyof typeof names]).map(d=>[d.id,names[d.id as keyof typeof names]+' · '+line(d,Date.now()/1000).head]);
  let hint=l.where==='off'&&!l.pending?uiText('uiBeheer.deMachineMetDeCatalogus'):'';
  if(l.where==='local'&&!l.pending&&!l.offered)hint=l.paired?
    `${uiText('uiBeheer.deMachineMetDeTaak')}<code>make machine CATALOGUE=…</code>).`:
    uiText('uiBeheer.geenMachineHeeftDeTaak2');
  else if(!l.pending&&!enabled)hint=uiText('uiBeheer.kanNogNietVerhuizenKies');
  box.innerHTML=`<style>${whereCSS}</style><h3>${uiText('uiBeheer.catalogus')}</h3>
    <div class="admrow"><b>${state}</b>${l.unreachable?`<span class="admpill warn">${uiText('uiBeheer.opslagmachineNietBereikbaar')}</span>`:''}</div>
    <p class="small" data-where-facts>${facts.join(' · ')||uiText('uiBeheer.nogGeenIndex')}</p>
    ${l.pending==='worker'?`<p data-where-wait>${esc(wait?`${uiText('uiBeheer.verhuizingWachtTotDeCatalogus')} ${machine} ${uiText('uiBeheer.klaarIs')}${wait}).`:w?uiText('uiBeheer.verhuizingWachtOpDeControlevragen'):uiText('uiBeheer.verhuizingWachtTotBereikbaar',{name:machine}))}</p>`:''}
    ${l.pending==='worker'?`<p class="small">${running?`${uiText('uiBeheer.deOpslagmachineDownloadtEnBouwt')} `:''}${l.where==='off'?uiText('uiBeheer.zoekenGebruiktDeOnlineDiensten'):uiText('uiBeheer.zoekenGebruiktDeLokaleIndex')}</p>`:''}
    ${l.pending==='local'?`<p class="small">${uiText('uiBeheer.zoekenGebruiktDeOpslagmachineTot')}</p>`:''}
    ${progress.map(([id,t])=>`<p class="small" data-where-ds="${id}">${esc(t)}</p>`).join('')}
    ${errors.map(([id,e])=>`<div class="admrow"><p role="alert">${esc(e)}</p><button class="sm" data-where-retry="${esc(id)}">${icon('redo')} ${uiText('learn.retry')}</button></div>`).join('')}
    ${hint?`<p class="small" data-where-hint>${hint}</p>`:''}
    <div class="admrow" data-where-actions>
      ${l.where==='off'&&enabled?`<button class="pri" data-where-local>${uiText('uiBeheer.lokaalGebruiken')}</button>`:''}
      ${(l.where==='local'||l.where==='off')&&!l.pending&&l.offered&&enabled?`<button data-where-go>${uiText('uiBeheer.naarDeOpslagmachine')}</button>`:''}
      ${l.pending&&l.where!=='off'?`<button data-where-cancel>${uiText('uiBeheer.verhuizingStoppen')}</button>`:''}
      ${l.where==='worker'&&!l.pending?`<button data-where-back>${uiText('uiBeheer.terugNaarLokaal')}</button>`:''}
      ${l.pending?'':`<button class="sm" data-where-check>${uiText('uiBeheer.controleren')}</button>`}
      ${l.where==='worker'&&!l.pending&&l.local_bytes>0?`<button class="sm" data-where-remove>${uiText('uiBeheer.lokaleIndexVerwijderenVrijmaken',{bytes:bytes(l.local_bytes)})}</button>`:''}
    </div>
    <div data-where-preview hidden></div><p class="small" role="status" data-where-result></p>`;
  const $=(sel:string)=>box.querySelector<HTMLElement>(sel);
  const result=$('[data-where-result]')!;
  const move=async(to:'worker'|'local',ok:string)=>{
    if(saved(await adm('POST',index+'/location',{where:to}),ok))await reload();
  };
  const go=$('[data-where-go]');
  if(go)go.onclick=()=>{
    const preview=$('[data-where-preview]')!;
    const download=sum(st.datasets,d=>d.download);
    preview.hidden=false;
    preview.innerHTML=`<p class="small">${uiText('adminMsg.workerDownload', {size:bytes(download)})}
      ${w?uiText('adminMsg.budget', {free:bytes(w.free),total:bytes(w.budget)}):''}
      ${l.where==='off'?uiText('uiBeheer.zoekenGebruiktDeOnlineDiensten'):uiText('uiBeheer.zoekenGebruiktDeLokaleIndex2')}</p>
      <div class="admrow"><button class="pri" data-where-confirm>${uiText('uiBeheer.verhuizenNaarDeOpslagmachine')}</button><button class="sm" data-where-nope>${uiText('firstsub.cancel')}</button></div>`;
    preview.querySelector<HTMLButtonElement>('[data-where-confirm]')!.onclick=()=>move('worker',uiText('adminMsg.started'));
    preview.querySelector<HTMLButtonElement>('[data-where-nope]')!.onclick=()=>{preview.hidden=true;preview.replaceChildren()};
  };
  for(const b of box.querySelectorAll<HTMLButtonElement>('[data-where-retry]'))b.onclick=async()=>{
    b.hidden=true;
    if(saved(await adm('POST',index+'/retry',{id:b.dataset.whereRetry}),uiText('uiOpnames.opnieuwGestart')))await reload();
    else b.hidden=false;
  };
  const cancel=$('[data-where-cancel]');
  if(cancel)cancel.onclick=()=>move(l.pending==='worker'?'local':'worker',uiText('adminMsg.stopped'));
  const local=$('[data-where-local]');
  if(local)local.onclick=()=>move('local',uiText('uiBeheer.deCatalogusWordtLokaalGebouwd'));
  const back=$('[data-where-back]');
  if(back)back.onclick=()=>move('local',uiText('uiBeheer.deCatalogusWordtWeerLokaal'));
  const check=$('[data-where-check]');
  if(check)check.onclick=async()=>{
    result.textContent=uiText('adminMsg.check');
    const r=await adm<{hits:number;total:number;ms:number;reachable:boolean}>('POST',index+'/check',{});
    if(!box.isConnected)return;
    result.textContent=!r.ok?uiText('uiBeheer.controlerenLukteNiet'):!r.j.reachable?uiText('uiBeheer.catalogusIsNuNietBereikbaar'):
      !r.j.total?uiText('uiBeheer.nogGeenControlevragenErIs'):uiText('adminMsg.hits', {hits:r.j.hits,total:r.j.total,ms:r.j.ms});
  };
  const remove=$('[data-where-remove]') as HTMLButtonElement|null;
  if(remove){
    let armed=false;
    remove.onclick=async()=>{
      if(!armed){
        armed=true;
        remove.textContent=uiText('adminMsg.remove', {size:bytes(l.local_bytes)});
        remove.classList.add('pri');
        result.textContent=uiText('uiBeheer.opnieuwBouwenKostUrenZoeken');
        return;
      }
      remove.hidden=true;
      if(saved(await adm('POST',index+'/remove-local',{confirm:true}),uiText('adminMsg.removed')))await reload();
      else remove.hidden=false;
    };
  }
  clearTimeout(pollWhere);
  // Only this card follows a running move or build; the settings form keeps
  // its edits. A build alone is re-read every 10 s while the page is visible.
  if(l.pending)pollWhere=window.setTimeout(()=>{if(box.isConnected)void poll()},3000);
  else if(progress.length)pollWhere=window.setTimeout(()=>{if(box.isConnected&&document.visibilityState==='visible')void poll()},10000);
}
