// Person spots use the band's standing order (main role first). The API
// supplies the same people, roles and channel defaults as on a briefing.
import { sectionOf } from '../music/instruments.ts';

export interface Item {
  k:string; l?:string; x:number; y:number; m?:number; anchor?:number; roles?:string[];
  monitor?:string; for?:string; out?:boolean; omitted?:string[];
}

/** The plot kind for a free-text role ("slaggitaar" → gitaar). */
export function roleKind(role: string): string {
  // The section of the one list (music/instruments.ts); percussion stands with the kit.
  const k = ({ vocals: 'zang', bass: 'bas', guitar: 'gitaar', drums: 'drums', percussion: 'drums', keys: 'toetsen', wind: 'blazers' } as Record<string, string>)[sectionOf(role) ?? ''];
  return k ?? 'overig';
}


const SPOT: Record<string, [number, number]> = {
  drums: [50, 15], bas: [18, 30], toetsen: [82, 30],
  gitaar: [18, 57], blazers: [82, 57], overig: [50, 52], zang: [50, 82],
};

/** Leave space for a 44px card even on a phone. Keep a custom location
 * when possible, else pick the closest free place on the stage. */
export function nudge(it:Item, placed:Item[]) {
  const x = Math.max(16, Math.min(84, it.x)), y = Math.max(12, Math.min(88, it.y));
  const free = (cx:number, cy:number) => !placed.some(p => p !== it && Math.abs(p.x-cx)<30 && Math.abs(p.y-cy)<23);
  let best = Infinity;
  it.x=x; it.y=y;
  if (free(x,y)) return;
  for (const cy of [13,38,63,87]) for (const cx of [17,50,83]) {
    const d = (cx-x)**2 + (cy-y)**2;
    if (d<best && free(cx,cy)) { it.x=cx; it.y=cy; best=d }
  }
}

export function lineupFill(people:Item[], old:Item[] = []):Item[] {
  const used = new Set<Item>();
  const items = people.map(person => {
    const [x,y]=SPOT[roleKind(person.roles![0])];
    const spot={...person,x,y};
    // Only migrate an unambiguous first name. Leave gear and manual labels intact.
    const matches=old.filter(item => item.l && item.l===person.l && SPOT[item.k] && item.k!=='overig');
    if (matches.length && people.filter(p=>p.l===person.l).length===1) {
      const match=matches.find(i=>i.k===roleKind(person.roles![0])) ?? matches[0];
      spot.x=match.x; spot.y=match.y;
      matches.forEach(i=>used.add(i));
    }
    return spot;
  });
  const result=old.filter(i=>!used.has(i));
  for (const it of items) { nudge(it,result); result.push(it) }
  return result;
}
