import { t as uiText, uiAttribute } from './i18n.ts';
import { overlay, esc, modal } from './core.ts';
import { icon } from './icons.ts';

export interface Choice { id: number; name: string; detail?: string; icon?: string }
/** Search the complete list. Native dialog provides focus containment, Escape and focus return.
 *  create: a button that asks a name for a new item (picked with id 0); createName fills that name when the search is empty. */
export function choose(title: string, rows: Choice[], create?: string, createName = ''): Promise<Choice | null> {
  const d = document.createElement('dialog');
  d.className = 'dlg choose';
  d.setAttribute('aria-label', title);
  d.innerHTML = `<header class="jhead"><h2>${esc(title)}</h2><button aria-label="${uiAttribute('firstcard.close')}">${icon('x')}</button></header>
    <input autofocus type="search" placeholder="${uiAttribute('uiLiedjes.zoeken')}" aria-label="${uiAttribute('search.label')}">
    <div class="choices ovBody"></div>
    ${create ? `<button class="sm" data-new>${icon('plus')} ${esc(create)}</button>` : ''}`;
  document.body.append(d);
  return new Promise(resolve => {
    const input = d.querySelector('input')!;
    const list = d.querySelector<HTMLElement>('.choices')!;
    let picked: Choice | null = null;
    const draw = () => {
      const term = input.value.toLocaleLowerCase().trim();
      const shown = rows.filter(r => (r.name + ' ' + (r.detail || '')).toLocaleLowerCase().includes(term));
      list.innerHTML = shown.map((row, i) => `<button data-choice="${row.id}"${row.icon ? ` data-lead="${i}"` : ''}><span>${row.icon ? icon(row.icon) + ' ' : ''}${esc(row.name)}${row.detail ? `<small>${esc(row.detail)}</small>` : ''}</span>${icon('right')}</button>`).join('') || `<p class="small">${uiText('uiLiedjes.geenResultaten')}</p>`;
    };
    d.onclose = () => { d.remove(); resolve(picked) };
    list.onclick = e => {
      const b = (e.target as Element).closest<HTMLElement>('[data-choice]');
      if (!b) return;
      picked = (b.dataset.lead ? rows.find(row => row.icon && row.id === Number(b.dataset.choice)) : rows.find(row => !row.icon && row.id === Number(b.dataset.choice))) ?? rows.find(row => row.id === Number(b.dataset.choice)) ?? null;
      d.close();
    };
    input.oninput = draw;
    input.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) list.querySelector('button')?.click() };
    d.querySelector('[data-new]')?.addEventListener('click', async () => {
      const name = await modal({ title: create!, field: { label: uiText('set.name'), value: input.value.trim() || createName }, ok: uiText('uiLiedjes.makenEnToevoegen') });
      if (typeof name === 'string' && name.trim()) { picked = { id: 0, name: name.trim() }; d.close() }
    });
    draw(); overlay({ kind: 'panel', root: d, head: d.querySelector('header')! });
  });
}
