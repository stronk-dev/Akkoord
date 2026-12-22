// The phone bar's third slot follows the person (E51, UX §3): a lid or
// invaller gets Oefenen, the band's own loop (practise, takes), unless they
// mostly open the Scene. The app derives this from the days each was opened
// in the last four weeks; a choice the person made always wins, and
// "Automatisch" hands it back to the derivation. Days are counted, not
// visits, so one long evening in the café weighs as much as one practice day.
// Today's opens never count: the bar does not move while someone uses it.

export type Slot = 'scene' | 'oefenen';
export type Days = { scene?: string[]; oefenen?: string[] };

/** How far back the derivation looks, in days. */
export const WINDOW = 28;
/** The Scene takes the slot only on at least this many days… */
export const MIN_SCENE_DAYS = 4;

/** A local calendar day as a sortable key (never shown). */
export const dayKey = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const since = (today: Date): string => { const d = new Date(today); d.setDate(d.getDate() - WINDOW); return dayKey(d) };

/** The days that count: inside the window, before today. */
export function counted(days: string[] | undefined, today: Date): number {
  const from = since(today), now = dayKey(today);
  return new Set((days ?? []).filter(d => d >= from && d < now)).size;
}

/** The derived slot: Oefenen, unless the Scene was opened on at least MIN_SCENE_DAYS days and on at least twice as many days as Oefenen. */
export function derive(days: Days | undefined, today: Date): Slot {
  const s = counted(days?.scene, today), o = counted(days?.oefenen, today);
  return s >= MIN_SCENE_DAYS && s >= 2 * o ? 'scene' : 'oefenen';
}

/** The slot: the person's own choice, else derived. */
export function slot(choice: string | undefined, days: Days | undefined, today: Date): Slot {
  return choice === 'scene' || choice === 'oefenen' ? choice : derive(days, today);
}

/** Record that `kind` was opened today. Returns the new days, or null when today was already recorded (nothing to save). Old days drop out. */
export function note(days: Days | undefined, kind: Slot, today: Date): Days | null {
  const now = dayKey(today), list = days?.[kind] ?? [];
  if (list.includes(now)) return null;
  const from = since(today), keep = (l?: string[]) => (l ?? []).filter(d => d >= from);
  return { scene: keep(days?.scene), oefenen: keep(days?.oefenen), [kind]: [...keep(list), now] };
}
