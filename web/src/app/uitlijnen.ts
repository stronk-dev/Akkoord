// "Uitlijnen": a big, zoomed view of one sung line where every chord is a chip
// you drag (mouse or touch) or nudge onto a syllable. Works on any text host:
// the song editor (each change is a normal text edit, saved as a revision on
// its base) or the import preview. Every change goes through the host as new
// plain text; the mode keeps its own undo/redo. See docs/ANCHORING.md §6.

import { tokenize, isChordToken, bareToken, isBarMark, type Token } from '../song/chord.ts';
import { moveBarAt, snapBar, stepBarAt } from '../song/bars.ts';
import { moveChord } from '../song/anchor.ts';
import { syllables, snapCol, type Syl } from '../song/syllable.ts';
import { editRow, stepChord, shiftLine, shiftSection, removeAt, renameChord, copyTargets, copySection, sectionOfRow, sectionsOf, songEnglish, type SectionRef } from '../song/realign.ts';
import { esc, type CtxItem } from './core.ts';
import { icon } from './icons.ts';

export interface AlignHost {
  /** The current text (source of truth). */
  text(): string;
  /** Replace the text with next: one edit (the host saves it its own way). */
  apply(next: string): void;
  /** Whether chords may be moved now. */
  editable(): boolean;
  /** Rows of chords to flag as a guess (import preview), by chord-line row. */
  doubt?(): Set<number>;
}

const MONO = 'ui-monospace,Menlo,Consolas,"Courier New",monospace';
const CSS = `
#alignDlg{color:var(--ink);background:var(--bg);border:1px solid var(--line);border-radius:18px;width:min(980px,96vw);max-height:94dvh;padding:0;box-shadow:0 12px 60px #0004}
#alignDlg::backdrop{background:#15100c66}
#alignDlg .alWrap{display:grid;grid-template-columns:minmax(0,1fr);gap:10px;padding:0 16px 16px}
#alignDlg .alHead{position:sticky;z-index:5;top:0;background:var(--bg);padding:8px 16px;margin-inline:-16px;border-bottom:1px solid var(--line)}
#alignDlg .alHead .small{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:0 1 auto}
#alignDlg .alHead button{flex:none;min-height:38px;min-width:38px}
@media(max-width:600px){
  #alignDlg .alHead .small{order:1;flex:1 0 100%}
  #alignDlg .alHead>.ic{display:none}
}
@media(max-height:400px){#alignDlg .alHead .small{display:none}}
#alignDlg .alHead{display:flex;align-items:center;gap:4px 8px;flex-wrap:wrap}#alignDlg .alHead h2{margin:0;font-size:18px}
#alignDlg .ic{width:16px;height:16px;vertical-align:-3px}
.alStage{overflow-x:auto;overscroll-behavior:contain;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px 16px 10px}
.alLine{position:relative;font-family:${MONO};font-size:28px;line-height:1.25;white-space:pre;width:max-content;min-width:100%;user-select:none;-webkit-user-select:none}
.alChords{position:relative;height:1.45em}
.alChip{position:absolute;top:0;font:inherit;font-weight:700;line-height:1.2;min-height:0;height:1.25em;padding:0 .12em 0 0;margin:0;border:0;border-left:3px solid var(--acc);margin-left:-3px;border-radius:0 .2em .2em 0;background:color-mix(in srgb,var(--acc) 12%,transparent);color:var(--acc);cursor:grab;touch-action:none;white-space:pre}
.alChip.bar{cursor:ew-resize;color:var(--mut);border-left-style:dotted}
.alChip:hover{background:color-mix(in srgb,var(--acc) 22%,transparent)}
.alChip.sel{background:var(--acc);color:#fff;outline:2px solid color-mix(in srgb,var(--acc) 40%,transparent);outline-offset:1px}
.alChip.drag{cursor:grabbing;z-index:3;box-shadow:0 6px 18px #0003}
.alChip.doubt:not(.sel){border-left-style:dashed;background:repeating-linear-gradient(135deg,#f5b40033 0 .2em,transparent .2em .4em)}
.alChip::after{content:"";position:absolute;left:-3px;top:100%;height:.3em;border-left:3px solid var(--acc);opacity:.5}
.alLyric{display:block}
.alSyl{border-radius:.15em;cursor:pointer}.alSyl.b{background:color-mix(in srgb,var(--ink) 6%,transparent)}
.alSyl:hover{background:color-mix(in srgb,var(--sup) 18%,transparent)}
.alSyl.tgt{background:color-mix(in srgb,var(--acc) 30%,transparent);box-shadow:inset 0 -.12em 0 var(--acc)}
.alSyl.pend{background:color-mix(in srgb,var(--sup) 30%,transparent);box-shadow:inset 0 -.12em 0 var(--sup)}
.alSyl.on{text-decoration:underline;text-decoration-color:var(--acc);text-decoration-thickness:.08em;text-underline-offset:.15em}
.alTrail{display:inline-block;width:2ch;border-radius:.15em;cursor:pointer;opacity:.5}.alTrail:hover{background:color-mix(in srgb,var(--sup) 18%,transparent)}
#alignDlg .row{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
#alignDlg .grp{display:inline-flex;gap:4px;align-items:center;padding-right:8px;margin-right:2px;border-right:1px solid var(--line)}
#alignDlg .grp:last-child{border-right:0}
#alignDlg input.alName{width:7em;font-family:${MONO}}
.alLines{display:grid;gap:2px;max-height:30dvh;overflow:auto}
.alLines button{display:block;text-align:left;font:13px/1.25 ${MONO};white-space:pre;min-height:0;padding:4px 8px;overflow:hidden;background:transparent;border-color:transparent}
.alLines button.on{border-color:var(--acc);background:color-mix(in srgb,var(--acc) 8%,transparent);color:inherit}
.alLines button b{color:var(--acc)}
.alLines button.doubt{box-shadow:inset 3px 0 0 #f5b400}
#alignDlg .alMsg{min-height:1.2em}
@media(max-width:600px){
  #alignDlg .grp{min-width:0;max-width:100%;margin:0;padding:0;flex-wrap:wrap}
  #alignDlg .grp:first-child{width:100%;display:grid;grid-template-columns:36px 36px minmax(0,1fr) auto 36px}
  #alignDlg .grp:first-child b{grid-column:1/-1}
  #alignDlg .grp b{overflow-wrap:anywhere}
  #alignDlg .grp button{min-width:36px;min-height:36px;justify-content:center;padding-inline:5px}
  #alignDlg .grp input.alName{width:100%;min-width:0;font-size:16px;padding-inline:6px}
  #alignDlg .alLines{grid-template-columns:minmax(0,1fr)}
  #alignDlg .alLines button{min-height:38px;text-overflow:ellipsis}
  #alignDlg .alStage{padding:10px 8px}
  #alignDlg .row>.small{overflow-wrap:anywhere}
  #alignDlg [data-a=copy]{white-space:normal;overflow-wrap:anywhere}
  #alignDlg :is([data-a=prev],[data-a=next]){padding-inline:6px}
  #alignDlg .alMsg:empty{display:none}
}
@media (pointer:coarse){#alignDlg .kbd{display:none}}@media (pointer:fine){#alignDlg .touch{display:none}}
@media (max-width:600px){dialog#alignDlg{inset:var(--safe-y) var(--safe-r) var(--safe-end) var(--safe-l);width:var(--safe-w);max-width:var(--safe-w);height:var(--safe-h);max-height:var(--safe-h);border-radius:0;margin:0}#alignDlg .grp{border-right:0}}
`;
const isBar = (t?: Token) => !!t && !t.chord && isBarMark(t.text);
let cssDone = false;
function css() { if (cssDone) return; cssDone = true; const s = document.createElement('style'); s.textContent = CSS; document.head.append(s) }

/** Context-menu items for one chord (sheet, editor, import preview). */
export function chordItems(host: AlignHost, row: number, tok: number): CtxItem[] {
  const off = !host.editable();
  const step = (dir: 1 | -1) => () => apply(host, editRow(host.text(), row, (c, l) => stepChord(c, l, tok, dir, 'syl', songEnglish(host.text()))));
  return [
    { label: 'Naar vorige lettergreep', icon: 'left', off, run: step(-1) },
    { label: 'Naar volgende lettergreep', icon: 'right', off, run: step(1) },
    { label: 'Naar het begin van de regel', icon: 'start', off, run: () => apply(host, editRow(host.text(), row, (c, l) => { const s = syllables(l)[0]; const m = moveChord(c, l, tok, s ? s.col : 0); return [m.chords, m.lyric] })) },
    { label: 'Akkoord wijzigen…', icon: 'pencil', off, run: () => openAlign(host, row, tok, 'name') },
    { label: 'Uitlijnen…', icon: 'align', hint: 'Grote regel, slepen en schuiven', off, run: () => openAlign(host, row, tok) },
    { label: 'Akkoord verwijderen', icon: 'x', danger: true, off, run: () => apply(host, removeAt(host.text(), row, tok)) },
  ];
}
function apply(host: AlignHost, next: string) { if (next !== host.text()) host.apply(next) }

/**
 * Open the Uitlijnen mode on the line whose chord line is `row` (any row in a
 * section opens its first line), with chord `tok` selected.
 */
export function openAlign(host: AlignHost, row: number, tok?: number, focus?: 'name') {
  css();
  document.getElementById('alignDlg')?.remove();
  // From a row outside any sung lines (the header, an instrumental part): the next section with chords over words.
  const all = sectionsOf(host.text()).filter(s => s.pairs.length);
  const here = sectionOfRow(host.text(), row);
  const start = here?.pairs.length ? here : all.find(s => s.row > row) ?? all[0];
  if (!start) return;
  const dlg = document.createElement('dialog');
  dlg.id = 'alignDlg';
  dlg.setAttribute('aria-labelledby', 'alT');
  document.body.append(dlg);
  let secRow = start.row;
  let li = Math.max(0, start.pairs.findIndex(p => p.row === row));
  // picked: the user chose a chord, so tapping a syllable moves it; otherwise a tapped syllable waits for a chord.
  let sel = Math.max(0, tok ?? 0), pend = -1, picked = tok !== undefined;
  const undo: { before: string; after: string }[] = [], redo: typeof undo = [];
  let drag: { el: HTMLElement; tok: number; x0: number; col0: number; to: number; on: boolean; pid: number } | null = null;
  let msg = '';

  const section = (): SectionRef | null => {
    const s = sectionOfRow(host.text(), Math.max(0, secRow));
    return s && s.row === secRow ? s : sectionOfRow(host.text(), row);
  };
  const cur = () => { const s = section(); if (!s || !s.pairs.length) return null; li = Math.min(li, s.pairs.length - 1); return { s, p: s.pairs[li] } };
  const en = () => songEnglish(host.text());
  const say = (t: string) => { msg = t; const m = dlg.querySelector('.alMsg'); if (m) m.textContent = t };

  function commit(next: string, note = '') {
    const before = host.text();
    if (next === before) { if (note) say(note); return false }
    host.apply(next);
    undo.push({ before, after: host.text() }); redo.length = 0;
    if (undo.length > 100) undo.shift();
    msg = note; draw();
    return true;
  }
  function back(from: typeof undo, to: typeof undo, which: 'before' | 'after') {
    const e = from.pop();
    if (!e) return;
    const want = which === 'before' ? e.after : e.before;
    if (host.text() !== want) { undo.length = redo.length = 0; say('De tekst is intussen veranderd: ongedaan maken kan hier niet meer.'); draw(); return }
    host.apply(which === 'before' ? e.before : e.after);
    to.push(e); msg = ''; draw();
  }
  const doUndo = () => back(undo, redo, 'before');
  const doRedo = () => back(redo, undo, 'after');

  // A bar line chip moves like a bar on the sheet (bars.ts): to the gap before a word or a syllable, never pushing a chord off its syllable.
  const moveTo = (t: number, col: number) => {
    const c = cur(); if (!c) return;
    if (isBar(tokenize(c.p.chords)[t])) {
      const m = moveBarAt(host.text(), c.p.row, t, col);
      if (!m) { say('Daar past de maatstreep niet zonder een akkoord van zijn lettergreep te duwen.'); return }
      commit(m.text); sel = m.tok; draw();
      return;
    }
    let landed = -1;
    const next = editRow(host.text(), c.p.row, (ch, ly) => { const m = moveChord(ch, ly, t, col); landed = m.col; return [m.chords, m.lyric] });
    commit(next);
    if (landed >= 0) sel = tokenize(cur()!.p.chords).findIndex(x => x.col === landed);
  };
  const step = (dir: 1 | -1, unit: 'syl' | 'char') => {
    const c = cur(); if (!c) return;
    const before = tokenize(c.p.chords)[sel]?.text;
    if (isBar(tokenize(c.p.chords)[sel])) {
      const m = stepBarAt(host.text(), c.p.row, sel, dir, unit, en());
      if (!m) { say(dir < 0 ? 'Verder naar links kan niet.' : 'Hier is geen plek: de akkoorden schuiven niet opzij.'); return }
      commit(m.text); sel = m.tok; draw();
      return;
    }
    commit(editRow(host.text(), c.p.row, (ch, ly) => stepChord(ch, ly, sel, dir, unit, en())), dir < 0 ? 'Begin van de regel bereikt.' : '');
    const toks = tokenize(cur()!.p.chords);
    if (toks[sel]?.text !== before) sel = Math.max(0, toks.findIndex(x => x.text === before));
  };

  function draw() {
    const c = cur();
    if (!c) { dlg.close(); return }
    const { s, p } = c;
    const toks = tokenize(p.chords);
    sel = Math.min(Math.max(0, sel), toks.length - 1);
    const syls = syllables(p.lyric, en());
    const doubt = host.doubt?.() ?? new Set<number>();
    const ro = !host.editable();
    const anchored = new Set(toks.map(t => t.col));
    // The lyric as syllable spans (alternating shade), spaces as plain text.
    let ly = '', at = 0;
    syls.forEach((y: Syl) => {
      ly += esc(p.lyric.slice(at, y.col));
      ly += `<span class="alSyl${y.n % 2 ? ' b' : ''}${y.col === pend ? ' pend' : ''}${anchored.has(y.col) ? ' on' : ''}" data-c="${y.col}" data-e="${y.end}">${esc(p.lyric.slice(y.col, y.end))}</span>`;
      at = y.end;
    });
    ly += esc(p.lyric.slice(at)) + `<span class="alTrail" data-c="${p.lyric.replace(/\s+$/, '').length + 1}" data-tip="Na de laatste lettergreep"> </span>`;
    const chips = toks.map((t, i) => `<button class="alChip${isBar(t) ? ' bar' : ''}${i === sel ? ' sel' : ''}${doubt.has(p.row) && t.chord ? ' doubt' : ''}" data-t="${i}" tabindex="${i === sel ? 0 : -1}" style="left:${t.col}ch" aria-label="${isBar(t) ? 'Maatstreep' : 'Akkoord'} ${esc(t.text)}" ${ro ? 'disabled' : ''}>${esc(t.text)}</button>`).join('');
    const targets = copyTargets(host.text(), p.row);
    const name = s.name || 'Liedje';
    dlg.innerHTML = `<div class="alWrap">
      <div class="alHead">${icon('align')}<h2 id="alT">Uitlijnen</h2><span class="small">${esc(name)} · regel ${li + 1} van ${s.pairs.length}</span><span class="sp"></span>
        <button class="sm" data-a="undo" ${undo.length ? '' : 'disabled'} data-tip="Ongedaan maken (Ctrl+Z)" aria-label="Ongedaan maken">${icon('undo')}</button>
        <button class="sm" data-a="redo" ${redo.length ? '' : 'disabled'} data-tip="Opnieuw (Ctrl+Shift+Z)" aria-label="Opnieuw">${icon('redo')}</button>
        <button class="sm" data-a="close" aria-label="Sluiten">${icon('x')}</button></div>
      <div class="alStage"><div class="alLine"><div class="alChords">${chips}</div><div class="alLyric">${ly}</div></div></div>
      <span class="small">Sleep een akkoord naar een lettergreep, of tik een akkoord en daarna de lettergreep.<span class="kbd"> Pijltjes: per lettergreep · Alt+pijltje: per letter · Shift+pijltje: hele regel · Alt+PageDown / PageUp: ander akkoord · ↑↓: regel · Ctrl+Z: terug.</span></span>
      <div class="row">
        <span class="grp"><b class="small">Akkoord</b>
          <button class="sm" data-a="l" aria-label="Akkoord een lettergreep naar links" data-tip="Een lettergreep naar links (←)" ${ro ? 'disabled' : ''}>${icon('left')}</button>
          <button class="sm" data-a="r" aria-label="Akkoord een lettergreep naar rechts" data-tip="Een lettergreep naar rechts (→)" ${ro ? 'disabled' : ''}>${icon('right')}</button>
          <input class="alName" aria-label="Akkoordnaam" value="${esc(bareToken(toks[sel]?.text ?? ''))}" ${ro ? 'disabled' : ''}>
          <button class="sm" data-a="rename" ${ro ? 'disabled' : ''}>Wijzigen</button>
          <button class="sm" data-a="del" aria-label="Akkoord verwijderen" data-tip="Akkoord verwijderen (Delete)" ${ro ? 'disabled' : ''}>${icon('x')}</button></span>
        <span class="grp"><b class="small">Hele regel</b>
          <button class="sm" data-a="lineL" aria-label="Hele regel naar links" data-tip="Alle akkoorden van deze regel een lettergreep naar links (Shift+←)" ${ro ? 'disabled' : ''}>${icon('left')}</button>
          <button class="sm" data-a="lineR" aria-label="Hele regel naar rechts" data-tip="Alle akkoorden van deze regel een lettergreep naar rechts (Shift+→)" ${ro ? 'disabled' : ''}>${icon('right')}</button></span>
        <span class="grp"><b class="small">Hele ${esc(name)}</b>
          <button class="sm" data-a="secL" aria-label="Hele sectie naar links" data-tip="Alle akkoorden van deze sectie een lettergreep naar links" ${ro ? 'disabled' : ''}>${icon('left')}</button>
          <button class="sm" data-a="secR" aria-label="Hele sectie naar rechts" data-tip="Alle akkoorden van deze sectie een lettergreep naar rechts" ${ro ? 'disabled' : ''}>${icon('right')}</button></span>
      </div>
      ${targets.length ? `<div class="row"><span class="small">Uitlijning van ${esc(name)} kopiëren naar</span>${targets.map(t => `<button class="sm" data-a="copy" data-to="${t.row}" data-tip="${t.same ? 'Zelfde akkoordenschema: elk akkoord komt op dezelfde lettergreep (tel) als hier' : 'Zelfde aantal akkoorden, andere namen: alleen de plaatsen worden gekopieerd'}" ${ro ? 'disabled' : ''}>${icon('copy')} ${esc(t.name || 'Liedje')}${t.same ? '' : ' (andere akkoorden)'}</button>`).join('')}</div>` : ''}
      <div class="alLines" role="listbox" aria-label="Regels van ${esc(name)}">${s.pairs.map((q, i) => `<button role="option" aria-selected="${i === li}" class="${i === li ? 'on' : ''}${doubt.has(q.row) ? ' doubt' : ''}" data-li="${i}"><b>${esc(q.chords)}</b>\n${esc(q.lyric)}</button>`).join('')}</div>
      <div class="row"><button class="sm" data-a="prev" ${li ? '' : 'disabled'}>${icon('up')} Vorige regel</button><button class="sm" data-a="next" ${li + 1 < s.pairs.length ? '' : 'disabled'}>${icon('down')} Volgende regel</button>
        <span class="small alMsg" role="status">${esc(msg)}</span><span class="sp"></span><button class="pri" data-a="close">Klaar</button></div>
    </div>`;
    fit();
    // Redrawing removed the focused element: keep the keyboard on the selected chord.
    if (dlg.open && !dlg.contains(document.activeElement)) focusSel();
  }
  /** Zoom the line to fill the stage: as big as fits, never smaller than readable (then it scrolls). */
  function fit() {
    const c = cur(), stage = dlg.querySelector<HTMLElement>('.alStage'), line = dlg.querySelector<HTMLElement>('.alLine');
    if (!c || !stage || !line || !stage.clientWidth) return;
    const cols = Math.max(c.p.chords.length, c.p.lyric.length) + 3;
    line.style.fontSize = `${Math.max(18, Math.min(44, (stage.clientWidth - 34) / (cols * measureCh())))}px`;
    dlg.querySelector<HTMLElement>('.alChip.sel')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }

  // ---------- pointer: drag a chip, tap a chip, tap a syllable ----------
  const chW = () => { const l = dlg.querySelector<HTMLElement>('.alLine')!; return parseFloat(getComputedStyle(l).fontSize) * measureCh() };
  const lyric = () => cur()?.p.lyric ?? '';
  const mark = (col: number) => dlg.querySelectorAll<HTMLElement>('.alSyl').forEach(e => e.classList.toggle('tgt', +e.dataset.c! === col));
  dlg.addEventListener('pointerdown', e => {
    const chip = (e.target as HTMLElement).closest<HTMLElement>('.alChip');
    if (!chip || e.button !== 0 || !host.editable()) return;
    e.preventDefault();
    const t = +chip.dataset.t!, col0 = tokenize(cur()!.p.chords)[t].col;
    drag = { el: chip, tok: t, x0: e.clientX, col0, to: col0, on: false, pid: e.pointerId };
    try { chip.setPointerCapture(e.pointerId) } catch { /* gone */ }
  });
  dlg.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.pid) return;
    const dx = e.clientX - drag.x0, cw = chW();
    if (!drag.on && Math.abs(dx) < Math.max(5, cw * 0.4)) return;
    drag.on = true; drag.el.classList.add('drag');
    const raw = Math.max(0, drag.col0 + Math.round(dx / cw));
    drag.to = e.altKey ? raw : isBar(tokenize(cur()!.p.chords)[drag.tok]) ? snapBar(lyric(), raw, en()) : snapCol(lyric(), raw, en());
    drag.el.style.left = `${drag.to}ch`;
    mark(drag.to);
  });
  const end = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.pid) return;
    const d = drag; drag = null;
    picked = true;
    if (!d.on) { sel = d.tok; if (pend >= 0) { const p = pend; pend = -1; moveTo(d.tok, p) } else draw(); return }
    if (d.to !== d.col0) { sel = d.tok; moveTo(d.tok, d.to) } else draw();
  };
  dlg.addEventListener('pointerup', end);
  dlg.addEventListener('pointercancel', () => { drag = null; draw() });
  dlg.addEventListener('click', e => {
    const t = e.target as HTMLElement;
    const syl = t.closest<HTMLElement>('.alSyl,.alTrail');
    if (syl && host.editable()) {
      const col = +syl.dataset.c!;
      const toks = tokenize(cur()!.p.chords);
      // A chord selected: it goes here, and the next one is selected (tap, tap, tap along the line).
      if (picked && pend < 0 && toks[sel]?.col !== col) { const s0 = sel; moveTo(sel, col); if (sel === s0 && s0 + 1 < tokenize(cur()!.p.chords).length) { sel = s0 + 1; draw() } return }
      pend = pend === col ? -1 : col; draw(); return;
    }
    const li2 = t.closest<HTMLElement>('[data-li]');
    if (li2) { li = +li2.dataset.li!; sel = 0; pend = -1; draw(); return }
    const b = t.closest<HTMLElement>('[data-a]');
    if (!b || (b as HTMLButtonElement).disabled) return;
    const c = cur(); if (!c) return;
    switch (b.dataset.a) {
      case 'close': dlg.close(); break;
      case 'undo': doUndo(); break;
      case 'redo': doRedo(); break;
      case 'l': step(-1, 'syl'); break;
      case 'r': step(1, 'syl'); break;
      case 'lineL': case 'lineR': commit(editRow(host.text(), c.p.row, (ch, ly) => shiftLine(ch, ly, b.dataset.a === 'lineL' ? -1 : 1, 'syl', en())), 'Een akkoord staat al aan het begin.'); break;
      case 'secL': case 'secR': commit(shiftSection(host.text(), c.p.row, b.dataset.a === 'secL' ? -1 : 1), 'Niets te verschuiven.'); break;
      case 'del': remove(); break;
      case 'rename': rename(); break;
      case 'copy': {
        const to = +b.dataset.to!, name = b.textContent!.trim();
        if (commit(copySection(host.text(), c.s.row, to))) say(`Uitlijning gekopieerd naar ${name}.`);
        else say(`${name} stond al zo.`);
        break;
      }
      case 'prev': li--; sel = 0; pend = -1; draw(); break;
      case 'next': li++; sel = 0; pend = -1; draw(); break;
    }
  });
  function remove() {
    const c = cur(); if (!c) return;
    const n = tokenize(c.p.chords).length;
    commit(removeAt(host.text(), c.p.row, sel), '');
    if (n > 1) sel = Math.max(0, sel - 1);
  }
  function rename() {
    const c = cur(); if (!c) return;
    const v = dlg.querySelector<HTMLInputElement>('.alName')!.value.trim();
    if (!isChordToken(v)) { say(`"${v}" is geen akkoord.`); return }
    commit(editRow(host.text(), c.p.row, (ch, ly) => renameChord(ch, ly, sel, v)));
  }

  // ---------- keyboard ----------
  dlg.addEventListener('keydown', e => {
    const inInput = (e.target as HTMLElement).closest('input');
    if (inInput) { if (e.key === 'Enter') { e.preventDefault(); rename() } return }
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? doRedo() : doUndo(); return }
    if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); doRedo(); return }
    if (!host.editable()) return;
    const c = cur(); if (!c) return;
    const n = tokenize(c.p.chords).length;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const dir = e.key === 'ArrowLeft' ? -1 : 1;
      if (e.shiftKey) commit(editRow(host.text(), c.p.row, (ch, ly) => shiftLine(ch, ly, dir, e.altKey ? 'char' : 'syl', en())));
      else step(dir, e.altKey ? 'char' : 'syl');
      focusSel(); return;
    }
    if (e.altKey && (e.key === 'PageDown' || e.key === 'PageUp')) { e.preventDefault(); picked = true; sel = (sel + (e.key === 'PageUp' ? n - 1 : 1)) % n; draw(); focusSel(); return }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const s = c.s, nl = li + (e.key === 'ArrowUp' ? -1 : 1);
      if (nl >= 0 && nl < s.pairs.length) { li = nl; sel = Math.min(sel, tokenize(s.pairs[nl].chords).length - 1); pend = -1; draw(); focusSel() }
      return;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); remove(); focusSel() }
  });
  const focusSel = () => dlg.querySelector<HTMLElement>('.alChip.sel')?.focus({ preventScroll: true });

  const onResize = () => fit();
  addEventListener('resize', onResize);
  dlg.addEventListener('close', () => { removeEventListener('resize', onResize); dlg.remove() });
  draw();
  dlg.showModal();
  fit();
  if (focus === 'name') { const i = dlg.querySelector<HTMLInputElement>('.alName')!; i.focus(); i.select() } else focusSel();
  return dlg;
}

// Width of "0" relative to the font size in the monospace font (1ch).
let chRatio = 0;
function measureCh(): number {
  if (chRatio) return chRatio;
  const s = document.createElement('span');
  s.style.cssText = `position:absolute;visibility:hidden;white-space:pre;font:100px ${MONO}`;
  s.textContent = '0'.repeat(10);
  document.body.append(s);
  chRatio = s.getBoundingClientRect().width / 1000 || 0.6;
  s.remove();
  return chRatio;
}
