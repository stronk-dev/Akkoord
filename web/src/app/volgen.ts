import { t as uiText } from './i18n.ts';
import { t as pubText } from './i18n.ts';
// Volgen (DESIGN §7.0.5, "Following and telling"): one button for a band
// (its card, a release page) or a Muzikantkaart. Private: nobody sees who
// follows, and the app shows no count. Someone who follows hears of a new
// release in the bell, in the weekly digest and, when they chose
// "Nieuw van wie je volgt", by push or e-mail (Ik → Instellingen).
//
//   followButton('band'|'card', id, on, name)  the button's HTML
//   initVolgen()                                 delegated clicks, anywhere
import { api, esc, toast } from './core.ts';
import { icon } from './icons.ts';

/** The Volgen / Volgend button. */
export function followButton(kind: 'band' | 'card', id: number, on: boolean, name: string, cls = 'sm') {
  return `<button type="button" class="${cls}" data-volg="${kind}" data-volg-id="${id}" data-volg-name="${esc(name)}" aria-pressed="${on}"
    data-tip="${esc(pubText(on ? 'publish.stop' : 'publish.followTip'))}">${icon(on ? 'check' : 'star')} ${pubText(on ? 'publish.following' : 'publish.follow')}</button>`;
}

export type Supporter = { band:number; name:string; following:boolean; notice?:number };

/** A supporter can stop receiving news without leaving the audience. */
export function supporterFollow(s:Supporter, context=false) {
  const hint=context&&s.following?`<span>${esc(pubText('follow.member',{band:s.name}))} · </span>`:'';
  return `<span data-supporter>${hint}<button class="sm" type="button" data-aanhang-follow data-volg="band" data-volg-id="${s.band}" data-volg-name="${esc(s.name)}" aria-pressed="${s.following}"${context?' data-context':''}>${pubText(s.following?'publish.stop':'publish.follow')}</button></span>`;
}

/** Follow or stop following; true when it worked. */
export async function setFollow(kind: 'band' | 'card', id: number, on: boolean, name: string): Promise<boolean> {
  const r = await api('PUT', kind === 'band' ? `/api/scene/follow/${id}` : `/api/muzikanten/${id}/follow`, { on }, true);
  if (!r.ok) { toast(uiText('firstsub.failed'), 4000, 'shake'); return false }
  document.dispatchEvent(new CustomEvent('ak-follow', { detail: { kind, id, on } }));
  toast(pubText(on ? 'publish.followed' : 'publish.stopped', { name }), 3500, 'nod');
  return true;
}

let ready = false;
export function initVolgen() {
  if (ready) return;
  ready = true;
  document.addEventListener('click', async e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-volg]');
    if (!b) return;
    e.preventDefault();
    const kind = b.dataset.volg as 'band' | 'card', id = +(b.dataset.volgId ?? 0), on = b.getAttribute('aria-pressed') !== 'true';
    b.disabled = true;
    if (await setFollow(kind, id, on, b.dataset.volgName ?? '')) {
      const cls = b.className;
      const supporter=b.closest<HTMLElement>('[data-supporter]');
      if(supporter) supporter.outerHTML=supporterFollow({band:id,name:b.dataset.volgName??'',following:on},b.hasAttribute('data-context'));
      else b.outerHTML = followButton(kind, id, on, b.dataset.volgName ?? '', cls);
    } else b.disabled = false;
  });
}
