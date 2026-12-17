import {esc,toast, type ApiRes} from './core.ts';

interface Config {
  rev:number; musicbrainz:boolean; scope:'links'|'all'; choco:boolean;
  chordonomicon:boolean; noncommercial:boolean; cadence:'weekly'|'monthly';
}
interface Dataset {id:string;download:number;disk:number;rows:number;last:number;error?:string;running:boolean}
interface Status { config:Config;datasets:Dataset[] }
interface Keys {rev:number;spotify:boolean;youtube:boolean;youtube_remaining:number;youtube_limit:number;deezer:boolean;noncommercial:boolean}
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
#admCatalogue input[type=password],#admCatalogue select{width:100%;min-width:0;font-size:16px}
#admCatalogue .catData{border-top:1px solid var(--line);padding-top:8px}
#admCatalogue h3,#admCatalogue p{margin:0}
#admCatalogue button{min-height:42px}
#admCatalogue summary{cursor:pointer;padding:7px 0}
#admCatalogue [role=alert]{color:var(--accent-text)}`;

export async function catalogueAdmin(root:HTMLElement,adm:Admin,saved:(r:ApiRes,ok?:string)=>boolean){
  root.innerHTML=`<style>${css}</style><section class="admcard" id="admIndex">Catalogus laden…</section>
    <section class="admcard" id="admDiscovery">Zoekdiensten laden…</section>`;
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
    const {config:c,datasets}=r.j;
    const enabled=c.musicbrainz||c.choco||c.chordonomicon;
    const running=datasets?.some(d=>d.running);
    left.innerHTML=`<h3>Lokale muziekcatalogus</h3>
      <p class="small">Optionele downloads op de server. Zoeken gebruikt eerst de lokale index. Geen songteksten of audio.</p>
      <form><fieldset>
        <label><input type="checkbox" name="noncommercial"${checked(c.noncommercial)}> Deze server is niet-commercieel en brengt bands niets in rekening</label>
        ${Object.entries(names).map(([id,name])=>{
          const d=datasets?.find(d=>d.id===id);
          return `<div class="catData"><label><input type="checkbox" name="${id}"${checked(c[id as keyof typeof names])}> ${name}</label>
            <p class="small">${d?`Download ca. ${bytes(d.download)} · index ${bytes(d.disk)} · ${d.rows.toLocaleString('nl-NL')} items<br>
              ${d.running?'Bezig…':d.last?'Bijgewerkt '+new Date(d.last*1000).toLocaleString('nl-NL'):'Nog niet bijgewerkt'}`:'Geen meting beschikbaar'}</p>
            ${d?.error?`<p role="alert">${esc(d.error)}</p>`:''}</div>`
        }).join('')}
        <label class="catField">MusicBrainz<select name="scope"><option value="links">Alleen opnames met ISRC of links</option><option value="all" ${c.scope==='all'?'selected':''}>Alle opnames</option></select></label>
        <label class="catField">Bijwerken<select name="cadence"><option value="monthly">Maandelijks</option><option value="weekly" ${c.cadence==='weekly'?'selected':''}>Wekelijks</option></select></label>
        <div class="admrow"><button class="pri">Catalogus bewaren</button>
        <button type="button" data-refresh-index ${enabled&&!running?'':'disabled'}>Nu bijwerken</button></div>
        <p class="small">Inschakelen en bewaren start de eerste download. Die kan meerdere GB kosten. <a href="/licenties" target="_blank" rel="noopener">Licenties ↗</a></p>
      </fieldset></form>
      <button class="sm" data-index-status>Status vernieuwen</button>`;
    const f=left.querySelector('form')!;
    const input=(key:string)=>f.elements.namedItem(key) as HTMLInputElement;
    const refresh=left.querySelector<HTMLButtonElement>('[data-refresh-index]')!;
    const status=left.querySelector<HTMLButtonElement>('[data-index-status]')!;
    function permissions(){
      const nc=input('noncommercial').checked;
      input('chordonomicon').disabled=!nc;
      if(!nc)input('chordonomicon').checked=false;
    }
    permissions();
    f.onchange=()=>{permissions();refresh.disabled=status.disabled=true};
    status.onclick=loadIndex;
    refresh.onclick=async()=>{
      refresh.disabled=true;
      if(saved(await adm('POST',index+'/refresh',{}),'Bijwerken aangevraagd.'))await loadIndex();
      else refresh.disabled=false;
    };
    bind(left,async()=>{
      const config={...c,scope:input('scope').value,cadence:input('cadence').value};
      for(const key of ['musicbrainz','choco','chordonomicon','noncommercial'] as const)config[key]=input(key).checked;
      const ok=saved(await adm('PUT',index,config));
      if(ok)gate(config.noncommercial);
      return ok;
    },loadIndex);
  }
  function gate(allowed:boolean){
    const field=right.querySelector<HTMLFieldSetElement>('[data-commercial]');
    if(field)field.disabled=!allowed;
    const note=right.querySelector<HTMLElement>('[data-nc-note]');
    if(note)note.hidden=allowed;
  }
  async function loadKeys(){
    const r=await adm<Keys>('GET',providers);
    if(!right.isConnected)return;
    if(!r.ok){right.textContent='Zoekdiensten niet bereikbaar.';return}
    const k=r.j;
    const secret=(name:string,label:string)=>`<label class="catField">${label}<input type="password" maxlength="256" name="${name}" autocomplete="new-password"></label>`;
    right.innerHTML=`<h3>Zoekdiensten voor liedjes</h3>
      <p class="small">Een lid start de zoekopdracht. iTunes en MusicBrainz werken zonder sleutel. Sleutels blijven op de server. Laat velden leeg om ze te behouden.</p>
      <form autocomplete="off"><fieldset>
      <div class="catData"><strong>YouTube · ${k.youtube?'ingesteld':'geen sleutel'}</strong>
      <p class="small">Lokale daglimiet · ${k.youtube_remaining} van ${k.youtube_limit} zoekopdrachten over</p></div>
      ${secret('youtube_key','YouTube Data API-sleutel')}
      ${k.youtube?'<label><input type="checkbox" name="dropY"> Sleutel verwijderen</label>':''}
      <p class="small" data-nc-note>Deezer en Spotify vereisen een opgeslagen verklaring van niet-commercieel gebruik.</p>
      <fieldset data-commercial>
        <label class="catData"><input type="checkbox" name="deezer"${checked(k.deezer)}> Deezer gebruiken</label>
        <strong>Spotify · ${k.spotify?'ingesteld':'geen sleutels'}</strong>
        ${secret('spotify_id','Spotify Client ID')}${secret('spotify_secret','Spotify Client Secret')}
      </fieldset>
      ${k.spotify?'<label><input type="checkbox" name="dropS"> Spotify-sleutels verwijderen</label>':''}
      <button class="pri">Zoekdiensten bewaren</button></fieldset></form>`;
    gate(k.noncommercial);
    bind(right,async f=>{
      const val=(name:string)=>f.querySelector<HTMLInputElement>('[name='+name+']')!;
      const body:Record<string,string|boolean|number>={rev:k.rev,deezer:val('deezer').checked};
      if(val('dropY')?.checked)body.youtube_key='';
      else if(val('youtube_key').value)body.youtube_key=val('youtube_key').value;
      if(val('dropS')?.checked)body.spotify_id=body.spotify_secret='';
      else if(!f.querySelector<HTMLFieldSetElement>('[data-commercial]')!.disabled && (val('spotify_id').value||val('spotify_secret').value)){
        if(!val('spotify_id').value||!val('spotify_secret').value){toast('Vul beide Spotify-velden in.');return false}
        body.spotify_id=val('spotify_id').value;body.spotify_secret=val('spotify_secret').value;
      }
      return saved(await adm('PUT',providers,body));
    },loadKeys);
  }
  await loadIndex();
  if(root.isConnected)await loadKeys();
}
