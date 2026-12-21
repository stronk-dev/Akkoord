// Beheer → Inrichten → Spotify → Spotify koppelen per lid (DESIGN §7.0c): the
// switch, the number of seats Spotify allows and who uses one (name and
// dates only: never tokens, Spotify ids or anyone's playlists).
import {esc,copy,toast,modal,type ApiRes} from './core.ts';

interface Linked {name:string;linked_at:number;expires_at:number;ended_at?:number}
interface Cfg {rev:number;on:boolean;seats:number;ready:boolean;used:number;redirect:string;linked:Linked[]}
type Admin=<T=any>(method:string,path:string,body?:unknown)=>Promise<ApiRes<T>>;
const day=(t:number)=>new Date(t*1000).toLocaleDateString('nl-NL',{day:'numeric',month:'short',year:'numeric'});

export async function spotifyAdmin(box:HTMLElement,adm:Admin,saved:(r:ApiRes,ok?:string)=>boolean){
  const r=await adm<Cfg>('GET','/api/admin/spotify');
  if(!box.isConnected)return;
  if(!r.ok){box.textContent='Spotify-koppelingen niet bereikbaar.';return}
  const c=r.j,draw=()=>spotifyAdmin(box,adm,saved);
  box.innerHTML=`<h3>Spotify koppelen per lid</h3>
    <p class="small">Leden kunnen na het koppelen setlijsten en hun werklijst als privéafspeellijst bewaren, nummers uit Spotify toevoegen en met Premium hele nummers afspelen. Spotify laat een app in de persoonlijke vorm maar ${c.seats} accounts naast de eigenaar toe: voeg elk account toe bij User Management in het Spotify-dashboard. De eigenaar van de app moet Spotify Premium hebben; zonder Premium stopt ook het zoeken in Spotify. Alleen voor persoonlijk, niet-commercieel gebruik.</p>
    ${c.ready?'':'<p role="alert">Vul eerst de Spotify Client ID en Client Secret hierboven in.</p>'}
    <div class="admrow" data-spa-switch><b>${c.on?'Aan':'Uit'}</b><button ${c.on?'':'class="pri"'} data-spa-toggle>${c.on?'Uitzetten':'Aanzetten'}</button></div>
    <label class="catField">Plekken (Spotify staat er nu 5 toe)<input type="number" min="1" max="100" value="${c.seats}" data-spa-seats></label>
    <p class="small">Redirect-URI in je Spotify-app: <code data-spa-redirect>${esc(c.redirect)}</code> <button class="sm" data-spa-copy>Kopiëren</button></p>
    <p data-spa-used><b>Gekoppeld: ${c.used} van ${c.seats}</b></p>
    ${c.linked.length?`<ul class="small" data-spa-list>${c.linked.map(l=>`<li>${esc(l.name||'Iemand zonder band')} · ${l.ended_at?'verlopen op '+day(l.ended_at):'sinds '+day(l.linked_at)+', verloopt '+day(l.expires_at)}</li>`).join('')}</ul>`:''}
    <p class="small"><a href="https://developer.spotify.com/dashboard" target="_blank" rel="noopener noreferrer">Spotify-dashboard openen</a> · Wie ontkoppelt, maakt hier een plek vrij; haal het account dan ook uit User Management.</p>
    ${c.linked.length?'<div class="admrow"><button data-spa-all>Alle koppelingen verbreken</button></div>':''}`;
  const $=(s:string)=>box.querySelector<HTMLElement>(s);
  $('[data-spa-toggle]')!.onclick=async()=>{
    if(c.on&&c.linked.length&&!await modal({title:'Koppelen per lid uitzetten?',ok:'Uitzetten',note:'Alle Spotify-koppelingen van leden worden meteen gewist. De afspeellijsten blijven in hun eigen Spotify staan.'}))return;
    if(saved(await adm('PUT','/api/admin/spotify',{rev:c.rev,on:!c.on}),c.on?'Koppelen per lid staat uit.':'Koppelen per lid staat aan.'))await draw();
  };
  const seats=$('[data-spa-seats]') as HTMLInputElement;
  seats.onchange=async()=>{
    const n=Math.round(+seats.value);
    if(!(n>=1&&n<=100)){toast('Kies 1 tot 100 plekken.');return}
    if(saved(await adm('PUT','/api/admin/spotify',{rev:c.rev,seats:n}),'Plekken bewaard.'))await draw();
  };
  $('[data-spa-copy]')!.onclick=async()=>toast(await copy(c.redirect)?'Redirect-URI gekopieerd.':'Kopiëren lukte niet.',3000);
  const all=$('[data-spa-all]');
  if(all)all.onclick=async()=>{
    if(!await modal({title:'Alle Spotify-koppelingen verbreken?',ok:'Verbreken',note:'Gebruik dit als je de Spotify-app vervangt of stopt. Leden kunnen daarna opnieuw koppelen.'}))return;
    if(saved(await adm('POST','/api/admin/spotify/unlink-all',{}),'Alle koppelingen verbroken.'))await draw();
  };
}
