import { t as uiText } from './i18n.ts';
// History compare in the inspector (docs/UX.md §4b3 (edit model), decision 3): renders a
// diffSong / diffGrips result. The diff itself is pure (song/diff.ts).
import { type LineDiff, type GripChange, shape } from '../song/diff.ts';
import { esc } from './core.ts';

/** The changed lines with `context` unchanged lines around them; the rest folds to "…". */
export function diffHtml(d: LineDiff[], context = 1): string {
  const near = d.map(() => false);
  d.forEach((l, i) => { if (l.op !== '=') for (let k = Math.max(0, i - context); k <= Math.min(d.length - 1, i + context); k++) near[k] = true });
  if (!near.some(Boolean)) return `<p class="small">${uiText('copy.noDiff')}</p>`;
  let out = '', gap = false;
  d.forEach((l, i) => {
    if (!near[i]) { if (!gap) out += '<div class="dl d-gap">…</div>'; gap = true; return }
    gap = false;
    if (l.op === '~') {
      const parts = l.parts.map(p => p.op === '=' ? esc(p.text) : p.op === '-' ? `<del>${esc(p.text)}</del>` : `<ins>${esc(p.text)}</ins>`).join('');
      out += `<div class="dl d-chg${l.chord ? ' d-chord' : ''}" data-tip="${l.chord ? uiText('uiLiedjes.akkoordenGewijzigd') : uiText('uiLiedjes.regelGewijzigd')}">${parts || ' '}</div>`;
    } else out += `<div class="dl ${l.op === '+' ? 'd-add' : l.op === '-' ? 'd-del' : 'd-eq'}">${esc(l.text) || ' '}</div>`;
  });
  return `<div class="hdiff">${out}</div>`;
}

const where = (c: GripChange) => (c.section ? uiText('uiLiedjes.inSectie', {section: c.section}) : uiText('uiLiedjes.heleLiedje2')) + (c.instrument ? ` · ${c.instrument}` : '');

/** The grip changes as a list; null: the grips of one side are not known. */
export function gripsHtml(changes: GripChange[] | null): string {
  if (!changes) return `<p class="small" data-grips="unknown">${uiText('uiLiedjes.deGrepenVanDezeVersie')}</p>`;
  if (!changes.length) return `<p class="small" data-grips="same">${uiText('uiLiedjes.grepenGeenVerschil')}</p>`;
  return `<ul class="dgrips">${changes.map(c => `<li class="g-${c.op === '+' ? 'add' : c.op === '-' ? 'del' : 'chg'}"><b>${esc(c.name)}</b> ` +
    (c.op === '+' ? `nieuw: <code>${esc(shape(c.to!))}</code>` : c.op === '-' ? `weg: <code>${esc(shape(c.from!))}</code>` : `<code>${esc(shape(c.from!))}</code> → <code>${esc(shape(c.to!))}</code>`) +
    ` <span class="small">${esc(where(c))}</span></li>`).join('')}</ul>`;
}
