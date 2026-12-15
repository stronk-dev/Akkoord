import { anchors } from './anchor.ts';
import { type Cue } from './alignment.ts';
import { arranged, parseSong, rowOf, type Line } from './parse.ts';
import { lineTimes, vocalNames } from './import.ts';
import { restoreWords } from './wordtimes.ts';

export interface Placement {
  row:number; col:number; chord:string; part:string; at?:number;
  severity:'check'|'estimated'; reason:string;
}

// Review the actual text after layout or manual edits. No scores presented
// as probabilities. Give the player one actionable jump per affected row.
export function placements(body:string):Placement[] {
  const song=parseSong(body), names=new Set(vocalNames(song));
  const parts=arranged(song);
  const vocal:Line[]=[], cues:Cue[]=[];
  for (const section of parts) {
    if (!names.has(section.name)) continue;
    for (const l of section.lines) if (l.kind==='pair'||l.kind==='lyric') {
      vocal.push(l); cues.push({text:l.lyric});
      if (cues.length>2000) return [];
    }
  }
  const times=lineTimes(song,cues.length);
  const byLine=new Map<Line,Cue>();
  if (times) {
    cues.forEach((c,i)=>{ c.at=times[i]; byLine.set(vocal[i],c) });
    restoreWords(cues,song.meta['word times']);
  }
  const results:Placement[]=[];
  for (const section of new Set(parts)) for (const l of section.lines) {
    if (l.kind!=='pair') continue;
    const marks=anchors(l.chords,l.lyric).filter(a=>a.chord);
    const cue=byLine.get(l);
    let issue:Placement|undefined;
    for (const [i,m] of marks.entries()) {
      const match=cue?.words?.find(w=>w.col===m.col);
      const at=cue?.at===undefined ? undefined : cue.at+(match?.offset??0);
      const base={row:rowOf.get(l)!,col:m.col,chord:m.text,part:section.name,at};
      if (m.kind!=='on') {
        issue={...base,severity:'check',reason:m.kind==='gap'?'Tussen twee woorden':'Buiten de zangtekst'};
        break;
      }
      if (i && m.word===marks[i-1].word && !match) {
        issue={...base,severity:'check',reason:'Meerdere akkoorden op één woord'};
        break;
      }
      if (!issue && !match && (i || m.word>0 || m.off>0))
        issue={...base,severity:'estimated',reason:'Geschat zonder woordtijd'};
    }
    if (issue) results.push(issue);
  }
  return results.sort((a,b)=>Number(a.severity==='estimated')-Number(b.severity==='estimated'));
}
