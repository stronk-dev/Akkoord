import { locale, t as uiText } from './i18n.ts';
import { t as pubText } from './i18n.ts';
// Only a successful creation returns the bearer URL. Reopening the share
// sheet lets the owner revoke links without ever fetching that URL again.
import { api, arm, copy, esc } from './core.ts';
import type { Release } from './releases.ts';

interface Link { id: number; created: number; expires: number; left: number }
interface Limits { days: number; plays: number }
interface Links { links: Link[]; caps: Limits; reason?: string }

export async function previewLinks(box: HTMLElement, x: Release, issue = false) {
  const path = `/api/${x.card ? 'me' : 'band'}/releases/secret-links/${x.id}`;
  const r = await api<Links>('GET', path);
  if (!box.isConnected) return;
  if (!r.ok) { box.textContent = uiText('uiOpnames.geheimeLinksLadenLuktNu'); return }
  const { caps, links, reason } = r.j;
  const date = (s: number) => new Date(s*1000).toLocaleString(locale(), { dateStyle:'short', timeStyle:'short' });
  box.innerHTML = `<h3>${uiText('uiOpnames.priveLatenLuisteren')}</h3>
    ${reason ? `<p class="small">${esc(reason)}</p>` : `<p class="small">${pubText('publish.secret')}</p>
    <button type="button" data-secret-create></button>
    <details><summary>${uiText('publish.limits')}</summary>
    <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px">
      <label class="dlgf"><span>${uiText('uiOpnames.dagenGeldig')}</span><input type="number" inputmode="numeric" min="1" max="${caps.days}" name="days" required value="${Math.min(14,caps.days)}"></label>
      <label class="dlgf"><span>${uiText('uiOpnames.luisterbeurten')}</span><input type="number" inputmode="numeric" min="1" max="${caps.plays}" name="plays" required value="${Math.min(20,caps.plays)}"></label>
    </div></details>`}
    <div data-issued></div><div role="status" class="small"></div><div data-links></div>`;
  const message = box.querySelector<HTMLElement>('[role=status]')!;
  const issued = box.querySelector<HTMLElement>('[data-issued]')!;
  const create = box.querySelector<HTMLButtonElement>('[data-secret-create]');
  const draw = () => {
    const list = box.querySelector<HTMLElement>('[data-links]')!;
    list.style.maxHeight='15rem';
    list.style.overflowY='auto';
    list.innerHTML = links.map(l => `<div class="row" style="flex-wrap:wrap;margin-top:8px">
      <span class="small">${uiText('talk.fmtLink')} ${l.id} · ${l.left ? `${l.left}${uiText('uiOpnames.overTot')} ${date(l.expires)}` : uiText('publish.used')}</span>
      <button class="sm" type="button" data-revoke="${l.id}">${uiText('publish.revoke',{id:l.id})}</button></div>`).join('');
    for (const b of list.querySelectorAll<HTMLButtonElement>('[data-revoke]')) {
      b.onclick = () => arm(b,uiText('uiAgenda.echtIntrekken'),async () => {
        b.disabled = true;
        const id = Number(b.dataset.revoke);
        const res = await api('DELETE', `${path}/${id}`);
        if (!res.ok) { b.disabled=false; message.textContent=uiText('uiOpnames.intrekkenLuktNuNietProbeer'); return }
        links.splice(links.findIndex(l=>l.id===id),1);
        if (issued.dataset.id===String(id)) {
          issued.replaceChildren();
          if (create) create.hidden=box.querySelector('details')!.hidden=false;
          for (const input of box.querySelectorAll<HTMLInputElement>('input[type=number]')) input.disabled=false;
        }
        draw();
        message.textContent=uiText('publish.revoked',{id});
        (create && !create.hidden ? create : box.querySelector<HTMLButtonElement>('[data-secret-copy],[data-revoke]'))?.focus();
      });
    }
  };
  draw();
  if (!create) return;
  const days = box.querySelector<HTMLInputElement>('[name=days]')!;
  const plays = box.querySelector<HTMLInputElement>('[name=plays]')!;
  const limits = box.querySelector('details')!;
  const label = () => { create.textContent = uiText('uiOpnames.geheimeLinkMaken', {days:days.value, plays:plays.value}) };
  days.oninput = plays.oninput = label;
  label();
  create.onclick = async () => {
    if (!days.validity.valid || !plays.validity.valid) {
      limits.open = true;
      (days.validity.valid ? plays : days).reportValidity();
      return;
    }
    create.disabled=true;
    const res = await api<{link:Link;path:string}>('POST',path,{days:days.valueAsNumber,plays:plays.valueAsNumber});
    create.disabled=false;
    if (!res.ok) { message.textContent=uiText('uiOpnames.deLinkIsNietGemaakt'); return }
    const { link, path:address }=res.j;
    links.unshift(link);
    days.disabled=plays.disabled=true;
    create.hidden=limits.hidden=true;
    issued.dataset.id=String(link.id);
    issued.innerHTML=`<label class="dlgf"><span>${uiText('talk.fmtLink')} ${link.id} ${uiText('uiOpnames.kopieerHemNuJeZiet')}</span><input readonly value="${esc(new URL(address,location.origin).href)}"></label>
      <button type="button" class="pri" data-secret-copy>${uiText('uiOpnames.geheimeLinkKopieren')}</button>`;
    const button=issued.querySelector<HTMLButtonElement>('[data-secret-copy]')!;
    button.onclick=async()=>{
      const field=issued.querySelector<HTMLInputElement>('input')!;
      if (await copy(field.value)) message.textContent=uiText('publish.copied');
      else {field.select(); message.textContent=uiText('publish.selected')}
    };
    message.textContent='';
    draw();
    button.focus();
    button.click();
  };
  if (issue && box.checkVisibility()) create.click();
}
