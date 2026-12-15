// Coarse constant-tempo beat grid. Use positive energy changes rather than
// waveform amplitude, so sustained notes don't vote for a beat.
interface Pulse { bpm:number; phase:number }
export class PulseDetector {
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
        this.onset.push(Math.max(0,energy-this.previous));
        this.previous=energy;
        this.sum=this.n=0;
      }
    }
  }
  finish():Pulse | undefined {
    const x=this.onset;
    if (x.length<64*6) return;
    const corr:number[]=[];
    for (let lag=18;lag<=66;lag++) {
      let dot=0, a=0, b=0;
      for (let i=lag;i<x.length;i++) {
        dot+=x[i]*x[i-lag]; a+=x[i]**2; b+=x[i-lag]**2;
      }
      corr[lag]=dot/Math.sqrt(a*b+1e-12);
    }
    let best=0, lag=0;
    for (let k=19;k<=65;k++) {
      if (corr[k]<corr[k-1] || corr[k]<corr[k+1]) continue;
      const score=(corr[k]+.35*(corr[k-1]+corr[k+1]))*(1-.12*Math.abs(Math.log2(k/32)));
      if (score>best) { best=score; lag=k }
    }
    if (best<.24) return;
    const period=lag+(corr[lag+1]-corr[lag-1])/(4*corr[lag]-2*corr[lag-1]-2*corr[lag+1]+1e-9);
    const bpm=Math.round(60*64/period);
    const phase=new Float64Array(lag);
    for (let i=0;i<x.length;i++) phase[Math.round(i*bpm*lag/3840)%lag]+=x[i];
    return {bpm,phase:phase.indexOf(Math.max(...phase))/lag*60/bpm};
  }
}
