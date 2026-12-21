import {esc,toast, type ApiRes} from './core.ts';
import { bytes, freeOnDisk, leftInBudget } from './units.ts';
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
    ${l.retry?`<button type="button" class="sm" data-ds-retry="${esc(d.id)}">${icon('redo')} Opnieuw proberen</button>`:''}</div>
    ${l.pct!=null?`<progress max="100" value="${l.pct}" aria-label="${esc(l.head)}">${l.pct} %</progress>`:''}
    ${l.detail.length?`<p class="small" data-ds-detail>${esc(l.detail.join(' · '))}</p>`:''}
    ${l.network?'<div data-ds-net></div>':''}`;
}
// Where the index lives, once, at the top of the card.
function whereLine(l:Location,ds:Dataset[],c:Config){
  const machine=l.machine?`machine ${esc(l.machine)}`:'de opslagmachine';
  if(l.pending==='worker'){
    const wait=moveWait(ds,id=>!!c[id as keyof typeof names],Date.now()/1000);
    return `Staat ${l.where==='off'?'nog nergens':'op deze server'}; verhuist naar ${machine}. ${wait?`Verhuizing wacht tot de catalogus op ${machine} klaar is (${esc(wait)}).`:'Verhuizing wacht op de controlevragen.'}`;
  }
  if(l.pending==='local')return `Staat op ${machine}; wordt weer op deze server gebouwd.`;
  return l.where==='worker'?`Staat op ${machine}.`:l.where==='off'?'Staat nergens: kies een plek.':'Staat op deze server.';
}

export async function catalogueAdmin(root:HTMLElement,adm:Admin,saved:(r:ApiRes,ok?:string)=>boolean,spotify=false){
  root.innerHTML=`<style>${css}</style>${spotify?'':'<section class="admcard" id="admIndex">Catalogus laden…</section>'}
    <section class="admcard" id="${spotify?'admSpotifyKeys':'admDiscovery'}">Zoekdiensten laden…</section>
    ${spotify?'<section class="admcard" id="admSpotify">Spotify laden…</section>':''}`;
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
    if(!r.ok){left.textContent='Catalogus niet bereikbaar.';return}
    const {config:c,free}=r.j;
    const datasets=shown(r.j);
    const enabled=c.musicbrainz||c.choco||c.chordonomicon;
    // Each source builds on its own: Alles nu bijwerken starts the ones not running.
    const idle=datasets?.some(d=>c[d.id as keyof typeof names]&&!d.running);
    const loc=r.j.location;
    dirty=false;
    left.innerHTML=`<h3>Muziekcatalogus</h3>
      <p class="small" data-cat-what>Hiermee vinden leden bij het zoeken sneller het juiste nummer en akkoorden, ook als een zoekdienst niet antwoordt. Open data: geen songteksten of audio, gratis voor elke band, in elk plan.</p>
      ${loc?`<p class="small" data-where-line>${icon(onWorker(loc)?'link':'device')} ${whereLine(loc,datasets,c)} <a href="${esc(path('machines',{focus:'admCatWhere'}))}">Wijzigen in Machines</a></p>`:''}
      <div data-ds-list>${Object.entries(names).map(([id,name])=>{
        const d=datasets?.find(d=>d.id===id);
        const on=c[id as keyof typeof names];
        return `<div class="catData" data-ds="${id}" data-running="${d?.running?'1':''}" data-on="${on?'1':''}"><strong>${name}</strong>
          <div data-ds-body>${!on?'<p class="small" data-ds-head>Uit</p>':d?dsStatus(d):'<p class="small">Geen meting beschikbaar</p>'}</div></div>`;
      }).join('')}</div>
      <div class="admrow"><button type="button" data-refresh-index ${enabled&&idle?'':'disabled'}>${icon('download')} Alles nu bijwerken</button>
        <span class="small" data-poll aria-live="off"></span></div>
      <form><fieldset><h4>Instellingen</h4>
        ${Object.entries(names).map(([id,name])=>{
          const d=datasets?.find(d=>d.id===id);
          return `<div><label><input type="checkbox" name="${id}"${checked(c[id as keyof typeof names])}> ${name}</label>
            <p class="small">${d?`Download ca. ${bytes(d.download)} · index ${bytes(d.disk)}
              ${d.need?`<br><span data-disk="${id}">Vraagt ${bytes(d.need)} vrij · ${free==null?'vrije ruimte onbekend':freeOnDisk(free)+(free<d.need?' · te weinig ruimte':'')}</span>`:''}`:'Geen meting beschikbaar'}</p></div>`;
        }).join('')}
        <label class="catField">MusicBrainz<select name="scope"><option value="links">Alleen opnames met ISRC of links</option><option value="all" ${c.scope==='all'?'selected':''}>Alle opnames</option></select></label>
        <label class="catField">Bijwerken<select name="cadence"><option value="monthly">Maandelijks</option><option value="weekly" ${c.cadence==='weekly'?'selected':''}>Wekelijks</option></select></label>
        <div class="admrow" data-save-row hidden><button class="pri" data-save-settings>Instellingen opslaan</button><button type="button" class="sm" data-undo-settings>Annuleren</button></div>
        <p class="small">Een bron aanzetten en opslaan start de eerste download. Die kan meerdere GB kosten. Elke bron bouwt los van de andere, zonder tijdslimiet; alleen een download of import die 15 minuten niets meer binnenkrijgt stopt, en probeert het daarna zelf opnieuw. <a href="/licenties" target="_blank" rel="noopener">Licenties ↗</a></p>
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
      if(saved(await adm('POST',index+'/refresh',{}),'Bijwerken aangevraagd.'))await loadIndex();
      else refresh.disabled=false;
    };
    bind(left,async()=>{
      const config={...c,scope:input('scope').value,cadence:input('cadence').value};
      for(const key of ['musicbrainz','choco','chordonomicon'] as const)config[key]=input(key).checked;
      return saved(await adm('PUT',index,config),'Instellingen opgeslagen.');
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
      if(saved(await adm('POST',index+'/retry',{id}),names[id as keyof typeof names].split(' · ')[0]+' start opnieuw.')){
        const head=b.closest('[data-ds]')?.querySelector('[data-ds-head]');
        if(head)head.textContent='Bezig: opnieuw starten…';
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
    if(note)note.textContent=active?'Ververst vanzelf zolang er een bron bezig is.':'';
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
    if(!r.ok){right.textContent='Zoekdiensten niet bereikbaar.';return}
    const k=r.j;
    const secret=(name:string,label:string)=>`<label class="catField">${label}<input type="password" maxlength="256" name="${name}" autocomplete="new-password"></label>`;
    right.innerHTML=`<h3>${spotify?'Spotify-sleutels':'Zoekdiensten voor liedjes'}</h3>
      <p class="small">${spotify?'De sleutels zijn voor zoeken en voor koppelingen van leden.':'Een lid start de zoekopdracht. iTunes en MusicBrainz werken zonder sleutel.'} Sleutels blijven op de server. Laat velden leeg om ze te behouden. Zoeken is gratis voor elke band, in elk plan.</p>
      <form autocomplete="off"><fieldset>
      ${!spotify?`<div class="catData"><strong>YouTube · ${k.youtube?'ingesteld':'geen sleutel'}</strong>
      <p class="small">Lokale daglimiet · ${k.youtube_remaining} van ${k.youtube_limit} zoekopdrachten over</p></div>
      ${secret('youtube_key','YouTube Data API-sleutel')}
      ${k.youtube?'<label><input type="checkbox" name="dropY"> Sleutel verwijderen</label>':''}
      <label class="catData"><input type="checkbox" name="deezer"${checked(k.deezer)}> Deezer gebruiken</label>`:`
      <strong>Spotify · ${k.spotify?'ingesteld':'geen sleutels'}</strong>
      <p class="small" data-spotify-hint>${esc(spotifyHint(location.origin))}</p>
      ${secret('spotify_id','Spotify Client ID')}${secret('spotify_secret','Spotify Client Secret')}
      ${k.spotify?'<label><input type="checkbox" name="dropS"> Spotify-sleutels verwijderen</label>':''}`}
      <button class="pri">${spotify?'Spotify-sleutels':'Zoekdiensten'} bewaren</button></fieldset></form>`;
    bind(right,async f=>{
      const val=(name:string)=>f.querySelector<HTMLInputElement>('[name='+name+']')!;
      const body:Record<string,string|boolean|number>={rev:k.rev,deezer:val('deezer')?.checked??k.deezer};
      if(val('dropY')?.checked)body.youtube_key='';
      else if(val('youtube_key')?.value)body.youtube_key=val('youtube_key').value;
      if(val('dropS')?.checked)body.spotify_id=body.spotify_secret='';
      else if(val('spotify_id')?.value||val('spotify_secret')?.value){
        if(!val('spotify_id').value||!val('spotify_secret').value){toast('Vul beide Spotify-velden in.');return false}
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
  box.innerHTML=`<style>${whereCSS}</style><p class="small">Catalogus laden…</p>`;
  const load=async()=>{
    const r=await adm<Status>('GET',index);
    if(!box.isConnected)return;
    report(r.ok?r.j.location??null:null);
    if(!r.ok||!r.j.location){box.innerHTML=`<h3>Catalogus</h3><p class="small">${r.ok?'Deze server kan de catalogus niet verplaatsen.':'Catalogus niet bereikbaar.'}</p>`;return}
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
  const machine=l.machine?`machine ${l.machine}`:'de opslagmachine';
  const wait=l.pending==='worker'&&w?moveWait(w.datasets,id=>!!c[id as keyof typeof names],Date.now()/1000):'';
  const state=l.pending==='worker'?'Wordt gebouwd op '+machine:l.pending==='local'?'Wordt weer lokaal gebouwd':
    l.where==='worker'?'Op de opslagmachine':l.where==='off'?'Uit · kies waar de catalogus staat':'Lokaal';
  const facts:string[]=[];
  if(l.where==='local'||l.pending==='local')facts.push('lokale index '+bytes(l.local_bytes));
  if(w&&(l.where==='worker'||l.pending))facts.push('index op de opslagmachine '+bytes(sum(w.datasets,d=>d.disk)));
  if(l.where==='worker'&&l.p50_ms)facts.push(`zoeken ${l.p50_ms} ms (p95 ${l.p95_ms} ms)`);
  const running=w?.datasets?.some(d=>d.running);
  // A build on the storage machine reports its step and share like a local one.
  const progress=(w&&(l.where==='worker'||l.pending==='worker')?w.datasets:[]).filter(d=>d.running&&c[d.id as keyof typeof names]).map(d=>{
    const x=line(d,Date.now()/1000);
    return [d.id,names[d.id as keyof typeof names]+' · '+x.head+(x.pct!=null?' · '+x.pct+' %':'')];
  });
  const errors=(w&&onWorker(l)?w.datasets:[]).filter(d=>d.error&&!d.running&&c[d.id as keyof typeof names]).map(d=>[d.id,names[d.id as keyof typeof names]+' · '+line(d,Date.now()/1000).head]);
  let hint=l.where==='off'&&!l.pending?'De machine met de catalogus is ingetrokken of heeft die taak niet meer. Zoeken gebruikt nu alleen de online diensten tot je hier een plek kiest. Lokaal bouwt de index opnieuw op deze server.':'';
  if(l.where==='local'&&!l.pending&&!l.offered)hint=l.paired?
    'De machine met de taak Catalogus biedt nog geen catalogus. Controleer op die machine de catalogusmap (<code>make machine CATALOGUE=…</code>).':
    'Geen machine heeft de taak Catalogus. Vink Catalogus aan op de kaart van een machine met een catalogusmap; tot dan blijft de catalogus op deze server.';
  else if(!l.pending&&!enabled)hint='Kan nog niet verhuizen: kies eerst een bron bij Liedjes opzoeken (Beheer → Liedjes) en bewaar.';
  box.innerHTML=`<style>${whereCSS}</style><h3>Catalogus</h3>
    <div class="admrow"><b>${state}</b>${l.unreachable?'<span class="admpill warn">Opslagmachine niet bereikbaar</span>':''}</div>
    <p class="small" data-where-facts>${facts.join(' · ')||'Nog geen index.'}</p>
    ${l.pending==='worker'?`<p data-where-wait>${esc(wait?`Verhuizing wacht tot de catalogus op ${machine} klaar is (${wait}).`:w?'Verhuizing wacht op de controlevragen.':`Verhuizing wacht tot ${machine} bereikbaar is.`)}</p>`:''}
    ${l.pending==='worker'?`<p class="small">${running?'De opslagmachine downloadt en bouwt de index. ':''}${l.where==='off'?'Zoeken gebruikt de online diensten tot de opslagmachine klaar is.':'Zoeken gebruikt de lokale index tot de opslagmachine klaar is en de controlevragen goed beantwoordt.'}</p>`:''}
    ${l.pending==='local'?'<p class="small">Zoeken gebruikt de opslagmachine tot de lokale index klaar is. Daarna ruimt die machine haar index op.</p>':''}
    ${progress.map(([id,t])=>`<p class="small" data-where-ds="${id}">${esc(t)}</p>`).join('')}
    ${errors.map(([id,e])=>`<div class="admrow"><p role="alert">${esc(e)}</p><button class="sm" data-where-retry="${esc(id)}">${icon('redo')} Opnieuw proberen</button></div>`).join('')}
    ${hint?`<p class="small" data-where-hint>${hint}</p>`:''}
    <div class="admrow" data-where-actions>
      ${l.where==='off'&&enabled?`<button class="pri" data-where-local>Lokaal gebruiken</button>`:''}
      ${(l.where==='local'||l.where==='off')&&!l.pending&&l.offered&&enabled?`<button data-where-go>Naar de opslagmachine</button>`:''}
      ${l.pending&&l.where!=='off'?`<button data-where-cancel>Verhuizing stoppen</button>`:''}
      ${l.where==='worker'&&!l.pending?`<button data-where-back>Terug naar lokaal</button>`:''}
      ${l.pending?'':'<button class="sm" data-where-check>Controleren</button>'}
      ${l.where==='worker'&&!l.pending&&l.local_bytes>0?`<button class="sm" data-where-remove>Lokale index verwijderen · ${bytes(l.local_bytes)} vrijmaken</button>`:''}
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
    preview.innerHTML=`<p class="small">De opslagmachine downloadt ca. ${bytes(download)} zelf van de vaste bronnen en bouwt de index.
      ${w?`Catalogusbudget op de opslagmachine: ${leftInBudget(w.free)} van ${bytes(w.budget)}.`:''}
      ${l.where==='off'?'Zoeken gebruikt de online diensten tot de opslagmachine klaar is.':'Zoeken gebruikt de lokale index tot de opslagmachine klaar is. De lokale index blijft staan tot je hem apart verwijdert.'}</p>
      <div class="admrow"><button class="pri" data-where-confirm>Verhuizen naar de opslagmachine</button><button class="sm" data-where-nope>Annuleren</button></div>`;
    preview.querySelector<HTMLButtonElement>('[data-where-confirm]')!.onclick=()=>move('worker','Verhuizing gestart.');
    preview.querySelector<HTMLButtonElement>('[data-where-nope]')!.onclick=()=>{preview.hidden=true;preview.replaceChildren()};
  };
  for(const b of box.querySelectorAll<HTMLButtonElement>('[data-where-retry]'))b.onclick=async()=>{
    b.hidden=true;
    if(saved(await adm('POST',index+'/retry',{id:b.dataset.whereRetry}),'Opnieuw gestart.'))await reload();
    else b.hidden=false;
  };
  const cancel=$('[data-where-cancel]');
  if(cancel)cancel.onclick=()=>move(l.pending==='worker'?'local':'worker','Verhuizing gestopt.');
  const local=$('[data-where-local]');
  if(local)local.onclick=()=>move('local','De catalogus wordt lokaal gebouwd.');
  const back=$('[data-where-back]');
  if(back)back.onclick=()=>move('local','De catalogus wordt weer lokaal gebouwd.');
  const check=$('[data-where-check]');
  if(check)check.onclick=async()=>{
    result.textContent='Controleren…';
    const r=await adm<{hits:number;total:number;ms:number;reachable:boolean}>('POST',index+'/check',{});
    if(!box.isConnected)return;
    result.textContent=!r.ok?'Controleren lukte niet.':!r.j.reachable?'Catalogus is nu niet bereikbaar.':
      !r.j.total?'Nog geen controlevragen: er is geen index.':`Controle: ${r.j.hits} van ${r.j.total} gevonden · ${r.j.ms} ms per vraag`;
  };
  const remove=$('[data-where-remove]') as HTMLButtonElement|null;
  if(remove){
    let armed=false;
    remove.onclick=async()=>{
      if(!armed){
        armed=true;
        remove.textContent=`Zeker weten? Verwijder ${bytes(l.local_bytes)} lokale index`;
        remove.classList.add('pri');
        result.textContent='Opnieuw bouwen kost uren. Zoeken blijft de opslagmachine gebruiken.';
        return;
      }
      remove.hidden=true;
      if(saved(await adm('POST',index+'/remove-local',{confirm:true}),'Lokale index verwijderd.'))await reload();
      else remove.hidden=false;
    };
  }
  clearTimeout(pollWhere);
  // Only this card follows a running move or build; the settings form keeps
  // its edits. A build alone is re-read every 10 s while the page is visible.
  if(l.pending)pollWhere=window.setTimeout(()=>{if(box.isConnected)void poll()},3000);
  else if(progress.length)pollWhere=window.setTimeout(()=>{if(box.isConnected&&document.visibilityState==='visible')void poll()},10000);
}
