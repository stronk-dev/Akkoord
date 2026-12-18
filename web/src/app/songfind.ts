import {api,esc} from './core.ts';
import {trackURL,linksFor,safeURL,coverURL,deezerID,type Hit,type Progression,type Selection} from '../song/discovery.ts';
import {mediaOf} from '../song/media.ts';
import {parseChord} from '../song/chord.ts';
import type {Song} from '../song/parse.ts';

export interface FindContext {
  current?:Song;
  linksOnly?:boolean;
  attach?:(url:string)=>void;
  karaoke?:string;
}
export interface ResponseList {results:Hit[];warnings?:string[];charts?:Progression[]}
export async function discover(data:object,local=false):Promise<ResponseList>{
  const r=await api<ResponseList>('POST',local?'/api/catalogue/search':'/api/song-lookup',data,true);
  return r.ok && r.j ? {...r.j,results:r.j.results||[]} : {results:[],warnings:[local?
    'Lokale catalogus niet bereikbaar.':'Geen verbinding met de muziekcatalogi. Je kunt zelf een link plakken.']};
}

export function linkFields(ctx:FindContext){
  const q=encodeURIComponent([ctx.current?.title,ctx.current?.artist].filter(Boolean).join(' '));
  return `<section class="linkpop" id="imLinks">
    <form><label for="lpUrl">${ctx.current?'Link toevoegen':'Begin met een link'}</label>
      <div class="row"><input type="url" id="lpUrl" placeholder="Plak een link" maxlength="2048" required>
      <button class="pri" id="lpSubmit">${ctx.linksOnly?'Bewaar en speel':ctx.current?'Toevoegen':'Opzoeken'}</button></div>
      <div class="small" role="status" id="lpHint"></div>
    </form>
    ${ctx.current?`<details><summary>Zelf zoeken in een nieuw tabblad</summary><div class="row">
      <a target="_blank" rel="noopener noreferrer" href="https://music.youtube.com/search?q=${q}">YouTube Music ↗</a>
      <a target="_blank" rel="noopener noreferrer" href="https://open.spotify.com/search/${q}">Spotify ↗</a>
      <a target="_blank" rel="noopener noreferrer" href="https://www.youtube.com/results?search_query=${q}">YouTube ↗</a>
      ${ctx.karaoke||''}</div></details>`:''}
  </section>`;
}

export function bindLinks(panel:HTMLElement,ctx:FindContext,search:(url:string)=>void){
  const inp=panel.querySelector<HTMLInputElement>('#lpUrl')!,hint=panel.querySelector<HTMLElement>('#lpHint')!;
  const label=()=>ctx.attach?'Deze link wordt bij het liedje bewaard.':'YouTube en Spotify · alleen de video- of trackcode gaat naar de zoekdienst.';
  function update(){
    const raw=inp.value.trim(),url=safeURL(raw),provider=mediaOf(url)?.kind;
    hint.textContent=!raw?label():!url?'Plak een volledige link die begint met https://':
      (provider==='youtube'?'YouTube':provider==='spotify'?'Spotify':new URL(url).hostname)+' · '+label();
  }
  inp.oninput=update;update();
  panel.querySelector('form')!.onsubmit=e=>{
    e.preventDefault();
    const url=safeURL(inp.value.trim());
    if(!url){update();return}
    if(!ctx.attach){
      if(trackURL(url))search(trackURL(url));
      else hint.textContent='Plak een YouTube-video of Spotify-nummer, of zoek op artiest en titel.';
      return;
    }
    const known=(ctx.current?.meta.link||'').split('\n');
    if(known.some(l=>l===url||trackURL(l)&&trackURL(l)===trackURL(url))){hint.textContent='Deze link staat er al.';return}
    try{ctx.attach(url);panel.closest('dialog')?.close()}catch(e){hint.textContent=(e as Error).message}
  };
  return (hit:Hit)=>{
    // Meespelen plays YouTube and Spotify; a Deezer link only opens Deezer.
    const urls=linksFor(hit,ctx.current?.meta.link).filter(u=>mediaOf(u));
    inp.value=urls[0]||'';
    hint.textContent=urls.length?hit.artist+' · '+hit.title:'Geen nieuwe afspeellink gevonden. Zoek zelf of plak een link.';
    for(const url of urls){
      const b=document.createElement('button');b.type='button';b.className='sm';
      b.textContent=mediaOf(url)?.kind==='youtube'?'YouTube':'Spotify';
      b.onclick=()=>{inp.value=url;update();inp.focus()};
      hint.append(' ',b);
    }
    inp.focus();
  };
}

export function choices(box:HTMLElement,sel:Selection|undefined,current?:Song){
  box.replaceChildren();box.hidden=true;
  const links:string[]=[];let cover='';
  if(sel){
    const {hit}=sel;
    const art=hit.art&&/^data:image\/jpeg;base64,[\w+/=]+$/.test(hit.art)?hit.art:'';
    const url=coverURL(hit.cover||'');
    const options=linksFor(hit,current?.meta.link);
    if(url&&!current?.meta.cover)options.push(url);
    if(options.length||art||hit.album){
      box.hidden=false;
      box.innerHTML=`<div class="imRelease">${art?`<img alt="" width="58" height="58" src="${esc(art)}">`:''}
        <div><strong>${esc(hit.album||hit.title)}</strong><div class="small">${esc([hit.artist,hit.year,hit.source].filter(Boolean).join(' · '))}</div></div></div>
        ${options.length?'<div class="imExtras"></div>':''}`;
      for(const value of options){
        const provider=mediaOf(value)?.kind;
        const label=document.createElement('label'),check=document.createElement('input');
        check.type='checkbox';check.name='source';check.value=value;
        label.append(check,provider==='youtube'?'YouTube':provider==='spotify'?'Spotify':deezerID(value)?'Deezer':'Hoeslink · Cover Art Archive');
        const view=document.createElement('a');view.href=value;view.target='_blank';view.rel='noreferrer noopener';view.textContent='Bekijk ↗';
        const row=document.createElement('div');row.append(label,view);
        box.querySelector('.imExtras')!.append(row);
      }
    }
  }
  return ()=>{
    links.length=0;cover='';
    for(const el of box.querySelectorAll<HTMLInputElement>('input:checked')){
      if(coverURL(el.value))cover=el.value;else links.push(el.value);
    }
    return {links,cover};
  };
}

// A source without timing must never claim a beat or a lyric position.
// Keep the chart separate from existing sections, repeats and hand-set grips.
export function progressionBody(p:Progression){
  const symbols=p.chords.map(c=>c.trim());
  if(!symbols.length||symbols.length>4096||symbols.some(c=>/\s/.test(c)||!parseChord(c)))return '';
  const lines:string[]=[];
  for(let i=0;i<symbols.length;i+=8)lines.push(symbols.slice(i,i+8).join('  '));
  return `Chord source: ${[p.source,p.id,p.license].join(' · ').replace(/\s+/g,' ')}\n[Schema]\n${lines.join('\n')}\n`;
}
