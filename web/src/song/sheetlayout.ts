// A song's own sheet layout, kept in its text as one metadata line
// ("Opmaak: 2 pagina's · tekst 110% · akkoorden 120% · 2 kolommen"), so it is
// band-shared and travels with the song (AGENTS rule 3). Without the line the
// sheet fits itself (layout.ts); each part of the line overrides one choice:
//  - pages: print on up to this many pages, as large as that allows;
//  - text: the fitted text size range, in percent (screen and paper); the
//    chord names above the lyrics are text and follow it;
//  - chords: the grip diagrams on the sheet, in percent of their usual size,
//    or "uit" (none on this sheet). They take room in the fit (a strip under
//    the title or above a section), so smaller diagrams leave the text more;
//  - columns: a fixed column count instead of the best one.
// Before 19 Dec 2026 "akkoorden NN%" scaled the chord names. Such a line now
// sizes the diagrams (what a band reaching for it wanted); names follow text.
// The member's own zoom (Instellingen: lettergrootte, podiumgrootte) applies on top.

import { lineKinds } from './parse.ts';
import type { FitOptions } from './layout.ts';

export interface SheetLayout { pages?: number; text?: number; chords?: number; columns?: number }

export const LIMITS = { pages: [1, 6], text: [60, 200], chords: [50, 200], columns: [1, 3] } as const;
/** chords: 0 = no grip diagrams on this sheet. */
export const GRIPS_OFF = 0;
const clamp = (k: keyof typeof LIMITS, n: number) => Math.max(LIMITS[k][0], Math.min(LIMITS[k][1], Math.round(n)));

/** "2 pagina's · akkoorden 120%" -> the layout, plus the parts it did not understand. */
export function parseLayout(v: string | undefined): { layout: SheetLayout; bad: string[] } {
  const layout: SheetLayout = {}, bad: string[] = [];
  for (const raw of (v ?? '').split(/[·,;]/)) {
    const part = raw.trim().toLowerCase();
    if (!part || /^(auto|automatisch)$/.test(part)) continue;
    let m: RegExpExecArray | null;
    if ((m = /^(\d+)\s*(?:pagina'?s?|pages?|p)$/.exec(part)) || (m = /^(?:pagina'?s?|pages?)\s*:?\s*(\d+)$/.exec(part))) layout.pages = clamp('pages', +m[1]);
    else if ((m = /^(\d+)\s*(?:kolom(?:men)?|columns?|kol)$/.exec(part)) || (m = /^(?:kolom(?:men)?|columns?)\s*:?\s*(\d+)$/.exec(part))) layout.columns = clamp('columns', +m[1]);
    else if ((m = /^(?:tekst|text|letters?)\s*:?\s*(\d+)\s*%?$/.exec(part))) layout.text = clamp('text', +m[1]);
    else if ((m = /^(?:akkoorden|akkoord|chords?|grepen|greepdiagrammen|grips?)\s*:?\s*(\d+)\s*%?$/.exec(part))) layout.chords = clamp('chords', +m[1]);
    else if (/^(?:(?:akkoorden|grepen|greepdiagrammen|chords?|grips?)\s*:?\s*(?:uit|geen|off|none)|geen\s+(?:akkoorden|grepen|greepdiagrammen))$/.test(part)) layout.chords = GRIPS_OFF;
    else bad.push(raw.trim());
  }
  return { layout, bad };
}

/** The line's value, in a fixed order; "" when nothing is overridden. */
export function fmtLayout(l: SheetLayout): string {
  const out: string[] = [];
  if (l.pages) out.push(`${l.pages} pagina${l.pages > 1 ? "'s" : ''}`);
  if (l.text && l.text !== 100) out.push(`tekst ${l.text}%`);
  if (l.chords === GRIPS_OFF) out.push('akkoorden uit');
  else if (l.chords && l.chords !== 100) out.push(`akkoorden ${l.chords}%`);
  if (l.columns) out.push(`${l.columns} kolom${l.columns > 1 ? 'men' : ''}`);
  return out.join(' · ');
}

export const isAuto = (l: SheetLayout) => !fmtLayout(l);
export const sameLayout = (a: SheetLayout, b: SheetLayout) => fmtLayout(a) === fmtLayout(b);

/**
 * The song text with its layout line set (replaced in place, else added after
 * the last metadata line) or removed when the layout is automatic. Nothing
 * else in the text changes.
 */
export function setLayoutLine(body: string, l: SheetLayout): string {
  const nl = body.match(/\r\n?|\n/)?.[0] ?? '\n';
  const lines = body.split(/\r\n?|\n/), kinds = lineKinds(body);
  const value = fmtLayout(l);
  const isLayout = (i: number) => { const k = kinds[i]; return k?.kind === 'kv' && /^(layout|opmaak)$/i.test(k.key.trim()) };
  const found = lines.flatMap((_, i) => (isLayout(i) ? [i] : []));
  if (found.length) {
    // The first line keeps its place and name; later duplicates (which would override it) go.
    const first = found[0];
    return lines.flatMap((line, i) => i === first && value ? [line.replace(/^(\s*[^:]+:\s*).*$/, `$1${value}`)]
      : found.includes(i) ? [] : [line]).join(nl);
  }
  if (!value) return body;
  let last = -1;
  for (let i = 0; i < kinds.length && kinds[i].kind !== 'header'; i++) {
    const k = kinds[i].kind;
    if (k === 'kv' || k === 'grip' || k === 'link') last = i;
    else if (k !== 'blank' && k !== 'text') break;
  }
  lines.splice(last + 1, 0, `Opmaak: ${value}`);
  return lines.join(nl);
}

/**
 * Fit options with the song's layout applied. Pages only count on paper; on
 * a screen a "page" is a screenful, so there the text, chord and column
 * choices apply and the page count follows the screen.
 */
export function withLayout(o: FitOptions, l: SheetLayout, paper: boolean): FitOptions {
  const t = (l.text ?? 100) / 100, out: FitOptions = { ...o };
  if (t !== 1) {
    out.readable = o.readable * t;
    out.maxFont = Math.max(o.maxFont * t, out.readable);
    out.minFont = Math.min(o.minFont * Math.min(1, t) , out.readable);
    if (paper) out.minFont = Math.max(6, out.minFont);
  }
  if (l.columns) out.columns = [l.columns];
  if (paper && l.pages) { out.maxPages = l.pages; out.fill = true }
  return out;
}

/** The grip diagrams' size factor on the sheet (0: none). */
export const gripScale = (l: SheetLayout) => (l.chords ?? 100) / 100;

/** One step of a layout bar control, from the current layout and what the sheet shows now. */
export function stepLayout(l: SheetLayout, what: 'pages' | 'text' | 'chords' | 'columns', d: number, shown: { pages: number; columns: number }): SheetLayout {
  const next = { ...l };
  if (what === 'pages') next.pages = clamp('pages', (l.pages ?? shown.pages) + d);
  else if (what === 'columns') next.columns = clamp('columns', (l.columns ?? shown.columns) + d);
  else if (what === 'text') next.text = clamp('text', (l.text ?? 100) + 10 * d);
  else {
    // The diagrams step by 10% down to the smallest size, then off; up from off starts at the smallest.
    const c = l.chords ?? 100, min = LIMITS.chords[0];
    next.chords = c === GRIPS_OFF ? (d > 0 ? min : GRIPS_OFF) : c + 10 * d < min ? GRIPS_OFF : clamp('chords', c + 10 * d);
  }
  if (next.text === 100) delete next.text;
  if (next.chords === 100) delete next.chords;
  return next;
}

/** A choice of the page or column control: a fixed count, or undefined for automatic. */
export function pickLayout(l: SheetLayout, what: 'pages' | 'columns', n: number | undefined): SheetLayout {
  const next = { ...l };
  if (n === undefined) delete next[what]; else next[what] = clamp(what, n);
  return next;
}
