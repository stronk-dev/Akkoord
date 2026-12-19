// Chord names beyond the fixed quality table (theory.ts QUAL): add, sus,
// extensions, alterations and the usual alternative spellings. Pure, no DOM.
//
// A name parses into tones with a role. The role decides what a grip may leave
// out when no voicing holds every note (grips.ts): first the plain fifth, then
// the lower extensions, then the top extension, then an add tone. The root,
// the third (or sus tone), the seventh, the sixth and every alteration stay.

import { QUAL, IVN } from './theory.ts';

export type Role = 'root' | 'third' | 'sus' | 'fifth' | 'alt' | 'sixth' | 'seventh' | 'ext' | 'top' | 'add';
export interface Tone { iv: number; role: Role; lab: string }
export interface Quality { suf: string; tones: Tone[] }

/** Drop levels, cumulative: what a simplified grip may leave out, in this order. */
export const DROP: Role[][] = [['fifth'], ['ext'], ['top'], ['add']];
const KEEP = new Set<Role>(['root', 'third', 'sus', 'alt', 'sixth', 'seventh']);
/** Tones a grip must hold at drop level n (0 = every tone). */
export function needAt(q: Quality, n: number): Tone[] {
  const gone = new Set(DROP.slice(0, n).flat());
  return q.tones.filter(t => KEEP.has(t.role) || !gone.has(t.role));
}

// Labels as ivName (theory.ts) and IVN know them.
const LAB: Record<number, string> = { 1: 'b9', 2: '9', 3: '#9', 5: '11', 6: '#11', 8: 'b13', 9: '13' };
const ADD: Record<string, [number, string]> = { '2': [2, '2'], '9': [2, '9'], '4': [5, '4'], '11': [5, '11'], '6': [9, '6'], '13': [9, '13'],
  b9: [1, 'b9'], '#9': [3, '#9'], '#11': [6, '#11'], '#4': [6, '#11'], b13: [8, 'b13'], b6: [8, 'b13'] };
const ALT: Record<string, number> = { b5: 6, '-5': 6, '#5': 8, '+5': 8, b9: 1, '-9': 1, '#9': 3, '+9': 3, '#11': 6, '+11': 6, b13: 8, '-13': 8, b6: 8, '#4': 6 };

/**
 * Parse a chord suffix ("m7add4", "7sus4add9", "Δ#11", "-7(b5)").
 * null when it isn't a chord suffix: ordinary words never pass.
 */
export function parseQuality(suf: string): Quality | null {
  let s = suf.replace(/♭/g, 'b').replace(/♯/g, '#').replace(/\s+/g, '');
  if (s.length > 16) return null;
  let fam: 'maj' | 'min' | 'dim' | 'half' | 'aug' | 'pow' = 'maj', majSeven = false, seven = false, six = false, top = 0;
  const eat = (re: RegExp) => { const m = re.exec(s); if (!m) return null; s = s.slice(m[0].length); return m[0] };
  const sus: number[] = [], adds: [number, string][] = [], alts: number[] = [];
  let no3 = false, no5 = false, alt = false;
  // family
  let delta = false, t: string | null;
  if ((t = eat(/^(?:maj|Maj|MAJ|ma(?=\d)|M(?![a-z])|Δ|\^)/))) { majSeven = true; delta = t === 'Δ' || t === '^' }
  else if (eat(/^(?:min|mi|m(?!aj)|-)/)) { fam = 'min'; if (eat(/^\(?(?:maj|Maj|ma(?=\d)|M|Δ)/)) { majSeven = true; delta = true } }
  else if (eat(/^(?:dim|°|o(?=\d|$))/)) fam = 'dim';
  else if (eat(/^(?:ø|Ø)/)) { fam = 'half'; seven = true }
  else if (eat(/^(?:aug|\+(?!\d))/)) fam = 'aug';
  else if (eat(/^dom/)) { /* dominant: the number decides */ }
  const famMaj = majSeven;
  // the number
  const n = eat(/^(?:6\/9|69|13|11|9|7|6|5|4|2)(?!\d)/);
  if (n === '5') { if (fam !== 'maj' || famMaj) return null; fam = 'pow' }
  else if (n === '6/9' || n === '69') { six = true; adds.push([2, '9']) }
  else if (n === '6') six = true;
  else if (n === '2') sus.push(2);
  else if (n === '4') sus.push(5);
  else if (n) { seven = true; top = +n === 7 ? 0 : +n }
  // A bare maj/M/Δ with no number: Δ and m(maj) mean the seventh, "maj"/"M" the triad.
  if (famMaj && !n && delta) seven = true;
  // modifiers
  while (s.length) {
    if (eat(/^[(),/]/)) continue;
    let m: string | null;
    if ((m = eat(/^sus(?:24|42|2|4|9)?/))) { const d = m.slice(3); if (d === '' || d === '4') sus.push(5); else if (d === '2' || d === '9') sus.push(2); else sus.push(2, 5); continue }
    if ((m = eat(/^add(?:b9|#9|#11|#4|b13|b6|13|11|9|6|4|2)/))) { adds.push(ADD[m.slice(3)]); continue }
    if (eat(/^(?:no|omit)3(?:rd)?/)) { no3 = true; continue }
    if (eat(/^(?:no|omit)5(?:th)?/)) { no5 = true; continue }
    // alt: b9, #9 and b13; the b13 takes the fifth's place.
    if (eat(/^alt/)) { seven = true; alt = true; no5 = true; alts.push(1, 3, 8); continue }
    if ((m = eat(/^(?:maj7|Maj7|M7|Δ7?)/))) { majSeven = true; seven = true; continue }
    if ((m = eat(/^(?:b5|-5|#5|\+5|b9|-9|#9|\+9|#11|\+11|b13|-13|b6|#4)/))) { alts.push(ALT[m]); continue }
    if ((m = eat(/^(?:13|11|9|7|6|4|2)(?!\d)/))) {
      if (m === '7') { seven = true; continue }
      if (m === '9' && six) { adds.push([2, '9']); continue }
      adds.push(ADD[m]); continue
    }
    return null;
  }
  if (fam === 'pow' && (seven || six || sus.length || alts.length)) return null;
  const tones: Tone[] = [];
  const put = (iv: number, role: Role, lab: string) => {
    const i = tones.findIndex(t => t.iv === iv);
    if (i < 0) { tones.push({ iv, role, lab }); return }
    // Keep the more important role for a pitch written twice.
    if (KEEP.has(role) && !KEEP.has(tones[i].role)) tones[i] = { iv, role, lab };
  };
  put(0, 'root', 'R');
  // third / sus
  if (sus.length) for (const x of sus) put(x, 'sus', x === 2 ? '2' : '4');
  else if (fam === 'min' || fam === 'dim' || fam === 'half') { if (!no3) put(3, 'third', 'b3') }
  else if (fam !== 'pow' && !no3) put(4, 'third', '3');
  // fifth
  let fifth: Tone | null = fam === 'dim' || fam === 'half' ? { iv: 6, role: 'alt', lab: 'b5' } : fam === 'aug' ? { iv: 8, role: 'alt', lab: '#5' } : { iv: 7, role: 'fifth', lab: '5' };
  // b5 / #5 written as a modifier replace the fifth (b13 and #11 are tones of their own).
  const wrote = (x: string) => new RegExp(x.replace(/[+#]/g, '\\$&')).test(suf.replace(/♭/g, 'b').replace(/♯/g, '#'));
  if (wrote('b5') || wrote('-5')) fifth = { iv: 6, role: 'alt', lab: 'b5' };
  if (wrote('#5') || wrote('+5')) fifth = { iv: 8, role: 'alt', lab: '#5' };
  if (!no5 && fifth) put(fifth.iv, fifth.role, fifth.lab);
  // sixth and seventh
  if (six) put(9, 'sixth', '6');
  if (seven) put(fam === 'dim' && !majSeven ? 9 : majSeven ? 11 : 10, 'seventh', fam === 'dim' && !majSeven ? 'bb7' : majSeven ? '7' : 'b7');
  // extensions: 9 → 9; 11 → 9 11; 13 → 9 (11 on minor) 13. Altered degrees replace the natural one.
  const altDeg = (d: number) => alts.some(a => d === 9 ? a === 1 || a === 3 : d === 11 ? a === 6 && !wrote('b5') && !wrote('-5') : a === 8 && !wrote('#5') && !wrote('+5'));
  if (top) for (const d of [9, 11, 13]) {
    if (d > top || altDeg(d)) continue;
    if (d === 11 && top === 13 && fam !== 'min') continue;
    const iv = d === 9 ? 2 : d === 11 ? 5 : 9;
    put(iv, d === top ? 'top' : 'ext', String(d));
  }
  for (const a of alts) {
    if ((a === 6 && (wrote('b5') || wrote('-5'))) || (a === 8 && (wrote('#5') || wrote('+5')))) continue;
    put(a, 'alt', LAB[a]);
  }
  for (const [iv, lab] of adds) put(iv, 'add', lab);
  // An altered grip keeps #9 and b13; the b9 is the one it may leave out.
  if (alt) for (const t of tones) if (t.iv === 1 && t.role === 'alt') t.role = 'ext';
  if (tones.length < 2) return null;
  return { suf, tones };
}

/** Dutch name of a tone for the "vereenvoudigd" note. */
export function toneName(t: Tone): string {
  return (IVN as Record<string, string>)[t.lab] ?? t.lab;
}

/** The intervals of a quality, low to high. */
export const ivsOf = (q: Quality) => q.tones.map(t => t.iv).sort((a, b) => a - b);

/** The table quality with exactly these notes, if any. */
export function tableKey(q: Quality): string | null {
  const k = ivsOf(q).join();
  return (QUAL as [string, string, number[], string][]).find(x => x[2].slice().sort((a, b) => a - b).join() === k)?.[0] ?? null;
}

/**
 * The table quality that plays this chord without only optional tones (the
 * fifth, lower extensions): Cm7add4 → m11. null when none does.
 */
export function nearKey(q: Quality): string | null {
  const keep = new Set(needAt(q, 2).map(t => t.iv)), all = new Set(q.tones.map(t => t.iv));
  let best: [string, number] | null = null;
  for (const x of QUAL as [string, string, number[], string][]) {
    const iv = x[2];
    if (!iv.every(i => all.has(i)) || ![...keep].every(i => iv.includes(i))) continue;
    if (!best || iv.length > best[1]) best = [x[0], iv.length];
  }
  return best && best[1] < all.size ? best[0] : null;
}

const cache = new Map<string, Quality | null>();
/** Parsed quality for a suffix (cached). */
export function qualityOf(suf: string): Quality | null {
  if (!cache.has(suf)) cache.set(suf, parseQuality(suf));
  return cache.get(suf)!;
}
