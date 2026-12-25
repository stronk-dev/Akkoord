import { t as uiText, uiAttribute } from './i18n.ts';
// Verbeteren on Podium (P58 B12): a long press on a chord or a line opens the song's text in a
// dialog over Podium, with the caret on that line. Podium stays open underneath, on the same page
// or chunk, so a Samen session goes on as it was; saving makes a new revision the usual way, and
// Podium redraws with the fix. The text is the source of truth (AGENTS rule 3); Scribble writes
// into the field.

import { overlay, esc } from './core.ts';
import { icon } from './icons.ts';

export interface StageFix {
  title: string; text: string; row: number; col: number;
  /** a line under the title (the key Podium shows differs from the text's) */ note?: string;
  /** save the new text: '' when it worked, else the reason (the dialog stays open) */ save: (next: string) => Promise<string>;
}

const CSS = `#stageFix{--ov-width:760px}
#stageFix textarea{display:block;width:100%;box-sizing:border-box;height:min(calc(var(--safe-h) * .48),480px);font:16px/1.45 ui-monospace,Menlo,Consolas,"Courier New",monospace;white-space:pre;overflow:auto;tab-size:4;padding:10px;border:1px solid var(--field);border-radius:10px;background:var(--bg);color:var(--ink);resize:vertical}
#stageFix .dlga button{min-height:44px}
#stageFix .sfmsg{color:var(--danger,#c0392b)}`;

/** Open the dialog; resolves true when saved, false when closed without saving. */
export function stageFix(o: StageFix): Promise<boolean> {
  if (!document.getElementById('stageFixCss')) { const s = document.createElement('style'); s.id = 'stageFixCss'; s.textContent = CSS; document.head.append(s) }
  if (document.getElementById('stageFix')) return Promise.resolve(false);
  const d = document.createElement('dialog');
  d.id = 'stageFix'; d.className = 'dlg'; d.setAttribute('aria-labelledby', 'sfT');
  d.innerHTML = `<form method="dialog"><h2 id="sfT">${icon('pencil')}<span>${esc(o.title)}</span></h2>
    ${o.note ? `<p class="small">${esc(o.note)}</p>` : ''}
    <textarea id="sfText" spellcheck="false" autocomplete="off" autocapitalize="off" aria-label="${uiAttribute('uiLiedjes.liedtekstMetAkkoorden')}"></textarea>
    <p class="small sfmsg" hidden></p>
    <div class="dlga"><button type="button" data-a="cancel">${uiText('firstsub.cancel')}</button><button type="button" class="pri" data-a="save">${uiText('firstcard.save')}</button></div></form>`;
  document.body.append(d);
  const ta = d.querySelector<HTMLTextAreaElement>('#sfText')!, msg = d.querySelector<HTMLElement>('.sfmsg')!;
  ta.value = o.text;
  return new Promise(resolve => {
    let done = false;
    const end = (ok: boolean) => { if (done) return; done = true; if (d.open) d.close(); d.remove(); resolve(ok) };
    d.addEventListener('close', () => end(false));
    const save = d.querySelector<HTMLButtonElement>('[data-a=save]')!;
    save.onclick = async () => {
      if (ta.value === o.text) { end(false); return }
      save.disabled = true; msg.hidden = true;
      const why = await o.save(ta.value);
      save.disabled = false;
      if (why) { msg.textContent = why; msg.hidden = false; return }
      end(true);
    };
    const surface = overlay({ kind: 'ask', root: d, onDismiss: () => end(false), busy: () => save.disabled });
    d.querySelector<HTMLElement>('[data-a=cancel]')!.onclick = () => { void surface.dismiss() };
    // The caret on the line, the line a third from the top (the field does not wrap).
    const lines = o.text.split('\n'), row = Math.max(0, Math.min(o.row, lines.length - 1));
    const pos = lines.slice(0, row).reduce((a, l) => a + l.length + 1, 0) + Math.max(0, Math.min(o.col, lines[row].length));
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(pos, pos);
    const cs = getComputedStyle(ta), lh = parseFloat(cs.lineHeight) || 20;
    ta.scrollTop = Math.max(0, (parseFloat(cs.paddingTop) || 0) + row * lh - ta.clientHeight / 3);
  });
}
