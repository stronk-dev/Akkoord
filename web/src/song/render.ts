// Fit -> HTML. Every block is absolutely positioned where layout.ts placed it,
// so what prints is exactly what was measured.

import { roleIcon } from '../app/roleicon.ts';
import { tokenize, bareToken, isBarMark, rhythmMark, type RhythmMark } from './chord.ts';
import { fmtClock, rowOf, headRow, sectionKants, kantsOn, type Song, type Section } from './parse.ts';
import { spread, fillRuns, retext, sourceCol } from './anchor.ts';
import { ROWS, noteRows, roomy, kantRows, KANT_SIZE, contentWidth, pageLeft, isFront, type Fit, type FitOptions, type Block } from './layout.ts';
import { stageHeader, stageNoteRows, type StageFrame, type Flow, type Slice } from './stage.ts';
import { showChord, PLAIN, type Notation } from './display.ts';
import { staffGroups, staffRowHtml, STAFF_CSS, type StaffGroup } from './staff.ts';
import { cueForMe, partCue, sings, soundKey, type Voice } from './cues.ts';

/**
 * Part cues on this reader's sheet (W79, W80): the voices they sing (their own
 * lines stand out), whether they play keys, their own sounds per band cue
 * (personal, never in the song), and whether a keys player may add one here
 * (a band song on screen). Words come from the app's language.
 */
export interface CueView { voices?: ReadonlySet<Voice>; /** the parts and instrument I play: whose sound cues are mine (M68) */ plays?: readonly string[]; sounds?: Readonly<Record<string, string>>; edit?: boolean; words?: { own: string; add: string } }
const NONE: ReadonlySet<Voice> = new Set();

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** A non-chord token on a chord line; a bar line ("|", "||", "|:") is marked so the sheet can move it. */
const direction: Record<RhythmMark, string> = {
  HIT: 'Samen aanslaan', STOP: 'Samen stoppen', PUSH: 'Net vóór de tel inzetten',
  'N.C.': 'Geen akkoord', TACET: 'Niet spelen', FERMATE: 'Aanhouden tot het teken',
  VAMP: 'Herhalen tot de cue',
};
function markHtml(text: string, tok: number) {
  const cue = rhythmMark(text);
  if (cue) return `<span class="ak-rhythm" data-rhythm="${cue}" data-t="${tok}" title="${direction[cue]}">${esc(text.toUpperCase())}</span>`;
  return `<span class="ak-m${isBarMark(text) ? ' ak-bar' : ''}" data-t="${tok}">${esc(text)}</span>`;
}

/** Chord line with chord symbols wrapped for styling; spacing kept verbatim. */
export function chordLineHtml(line: string, n: Notation = PLAIN): string {
  let out = '', pos = 0;
  for (const [k, t] of tokenize(line).entries()) {
    out += esc(line.slice(pos, t.col));
    if (t.chord) {
      const bare = bareToken(t.text), i = t.text.indexOf(bare);
      const shown = t.text.slice(0, i) + showChord(bare, n) + t.text.slice(i + bare.length);
      out += `<b class="ak-c" data-c="${esc(bare.replace(/^\((.*)\)$/, '$1'))}" data-t="${k}">${esc(shown)}</b>`;
    } else out += markHtml(t.text, k);
    pos = t.col + t.text.length;
  }
  return out;
}

/** A chord line above a wrapped staff: the chords of columns [start, end), after the staff's names. */
function chordSliceHtml(line: string, n: Notation, slice: Slice | undefined, head: number): string {
  if (!slice || (!slice.start && slice.end >= line.length)) return chordLineHtml(line, n);
  const lead = slice.start ? head : 0;
  let out = '', w = 0;
  for (const [k, t] of tokenize(line).entries()) {
    if (t.col < slice.start || t.col >= slice.end || (slice.start && t.col === slice.start && !t.chord)) continue;
    const col = t.col - slice.start + lead;
    out += ' '.repeat(Math.max(0, col - w));
    let shown = t.text;
    if (t.chord) {
      const bare = bareToken(t.text), i = t.text.indexOf(bare);
      shown = t.text.slice(0, i) + showChord(bare, n) + t.text.slice(i + bare.length);
      out += `<b class="ak-c" data-c="${esc(bare.replace(/^\((.*)\)$/, '$1'))}" data-t="${k}">${esc(shown)}</b>`;
    } else out += markHtml(t.text, k);
    w = col + shown.length;
  }
  return out;
}

/**
 * A chord line over its lyric, laid out by anchors (docs/ANCHORING.md): each
 * chord over the lyric character it belongs to, shown with its displayed name;
 * where a name would run into the next chord the lyric is spread apart (a gap
 * between words, a light "-" run inside a word) instead of overlapping. Chords
 * carry their token index (data-t) so the sheet can move them in the text.
 */
export function pairHtml(chords: string, lyric: string, n: Notation = PLAIN, slice?:Slice, k = 1, cw = 0.6): { chords: string; lyric: string; offset?: number } {
  // Chords drawn k times the text size (cw: one char in em) sit in a box as wide as the room the spread kept (roomy).
  const sp = slice?.pair ?? spread(chords, lyric, roomy(t => retext(t, b => showChord(b, n)), k));
  const toks = tokenize(chords);
  const lead = ' '.repeat(slice?.lead ?? 0);
  let c = '', w = slice?.start??0;
  for (const x of sp.chords) {
    if (slice && (x.col<slice.start || x.col>=slice.end)) continue;
    if (slice?.pair && x.col === slice.wordsEnd && !isBarMark(x.text)) continue;
    c += ' '.repeat(Math.max(0, x.col - w)); w = x.col + x.text.length;
    if (x.chord) {
      const bare = bareToken(toks[x.tok].text), name = k === 1 ? x.text : x.text.trimEnd();
      const box = k === 1 ? '' : ` data-w="${x.text.length}" style="width:${+(x.text.length * cw / k).toFixed(4)}em"`;
      c += `<b class="ak-c" data-c="${esc(bare.replace(/^\((.*)\)$/, '$1'))}" data-t="${x.tok}"${box}>${esc(name)}</b>`;
    } else c += markHtml(x.text, x.tok);
  }
  const offset = slice?.start ? sourceCol(sp.lyric, slice.start) : 0;
  const words = slice ? sp.lyric.slice(slice.start, slice.wordsEnd ?? slice.end) : sp.lyric;
  let l = lead, at = 0;
  for (const [a, b, inside] of fillRuns(words)) {
    l += esc(words.slice(at, a)) + `<span class="ak-f">${(inside ? '-' : ' ').repeat(b - a)}</span>`;
    at = b;
  }
  l += esc(words.slice(at));
  return { chords: c && lead + c, lyric: l, ...(offset ? { offset } : {}) };
}

const PENCIL = `<svg viewBox="0 0 24 24" style="width:.95em;height:.95em;vertical-align:-.12em;margin-right:.3em" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19z"/></svg>`;

/** The margin for kanttekeningen: its width in characters (Frame.kant), the char advance in em, whether this block starts its section. */
interface KantView { ch: number; cw: number; first: boolean }

function sectionHtml(s: Section, row: number, unit: string, n: Notation, wrap: (text: string) => number, strip?: { html: string; height: number }, at?: number, keys: string[] = [], flow?:Flow, k = 1, cw = 0.6, kv?: KantView, first = true, units?: Map<string, number>, cv: CueView = {}): string {
  const r = (x: number) => `${(x * row).toFixed(2)}${unit}`;
  // A start time ("[Refrein @1:02]") shows as a small badge on screen, never in print.
  const badge = at !== undefined ? ` <span class="ak-at">${fmtClock(at)}</span>` : '';
  const hr = headRow.get(s);
  const side = !!kv && kv.ch >= 6;
  // A note is found by its ">>" row (data-kr); a section's own note by its header row (data-kh).
  const kr = (row?: number) => row !== undefined ? ` data-kr="${row}"` : '', kh = hr !== undefined ? ` data-kh="${hr}"` : '';
  // On a phone the section's kanttekening rides on its header row; tapping it shows all of it.
  const chip = kv && !side && kv.first && s.kant ? ` <span class="ak-kc"${kh} role="button" tabindex="0" title="${esc(s.kant)}">${PENCIL}${esc(s.kant)}</span>` : '';
  // A comment after the header ("[Refrein] fuzz aan"), quieter than the name.
  const remark = s.remark && first ? ` <span class="ak-rm">${esc(s.remark)}</span>` : '';
  const showParts = s.hiddenParts?.length && first ? ` <button type="button" class="ak-showparts" data-showparts="${hr??-1}" aria-label="Toon ${esc(s.hiddenParts.join(', '))} in ${esc(s.name)}"><span>${esc(s.hiddenParts.join(', '))} verborgen</span></button>` : '';
  let h = s.name || showParts ? `<div class="ak-sh"${hr !== undefined ? ` data-hr="${hr}"` : ''} style="height:${r(ROWS.header)};line-height:${r(ROWS.header)}">${esc(s.name)}${remark}${badge}${chip}${showParts}</div>` : showParts;
  let y = s.name || showParts ? ROWS.header : 0;
  if (strip?.height) { h += `<div class="ak-sg" style="height:${strip.height.toFixed(2)}${unit}">${strip.html}</div>`; y += strip.height / row }
  // Drawn staves render system by system: with a wrapped staff, every piece
  // shows all its strings (and the chord line above) before the next piece.
  const groups = new Map<number, StaffGroup>();
  for (const g of staffGroups(s.lines)) if (g.staff) groups.set(g.from, g);
  const one = (l: Section['lines'][number], i: number, slice: Slice | undefined, g?: StaffGroup) => {
      // All wrapped pieces and both rows of a chord/lyric pair must
      // fit for the follower to report the line as visible.
      const unitIndex = units?.get(keys[i]);
      const anchor = unitIndex === undefined ? '' : ` data-unit="${unitIndex}"`;
      const key = anchor + (keys[i] && !slice?.start ? ` data-k="${esc(keys[i])}"` : '');
      // A shrunk staff keeps the stroke weight of the page's text (--ak-sw), so its strings and bars never thin out to nothing.
      const shrunk = slice && slice.scale < 1;
      const scale = (shrunk ? 'font-size:' + (slice.scale * 100).toFixed(3) + '%;' : '') + (shrunk && g?.staff && l.kind === 'tab' ? `--ak-sw:${(1 / slice.scale).toFixed(3)};` : '');
      // Every source line carries its row (data-r; a chord line over a lyric: data-ln) so the sheet can edit the text.
      const sr = l.kind !== 'pair' && l.kind !== 'blank' ? rowOf.get(l) : undefined, r0 = sr !== undefined && !slice?.start ? ` data-r="${sr}"` : '';
      const ln = (cls: string, html: string, rows = 1) => { y += rows; return `<div class="${cls}"${key}${r0} style="${scale}height:${r(rows)};line-height:${r(rows)}">${html}</div>` };
      if (slice?.pair && l.kind === 'chords') {
        h += ln('ak-cl', pairHtml(l.chords, '', n, slice, k, cw).chords, k);
        return;
      }
      if (g?.staff) {
        // Over a staff the chords keep the text size so they stay over their frets; the line keeps the k rows the layout counted.
        if (l.kind === 'chords') { h += ln(k === 1 ? 'ak-cl' : 'ak-cl ak-sc', chordSliceHtml(l.chords, n, slice, g.staff.head), k); return }
        if (l.kind === 'tab') {
          const ri = i - g.from - (g.chord !== undefined ? 1 : 0);
          h += ln(g.staff.rows[ri].annot ? 'ak-tb ak-st ak-pm' : 'ak-tb ak-st', staffRowHtml(slice?.staff ?? g.staff, ri, slice?.start ?? 0, slice?.end, sr));
          return;
        }
      }
      // My own lines stand out (W79): a sung line under a cue that names my voice.
      const mine = 'voice' in l && sings(l.voice, cv.voices ?? NONE) ? ' ak-mine' : '';
      switch (l.kind) {
        // Ink anchors on the words: the lyric row carries the key, its chord row data-k2.
        case 'pair': {
          const p = pairHtml(l.chords, l.lyric, n, slice, k, cw), row = rowOf.get(l);
          const offset=p.offset?'data-offset="'+p.offset+'" ':'';
          if (!p.chords && slice) { h+=ln('ak-ly'+mine,p.lyric); break }
          h += ln('ak-cl', p.chords, k).replace(` data-k=`, ` data-k2=`).replace('<div ', row !== undefined ? `<div ${offset}data-ln="${row}" ` : '<div ') + ln('ak-ly' + mine, p.lyric || '&nbsp;');
          break;
        }
        case 'chords': h += ln('ak-cl', k === 1 ? chordLineHtml(l.chords, n) : pairHtml(l.chords, '', n, undefined, k, cw).chords, k); break;
        case 'lyric': h += ln('ak-ly' + mine, esc(l.lyric.slice(slice?.start,slice?.end))); break;
        case 'label': {
          const lane = s.lanes?.find(p => p.row === sr);
          if (!lane) { h += ln('ak-lb', esc(l.text)); break }
          const hint = lane.remark ? `<span>${esc(lane.remark)}</span>` : '';
          h += ln('ak-lb ak-part', `<b>${roleIcon(lane.part)}${esc(lane.part)}</b>${hint}`);
          break;
        }
        case 'note': {
          const style = `min-height:${r(1)};line-height:${r(1)};height:${r(wrap(l.text))}`, cue = partCue(l.text);
          if (!cue) h += `<div class="ak-nt"${key}${r0} style="${style}">` + `<span>${PENCIL}${esc(l.text)}</span></div>`;
          else {
            // A part cue: the band's words as a part chip; a keys player's own sound beside the band's word.
            const own = cue.voices ? sings(cue.voices, cv.voices ?? NONE) : cueForMe(cue, cv.plays ?? []);
            const sk = cue.sound ? soundKey(cue.sound) : '', patch = sk && own ? cv.sounds?.[sk] : undefined;
            const extra = patch ? `<b class="ak-patch" title="${esc(cv.words?.own ?? '')}">${esc(patch)}</b>`
              : sk && own && cv.edit ? `<button type="button" class="ak-patch ak-patchadd" data-sound="${esc(sk)}">${esc(cv.words?.add ?? '+')}</button>` : '';
            h += `<div class="ak-nt ak-cue${own ? ' ak-mine' : ''}" data-cue="${cue.part}"${sk ? ` data-sound="${esc(sk)}"` : ''}${key}${r0} style="${style}">` +
              `<span>${roleIcon(cue.part === 'vocals' ? 'zang' : cue.label)}${esc(cue.text || cue.label)}</span>${extra}</div>`;
          }
          y += wrap(l.text); break;
        }
        case 'tab': h += ln('ak-tb', esc(l.text)); break;
        case 'blank': h += `<div style="height:${r(ROWS.blank)}"></div>`; y += ROWS.blank; break;
      }
  };
  // Where each line was drawn: its first and last row (a brace spans them).
  const topY = new Map<number, number>(), endY = new Map<number, number>();
  const track = (i: number, slice: Slice | undefined, g?: StaffGroup) => {
    const y0 = y; one(s.lines[i], i, slice, g);
    if (!topY.has(i)) topY.set(i, y0);
    endY.set(i, y);
  };
  for (let i = 0; i < s.lines.length; i++) {
    const g = groups.get(i);
    if (g) {
      for (const slice of flow?.get(s.lines[g.to - 1]) ?? [undefined])
        for (let j = g.from; j < g.to; j++) track(j, slice, g);
      i = g.to - 1;
      continue;
    }
    const l = s.lines[i];
    for (const slice of flow?.get(l) ?? [undefined]) track(i, slice);
  }
  if (!kv) return h;
  // Kanttekeningen: a brace in the margin spans exactly the lines a note covers
  // (the whole section for its own note; open at an end that runs on into the
  // next column or page), the note beside it, stacked so notes never overlap.
  // On a phone the margin is a strip: the brace and a marker that shows the
  // note when tapped.
  const mw = kv.ch * kv.cw, tw = ((mw - 1.1) / KANT_SIZE).toFixed(3); // the note's own em is KANT_SIZE of the sheet's
  const spans: { text: string; attr: string; y0: number; y1: number; open0: boolean; open1: boolean; whole: boolean; label: boolean }[] = [];
  const idx = (l: Section['lines'][number]) => s.lines.indexOf(l);
  if (s.kant) {
    const last = Math.max(-1, ...[...endY.keys()]);
    spans.push({ text: s.kant, attr: kh, y0: 0, y1: last >= 0 ? endY.get(last)! : y, open0: !kv.first, open1: false, whole: true, label: kv.first });
  }
  for (const kt of sectionKants(s.lines)) {
    const lines = s.lines.map((l, i) => [l, i] as const).filter(([l, i]) => kantsOn.get(l)?.includes(kt) && topY.has(i));
    if (!lines.length) continue;
    const i0 = lines[0][1], i1 = lines[lines.length - 1][1];
    spans.push({ text: kt.text, attr: kr(kt.row), y0: topY.get(i0)!, y1: endY.get(i1)!, open0: idx(kt.from) < 0, open1: idx(kt.to) < 0, whole: false, label: idx(kt.from) >= 0 });
  }
  let bottom = 0;
  const lanes: number[] = []; // where each brace lane is free again
  for (const sp of spans) {
    let lane = lanes.findIndex(end => end <= sp.y0 + 0.01);
    if (lane < 0) lane = lanes.length;
    lanes[lane] = sp.y1;
    const cls = 'ak-kb' + (sp.open0 ? ' ak-kb0' : '') + (sp.open1 ? ' ak-kb1' : '') + (sp.whole ? ' ak-kbs' : '');
    const top = sp.y0 + (sp.open0 ? 0 : 0.12), hgt = Math.max(0.5, sp.y1 - sp.y0 - (sp.open0 ? 0 : 0.12) - (sp.open1 ? 0 : 0.12));
    h += `<div class="${cls}"${sp.attr} style="right:${(mw - 0.45 - lane * 0.4).toFixed(3)}em;top:${r(top)};height:${r(hgt)}"></div>`;
    if (!sp.label) continue;
    if (!side) { h += `<button type="button" class="ak-kd"${sp.attr} style="top:${r(sp.y0)};height:${r(1)};width:${(mw - 0.5).toFixed(3)}em" title="${esc(sp.text)}" aria-label="Kanttekening: ${esc(sp.text)}">${PENCIL}</button>`; continue }
    const at = Math.max(sp.y0, bottom), rows = kantRows(sp.text.length, kv.ch);
    h += `<div class="ak-kt${sp.whole ? ' ak-ks' : ''}"${sp.attr} style="top:${r(at)};width:${tw}em;line-height:${r(1)};max-height:${r(rows)}">${esc(sp.text)}</div>`;
    bottom = at + rows;
  }
  return h;
}
export interface HeadInfo { title: string; sub: string; notes: string[] }

/** Non-standard tuning, as shown under the title (kept here to stay free of music/ imports). */
function tuningNote(t: string | undefined, word: string): string {
  const v = (t || '').trim();
  return !v || /^(e\s*)?standa?a?rd$|^e\s*a\s*d\s*g\s*b\s*e$/i.test(v) ? '' : `${word} ${v}`;
}
/** The head's labels in the reader's language (the app passes its catalogue's words; a print for a bandmate, theirs). */
export interface HeadWords { key: string; capo: string; tuning: string }
const DUTCH: HeadWords = { key: 'Toonsoort', capo: 'Capo', tuning: 'Stemming' };
export function headInfo(song: Song, w: HeadWords = DUTCH): HeadInfo {
  const m = song.meta;
  const bits = [song.artist, m.credits, m.key && `${w.key} ${m.key}`, m.capo && m.capo !== '0' && `${w.capo} ${m.capo}`,
    tuningNote(m.tuning, w.tuning), m.tempo && `${m.tempo} bpm`, m.time].filter(Boolean);
  return { title: song.title, sub: bits.join(' · '), notes: [] }; // notes flow as the first block (they wrap)
}
/** The song's Notes: lines, as a leading block of performance notes. */
export function notesSection(song: Song): Section | null {
  const lines = (song.meta.notes || '').split('\n').map(s => s.trim()).filter(Boolean);
  return lines.length ? { name: '', lines: lines.map(text => ({ kind: 'note' as const, text })) } : null;
}

/** Render all pages. unit is 'pt' for print or 'px' for screen. */
export interface RenderOpts {
  flow?:Flow;
  head?: HeadInfo;
  strip?: string; // grip strip HTML under the title (frame.headExtra high)
  notation?: Notation;
  sectionStrip?: (b: Block, colW: number) => { html: string; height: number };
  units?: Map<number, Map<string, number>>; // Podium only: occurrence and line key to virtual page unit
  cues?: CueView; // this reader's voices and keys sounds (W79, W80)
  seqBase?: number; // added to a block's seq for data-seq (e.g. -1 when a notes block leads)
  /** Paper footer in the outer corner: the page number, and the title from page 2 on; false: none.
   *  Unset: the screen's plain "1/2" in the right corner. */
  foot?: { title: string } | false;
  /** Paper preview: where the binder holes go (paper.ts holes()); never printed. */
  holes?: { inset: number; r: number; at: number[] } | null;
}

export function renderPages(song: Song, f: Fit, frame: StageFrame, o: FitOptions, unit: 'pt' | 'px', ro: RenderOpts = {}): string {
  const head = ro.head ?? headInfo(song), strip = ro.strip ?? '', n = ro.notation ?? PLAIN;
  const row = o.lineHeight * f.font;
  const colW = (contentWidth(frame) - (f.columns - 1) * frame.gutter) / f.columns;
  const u = (n: number) => `${n.toFixed(2)}${unit}`;
  const stripW = frame.stripWidth ?? 0;
  // Chords at another size than the text (a song's own layout).
  const ck = o.chordScale ?? 1, cw = ck === 1 ? '' : `;--ak-ck:${ck}`;
  const titleW = contentWidth(frame) - stripW, x00 = pageLeft(frame, 0);
  const pages: string[] = Array.from({ length: f.pages }, () => '');
  if (frame.headRows > 0 && pages.length) {
    const hh = frame.headRows * row;
    pages[0] += `<header class="ak-head" style="left:${u(x00)};top:${u(frame.margin)};width:${u(titleW)};height:${u(hh)}">` +
      `<div class="ak-t" style="font-size:${u(f.font * 1.7)};line-height:${u(row * 1.7)}">${esc(head.title || 'Naamloos')}</div>` +
      `<div class="ak-s" style="font-size:${u(f.font)};line-height:${u(row)}">${esc(head.sub)}</div>` +
      (head.notes ?? []).map(t => `<div class="ak-n" style="font-size:${u(f.font * 0.95)};line-height:${u(row)}">${esc(t)}</div>`).join('') + `</header>`;
  }
  if (strip && frame.headExtra && pages.length)
    pages[0] += `<div class="ak-grips" style="left:${u(x00 + (stripW ? titleW : 0))};top:${u(frame.margin + (stripW ? 0 : frame.headRows * row))};width:${u(stripW || titleW)};height:${u(frame.headExtra)}">${strip}</div>`;
  for (const p of f.placed) {
    const b = f.blocks[p.block];
    const x0 = p.col * (colW + frame.gutter);
    const top = frame.margin + (p.page === 0 ? stageHeader(frame, row, x0, x0 + colW) : 0) + p.y * row;
    const left = pageLeft(frame, p.page) + x0;
    const seq = b.seq !== undefined ? ` data-seq="${b.seq + (ro.seqBase ?? 0)}"` : '';
    const kch = frame.kant ?? 0, kv = kch ? { ch: kch, cw: o.charWidth, first: !b.part } : undefined;
    const tcol = colW - kch * o.charWidth * f.font, pad = kch ? `;padding-right:${(kch * o.charWidth).toFixed(3)}em` : '';
    pages[p.page] += `<section class="ak-b${kv ? ' ak-km' : ''}" data-sec="${esc(b.section.name)}"${seq} data-s="${esc(b.name ?? b.section.name)}" data-o="${b.part ? b.inkOcc ?? 0 : b.occ}" style="left:${u(left)};top:${u(top)};width:${u(colW)}${pad}">${sectionHtml(b.section, row, unit, n, text => ro.flow ? stageNoteRows(text, f.font, tcol, o.charWidth) : noteRows(text.length, f.font, tcol, o.charWidth), ro.sectionStrip?.(b, colW), b.at, b.keys, ro.flow, ck, o.charWidth, kv, !b.part, ro.units?.get((b.seq ?? 0) + (ro.seqBase ?? 0)), ro.cues)}</section>`;
  }
  return pages.map((h, i) =>
    `<div class="ak-page${ck === 1 ? '' : ' ak-ck'}" data-page="${i + 1}" style="width:${u(frame.width)};height:${u(frame.height)};font-size:${u(f.font)}${cw}">${h}` +
    pageFoot(frame, i, f.pages, ro.foot, u) + pageHoles(frame, i, ro.holes, u) + `</div>`).join('');
}

/** The page number (and on paper the title from page 2 on), in the outer corner of the page. */
function pageFoot(frame: StageFrame, i: number, n: number, foot: RenderOpts['foot'], u: (n: number) => string): string {
  if (foot === false) return '';
  const label = foot ? (i ? `${esc(foot.title || 'Naamloos')} · ${i + 1}/${n}` : n > 1 ? `1/${n}` : '') : n > 1 ? `${i + 1}/${n}` : '';
  if (!label) return '';
  // Inside the bottom margin, on the side away from the binding.
  const side = !frame.duplex || isFront(frame, i) ? 'right' : 'left';
  return `<div class="ak-pn" style="${side}:${u(frame.margin)};bottom:${u(Math.max(frame.margin / 2, foot ? 10 : 0))}">${label}</div>`;
}

/** The binder holes on the punched side of page i (preview only: hidden in print). */
function pageHoles(frame: StageFrame, i: number, h: RenderOpts['holes'], u: (n: number) => string): string {
  if (!h) return '';
  const side = !frame.duplex || isFront(frame, i) ? 'left' : 'right';
  return `<div class="ak-holes" aria-hidden="true">${h.at.map(y => `<i style="${side}:${u(h.inset - h.r)};top:${u(y - h.r)};width:${u(2 * h.r)};height:${u(2 * h.r)}"></i>`).join('')}</div>`;
}

/** Shared CSS for rendered pages (screen and print). */
export const PAGE_CSS = `
.ak-page{position:relative;background:#fff;color:#141210;overflow:hidden;font-family:var(--mono,ui-monospace,Menlo,Consolas,"Courier New",monospace)}
.ak-page *{box-sizing:border-box}
.ak-head{position:absolute;font-family:Archivo,Inter,system-ui,sans-serif;overflow:hidden}
.ak-t{font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ak-s{color:#6b645c;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ak-n{font-style:italic;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;border-left:2px solid var(--ak-chord,#c0392b);padding-left:.5em}
.ak-b{position:absolute}
.ak-b>div{white-space:pre;overflow:hidden}
/* The chip rides inside the section head's one row: no taller than the name's own text, top-aligned to it, so the line box never
   grows and the first line below stays clear (W88). */
.ak-showparts{position:relative;max-width:60%;vertical-align:text-top;box-sizing:border-box;font-size:.75em;color:var(--accent-text);background:var(--bg);border:1px solid var(--line);border-radius:1em;padding:0 .6em;margin:0;height:1.35em;min-height:0;line-height:calc(1.35em - 2px)}
.ak-showparts>span{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ak-showparts::after{content:"";position:absolute;left:50%;top:50%;width:max(100%,calc(44px / var(--ak-s,1)));height:max(100%,calc(44px / var(--ak-s,1)));transform:translate(-50%,-50%);z-index:1}
/* The head clips its text sideways only, so the hit area reaches above and below its row; the controls around it stay on top. */
.ak-b>.ak-sh:has(.ak-showparts){overflow-x:clip;overflow-y:visible}
.ak-page:has(.ak-showparts) :is(.ak-patchadd,.ak-kc,.ak-c[data-c],.ak-dg){position:relative;z-index:2}
.ak-page:has(.ak-showparts) .ak-b>.ak-kd{z-index:2}
.ak-sh{font-weight:700;color:#6b645c;font-family:Archivo,Inter,system-ui,sans-serif}
.ak-rhythm{color:var(--ak-chord,#b63521);font-weight:800;text-decoration:underline;text-underline-offset:.12em}
.ak-rhythm[data-rhythm=STOP],.ak-rhythm[data-rhythm=TACET]{outline:.08em solid currentColor;outline-offset:.04em;text-decoration:none}
@media print{.ak-rhythm{color:black}}
.ak-cl{color:var(--ak-chord,#e2462c)}.ak-c{font-weight:var(--ak-chord-w,700)}
.ak-ck .ak-cl:not(.ak-sc) .ak-c{display:inline-block;vertical-align:top;font-size:calc(var(--ak-ck,1) * 1em);overflow:visible;white-space:pre}
.ak-sg{display:flex;flex-wrap:wrap;align-content:flex-start;overflow:hidden}.ak-sg svg{display:block;height:auto}.ak-m{color:#6b645c;font-weight:400}
.ak-lb{font-style:italic;color:#6b645c}
.ak-part{display:flex;align-items:center;gap:.45em;font:normal 1em Archivo,Inter,system-ui,sans-serif;overflow:hidden}
.ak-part b{display:inline-flex;align-items:center;gap:.27em;flex:none;border:1px solid currentColor;border-radius:1em;font-size:.73em;padding:0 .45em;line-height:1.28}
.ak-part svg{width:1.08em;height:1.08em}
.ak-part>span{font-size:.77em;overflow:hidden;text-overflow:ellipsis}
.ak-dg{display:inline-block;cursor:pointer}
.ak-page .ak-b .ak-nt,.ak-page .ak-b .ak-nt span{white-space:normal;overflow-wrap:anywhere}.ak-nt{overflow:hidden}.ak-nt span{display:block;width:fit-content;max-width:100%;line-height:inherit;font-family:"Segoe Print","Bradley Hand","Comic Sans MS",cursive,sans-serif;font-size:.92em;color:#2f5fa7;background:#2f5fa714;border-radius:.3em;padding:0 .35em}
.ak-tb{color:#6b645c}
.ak-page .ak-b .ak-cue{display:flex;align-items:center;gap:.45em;white-space:nowrap}
.ak-page .ak-b .ak-nt.ak-cue>span{display:inline-flex;align-items:center;gap:.27em;flex:none;max-width:70%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:normal .8em Archivo,Inter,system-ui,sans-serif;color:#6b645c;background:none;border:1px solid currentColor;border-radius:1em;padding:0 .5em;line-height:1.28}
.ak-cue svg{width:1.08em;height:1.08em;flex:none}
.ak-page .ak-b .ak-nt.ak-cue.ak-mine>span{color:var(--ak-chord,#b63521);font-weight:700}
.ak-patch{flex:none;font:600 .78em Inter,system-ui,sans-serif;color:#2f5fa7;border:1px dashed currentColor;border-radius:.35em;padding:0 .4em;line-height:1.3;background:#2f5fa70f}
button.ak-patchadd{cursor:pointer;font-weight:500}
@media print{button.ak-patchadd{display:none}}
.ak-ly.ak-mine{font-weight:700;background:var(--ak-mine-bg,#f2c94c33);border-radius:.15em}
.ak-page .ak-b>.ak-kt{position:absolute;right:0;white-space:normal;overflow:hidden;overflow-wrap:anywhere;font-family:"Segoe Print","Bradley Hand","Comic Sans MS",cursive,sans-serif;font-size:${KANT_SIZE}em;color:#2f5fa7;padding-left:.75em;cursor:pointer}
.ak-page .ak-b>.ak-kt::before{content:"";position:absolute;left:0;top:.7em;width:.5em;border-top:1px solid currentColor;opacity:.55}
.ak-page .ak-b>.ak-ks{font-weight:700}.ak-page .ak-b>.ak-ks::before{display:none}
.ak-page .ak-b>.ak-kb{position:absolute;width:.32em;border:1.5px solid #2f5fa7;border-left:0;border-radius:0 .35em .35em 0;opacity:.55;pointer-events:none}
.ak-page .ak-b>.ak-kb0{border-top:0;border-top-right-radius:0}.ak-page .ak-b>.ak-kb1{border-bottom:0;border-bottom-right-radius:0}
.ak-rm{font-weight:400;font-style:italic;font-size:.85em;color:#8a8278;margin-left:.6em}
.ak-page .ak-b>.ak-kd{position:absolute;right:0;padding:0;border:0;background:#2f5fa71f;border-radius:.35em;color:#2f5fa7;font:inherit;cursor:pointer;display:flex;align-items:center;justify-content:center}
.ak-page .ak-b>.ak-kd svg{margin:0!important}
.ak-kc{display:inline-block;max-width:60%;overflow:hidden;text-overflow:ellipsis;vertical-align:bottom;margin-left:.5em;font:400 .8em "Segoe Print","Bradley Hand","Comic Sans MS",cursive,sans-serif;color:#2f5fa7;background:#2f5fa714;border-radius:.3em;padding:0 .35em;cursor:pointer}
${STAFF_CSS}.ak-f{color:#a29a90}
.ak-cl .ak-c[data-t]{touch-action:pan-y}
.ak-c.ak-drag{position:relative;z-index:2;background:var(--ak-now-bg,#e2462c1a);border-radius:.15em;cursor:grabbing}
.ak-grips{position:absolute;display:flex;flex-wrap:wrap;align-content:flex-start;overflow:hidden}
.ak-grips svg{display:block;height:auto}
.ak-c[data-c]{cursor:pointer}
.ak-at{font:600 .55em/1 Inter,system-ui,sans-serif;color:#6b645c;background:#6b645c14;border-radius:.6em;padding:.15em .45em;vertical-align:.15em}
.ak-b.ak-now{outline:.18em solid var(--ak-now,#e2462c55);outline-offset:.25em;border-radius:.2em;background:var(--ak-now-bg,#e2462c0d)}
@media print{.ak-at{display:none}.ak-b.ak-now{outline:0;background:none}}
.ak-pn{position:absolute;color:#a29a90;font-size:9pt;font-family:Inter,system-ui,sans-serif;white-space:nowrap}
.ak-holes i{position:absolute;border-radius:50%;background:#d8d2ca;box-shadow:inset 0 1px 2px #0003}
@media print{.ak-holes{display:none}}
`;
