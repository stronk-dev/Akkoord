import { locale, t as uiText } from './i18n.ts';
// Beheer → Inrichten → Spotify → Spotify koppelen per lid (DESIGN §7.0c): the
// switch, the app's access at Spotify (Persoonlijk: the seats its user list
// allows; Business: anyone), who uses a link (name and dates only: never
// tokens, Spotify ids or anyone's playlists) and whom Spotify refused, and why.
import {t} from './i18n.ts';
import {esc,copy,toast,modal,type ApiRes} from './core.ts';

interface Slot {id:number;name:string;email:string}
interface Linked {name:string;linked_at:number;expires_at:number;ended_at?:number}
interface Refused {name:string;reason:'plek'|'refused'|'premium'|'consent';at:number}
interface Cfg {rev:number;on:boolean;seats:number;tier:'personal'|'business';tier_at?:number;ready:boolean;used:number;redirect:string;linked:Linked[];refused:Refused[];owner_lapsed_at?:number;key_lost?:string[];app_refused?:boolean}
// What a lost provider.key no longer opens (providerkey.go), in the admin's words.
const LOST:Record<string,()=>string>={spotify:()=>uiText('provkey.spotify'),frameworks:()=>uiText('provkey.frameworks'),mail:()=>uiText('provkey.mail'),links:()=>uiText('provkey.links')};
const REASON:Record<Refused['reason'],string>={plek:'slot.reasonPlek',refused:'slot.reasonRefused',premium:'slot.reasonPremium',consent:'slot.reasonConsent'};
type Admin=<T=any>(method:string,path:string,body?:unknown)=>Promise<ApiRes<T>>;
const day=(t:number)=>new Date(t*1000).toLocaleDateString(locale(),{day:'numeric',month:'short',year:'numeric'});

export async function spotifyAdmin(box:HTMLElement,adm:Admin,saved:(r:ApiRes,ok?:string)=>boolean){
  const r=await adm<Cfg>('GET','/api/admin/spotify');
  if(!box.isConnected)return;
  if(!r.ok){box.textContent=uiText('uiBeheer.spotifyKoppelingenNietBereikbaar');return}
  const c=r.j,draw=()=>spotifyAdmin(box,adm,saved),biz=c.tier==='business';
  // Business is the administrator's word for what Spotify approved; when
  // Spotify still refuses accounts for the user list after that choice, say
  // so here rather than show Business as fact (rule 7).
  const stale=biz?c.refused.filter(x=>x.reason==='plek'&&x.at>=(c.tier_at??0)).map(x=>x.at).sort((a,b)=>a-b)[0]:0;
  const tier=(v:'personal'|'business',label:string,hint:string)=>`<label class="spatier"><input type="radio" name="spaTier" value="${v}"${c.tier===v?' checked':''} data-spa-tier>
    <span><b>${esc(t(label))}</b><br><span class="small">${esc(t(hint))}</span></span></label>`;
  box.innerHTML=`<h3>${uiText('uiBeheer.spotifyKoppelenPerLid2')}</h3>
    <p class="small" data-spa-features>${esc(t(biz?'slot.featuresBusiness':'slot.features'))}</p>
    <p class="small" data-spa-limit>${esc(t(biz?'slot.limitBusiness':'slot.limit'))} <a href="https://developer.spotify.com/dashboard" target="_blank" rel="noopener noreferrer">${esc(t('slot.dashboard'))}</a></p>
    ${c.owner_lapsed_at?`<p role="alert" data-spa-owner>${esc(t('slot.ownerLapsed',{date:day(c.owner_lapsed_at)}))}</p>`:''}
    ${stale?`<p role="alert" data-spa-stale>${esc(t('slot.businessStale',{date:day(stale)}))}</p>`:''}
    <div data-spa-requests hidden></div>
    ${c.key_lost?.length?`<div class="admworkerhint warn" role="alert" data-spa-key-lost><p><strong>${uiText('provkey.title')}</strong></p><p class="small">${uiText('provkey.lead',{what:esc(c.key_lost.map(x=>LOST[x]?.()||x).join(', '))})}</p><p class="small">${uiText('provkey.back')}<br><code class="admpath">akkoord admin backup restore-keys -key &lt;${esc(uiText('recsheet.argFile'))}&gt; -to &lt;${esc(uiText('provkey.argDir'))}&gt;</code></p><p class="small">${uiText('provkey.again')}</p></div>`:''}
    ${c.app_refused?`<p role="alert" data-spa-app-refused>${uiText('provkey.appRefused')}</p>`:''}
    ${c.ready?'':`<p role="alert">${uiText('uiBeheer.vulEerstDeSpotifyClient')}</p>`}
    <div class="admrow" data-spa-switch><b>${c.on?uiText('common.on'):uiText('firstday.off')}</b><button ${c.on?'':'class="pri"'} data-spa-toggle>${c.on?'Uitzetten':'Aanzetten'}</button></div>
    <fieldset class="spatiers" data-spa-tiers><legend>${esc(t('slot.tier'))}</legend>
      ${tier('personal','slot.tierPersonal','slot.tierPersonalHint')}${tier('business','slot.tierBusiness','slot.tierBusinessHint')}</fieldset>
    ${biz?'':`<label class="catField">${esc(t('slot.seats'))}<input type="number" min="1" max="100" value="${c.seats}" data-spa-seats></label>`}
    <p class="small">${uiText('uiBeheer.redirectURIInJeSpotify')} <code data-spa-redirect>${esc(c.redirect)}</code> <button class="sm" data-spa-copy>${uiText('gigsub.copy')}</button></p>
    <p data-spa-used><b>${biz?esc(t('slot.linkedCount',{n:c.used})):uiText('beheer.spLinkedOf', {used: c.used, seats: c.seats})}</b></p>
    ${!biz&&c.used>c.seats?`<p role="status" class="small" data-spa-over>${esc(t('slot.overSeats'))}</p>`:''}
    ${c.linked.length?`<ul class="small" data-spa-list>${c.linked.map(l=>`<li>${esc(l.name||uiText('uiBeheer.iemandZonderBand'))} · ${esc(l.ended_at?uiText('beheer.spExpiredOn', {day: day(l.ended_at)}):uiText('beheer.spSince', {since: day(l.linked_at), expires: day(l.expires_at)}))}</li>`).join('')}</ul>`:''}
    <p class="small">${uiText('uiBeheer.wieOntkoppeltMaaktHierEen')}</p>
    ${c.linked.length?`<div class="admrow"><button data-spa-all>${uiText('uiBeheer.alleKoppelingenVerbreken')}</button></div>`:''}
    ${c.refused.length?`<h4>${esc(t('slot.refusedHeading'))}</h4><p class="small">${esc(t('slot.refusedExplain'))}</p>
      <ul class="small" data-spa-refused>${c.refused.map(x=>`<li data-reason="${esc(x.reason)}">${esc(x.name||uiText('uiBeheer.iemandZonderBand'))} · ${esc(t(REASON[x.reason]))} · ${esc(t('slot.refusedOn',{date:day(x.at)}))}</li>`).join('')}</ul>`:''}`;
  if(!document.getElementById('spaStyle'))document.head.insertAdjacentHTML('beforeend',`<style id="spaStyle">
    #admSpotify .spatiers{border:0;padding:0;margin:.6em 0;display:grid;gap:.4em}#admSpotify .spatiers legend{font-weight:600;padding:0;margin-bottom:.2em}
    #admSpotify .spatier{display:flex;gap:.6em;align-items:flex-start;min-width:0;overflow-wrap:anywhere}#admSpotify .spatier input{flex:none;width:auto;height:auto;min-height:0;margin:.2em 0 0}</style>`);
  const $=(s:string)=>box.querySelector<HTMLElement>(s);
  $('[data-spa-toggle]')!.onclick=async()=>{
    if(c.on&&(c.linked.length||$('[data-spa-done]'))&&!await modal({title:uiText('uiBeheer.koppelenPerLidUitzetten'),ok: uiText('copy.disable'),note:esc(t('slot.disable'))}))return;
    if(saved(await adm('PUT','/api/admin/spotify',{rev:c.rev,on:!c.on}),c.on?uiText('uiBeheer.koppelenPerLidStaatUit'):uiText('uiBeheer.koppelenPerLidStaatAan')))await draw();
  };
  for(const radio of box.querySelectorAll<HTMLInputElement>('[data-spa-tier]')) radio.onchange=async()=>{
    const next=radio.value as Cfg['tier'];
    if(next===c.tier)return;
    if(next==='business'&&!await modal({title:t('slot.tierConfirm'),ok:t('slot.tierOk'),note:esc(t('slot.tierConfirmNote'))})){await draw();return}
    if(saved(await adm('PUT','/api/admin/spotify',{rev:c.rev,tier:next==='business'?'business':''}),t('slot.tierSaved')))await draw();
  };
  const seats=$('[data-spa-seats]') as HTMLInputElement|null;
  if(seats)seats.onchange=async()=>{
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
  if(!c.on||biz)return; // Business: nobody asks for a place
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
