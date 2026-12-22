// One evening, two bands (E80): the card's shape and its pure parts (the
// running order and the change notes). Server: internal/store/doublebill.go.

export interface BillTimes { load_in: string; soundcheck: string; doors: string; start: string; end: string; changeover: number; first: 'host' | 'guest' | string }
export interface BillLine { set_min: number; brings: string[]; contact: string; live: 'nee' | 'leden' | 'openbaar' | string; replay: string }
export interface BillSide { band: number; name: string; slug?: string; event?: number; line: BillLine; set_start: string; set_end: string;
  confirmed_at?: number; confirmed_by?: string; changed?: string; cancelled_at?: number; avail?: string }
export interface BillCostBand { band: number; name: string; amount: number; status: string; mine?: boolean }
export interface BillCost { id: number; description: string; amount: number; split: string; revenue?: boolean; advanced?: number; bands: BillCostBand[] }
export interface Bill {
  id: number; rev: number; role: 'host' | 'guest'; state: 'wacht' | 'rond' | 'gespeeld' | 'afgezegd' | 'afgelast';
  waiting?: 'host' | 'guest' | 'both'; day: string; part: string; place: string; moved?: string;
  times: BillTimes; host: BillSide; guest: BillSide; listing: string; named: boolean;
  both?: number; also_at?: string; reason?: string; choice?: string; post?: number; venue: boolean; now_playing: string;
  revenue_open: boolean; no_income?: boolean; can_edit: boolean;
  costs: BillCost[]; transfers: { cost: number; from: string; to: string; amount: number; paid: boolean }[];
}

/** What a band can bring (the chips on its line), as the server knows them. */
export const BRINGS = ['drumstel', 'basversterker', 'gitaarversterker', 'pa', 'toetsen', 'monitors', 'licht'] as const;

export interface OrderRow { at: string; key: 'load' | 'sound' | 'doors' | 'set' | 'changeover' | 'end'; params?: Record<string, string | number> }

/** The evening's running order (as the mock: Laden, Soundcheck, Deur, set, Ombouw, set, Einde). */
export function billOrder(c: Pick<Bill, 'times' | 'host' | 'guest'>): OrderRow[] {
  const first = c.times.first === 'host' ? c.host : c.guest, second = c.times.first === 'host' ? c.guest : c.host;
  const out: OrderRow[] = [];
  const add = (at: string, key: OrderRow['key'], params?: OrderRow['params']) => { if (at) out.push({ at, key, params }) };
  add(c.times.load_in, 'load');
  add(c.times.soundcheck, 'sound');
  add(c.times.doors, 'doors');
  add(first.set_start, 'set', { band: first.name, n: first.line.set_min });
  if (c.times.changeover > 0) add(first.set_end, 'changeover', { n: c.times.changeover });
  add(second.set_start, 'set', { band: second.name, n: second.line.set_min });
  add(c.times.end, 'end');
  return out;
}

/** "start=20:30>20:45; cost=Zaalhuur" → fields to show, without repeats. */
export function billChanges(s: string): { field: string; from: string; to: string }[] {
  const seen = new Set<string>(), out: { field: string; from: string; to: string }[] = [];
  for (const part of s.split('; ')) {
    const i = part.indexOf('=');
    if (i < 1) continue;
    const field = part.slice(0, i), rest = part.slice(i + 1);
    const j = field === 'cost' ? -1 : rest.lastIndexOf('>');
    const item = j < 0 ? { field, from: '', to: rest } : { field, from: rest.slice(0, j), to: rest.slice(j + 1) };
    const key = field + '|' + item.to;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}
