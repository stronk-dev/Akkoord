import { t } from './i18n.ts';
import { api, app, esc, suggestedInstruments } from './core.ts';
import { icon } from './icons.ts';
import { startRelease } from './releases.ts';
import { loadRegions, regionOptions } from './regions.ts';

export const demoButton = (label:string) => `<div class="row"><button type="button" class="pri" data-demo>${icon('send')} ${esc(label)}</button></div>`;

export function bindDemo(root:HTMLElement) {
  const button=root.querySelector<HTMLButtonElement>('[data-demo]');
  if(button)button.onclick=()=>void startRelease(button,true);
}

interface Card { id?:number; on:boolean; name:string; instruments:string[]; region:string }
const profile=()=>api<{card:Card}>('GET','/api/me/muzikantkaart',undefined,true);

// Offer the missing fields in place. The instruments start from what the person
// already said they play (Jij in {band}), never asked a second time (P0-30).
// The normal card editor retains its bands, levels, picture, sample and longer
// introduction.
export async function cardLine():Promise<string> {
  const [r]=await Promise.all([profile(),loadRegions()]);
  if(!r.ok)return '';
  const c=r.j.card;
  const consent=c.id&&!c.on?`<label class="check"><input type="checkbox" name="showCard" value="${c.id}" data-name="${esc(c.name)}" autocomplete="off">${t('firstcard.show')} · ${esc(c.name)}</label>`:'';
  if(c.instruments?.length&&c.region)return consent;
  return `<fieldset class="rsCard"><legend>${t('firstday.musician')}</legend>${consent}
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px">
    ${!c.instruments?.length?`<label class="small">${t('firstcard.instruments')}<input style="width:100%" name="cardInstrument" maxlength="60" value="${esc(suggestedInstruments().slice(0,3).join(', '))}"></label>`:''}
    ${!c.region?`<label class="small">${t('firstsub.region')}<select style="width:100%" name="cardRegion">${regionOptions('')}</select></label>`:''}
    </div></fieldset>`;
}

export async function saveCardLine(form:HTMLFormElement,newCard?:string):Promise<boolean> {
  const account=app.me?.account;
  const r=await profile();
  if(!r.ok||!account||account!==app.me?.account||!form.isConnected)return false;
  const c=r.j.card;
  const consent=form.querySelector<HTMLInputElement>('[name=showCard]');
  if(c.id&&!c.on&&(!consent?.checked||consent.value!==String(c.id)||consent.dataset.name!==c.name))return false;
  // A card removed in another tab requires fresh consent to create it.
  if(!c.id&&(consent||!newCard||newCard!==c.name))return false;
  const values=new FormData(form);
  const instrument=String(values.get('cardInstrument')??'').trim();
  const region=String(values.get('cardRegion')??'');
  // Re-read before filling gaps, keeping any new details from another tab.
  if(c.on&&(!instrument||c.instruments?.length)&&(!region||c.region))return true;
  // Filled in from what the person plays (P0-30), visible and editable before it is sent.
  if(!c.instruments?.length&&instrument)c.instruments=[...new Set(instrument.split(',').map(x=>x.trim()).filter(Boolean))].slice(0,12);
  if(!c.region)c.region=region;
  const saved=await api('PUT','/api/me/muzikantkaart',{...c,on:true});
  if(!saved.ok||account!==app.me?.account)return false;
  if(app.me)app.me.card_instruments=c.instruments; // no band: the grips follow the card (P0-30)
  document.getElementById('mkForm')?.dispatchEvent(new CustomEvent('demo-card',{detail:c}));
  return true;
}
