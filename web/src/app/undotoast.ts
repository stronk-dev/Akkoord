// The undo toast for a band change (docs/EDITING.md: "one shared undo toast
// for every band change"; undo is a new revision on the current state).
// A minimal local version for the history restore: if another one landed
// meanwhile (core.ts), the two are deduplicated on merge.
import { icon } from './icons.ts';

let timer = 0;
/** Show text with an "Ongedaan maken" button for ms; undo runs once, on click. */
export function undoToast(text: string, undo: () => void | Promise<void>, ms = 10000) {
  let el = document.getElementById('undoToast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'undoToast'; el.setAttribute('role', 'status');
    document.body.append(el);
  }
  const box = el;
  clearTimeout(timer);
  box.innerHTML = `<span></span><button class="sm" data-undo>${icon('undo')} Ongedaan maken</button>`;
  box.querySelector('span')!.textContent = text;
  box.querySelector<HTMLButtonElement>('[data-undo]')!.onclick = () => { box.hidden = true; clearTimeout(timer); void undo() };
  box.hidden = false;
  timer = window.setTimeout(() => { box.hidden = true }, ms);
}
