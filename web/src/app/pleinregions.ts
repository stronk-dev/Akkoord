// Pleinen: the kinds and the fixed city-region list (server/pleinen.go
// pleinRegions holds the same list). Pure: no DOM. Agent P's regions.ts
// (Muzikantkaart) is the same idea: dedupe when merging.

/** The fixed city-region list (a Go test keeps it equal to pleinRegions). */
export const REGIONS = ['Amsterdam', 'Rotterdam', 'Den Haag', 'Utrecht', 'Eindhoven', 'Groningen', 'Tilburg', 'Almere', 'Breda', 'Nijmegen',
  'Arnhem', 'Haarlem', 'Enschede', 'Amersfoort', 'Apeldoorn', 'Den Bosch', 'Zwolle', 'Leiden', 'Maastricht', 'Leeuwarden', 'Deventer', 'Delft', 'Alkmaar', 'Middelburg'];

export const PLEIN_KINDS: [kind: string, label: string, group: string][] = [
  ['regio', 'Regio', "Regio's"], ['genre', 'Genre', 'Genres'], ['instrument', 'Instrument', 'Instrumenten'], ['onderwerp', 'Onderwerp', 'Onderwerpen'],
];

export const AUDIENCE: Record<string, [label: string, tip: string]> = {
  muzikanten: ['Muzikanten', 'Leden en invallers van alle bands lezen en schrijven hier. De aanhang ziet dit plein niet.'],
  iedereen: ['Iedereen, ook aanhang', 'Ook de aanhang van bands (partners, crew, fans) leest en schrijft hier mee.'],
};

/** Slow mode steps (seconds) with their Dutch label. */
export const SLOW: [secs: number, label: string][] = [[0, 'Uit'], [30, '30 seconden'], [120, '2 minuten'], [600, '10 minuten'], [3600, '1 uur']];

export const slowLabel = (s: number) => SLOW.find(x => x[0] === s)?.[1] ?? `${s} s`;

/** Group pleinen by kind, in the order of PLEIN_KINDS, skipping empty groups. */
export function byKind<T extends { kind: string }>(ps: T[]): [label: string, items: T[]][] {
  return PLEIN_KINDS.map(([k, , g]) => [g, ps.filter(p => p.kind === k)] as [string, T[]]).filter(([, xs]) => xs.length > 0);
}

/** "Sanne · De Wolven" (never a picture, never another band). */
export const hat = (name: string, band: string) => band ? `${name} · ${band}` : name;
