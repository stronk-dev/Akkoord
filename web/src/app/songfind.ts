import { t as uiText, uiAttribute } from './i18n.ts';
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
    uiText('uiLiedjes.lokaleCatalogusNietBereikbaar'):uiText('uiLiedjes.geenVerbindingMetDeMuziekcatalogi')]};
}

export function linkFields(ctx:FindContext){
  const q=encodeURIComponent([ctx.current?.title,ctx.current?.artist].filter(Boolean).join(' '));
  return `<section class="linkpop" id="imLinks">
    <form><label for="lpUrl">${ctx.current?uiText('uiLiedjes.linkToevoegen'):uiText('uiLiedjes.beginMetEenLink')}</label>
      <div class="row"><input type="url" id="lpUrl" placeholder="${uiAttribute('uiLiedjes.plakEenLink')}" maxlength="2048" required>
      <button class="pri" id="lpSubmit">${ctx.linksOnly?uiText('uiLiedjes.bewaarEnSpeel'):ctx.current?uiText('firstbook.add'):uiText('songs.addLookup')}</button></div>
      <div class="small" role="status" id="lpHint"></div>
    </form>
    ${ctx.current?`<details><summary>${uiText('uiLiedjes.zelfZoekenInEenNieuw')}</summary><div class="row">
      <a target="_blank" rel="noopener noreferrer" href="https://music.youtube.com/search?q=${q}">${uiText('uiLiedjes.youtubeMusic')}</a>
      <a target="_blank" rel="noopener noreferrer" href="https://open.spotify.com/search/${q}">${uiText('uiLiedjes.spotify')}</a>
      <a target="_blank" rel="noopener noreferrer" href="https://www.youtube.com/results?search_query=${q}">${uiText('uiLiedjes.youtube')}</a>
      ${ctx.karaoke||''}</div></details>`:''}
  </section>`;
}

export function bindLinks(panel:HTMLElement,ctx:FindContext,search:(url:string)=>void){
  const inp=panel.querySelector<HTMLInputElement>('#lpUrl')!,hint=panel.querySelector<HTMLElement>('#lpHint')!;
  const label=()=>ctx.attach?uiText('uiLiedjes.dezeLinkWordtBijHet'):uiText('uiLiedjes.youtubeEnSpotifyAlleenDe');
  function update(){
    const raw=inp.value.trim(),url=safeURL(raw),provider=mediaOf(url)?.kind;
    hint.textContent=!raw?label():!url?uiText('copy.https'):
      (provider==='youtube'?'YouTube':provider==='spotify'?'Spotify':new URL(url).hostname)+' · '+label();
  }
  inp.oninput=update;update();
  panel.querySelector('form')!.onsubmit=e=>{
    e.preventDefault();
    const url=safeURL(inp.value.trim());
    if(!url){update();return}
    if(!ctx.attach){
      if(trackURL(url))search(trackURL(url));
      else hint.textContent=uiText('uiLiedjes.plakEenYouTubeVideoOf');
      return;
    }
    const known=(ctx.current?.meta.link||'').split('\n');
    if(known.some(l=>l===url||trackURL(l)&&trackURL(l)===trackURL(url))){hint.textContent=uiText('uiLiedjes.dezeLinkStaatErAl');return}
    try{ctx.attach(url);panel.closest('dialog')?.close()}catch(e){hint.textContent=(e as Error).message}
  };
  return (hit:Hit)=>{
    // Meespelen plays YouTube and Spotify; a Deezer link only opens Deezer.
    const urls=linksFor(hit,ctx.current?.meta.link).filter(u=>mediaOf(u));
    inp.value=urls[0]||'';
    hint.textContent=urls.length?hit.artist+' · '+hit.title:uiText('uiLiedjes.geenNieuweAfspeellinkGevondenZoek');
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
