import {api,esc} from './core.ts';
import {trackURL,linksFor,safeURL,type Hit,type Progression} from '../song/discovery.ts';
import {mediaOf} from '../song/media.ts';
import {parseChord} from '../song/chord.ts';
import type {Song} from '../song/parse.ts';

export interface FindContext {
  current?:Song;
  linksOnly?:boolean;
  attach?:(url:string)=>void;
  karaoke?:string;
}
export interface ResponseList {chart_note?:string;results:Hit[];warnings?:string[];charts?:Progression[]}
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

// A source without timing must never claim a beat or a lyric position.
// Keep the chart separate from existing sections, repeats and hand-set grips.
export function progressionBody(p:Progression){
  const symbols=p.chords.map(c=>c.trim());
  if(!symbols.length||symbols.length>4096||symbols.some(c=>/\s/.test(c)||!parseChord(c)))return '';
  const lines:string[]=[];
  for(let i=0;i<symbols.length;i+=8)lines.push(symbols.slice(i,i+8).join('  '));
  return `Chord source: ${[p.source,p.id,p.license].join(' · ').replace(/\s+/g,' ')}\n[Schema]\n${lines.join('\n')}\n`;
}
