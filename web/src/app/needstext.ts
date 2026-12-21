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
  count?: Record<string, number>; removed?: string[]; extras?: NeedExtra[];
  who?: Record<string, number>; room?: Record<string, string>; attend?: Record<string, boolean>;
}
export interface NeedsOp { op: string; key?: string; n?: number | null; item?: { k: string; n?: number; l?: string }; id?: string; member?: number; state?: string; on?: boolean | null }

const PARTS: Record<string, string> = { bekkens: 'bekkens', snare: 'snare', pedaal: 'voetpedaal' };

/** "bekkens", "bekkens en snare", "bekkens, snare en voetpedaal". */
export function andList(xs: string[]) {
  return xs.length < 2 ? xs.join('') : xs.slice(0, -1).join(', ') + ' en ' + xs[xs.length - 1];
}
export const noun = (l: Pick<NeedLine, 'one' | 'many'>, n: number) => n === 1 ? l.one : l.many;
export const parts = (l: NeedLine) => (l.without ?? []).map(p => PARTS[p] ?? p);

/** One amount of a line: "2 gitaarversterkers", "drumstel zonder bekkens", "congas". */
export function amount(l: NeedLine, n: number) {
  if (l.k === 'overig') return n === 1 ? l.one : `${n}× ${l.one}`;
  const base = l.k === 'drumstel' && n === 1 ? l.one : `${n} ${noun(l, n)}`;
  return l.without?.length ? `${base} zonder ${andList(parts(l))}` : base;
}

/** What still needs arranging on a line, in the band's own words. */
export function status(l: NeedLine) {
  if (l.ask === 0) return l.brought.length ? andList(l.brought.map(w => w.name)) + ' neemt mee' : 'Niets nodig';
  switch (l.room) {
    case 'heeft': return 'Ruimte heeft';
    case 'deels': return `Ruimte heeft ${l.room_has}, nog ${l.open} regelen`;
    case 'navragen': return 'Navragen';
  }
  return 'Nog regelen';
}

/** The plain text to send the room. when: "do 14 jan"; part: middag | avond. */
export function roomText(lines: NeedLine[], when: string, start: string, part: string, people: number, maybe: number) {
  const time = start || (part === 'middag' ? "'s middags" : "'s avonds");
  const out = [`Repetitie ${when}, ${time}, ${!people ? 'aantal personen volgt' : people === 1 ? '1 persoon' : people + ' personen'}.`];
  const ask = lines.filter(l => l.ask > 0).map(l => amount(l, l.ask));
  if (ask.length) out.push(`Graag aanwezig: ${ask.join(', ')}.`);
  const own = lines.flatMap(l => [
    ...(l.brought_n > 0 ? [l.k === 'overig' ? amount(l, l.brought_n) : l.brought_n === 1 ? l.one : `${l.brought_n} ${l.many}`] : []),
    ...parts(l),
  ]);
  if (own.length) out.push(`Nemen we zelf mee: ${[...new Set(own)].join(', ')}.`);
  const more = lines.filter(l => (l.maybe ?? 0) > 0).map(l => amount({ ...l, without: [] }, l.maybe!));
  if (maybe && more.length) out.push(`Misschien ${maybe === 1 ? 'komt er 1 persoon' : 'komen er ' + maybe + ' personen'} bij: dan ook ${andList(more)}.`);
  if (maybe && !more.length) out.push(`Misschien ${maybe === 1 ? 'komt er 1 persoon' : 'komen er ' + maybe + ' personen'} bij.`);
  return out.join('\n');
}

/** The part of the changes one op touches, to tell whether another device changed the same line. */
export function touched(c: NeedChanges, op: NeedsOp) {
  const key = op.key ?? '';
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
