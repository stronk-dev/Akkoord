// Optional, explicitly requested suggestions. The original lyrics and catalog
// remain independent of the editable text returned to the import dialog.
import { parseChord } from './chord.ts';
import { parseClock } from './parse.ts';
import { checkSize, type Imported } from './import.ts';
import { layoutPair } from './anchor.ts';
import { wordColumn, type Cue } from './alignment.ts';
import { recordingDraft } from './recording.ts';
import type { Change } from '../music/estimate.ts';

export interface Chart {
  id: string;
  artist: string;
  title: string;
  centiseconds: number;
  changes: string;
  match: boolean;
}

// Omit very short detector flickers. Never collapse a long held chord into
// a different inversion. Retain the source timeline for offset corrections.
export function readChanges(chart: Chart, clean = true): Change[] {
  const events = chart.changes.split(' ').map(item => {
    const [time, chord] = item.split(':');
    return { at: Number(time)/100, chord };
  });
  const result: Change[] = [];
  const end = chart.centiseconds/100;
  for (const [i, change] of events.entries()) {
    if (!parseChord(change.chord) || !(change.at>=0 && change.at<end)) continue;
    if (clean && (events[i+1]?.at ?? end)-change.at < .48) continue;
    if (result.at(-1)?.chord !== change.chord) result.push(change);
  }
  if (!result.length && clean) return readChanges(chart,false);
  return result;
}

export function closestChart(charts: Chart[], duration: string) {
  const secs = parseClock(duration);
  return charts.filter(c=>c.match).sort((a,b)=>{
    const score = (c:Chart) => (secs ? Math.abs(secs-c.centiseconds/100) : 0)
      + (/\b(live|session|acoustic|remix)\b/i.test(c.title) ? 8 : 0);
    return score(a)-score(b);
  })[0];
}

function chordRow(cue:Cue, symbols:string[], span:number) {
  if (!symbols.length) return cue.text;
  const pair=layoutPair(cue.text,symbols.map((text,i)=>({
    text,at:wordColumn(cue,i/symbols.length,span)
  })));
  return pair.chords+'\n'+pair.lyric;
}

// Keep the importer's section labels, line times and word offsets intact.
function rows(data: Imported, get: (i:number, section:string, local:number)=>string[]) {
  let index=0, local=0, section='';
  const body=data.body.split('\n').map(line=>{
    if (/^\[.*\]$/.test(line)) { section=line; local=0; return line }
    if (!section || !line.trim()) return line;
    const i=index++, cue=data.cues[i];
    if (cue?.text!==line) throw new Error('Controleer eerst de zangregels.');
    const end=cue.end ?? data.cues[i+1]?.at;
    const span=cue.at!==undefined && end!==undefined ? Math.min(8,end-cue.at) : 0;
    return chordRow(cue,get(i,section,local++),span);
  }).join('\n');
  if (index!==data.cues.length) throw new Error('Controleer eerst de zangregels.');
  checkSize(body);
  return body;
}

export function loopDraft(data: Imported, verse:string, chorus:string, perLine:number) {
  const parse=(s:string)=>{
    const list=s.trim().split(/[\s|]+/).filter(Boolean);
    if (!list.length || list.length>32 || list.some(c=>!parseChord(c)))
      throw new Error('Geef 1 tot 32 akkoorden per schema, bijvoorbeeld Am F C G.');
    return list;
  };
  const main=parse(verse), hook=chorus.trim()?parse(chorus):main;
  if (!data.cues.length) return data.body.trimEnd()+'\n'+main.join('   ');
  if (![1,2,4].includes(perLine)) throw new Error('Kies het aantal akkoorden per regel.');
  return rows(data,(_,section,local)=>{
    const loop=/^\[(chorus|refrein|hook)\b/i.test(section)?hook:main;
    return Array.from({length:perLine},(_,i)=>loop[(local*perLine+i)%loop.length]);
  });
}

export function chartDraft(data: Imported, chart: Chart, offset=0, clean=true) {
  const changes=readChanges(chart,clean);
  if (!changes.length) throw new Error('Dit schema heeft geen bruikbare akkoorden.');
  const source=chart.centiseconds/100, target=parseClock(data.duration);
  const timed=data.cues.length>0 && data.cues.every(c=>c.at!==undefined);
  const mismatch=(!!target && Math.abs(source-target)>Math.max(10,target*.08)) || (data.cues.at(-1)?.at??0)>source*1.08;
  const seconds=Math.max(target || source,(data.cues.at(-1)?.at ?? -1)+1);
  let body:string;
  if (data.cues.length && !timed) {
    // No timestamps to synchronize. Preserve chord order without inventing
    // word or line timestamps for the player.
    const groups=data.cues.map(()=>[] as string[]);
    for (const change of changes) groups[Math.floor(change.at/source*groups.length)].push(change.chord);
    body=rows(data,i=>groups[i]);
  } else {
    // Scale changes onto the selected lyric version, never move its stamps.
    const mapped=changes.map(({at,chord})=>({chord,at:Math.max(0,at*seconds/source+offset)}));
    body=recordingDraft(mapped,seconds,'',data);
  }
  const credit='Chord source: Oliver Holloway, lmd_chords '+chart.id+' (bewerkt) https://huggingface.co/datasets/ohollo/lmd_chords · CC BY-SA 4.0 https://creativecommons.org/licenses/by-sa/4.0/';
  body=body.replace('\n','\n'+credit+'\n');
  checkSize(body);
  return {body,mismatch,timed};
}
