// The fixed list of Dutch city regions for band pages and the Muzikantkaart
// (DESIGN §6.6). Pure: no DOM. internal/server/regions.go holds the same list
// (a Go test keeps the two equal). A coarse region, never an address.

export const REGIONS: readonly (readonly [string, string])[] = [
  ['alkmaar', 'Alkmaar e.o.'],
  ['almere', 'Almere e.o.'],
  ['amersfoort', 'Amersfoort e.o.'],
  ['amsterdam', 'Amsterdam e.o.'],
  ['apeldoorn', 'Apeldoorn e.o.'],
  ['arnhem', 'Arnhem e.o.'],
  ['assen', 'Assen e.o.'],
  ['breda', 'Breda e.o.'],
  ['delft', 'Delft e.o.'],
  ['den-bosch', "'s-Hertogenbosch e.o."],
  ['den-haag', 'Den Haag e.o.'],
  ['den-helder', 'Den Helder e.o.'],
  ['deventer', 'Deventer e.o.'],
  ['dordrecht', 'Dordrecht e.o.'],
  ['ede', 'Ede en Wageningen'],
  ['eindhoven', 'Eindhoven e.o.'],
  ['emmen', 'Emmen e.o.'],
  ['enschede', 'Enschede en Twente'],
  ['gooi', "Hilversum en 't Gooi"],
  ['gouda', 'Gouda e.o.'],
  ['groningen', 'Groningen e.o.'],
  ['haarlem', 'Haarlem e.o.'],
  ['heerlen', 'Heerlen en Parkstad'],
  ['hoorn', 'Hoorn en West-Friesland'],
  ['leeuwarden', 'Leeuwarden e.o.'],
  ['leiden', 'Leiden e.o.'],
  ['lelystad', 'Lelystad en Flevoland'],
  ['maastricht', 'Maastricht e.o.'],
  ['middelburg', 'Middelburg en Walcheren'],
  ['nijmegen', 'Nijmegen e.o.'],
  ['roosendaal', 'Roosendaal en Bergen op Zoom'],
  ['rotterdam', 'Rotterdam e.o.'],
  ['tilburg', 'Tilburg e.o.'],
  ['utrecht', 'Utrecht e.o.'],
  ['venlo', 'Venlo en Noord-Limburg'],
  ['zaanstreek', 'Zaanstreek'],
  ['zwolle', 'Zwolle e.o.'],
];

/** The label of a region id ('' for none or unknown). */
export function regionName(id: string): string {
  return REGIONS.find(r => r[0] === id)?.[1] ?? '';
}

/** <option>s for a region select, with an empty first choice. */
export function regionOptions(selected: string, empty = 'Geen regio'): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  return `<option value="">${esc(empty)}</option>` + REGIONS.map(([id, name]) => `<option value="${id}"${id === selected ? ' selected' : ''}>${esc(name)}</option>`).join('');
}
