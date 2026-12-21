import { t } from './i18n.ts';
import { api, app, esc } from './core.ts';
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

// Offer the missing fields in place. The normal card editor retains its
// bands, levels, picture, sample and longer introduction.
export async function cardLine():Promise<string> {
  const [r]=await Promise.all([profile(),loadRegions()]);
  if(!r.ok)return '';
  const c=r.j.card;
  if(c.instruments.length&&c.region)return '';
  return `<fieldset class="rsCard"><legend>${t('firstday.musician')}</legend>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px">
    ${!c.instruments.length?`<label class="small">${t('firstcard.instruments')}<input style="width:100%" name="cardInstrument" maxlength="30"></label>`:''}
    ${!c.region?`<label class="small">${t('firstsub.region')}<select style="width:100%" name="cardRegion">${regionOptions('')}</select></label>`:''}
    </div></fieldset>`;
}

export async function saveCardLine(form:HTMLFormElement):Promise<boolean> {
  const account=app.me?.account;
  const r=await profile();
  if(!r.ok||!account||account!==app.me?.account||!form.isConnected)return false;
  const c=r.j.card;
  if(c.id&&!c.on)return false;
  const values=new FormData(form);
  const instrument=String(values.get('cardInstrument')??'').trim();
  const region=String(values.get('cardRegion')??'');
  // Never overwrite a simultaneous profile edit or reactivate a card
  // someone deliberately turned off. Creating a first card is explicit
  // in the release button and the notice above it.
  if(c.on&&(!instrument||c.instruments.length)&&(!region||c.region))return true;
  if(!c.instruments.length&&instrument)c.instruments=[instrument];
  if(!c.region)c.region=region;
  const saved=await api('PUT','/api/me/muzikantkaart',{...c,on:true});
  return saved.ok&&account===app.me?.account;
}
