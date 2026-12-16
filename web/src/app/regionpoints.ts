// Approximate city-region anchors, never the positions of people or venues.
// Same projection as netherlands.ts. Legacy free-text locations stay in the list.
const anchors: Record<string,[number,number]> = {
  alkmaar:[4.75,52.63], almere:[5.22,52.37], amersfoort:[5.39,52.16], amsterdam:[4.90,52.37],
  apeldoorn:[5.97,52.21], arnhem:[5.91,51.98], assen:[6.56,52.99], breda:[4.78,51.59],
  delft:[4.36,52.01], 'den-bosch':[5.30,51.69], 'den-haag':[4.30,52.08], 'den-helder':[4.76,52.96],
  deventer:[6.16,52.25], dordrecht:[4.67,51.81], ede:[5.67,52.03], eindhoven:[5.48,51.44],
  emmen:[6.90,52.78], enschede:[6.89,52.22], gooi:[5.17,52.23], gouda:[4.71,52.01],
  groningen:[6.57,53.22], haarlem:[4.64,52.38], heerlen:[5.98,50.89], hoorn:[5.06,52.64],
  leeuwarden:[5.80,53.20], leiden:[4.49,52.16], lelystad:[5.47,52.51], maastricht:[5.69,50.85],
  middelburg:[3.61,51.50], nijmegen:[5.85,51.84], roosendaal:[4.46,51.53], rotterdam:[4.48,51.92],
  tilburg:[5.09,51.56], utrecht:[5.12,52.09], venlo:[6.17,51.37], zaanstreek:[4.82,52.44], zwolle:[6.09,52.51],
};

export function point(id: string) {
  if (!Object.hasOwn(anchors,id)) return null;
  const [lon,lat] = anchors[id];
  return {x:Math.round(8+106*(lon-3)),y:Math.round(16+172*(53.72-lat))};
}

export interface Area { id: string; name: string; count: number }
export interface Pin { x: number; y: number; areas: Area[]; count: number }
export function pins(areas: Area[], spacing: number) {
  const groups: Pin[] = [];
  for (const area of areas) {
    const at = point(area.id);
    if (!at) continue;
    const near = groups.find(p => Math.hypot(p.x-at.x,p.y-at.y)<spacing);
    if (near) { near.areas.push(area); near.count+=area.count }
    else groups.push({...at,areas:[area],count:area.count});
  }
  return groups;
}
