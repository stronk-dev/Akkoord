import { serverProblem } from './serverproblem.ts';
import { t as uiText } from './i18n.ts';
import { t as tx } from './i18n.ts';
// "Alleen wij tweeën" or "Met onze bands" (DESIGN §10.10, docs/UX.md
// "Privé"): when two people of different bands get in touch after a
// mutual match or an accepted contact request, the one who takes the step
// picks. One chooser for the three places it happens: Ik → Privacy (a
// contact request), the prikbord (Kennismaken, Ook interesse) and samen
// spelen (Contact opnemen). The server does the rest (store.openPair).

import { formDialog, api, esc, nav, toast, uid } from './core.ts';
import { icon } from './icons.ts';

export type PairMode = 'pair' | 'bands';
/** What the server answers for an accepted first contact. */
export interface PairRes { mode: PairMode; conv?: number; space?: number; band?: string }

let styled = false;
function css() {
  if (styled) return;
  styled = true;
  const s = document.createElement('style');
  s.textContent = `.pairpick{display:grid;gap:8px;border:0;margin:0;padding:0;min-width:0}
.pairpick legend{font-weight:600;font-size:14px;padding:0;margin-bottom:2px}
.pairpick label{display:flex;gap:10px;align-items:flex-start;border:1px solid var(--line);border-radius:12px;padding:10px 12px;cursor:pointer;background:var(--card);min-width:0}
.pairpick label:has(input:checked){border-color:var(--acc);box-shadow:0 0 0 1px var(--acc) inset}
.pairpick input{width:19px;height:19px;margin:1px 0 0;flex:none;accent-color:var(--acc)}
.pairpick b{display:flex;gap:6px;align-items:center;font-size:14.5px}.pairpick b .ic{width:16px;height:16px;flex:none}
.pairpick .small{display:block;margin-top:2px;overflow-wrap:anywhere}`;
  document.head.append(s);
}

/** The two options, "Alleen wij tweeën" chosen. other: "Naam · Band" (or
 *  "deze muzikant" when names are not known yet); mine/theirs: the bands. */
export function pairFields(o: { other: string; mine: string; theirs?: string }): string {
  css();
  const n = 'pm' + uid();
  return `<fieldset class="pairpick">
    <legend>${tx('firstguide.who')}</legend>
    <label><input type="radio" name="${n}" value="pair" checked><span><b>${icon('chat')} ${tx('firstguide.pair')}</b>
      <span class="small">${tx('firstguide.private', { other: esc(o.other) })}</span></span></label>
    <label><input type="radio" name="${n}" value="bands"><span><b>${icon('space')} ${tx('firstguide.both')}</b>
      <span class="small">${tx('firstguide.shared', { mine: esc(o.mine), other: esc(o.theirs || tx('firstguide.otherBand')) })}</span></span></label>
  </fieldset>`;
}

/** The choice in root's chooser ("pair" when there is none). */
export function pairOf(root: ParentNode): PairMode {
  return root.querySelector<HTMLInputElement>('.pairpick input:checked')?.value === 'bands' ? 'bands' : 'pair';
}

/** A dialog with the chooser: resolves with the choice, or null when cancelled. */
export function choosePair(o: { title: string; other: string; mine: string; theirs?: string; ok: string; note?: string }): Promise<PairMode | null> {
  css();
  const back = document.activeElement as HTMLElement | null;
  return new Promise(resolve => {
    const { dialog: d, show: showForm } = formDialog('ask');
    const id = 'dlg' + uid();
    d.className = 'dlg pairdlg'; d.setAttribute('aria-labelledby', id);
    d.innerHTML = `<form method="dialog"><h2 id="${id}">${icon('chat')}<span>${esc(o.title)}</span></h2>
      ${o.note ? `<p class="small">${o.note}</p>` : ''}
      ${pairFields(o)}
      <div class="dlga"><button type="button" value="">${uiText('firstsub.cancel')}</button><button class="pri" value="ok">${esc(o.ok)}</button></div></form>`;
    document.body.append(d);
    let done = false;
    const end = (v: PairMode | null) => { if (done) return; done = true; if (d.open) d.close(); d.remove(); back?.focus?.({ preventScroll: true }); resolve(v) };
    const f = d.querySelector('form')!;
    f.querySelector<HTMLButtonElement>('[type=button]')!.onclick = () => end(null);
    f.onsubmit = e => { e.preventDefault(); end(pairOf(f)) };
    d.onclose = () => end(null);
    showForm();
    f.querySelector<HTMLInputElement>('.pairpick input:checked')!.focus();
  });
}

/** Where an accepted first contact went, as a path in this band. */
export const pairPath = (r: PairRes) => r.mode === 'pair' && r.conv ? `/overleg/${r.conv}` : `/overleg/ruimte/${r.space}`;

/** Go there, with the toast that says what opened. */
export function goPair(r: PairRes, toast: (t: string, ms?: number, mood?: 'nod') => void) {
  toast(r.mode === 'pair' ? tx('chatlabels.pair') : uiText('uiOverleg.erIsEenGedeeldeRuimte'), 5000, 'nod');
  nav(pairPath(r));
}

/** Bericht (K50): open, or carry on, the one-on-one with a bandmate, from
 *  their card in Leden or their face (Wie leest mee). No channel, no name,
 *  no form: the Gesprek opens with the cursor in the composer, and the other
 *  is told of every message (DESIGN §10.8). */
export async function messageBandmate(member: number) {
  const r = await api<{ conv: number; message?: string }>('POST', `/api/members/${member}/gesprek`);
  if (!r.ok) { toast(serverProblem(r.j, 'pair') ?? uiText('uiOverleg.eenBerichtOpenenLukteNiet'), 5000, 'shake'); return }
  nav(`/overleg/${r.j.conv}`);
}
