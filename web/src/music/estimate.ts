// A rough chord guide for rehearsal. Score major/minor templates against
// pitch-class energy at spectral peaks and favour the bass as the root.
import { progressions, type Progression } from './progressions.ts';
import { PulseDetector, type TempoSpan } from './pulse.ts';
import { SR, windowFFT } from './segment.ts';

const roots = 'C C# D Eb E F F# G Ab A Bb B'.split(' ');
const size = SR/2, step = size/2, quiet = 24;
const fft = windowFFT(size);
export interface Change { at: number; chord: string }

function scores(frame: Float32Array, pitch: Float32Array, bass: Float32Array) {
  const {re,im} = fft(frame,0);
  const bins = new Float32Array(627);
  let peak = 0;
  for (let k=1;k<bins.length;k++) {
    bins[k]=Math.hypot(re[k],im[k]);
    peak=Math.max(peak,bins[k]);
  }
  const result = new Float32Array(25);
  let peaks=0;
  for (let k=28;k<626;k++) {
    const l=bins[k-1], c=bins[k], r=bins[k+1];
    if (c<=l || c<=r || c<peak*.045) continue;
    const hz = (k+.5*(l-r)/(l-2*c+r))*SR/size;
    const note = Math.round(69+12*Math.log2(hz/440))%12;
    const power = c**.52/(1+hz/1300);
    pitch[note]+=power;
    if (hz<178) bass[note]+=power;
    peaks++;
  }
  if (peak<.4 || peaks<2) { result[quiet]=1; return result }
  const norm = Math.hypot(...pitch)*Math.sqrt(2+.78**2), low = Math.max(...bass,1e-8);
  for (let i=0;i<24;i++) {
    const root=i>>1, third=(root+(i%2 ? 3 : 4))%12;
    result[i]=(pitch[root]+pitch[third]+.78*pitch[(root+7)%12])/norm+.13*bass[root]/low;
  }
  result[quiet]=.46;
  return result;
}

export interface Hints { patterns?:Progression[]; tempos?:TempoSpan[]; bpm?:number; key?:string; uncertain:number[] }

// Only add colour when the extra tone is strong throughout the chord.
// Avoid inventing thirds for root-fifth riffs.
function quality(root:number, minor:boolean, frames:Float32Array[], start:number,end:number) {
  const tones=new Float32Array(12), low=new Float32Array(12);
  for (let i=start;i<end;i++) {
    const f=frames[i];
    for (let j=0;j<12;j++) {
      tones[j]+=f[(root+j)%12]; low[j]+=f[12+(root+j)%12];
    }
  }
  const main=Math.min(tones[0],tones[7]);
  const third=tones[minor?3:4];
  let suffix=minor?'m':'';
  if (main>0 && Math.max(tones[3],tones[4])<main*.26) {
    suffix=tones[5]>main*.7?'sus4':tones[2]>main*.7?'sus2':'5';
  } else if (main>0 && third>main*.45) {
    if (tones[10]>main*.77 && tones[10]>tones[11]*2) suffix+='7';
    else if (!minor && tones[11]>main*.77 && tones[11]>tones[10]*2) suffix='maj7';
  }
  const bass=low.indexOf(Math.max(...low));
  if (bass && low[bass]>low[0]*2 && [3,4,7].includes(bass) && tones[bass]>=main*.6)
    suffix+='/'+roots[(root+bass)%12];
  return {symbol:roots[root]+suffix, uncertain:main===0 || Math.max(...tones)>main*3};
}

// Score likely tonics by the time spent on their diatonic triads.
function keyOf(times:Float64Array) {
  if (times.filter(t=>t>=.5).length<3) return;
  let best=0, name='';
  for (let i=0;i<24;i++) {
    const minor=i%2, root=i>>1;
    const major=(root+(minor?3:0))%12;
    const score=[0,5,7].reduce((n,k)=>n+times[((major+k)%12)*2],0)+
      [2,4,9].reduce((n,k)=>n+times[((major+k)%12)*2+1],0)+.7*times[i];
    if (score>best) { best=score; name=roots[root]+(minor?'m':'') }
  }
  return name;
}

// A transition penalty suppresses fleeting chord changes from melody notes.
// Save compact pitch summaries and traceback indices, never the source audio.
export class ChordEstimator {
  private frame = new Float32Array(size);
  private filled = step;
  private state = new Float32Array(25);
  private history: Uint8Array[] = [];
  private frames:Float32Array[]=[];
  private pulse=new PulseDetector();
  hints:Hints={uncertain:[]};
  samples = 0;

  push(x: Float32Array) {
    this.samples+=x.length;
    this.pulse.push(x);
    for (let i=0;i<x.length;) {
      const n = Math.min(x.length-i,size-this.filled);
      this.frame.set(x.subarray(i,i+n),this.filled);
      i+=n; this.filled+=n;
      if (this.filled===size) {
        this.score();
        this.frame.copyWithin(0,step);
        this.filled=step;
      }
    }
  }

  private score() {
    const features=new Float32Array(24);
    const emission=scores(this.frame,features.subarray(0,12),features.subarray(12));
    this.frames.push(features);
    const back=new Uint8Array(25);
    const best=this.state.indexOf(Math.max(...this.state));
    for (let k=0;k<25;k++) {
      const keep = this.state[k]>=this.state[best]-.48;
      back[k]=keep?k:best;
      emission[k]+=keep?this.state[k]:this.state[best]-.48;
    }
    this.history.push(back);
    this.state=emission;
  }

  finish(): Change[] {
    if (this.filled>step) { this.frame.fill(0,this.filled); this.score() }
    const path = new Uint8Array(this.history.length);
    let id=this.state.indexOf(Math.max(...this.state));
    for (let i=path.length-1;i>=0;i--) {
      path[i]=id;
      id=this.history[i][id];
    }
    const changes: Change[]=[];
    const steady=this.pulse.finish(), times=new Float64Array(24);
    const uncertain:number[]=[];
    for (let i=0;i<path.length;) {
      const k=path[i], start=i++;
      while (i<path.length && path[i]===k) i++;
      if (k===quiet) continue;
      let at=start*step/SR;
      const length=(i-start)*step/SR;
      if (length<.5 && changes.length && i<path.length) continue;
      const grid=steady ?? this.pulse.spans.find(s=>s.start<=at && at<s.end);
      if (grid && at) {
        const period=60/grid.bpm;
        const beat=grid.phase+Math.round((at-grid.phase)/period)*period;
        if (Math.abs(beat-at)<.10 && (steady || this.pulse.spans.some(s=>s===grid && beat>=s.start && beat<s.end))) at=beat;
      }
      const q=quality(k>>1,!!(k%2),this.frames,start,i);
      times[k]+=length;
      if (changes.at(-1)?.chord===q.symbol && path[start-1]!==quiet) continue;
      if (q.uncertain || length<.75) uncertain.push(at);
      changes.push({at,chord:q.symbol});
    }
    this.hints={patterns:progressions(changes),bpm:steady?.bpm,tempos:this.pulse.spans,key:keyOf(times),uncertain};
    return changes;
  }
}
