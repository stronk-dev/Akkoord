import { t as uiText } from './i18n.ts';
// Pure wording for "Wat we nodig hebben" (store/needs.go). The text for the
// room has counts and kinds only: never names, phone numbers or addresses.

export interface NeedWho { id?: number; name: string; maybe?: boolean }
export interface NeedLine {
  key: string; k: string; one: string; many: string;
  n: number; maybe?: number; for: NeedWho[]; brought: NeedWho[]; brought_n: number;
  without?: string[]; ask: number; room?: string; room_has?: number; open: number;
  extra?: string; fixed?: boolean; edited?: boolean; unused?: boolean; who?: number;
}
export interface NeedExtra { id: string; k: string; n?: number; l?: string; who?: number }
export interface NeedChanges {
  split?: Record<string, {room:number; brought:number; member?:number}>;
  count?: Record<string, number>; removed?: string[]; extras?: NeedExtra[];
  who?: Record<string, number>; room?: Record<string, string>; attend?: Record<string, boolean>;
}
export interface NeedsOp { op: string; key?: string; n?: number | null; item?: { k: string; n?: number; l?: string }; id?: string; member?: number; state?: string; room_n?: number; brought_n?: number; on?: boolean | null }

const PARTS: Record<string, string> = { bekkens: 'bekkens', snare: 'snare', pedaal: 'voetpedaal' };

/** "bekkens", "bekkens en snare", "bekkens, snare en voetpedaal". */
export function andList(xs: string[]) {
  return xs.length < 2 ? xs.join('') : xs.slice(0, -1).join(', ') + ' ' + uiText('ov.and') + ' ' + xs[xs.length - 1];
}
export const noun = (l: Pick<NeedLine, 'one' | 'many'>, n: number) => n === 1 ? l.one : l.many;
export const parts = (l: NeedLine) => (l.without ?? []).map(p => PARTS[p] ?? p);

/** One amount of a line: "2 gitaarversterkers", "drumstel zonder bekkens", "congas". */
export function amount(l: NeedLine, n: number) {
  if (l.k === 'overig') return n === 1 ? l.one : `${n}× ${l.one}`;
  const base = l.k === 'drumstel' && n === 1 ? l.one : `${n} ${noun(l, n)}`;
  return l.without?.length ? uiText('socialMsg.without', {item:base, parts:andList(parts(l))}) : base;
}

/** What still needs arranging on a line, in the band's own words. */
export function status(l: NeedLine, gig = false) {
  if (gig && l.n) {
    const names = andList(l.brought.map(w => w.name));
    const counts = uiText('crewSeat.counts', {room:l.ask-l.open, band:l.brought_n, open:l.open});
    return [counts, names, l.room === 'navragen' ? uiText('venue.ask') : ''].filter(Boolean).join(' · ');
  }
  if (l.ask === 0) return l.brought.length ? uiText('socialMsg.brings', {name:andList(l.brought.map(w => w.name))}) : uiText('uiAgenda.nietsNodig2');
  switch (l.room) {
    case 'heeft': return uiText('uiAgenda.ruimteHeeft');
    case 'deels': return uiText('socialMsg.missing', {have:l.room_has ?? '', open:l.open});
    case 'navragen': return uiText('venue.ask');
  }
  return uiText('uiAgenda.nogRegelen');
}

/** The plain text to send the room. when: "do 14 jan"; part: middag | avond. */
export function roomText(lines: NeedLine[], when: string, start: string, part: string, people: number, maybe: number, gig = false) {
  const time = start || (part === 'middag' ? uiText('landing.partMiddag') : uiText('landing.partAvond'));
  const out = [`${gig ? uiText('agenda.gig') : uiText('uiOpnames.repetitie')} ${when}, ${time}, ${!people ? uiText('socialMsg.peoplePending') : people === 1 ? uiText('uiAgenda.n1Persoon') : uiText('socialMsg.people', {count:people})}.`];
  const ask = lines.filter(l => l.ask > 0).map(l => amount(l, l.ask));
  if (ask.length) out.push(uiText('socialMsg.please', {items:ask.join(', ')}));
  const own = lines.flatMap(l => [
    ...(l.brought_n > 0 ? [l.k === 'overig' ? amount(l, l.brought_n) : l.brought_n === 1 ? l.one : `${l.brought_n} ${l.many}`] : []),
    ...parts(l),
  ]);
  if (own.length) out.push(uiText('socialMsg.bring', {items:[...new Set(own)].join(', ')}));
  const more = lines.filter(l => (l.maybe ?? 0) > 0).map(l => amount({ ...l, without: [] }, l.maybe!));
  if (maybe && more.length) out.push(`${uiText('agenda.maybe')} ${maybe === 1 ? uiText('uiAgenda.komtEr1Persoon') : 'komen er ' + maybe + ' personen'} ${uiText('uiAgenda.bijDanOok')} ${andList(more)}.`);
  if (maybe && !more.length) out.push(`${uiText('agenda.maybe')} ${maybe === 1 ? uiText('uiAgenda.komtEr1Persoon') : 'komen er ' + maybe + ' personen'} bij.`);
  return out.join('\n');
}

/** The part of the changes one op touches, to tell whether another device changed the same line. */
export function touched(c: NeedChanges, op: NeedsOp) {
  const key = op.key ?? (op.id ? 'x:' + op.id : '');
  // A split replaces the count, carrier and venue answer in one revision.
  // An older full-line edit must not silently erase that split, either.
  const split = c.split?.[key];
  if (op.op === 'split' || split) {
    return JSON.stringify([split, c.count?.[key], c.who?.[key], c.room?.[key], !!c.removed?.includes(key),
      key.startsWith('x:') ? c.extras?.find(x => x.id === key.slice(2)) : null]);
  }
  switch (op.op) {
    case 'count': return JSON.stringify(c.count?.[key] ?? null);
    case 'remove': case 'restore': return JSON.stringify(!!c.removed?.includes(key));
    case 'who': return JSON.stringify(c.who?.[key] ?? null);
    case 'room': return JSON.stringify(c.room?.[key] ?? null);
    case 'attend': return JSON.stringify(c.attend?.[String(op.member)] ?? null);
    case 'extra': case 'unextra': return JSON.stringify(op.id ? c.extras?.find(x => x.id === op.id) ?? null : null);
  }
  return '';
}
export const sameLine = (base: NeedChanges, current: NeedChanges, op: NeedsOp) => touched(base, op) === touched(current, op);
