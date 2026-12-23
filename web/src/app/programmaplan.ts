// The committee's programme (J16, S39), pure parts: the rows in time order,
// overlaps, each row's state word, and the texts the committee copies into
// a DM or the group. No DOM; programma.ts draws them. Texts come in through
// tr so the tests pin the logic, not a language.

export interface Slot {
  id: number; kind: 'optreden' | 'onderdeel' | 'soundcheck'; label: string; start: string; end: string; fee?: number; for_slot?: number;
  band?: string; state: string; by?: string; band_id?: number; line?: number; sought?: number; order?: number; brings?: string[]; plot?: boolean;
  mine?: boolean; link?: string; removed_at?: number; answered_at?: number;
}
export interface TaskName { id: number; name: string; via: 'link' | 'commissie'; created_at: number; reserve?: boolean; me?: boolean; removed_at?: number; removed_via?: string }
export interface Task { id: number; label: string; start: string; end: string; places: number; info: string; names: TaskName[]; gone?: TaskName[]; removed_at?: number }
export interface Programme {
  request: number; kind: string; title: string; day: string; start: string; end: string; place: string; town: string; region?: string; indoor: boolean;
  present: string[]; address?: string; name?: string; org?: string; phone?: string; share_contact: boolean; rev: number; state: string; uitloop: number;
  slots: Slot[]; tasks: Task[]; cancelled_at?: number; expires?: number;
}
export type Tr = (key: string, params?: Record<string, string | number>) => string;

const min = (t: string) => /^\d\d:\d\d$/.test(t) ? +t.slice(0, 2) * 60 + +t.slice(3) : -1;
export const hhmm = (m: number) => { m = ((m % 1440) + 1440) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}` };

/** Minutes since the programme's start, so a row after midnight sorts last (an evening that runs past 00:00). */
export function dayMinute(t: string, start: string): number {
  const m = min(t), s = min(start);
  if (m < 0) return -1;
  return s >= 0 && m < s - 180 ? m + 1440 : m;
}

/** Active rows by start; rows without a time keep their order at the end. */
export function inOrder<T extends Pick<Slot, 'start' | 'order' | 'id' | 'removed_at'>>(rows: readonly T[], start: string): T[] {
  return rows.filter(r => !r.removed_at).map((r, i) => ({ r, i, at: dayMinute(r.start, start) }))
    .sort((a, b) => (a.at < 0 ? 1e6 : a.at) - (b.at < 0 ? 1e6 : b.at) || a.i - b.i).map(x => x.r);
}

/** For each row, the other rows it overlaps (a warning, never a block). */
export function overlaps(rows: readonly Slot[], start: string): Map<number, number[]> {
  const out = new Map<number, number[]>();
  const live = rows.filter(r => !r.removed_at && min(r.start) >= 0 && min(r.end) >= 0);
  for (const a of live) for (const b of live) {
    if (a.id === b.id) continue;
    const [as, ae, bs, be] = [dayMinute(a.start, start), dayMinute(a.end, start), dayMinute(b.start, start), dayMinute(b.end, start)];
    const aEnd = ae <= as ? ae + 1440 : ae, bEnd = be <= bs ? be + 1440 : be;
    if (as < bEnd && bs < aEnd) out.set(a.id, [...(out.get(a.id) ?? []), b.id]);
  }
  return out;
}

/** The name a row goes by: the band, the committee's label, or "Optreden n". */
export function rowName(r: Slot, rows: readonly Slot[], tr: Tr): string {
  if (r.kind === 'onderdeel') return r.label;
  if (r.kind === 'soundcheck') {
    const set = rows.find(x => x.id === r.for_slot);
    return tr('prog.soundFor', { name: set ? rowName(set, rows, tr) : '' });
  }
  return r.band || tr('prog.set', { n: r.order ?? 0 });
}

/** One word plus a detail for an optreden row, as the committee sees it. */
export function stateText(r: Slot, tr: Tr): { word: string; detail: string; tone: '' | 'ok' | 'warn' | 'wait' } {
  switch (r.state) {
    case 'uitgenodigd': return { word: tr('prog.stInvited'), detail: r.band ?? '', tone: 'wait' };
    case 'geenantwoord': return { word: tr('prog.stNoAnswer'), detail: r.band ?? '', tone: 'warn' };
    case 'ja': return r.line
      ? { word: tr('prog.stYes'), detail: [r.band, r.by].filter(Boolean).join(', '), tone: 'ok' }
      : { word: tr('prog.stYesLink', { name: r.by ?? '' }), detail: r.band ?? '', tone: 'ok' };
    case 'bevestigd': return { word: tr('prog.stConfirmed'), detail: r.band ?? '', tone: 'ok' };
    case 'naam': return { word: tr('prog.stSelf'), detail: r.band ?? '', tone: '' };
    case 'kanniet': return { word: tr('prog.stCannot'), detail: r.band ?? '', tone: 'warn' };
    case 'gezocht': return { word: tr('prog.stSought'), detail: r.band ?? '', tone: 'wait' };
  }
  return { word: tr('prog.stOpen'), detail: '', tone: '' };
}

const span = (a: string, b: string) => a && b ? `${a}–${b}` : a;

/** The DM for one slot: "Hoi! Willen jullie op za 13 juni van 15:30 tot 16:15 spelen op …? Kijk en zeg ja of nee: link". */
export function dmText(p: Pick<Programme, 'title'>, s: Pick<Slot, 'start' | 'end'>, day: string, link: string, tr: Tr): string {
  return s.start && s.end ? tr('prog.dm', { day, start: s.start, end: s.end, title: p.title, link }) : tr('prog.dmNoTime', { day, title: p.title, link });
}

/** The tasks with places left, by time: "Afbouw 18:00–19:00 (2)". */
export function openTasks(tasks: readonly Task[]): { label: string; time: string; left: number }[] {
  return tasks.filter(t => !t.removed_at).map(t => ({ label: t.label, time: span(t.start, t.end), left: t.places - t.names.filter(n => !n.reserve).length, at: min(t.start) }))
    .filter(t => t.left > 0).sort((a, b) => (a.at < 0 ? 1e6 : a.at) - (b.at < 0 ? 1e6 : b.at)).map(({ label, time, left }) => ({ label, time, left }));
}

/** "Nog open: Afbouw 18:00–19:00 (2), Munten 14:00–16:00 (1). link", or "" when every task is full. */
export function openText(tasks: readonly Task[], link: string, tr: Tr): string {
  const open = openTasks(tasks);
  if (!open.length) return '';
  return tr('prog.openText', { list: open.map(o => `${[o.label, o.time].filter(Boolean).join(' ')} (${o.left})`).join(', '), link });
}

/** Tasks by time, untimed last. */
export function tasksInOrder(tasks: readonly Task[]): Task[] {
  return tasks.filter(t => !t.removed_at).map((t, i) => ({ t, i, at: min(t.start) }))
    .sort((a, b) => (a.at < 0 ? 1e6 : a.at) - (b.at < 0 ? 1e6 : b.at) || a.i - b.i).map(x => x.t);
}

/** Uitloop buttons are offered on the day from two hours before Begin. */
export function uitloopOpen(p: Pick<Programme, 'day' | 'start'>, today: string, now: string): boolean {
  if (p.day !== today) return false;
  const s = min(p.start), n = min(now);
  return s < 0 || n < 0 || n >= s - 120;
}

/** The row running now (on the day, with the uitloop applied), or 0. */
export function nowRow(rows: readonly Slot[], p: Pick<Programme, 'day' | 'start' | 'uitloop'>, today: string, now: string): number {
  if (p.day !== today) return 0;
  const n = dayMinute(now, p.start);
  for (const r of inOrder(rows, p.start)) {
    const s = dayMinute(r.start, p.start), e = dayMinute(r.end, p.start);
    if (s < 0 || e < 0) continue;
    const shift = p.uitloop;
    if (s + shift <= n && n < e + shift) return r.id;
  }
  return 0;
}

/** A row's time on the day with the uitloop (rows that have not started yet). */
export function shifted(r: Pick<Slot, 'start' | 'end'>, p: Pick<Programme, 'day' | 'start' | 'uitloop'>, today: string, now: string): { start: string; end: string; moved: boolean } {
  const s = min(r.start);
  if (p.day !== today || !p.uitloop || s < 0 || dayMinute(r.start, p.start) + p.uitloop <= dayMinute(now, p.start)) return { start: r.start, end: r.end, moved: false };
  const e = min(r.end);
  return { start: hhmm(s + p.uitloop), end: e < 0 ? '' : hhmm(e + p.uitloop), moved: true };
}
