import { locale, t as uiText } from './i18n.ts';
// Beheer → Inrichten → Spotify → Spotify koppelen per lid (DESIGN §7.0c): the
// switch, the number of seats Spotify allows and who uses one (name and
// dates only: never tokens, Spotify ids or anyone's playlists).
import {t} from './i18n.ts';
import {esc,copy,toast,modal,type ApiRes} from './core.ts';

interface Slot {id:number;name:string;email:string}
interface Linked {name:string;linked_at:number;expires_at:number;ended_at?:number}
interface Cfg {rev:number;on:boolean;seats:number;ready:boolean;used:number;redirect:string;linked:Linked[]}
type Admin=<T=any>(method:string,path:string,body?:unknown)=>Promise<ApiRes<T>>;
const day=(t:number)=>new Date(t*1000).toLocaleDateString(locale(),{day:'numeric',month:'short',year:'numeric'});

export async function spotifyAdmin(box:HTMLElement,adm:Admin,saved:(r:ApiRes,ok?:string)=>boolean){
  const r=await adm<Cfg>('GET','/api/admin/spotify');
  if(!box.isConnected)return;
  if(!r.ok){box.textContent=uiText('uiBeheer.spotifyKoppelingenNietBereikbaar');return}
  const c=r.j,draw=()=>spotifyAdmin(box,adm,saved);
  box.innerHTML=`<h3>${uiText('uiBeheer.spotifyKoppelenPerLid2')}</h3>
    <p class="small">${esc(t('slot.features'))}</p>
    <p class="small">${esc(t('slot.limit'))} <a href="https://developer.spotify.com/dashboard" target="_blank" rel="noopener noreferrer">${esc(t('slot.dashboard'))}</a></p>
    <div data-spa-requests hidden></div>
    ${c.ready?'':`<p role="alert">${uiText('uiBeheer.vulEerstDeSpotifyClient')}</p>`}
    <div class="admrow" data-spa-switch><b>${c.on?uiText('common.on'):uiText('firstday.off')}</b><button ${c.on?'':'class="pri"'} data-spa-toggle>${c.on?'Uitzetten':'Aanzetten'}</button></div>
    <label class="catField">${esc(t('slot.seats'))}<input type="number" min="1" max="100" value="${c.seats}" data-spa-seats></label>
    <p class="small">${uiText('uiBeheer.redirectURIInJeSpotify')} <code data-spa-redirect>${esc(c.redirect)}</code> <button class="sm" data-spa-copy>${uiText('gigsub.copy')}</button></p>
    <p data-spa-used><b>${uiText('uiBeheer.gekoppeld')} ${c.used} ${uiText('uiBeheer.van')} ${c.seats}</b></p>
    ${c.linked.length?`<ul class="small" data-spa-list>${c.linked.map(l=>`<li>${esc(l.name||uiText('uiBeheer.iemandZonderBand'))} · ${l.ended_at?'verlopen op '+day(l.ended_at):'sinds '+day(l.linked_at)+', verloopt '+day(l.expires_at)}</li>`).join('')}</ul>`:''}
    <p class="small">${uiText('uiBeheer.wieOntkoppeltMaaktHierEen')}</p>
    ${c.linked.length?`<div class="admrow"><button data-spa-all>${uiText('uiBeheer.alleKoppelingenVerbreken')}</button></div>`:''}`;
  const $=(s:string)=>box.querySelector<HTMLElement>(s);
  $('[data-spa-toggle]')!.onclick=async()=>{
    if(c.on&&(c.linked.length||$('[data-spa-done]'))&&!await modal({title:uiText('uiBeheer.koppelenPerLidUitzetten'),ok: uiText('copy.disable'),note:esc(t('slot.disable'))}))return;
    if(saved(await adm('PUT','/api/admin/spotify',{rev:c.rev,on:!c.on}),c.on?uiText('uiBeheer.koppelenPerLidStaatUit'):uiText('uiBeheer.koppelenPerLidStaatAan')))await draw();
  };
  const seats=$('[data-spa-seats]') as HTMLInputElement;
  seats.onchange=async()=>{
    const n=Math.round(+seats.value);
    if(!(n>=1&&n<=100)){toast(uiText('uiBeheer.kies1Tot100Plekken'));return}
    if(saved(await adm('PUT','/api/admin/spotify',{rev:c.rev,seats:n}),uiText('copy.seatsSaved')))await draw();
  };
  $('[data-spa-copy]')!.onclick=async()=>toast(await copy(c.redirect)?uiText('uiBeheer.redirectURIGekopieerd'):uiText('uiBeheer.kopierenLukteNiet'),3000);
  const all=$('[data-spa-all]');
  if(all)all.onclick=async()=>{
    if(!await modal({title:uiText('uiBeheer.alleSpotifyKoppelingenVerbreken'),ok: uiText('copy.disconnect'),note:uiText('uiBeheer.gebruikDitAlsJeDe')}))return;
    if(saved(await adm('POST','/api/admin/spotify/unlink-all',{}),uiText('uiBeheer.alleKoppelingenVerbroken')))await draw();
  };
  if(!c.on)return;
  // Fetch addresses only on the Spotify administration page, never in the
  // general server overview. A replaced panel must not receive a late response.
  const list=$('[data-spa-requests]')!;
  const slots=await adm<Slot[]>('GET','/api/admin/spotify/slots');
  if(!list.isConnected)return;
  if(!slots.ok){list.hidden=false;list.textContent=t('slot.error');return}
  if(!slots.j.length)return;
  const full=c.used>=c.seats;
  list.hidden=false;
  list.innerHTML=`<h4>${esc(t('slot.heading'))}</h4>
    <p class="small">${esc(t('slot.explain'))}</p>${full?`<p role="status">${esc(t('slot.capacity'))}</p>`:''}
    ${slots.j.map(x=>`<div class="admrow" data-spa-request><span style="min-width:0;overflow-wrap:anywhere"><b>${esc(x.name)}</b><br>${esc(x.email)}</span>
      <button data-spa-done="${x.id}" aria-label="${esc(t('slot.done')+' · '+x.name)}"${full?' disabled':''}>${esc(t('slot.done'))}</button></div>`).join('')}`;
  for(const b of list.querySelectorAll<HTMLButtonElement>('[data-spa-done]')) b.onclick=async()=>{
    b.disabled=true;
    const result=await adm('POST',`/api/admin/spotify/slots/${b.dataset.spaDone}/ready`,{});
    if(result.ok||result.status===404)b.closest('[data-spa-request]')?.remove();
    if(result.status===409)toast(t('slot.capacity'));
    else saved(result,t('slot.saved'));
    if(box.isConnected)await draw();
  };
}
