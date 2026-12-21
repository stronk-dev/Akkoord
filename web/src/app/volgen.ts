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
    data-tip="${on ? 'Tik om niet meer te volgen' : 'Je hoort het als er iets nieuws is. Niemand ziet wie volgt.'}">${icon(on ? 'check' : 'star')} ${on ? 'Volgend' : 'Volgen'}</button>`;
}

/** Follow or stop following; true when it worked. */
export async function setFollow(kind: 'band' | 'card', id: number, on: boolean, name: string): Promise<boolean> {
  const r = await api('PUT', kind === 'band' ? `/api/scene/follow/${id}` : `/api/muzikanten/${id}/follow`, { on }, true);
  if (!r.ok) { toast('Dat lukte niet.', 4000, 'shake'); return false }
  document.dispatchEvent(new CustomEvent('ak-follow', { detail: { kind, id, on } }));
  toast(on ? `Je volgt ${name}. Nieuwe uitgaven komen in je meldingen en je weekoverzicht.` : `Je volgt ${name} niet meer.`, 3500, 'nod');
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
      b.outerHTML = followButton(kind, id, on, b.dataset.volgName ?? '', cls);
    } else b.disabled = false;
  });
}
