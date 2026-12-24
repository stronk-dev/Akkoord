// Section lists for Band and Ik on a phone (U92, UX §4ad, U78 M8). Up to 700 px
// the tab strip gives way: the landing lists one row per tab with a one-line
// live summary, and a section opens with a back row. From 701 px the tabs stay
// and both are hidden (app.html, `.seclist`, `.secback`). Rows carry the tab's
// data-tab, so a tap on either finds the same section. Pure builders.
import { PHONE } from './widths.ts';
import { icon } from './icons.ts';

export interface SecRow { tab: string; href: string; icon: string; name: string; sum?: string }

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/** The landing's list: a link per section, its name and a summary line (empty until known). */
export function secListHtml(id: string, label: string, rows: SecRow[], hidden = false): string {
  return `<nav class="seclist" id="${id}" aria-label="${esc(label)}"${hidden ? ' hidden' : ''}><ul>${rows.map(r =>
    `<li><a class="secrow" href="${esc(r.href)}" data-tab="${esc(r.tab)}">${icon(r.icon)}<span class="sectx"><b>${esc(r.name)}</b><small data-sum="${esc(r.tab)}">${esc(r.sum ?? '')}</small></span>${icon('right')}</a></li>`).join('')}</ul></nav>`;
}

/** A section's back row: "‹ Band" to the landing, and the section's name when the pane has no heading of its own. */
export function secBackHtml(id: string, href: string, back: string, title = '', hidden = false): string {
  return `<nav class="secback" id="${id}" aria-label="${esc(back)}"${hidden ? ' hidden' : ''}><a href="${esc(href)}" data-secback>${icon('left')} ${esc(back)}</a>${title ? `<h2>${esc(title)}</h2>` : ''}</nav>`;
}

/** Fill in summaries that arrived later, without redrawing the list. */
export function setSums(root: ParentNode, sums: Record<string, string | undefined>) {
  for (const [k, v] of Object.entries(sums)) {
    const el = root.querySelector<HTMLElement>(`[data-sum="${k}"]`);
    if (el && v !== undefined && el.textContent !== v) el.textContent = v;
  }
}

/** The width at which the lists replace the tabs (app.html uses the same). */
export const secPhone = () => matchMedia(PHONE).matches;
