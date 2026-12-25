// Named staves and note grids stay in the shared song source. Row ranges
// include the label and end at the first line that is not lane notation.
import { instOf, familyOf, known, meets, normWord, partWord } from '../music/instruments.ts';
import { isChordLine, hasRhythm } from './chord.ts';
import type { Tuning } from '../music/tuning.ts';
import { parseStaff, splitSystems, staffNames } from './staff.ts';
import { sameHead, tabPrefix, type Line, type Section } from './parse.ts';
import { laneCue } from './cues.ts';

export interface LaneRange {
  row:number; end:number; part:string; remark:string;
  /** Zero-based occurrence of this part in its section. */
  n:number; anchor?:number; spec?:string; strings?:string[];
  ref?:string; times?:number; definitionRow?:number;
}
export interface LaneWarning { row:number; message:string }
export interface Lane extends LaneRange { lines: Line[] }
export const drumRow = /^\s*(HHf?|SD|BD|T1|T2|FT|CR|RD|CB)\s*\|[-xXoO.*+| \d]+(?:\s+x\d+)?\s*$/;
export const capital = (word: string) => word.slice(0,1).toUpperCase()+word.slice(1);

/** A spec belongs to the label. It never rewrites the song tuning. */
export function laneSpec(raw:string) {
  const match=/^(.+?)\s*\(([^()]+)\)\s*$/.exec(raw);
  if (!match) return;
  const spec=match[2].trim();
  const count=/^([1-8])(?:\s+|$)/.exec(spec);
  const rest=spec.slice(count?.[0].length??0).trim();
  const drop=/^drop\s+([A-G][#b]?)$/i.exec(rest);
  const notes=/^(?:[A-Ga-g][#b]?\s*){1,8}$/.test(rest) ? rest.match(/[A-Ga-g][#b]?/g)! : undefined;
  if (!drop && !notes && (!count || rest)) return;
  return {name:match[1].trim(),spec,count:count?Number(count[1]):notes?.length,notes,drop:drop?.[1]};
}
const pitchName = (n:number) => ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'][((n%12)+12)%12];

/** High string first. An explicit staff is authoritative, even if its label disagrees. */
export function laneStrings(part:string,spec:string|undefined,lines:string[],tuning?:Tuning|null) {
  const names=lines.map(l=>tabPrefix(l).name);
  if(names.every(Boolean))return names;
  const info=spec?laneSpec(part+' ('+spec+')'):undefined;
  const n=lines.length;
  const inst=instOf(part);
  let base=n===8?['e','B','G','D','A','E','B','F#']:staffNames(lines);
  if(inst?.strings?.length===n)base=inst.strings.slice().reverse().map(pitchName);
  if(!info?.notes&&!info?.drop&&tuning?.midi.length===n&&meets(part,'gitaar')){
    base=tuning.midi.slice().reverse().map(m=>pitchName(m+tuning.shift));
  }
  if(info?.notes?.length===n)base=info.notes.slice().reverse();
  if(info?.drop)base[n-1]=info.drop;
  return names.map((name,i)=>name||base[i]);
}

/** Older song files can explicitly mark a staff as shared. */
export const LEGACY_SHARED_PART = 'Iedereen';

/** Match complete names only. A musician named Bas can still sing a line. */
export function lanePart(raw: string, parts: readonly string[] = []): string {
  const name = (laneSpec(raw)?.name??raw).trim().replace(/^bass? riff$/i, 'Bas').replace(/^horns$/i,'Blazers');
  const custom = parts.find(p => normWord(p) === normWord(name));
  // The reader's preferred instrument may be a lowercase key. Keep the
  // written label on the sheet when it matches that key.
  if (custom || name === LEGACY_SHARED_PART) return name;
  if (/^zang \d+$/i.test(name)) return capital(name.toLowerCase());
  return known(name) ? capital(partWord(name)) : '';
}
/** A rhythm line above or below a staff: two or more tokens of W H Q E S T, "." "+" "3". */
export const timingLine = (l: string) => { const t = l.trim().split(/\s+/); return t.length >= 2 && /[WHQEST]/.test(l) && t.every(w => /^(?:[WHQEST][.+3]*|[.+3]+)$/.test(w)) };
const noteLine = /^\s*(?:>|\{(?:c|comment|ci|comment_italic|cb|comment_box)\s*:)/i;

/** The one end rule, shared with internal/scat/lanes.go (testdata/lanes):
 *  a lane holds only staff, drum, timing and grid lines, plus chord names
 *  right above a staff. A chord line over a lyric, a lyric, a note, a blank,
 *  a header or another label ends it. */
export function laneLine(lines: string[], tabs: number[], header: (line:string)=>boolean, i: number, parts: readonly string[] = []): boolean {
  const l = lines[i];
  if (l === undefined || !l.trim() || header(l)) return false;
  if (tabs[i] || drumRow.test(l)) return true;
  if (tabs[i+2] === 1 && timingLine(l) && isChordLine(lines[i+1])) return true;
  if (!isChordLine(l) || hasRhythm(l)) return false; // a shared break ends a player's grid
  if (tabs[i+1]) return true;
  if (!l.includes('|')) return false;
  const n = lines[i+1];
  // A bar-marked chord line over a sung line is that line's chords, not a grid.
  return n === undefined || !n.trim() || header(n) || isChordLine(n) || noteLine.test(n) || laneLabel(n, parts);
}
const laneLabel = (l: string, parts: readonly string[]) => { const m = /^\s*([^:]{1,60}?)\s*:/.exec(l); return !!m && !!lanePart(m[1], parts) };

export function laneRanges(lines:string[],tabs:number[],header:(line:string)=>boolean,parts:readonly string[]=[],warnings:LaneWarning[]=[],tuning?:Tuning|null):LaneRange[] {
  const out:LaneRange[]=[];
  const definitions=new Map<string,number>(), counts=new Map<string,number>();
  const system=(i:number)=>laneLine(lines,tabs,header,i,parts);
  for(let row=0;row<lines.length;row++){
    if(header(lines[row])){counts.clear();continue}
    const m=/^\s*([^:]{1,60}?)\s*:\s*(.*)$/.exec(lines[row]);
    if(!m||laneCue(lines[row]))continue; // "> Toetsen: orgel" above a grid is the band's cue, not a keys part
    const part=lanePart(m[1],parts);
    if(!part)continue;
    const spec=laneSpec(m[1]), remark=m[2].trim();
    const key=normWord(part), n=counts.get(key)??0;
    const lane:LaneRange={row,end:row+1,part,remark,n};
    if(spec)lane.spec=spec.spec;
    let i=row+1;
    while(i<lines.length&&!lines[i].trim())i++;
    const riff=/^(riff\s+.+?)(?:\s+x([1-9]\d*))?$/i.exec(remark);
    const id=riff?key+'\n'+normWord(riff[1]):'';
    if(!system(i)){
      if(!riff)continue;
      const definition=definitions.get(id);
      if(definition===undefined){
        warnings.push({row,message:riff[1]+' staat nergens'});
        continue;
      }
      lane.ref=riff[1];lane.times=Number(riff[2]||1);lane.definitionRow=definition;
    }else{
      let end=i;
      do{
        while(system(end))end++;
        if(end>=lines.length||lines[end].trim()||!system(end+1))break;
        end++;
      }while(end<lines.length);
      lane.end=end;
      if(id&&!definitions.has(id))definitions.set(id,row);
      // Resolve each system independently. The first is also available on
      // the range for tools that open a single staff at its label.
      for(let j=i;j<end;){
        if(tabs[j]!==1){j++;continue}
        if(drumRow.test(lines[j])){
          const names:string[]=[];
          while(j<end&&drumRow.test(lines[j]))names.push(tabPrefix(lines[j++]).name);
          lane.strings??=names;
          continue;
        }
        const start=j;
        while(j<end&&tabs[j]===1&&!drumRow.test(lines[j]))j++;
        for(const staff of splitSystems(lines.slice(start,j))){
          lane.strings??=laneStrings(part,lane.spec,staff,tuning);
          if(spec?.count && staff.length!==spec.count){
            warnings.push({row,message:`${part} (${spec.count}) maar ${staff.length} snaren`});
          }else if(staff.length>1&&(!parseStaff(staff)||staff.some(line=>line.lastIndexOf('|')!==staff[0].lastIndexOf('|')))){
            warnings.push({row,message:`Regels ${start+1} tot ${j} lezen niet als tab`});
          }
        }
      }
    }
    out.push(lane);counts.set(key,n+1);
    row=lane.end-1;
  }
  return out;
}

export function visibleParts(s: Section, mine: readonly string[], reveal = false): Section {
  if (!s.lanes?.length || !mine.length || reveal) return s;
  const drop = new Set<Line>(), hidden = new Set<string>();
  for (const l of s.lanes) {
    if (l.part === LEGACY_SHARED_PART || mine.some(p => meets(l.part, p))) continue;
    hidden.add(l.part);
    l.lines.forEach(line => drop.add(line));
  }
  if (!drop.size) return s;
  const lines = s.lines.filter(l => !drop.has(l)).filter((l,i,a) => l.kind!=='blank'||i>0&&i<a.length-1&&a[i-1].kind!=='blank');
  return sameHead(s, {...s, lines, hiddenParts: [...hidden]});
}

export function namesForPart(part: string, fallback: string[]): string[] {
  if (familyOf(part)==='drums') return ['HH','SD','BD'];
  if (meets(part,'bas')) return ['G','D','A','E', ...(/5|vijf/i.test(part) ? ['B'] : [])];
  return fallback;
}
