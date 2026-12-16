import { esc, modal } from './core.ts';
import { icon } from './icons.ts';

export interface Choice { id: number; name: string; detail?: string }
/** Search the complete list. Native dialog provides focus containment, Escape and focus return. */
export function choose(title: string, rows: Choice[], create?: string): Promise<Choice | null> {
  const d = document.createElement('dialog');
  d.className = 'dlg choose';
  d.setAttribute('aria-label', title);
  d.innerHTML = `<header class="jhead"><h2>${esc(title)}</h2><button aria-label="Sluiten">${icon('x')}</button></header>
    <input autofocus type="search" placeholder="Zoeken…" aria-label="Zoeken">
    <div class="choices"></div>
    ${create ? `<button class="sm" data-new>${icon('plus')} ${esc(create)}</button>` : ''}`;
  document.body.append(d);
  return new Promise(resolve => {
    const input = d.querySelector('input')!;
    const list = d.querySelector<HTMLElement>('.choices')!;
    let picked: Choice | null = null;
    const draw = () => {
      const term = input.value.toLocaleLowerCase().trim();
      const shown = rows.filter(r => (r.name + ' ' + (r.detail || '')).toLocaleLowerCase().includes(term));
      list.innerHTML = shown.map(row => `<button data-choice="${row.id}"><span>${esc(row.name)}${row.detail ? `<small>${esc(row.detail)}</small>` : ''}</span>${icon('right')}</button>`).join('') || '<p class="small">Geen resultaten.</p>';
    };
    d.onclose = () => { d.remove(); resolve(picked) };
    d.querySelector('header button')!.addEventListener('click', () => d.close());
    list.onclick = e => {
      const b = (e.target as Element).closest<HTMLElement>('[data-choice]');
      if (!b) return;
      picked = rows.find(row => row.id === Number(b.dataset.choice)) ?? null;
      d.close();
    };
    input.oninput = draw;
    input.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) list.querySelector('button')?.click() };
    d.querySelector('[data-new]')?.addEventListener('click', async () => {
      const name = await modal({ title: create!, field: { label: 'Naam', value: input.value.trim() }, ok: 'Maken en toevoegen' });
      if (typeof name === 'string' && name.trim()) { picked = { id: 0, name: name.trim() }; d.close() }
    });
    draw(); d.showModal();
  });
}
