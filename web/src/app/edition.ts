// Review exactly the chapters that will be rendered. The server independently
// computes the cuts from the saved revision. No audio or file paths are sent.
import { esc } from './core.ts';
import { keepSpans, lengthOf } from '../music/export.ts';
import type { Rec } from './recordings.ts';

export interface Selection { omit: boolean[]; publish: boolean }

export function reviewEdition(r: Rec, clock: (t: number) => string): Promise<Selection | null> {
  const lengths = r.chapters.map(c => lengthOf(keepSpans(r.skips, c.start, Math.min(c.end, r.duration))));
  const dialog = document.createElement('dialog');
  dialog.id = 'rReview';
  dialog.setAttribute('aria-labelledby', 'rReviewTitle');
  dialog.innerHTML = `<div class="rReviewBody">
    <h2 id="rReviewTitle">Hoofdstukken voor de band</h2>
    <p class="small">Je origineel blijft privé. De band krijgt één aparte opname met alleen de aangevinkte hoofdstukken. Pauzes tussen hoofdstukken en stukken die je op overslaan hebt gezet, vallen weg.</p>
    <div class="row"><button class="sm" data-pick="all">Alles kiezen</button><button class="sm" data-pick="none">Niets kiezen</button></div>
    <div class="rReviewList">${r.chapters.map((c, i) => `<label>
      <input type="checkbox" ${lengths[i] ? (c.omit ? '' : 'checked') : 'disabled'}>
      <span>${i+1}. ${esc(c.title || 'Naamloos')}<small>${clock(c.start)}–${clock(c.end)}</small></span>
      <span class="rtime">${lengths[i] ? clock(lengths[i]) : 'Overgeslagen'}</span>
    </label>`).join('')}</div>
    <strong id="rSummary" aria-live="polite"></strong>
    <p class="small">Controleer de grenzen op de golfvorm. Alles binnen je selectie is hoorbaar. Je privéopmerkingen blijven bij het origineel.</p>
    <div class="row"><button class="pri" data-pick="publish">Publiceren voor de band</button>
    <button data-pick="save">Selectie bewaren</button><button data-pick="cancel">Annuleren</button></div>
  </div>`;
  document.body.append(dialog);
  const boxes = Array.from(dialog.querySelectorAll('input'));
  const update = () => {
    const n = boxes.filter(b => b.checked).length;
    const total = boxes.reduce((s,b,i) => s + (b.checked ? lengths[i] : 0), 0);
    dialog.querySelector('#rSummary')!.textContent = `${n} van ${boxes.length} hoofdstukken · ${clock(total)}`;
    dialog.querySelector<HTMLButtonElement>('[data-pick=publish]')!.disabled = !n;
  };
  return new Promise(resolve => {
    let choice: Selection | null = null;
    dialog.onchange = update;
    dialog.onclick = e => {
      const action = (e.target as HTMLElement).closest('button')?.dataset.pick;
      if (!action) return;
      if (action === 'all' || action === 'none') {
        boxes.forEach(b => { b.checked = !b.disabled && action === 'all' });
        update();
        return;
      }
      if (action !== 'cancel') choice = { omit: boxes.map(b => !b.checked), publish: action === 'publish' };
      dialog.close();
    };
    dialog.onclose = () => { dialog.remove(); resolve(choice) };
    update();
    dialog.showModal();
  });
}

export const EDITION_CSS = `
#rReview{width:min(580px,94vw);padding:0;border:1px solid var(--line);border-radius:16px;background:var(--card);color:var(--ink)}
#rReview::backdrop{background:#12141d88}
.rReviewBody{display:grid;grid-template-rows:auto auto auto minmax(70px,1fr) auto auto auto;gap:12px;padding:18px;max-height:88dvh}
.rReviewBody h2,.rReviewBody p{margin:0}
.rReviewList{overflow:auto;border-block:1px solid var(--line);overscroll-behavior:contain}
.rReviewList label{display:grid;grid-template-columns:auto 1fr auto;align-items:center;gap:12px;padding:8px 4px;cursor:pointer;overflow-wrap:anywhere}
.rReviewList label+label{border-top:1px solid var(--line)}
.rReviewList small{display:block;color:var(--mut)}
.rReviewList input{width:18px;height:18px;accent-color:var(--acc)}
.rReviewList label:has(input:not(:checked)){color:var(--mut)}
`;
