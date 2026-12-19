// Local beat grids for sustained tempo changes. Use positive energy changes rather than
// waveform amplitude, so sustained notes don't vote for a beat.
export interface Pulse { bpm:number; phase:number }
export interface TempoSpan extends Pulse { start:number; end:number }

export class PulseDetector {
  spans:TempoSpan[]=[];
  private sum=0;
  private n=0;
  private previous=0;
  private onset:number[]=[];
  // 128 samples at 8192 Hz = 64 observations per second.
  push(x:Float32Array) {
    for (const sample of x) {
      this.sum+=sample*sample;
      if (++this.n===128) {
        const energy=Math.sqrt(this.sum);
        // Small fluctuations between adjacent windows of a sustained bass
        // note can otherwise look like a steady drum pattern.
        this.onset.push(energy>this.previous*1.15 ? energy-this.previous : 0);
        this.previous=energy;
        this.sum=this.n=0;
      }
    }
  }
  /** Onset strength, 64 values per second (ONSET_RATE): positive energy changes. */
  get onsets():readonly number[] { return this.onset }
  finish():Pulse | undefined {
    const t=tempoOf(this.onset);
    this.spans=t.spans;
    return t.steady;
  }
}

/** Values per second of an onset curve (128 samples at 8192 Hz). */
export const ONSET_RATE=64;

/**
 * Tempo from an onset curve at ONSET_RATE: local spans when the tempo changes
 * audibly, else one steady pulse when the passages agree. Any curve of
 * positive energy changes works: the detector's own, or one from a recording's
 * server peaks (song/takeinputs.ts).
 */
export function tempoOf(x:readonly number[]):{steady?:Pulse; spans:TempoSpan[]} {
  if (x.length<64*6) return {spans:[]};
  const best=periodOf(x as number[]);
  const local=localTempos(x as number[]);
  if (local.length>=2) return {spans:local};
  if (!best) return {spans:[]};
  // Do not impose one pulse if separate passages disagree but there
  // isn't enough evidence to place a reliable change.
  const windows=Math.floor(x.length/(64*12));
  let agree=0, disagree=0;
  for (let i=0;windows>=2 && i<windows;i++) {
    const part=periodOf(x.slice(i*x.length/windows,(i+1)*x.length/windows));
    if (!part) continue;
    if (related(part.bpm,best.bpm)) agree++;
    else disagree++;
  }
  if (disagree && disagree*2>=agree) return {spans:[]};
  return {spans:[],steady:{bpm:best.bpm,phase:phaseOf(x as number[],best.bpm,0,x.length)}};
}

function related(a:number,b:number) {
  return [.5,1,2].some(r=>Math.abs(a/b/r-1)<.045);
}

// Absolute phase, so beat snapping does not reset at a section boundary.
function phaseOf(x:number[],bpm:number,start:number,end:number) {
  const lag=Math.round(3840/bpm), phase=new Float64Array(lag);
  for (let i=start;i<end;i++) phase[Math.round(i*bpm*lag/3840)%lag]+=x[i];
  return phase.indexOf(Math.max(...phase))/lag*60/bpm;
}

function localTempos(x:number[]):TempoSpan[] {
  // Eight-second windows, sampled every two seconds. Group neighbouring
  // estimates before deciding where to put the boundary between two runs.
  if (x.length<64*16) return [];
  const runs:{first:number;last:number;values:number[]}[]=[];
  for (let center=256;center<=x.length-256;center+=128) {
    const estimate=periodOf(x.slice(center-256,center+256));
    if (!estimate) continue;
    const bpm=estimate.bpm;
    const last=runs.at(-1);
    if (last && center-last.last<=256 && Math.abs(bpm/last.values[0]-1)<.045) {
      last.values.push(bpm); last.last=center;
    } else runs.push({first:center,last:center,values:[bpm]});
  }
  const reliable=runs.filter(r=>r.values.length>=3);
  const median=(values:number[])=>Math.round([...values].sort((a,b)=>a-b)[Math.floor(values.length/2)]);
  if (reliable.length<2 || reliable.every(r=>related(median(r.values),median(reliable[0].values)))) return [];
  const spans:TempoSpan[]=[];
  for (const [i,r] of reliable.entries()) {
    const prev=reliable[i-1], next=reliable[i+1];
    // Leave gaps without evidence unsnapped.
    let start=prev ? Math.max(r.first-256,(prev.last+r.first)/2) : r.first-256;
    const end=next ? Math.min(r.last+256,(r.last+next.first)/2) : Math.min(x.length,r.last+256);
    let bpm=median(r.values);
    const last=spans.at(-1);
    if (last && last.end*64===start && related(last.bpm,bpm)) {
      spans.pop(); start=last.start*64; bpm=last.bpm;
    }
    spans.push({start:start/64,end:end/64,bpm,phase:phaseOf(x,bpm,start,end)});
  }
  return spans;
}

// A pulse at a fractional lag splits its energy between adjacent bins.
// Integrate the peak before choosing between a beat and its multiples.
function periodOf(x:number[]) {
  const corr:number[]=[];
  for (let lag=18;lag<=66;lag++) {
    let dot=0, a=0, b=0;
    for (let i=lag;i<x.length;i++) {
      dot+=x[i]*x[i-lag]; a+=x[i]**2; b+=x[i-lag]**2;
    }
    corr[lag]=dot/Math.sqrt(a*b+1e-12);
  }
  let best=0, period=0;
  for (let k=19;k<=65;k++) {
    if (corr[k]<corr[k-1] || corr[k]<corr[k+1]) continue;
    const mass=corr[k]+corr[k-1]+corr[k+1];
    if (mass<.34 || corr[k]<.18) continue;
    const candidate=k+(corr[k+1]-corr[k-1])/mass;
    const score=mass*(1-.09*Math.abs(Math.log2(k/32)));
    // For a sharply defined click train the second or third multiple
    // can land nearer an integer bin. Prefer the shortest strong pulse.
    if (best>.85) {
      const multiple=candidate/period;
      if (Math.abs(multiple-Math.round(multiple))<.055 && score<best*1.17) continue;
    }
    if (score>best) { best=score; period=candidate }
  }
  // A sustained chord can have strong periodic fluctuations at many
  // unrelated lags. Require a peak that stands out from that background.
  const baseline=3*corr.slice(18).reduce((sum,c)=>sum+c,0)/49;
  if (period && best>1.45*baseline) return {period,bpm:Math.round(60*64/period)};
}
