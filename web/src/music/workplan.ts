import { splitWork, type WorkItem } from './practice.ts';

export interface PracticePart { key:string; label:string; instrument:string; state?:string; players?:{id:number}[] }
export type PracticeParts = Map<number, PracticePart[]>;
/** Match the section tile to an open exercise. A part link is explicit.
 * Otherwise prefer my own part, then the section without a part, then
 * the first exercise in my list. Never borrow a chord change's note. */
export function sectionWork(items:WorkItem[], song:number, section:string, parts:readonly PracticePart[], me:number, want?:string) {
  const rows = splitWork(items.filter(w => w.song === song && w.section === section && !w.change && !w.shapes && !w.sheet)).open;
  const byPart = (key:string) => rows.find(w => (w.part || '') === key);
  if (want !== undefined) return byPart(want);
  const own = parts.filter(p => p.state !== 'skip' && p.players?.some(m => m.id === me));
  return (own.length === 1 && byPart(own[0].key)) || byPart('') || rows[0];
}

export function snapshot(p?:PracticePart) {
  return p && {part:p.key, part_label:p.label, instrument:p.instrument};
}
export function partOf(w:WorkItem): PracticePart[] {
  return w.part ? [{key:w.part,label:w.part_label||w.part,instrument:w.instrument||''}] : [];
}
export function matches(parts:PracticePart[], filter:string, me:number) {
  if (!filter) return true;
  if (filter==='mine') return parts.some(p=>p.players?.some(m=>m.id===me));
  return parts.some(p=>filter==='i:'+p.instrument || filter==='p:'+p.label);
}
export function visibleWork(w:WorkItem, parts:PracticeParts, filter:string, me:number) {
  const song = parts.get(w.song)??[];
  const p = partOf(w);
  if (w.part && filter==='mine') return matches(song.filter(x=>x.key===w.part),filter,me);
  return matches(w.part?p:song,filter,me);
}
/** Keep hidden items at their exact positions while moving a visible neighbour. */
export function reorderWork(all:WorkItem[], visible:WorkItem[], id:number, dir:number) {
  const ids = all.map(x=>x.id);
  const target = visible[visible.findIndex(x=>x.id===id)+dir];
  if (!target || !ids.includes(id)) return ids;
  const i=ids.indexOf(id), j=ids.indexOf(target.id);
  [ids[i],ids[j]]=[ids[j],ids[i]];
  return ids;
}

export type SessionEntry = {item:number; created:number} | {set:number; index:number; song:number};
export interface Session { entries:SessionEntry[]; pos:number }
export type SetItem = {bpm?:number; song?:number; transpose?:number; capo?:number; version?:number};
export type SetSource = {id:number; name:string; items:SetItem[]};
/** A bookmark, never a copy of the user's songs or notes. Preserve every
 * occurrence of a gig song (including a second appearance in another key). */
export function plan(open:WorkItem[], gig?:SetSource, include:(id:number)=>boolean=()=>true):Session {
  const entries:SessionEntry[] = open.filter(w=>!w.done&&(w.song||w.sheet)).map(w=>({item:w.id,created:w.created}));
  gig?.items.forEach((s,index)=>{if(s.song&&include(s.song)) entries.push({set:gig.id,index,song:s.song})});
  return { entries, pos:0 };
}
export function resolveEntry(entry:SessionEntry, work:WorkItem[], gig?:SetSource) {
  if ('item' in entry) {
    const w=work.find(x=>x.id===entry.item&&x.created===entry.created&&!x.done&&(x.song||x.sheet));
    return w ? {work:w, song:w.song} : null;
  }
  const item=gig?.items[entry.index];
  return entry.set===gig?.id&&item?.song===entry.song ? {item, song:entry.song} : null;
}
