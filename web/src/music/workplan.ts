import { classify, byId } from './instruments.ts';
import { splitWork, type WorkItem } from './practice.ts';

export interface PracticePart { key:string; label:string; instrument:string; state?:string; players?:{id:number; offer?:boolean}[] }
export type PracticeParts = Map<number, PracticePart[]>;
/** A substitute can volunteer even for a filled part. Both choices arrive
 * in players, but only a confirmed player gets the part in their list. */
export function assignedTo(part:PracticePart, me:number) {
  return (!part.state || part.state==='assigned') && part.players?.some(p=>p.id===me && !p.offer) === true;
}
/** Match the section tile to an open exercise. A part link is explicit.
 * Otherwise prefer my own part, then the section without a part, then
 * the first exercise in my list. Never borrow a chord change's note. */
export function sectionWork(items:WorkItem[], song:number, section:string, parts:readonly PracticePart[], me:number, want?:string) {
  const rows = splitWork(items.filter(w => w.song === song && w.section === section && !w.change && !w.shapes && !w.sheet)).open;
  const byPart = (key:string) => rows.find(w => (w.part || '') === key);
  if (want !== undefined) return byPart(want);
  const own = parts.filter(p => assignedTo(p, me));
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
  if (filter==='mine') return parts.some(p=>assignedTo(p,me));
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
/** section: a rehearsal programme item's section (a date without a set, M23). */
export type SetItem = {bpm?:number; song?:number; transpose?:number; capo?:number; version?:number; section?:string};
export type SetSource = {id:number; name:string; items:SetItem[]; rev?:number};
export type DatedRoles = {
  song:number; set?:number; event?:number; version?:number; version_name?:string;
  set_rev?:number; version_missing?:boolean; title:string; parts:PracticePart[];
};
export interface DatedRow {
  position:number; item:SetItem; song:number; title:string; version?:string; mine:PracticePart[];
}

// Use the shared vocabulary for groups (e.g. rhythm and lead under
// guitar). Keep the original label to select each part individually.
function groupPart(p:PracticePart):PracticePart {
  const inst=classify(p.instrument || p.label)?.inst;
  const group=inst?.covers ? byId(inst.covers) : inst;
  return {...p,instrument:group?.part || group?.word || p.instrument};
}

/** The summary deliberately folds repetitions and can include extra agenda
 * songs. Match its scopes to the ordered set, keeping the actual tempo and
 * position of each occurrence. A mismatched revision needs a fresh read. */
export function datedRows(set:SetSource,event:number,roles:DatedRoles[],me:number):DatedRow[] | null {
  // A programme (set id 0, M23) has roles of the date alone: no set id.
  const targets=new Map(roles.filter(r=>(r.set||0)===set.id && r.event===event)
    .map(r=>[r.song+':'+(r.version||0),r]));
  const rows:DatedRow[]=[];
  for(const [index,item] of set.items.entries()) {
    if(!item.song)continue;
    const r=targets.get(item.song+':'+(item.version||0));
    if(!r || r.set_rev!==set.rev || r.version_missing)return null;
    rows.push({position:index+1,item,song:item.song,title:r.title,version:r.version_name,
      mine:r.parts.filter(p=>assignedTo(p,me)).map(groupPart)});
  }
  return rows;
}
export function datedParts(row:DatedRow,filter:string){
  return !filter || filter==='mine' ? row.mine : row.mine.filter(p=>matches([p],filter,0));
}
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
