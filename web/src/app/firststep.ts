// First-day states (P0-44): an empty Scene screen says what is missing and
// offers the one action that fills it, as the Prikbord and the Café do. The
// state is derived from the list itself: it shows while the list is empty and
// goes away by itself once something is there, so nobody has to keep it up.
import { esc } from './core.ts';
import { icon, type IconName } from './icons.ts';

const CSS = `.firststep{display:grid;justify-items:start;gap:8px;border:1px dashed var(--line);border-radius:12px;padding:16px;margin:0 0 12px}
.firststep p{margin:0}
.firststep .row{display:flex;gap:8px;flex-wrap:wrap}
.firststep .row>*{min-height:44px;display:inline-flex;align-items:center;gap:6px;white-space:normal;text-align:left;max-width:100%}`;

export interface Step { href?: string; data?: string; label: string; icon?: IconName; primary?: boolean }

/** The block: a bold line, an explaining line and up to two actions (links, or buttons with data-first). */
/** The dashed block's style, shared with Hoe werkt dit? (help.ts), which grew from it. */
export function firstStepCss() {
  if (!document.getElementById('firstStepCss')) document.head.append(Object.assign(document.createElement('style'), { id: 'firstStepCss', textContent: CSS }));
}

export function firstStep(id: string, title: string, text: string, steps: Step[] = []): string {
  firstStepCss();
  const act = (s: Step) => {
    const inner = `${s.icon ? icon(s.icon) + ' ' : ''}${esc(s.label)}`, cls = `btn sm${s.primary ? ' pri' : ''}`;
    return s.href ? `<a class="${cls}" href="${esc(s.href)}">${inner}</a>` : `<button type="button" class="${cls}" data-first="${esc(s.data ?? '')}">${inner}</button>`;
  };
  return `<div class="firststep" id="${esc(id)}"><p><b>${esc(title)}</b></p>${text ? `<p class="small">${esc(text)}</p>` : ''}${steps.length ? `<div class="row">${steps.map(act).join('')}</div>` : ''}</div>`;
}
