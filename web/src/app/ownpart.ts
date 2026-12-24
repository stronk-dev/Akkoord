// Jouw partij (G25 B9, design §5). A new member on an instrument the band
// never had (Lies on alto sax) looks for "her part" on the song's head. The
// chip there always reads "Jij: …" and opens this sheet: what you play (one
// grouped list, so an instrument not yet in the band is two taps away), joining
// the song's Bezetting by its usual rule (the Bezetting's own form: directly or
// as a proposal), and your own lines: write a lane for your part at a section,
// or open one you wrote. The lane is song text like any other part lane (J60).
// Remarks for your role wait for the comment anchors (G25 B4).
import { esc, app, may, formDialog } from './core.ts';
import { icon } from './icons.ts';
import { t, uiAttribute } from './i18n.ts';
import { instSelect, instValue, instStyle, wireInst, showInst } from './instpick.ts';
import { exact } from '../music/instruments.ts';
import { myRows, laneName, inBezetting, joinEdit, type PartRow } from './ownpartpure.ts';

export interface OwnSection { name: string; row: number }
export interface OwnPartCtx {
  /** The song's title, for the sheet's heading. */
  title: string;
  /** The song's Bezetting (null: not known yet, or offline without a copy). */
  parts: PartRow[] | null;
  /** The instrument the band knows for me outside this song (my roles, my choice for this band). */
  known?: string;
  /** The song's sections with their header rows, in order. */
  sections: OwnSection[];
  /** The header row of the section in view on the sheet. */
  inView?: number;
  /** My lanes in the song text for a part name and instrument. */
  lanes: (name: string, word: string) => { section: string; row: number; end: number }[];
  /** Why the text cannot be changed now (read-only band, an old version, offline): '' when it can. */
  locked: string;
  /** Said above the lines when my view differs from the band's key ('' when it does not); read at every draw, since the view may change while the sheet is open (S92). */
  concert: () => string;
  /** Open parts in the Bezetting (no player yet). */
  open: number;
  write: (row: number, part: string) => void;
  editLane: (row: number, end: number) => void;
  join: (key: string, part: PartRow) => void;
  lineup: () => void;
}

const CSS = `
dialog.dlg.ownPart{--ov-width:460px;overflow-wrap:anywhere}
.ownPart .opBody{padding:14px 18px calc(18px + var(--safe-b,0px));display:grid;gap:16px;align-content:start}
.ownPart .opBody>*{align-content:start}
.ownPart .opK{display:block;font-size:12.5px;font-weight:650;color:var(--mut);margin:0 0 6px}
.ownPart .opWhat{display:grid;gap:8px}
.ownPart .opWhat select{min-height:44px;font-size:16px}
.ownPart .opFact{margin:0;color:var(--mut);font-size:13.5px}
.ownPart .opLines{display:grid;gap:6px}
.ownPart .opLines button,.ownPart .opAll,.ownPart .opWhat button{justify-content:flex-start;text-align:left;white-space:normal;height:auto;min-height:44px;padding:9px 12px}
.ownPart .opLines details summary{min-height:44px;display:flex;align-items:center;gap:6px;cursor:pointer;color:var(--accent-text);font-size:14px;list-style:none}
.ownPart .opLines details summary::-webkit-details-marker{display:none}
.ownPart .opLines details[open] summary .ic{transform:rotate(180deg)}
.ownPart .opLines details>div{display:grid;gap:6px;margin-top:4px}
.ownPart .opAll{display:flex;align-items:center;gap:8px;border-top:1px solid var(--line);border-radius:0;background:none;padding-inline:0}
.ownPart .opAll span{flex:1}
.ownPart .opNote{margin:0;color:var(--mut);font-size:13.5px}
`;
let styled = false;
let shown: HTMLDialogElement | undefined;

let refresh: ((parts: PartRow[] | null) => void) | undefined;

export const ownPartOpen = () => !!shown?.open;
/** The song's Bezetting arrived after the sheet opened (a quick tap on a slow
 *  connection): redraw with it, so *Toevoegen als …* appears without reopening. */
export function refreshOwnPart(parts: PartRow[] | null) { if (shown?.open) refresh?.(parts) }
export function closeOwnPart() { shown?.close() }

/** The sheet "Jouw partij in {song}". Re-opening replaces an open one. */
export function openOwnPart(c: OwnPartCtx) {
  if (!styled) { const s = document.createElement('style'); s.textContent = CSS; document.head.append(s); styled = true; instStyle() }
  shown?.close();
  const me = app.me?.id ?? 0;
  let rows = myRows(c.parts, me);
  // What I play here: my part in this song, else what the band knows for me; else I choose.
  const first = rows.find(p => exact(p.instrument)?.inst || exact(p.label)?.inst);
  let word = first ? (exact(first.instrument)?.inst?.word ?? exact(first.label)!.inst!.word) : c.known ? (exact(c.known)?.inst?.word ?? c.known) : '';
  const { dialog: d, show } = formDialog('panel');
  d.className = 'dlg ownPart'; d.id = 'ownPart'; d.setAttribute('aria-labelledby', 'opTitle');
  d.innerHTML = `<div class="opHead"><h2 id="opTitle">${esc(t('own.title', { song: c.title }))}</h2><button type="button" class="ovClose" aria-label="${uiAttribute('common.close')}">${icon('x')}</button></div>
    <div class="ovBody opBody">
      <section class="opWhat"><label class="opK" for="opInst">${esc(t('own.what'))}</label>
        ${instSelect({ name: 'instrument', value: word, empty: t('own.pickInst'), label: t('own.what') }).replace('<select ', '<select id="opInst" ')}
        <div data-own-join></div></section>
      <section class="opLines" aria-labelledby="opLinesH"><h3 class="opK" id="opLinesH">${esc(t('own.lines'))}</h3><div data-own-lines></div></section>
      <button type="button" class="opAll" data-own="lineup">${icon('users')}<span>${esc(t('own.lineup'))}${c.open ? ' · ' + c.open + ' open' : ''}</span>${icon('right')}</button>
    </div>`;
  document.body.append(d);
  shown = d;
  d.addEventListener('close', () => { d.remove(); if (shown === d) shown = undefined });
  const select = d.querySelector<HTMLSelectElement>('#opInst')!;
  wireInst(d);
  let canJoin = may('beheer') && !!c.parts; // a song part is added by whoever may change the Bezetting (DESIGN §10.2)
  function draw() {
    const name = word ? laneName(word, rows) : '';
    const here = word && inBezetting(rows, word);
    d.querySelector<HTMLElement>('[data-own-join]')!.innerHTML = !word ? '' : here
      ? `<p class="opFact">${esc(t('own.inLineup'))}</p>`
      : `<p class="opFact">${esc(t('own.notInLineup'))}</p>${canJoin ? `<button type="button" class="pri" data-own="join">${icon('plus')} ${esc(t('own.join', { part: showInst(word) }))}</button>` : ''}`;
    const box = d.querySelector<HTMLElement>('[data-own-lines]')!;
    if (!word) { box.innerHTML = `<p class="opNote">${esc(t('own.pickFirst'))}</p>`; return }
    if (c.locked) { box.innerHTML = `<p class="opNote">${esc(c.locked)}</p>`; return }
    const mine = c.lanes(name, word);
    const secs = c.sections.length ? c.sections : [{ name: t('own.start'), row: 0 }];
    const at = secs.find(s => s.row === c.inView) ?? secs[0];
    const write = (s: OwnSection) => `<button type="button" data-own="write" data-row="${s.row}">${icon('plus')} ${esc(t('own.write', { part: name, section: s.name }))}</button>`;
    const concert = c.concert();
    box.innerHTML = (concert ? `<p class="opNote">${esc(concert)}</p>` : '') + mine.map(l => `<button type="button" data-own="lane" data-row="${l.row}" data-end="${l.end}">${icon('pencil')} ${esc(t('own.openLane', { section: l.section || t('own.start') }))}</button>`).join('')
      + write(at)
      + (secs.length > 1 ? `<details><summary>${esc(t('own.otherSection'))}${icon('down')}</summary><div>${secs.filter(s => s !== at).map(s => `<button type="button" data-own="write" data-row="${s.row}">${esc(s.name)}</button>`).join('')}</div></details>` : '');
  }
  select.addEventListener('change', () => { word = instValue(select); draw() });
  d.querySelector('.ovBody')!.addEventListener('input', e => { if ((e.target as HTMLElement).matches('.instother')) { word = instValue(select); draw() } });
  d.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-own]');
    if (!b) return;
    const a = b.dataset.own, name = word ? laneName(word, rows) : '';
    if (a === 'lineup') { d.close(); c.lineup(); return }
    if (a === 'join' && word) {
      const j = joinEdit(c.parts ?? [], word, showInst(word), me);
      d.close(); c.join(j.key, j.part); return;
    }
    if (a === 'write' && name) { d.close(); c.write(+b.dataset.row!, name); return }
    if (a === 'lane') { d.close(); c.editLane(+b.dataset.row!, +b.dataset.end!); return }
  });
  refresh = parts => { c.parts = parts; rows = myRows(parts, me); canJoin = may('beheer') && !!parts; draw() };
  draw();
  show({ head: d.querySelector<HTMLElement>('.opHead')! });
}
