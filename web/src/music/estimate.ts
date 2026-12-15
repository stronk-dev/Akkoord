// A rough chord guide for rehearsal. Score major/minor templates against
// pitch-class energy at spectral peaks and favour the bass as the root.
import { SR, windowFFT } from './segment.ts';

const roots = 'C C# D Eb E F F# G Ab A Bb B'.split(' ');
const size = SR/2, step = size/2, quiet = 24;
const fft = windowFFT(size);
export interface Change { at: number; chord: string }

function scores(frame: Float32Array) {
  const {re,im} = fft(frame,0);
  const bins = new Float32Array(627);
  let peak = 0;
  for (let k=1;k<bins.length;k++) {
    bins[k]=Math.hypot(re[k],im[k]);
    peak=Math.max(peak,bins[k]);
  }
  const pitch = new Float32Array(12), bass = new Float32Array(12);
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

// A transition penalty suppresses fleeting chord changes from melody notes.
// Only one frame and the traceback indices are retained during decoding.
export class ChordEstimator {
  private frame = new Float32Array(size);
  private filled = step;
  private state = new Float32Array(25);
  private history: Uint8Array[] = [];
  samples = 0;

  push(x: Float32Array) {
    this.samples+=x.length;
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
    const emission=scores(this.frame);
    const back=new Uint8Array(25);
    const best=this.state.indexOf(Math.max(...this.state));
    for (let k=0;k<25;k++) {
      const keep = this.state[k]>=this.state[best]-.32;
      back[k]=keep?k:best;
      emission[k]+=keep?this.state[k]:this.state[best]-.32;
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
    for (let i=0;i<path.length;i++) {
      const k=path[i];
      if (k===quiet || path[i-1]===k) continue;
      changes.push({at:i*step/SR,chord:roots[k>>1]+(k%2?'m':'')});
    }
    return changes;
  }
}
