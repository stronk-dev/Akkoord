import {esc,toast, type ApiRes} from './core.ts';
import {spotifyHint} from './serversetup.ts';
import {line, type DatasetStatus} from './catstatus.ts';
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
  where:'local'|'worker'|'off'; pending?:'local'|'worker'; offered:boolean; paired:boolean; local_bytes:number;
  probes:number; worker?:WorkerStatus; unreachable?:boolean; p50_ms?:number; p95_ms?:number;
}
interface Status { config:Config;datasets:Dataset[];location?:Location;free?:number }
interface Keys {rev:number;spotify:boolean;youtube:boolean;youtube_remaining:number;youtube_limit:number;deezer:boolean}
type Admin=<T=any>(method:string,path:string,body?:unknown)=>Promise<ApiRes<T>>;
const index='/api/admin/catalogue',providers='/api/admin/song-lookup';
const names={musicbrainz:'MusicBrainz · CC0',choco:'ChoCo · CC BY',chordonomicon:'Chordonomicon · CC BY-NC'};
const checked=(v:boolean)=>v?' checked':'';
function bytes(n:number){
  const k=n>=1e9?1e9:1e6;
  return !n?'0 B':(n/k).toLocaleString('nl-NL',{maximumFractionDigits:2})+(k===1e9?' GB':' MB');
}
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
#admCatalogue [data-ds] p{margin:2px 0 0}`+netCheckStyle;

// The datasets that build: the worker's once the index lives (or is moving)
// there, otherwise this server's. Same fields either way.
function shown(st:Status):Dataset[]{
  const l=st.location,w=l?.worker;
  if(!w||!(l.where==='worker'||l.pending==='worker'))return st.datasets||[];
  return (st.datasets||[]).map(d=>({...d,...w.datasets.find(x=>x.id===d.id),need:d.need}));
}
// One dataset's state: step, bar, measured facts, cause; the connection
// test right there when the cause is the network.
function dsStatus(d:Dataset,now=Date.now()/1000){
  const l=line(d,now);
  return `<p class="small" data-ds-head>${esc(l.head)}</p>
    ${l.pct!=null?`<progress max="100" value="${l.pct}" aria-label="${esc(l.head)}">${l.pct} %</progress>`:''}
    ${l.state==='failed'?l.detail.map(x=>`<p role="alert">${esc(x)}</p>`).join(''):l.detail.length?`<p class="small" data-ds-detail>${esc(l.detail.join(' · '))}</p>`:''}
    ${l.network?'<div data-ds-net></div>':''}`;
}

export async function catalogueAdmin(root:HTMLElement,adm:Admin,saved:(r:ApiRes,ok?:string)=>boolean){
  root.innerHTML=`<style>${css}</style><section class="admcard" id="admIndex">Catalogus laden…</section>
    <section class="admcard" id="admDiscovery">Zoekdiensten laden…</section>
    <section class="admcard" id="admSpotify">Spotify laden…</section>`;
  const left=root.querySelector<HTMLElement>('#admIndex')!,right=root.querySelector<HTMLElement>('#admDiscovery')!;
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
  async function loadIndex(){
    const r=await adm<Status>('GET',index);
    if(!left.isConnected)return;
    if(!r.ok){left.textContent='Catalogus niet bereikbaar.';return}
    const {config:c,free}=r.j;
    const datasets=shown(r.j);
    const enabled=c.musicbrainz||c.choco||c.chordonomicon;
    const running=datasets?.some(d=>d.running);
    // Each source builds on its own: Nu bijwerken starts the ones not running.
    const idle=datasets?.some(d=>c[d.id as keyof typeof names]&&!d.running);
    const remote=r.j.location?.where==='worker';
    left.innerHTML=`<h3>Muziekcatalogus</h3>
      <p class="small">Optionele downloads ${remote?'op de opslagmachine':'op de server'}. Zoeken gebruikt eerst de catalogus. Geen songteksten of audio. Gratis voor elke band, in elk plan.</p>
      ${r.j.location?`<p class="small" data-where-line>Staat ${remote?'op de opslagmachine':r.j.location.where==='off'?'nergens: kies een plek':'op deze server'} · <a href="${esc(path('machines',{focus:'admCatWhere'}))}">Wijzigen in Machines</a></p>`:''}
      <form><fieldset>
        ${Object.entries(names).map(([id,name])=>{
          const d=datasets?.find(d=>d.id===id);
          return `<div class="catData"><label><input type="checkbox" name="${id}"${checked(c[id as keyof typeof names])}> ${name}</label>
            <p class="small">${d?`Download ca. ${bytes(d.download)} · index ${bytes(d.disk)} · ${d.rows.toLocaleString('nl-NL')} items
              ${d.need?`<br><span data-disk="${id}">Vraagt ${bytes(d.need)} vrij · ${free==null?'vrije ruimte onbekend':bytes(free)+' vrij'+(free<d.need?' · te weinig ruimte':'')}</span>`:''}`:'Geen meting beschikbaar'}</p>
            ${d?`<div data-ds="${id}" data-running="${d.running?'1':''}">${dsStatus(d)}</div>`:''}</div>`
        }).join('')}
        <label class="catField">MusicBrainz<select name="scope"><option value="links">Alleen opnames met ISRC of links</option><option value="all" ${c.scope==='all'?'selected':''}>Alle opnames</option></select></label>
        <label class="catField">Bijwerken<select name="cadence"><option value="monthly">Maandelijks</option><option value="weekly" ${c.cadence==='weekly'?'selected':''}>Wekelijks</option></select></label>
        <div class="admrow"><button class="pri">Catalogus bewaren</button>
        <button type="button" data-refresh-index ${enabled&&idle?'':'disabled'}>Nu bijwerken</button></div>
        <p class="small">Inschakelen en bewaren start de eerste download. Die kan meerdere GB kosten. Elke bron bouwt los van de andere, zonder tijdslimiet; alleen een download of import die 15 minuten niets meer binnenkrijgt stopt. <a href="/licenties" target="_blank" rel="noopener">Licenties ↗</a></p>
      </fieldset></form>
      <div class="admrow"><button class="sm" data-index-status>Status vernieuwen</button><span class="small" data-poll aria-live="off"></span></div>`;
    wireNet();
    follow(!!running);
    const f=left.querySelector('form')!;
    const input=(key:string)=>f.elements.namedItem(key) as HTMLInputElement;
    const refresh=left.querySelector<HTMLButtonElement>('[data-refresh-index]')!;
    const status=left.querySelector<HTMLButtonElement>('[data-index-status]')!;
    f.onchange=()=>{refresh.disabled=status.disabled=true};
    status.onclick=loadIndex;
    refresh.onclick=async()=>{
      refresh.disabled=true;
      if(saved(await adm('POST',index+'/refresh',{}),'Bijwerken aangevraagd.'))await loadIndex();
      else refresh.disabled=false;
    };
    bind(left,async()=>{
      const config={...c,scope:input('scope').value,cadence:input('cadence').value};
      for(const key of ['musicbrainz','choco','chordonomicon'] as const)config[key]=input(key).checked;
      return saved(await adm('PUT',index,config));
    },loadIndex);
  }
  // While a build runs and the page is visible, re-read the status every
  // 10 s and redraw only the dataset lines, so the form keeps its edits.
  // Idle or hidden: no requests.
  let timer=0;
  function wireNet(){
    for(const box of left.querySelectorAll<HTMLElement>('[data-ds-net]'))
      if(!box.dataset.netcheck)netCheck(box,adm,{groups:['catalogue']});
  }
  function follow(active:boolean){
    clearTimeout(timer);
    const note=left.querySelector<HTMLElement>('[data-poll]');
    if(note)note.textContent=active?'Ververst elke 10 s zolang er een bron bezig is.':'';
    if(active)timer=window.setTimeout(poll,10000);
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
      if(!box)continue;
      if(box.dataset.running==='1'&&!d.running)changed=true;
      box.innerHTML=dsStatus(d);
      box.dataset.running=d.running?'1':'';
    }
    // A build finished or failed: redraw the card once (rows, buttons).
    if(changed){await loadIndex();return}
    wireNet();
    follow(ds.some(d=>d.running));
  }
  async function loadKeys(){
    const r=await adm<Keys>('GET',providers);
    if(!right.isConnected)return;
    if(!r.ok){right.textContent='Zoekdiensten niet bereikbaar.';return}
    const k=r.j;
    const secret=(name:string,label:string)=>`<label class="catField">${label}<input type="password" maxlength="256" name="${name}" autocomplete="new-password"></label>`;
    right.innerHTML=`<h3>Zoekdiensten voor liedjes</h3>
      <p class="small">Een lid start de zoekopdracht. iTunes en MusicBrainz werken zonder sleutel. Sleutels blijven op de server. Laat velden leeg om ze te behouden. Zoeken is gratis voor elke band, in elk plan.</p>
      <form autocomplete="off"><fieldset>
      <div class="catData"><strong>YouTube · ${k.youtube?'ingesteld':'geen sleutel'}</strong>
      <p class="small">Lokale daglimiet · ${k.youtube_remaining} van ${k.youtube_limit} zoekopdrachten over</p></div>
      ${secret('youtube_key','YouTube Data API-sleutel')}
      ${k.youtube?'<label><input type="checkbox" name="dropY"> Sleutel verwijderen</label>':''}
      <label class="catData"><input type="checkbox" name="deezer"${checked(k.deezer)}> Deezer gebruiken</label>
      <strong>Spotify · ${k.spotify?'ingesteld':'geen sleutels'}</strong>
      <p class="small" data-spotify-hint>${esc(spotifyHint(location.origin))}</p>
      ${secret('spotify_id','Spotify Client ID')}${secret('spotify_secret','Spotify Client Secret')}
      ${k.spotify?'<label><input type="checkbox" name="dropS"> Spotify-sleutels verwijderen</label>':''}
      <button class="pri">Zoekdiensten bewaren</button></fieldset></form>`;
    bind(right,async f=>{
      const val=(name:string)=>f.querySelector<HTMLInputElement>('[name='+name+']')!;
      const body:Record<string,string|boolean|number>={rev:k.rev,deezer:val('deezer').checked};
      if(val('dropY')?.checked)body.youtube_key='';
      else if(val('youtube_key').value)body.youtube_key=val('youtube_key').value;
      if(val('dropS')?.checked)body.spotify_id=body.spotify_secret='';
      else if(val('spotify_id').value||val('spotify_secret').value){
        if(!val('spotify_id').value||!val('spotify_secret').value){toast('Vul beide Spotify-velden in.');return false}
        body.spotify_id=val('spotify_id').value;body.spotify_secret=val('spotify_secret').value;
      }
      return saved(await adm('PUT',providers,body));
    },loadKeys);
  }
  await loadIndex();
  if(root.isConnected)await loadKeys();
  if(root.isConnected)await spotifyAdmin(root.querySelector<HTMLElement>('#admSpotify')!,adm,saved);
}

// Where the index lives (Beheer → Machines → Wat staat waar): on this server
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
  const state=l.pending==='worker'?'Wordt gebouwd op de opslagmachine':l.pending==='local'?'Wordt weer lokaal gebouwd':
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
  const errors=(w?.datasets||[]).filter(d=>d.error&&!d.running&&c[d.id as keyof typeof names]).map(d=>names[d.id as keyof typeof names]+': '+d.error);
  let hint=l.where==='off'&&!l.pending?'De machine met de catalogus is ingetrokken of heeft die taak niet meer. Zoeken gebruikt nu alleen de online diensten tot je hier een plek kiest. Lokaal bouwt de index opnieuw op deze server.':'';
  if(l.where==='local'&&!l.pending&&!l.offered)hint=l.paired?
    'De machine met de taak Catalogus biedt nog geen catalogus. Controleer op die machine de catalogusmap (<code>make machine CATALOGUE=…</code>).':
    'Geen gekoppelde machine met de taak Catalogus. Geef die taak bij Gekoppelde machines aan een machine met een catalogusmap; tot dan blijft de catalogus op deze server.';
  else if(l.where==='local'&&!l.pending&&!enabled)hint='Kies eerst een bron en bewaar.';
  box.innerHTML=`<style>${whereCSS}</style><h3>Catalogus</h3>
    <div class="admrow"><b>${state}</b>${l.unreachable?'<span class="admpill warn">Opslagmachine niet bereikbaar</span>':''}</div>
    <p class="small" data-where-facts>${facts.join(' · ')||'Nog geen index.'}</p>
    ${l.pending==='worker'?`<p class="small">${running?'De opslagmachine downloadt en bouwt de index. ':''}${l.where==='off'?'Zoeken gebruikt de online diensten tot de opslagmachine klaar is.':'Zoeken gebruikt de lokale index tot de opslagmachine klaar is en de controlevragen goed beantwoordt.'}</p>`:''}
    ${l.pending==='local'?'<p class="small">Zoeken gebruikt de opslagmachine tot de lokale index klaar is. Daarna ruimt die machine haar index op.</p>':''}
    ${progress.map(([id,t])=>`<p class="small" data-where-ds="${id}">${esc(t)}</p>`).join('')}
    ${errors.map(e=>`<p role="alert">${esc(e)}</p>`).join('')}
    ${hint?`<p class="small" data-where-hint>${hint}</p>`:''}
    <div class="admrow" data-where-actions>
      ${l.where==='off'?`<button class="pri" data-where-local ${enabled?'':'disabled'}>Lokaal gebruiken</button>`:''}
      ${(l.where==='local'||l.where==='off')&&!l.pending?`<button data-where-go ${l.offered&&enabled?'':'disabled'}>Naar de opslagmachine</button>`:''}
      ${l.pending&&l.where!=='off'?`<button data-where-cancel>Verhuizing stoppen</button>`:''}
      ${l.where==='worker'&&!l.pending?`<button data-where-back>Terug naar lokaal</button>`:''}
      <button class="sm" data-where-check ${l.pending?'disabled':''}>Controleren</button>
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
      ${w?`Catalogusbudget op de opslagmachine: ${bytes(w.free)} vrij van ${bytes(w.budget)}.`:''}
      ${l.where==='off'?'Zoeken gebruikt de online diensten tot de opslagmachine klaar is.':'Zoeken gebruikt de lokale index tot de opslagmachine klaar is. De lokale index blijft staan tot je hem apart verwijdert.'}</p>
      <div class="admrow"><button class="pri" data-where-confirm>Verhuizen naar de opslagmachine</button><button class="sm" data-where-nope>Annuleren</button></div>`;
    preview.querySelector<HTMLButtonElement>('[data-where-confirm]')!.onclick=()=>move('worker','Verhuizing gestart.');
    preview.querySelector<HTMLButtonElement>('[data-where-nope]')!.onclick=()=>{preview.hidden=true;preview.replaceChildren()};
  };
  const cancel=$('[data-where-cancel]');
  if(cancel)cancel.onclick=()=>move(l.pending==='worker'?'local':'worker','Verhuizing gestopt.');
  const local=$('[data-where-local]');
  if(local)local.onclick=()=>move('local','De catalogus wordt lokaal gebouwd.');
  const back=$('[data-where-back]');
  if(back)back.onclick=()=>move('local','De catalogus wordt weer lokaal gebouwd.');
  $('[data-where-check]')!.onclick=async()=>{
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
      remove.disabled=true;
      if(saved(await adm('POST',index+'/remove-local',{confirm:true}),'Lokale index verwijderd.'))await reload();
      else remove.disabled=false;
    };
  }
  clearTimeout(pollWhere);
  // Only this card follows a running move or build; the settings form keeps
  // its edits. A build alone is re-read every 10 s while the page is visible.
  if(l.pending)pollWhere=window.setTimeout(()=>{if(box.isConnected)void poll()},3000);
  else if(progress.length)pollWhere=window.setTimeout(()=>{if(box.isConnected&&document.visibilityState==='visible')void poll()},10000);
}
