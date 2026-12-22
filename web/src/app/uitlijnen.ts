import { t as uiText, uiAttribute } from './i18n.ts';
// "Uitlijnen": a big, zoomed view of one sung line where every chord is a chip
// you drag (mouse or touch) or nudge onto a syllable. Works on any text host:
// the song editor (each change is a normal text edit, saved as a revision on
// its base) or the import preview. Every change goes through the host as new
// plain text; the mode keeps its own undo/redo. See docs/ANCHORING.md §6.

import { tokenize, isChordToken, bareToken, isBarMark, type Token } from '../song/chord.ts';
import { moveBarAt, snapBar, stepBarAt } from '../song/bars.ts';
import { slices } from '../song/stage.ts';
import { moveChord } from '../song/anchor.ts';
import { syllables, snapCol, type Syl } from '../song/syllable.ts';
import { editRow, stepChord, shiftLine, shiftSection, removeAt, renameChord, matchingSections, copySection, sectionAt, sectionsOf, songEnglish, type PairRef } from '../song/realign.ts';
import { esc, type CtxItem } from './core.ts';
import { t as tr } from './i18n.ts';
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
#alignDlg{color:var(--ink);background:var(--bg);border:1px solid var(--line);border-radius:18px;inset:var(--safe-y) var(--safe-r) var(--safe-end) var(--safe-l);margin:auto;
  width:calc(var(--safe-w) - clamp(16px,4vw,96px));max-width:var(--safe-w);height:min(86dvh,calc(var(--safe-h) - 16px));max-height:var(--safe-h);
  padding:0;overflow:hidden auto;scrollbar-gutter:stable;overscroll-behavior:contain;box-shadow:0 12px 60px #0004}
#alignDlg::backdrop{background:#15100c66}
#alignDlg .alWrap{display:flex;flex-direction:column;min-height:100%;gap:12px;padding:0 var(--pad) 14px;--pad:clamp(10px,1.8vw,32px)}
#alignDlg .alWrap>*{flex:none}
#alignDlg .alHead{position:sticky;z-index:5;top:0;background:var(--bg);padding:8px var(--pad);margin-inline:calc(-1 * var(--pad));border-bottom:1px solid var(--line)}
#alignDlg .alHead .small{overflow-wrap:anywhere;flex:1 1 8em;max-height:3em;overflow:auto}
#alignDlg .alHead button{flex:none;min-height:44px;min-width:44px}
@media(max-width:600px){
  #alignDlg .alHead .small{order:1;flex:1 0 100%}
  #alignDlg .alHead>.ic{display:none}
}
@media(max-height:400px){#alignDlg .alHead .small{display:none}}
#alignDlg .alHead{display:flex;align-items:center;gap:4px 8px;flex-wrap:wrap}#alignDlg .alHead h2{margin:0;font-size:18px}
#alignDlg .ic{width:16px;height:16px;vertical-align:-3px}
.alStage{overflow:auto;max-height:44dvh;scrollbar-gutter:stable;overscroll-behavior:contain;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:18px 16px}
.alLine{position:relative;font-family:${MONO};line-height:1.35;white-space:pre;user-select:none;-webkit-user-select:none;isolation:isolate}
.alLine+.alLine{margin-top:14px}
.alChords{position:relative}
.alChip{position:absolute;font:inherit;font-weight:700;line-height:1.1;height:var(--chip);padding:0 3px;text-align:left;border:0;border-radius:6px;min-height:0;
  background:color-mix(in srgb,var(--acc) 11%,var(--card));color:var(--accent-text);cursor:grab;touch-action:none;white-space:pre}
.alChip::before{content:"";position:absolute;left:var(--pin);bottom:0;top:0;border-left:3px solid var(--acc)}
.alChip.bar{cursor:ew-resize;color:var(--mut)}.alChip.bar::before,.alChip.doubt::before{border-left-style:dashed}
.alChip:hover{background:color-mix(in srgb,var(--acc) 22%,transparent)}
.alChip.sel{background:var(--action);color:#fff;outline:2px solid color-mix(in srgb,var(--acc) 40%,transparent);outline-offset:1px}
.alChip.drag{cursor:grabbing;z-index:3;pointer-events:none;box-shadow:0 6px 18px #0003}
.alLine:has(.drag){z-index:3}
.alChip.doubt:not(.sel){border-left-style:dashed;background:repeating-linear-gradient(135deg,#f5b40033 0 .2em,transparent .2em .4em)}
.alChip::after{content:"";position:absolute;left:var(--pin);top:100%;height:var(--stem);border-left:2px solid var(--acc);opacity:.65;z-index:-1;pointer-events:none}
.alLyric{display:block;min-height:1.35em}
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
#alignDlg .alIntro{display:flex;align-items:center;flex-wrap:wrap;gap:8px 18px}
#alignDlg .alPurpose{margin:0;flex:1 1 270px;line-height:1.45}
#alignDlg .alPurpose b{color:var(--ink)}
#alignDlg .alJump{display:flex;gap:8px;align-items:center;min-width:0;max-width:100%}
#alignDlg .alJump select{height:44px;min-width:0;max-width:100%;font-size:16px}
#alignDlg .alJump [data-al-section]{width:min(28vw,340px)}
#alignDlg .alJump [data-al-line]{flex:none;max-width:48%}
#alignDlg [data-a=copy]{max-width:100%;white-space:normal;overflow-wrap:anywhere;min-height:44px}
#alignDlg .alCopies summary{cursor:pointer;min-height:44px;align-content:center}
#alignDlg .alCopies .row{max-height:24dvh;overflow:auto}
#alignDlg .alWork{display:contents}
#alignDlg .grp{min-width:0;max-width:100%}
#alignDlg .grp button{min-width:44px;min-height:44px;justify-content:center}
#alignDlg .grp input{min-height:44px}
#alignDlg .grp b{overflow-wrap:anywhere;white-space:normal}
#alignDlg .alLines{min-height:0;grid-auto-rows:max-content;max-height:36dvh;display:grid;align-content:start;grid-template-columns:minmax(0,1fr);gap:4px;flex:1 0 8em;overflow:auto;scrollbar-gutter:stable}
.alLines button{display:grid;gap:6px;grid-template-columns:minmax(0,1fr);text-align:left;font:clamp(14px,1.2vw,18px)/1.35 ${MONO};white-space:pre;min-height:44px;padding:8px;background:transparent;border-color:transparent}
.alLines .alPreview{display:block;white-space:pre-wrap;overflow-wrap:anywhere}
.alPreview b,.alPreview span{display:block}
#alignDlg .alFoot{position:sticky;bottom:0;background:var(--bg);padding-block:6px;z-index:2}
#alignDlg .alFoot button{min-height:44px;min-width:44px}
.alLines button.on{border-color:var(--acc);background:color-mix(in srgb,var(--acc) 8%,transparent);color:inherit}
.alLines button b{color:var(--accent-text)}
.alLines button.doubt{box-shadow:inset 3px 0 0 #f5b400}
#alignDlg .alMsg{min-height:1.2em}
@media(max-width:600px){
  #alignDlg .grp{min-width:0;max-width:100%;margin:0;padding:0;flex-wrap:wrap}
  #alignDlg .grp:first-child{width:100%;display:grid;grid-template-columns:44px 44px minmax(0,1fr) auto 44px}
  #alignDlg .grp:first-child b{grid-column:1/-1}
  #alignDlg .grp b{overflow-wrap:anywhere}
  #alignDlg .grp button{padding-inline:5px}
  #alignDlg .grp input.alName{width:100%;min-width:0;font-size:16px;padding-inline:6px}
  #alignDlg .alLines{grid-template-columns:minmax(0,1fr)}
  #alignDlg .alFoot{gap:4px}
  #alignDlg .alFoot button{font-size:12px;padding-inline:6px}
  #alignDlg .alWrap{gap:8px}
  #alignDlg .alMsg{order:-1;flex:1 0 100%}
  #alignDlg .kbd{display:none}
  #alignDlg .alStage{padding:12px 8px}
  dialog#alignDlg{scroll-padding-top:94px;scroll-padding-bottom:62px}
  #alignDlg .row>.small{overflow-wrap:anywhere}
  #alignDlg :is([data-a=prev],[data-a=next]){padding-inline:6px}
  #alignDlg .alMsg:empty{display:none}
}
@media(max-width:700px){
  #alignDlg .alJump{width:100%}
  #alignDlg .alJump [data-al-section]{flex:1}
}
@media(min-width:1100px) and (min-height:640px){
  #alignDlg .alWrap{height:100%;display:grid;grid-template-columns:minmax(0,1fr) clamp(300px,24vw,420px);grid-template-rows:auto auto minmax(0,1fr) auto}
  #alignDlg :is(.alHead,.alIntro,.alFoot){grid-column:1/-1}
  #alignDlg .alWork{display:flex;flex-direction:column;min-width:0;overflow:auto;gap:12px;scrollbar-gutter:stable}
  #alignDlg .alWork>*{flex:none}
  #alignDlg .alLines{max-height:none;min-width:0;border-left:1px solid var(--line);padding-left:10px}
  #alignDlg .alLines button{font-size:15px}
}
@media(max-width:350px){#alignDlg .alFoot .ic{display:none}}
@media (pointer:coarse){#alignDlg .kbd{display:none}}@media (pointer:fine){#alignDlg .touch{display:none}}
@media (max-width:600px){dialog#alignDlg{inset:var(--safe-y) var(--safe-r) var(--safe-end) var(--safe-l);width:var(--safe-w);max-width:var(--safe-w);height:var(--safe-h);max-height:var(--safe-h);border-radius:0;margin:0}#alignDlg .grp{border-right:0}}
`;
const isBar = (t?: Token) => !!t && !t.chord && isBarMark(t.text);
let cssDone = false;
function css() { if (cssDone) return; cssDone = true; const s = document.createElement('style'); s.textContent = CSS; document.head.append(s) }

// Use the sheet's whitespace and chord boundaries, retaining source columns.
// A print sheet can shrink an indivisible word indefinitely. Touch targets
// need a floor, so break such a word at a syllable (or character) instead.
function visualRows(p: PairRef, cols: number, marks: Token[], sylls: Syl[] = []) {
  const width = Math.max(p.chords.length, p.lyric.length);
  const out: { start: number; end: number }[] = [];
  for (const row of slices({ width, lyric: p.lyric, marks }, cols)) {
    let start = row.start;
    while (row.end - start > cols * 1.12) {
      let end = start + cols;
      for (let i = sylls.length - 1; i >= 0; i--) {
        if (sylls[i].col > end) continue;
        if (sylls[i].col > start + cols / 2) end = sylls[i].col;
        break;
      }
      const crossing = marks.find(t => t.col < end && t.col + t.text.length > end);
      if (crossing) end = crossing.col > start ? crossing.col : start + crossing.text.length;
      if (end < row.end && /[\uDC00-\uDFFF]/.test(p.lyric[end])) end--;
      if (end <= start || end >= row.end) break;
      out.push({ start, end });
      start = end;
    }
    out.push({ start, end: row.end });
  }
  return out;
}

/** Context-menu items for one chord (sheet, editor, import preview). */
export function chordItems(host: AlignHost, row: number, tok: number): CtxItem[] {
  const off = !host.editable();
  const step = (dir: 1 | -1) => () => apply(host, editRow(host.text(), row, (c, l) => stepChord(c, l, tok, dir, 'syl', songEnglish(host.text()))));
  return [
    { label: uiText('uiOpnames.naarVorigeLettergreep'), icon: 'left', off, run: step(-1) },
    { label: uiText('uiOpnames.naarVolgendeLettergreep'), icon: 'right', off, run: step(1) },
    { label: uiText('uiOpnames.naarHetBeginVanDe'), icon: 'start', off, run: () => apply(host, editRow(host.text(), row, (c, l) => { const s = syllables(l)[0]; const m = moveChord(c, l, tok, s ? s.col : 0); return [m.chords, m.lyric] })) },
    { label: uiText('uiOpnames.akkoordWijzigen'), icon: 'pencil', off, run: () => openAlign(host, row, tok, 'name') },
    { label: uiText('copy.align'), icon: 'align', hint: tr('align.question'), off, run: () => openAlign(host, row, tok) },
    { label: uiText('uiOpnames.akkoordVerwijderen'), icon: 'x', danger: true, off, run: () => apply(host, removeAt(host.text(), row, tok)) },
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
  // A drag only changes the candidate column. Parse the sheet again after
  // a text edit, never on every pointer movement through a long verse.
  let source = host.text(), sections = sectionsOf(source), english = songEnglish(source);
  const sheet = () => {
    const next = host.text();
    if (source !== next) {
      source = next;
      sections = sectionsOf(source);
      english = songEnglish(source);
    }
    return sections;
  };
  const all = sections.filter(s => s.pairs.length);
  const here = sectionAt(sections, row);
  const start = here?.pairs.length ? here : all.find(s => s.row > row) ?? all[0];
  if (!start) return;
  const dlg = document.createElement('dialog');
  dlg.id = 'alignDlg';
  dlg.setAttribute('aria-labelledby', 'alT');
  dlg.setAttribute('aria-describedby', 'alPurpose');
  document.body.append(dlg);
  let secRow = start.row;
  let li = Math.max(0, start.pairs.findIndex(p => p.row === row));
  // picked: the user chose a chord, so tapping a syllable moves it; otherwise a tapped syllable waits for a chord.
  let sel = Math.max(0, tok ?? 0), pend = -1, picked = tok !== undefined;
  const undo: { before: string; after: string; secRow: number; line: number }[] = [], redo: typeof undo = [];
  let drag: { el: HTMLElement; tok: number; x0: number; y0: number; col0: number; to: number; on: boolean; pid: number } | null = null;
  let msg = '';

  const section = () => sheet().find(s => s.row === secRow) ?? sectionAt(sections, row);
  let lastSection: ReturnType<typeof section>, lastTargets: ReturnType<typeof matchingSections> = [];
  const cur = () => { const s = section(); if (!s || !s.pairs.length) return null; li = Math.min(li, s.pairs.length - 1); return { s, p: s.pairs[li] } };
  const en = () => english;
  const say = (t: string) => { msg = t; const m = dlg.querySelector('.alMsg'); if (m) m.textContent = t };

  function commit(next: string, note = '') {
    const before = host.text();
    if (next === before) { if (note) say(note); return false }
    host.apply(next);
    undo.push({ before, after: host.text(), secRow, line: li }); redo.length = 0;
    if (undo.length > 100) undo.shift();
    msg = note; draw();
    return true;
  }
  function back(from: typeof undo, to: typeof undo, which: 'before' | 'after') {
    const e = from.pop();
    if (!e) return;
    const want = which === 'before' ? e.after : e.before;
    if (host.text() !== want) { undo.length = redo.length = 0; say(uiText('uiOpnames.deTekstIsIntussenVeranderd')); draw(); return }
    host.apply(which === 'before' ? e.before : e.after);
    secRow = e.secRow; li = e.line; pend = -1;
    to.push(e); msg = ''; draw();
  }
  const doUndo = () => back(undo, redo, 'before');
  const doRedo = () => back(redo, undo, 'after');

  // A bar line chip moves like a bar on the sheet (bars.ts): to the gap before a word or a syllable, never pushing a chord off its syllable.
  const moveTo = (t: number, col: number) => {
    const c = cur(); if (!c) return;
    if (isBar(tokenize(c.p.chords)[t])) {
      const m = moveBarAt(host.text(), c.p.row, t, col);
      if (!m) { say(uiText('uiLiedjes.daarPastDeMaatstreepNiet')); return }
      commit(m.text); sel = m.tok; draw();
      return;
    }
    let landed = -1;
    const next = editRow(host.text(), c.p.row, (ch, ly) => { const m = moveChord(ch, ly, t, col); landed = m.col; return [m.chords, m.lyric] });
    commit(next);
    if (landed >= 0) {
      const moved = tokenize(cur()!.p.chords).findIndex(x => x.col === landed);
      if (moved !== sel) { sel = moved; draw() }
    }
  };
  const step = (dir: 1 | -1, unit: 'syl' | 'char') => {
    const c = cur(); if (!c) return;
    const before = tokenize(c.p.chords)[sel]?.text;
    if (isBar(tokenize(c.p.chords)[sel])) {
      const m = stepBarAt(host.text(), c.p.row, sel, dir, unit, en());
      if (!m) { say(dir < 0 ? uiText('uiLiedjes.verderNaarLinksKanNiet') : uiText('uiLiedjes.hierIsGeenPlekDe')); return }
      commit(m.text); sel = m.tok; draw();
      return;
    }
    commit(editRow(host.text(), c.p.row, (ch, ly) => stepChord(ch, ly, sel, dir, unit, en())), dir < 0 ? uiText('uiOpnames.beginVanDeRegelBereikt') : '');
    const toks = tokenize(cur()!.p.chords);
    if (toks[sel]?.text !== before) sel = Math.max(0, toks.findIndex(x => x.text === before));
  };

  function draw() {
    const c = cur();
    if (!c) { dlg.close(); return }
    const { s, p } = c;
    const toks = tokenize(p.chords);
    sel = Math.min(Math.max(0, sel), toks.length - 1);
    const doubt = host.doubt?.() ?? new Set<number>();
    const ro = !host.editable();
    if (s !== lastSection) {
      lastSection = s;
      lastTargets = matchingSections(sections, s);
    }
    const targets = lastTargets;
    const choices = sections.filter(q => q.pairs.length);
    const jump = choices.length > 1 || s.pairs.length > 1;
    // Match the section selector's numbering when headings repeat.
    const labels = new Map<number,string>();
    const names = new Set(choices.map(q => q.name));
    if (names.size !== choices.length) choices.forEach((q,i) => labels.set(q.row, `${i+1}. ${q.name || uiText('uiLiedjes.liedje')}`));
    const copies = targets.map(t => `<button class="sm" data-a="copy" data-to="${t.row}" data-tip="${t.same ? uiText('uiOpnames.zelfdeAkkoordenschemaElkAkkoordKomt') : uiText('uiOpnames.zelfdeAantalAkkoordenAndereNamen')}" ${ro ? 'disabled' : ''}>${icon('copy')} ${esc(labels.get(t.row) || t.name || uiText('uiLiedjes.liedje'))}${t.same ? '' : ` ${uiText('uiOpnames.andereAkkoorden')}`}</button>`).join('');
    const name = s.name || uiText('uiLiedjes.liedje');
    dlg.innerHTML = `<div class="alWrap">
      <div class="alHead">${icon('align')}<h2 id="alT">${uiText('uiLiedjes.uitlijnen')}</h2>${jump ? '' : `<span class="small">${esc(name)}</span>`}<span class="sp"></span>
        <button class="sm" data-a="undo" ${undo.length ? '' : 'disabled'} data-tip="${uiAttribute('uiOpnames.ongedaanMakenCtrlZ')}" aria-label="${uiAttribute('uiAgenda.ongedaanMaken')}">${icon('undo')}</button>
        <button class="sm" data-a="redo" ${redo.length ? '' : 'disabled'} data-tip="${uiAttribute('uiOpnames.opnieuwCtrlShiftZ')}" aria-label="${uiAttribute('uiOpnames.opnieuw')}">${icon('redo')}</button>
        <button class="sm" data-a="close" aria-label="${uiAttribute('firstcard.close')}">${icon('x')}</button></div>
      <div class="alIntro">
        <p class="small alPurpose" id="alPurpose"><b>${esc(tr('align.question'))}</b> ${esc(tr('align.timing'))}</p>
        ${jump ? `<div class="alJump">
          <select data-al-section aria-label="${esc(tr('align.section'))}" ${choices.length<2?'disabled':''}>${choices.map((q,i) => `<option value="${q.row}" ${q===s?'selected':''}>${i+1}. ${esc(q.name || uiText('uiLiedjes.liedje'))}</option>`).join('')}</select>
          <select data-al-line aria-label="${esc(tr('align.line'))}" ${s.pairs.length<2?'disabled':''}>${s.pairs.map((_,i) => `<option value="${i}" ${i===li?'selected':''}>${esc(tr('align.line'))} ${i+1} / ${s.pairs.length}</option>`).join('')}</select>
        </div>` : ''}
      </div>
      <div class="alWork">
      <div class="alStage"></div>
      <span class="small">${uiText('uiOpnames.sleepEenAkkoordNaarEen')}<span class="kbd"> ${uiText('uiOpnames.pijltjesPerLettergreepAltPijltje')}</span></span>
      <div class="row">
        <span class="grp"><b class="small">${uiText('uiLiedjes.akkoord')}</b>
          <button class="sm" data-a="l" aria-label="${uiAttribute('uiOpnames.akkoordEenLettergreepNaarLinks')}" data-tip="${uiAttribute('uiOpnames.eenLettergreepNaarLinks')}" ${ro ? 'disabled' : ''}>${icon('left')}</button>
          <button class="sm" data-a="r" aria-label="${uiAttribute('uiOpnames.akkoordEenLettergreepNaarRechts')}" data-tip="${uiAttribute('uiOpnames.eenLettergreepNaarRechts')}" ${ro ? 'disabled' : ''}>${icon('right')}</button>
          <input class="alName" aria-label="${uiAttribute('uiOpnames.akkoordnaam')}" value="${esc(bareToken(toks[sel]?.text ?? ''))}" ${ro ? 'disabled' : ''}>
          <button class="sm" data-a="rename" ${ro ? 'disabled' : ''}>${uiText('set.change')}</button>
          <button class="sm" data-a="del" aria-label="${uiAttribute('uiOpnames.akkoordVerwijderen')}" data-tip="${uiAttribute('uiOpnames.akkoordVerwijderenDelete')}" ${ro ? 'disabled' : ''}>${icon('x')}</button></span>
        <span class="grp"><b class="small">${uiText('uiOpnames.heleRegel')}</b>
          <button class="sm" data-a="lineL" aria-label="${uiAttribute('uiOpnames.heleRegelNaarLinks')}" data-tip="${uiAttribute('uiOpnames.alleAkkoordenVanDezeRegel')}" ${ro ? 'disabled' : ''}>${icon('left')}</button>
          <button class="sm" data-a="lineR" aria-label="${uiAttribute('uiOpnames.heleRegelNaarRechts')}" data-tip="${uiAttribute('uiOpnames.alleAkkoordenVanDezeRegel2')}" ${ro ? 'disabled' : ''}>${icon('right')}</button></span>
        <span class="grp"><b class="small">${uiText('uiOpnames.hele')} ${esc(name)}</b>
          <button class="sm" data-a="secL" aria-label="${uiAttribute('uiOpnames.heleSectieNaarLinks')}" data-tip="${uiAttribute('uiOpnames.alleAkkoordenVanDezeSectie')}" ${ro ? 'disabled' : ''}>${icon('left')}</button>
          <button class="sm" data-a="secR" aria-label="${uiAttribute('uiOpnames.heleSectieNaarRechts')}" data-tip="${uiAttribute('uiOpnames.alleAkkoordenVanDezeSectie2')}" ${ro ? 'disabled' : ''}>${icon('right')}</button></span>
      </div>
      ${targets.length>3 ? `<details class="alCopies"><summary>${uiText('uiOpnames.uitlijningKopierenNaar')}</summary><div class="row">${copies}</div></details>`
        : copies ? `<div class="row"><span class="small">${uiText('uiOpnames.uitlijningVan')} ${esc(name)} ${uiText('uiOpnames.kopierenNaar')}</span>${copies}</div>` : ''}
      </div>
      <div class="alLines" role="listbox" aria-label="${uiAttribute('uiOpnames.regelsVan')} ${esc(name)}">${s.pairs.map((q, i) => `<button role="option" tabindex="${i === li ? 0 : -1}" aria-selected="${i === li}" class="${i === li ? 'on' : ''}${doubt.has(q.row) ? ' doubt' : ''}" data-li="${i}"></button>`).join('')}</div>
      <div class="row alFoot"><button class="sm" data-a="prev" ${li ? '' : 'disabled'}>${icon('up')} ${uiText('uiOpnames.vorigeRegel')}</button><button class="sm" data-a="next" ${li + 1 < s.pairs.length ? '' : 'disabled'}>${icon('down')} ${uiText('uiOpnames.volgendeRegel')}</button>
        <span class="small alMsg" role="status">${esc(msg)}</span><span class="sp"></span><button class="pri" data-a="close">${tr('runband.finish')}</button></div>
    </div>`;
    fit();
    // Redrawing removed the focused element: keep the keyboard on the selected chord.
    if (dlg.open && !dlg.contains(document.activeElement)) focusSel();
  }
  // Redraw just the measured rows on resize. The rename field and undo
  // stack survive rotations, pinch zoom and the phone keyboard opening.
  function fit() {
    const c = cur(), stage = dlg.querySelector<HTMLElement>('.alStage');
    if (!c || !stage?.clientWidth || drag) return;
    const { p, s } = c;
    const refocus = document.activeElement?.matches('.alChip.sel');
    const marks = tokenize(p.chords), sylls = syllables(p.lyric, en());
    const anchored = new Set(marks.map(t => t.col));
    const doubt = host.doubt?.().has(p.row), ro = !host.editable();
    const cs = getComputedStyle(stage);
    const width = stage.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 4;
    const chars = Math.max(p.chords.length, p.lyric.length + 2);
    const font = Math.max(18, Math.min(48, width / (chars * measureCh())));
    const cols = Math.max(4, Math.floor(width / (font * measureCh())));
    const rows = visualRows(p, cols, marks, sylls);
    stage.innerHTML = rows.map(({ start, end }, n) => {
      const last = n === rows.length - 1;
      const size = Math.min(font, width / ((end - start + (last ? 2 : 0)) * measureCh()));
      const cell = size * measureCh();
      const height = Math.max(44, Math.ceil(size * 1.3));
      const step = height + 6;
      // Pack from the lyric upwards. If a target is too close to the
      // previous one, move the chip up, leaving its anchor at the same x.
      const edges: number[] = [];
      const chips = marks.map((t, i) => {
        if (t.col < start || t.col >= end) return '';
        const anchor = (t.col - start) * cell;
        const w = Math.min(width, Math.max(44, Math.ceil(t.text.length * cell) + 10));
        const left = Math.min(anchor, width - w);
        let lane = edges.findIndex(right => right + 6 <= left);
        if (lane < 0) lane = edges.length;
        edges[lane] = left + w;
        const style = `width:${w}px;left:${left}px;bottom:${lane * step + 6}px;--pin:${anchor - left}px;--stem:${lane * step + 8}px`;
        return `<button class="alChip${isBar(t) ? ' bar' : ''}${i === sel ? ' sel' : ''}${doubt && t.chord ? ' doubt' : ''}" data-t="${i}" tabindex="${i === sel ? 0 : -1}" style="${style}" aria-label="${isBar(t) ? 'Maatstreep' : 'Akkoord'} ${esc(t.text)}" ${ro ? 'disabled' : ''}>${esc(t.text)}</button>`;
      }).join('');
      let text = '', at = start;
      for (const y of sylls) {
        if (y.end <= start || y.col >= end) continue;
        const from = Math.max(y.col, start);
        text += esc(p.lyric.slice(at, from));
        at = Math.min(end, y.end);
        text += `<span class="alSyl${y.n % 2 ? ' b' : ''}${y.col === pend ? ' pend' : ''}${anchored.has(y.col) ? ' on' : ''}" data-c="${y.col}" data-e="${y.end}">${esc(p.lyric.slice(from, at))}</span>`;
      }
      text += esc(p.lyric.slice(at, end));
      if (last) text += `<span class="alTrail" data-c="${p.lyric.trimEnd().length + 1}" data-tip="${uiAttribute('uiOpnames.naDeLaatsteLettergreep')}"> </span>`;
      return `<div class="alLine" data-start="${start}" data-end="${end}" style="font-size:${size}px;--chip:${height}px"><div class="alChords" style="height:${edges.length * step}px">${chips}</div><div class="alLyric">${text}</div></div>`;
    }).join('');

    // Wrap the preview in pairs too. CSS wrapping two strings separately
    // severs the link between the chord and the word directly beneath it.
    const options = dlg.querySelectorAll<HTMLElement>('[data-li]');
    const preview = options[0];
    if (!preview || options.length !== s.pairs.length) return;
    const capacity = Math.max(4, Math.floor((preview.clientWidth - 20) / (parseFloat(getComputedStyle(preview).fontSize) * measureCh())));
    options.forEach((option, i) => {
      const pair = s.pairs[i];
      option.innerHTML = visualRows(pair, capacity, tokenize(pair.chords)).map(({ start, end }) => {
        const size = Math.min(1, capacity / (end - start));
        return `<span class="alPreview" style="font-size:${size}em"><b>${esc(pair.chords.slice(start, end))}</b><span>${esc(pair.lyric.slice(start, end))}</span></span>`;
      }).join('');
    });
    const list = preview.parentElement!, active = options[li];
    list.scrollTop += active.getBoundingClientRect().top - list.getBoundingClientRect().top - Math.max(0, (list.clientHeight - active.offsetHeight) / 2);
    dlg.querySelector<HTMLElement>('.alChip.sel')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (refocus) focusSel();
  }

  dlg.addEventListener('change', e => {
    const target = e.target;
    if (!(target instanceof HTMLSelectElement)) return;
    if (target.hasAttribute('data-al-section')) { secRow = +target.value; li = 0 }
    else if (target.hasAttribute('data-al-line')) li = +target.value;
    else return;
    sel = 0; pend = -1; picked = false; msg = '';
    draw(); focusSel();
  });

  // ---------- pointer: drag a chip, tap a chip, tap a syllable ----------
  const lyric = () => cur()?.p.lyric ?? '';
  const mark = (col: number) => dlg.querySelectorAll<HTMLElement>('.alSyl').forEach(e => e.classList.toggle('tgt', +e.dataset.c! === col));
  dlg.addEventListener('pointerdown', e => {
    const chip = (e.target as HTMLElement).closest<HTMLElement>('.alChip');
    if (!chip || e.button !== 0 || !host.editable()) return;
    e.preventDefault();
    const t = +chip.dataset.t!, col0 = tokenize(cur()!.p.chords)[t].col;
    drag = { el: chip, tok: t, x0: e.clientX, y0: e.clientY, col0, to: col0, on: false, pid: e.pointerId };
    try { chip.setPointerCapture(e.pointerId) } catch { /* gone */ }
  });
  dlg.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.pid) return;
    const dx = e.clientX - drag.x0, dy = e.clientY - drag.y0;
    if (!drag.on && Math.hypot(dx, dy) < 5) return;
    const stage = dlg.querySelector<HTMLElement>('.alStage')!;
    const bounds = stage.getBoundingClientRect();
    if (dy > 12 && e.clientY > bounds.bottom - 20) stage.scrollTop += 12;
    if (dy < -12 && e.clientY < bounds.top + 20) stage.scrollTop -= 12;
    const lines = [...stage.querySelectorAll<HTMLElement>('.alLine')];
    const line = lines.find(node => e.clientY <= node.getBoundingClientRect().bottom + 7) ?? lines[lines.length - 1];
    const box = line.getBoundingClientRect(), cell = parseFloat(getComputedStyle(line).fontSize) * measureCh();
    const start = +line.dataset.start!, end = +line.dataset.end!;
    const raw = Math.max(start, Math.min(end + (line === lines.at(-1) ? 1 : -1), start + Math.floor((e.clientX - box.left) / cell)));
    const syl = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('.alSyl');
    drag.on = true;
    drag.el.classList.add('drag');
    drag.to = e.altKey ? raw : isBar(tokenize(cur()!.p.chords)[drag.tok]) ? snapBar(lyric(), raw, en())
      : syl ? +syl.dataset.c! : snapCol(lyric(), raw, en());
    const origin = drag.el.parentElement!.getBoundingClientRect();
    const x = Math.max(0, Math.min(box.width - drag.el.offsetWidth, (drag.to - start) * cell));
    drag.el.style.left = x + 'px';
    drag.el.style.transform = 'translateY(' + (box.top - origin.top) + 'px)';
    mark(drag.to);
  });
  const end = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.pid) return;
    const d = drag; drag = null;
    picked = true;
    if (!d.on) { sel = d.tok; if (pend >= 0) { const p = pend; pend = -1; moveTo(d.tok, p) } else draw(); return }
    if (d.to !== d.col0) { sel = d.tok; moveTo(d.tok, d.to) }
    if (d.el.isConnected) draw();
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
    if (li2) { dlg.scrollTop = 0; li = +li2.dataset.li!; sel = 0; pend = -1; draw(); return }
    const b = t.closest<HTMLElement>('[data-a]');
    if (!b || (b as HTMLButtonElement).disabled) return;
    const c = cur(); if (!c) return;
    switch (b.dataset.a) {
      case 'close': dlg.close(); break;
      case 'undo': doUndo(); break;
      case 'redo': doRedo(); break;
      case 'l': step(-1, 'syl'); break;
      case 'r': step(1, 'syl'); break;
      case 'lineL': case 'lineR': commit(editRow(host.text(), c.p.row, (ch, ly) => shiftLine(ch, ly, b.dataset.a === 'lineL' ? -1 : 1, 'syl', en())), uiText('uiOpnames.eenAkkoordStaatAlAan')); break;
      case 'secL': case 'secR': commit(shiftSection(host.text(), c.p.row, b.dataset.a === 'secL' ? -1 : 1), uiText('uiOpnames.nietsTeVerschuiven')); break;
      case 'del': remove(); break;
      case 'rename': rename(); break;
      case 'copy': {
        const to = +b.dataset.to!, name = b.textContent!.trim();
        if (commit(copySection(host.text(), c.s.row, to))) say(`${uiText('uiOpnames.uitlijningGekopieerdNaar')} ${name}.`);
        else say(`${name} ${uiText('uiOpnames.stondAlZo')}`);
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
    if ((e.target as HTMLElement).closest('select')) return;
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
