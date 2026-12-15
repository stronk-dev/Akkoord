// Fit -> HTML. Every block is absolutely positioned where layout.ts placed it,
// so what prints is exactly what was measured.

import { tokenize, bareToken } from './chord.ts';
import { fmtClock, rowOf, type Song, type Section } from './parse.ts';
import { spread, fillRuns, retext } from './anchor.ts';
import { ROWS, noteRows, type Fit, type Frame, type FitOptions, type Block } from './layout.ts';
import { showChord, PLAIN, type Notation } from './display.ts';

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Chord line with chord symbols wrapped for styling; spacing kept verbatim. */
export function chordLineHtml(line: string, n: Notation = PLAIN): string {
  let out = '', pos = 0;
  for (const t of tokenize(line)) {
    out += esc(line.slice(pos, t.col));
    if (t.chord) {
      const bare = bareToken(t.text), i = t.text.indexOf(bare);
      const shown = t.text.slice(0, i) + showChord(bare, n) + t.text.slice(i + bare.length);
      out += `<b class="ak-c" data-c="${esc(bare.replace(/^\((.*)\)$/, '$1'))}">${esc(shown)}</b>`;
    } else out += `<span class="ak-m">${esc(t.text)}</span>`;
    pos = t.col + t.text.length;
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
export function pairHtml(chords: string, lyric: string, n: Notation = PLAIN): { chords: string; lyric: string } {
  const sp = spread(chords, lyric, t => retext(t, b => showChord(b, n)));
  const toks = tokenize(chords);
  let c = '', w = 0;
  for (const x of sp.chords) {
    c += ' '.repeat(Math.max(0, x.col - w)); w = x.col + x.text.length;
    if (x.chord) {
      const bare = bareToken(toks[x.tok].text);
      c += `<b class="ak-c" data-c="${esc(bare.replace(/^\((.*)\)$/, '$1'))}" data-t="${x.tok}">${esc(x.text)}</b>`;
    } else c += `<span class="ak-m">${esc(x.text)}</span>`;
  }
  let l = '', at = 0;
  for (const [a, b, inside] of fillRuns(sp.lyric)) {
    l += esc(sp.lyric.slice(at, a)) + `<span class="ak-f">${(inside ? '-' : ' ').repeat(b - a)}</span>`;
    at = b;
  }
  l += esc(sp.lyric.slice(at));
  return { chords: c, lyric: l };
}

function sectionHtml(s: Section, row: number, unit: string, n: Notation, wrap: (len: number) => number, strip?: { html: string; height: number }, at?: number, keys: string[] = []): string {
  const r = (x: number) => `${(x * row).toFixed(2)}${unit}`;
  // A start time ("[Refrein @1:02]") shows as a small badge on screen, never in print.
  const badge = at !== undefined ? ` <span class="ak-at">${fmtClock(at)}</span>` : '';
  let h = s.name ? `<div class="ak-sh" style="height:${r(ROWS.header)};line-height:${r(ROWS.header)}">${esc(s.name)}${badge}</div>` : '';
  if (strip?.height) h += `<div class="ak-sg" style="height:${strip.height.toFixed(2)}${unit}">${strip.html}</div>`;
  s.lines.forEach((l, i) => {
    const k = keys[i] ? ` data-k="${esc(keys[i])}"` : '';
    const ln = (cls: string, html: string) => `<div class="${cls}"${k} style="height:${r(1)};line-height:${r(1)}">${html}</div>`;
    switch (l.kind) {
      // Ink anchors on the words: the lyric row carries the key, its chord row data-k2.
      case 'pair': {
        const p = pairHtml(l.chords, l.lyric, n), row = rowOf.get(l);
        h += ln('ak-cl', p.chords).replace(` data-k=`, ` data-k2=`).replace('<div ', row !== undefined ? `<div data-ln="${row}" ` : '<div ') + ln('ak-ly', p.lyric || '&nbsp;');
        break;
      }
      case 'chords': h += ln('ak-cl', chordLineHtml(l.chords, n)); break;
      case 'lyric': h += ln('ak-ly', esc(l.lyric)); break;
      case 'label': h += ln('ak-lb', esc(l.text)); break;
      case 'note': h += `<div class="ak-nt"${k} style="min-height:${r(1)};line-height:${r(1)};height:${r(wrap(l.text.length))}">` + `<span><svg viewBox="0 0 24 24" style="width:.95em;height:.95em;vertical-align:-.12em;margin-right:.3em" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19z"/></svg>${esc(l.text)}</span></div>`; break;
      case 'tab': h += ln('ak-tb', esc(l.text)); break;
      case 'blank': h += `<div style="height:${r(ROWS.blank)}"></div>`; break;
    }
  });
  return h;
}

export interface HeadInfo { title: string; sub: string; notes: string[] }

/** Non-standard tuning, as shown under the title (kept here to stay free of music/ imports). */
function tuningNote(t: string | undefined): string {
  const v = (t || '').trim();
  return !v || /^(e\s*)?standa?a?rd$|^e\s*a\s*d\s*g\s*b\s*e$/i.test(v) ? '' : `Stemming ${v}`;
}
export function headInfo(song: Song): HeadInfo {
  const m = song.meta;
  const bits = [song.artist, m.credits, m.key && `Toonsoort ${m.key}`, m.capo && m.capo !== '0' && `Capo ${m.capo}`,
    tuningNote(m.tuning), m.tempo && `${m.tempo} bpm`, m.time].filter(Boolean);
  return { title: song.title, sub: bits.join(' · '), notes: [] }; // notes flow as the first block (they wrap)
}
/** The song's Notes: lines, as a leading block of performance notes. */
export function notesSection(song: Song): Section | null {
  const lines = (song.meta.notes || '').split('\n').map(s => s.trim()).filter(Boolean);
  return lines.length ? { name: '', lines: lines.map(text => ({ kind: 'note' as const, text })) } : null;
}

/** Render all pages. unit is 'pt' for print or 'px' for screen. */
export interface RenderOpts {
  head?: HeadInfo;
  strip?: string; // grip strip HTML under the title (frame.headExtra high)
  notation?: Notation;
  sectionStrip?: (b: Block, colW: number) => { html: string; height: number };
  seqBase?: number; // added to a block's seq for data-seq (e.g. -1 when a notes block leads)
}

export function renderPages(song: Song, f: Fit, frame: Frame, o: FitOptions, unit: 'pt' | 'px', ro: RenderOpts = {}): string {
  const head = ro.head ?? headInfo(song), strip = ro.strip ?? '', n = ro.notation ?? PLAIN;
  const row = o.lineHeight * f.font;
  const colW = (frame.width - 2 * frame.margin - (f.columns - 1) * frame.gutter) / f.columns;
  const u = (n: number) => `${n.toFixed(2)}${unit}`;
  const pages: string[] = Array.from({ length: f.pages }, () => '');
  if (frame.headRows > 0 && pages.length) {
    const hh = frame.headRows * row;
    pages[0] += `<header class="ak-head" style="left:${u(frame.margin)};top:${u(frame.margin)};width:${u(frame.width - 2 * frame.margin)};height:${u(hh)}">` +
      `<div class="ak-t" style="font-size:${u(f.font * 1.7)};line-height:${u(row * 1.7)}">${esc(head.title || 'Naamloos')}</div>` +
      `<div class="ak-s" style="font-size:${u(f.font)};line-height:${u(row)}">${esc(head.sub)}</div>` +
      (head.notes ?? []).map(t => `<div class="ak-n" style="font-size:${u(f.font * 0.95)};line-height:${u(row)}">${esc(t)}</div>`).join('') + `</header>`;
  }
  if (strip && frame.headExtra && pages.length)
    pages[0] += `<div class="ak-grips" style="left:${u(frame.margin)};top:${u(frame.margin + frame.headRows * row)};width:${u(frame.width - 2 * frame.margin)};height:${u(frame.headExtra)}">${strip}</div>`;
  for (const p of f.placed) {
    const b = f.blocks[p.block];
    const top = frame.margin + (p.page === 0 ? frame.headRows * row + (frame.headExtra ?? 0) : 0) + p.y * row;
    const left = frame.margin + p.col * (colW + frame.gutter);
    const seq = b.seq !== undefined ? ` data-seq="${b.seq + (ro.seqBase ?? 0)}"` : '';
    pages[p.page] += `<section class="ak-b" data-sec="${esc(b.section.name)}"${seq} data-s="${esc(b.name ?? b.section.name)}" data-o="${b.part ? b.inkOcc ?? 0 : b.occ}" style="left:${u(left)};top:${u(top)};width:${u(colW)}">${sectionHtml(b.section, row, unit, n, len => noteRows(len, f.font, colW, o.charWidth), ro.sectionStrip?.(b, colW), b.at, b.keys)}</section>`;
  }
  return pages.map((h, i) =>
    `<div class="ak-page" data-page="${i + 1}" style="width:${u(frame.width)};height:${u(frame.height)};font-size:${u(f.font)}">${h}` +
    (f.pages > 1 ? `<div class="ak-pn" style="right:${u(frame.margin)};bottom:${u(frame.margin / 2)}">${i + 1}/${f.pages}</div>` : '') + `</div>`).join('');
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
.ak-sh{font-weight:700;color:#6b645c;font-family:Archivo,Inter,system-ui,sans-serif}
.ak-cl{color:var(--ak-chord,#e2462c)}.ak-c{font-weight:var(--ak-chord-w,700)}
.ak-sg{display:flex;flex-wrap:wrap;align-content:flex-start;overflow:hidden}.ak-sg svg{display:block;height:auto}.ak-m{color:#6b645c;font-weight:400}
.ak-lb{font-style:italic;color:#6b645c}
.ak-dg{display:inline-block;cursor:pointer}
.ak-page .ak-b .ak-nt,.ak-page .ak-b .ak-nt span{white-space:normal;overflow-wrap:anywhere}.ak-nt{overflow:hidden}.ak-nt span{-webkit-box-decoration-break:clone;box-decoration-break:clone;font-family:"Segoe Print","Bradley Hand","Comic Sans MS",cursive,sans-serif;font-size:.92em;color:#2f5fa7;background:#2f5fa714;border-radius:.3em;padding:0 .35em}
.ak-tb{color:#6b645c}
.ak-f{color:#a29a90}
.ak-cl .ak-c[data-t]{touch-action:pan-y}
.ak-c.ak-drag{position:relative;z-index:2;background:var(--ak-now-bg,#e2462c1a);border-radius:.15em;cursor:grabbing}
.ak-grips{position:absolute;display:flex;flex-wrap:wrap;align-content:flex-start;overflow:hidden}
.ak-grips svg{display:block;height:auto}
.ak-c[data-c]{cursor:pointer}
.ak-at{font:600 .55em/1 Inter,system-ui,sans-serif;color:#6b645c;background:#6b645c14;border-radius:.6em;padding:.15em .45em;vertical-align:.15em}
.ak-b.ak-now{outline:.18em solid var(--ak-now,#e2462c55);outline-offset:.25em;border-radius:.2em;background:var(--ak-now-bg,#e2462c0d)}
@media print{.ak-at{display:none}.ak-b.ak-now{outline:0;background:none}}
.ak-pn{position:absolute;color:#a29a90;font-size:9pt;font-family:Inter,system-ui,sans-serif}
`;
