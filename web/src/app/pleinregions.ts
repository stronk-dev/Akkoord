// Pleinen: the kinds and slow-mode steps (a plein is for musicians only: no audience to pick). Pure: no DOM. The
// region list is the server's one list (GET /api/regions and the pleinen
// answers' `regions`, internal/server/regions.go), never a copy here.

export const PLEIN_KINDS: [kind: string, label: string, group: string][] = [
  ['genre', 'Genre', 'Genres'], ['instrument', 'Instrument', 'Instrumenten'], ['onderwerp', 'Onderwerp', 'Onderwerpen'],
];

/** Slow mode steps (seconds) with their Dutch label. */
export const SLOW: [secs: number, label: string][] = [[0, 'Uit'], [30, '30 seconden'], [120, '2 minuten'], [600, '10 minuten'], [3600, '1 uur']];

export const slowLabel = (s: number) => SLOW.find(x => x[0] === s)?.[1] ?? `${s} s`;

/** Group pleinen by kind, in the order of PLEIN_KINDS, skipping empty groups. */
export function byKind<T extends { kind: string }>(ps: T[]): [label: string, items: T[]][] {
  return [...PLEIN_KINDS, ['regio', 'Regio', "Regio's"]].map(([k, , g]) => [g, ps.filter(p => p.kind === k)] as [string, T[]]).filter(([, xs]) => xs.length > 0);
}

/** "Sanne · De Wolven" (never another band). */
export const hat = (name: string, band: string) => band ? `${name} · ${band}` : name;
