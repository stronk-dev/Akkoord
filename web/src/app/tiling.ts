// Tiling for the start page (UX §4ag): weighted tiles, as a master-stack
// window manager gives space. The server composes and orders the widgets
// (start.go, startwidgets.go); this pure function turns that order into grid
// placements for one width class. No DOM, no text measuring: the same input
// gives the same layout, so the page only moves when a widget changes band.

/** Urgency band: 1 Nu, 2 Binnenkort, 3 Wacht op je, 4 Rustig (the order puts what is yours first, `rank`). */
export type Urgency = 1 | 2 | 3 | 4;
/** What a widget holds, for its minimum footprint. */
/** track: the loop's line (Muziek maken), always the full width. */
export type Fill = '' | 'checks' | 'faces' | 'quote' | 'rows' | 'buttons' | 'track';

export interface TileIn {
  id: string;
  u: Urgency;
  /** Base priority, 1 (highest) to 9. */
  b: number;
  /** Days to the widget's date (99: none). */
  d: number;
  /** It holds something only you can do: above every tile that does not, after Nu (UX §4af). */
  mine?: boolean;
  /** The composer's rank (0 an appointment under way, 1 Nu, 2 a newcomer's week, 3 yours, 4 the rest); else from u and mine. */
  r?: number;
  fill?: Fill;
  /** A progress bar under faces (Volgend optreden). */
  bar?: boolean;
  /** Snel: a row of buttons, placed apart from the tiling. */
  quick?: boolean;
  /** For a list: its rows and group headings, so the tile is given the rows it fills. */
  n?: { rows: number; groups?: number };
  /** Else an estimate of its content height at 1440, in px, so it is not given rows it cannot fill. */
  px?: number;
  /** As the master on a phone, it keeps its minimum rows and the auto rows grow to its content (Nu live, S60). */
  snug?: boolean;
}
export type Size = 'xl' | 'l' | 'm' | 's' | 'strip';
export interface Place { id: string; c: number; cs: number; r: number; rs: number; size: Size }
export type Width = 'phone' | 'desk';

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const UW: Record<Urgency, number> = { 1: 8, 2: 4, 3: 2, 4: 1 };
export const weight = (w: TileIn) => UW[w.u] * (1.4 - 0.1 * w.b);

/** Nu, then what is yours, then the rest (§4af, *What waits for you comes first*). */
export const rank = (w: TileIn) => w.r ?? (w.u === 1 ? 1 : w.mine ? 3 : 4);
/** Composer order (§4af): rank, band, base, nearest date, then the given order. */
export function order(ws: TileIn[]): TileIn[] {
  return ws.map((w, i) => ({ w, i })).sort((a, b) => rank(a.w) - rank(b.w) || a.w.u - b.w.u || a.w.b - b.w.b || a.w.d - b.w.d || a.i - b.i).map(x => x.w);
}
/** Quiet: Rustig and not yours. Never placed above a line (Muziek maken) that is not quiet. */
const quiet = (w: TileIn) => w.u === 4 && !w.mine;

/** Minimum footprint at 1440: [columns of 12, rows of 84 px]. */
export function minDesk(w: TileIn): [number, number] {
  if (w.fill === 'track') return [12, 3];
  if (w.fill === 'checks') return [4, 3];
  // A list: about 50 px of title, 75 per row and 35 per group heading, in rows of 84 + 12 gap.
  if (w.fill === 'rows' && w.n) return [4, clamp(Math.ceil((62 + 75 * w.n.rows + (w.n.groups ?? 0) * 35) / 96), 2, 5)];
  if (w.px) return [w.fill === 'checks' || w.fill === 'faces' || w.fill === 'quote' || w.fill === 'buttons' ? 4 : 3, clamp(Math.ceil((w.px + 10) / 96), 1, 5)];
  if (w.fill === 'faces' || w.fill === 'quote' || w.fill === 'rows' || w.fill === 'buttons') return [4, 2];
  return [3, 1];
}
/** Minimum rows of 64 px at 390. */
export function minPhone(w: TileIn): number {
  if (w.snug) return 2; // as tall as its content: the auto rows grow to it (Nu live, Leren voor's count and lines)
  if (w.fill === 'track') return 6;
  if (w.fill === 'checks') return 4;
  if (w.fill === 'faces' && w.bar) return 3;
  return 2;
}


/** Largest remainder: total units over items by weight, each at least its minimum; ties by order. */
export function share(total: number, ws: number[], mins: number[]): number[] {
  const free = total - mins.reduce((s, m) => s + m, 0);
  const W = ws.reduce((s, w) => s + w, 0) || 1;
  const raw = ws.map(w => free * w / W);
  const out = raw.map((r, i) => mins[i] + Math.floor(r));
  let left = total - out.reduce((s, x) => s + x, 0);
  raw.map((r, i) => [r - Math.floor(r), i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]).forEach(([, i]) => { if (left > 0) { out[i]++; left-- } });
  return out;
}

/** The size class from a placement: type and which parts show. */
export function sizeClass(p: { cs: number; rs: number }, width: Width): Size {
  if (width === 'phone') return p.cs === 4 && p.rs >= 4 ? 'xl' : p.rs === 3 ? 'l' : p.rs === 1 ? 'strip' : p.cs === 2 ? 's' : 'm';
  const a = p.cs * p.rs;
  return p.rs === 1 ? 'strip' : a >= 24 ? 'xl' : a >= 12 ? 'l' : a >= 7 ? 'm' : 's';
}

type Raw = Omit<Place, 'size'>;

function desk(all: TileIn[]): Raw[] {
  const quick = all.filter(w => w.quick), o = order(all.filter(w => !w.quick)), out: Raw[] = [];
  let r0 = 1;
  if (o.length) {
    // Master and stack: up to three widgets beside the master; the hero block is
    // 4 rows when the master is Nu, else 3, grown to fit the stack (at most 5).
    // The master never grows past what it holds: the spare rows under it go to
    // the next widgets that fit (dwindle), then to Snel. Of the stack sizes
    // that fit, the one leaving the fewest empty rows wins; ties to the larger.
    // A master with an estimated height, or a list that says how many rows it
    // shows, sets the base itself and keeps only those rows (Nu stays at 4).
    const m = o[0], fits = !!m.px || (m.fill === 'rows' && !!m.n), base = m.u === 1 ? 4 : fits ? Math.max(2, minDesk(m)[1]) : 3;
    const maxRows = m.fill === 'checks' ? 5 : m.fill === 'faces' && m.bar ? 4 : 3;
    // The line (track) is never in the narrow stack: the stack takes the next
    // tiles after it and the line keeps its full-width row right under the
    // hero block, so its call-out stays above the fold. While the line is not
    // quiet, nothing quiet (nor Snel) goes beside or under the master past it.
    const line = o.slice(1).find(w => w.fill === 'track');
    const past = (w: TileIn) => !!line && !quiet(line) && quiet(w) && o.indexOf(w) > o.indexOf(line);
    const cands = o.slice(1).filter(w => w.fill !== 'track');
    const plan = (k: number) => {
      const stack = cands.slice(0, k);
      if (stack.length < k || stack.some(past)) return null;
      const need = stack.reduce((s, w) => s + minDesk(w)[1], 0);
      if (k && need > 5) return null;
      const H = k ? Math.max(base, need, minDesk(m)[1]) : base;
      const hero = [m, ...stack], sumW = hero.reduce((s, w) => s + weight(w), 0);
      const mcols = k ? clamp(Math.round(12 * weight(m) / sumW), 5, 8) : 12;
      const mrows = k ? Math.min(H, fits ? minDesk(m)[1] : Math.max(maxRows, minDesk(m)[1])) : Math.max(3, minDesk(m)[1]);
      let left = k ? H - mrows : 0, pool = o.slice(1).filter(w => !stack.includes(w)), q = quick.length > 0 && !(line && !quiet(line));
      const under: { w: TileIn; rs: number }[] = [];
      // A quiet tile fills the space under the master only when nothing that
      // is not quiet still waits for a place (J44); ahead of a line that
      // waits, only tiles that rank with it or before it. Snel, a row of
      // actions, may fill a hole, but not ahead of a line that waits.
      const waiting = (x?: TileIn) => pool.some(y => y !== x && !quiet(y));
      while (left > 0) {
        const w = pool.find(x => x.fill !== 'track' && !past(x) && !(quiet(x) && waiting(x)) && !(line && !quiet(line) && rank(x) > rank(line)) && minDesk(x)[1] <= left);
        if (w) { const rs = minDesk(w)[1]; under.push({ w, rs }); left -= rs; pool = pool.filter(x => x !== w); continue }
        if (q) { const rs = Math.min(left, mcols >= 7 ? 1 : 2); under.push({ w: quick[0], rs }); left -= rs; q = false; continue }
        break;
      }
      // Leftover rows: to the last widget under the master, unless that is
      // Snel; else the master keeps them (no hole).
      const last = under[under.length - 1];
      let mr = mrows;
      if (left && last && !last.w.quick) last.rs += left;
      else if (left) mr += left;
      const waste = (last && !last.w.quick ? 0 : mr - mrows) + (left && last && !last.w.quick ? left : 0);
      return { k, H, hero, mcols, mr, under, rest: pool, waste };
    };
    let best: NonNullable<ReturnType<typeof plan>> | null = null;
    // The line needs the full width: as the master it has no stack beside it.
    // Of the stack sizes that fit, the fewest empty rows; ties to the larger.
    // Before a line that is not quiet, the most tiles that leave at most one
    // empty row: everything in the hero block is in view, and the line too.
    const roomy = !!line && !quiet(line) ? 1 : 0;
    for (let k = m.fill === 'track' ? 0 : Math.min(3, cands.length); k >= 0; k--) {
      const p = plan(k);
      if (!p || (k === 0 && best)) continue;
      if (!best || (best.waste > roomy && p.waste < best.waste)) best = p;
    }
    const { k, H, hero, mcols, mr, under } = best!;
    let rest = best!.rest;
    if (under.some(u => u.w.quick)) quick.splice(0, 1);
    out.push({ id: m.id, c: 1, cs: mcols, r: 1, rs: mr });
    if (k) {
      const hs = share(H, hero.slice(1).map(weight), hero.slice(1).map(w => minDesk(w)[1]));
      let r = 1;
      hero.slice(1).forEach((w, i) => { out.push({ id: w.id, c: mcols + 1, cs: 12 - mcols, r, rs: hs[i] }); r += hs[i] });
    }
    let ur = mr + 1;
    for (const u of under) { out.push({ id: u.w.id, c: 1, cs: mcols, r: ur, rs: u.rs }); ur += u.rs }
    // Flow: rows of 12 columns in order; leftover columns go to the row's
    // heaviest tiles. A quiet tile alone in its row becomes a one-row strip.
    r0 = 1 + (k ? H : mr);
    let row: { w: TileIn; cs: number }[] = [], used = 0;
    const want = (w: TileIn) => Math.max(minDesk(w)[0], w.u <= 3 ? 6 : 3);
    const flush = () => {
      if (!row.length) return;
      const extra = share(12 - used, row.map(x => weight(x.w)), row.map(() => 0));
      const orphan = row.length === 1 && row[0].w.u === 4 && row[0].w.fill !== 'track';
      const rs = orphan ? 1 : Math.max(2, ...row.map(x => minDesk(x.w)[1]));
      // A tile that says how much it holds (a list's rows, an estimate) and
      // fills one row less than its neighbour keeps its own rows; Snel takes
      // the row under it rather than leave the tile a row of empty card.
      const short = quick.length && !(line && !quiet(line)) && row.length > 1
        ? row.find(x => (x.w.n || x.w.px) && rs - Math.max(2, minDesk(x.w)[1]) === 1) : undefined;
      let c = 1;
      row.forEach((x, i) => {
        const cs = x.cs + extra[i];
        if (x === short) { out.push({ id: x.w.id, c, cs, r: r0, rs: rs - 1 }, { id: quick[0].id, c, cs, r: r0 + rs - 1, rs: 1 }); quick.splice(0, 1) }
        else out.push({ id: x.w.id, c, cs, r: r0, rs });
        c += cs;
      });
      r0 += rs; row = []; used = 0;
    };
    for (const w of rest) { const cs = want(w); if (used + cs > 12) flush(); row.push({ w, cs }); used += cs }
    flush();
  }
  for (const w of quick) out.push({ id: w.id, c: 1, cs: 12, r: r0++, rs: 1 });
  return out;
}

function phone(all: TileIn[]): Raw[] {
  const quick = all.filter(w => w.quick), o = order(all.filter(w => !w.quick)), out: Raw[] = [];
  let r = 1;
  if (o.length) {
    const m = o[0], mr = m.snug ? minPhone(m) : Math.max(minPhone(m), { 1: 4, 2: 3, 3: 2, 4: 2 }[m.u]);
    out.push({ id: m.id, c: 1, cs: 4, r, rs: mr }); r += mr;
  }
  const urgent = o.slice(1).filter(w => !quiet(w)), calm = o.slice(1).filter(quiet);
  for (const w of urgent) { const rs = minPhone(w); out.push({ id: w.id, c: 1, cs: 4, r, rs }); r += rs }
  // Snel after the urgent tiles, so Opnemen is within reach of the thumb.
  for (const w of quick) { out.push({ id: w.id, c: 1, cs: 4, r, rs: 1 }); r += 1 }
  // Quiet tiles as half-width squares in pairs; an odd one before the line
  // or at the end becomes a strip. The line (track) keeps the full width.
  let half: TileIn | null = null;
  const strip = () => { if (half) { out.push({ id: half.id, c: 1, cs: 4, r, rs: 1 }); r += 1; half = null } };
  for (const w of calm) {
    if (w.fill === 'track') { strip(); const rs = minPhone(w); out.push({ id: w.id, c: 1, cs: 4, r, rs }); r += rs; continue }
    if (!half) { half = w; continue }
    out.push({ id: half.id, c: 1, cs: 2, r, rs: 2 }, { id: w.id, c: 3, cs: 2, r, rs: 2 }); r += 2; half = null;
  }
  strip();
  return out;
}

/** Placements for one width class: 12 columns of 84 px rows (desk) or 4 of 64 px (phone). */
export function layout(ws: TileIn[], width: Width): Place[] {
  return (width === 'phone' ? phone(ws) : desk(ws)).map(p => ({ ...p, size: ws.find(w => w.id === p.id)?.quick ? 'strip' : sizeClass(p, width) }));
}

/** One line per tile, for golden tests and debugging: "id c1+8 r1+4 xl". */
export const describe = (ps: Place[]) => ps.map(p => `${p.id} c${p.c}+${p.cs} r${p.r}+${p.rs} ${p.size}`);

/** The day ribbon owns the coming days: 14 at 1440, 7 on a phone. Where a
 * later event may show again as a Daarna row: never within the first week
 * ('ribbon'), on a phone only in the second ('phone'), else at both widths. */
export function ribbonSide(day: string, now = new Date()): 'ribbon' | 'phone' | 'both' {
  const t = new Date(now); t.setHours(12, 0, 0, 0);
  const n = Math.round((+new Date(day + 'T12:00') - +t) / 864e5);
  return n < 7 ? 'ribbon' : n < 14 ? 'phone' : 'both';
}

/** A path without the band prefix (/b/{slug}/planner → /planner). */
const bare = (path: string) => path.replace(/^\/b\/[^/]+(?=\/)/, '');
/** Which Snel buttons repeat a place one tap away. A button without a query
 * opens a place (an action carries one, as Opnemen's ?microfoon); it repeats
 * when the navigation in view (the phone bar, the rail) or another tile
 * already links to that path (or to a place that holds it as a tab, as
 * Agenda holds the Planner). So Snel follows whatever the bar holds. */
// The phone bar's Agenda holds the Planner (Maand) and Setlijsten as tabs.
const HOLDS: Record<string, string[]> = { '/agenda': ['/planner', '/setlijsten'] };
export function quickRepeats(buttons: string[], shown: string[]): boolean[] {
  const have = new Set(shown.map(h => bare(h.split(/[?#]/)[0])).flatMap(p => [p, ...(HOLDS[p] ?? [])]));
  return buttons.map(h => !/[?#]/.test(h) && have.has(bare(h)));
}
