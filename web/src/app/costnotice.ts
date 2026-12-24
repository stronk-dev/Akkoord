import { t as uiText } from './i18n.ts';
// Event and Pot forms share the same check. A repeated cost can be real,
// so let the musician confirm it rather than silently dropping a receipt.
import { esc } from './core.ts';
import { euro, parseEuro, sameCost, type EventCost } from './potmoney.ts';

export const costNotice=`<div class="potwide" data-cost-note hidden>
  <div role="status" aria-live="polite"></div>
  <label class="check" hidden><input type="checkbox" data-cost-confirm> ${uiText('uiBand.tochApartBoeken')}</label>
</div>`;

export function warnCost(form:HTMLFormElement,costs:EventCost[],list=false){
  const note=form.querySelector<HTMLElement>('[data-cost-note]');
  if(!note)return;
  const value=(name:string)=>form.querySelector<HTMLInputElement>(`[name=${name}]`)?.value??'';
  const match=sameCost(costs,value('description'),parseEuro(value('amount')));
  const confirm=note.querySelector<HTMLInputElement>('[data-cost-confirm]')!;
  const key=match?`${match.ledger}-${match.id}`:'';
  if(confirm.dataset.key!==key){confirm.checked=false;confirm.dataset.key=key}
  confirm.required=!!match;
  confirm.closest('label')!.hidden=!match;
  const line=(c:EventCost)=>`${esc(c.description||uiText('uiLiedjes.kosten'))} · ${euro(c.amount)} · ${c.ledger==='pot'?uiText('uiBand.inDePot'):uiText('uiBand.inWieBetaaldeWat')}`;
  const message=match?`<b>${uiText('uiBand.staatDitErAl')}</b> ${line(match)}`:
    list&&costs.length?`<b>${uiText('uiBand.alBijDezeAvond')}</b><ul>${costs.map(c=>`<li>${line(c)}</li>`).join('')}</ul>`:'';
  note.hidden=!message;
  const region=note.querySelector('[role=status]')!;
  if(region.innerHTML!==message)region.innerHTML=message;
}
